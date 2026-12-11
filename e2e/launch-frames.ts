import { expect, type Page } from "./test";

/*
  A launch recorded frame by frame (e2e/cold-launch.spec.ts, and its WebKit mirror in
  e2e/webkit.spec.ts): the shell's geometry on every frame the browser draws, from the server's first
  frame, with the app's scripts held back, to the hydrated page at rest. docs/MOBILE.md, "The
  installed app's cold launch".
*/

/** One frame's shell geometry. */
export interface Frame {
  hydrated: boolean;
  bar: { shown: boolean; top: number; bottom: number; height: number; position: string; padding: string } | null;
  barTop: number | null;
  frameTop: number | null;
  mainPadding: string | null;
  html: number;
  view: number;
  width: number;
}

/** Started before the page's own scripts: records the shell's geometry on every frame the browser draws, until stopped. */
export const RECORD = () => {
  const w = window as unknown as { __frames: unknown[]; __stop?: boolean };
  w.__frames = [];
  const read = () => {
    const bar = document.querySelector<HTMLElement>("[data-testid=phone-tabbar]");
    const top = document.querySelector<HTMLElement>("[data-testid=mobile-topbar]");
    const frame = document.querySelector<HTMLElement>("[data-testid=page-frame]");
    const main = document.getElementById("content");
    if (!bar || !top || !main) return;
    const b = bar.getBoundingClientRect();
    const style = getComputedStyle(bar);
    w.__frames.push({
      // MobileNav's effects have run: the bar's measured padding is set on phones (useTopBarHeight).
      hydrated: !!top.style.getPropertyValue("--bar-pad"),
      bar: { shown: style.display !== "none", top: b.top, bottom: b.bottom, height: b.height, position: style.position, padding: style.paddingBottom },
      barTop: top.getBoundingClientRect().bottom,
      frameTop: frame ? frame.getBoundingClientRect().top : null,
      mainPadding: getComputedStyle(main).paddingBottom,
      html: document.documentElement.getBoundingClientRect().height,
      view: window.innerHeight,
      width: window.innerWidth,
    });
  };
  const tick = () => {
    read();
    if (!w.__stop && w.__frames.length < 5000) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

/** iOS's answers in the installed app: navigator.standalone, and every display-mode query as standalone. */
export const INSTALLED_SCRIPT = () => {
  Object.defineProperty(Navigator.prototype, "standalone", { get: () => true });
  const real = window.matchMedia.bind(window);
  window.matchMedia = (q: string) => {
    if (!/display-mode/.test(q)) return real(q);
    const matches = /standalone|fullscreen|minimal-ui|window-controls-overlay/.test(q);
    return { matches, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false } as unknown as MediaQueryList;
  };
};

/** The stylesheet's display-mode queries, answered as the Home Screen app: Chromium cannot emulate display-mode in CSS. */
export const INSTALLED_CSS = (css: string) => css.replace(/\(\s*display-mode\s*:\s*(standalone|fullscreen|minimal-ui|window-controls-overlay)\s*\)/g, "(min-width:0px)");

/** Holds the app's scripts back until released (the server's HTML and styles are drawn; nothing of the app runs). */
export async function holdScripts(page: Page): Promise<() => void> {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/_next\/static\/chunks\/.+\.js(\?.*)?$/, async (route) => {
    await held;
    await route.continue().catch(() => undefined);
  });
  return release;
}

/**
 * Opens `route` as a launch: the scripts held until the first frames are drawn and read, then
 * released; returns every recorded frame once the page has hydrated and settled.
 */
export async function launch(page: Page, route: string, { holdMs = 0, before, whileHeld }: { holdMs?: number; before?: () => Promise<void>; whileHeld?: () => Promise<void> } = {}) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  if (before) await before();
  const release = await holdScripts(page);
  await page.goto(route, { waitUntil: "domcontentloaded" });
  // The server's frame is drawn: frames recorded, none hydrated.
  await expect.poll(() => page.evaluate(() => (window as unknown as { __frames: unknown[] }).__frames.length), { message: `${route}: frames drawn before the scripts run` }).toBeGreaterThan(2);
  if (holdMs) await page.waitForTimeout(holdMs);
  if (whileHeld) await whileHeld();
  const held = await page.evaluate(() => (window as unknown as { __frames: Frame[] }).__frames.at(-1)!);
  expect(held.hydrated, `${route}: still the server's frame`).toBe(false);
  release();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __frames: Frame[] }).__frames.some((f) => f.hydrated)), { message: `${route}: hydrated` }).toBe(true);
  await page.waitForLoadState("networkidle");
  // A few frames at rest after hydration.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
  const frames = await page.evaluate(() => {
    const w = window as unknown as { __frames: Frame[]; __stop?: boolean };
    w.__stop = true;
    return w.__frames;
  });
  expect(errors, `${route}: no uncaught error (hydration mismatches included)`).toEqual([]);
  return { held, frames };
}

const round = (n: number | null) => (n === null ? null : Math.round(n * 2) / 2);
/** What must not change between frames: the shell's geometry. */
const shape = (f: Frame) => ({
  bar: f.bar && { shown: f.bar.shown, top: round(f.bar.top), bottom: round(f.bar.bottom), height: round(f.bar.height), position: f.bar.position, padding: f.bar.padding },
  barTop: round(f.barTop),
  frameTop: round(f.frameTop),
  mainPadding: f.mainPadding,
  html: round(f.html),
  view: f.view,
});

/** Every frame of the launch, from the first drawn to the hydrated page at rest, has the shell where it rests. */
export function expectSteady(route: string, frames: Frame[], { upright, bottom }: { upright: boolean; bottom: number }) {
  const first = frames[0]!;
  const last = frames.at(-1)!;
  expect(first.hydrated, `${route}: the first recorded frame is the server's`).toBe(false);
  expect(last.hydrated, `${route}: the last is the hydrated page`).toBe(true);
  // The same geometry on every frame: the first frame is the final layout.
  const moved = frames.filter((f) => JSON.stringify(shape(f)) !== JSON.stringify(shape(last)));
  expect(moved.map(shape), `${route}: every frame as the hydrated page (${frames.length} frames)`).toEqual([]);
  expect(shape(first), `${route}: the first frame is the final layout`).toEqual(shape(last));
  if (upright) {
    // The tab bar is fixed on the screen's foot, its padding the home indicator's inset, nothing under it.
    expect(last.bar!.shown, `${route}: the tab bar shows`).toBe(true);
    expect(last.bar!.position).toBe("fixed");
    expect(Math.abs(last.bar!.bottom - last.view), `${route}: the tab bar on the screen's foot (no band under it)`).toBeLessThanOrEqual(0.5);
    expect(last.bar!.padding, `${route}: the tab bar's padding is the home indicator's inset`).toBe(`${bottom}px`);
  } else {
    expect(last.bar!.shown, `${route}: no tab bar held sideways`).toBe(false);
  }
  // The root is the viewport's height: the installed app's rule never makes a page taller than the screen where the viewport is right.
  expect(Math.abs(last.html - last.view), `${route}: the root is the screen's height`).toBeLessThanOrEqual(0.5);
}

