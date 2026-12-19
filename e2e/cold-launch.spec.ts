import { expect, test, type Browser, type BrowserContextOptions, type Page } from "./test";
import { expectSteady, INSTALLED_CSS, INSTALLED_SCRIPT, launch, RECORD, type Frame } from "./launch-frames";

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

  iOS's own cold launch (measured in the iOS Simulator, docs/MOBILE.md): the first frames report
  every safe-area inset as 0, and on iOS 26.5 a viewport short of the screen by the status bar, until
  WebKit measures again. "iOS's first frames" below replays exactly that in Chromium (a 793px
  viewport on an 852px screen, no insets, then the real ones while the scripts are still held) and
  holds the shell on the screen's edges in every frame, before and after (launch-frame.ts). The
  iOS Simulator workflow repeats it on real iOS WebKit; an iPhone is the final word (OWNER_CHECKLIST).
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
      await context.close();
    }
  });
}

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
        // A sideways frame drawn and recorded (frames are read once per animation frame) before turning back.
        await expect.poll(() => page.evaluate((w) => (window as unknown as { __frames: { width: number }[] }).__frames.some((f) => f.width === w), SIDEWAYS.width)).toBe(true);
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

/*
  iOS's first frames, replayed: the screen is 852 tall, but the first frames are drawn in a 793px
  viewport (iOS 26.5) or the whole screen (26.2), every inset 0; then WebKit measures again, the
  viewport becomes the screen and the insets 59 and 34, while the app's scripts are still held (as on
  an iPhone, where it takes a second or more). An earlier launch has measured the insets
  (launch-frame.ts keeps them). In every frame, in the screen's coordinates (the viewport's top is
  the screen's top, as in iOS's short frames), the top bar clears the status bar by the same amount,
  and the tab bar stands on the screen's foot with the home indicator's padding.
*/
const SCREEN = { width: 393, height: 852 };

async function iosContext(browser: Browser, baseURL: string, viewport: { width: number; height: number }) {
  const context = await browser.newContext({ ...PHONE, viewport, screen: SCREEN, serviceWorkers: "block" });
  await context.addCookies([{ name: "uniiverse_view", value: "player", url: baseURL }]);
  await context.addInitScript(RECORD);
  await context.addInitScript(INSTALLED_SCRIPT);
  await context.route(/\/_next\/static\/.+\.css(\?.*)?$/, async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: INSTALLED_CSS(await res.text()) });
  });
  return context;
}

/** The viewport's height on an 852px screen (Playwright's setViewportSize would move the screen with it). */
async function viewportOnScreen(page: Page, height: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: SCREEN.width, height, deviceScaleFactor: 2, mobile: true, screenWidth: SCREEN.width, screenHeight: SCREEN.height });
}

/** The shell's place on the screen in every frame: the top bar's foot, the page's top, the tab bar's box and padding. */
function expectAnchored(label: string, frames: Frame[], { bottom }: { bottom: number }) {
  const at = (f: Frame) => ({ barTop: Math.round(f.barTop! * 2) / 2, frameTop: f.frameTop === null ? null : Math.round(f.frameTop * 2) / 2, tabTop: Math.round(f.bar!.top * 2) / 2, tabBottom: Math.round(f.bar!.bottom * 2) / 2, padding: f.bar!.padding });
  const last = frames.at(-1)!;
  expect(frames[0]!.hydrated, `${label}: the first frame is the server's`).toBe(false);
  expect(last.hydrated, `${label}: the last is the hydrated page`).toBe(true);
  expect(at(last).tabBottom, `${label}: the tab bar on the screen's foot`).toBe(SCREEN.height);
  expect(at(last).padding, `${label}: the home indicator's inset`).toBe(`${bottom}px`);
  const moved = frames.filter((f) => JSON.stringify(at(f)) !== JSON.stringify(at(last)));
  expect(moved.map((f) => ({ view: f.view, ...at(f) })), `${label}: every frame where the hydrated page has it (${frames.length} frames)`).toEqual([]);
}

for (const ios of [{ name: "26.5 (short viewport)", first: { width: 393, height: 793 } }, { name: "26.2 (whole screen)", first: SCREEN }]) {
  test(`iOS's first frames, ${ios.name}: no inset and the real ones later, the shell on the screen's edges in every frame`, async ({ browser, baseURL }) => {
    const context = await iosContext(browser, baseURL!, SCREEN);
    // An earlier launch, settled: iOS reported the insets, and launch-frame.ts kept them.
    {
      const page = await context.newPage();
      await safeAreas(page, INSETS.installed);
      await page.goto("/team");
      await expect.poll(() => page.evaluate(() => localStorage.getItem("uniiverse.launch-insets.v1"))).toBe(JSON.stringify({ s: "393x852@2", p: { t: 59, r: 0, b: 34, l: 0, f: 1 } }));
      await page.close();
    }
    for (const route of PAGES) {
      const page = await context.newPage();
      await viewportOnScreen(page, ios.first.height);
      const { frames } = await launch(page, route, {
        before: () => safeAreas(page, { top: 0, bottom: 0 }),
        // WebKit measures again while the scripts are still held: the whole screen, the real insets.
        whileHeld: async () => {
          await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
          await safeAreas(page, INSETS.installed);
          await viewportOnScreen(page, SCREEN.height);
        },
      });
      expect(frames.some((f) => f.view === ios.first.height), `${route}: frames recorded in iOS's first viewport`).toBe(true);
      expectAnchored(`${ios.name} ${route}`, frames, { bottom: 34 });
      await page.close();
    }
    await context.close();
  });
}

test("the first launch after adding the app guesses nothing; iOS 27's viewport that stays short gets the screen's height from the next launch on", async ({ browser, baseURL }) => {
  // The first launch ever: a short viewport may lie below the status bar (the Simulator's first launch
  // of a new Home Screen app), so nothing is written; what iOS reports is remembered.
  const context = await iosContext(browser, baseURL!, { width: 393, height: 793 });
  const page = await context.newPage();
  await launch(page, "/team", {
    before: () => safeAreas(page, { top: 0, bottom: 0 }),
    whileHeld: async () => {
      expect(await page.evaluate(() => document.getElementById("launch-frame")?.textContent ?? null)).toBe("");
      // iOS 27 in the Simulator: the real insets reported, the viewport still short of the screen.
      await safeAreas(page, INSETS.installed);
    },
  });
  await expect.poll(() => page.evaluate(() => localStorage.getItem("uniiverse.launch-insets.v1"))).toBe(JSON.stringify({ s: "393x852@2", p: { t: 59, r: 0, b: 34, l: 0, f: 1 } }));
  // The next cold launch, the viewport short the whole time: the settled layout in every frame, the
  // tab bar on the screen's foot (not a status bar above it), its padding and the top bar's foot steady.
  const { frames } = await launch(page, "/team", { before: () => safeAreas(page, { top: 0, bottom: 0 }), whileHeld: () => safeAreas(page, INSETS.installed) });
  const rest = frames.at(-1)!;
  expect(rest.view).toBe(793);
  for (const f of frames) {
    expect(Math.round(f.bar!.bottom), "the tab bar on the screen's foot").toBe(SCREEN.height);
    expect(f.bar!.padding).toBe("34px");
    expect(Math.round(f.barTop!)).toBe(Math.round(rest.barTop!));
  }
  await context.close();
});

test("nothing of the launch correction outside the installed app on iOS: a Safari tab and Android's installed app keep plain env() insets", async ({ browser }) => {
  const context = await browser.newContext({ ...PHONE, viewport: { width: 393, height: 793 }, screen: SCREEN });
  const page = await context.newPage();
  await page.goto("/team");
  expect(await page.evaluate(() => ({ style: !!document.getElementById("launch-frame"), screenH: getComputedStyle(document.documentElement).getPropertyValue("--screen-h"), stored: localStorage.getItem("uniiverse.launch-insets.v1") }))).toEqual({ style: false, screenH: "", stored: null });
  // The tab bar on the viewport's own foot.
  expect(await page.evaluate(() => Math.round(document.querySelector("[data-testid=phone-tabbar]")!.getBoundingClientRect().bottom))).toBe(793);
  await context.close();
});
