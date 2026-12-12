import { describe, expect, it } from "vitest";
import { LAUNCH_FRAME_SCRIPT, LAUNCH_INSETS_KEY } from "./launch-frame";

type Insets = { t: number; r: number; b: number; l: number };

/** Runs the script against a stand-in iPhone: its screen, viewport, standalone flag, storage and the insets iOS reports. */
function launch(o: { standalone?: boolean; screen?: [number, number]; inner: [number, number]; stored?: unknown; insets?: Insets; storageThrows?: boolean }) {
  const store = new Map<string, string>();
  if (o.stored !== undefined) store.set(LAUNCH_INSETS_KEY, JSON.stringify(o.stored));
  const appended: { tag: string; textContent?: string; style: { cssText: string }; dataset: Record<string, string>; setAttribute: () => void }[] = [];
  let observer: (() => void) | null = null;
  let observeOptions: unknown = null;
  const listeners: Record<string, () => void> = {};
  let insets = o.insets ?? { t: 0, r: 0, b: 0, l: 0 };
  const make = (tag: string) => ({ tag, textContent: undefined as string | undefined, style: { cssText: "" }, dataset: {} as Record<string, string>, setAttribute() {} });
  const [sw, sh] = o.screen ?? [393, 852];
  const win = {
    navigator: { standalone: "standalone" in o ? o.standalone : true },
    screen: { width: sw, height: sh },
    innerWidth: o.inner[0],
    innerHeight: o.inner[1],
    devicePixelRatio: 3,
    localStorage: {
      getItem: (k: string) => { if (o.storageThrows) throw new Error("blocked"); return store.get(k) ?? null; },
      setItem: (k: string, v: string) => { if (o.storageThrows) throw new Error("blocked"); store.set(k, v); },
    },
    getComputedStyle: () => ({ paddingTop: `${insets.t}px`, paddingRight: `${insets.r}px`, paddingBottom: `${insets.b}px`, paddingLeft: `${insets.l}px` }),
    matchMedia: () => ({ matches: win.innerHeight >= win.innerWidth }),
    ResizeObserver: class { constructor(cb: () => void) { observer = cb; } observe(_el: unknown, opts: unknown) { observeOptions = opts; } },
    addEventListener: (type: string, cb: () => void) => { listeners[type] = cb; },
  };
  const doc = {
    head: { appendChild: (el: ReturnType<typeof make>) => appended.push(el) },
    body: { appendChild: (el: ReturnType<typeof make>) => appended.push(el) },
    createElement: make,
    addEventListener() {},
  };
  new Function("window", "document", LAUNCH_FRAME_SCRIPT)(win, doc);
  return {
    css: appended.find((e) => e.tag === "style")?.textContent ?? null,
    observeOptions: () => observeOptions,
    stored: () => (store.has(LAUNCH_INSETS_KEY) ? JSON.parse(store.get(LAUNCH_INSETS_KEY)!) : null),
    /** iOS reports new insets (the probe's size changes). */
    report(next: Insets, inner?: [number, number]) {
      insets = next;
      if (inner) [win.innerWidth, win.innerHeight] = inner;
      observer?.();
    },
  };
}

const upright = { t: 59, r: 0, b: 34, l: 0 };
const sideways = { t: 0, r: 59, b: 21, l: 59 };

describe("LAUNCH_FRAME_SCRIPT", () => {
  it("does nothing outside the installed app on iOS (a browser tab, Android's installed app)", () => {
    expect(launch({ standalone: false, inner: [393, 852] }).css).toBeNull();
    expect(launch({ standalone: undefined as unknown as boolean, inner: [393, 852], stored: { s: "393x852@3", p: upright } }).css).toBeNull();
  });

  it("gives the screen's height only where the viewport was seen to reach it, guarded by the full screen's width", () => {
    const seen = launch({ inner: [393, 793], stored: { s: "393x852@3", p: { ...upright, f: 1 }, l: { ...sideways, f: 1 } } });
    expect(seen.css).toBe(
      "@media (orientation:portrait) and (width:393px){:root{--screen-h:852px;--boot-safe-top:59px;--boot-safe-right:0px;--boot-safe-bottom:34px;--boot-safe-left:0px}}" +
        "@media (orientation:landscape) and (width:852px){:root{--screen-h:393px;--boot-safe-top:0px;--boot-safe-right:59px;--boot-safe-bottom:21px;--boot-safe-left:59px}}",
    );
    // Nothing remembered and no shortfall: nothing to correct, so no height either.
    expect(launch({ inner: [393, 852] }).css).toBe("");
  });

  it("insets remembered from a viewport that never reached the screen: the insets, not the screen's height", () => {
    const { css } = launch({ inner: [393, 793], stored: { s: "393x852@3", p: upright, l: sideways } });
    expect(css).toContain("@media (orientation:portrait) and (width:393px){:root{--boot-safe-top:59px;--boot-safe-right:0px;--boot-safe-bottom:34px;--boot-safe-left:0px}}");
    expect(css).not.toContain("--screen-h");
  });

  it("phones only: an iPad's installed app is left alone", () => {
    expect(launch({ screen: [820, 1180], inner: [820, 1100], stored: { s: "820x1180@3", p: { ...upright, f: 1 } } }).css).toBeNull();
  });

  it("first launch ever: nothing is guessed from a short viewport (it may lie below the status bar)", () => {
    const run = launch({ inner: [393, 793] });
    expect(run.css).toBe("");
    expect(run.stored()).toBeNull();
  });

  it("ignores what another screen (or Display Zoom) stored, and a shortfall too large to be a status bar", () => {
    expect(launch({ inner: [393, 852], stored: { s: "375x812@3", p: { ...upright, f: 1 } } }).css).toBe("");
    expect(launch({ inner: [393, 600] }).css).toBe("");
  });

  it("remembers the insets iOS reports, per orientation, only at the full screen's width, and never all zero", () => {
    const run = launch({ inner: [393, 793] });
    run.report({ t: 0, r: 0, b: 0, l: 0 });
    expect(run.stored()).toBeNull();
    expect(run.observeOptions()).toEqual({ box: "border-box" });
    run.report(upright, [393, 852]);
    expect(run.stored()).toEqual({ s: "393x852@3", p: { ...upright, f: 1 } });
    run.report(sideways, [852, 393]);
    expect(run.stored()).toEqual({ s: "393x852@3", p: { ...upright, f: 1 }, l: { ...sideways, f: 1 } });
    // A narrower window is not the screen: nothing stored.
    run.report({ t: 24, r: 0, b: 20, l: 0 }, [500, 393]);
    expect(run.stored()).toEqual({ s: "393x852@3", p: { ...upright, f: 1 }, l: { ...sideways, f: 1 } });
  });

  it("the screen's height is learnt from the status bar's inset: a viewport below the status bar (top 0) never gets it", () => {
    // Below the status bar (the Simulator's first launch of a new Home Screen app): bottom only, no flag.
    const below = launch({ inner: [393, 793] });
    below.report({ t: 0, r: 0, b: 34, l: 0 });
    expect(below.stored()).toEqual({ s: "393x852@3", p: { t: 0, r: 0, b: 34, l: 0 } });
    // At the screen's top but still short (iOS 27 for seconds): the status bar's inset sets the flag.
    const short = launch({ inner: [393, 793], stored: below.stored() });
    expect(short.css).not.toContain("--screen-h");
    short.report(upright);
    expect(short.stored()).toEqual({ s: "393x852@3", p: { ...upright, f: 1 } });
    expect(launch({ inner: [393, 793], stored: short.stored() }).css).toContain("--screen-h:852px;--boot-safe-top:59px");
    // Sideways there is no status bar: only a full-height viewport sets the flag.
    const side = launch({ inner: [852, 340] });
    side.report(sideways, [852, 340]);
    expect(side.stored().l).toEqual(sideways);
  });

  it("a partial report while iOS is still measuring never turns a known inset back to 0", () => {
    const run = launch({ inner: [393, 852], stored: { s: "393x852@3", p: { ...upright, f: 1 } } });
    run.report({ t: 59, r: 0, b: 0, l: 0 });
    expect(run.stored()).toEqual({ s: "393x852@3", p: { ...upright, f: 1 } });
    // A viewport short of the screen keeps the remembered full-height flag.
    run.report({ t: 59, r: 0, b: 40, l: 0 }, [393, 793]);
    expect(run.stored()).toEqual({ s: "393x852@3", p: { t: 59, r: 0, b: 40, l: 0, f: 1 } });
  });

  it("refuses values no inset could be, and survives blocked storage", () => {
    expect(launch({ inner: [393, 852], stored: { s: "393x852@3", p: { t: 9999, r: -4, b: "x", l: 0 } } }).css).toContain("--boot-safe-top:0px;--boot-safe-right:0px;--boot-safe-bottom:0px;--boot-safe-left:0px");
    const blocked = launch({ inner: [393, 793], storageThrows: true });
    expect(blocked.css).toBe("");
    blocked.report(upright, [393, 852]);
  });
});
