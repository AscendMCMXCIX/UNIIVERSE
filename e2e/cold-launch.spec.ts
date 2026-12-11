import { expect, test, type Browser, type BrowserContextOptions, type Page } from "./test";
import { expectSteady, INSTALLED_CSS, INSTALLED_SCRIPT, launch, RECORD } from "./launch-frames";

/*
  THE FIRST FRAME IS THE FINAL LAYOUT (docs/MOBILE.md, "The installed app's cold launch"). The owner
  saw the installed app open on an iPhone with the page placed wrong and an empty band under the
  bottom tab bar, which then corrected itself. The shell's vertical layout is CSS alone: the server's
  HTML and stylesheet must draw the frame where it rests, before any of the app's code has run, and
  nothing may move it once the code runs.

  Each launch here is recorded frame by frame from the first frame the browser draws (an
  animation-frame loop started before the page's own scripts): the tab bar's box, its padding over
  the home indicator, the page's room for it, the top bar's foot and where the page's frame starts.
  The app's scripts are held back (a slow network, a cold start's first seconds), the held frame is
  read, then the scripts run and the page hydrates; every frame, held and hydrated, must be the same,
  with the tab bar on the screen's foot.

  On an iPhone's own Safari tab, and installed: the installed app is the Home Screen's display mode
  (the stylesheet's display-mode queries answered as standalone, navigator.standalone and matchMedia
  as iOS answers them) with an iPhone's safe areas (the Dynamic Island's 59px, the home indicator's
  34px). Cold (a new context, no service worker), warm (the same context again, the service worker
  installed), slow (the scripts held 2.5s), upright and held sideways, and turned while the scripts
  are held.

  What Chromium cannot show: iOS laying a cold launch out in a viewport short of the screen (WebKit
  254868, 301108). That needs an iPhone (docs/MOBILE.md lists the checks). What these hold is the
  rest: the first frame equals the hydrated page in every mode, the bar sits on the viewport's foot,
  and the installed app's rule (globals.css) is in the first frame's styles and never makes the page
  taller than the screen where the viewport is right.
*/

test.describe.configure({ timeout: 120_000 });

test.beforeEach(({}, info) => test.skip(info.project.name !== "phone", "the phone's frame (a new context per launch)"));

const UPRIGHT = { width: 393, height: 852 };
const SIDEWAYS = { width: 852, height: 393 };
const PHONE: BrowserContextOptions = { isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

type Mode = "safari" | "installed";

/** An iPhone's safe areas (CSS px): the Dynamic Island or the status bar, the home indicator, and the sides held sideways. */
async function safeAreas(page: Page, inset: { top: number; bottom: number; left?: number; right?: number }) {
  const cdp = await page.context().newCDPSession(page);
  const { top, bottom, left = 0, right = 0 } = inset;
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top, topMax: top, bottom, bottomMax: bottom, left, leftMax: left, right, rightMax: right } });
}

async function launchContext(browser: Browser, baseURL: string, mode: Mode, viewport = UPRIGHT, serviceWorkers: "allow" | "block" = "block") {
  const context = await browser.newContext({ ...PHONE, viewport, serviceWorkers });
  await context.addCookies([{ name: "uniiverse_view", value: "player", url: baseURL }]);
  await context.addInitScript(RECORD);
  if (mode === "installed") {
    await context.addInitScript(INSTALLED_SCRIPT);
    await context.route(/\/_next\/static\/.+\.css(\?.*)?$/, async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: INSTALLED_CSS(await res.text()) });
    });
  }
  return context;
}

const INSETS = { safari: { top: 0, bottom: 0 }, installed: { top: 59, bottom: 34 } } as const;

const PAGES = ["/team", "/overview", "/leaderboards", "/settings"];

for (const mode of ["safari", "installed"] as const) {
  test(`cold launch, ${mode === "safari" ? "a Safari tab" : "the installed app"}: the first frame is the final layout, the tab bar on the screen's foot`, async ({ browser, baseURL }) => {
    for (const route of PAGES) {
      const context = await launchContext(browser, baseURL!, mode);
      const page = await context.newPage();
      const { frames } = await launch(page, route, { before: () => safeAreas(page, INSETS[mode]) });
      expectSteady(`${mode} ${route}`, frames, { upright: true, bottom: INSETS[mode].bottom });
      if (mode === "installed") {
        // The installed app's rule (globals.css) is in the first frame's styles: the root at least the
        // screen's height, capped at the whole screen (here, where the viewport is right, exactly it).
        expect(await page.evaluate(() => getComputedStyle(document.documentElement).minHeight), route).not.toMatch(/^(0px|auto)$/);
      }
      await context.close();
    }
  });
}

test("the installed app's rule applies to the installed app alone: a Safari tab's root keeps no least height", async ({ browser, baseURL }) => {
  const context = await launchContext(browser, baseURL!, "safari");
  const page = await context.newPage();
  await page.goto("/team");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).minHeight)).toMatch(/^(0px|auto)$/);
  await context.close();
});

test("slow, warm and with a smaller phone: the first frame is the final layout", async ({ browser, baseURL }) => {
  // Slow: the scripts held 2.5s (the server's frame drawn alone all that time).
  {
    const context = await launchContext(browser, baseURL!, "installed");
    const page = await context.newPage();
    const { frames } = await launch(page, "/team", { holdMs: 2500, before: () => safeAreas(page, INSETS.installed) });
    expectSteady("slow /team", frames, { upright: true, bottom: 34 });
    await context.close();
  }
  // Warm: the same context launched again, the service worker installed and answering the navigation.
  {
    const context = await launchContext(browser, baseURL!, "installed", UPRIGHT, "allow");
    const first = await context.newPage();
    await first.goto("/team");
    await first.waitForLoadState("networkidle");
    await first.evaluate(() => navigator.serviceWorker?.ready);
    await first.close();
    const page = await context.newPage();
    const { frames } = await launch(page, "/team", { before: () => safeAreas(page, INSETS.installed) });
    expectSteady("warm /team", frames, { upright: true, bottom: 34 });
    await context.close();
  }
  // A smaller phone (375 × 667, where the frame slides away while reading): at rest the same.
  {
    const context = await launchContext(browser, baseURL!, "installed", { width: 375, height: 667 });
    const page = await context.newPage();
    const { frames } = await launch(page, "/team", { before: () => safeAreas(page, { top: 20, bottom: 0 }) });
    expectSteady("375 × 667 /team", frames, { upright: true, bottom: 0 });
    await context.close();
  }
});

test("held sideways and turned: no tab bar sideways, and a turn before the scripts run lands on the final layout", async ({ browser, baseURL }) => {
  // Launched sideways: the compact bar, no tab bar, from the first frame.
  {
    const context = await launchContext(browser, baseURL!, "installed", SIDEWAYS);
    const page = await context.newPage();
    const { frames } = await launch(page, "/team", { before: () => safeAreas(page, { top: 0, bottom: 21, left: 59, right: 59 }) });
    expectSteady("sideways /team", frames, { upright: false, bottom: 21 });
    await context.close();
  }
  // Launched upright, turned sideways and back while the scripts are held: the hydrated page is the one a fresh launch draws.
  {
    const context = await launchContext(browser, baseURL!, "installed");
    const page = await context.newPage();
    const { frames } = await launch(page, "/team", {
      before: () => safeAreas(page, INSETS.installed),
      whileHeld: async () => {
        await page.setViewportSize(SIDEWAYS);
        await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector("[data-testid=phone-tabbar]")!).display)).toBe("none");
        await page.setViewportSize(UPRIGHT);
        await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector("[data-testid=phone-tabbar]")!).display)).not.toBe("none");
      },
    });
    // From the turn back on, every frame is the final layout.
    const back = frames.findLastIndex((f) => f.width !== UPRIGHT.width);
    expect(back, "frames were recorded while sideways").toBeGreaterThanOrEqual(0);
    expectSteady("turned /team", frames.slice(back + 1), { upright: true, bottom: 34 });
    await context.close();
  }
});
