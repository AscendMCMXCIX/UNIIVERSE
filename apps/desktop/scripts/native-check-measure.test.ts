import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkEntry,
  COUNTS,
  describeMeasured,
  filetimeToEpochMs,
  firstPageExpression,
  folderOutcome,
  gateStart,
  LABEL_LOCAL,
  LABEL_SYNTHETIC,
  launchFigures,
  type MeasureContext,
  measureStarts,
  memoryLeft,
  PAGE_TIMINGS,
  purgeAnswer,
  PURGE_SOURCE,
  readPageTimings,
  SYNC_BYTES,
  TARGETS,
  transferMs,
  watchFirstPage,
  type FirstPage,
  type PageTimings,
  type WatchAnswer,
} from "./native-check-measure.mjs";

/*
  8w's four measurements (PLAN-phase8 8w; ADR 0022), the first three of which the native check makes
  at the end of local mode A, in the disk pass (native-check-measure.mjs): the window's show time
  under ADR 0016's rule, launch to the first page with the check in a Disk start and in a Memory
  start, warm and cold, the gate's time at start and the fresh folder's cost. These tests hold the
  figures' arithmetic, the page's own watch for its first page, the gate probe's and the purge tool's
  answers, the order the series run in, and the words every figure is labelled with. The launches
  themselves are Windows' (native-check.mjs builds the context).
*/

describe("the labels and the targets", () => {
  it("labels every figure as PERFORMANCE.md and encryption-gate.md §7.4 ask", () => {
    expect(LABEL_LOCAL).toBe("local: no network, no cold start");
    expect(LABEL_SYNTHETIC).toBe("local: synthetic data, no network, no cold start");
  });

  it("holds PERFORMANCE.md's targets, 8ac's for the Memory start, and K17's limits", () => {
    expect(TARGETS).toEqual({ frameMedianMs: 1000, laterMedianMs: 1500, laterP95Ms: 2500, coldMs: 3000, memoryMedianMs: 10_000, memoryP95Ms: 15_000, fveMs: 2000, shellAfterFveMs: 250 });
    expect(Object.isFrozen(TARGETS)).toBe(true);
  });

  it("makes seven warm launches and three cold of each start, five of each folder, and seven gate readings", () => {
    expect(COUNTS).toEqual({ warm: 7, cold: 3, folder: 5, gate: 7 });
  });

  it("puts the full sync's transfer at 10 Mbit/s from 8ac's gzipped first sync (an estimate, not a measurement)", () => {
    expect(SYNC_BYTES).toBe(616_244);
    expect(transferMs(SYNC_BYTES, 10_000_000)).toBe(493);
    expect(transferMs(1_250_000, 10_000_000)).toBe(1000);
  });
});

describe("a process's creation time", () => {
  it("turns Windows' FILETIME (100 ns since 1601, as the Win32 tool prints it) into Unix milliseconds, exactly", () => {
    expect(filetimeToEpochMs("116444736000000000")).toBe(0);
    expect(filetimeToEpochMs("134106624001234567")).toBe(Date.UTC(2025, 11, 20, 0, 0, 0, 123));
    expect(filetimeToEpochMs(134106624001234567n.toString())).toBe(1766188800123);
  });

  it("is null for anything else", () => {
    for (const bad of [null, undefined, "", "-1", "12abc", 5, "1e18"]) expect(filetimeToEpochMs(bad)).toBeNull();
  });
});

/** A page as the watch reads it: the selectors it asks for, and a document that can change. */
function fakePage(initial: Partial<PageState>) {
  const state: PageState = { frame: true, stage: false, stop: null, screen: null, failed: false, h1: false, menu: false, path: "/", ...initial };
  const observers: { callback: () => void; on: boolean }[] = [];
  const at = { now: 0 };
  const document = {
    querySelector(selector: string) {
      switch (selector) {
        case "[data-frame]":
          return state.frame ? {} : null;
        case '[data-testid="start-stage"]':
          return state.stage ? {} : null;
        case '[data-testid="start-stop"]':
          return state.stop ? { getAttribute: (name: string) => (name === "data-reason" ? state.stop : null) } : null;
        case '[data-testid="start-session"]':
          return state.screen ? { getAttribute: (name: string) => (name === "data-kind" ? state.screen : null) } : null;
        case '[data-testid="start-failed"]':
          return null;
        case "h1":
          return state.h1 ? {} : null;
        case '[data-testid="account-menu-button"]':
          return state.menu ? {} : null;
        case '[data-testid="account-current-name"]':
          return null;
        default:
          throw new Error(`the watch asked for ${selector}`);
      }
    },
    get body() {
      return { textContent: state.failed ? "UNIIVERSE could not start: the copy" : "the page" };
    },
  };
  class MutationObserver {
    entry: { callback: () => void; on: boolean };
    constructor(callback: () => void) {
      this.entry = { callback, on: false };
      observers.push(this.entry);
    }
    observe() {
      this.entry.on = true;
    }
    disconnect() {
      this.entry.on = false;
    }
  }
  vi.stubGlobal("document", document);
  vi.stubGlobal("location", {
    get pathname() {
      return state.path;
    },
  });
  vi.stubGlobal("MutationObserver", MutationObserver);
  vi.stubGlobal("performance", { timeOrigin: 1_700_000_000_000, now: () => at.now });
  return {
    change(next: Partial<PageState>, now: number) {
      Object.assign(state, next);
      at.now = now;
      for (const observer of observers) if (observer.on) observer.callback();
    },
    observing: () => observers.filter((o) => o.on).length,
  };
}
interface PageState {
  frame: boolean;
  stage: boolean;
  stop: string | null;
  screen: string | null;
  failed: boolean;
  h1: boolean;
  menu: boolean;
  path: string;
}

describe("the page's watch for its first page (watchFirstPage, run in the page over the DevTools protocol)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("waits while the frame or the start's stage shows, and takes the first look at the member's page, with the account's menu, as the first page", async () => {
    const page = fakePage({});
    const watched = watchFirstPage({ named: true, within: 60_000 });
    page.change({ frame: false, stage: true }, 900);
    page.change({ stage: false, h1: true, menu: false }, 1500);
    page.change({ menu: true }, 1720.4);
    await expect(watched).resolves.toEqual({ kind: "page", screen: null, at: 1_700_000_001_720.4, origin: 1_700_000_000_000, already: false });
    expect(page.observing()).toBe(0);
  });

  it("takes the member's page with the account's name as the first page, heading or none: the profile, with the copy still empty, has no heading (release.spec.ts)", async () => {
    const page = fakePage({});
    const watched = watchFirstPage({ named: true, within: 60_000 });
    page.change({ frame: false, stage: true }, 900);
    page.change({ stage: false, menu: true, path: "/overview" }, 1310.6);
    await expect(watched).resolves.toEqual({ kind: "page", screen: null, at: 1_700_000_001_310.6, origin: 1_700_000_000_000, already: false });
  });

  it("takes the sign-in page as a signed-out start's first page, and nothing else", async () => {
    const page = fakePage({});
    const watched = watchFirstPage({ named: false, within: 60_000 });
    page.change({ frame: false, h1: true, path: "/public" }, 800);
    page.change({ path: "/login" }, 950);
    await expect(watched).resolves.toMatchObject({ kind: "page", at: 1_700_000_000_950, already: false });
  });

  it("says so when the page was already there as it began: its time is then no measurement", async () => {
    fakePage({ frame: false, h1: true, menu: true, path: "/team" });
    await expect(watchFirstPage({ named: true, within: 60_000 })).resolves.toMatchObject({ kind: "page", already: true });
  });

  it("ends at a start screen or a stop, naming it by the app's own word, and at a failed start", async () => {
    const screen = fakePage({});
    const watched = watchFirstPage({ named: true, within: 60_000 });
    screen.change({ frame: false, screen: "connectionNeeded" }, 3000);
    await expect(watched).resolves.toMatchObject({ kind: "screen", screen: "connectionNeeded", already: false });
    vi.unstubAllGlobals();
    const stop = fakePage({});
    const stopped = watchFirstPage({ named: true, within: 60_000 });
    stop.change({ frame: false, stop: "storeError" }, 2000);
    await expect(stopped).resolves.toMatchObject({ kind: "stop", screen: "storeError" });
    vi.unstubAllGlobals();
    const failed = fakePage({});
    const failing = watchFirstPage({ named: true, within: 60_000 });
    failed.change({ frame: false, failed: true }, 2500);
    await expect(failing).resolves.toMatchObject({ kind: "failed", screen: null });
  });

  it("gives up after its time, with no time of its own", async () => {
    vi.useFakeTimers();
    const page = fakePage({});
    const watched = watchFirstPage({ named: true, within: 30_000 });
    page.change({ frame: false, stage: true }, 1000);
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(watched).resolves.toEqual({ kind: "none", screen: null, at: null, origin: 1_700_000_000_000, already: false });
    expect(page.observing()).toBe(0);
  });

  it("is sent as one expression that calls the same function with its options", async () => {
    const expression = firstPageExpression({ named: false, within: 45_000 });
    expect(expression).toContain('{"named":false,"within":45000}');
    expect(expression.startsWith("(")).toBe(true);
    const page = fakePage({});
    const watched = new Function(`return ${expression};`)() as Promise<FirstPage>;
    page.change({ frame: false, h1: true, path: "/login" }, 700);
    await expect(watched).resolves.toMatchObject({ kind: "page", at: 1_700_000_000_700 });
  });
});

describe("the page's timings (readPageTimings)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads the document's origin, its paints and the IPC calls' commands and times, and nothing of the page's content", () => {
    vi.stubGlobal("performance", {
      timeOrigin: 1_700_000_000_000,
      getEntriesByType: (type: string) =>
        type === "navigation"
          ? [{ responseEnd: 95.2, domContentLoadedEventEnd: 610.5, loadEventEnd: 640 }]
          : type === "resource"
            ? [
                { name: "https://tauri.localhost/assets/index.js", startTime: 100, responseEnd: 300 },
                { name: "http://ipc.localhost/session_status", startTime: 650, responseEnd: 700 },
                { name: "http://ipc.localhost/plugin%3Aevent%7Clisten", startTime: 660, responseEnd: 661 },
                { name: "https://ipc.localhost/session_status?x=1", startTime: 710, responseEnd: 1310 },
                { name: "http://ipc.localhost/%E0%A4%A", startTime: 720, responseEnd: 721 },
              ]
            : [],
      getEntriesByName: (name: string) => (name === "first-paint" ? [{ startTime: 420 }] : []),
    });
    expect(readPageTimings()).toEqual({
      origin: 1_700_000_000_000,
      responseEnd: 95.2,
      domContentLoaded: 610.5,
      load: 640,
      firstPaint: 420,
      firstContentfulPaint: null,
      ipc: [
        { command: "session_status", start: 650, end: 700 },
        { command: "plugin:event|listen", start: 660, end: 661 },
        { command: "session_status", start: 710, end: 1310 },
      ],
    });
  });

  it("is sent as an expression that calls it", () => {
    expect(PAGE_TIMINGS).toBe(`(${readPageTimings.toString()})()`);
  });
});

describe("the check among the start's calls (checkEntry)", () => {
  it("is the second session_status: the first reads the status, the second refreshes it (start.ts)", () => {
    const ipc = [
      { command: "session_status", start: 650, end: 700 },
      { command: "web_folder_mode", start: 701, end: 702 },
      { command: "session_status", start: 900, end: 1400 },
      { command: "session_status", start: 5000, end: 5010 },
    ];
    expect(checkEntry(ipc)).toEqual({ command: "session_status", start: 900, end: 1400 });
    expect(checkEntry([...ipc].reverse())).toEqual({ command: "session_status", start: 900, end: 1400 });
  });

  it("is none in a start that read its status once (signed out: no check)", () => {
    expect(checkEntry([{ command: "session_status", start: 650, end: 700 }])).toBeNull();
    expect(checkEntry([])).toBeNull();
  });
});

const created = "134106624000000000"; // 2025-12-20T00:00:00Z
const createdMs = Date.UTC(2025, 11, 20);
const watch = (shown: number | null, found: number | null = 0.05): WatchAnswer => ({ pid: 4242, created, found, lastHidden: found, hiddenLooks: 3, shown, exitCode: null });
const timings = (origin: number, extra: Partial<PageTimings> = {}): PageTimings => ({
  origin,
  responseEnd: 60,
  domContentLoaded: 400,
  load: 430,
  firstPaint: 380.4,
  firstContentfulPaint: null,
  ipc: [
    { command: "session_status", start: 450, end: 470 },
    { command: "session_status", start: 480, end: 1180.6 },
  ],
  ...extra,
});

describe("one launch's figures (launchFigures)", () => {
  it("counts every time from the process's creation, in whole milliseconds", () => {
    const origin = createdMs + 520;
    expect(launchFigures({ watch: watch(1.2345), page: { kind: "page", screen: null, at: createdMs + 2300.6, origin, already: false }, timings: timings(origin) })).toEqual({
      foundMs: 50,
      shownMs: 1235,
      documentMs: 580,
      loadEndMs: 950,
      framePaintMs: 900,
      checkEndMs: 1701,
      checkMs: 701,
      firstPageMs: 2301,
      reached: true,
      late: false,
      outcome: "page",
      screen: null,
      reloaded: false,
    });
  });

  it("keeps a late or another document's first page apart, and a launch that reached no page has no first page", () => {
    const origin = createdMs + 520;
    expect(launchFigures({ watch: watch(1.1), page: { kind: "page", screen: null, at: createdMs + 3000, origin, already: true }, timings: timings(origin) })).toMatchObject({ late: true, reached: true, firstPageMs: 3000 });
    expect(launchFigures({ watch: watch(1.1), page: { kind: "page", screen: null, at: createdMs + 3000, origin: origin + 900, already: false }, timings: timings(origin) })).toMatchObject({ reloaded: true });
    expect(launchFigures({ watch: watch(1.1), page: { kind: "screen", screen: "connectionNeeded", at: createdMs + 15_000, origin, already: false }, timings: timings(origin) })).toMatchObject({
      reached: false,
      firstPageMs: null,
      outcome: "screen",
      screen: "connectionNeeded",
    });
  });

  it("has no time it could not read", () => {
    expect(launchFigures({ watch: null, page: null, timings: null })).toEqual({
      foundMs: null,
      shownMs: null,
      documentMs: null,
      loadEndMs: null,
      framePaintMs: null,
      checkEndMs: null,
      checkMs: null,
      firstPageMs: null,
      reached: false,
      late: false,
      outcome: "none",
      screen: null,
      reloaded: false,
    });
    const origin = createdMs + 520;
    expect(launchFigures({ watch: { ...watch(null, null), created: null }, page: { kind: "page", screen: null, at: createdMs + 2000, origin, already: false }, timings: timings(origin, { firstPaint: null, ipc: [] }) })).toMatchObject({
      foundMs: null,
      shownMs: null,
      framePaintMs: null,
      checkEndMs: null,
      checkMs: null,
      firstPageMs: null,
      reached: true,
    });
  });
});

describe("the gate's reading at start (gate_probe --start)", () => {
  const line = (value: unknown) => JSON.stringify(value);
  const full = { copy: "disk", waitedMs: 140, fveMs: 41, shellMs: 138 };

  it("reads the mode's wait and each reader's answer, the window's folder's own reading in a Disk start, then the full reading's", () => {
    expect(gateStart(line({ copy: "disk", waitedMs: 52, fveMs: 41, shellMs: null, webFolderMs: 9, full }))).toEqual({ copy: "disk", waitedMs: 52, fveMs: 41, shellMs: null, webFolderMs: 9, full });
    expect(gateStart(line({ copy: "memory", waitedMs: 2251, fveMs: null, shellMs: null, webFolderMs: null, full: { copy: "memory", waitedMs: 5003, fveMs: null, shellMs: null } }))?.waitedMs).toBe(2251);
  });

  it("refuses a line that is not the probe's", () => {
    for (const bad of [
      "",
      "not json",
      line([]),
      line({ copy: "both", waitedMs: 1, fveMs: 1, shellMs: 1, webFolderMs: null, full }),
      line({ copy: "disk", waitedMs: -1, fveMs: 1, shellMs: 1, webFolderMs: null, full }),
      line({ copy: "disk", waitedMs: 1.5, fveMs: 1, shellMs: 1, webFolderMs: null, full }),
      line({ copy: "disk", waitedMs: 1, fveMs: "1", shellMs: 1, webFolderMs: null, full }),
      line({ copy: "disk", waitedMs: 1, fveMs: 1, shellMs: 1, webFolderMs: 1 }),
      line({ copy: "disk", waitedMs: 1, fveMs: 1, shellMs: 1, webFolderMs: 1, full: { ...full, copy: "other" } }),
      line({ copy: "disk", waitedMs: 1, fveMs: 1, shellMs: 1, full }),
      line({ copy: "disk", waitedMs: 1, fveMs: 1, shellMs: 1, webFolderMs: 0.5, full }),
      line({ copy: "memory", waitedMs: 1, fveMs: 1, shellMs: 1, webFolderMs: 3, full }),
    ])
      expect(gateStart(bad), bad).toBeNull();
  });
});

describe("the operating system's file cache, emptied before a cold launch (the purge tool)", () => {
  it("flushes the modified list, then purges the standby list, with the privilege that needs, and prints three values", () => {
    expect(PURGE_SOURCE).toContain('NtSetSystemInformation(80, ref flush, 4)');
    expect(PURGE_SOURCE).toContain("int flush = 3");
    expect(PURGE_SOURCE).toContain("int purge = 4");
    expect(PURGE_SOURCE).toContain('"SeProfileSingleProcessPrivilege"');
    expect(PURGE_SOURCE.indexOf("ref flush")).toBeLessThan(PURGE_SOURCE.indexOf("ref purge"));
  });

  it("reads its answer: done only when the purge returned 0", () => {
    expect(purgeAnswer('{"privilege":true,"flushed":"0x00000000","purged":"0x00000000"}')).toEqual({ ok: true, privilege: true, flushed: "0x00000000", purged: "0x00000000" });
    expect(purgeAnswer('{"privilege":false,"flushed":"0xC0000061","purged":"0xC0000061"}')).toEqual({ ok: false, privilege: false, flushed: "0xC0000061", purged: "0xC0000061" });
    for (const bad of ["", "{}", '{"privilege":true,"flushed":"0","purged":"zero"}', "[1]"]) expect(purgeAnswer(bad), bad).toBeNull();
  });
});

describe("what the Memory start leaves for the sync (memoryLeft)", () => {
  it("is 8ac's target less the start's own part and the full sync's transfer at 10 Mbit/s", () => {
    expect(memoryLeft({ median: 4000, p95: 5000 })).toEqual({ transferMs: 493, medianLeftMs: 10_000 - 4000 - 493, p95LeftMs: 15_000 - 5000 - 493 });
  });
});

describe("the folder's outcome (encryption-gate.md §3.1)", () => {
  it("keeps a fresh folder at each Memory start only while the Memory start and the frame meet their targets", () => {
    expect(folderOutcome({ memoryMedianMs: 9000, memoryP95Ms: 14_000, frameMedianMs: 900 })).toEqual({ outcome: "fresh", why: [] });
    expect(folderOutcome({ memoryMedianMs: 10_001, memoryP95Ms: 14_000, frameMedianMs: 900 })).toEqual({ outcome: "kept", why: ["the Memory start's median 10,001 ms is over 10,000 ms"] });
    expect(folderOutcome({ memoryMedianMs: 9000, memoryP95Ms: 15_001, frameMedianMs: 1001 })).toEqual({
      outcome: "kept",
      why: ["the Memory start's p95 15,001 ms is over 15,000 ms", "the frame's median 1,001 ms is over 1,000 ms"],
    });
  });

  it("decides nothing without its figures", () => {
    expect(folderOutcome({ memoryMedianMs: null, memoryP95Ms: 14_000, frameMedianMs: 900 })).toEqual({ outcome: null, why: ["no Memory start was measured"] });
    expect(folderOutcome({ memoryMedianMs: 9000, memoryP95Ms: 14_000, frameMedianMs: null })).toEqual({ outcome: null, why: ["no frame was measured"] });
  });
});

// ---- The series (measureStarts), on a context that plays the machine ------------------------------
type Call = string;
/** A launch the fake machine makes: shown at `shown` s, its first page at `page` ms, the check answered at 1,700 ms. */
function machine({ limitMs = 15 * 60_000, elapsedMs = 3 * 60_000, step = 0, signIn = { copy: "disk" as "disk" | "memory" | null, why: null as string | null }, memorySignIn = { copy: "memory" as "disk" | "memory" | null, why: null as string | null }, throwAt = -1, throwWith = "the Win32 tool's watch gave no answer", resetThrowsAt = -1, gate = true, lateAt = [] as number[] } = {}) {
  const calls: Call[] = [];
  const lines: string[] = [];
  let removed = false;
  let launches = 0;
  let resets = 0;
  let clock = elapsedMs;
  const context: MeasureContext = {
    windows: true,
    inDiskPass: () => true,
    elapsedMs: () => clock,
    limitMs,
    reset: async () => {
      calls.push("reset");
      if (resets++ === resetThrowsAt) throw new Error("the reset's processes could not be listed");
      return { ok: true, why: null };
    },
    diskPass: async (action) => {
      calls.push(action);
      removed = action === "RemovePath";
      return { ok: true, note: `${action} done` };
    },
    signIn: async () => {
      calls.push(`signIn ${removed ? "memory" : "disk"}`);
      clock += step;
      return removed ? memorySignIn : signIn;
    },
    launch: async ({ named, folder }) => {
      const n = launches++;
      calls.push(`launch ${named ? "named" : "signedOut"}${folder ? " kept" : ""}`);
      clock += step;
      if (n === throwAt) throw new Error(throwWith);
      const origin = createdMs + 500;
      const first = removed ? (named ? 4000 + n : 1500 + (folder ? 0 : 300)) : 2000 + n;
      return {
        watch: watch(removed ? 1.4 : 0.9),
        page: { kind: "page", screen: null, at: createdMs + first, origin, already: lateAt.includes(n) },
        timings: timings(origin),
        closed: true,
        why: null,
      };
    },
    purge: async () => {
      calls.push("purge");
      return { ok: true, why: null };
    },
    gate: async () => {
      calls.push(`gate ${removed ? "memory" : "disk"}`);
      return gate ? { copy: removed ? "memory" : "disk", waitedMs: removed ? 30 : 60, fveMs: 25, shellMs: removed ? null : 55, webFolderMs: removed ? null : 40, full: { copy: removed ? "memory" : "disk", waitedMs: 120, fveMs: 25, shellMs: 110 } } : null;
    },
    keptFolder: () => "D:\\run\\kept",
    note: (line) => lines.push(line),
  };
  return { context, calls, lines };
}

describe("the series (measureStarts)", () => {
  it("measures the Disk start in the disk pass, then the Memory start with the access path removed, and always adds it back", async () => {
    const { context, calls } = machine();
    const measured = await measureStarts(context);
    const expected = [
      "reset",
      ...Array(7).fill("gate disk"),
      "signIn disk",
      ...Array(7).fill("launch named"),
      ...Array.from({ length: 3 }, () => ["purge", "launch named"]).flat(),
      "reset",
      "RemovePath",
      ...Array(7).fill("gate memory"),
      ...Array(6).fill("launch signedOut"),
      ...Array(6).fill("launch signedOut kept"),
      "signIn memory",
      ...Array(7).fill("launch named"),
      ...Array.from({ length: 3 }, () => ["purge", "launch named"]).flat(),
      "reset",
      "AddPath",
    ];
    expect(calls).toEqual(expected);
    expect(measured.disk.warm).toHaveLength(7);
    expect(measured.disk.cold).toHaveLength(3);
    expect(measured.memory.warm).toHaveLength(7);
    expect(measured.memory.cold).toHaveLength(3);
    // The first launch of each folder kind makes its folder: never counted.
    expect(measured.memory.fresh).toHaveLength(5);
    expect(measured.memory.kept).toHaveLength(5);
    expect(measured.disk.gate).toHaveLength(7);
    expect(measured.memory.gate).toHaveLength(7);
    expect(measured.problems).toEqual([]);
    expect(measured.stopped).toBeNull();
  });

  it("adds the access path back even when a Memory launch throws, and says what stopped it", async () => {
    const { context, calls } = machine({ throwAt: 12 });
    const measured = await measureStarts(context);
    expect(calls.slice(-2)).toEqual(["reset", "AddPath"]);
    expect(measured.problems).toEqual(["a launch (Memory, a fresh folder, signed out) failed: the Win32 tool's watch gave no answer"]);
  });

  it("starts no launch the step's limit could cut short, and says where it stopped: then the Memory start's part is not begun", async () => {
    const { context, calls } = machine({ elapsedMs: 9 * 60_000, step: 20_000 });
    const measured = await measureStarts(context);
    expect(measured.stopped).toMatch(/^the step's time: 7\d\d s of the step's 900 had passed; /);
    expect(calls).not.toContain("RemovePath");
    expect(calls.at(-1)).toBe("launch named");
    expect(measured.disk.warm).toHaveLength(7);
    expect(measured.disk.cold).toHaveLength(2);
  });

  it("stopped by the step's limit inside the Memory start's part, still resets and adds the access path back", async () => {
    const { context, calls } = machine({ elapsedMs: 5 * 60_000, step: 20_000 });
    const measured = await measureStarts(context);
    expect(measured.stopped).toMatch(/^the step's time: /);
    expect(calls).toContain("RemovePath");
    expect(calls.slice(-2)).toEqual(["reset", "AddPath"]);
    expect(measured.memory.fresh).toHaveLength(5);
    expect(measured.memory.kept).toHaveLength(5);
    expect(measured.memory.warm).toHaveLength(0);
  });

  it("adds the access path back even when the last reset throws", async () => {
    const { context, calls } = machine({ resetThrowsAt: 2 });
    const measured = await measureStarts(context);
    expect(calls.slice(-2)).toEqual(["reset", "AddPath"]);
    expect(measured.problems).toEqual(["the reset after the Memory start failed: the reset's processes could not be listed"]);
  });

  it("says each problem without a path it held (a path names the Windows account)", async () => {
    const { context } = machine({ throwAt: 0, throwWith: "spawn C:\\Users\\runner\\app\\uniiverse.exe ENOENT", memorySignIn: { copy: null, why: "D:\\a\\_temp\\x could not be read" } });
    const measured = await measureStarts(context);
    expect(measured.problems).toEqual(["a launch (Disk, warm) failed: spawn <path> ENOENT", "the Memory start's sign-in: <path> could not be read"]);
    expect(describeMeasured(measured).join("\n")).not.toMatch(/[A-Za-z]:\\/);
  });

  it("skips a start whose sign-in did not open the app in its mode, with why", async () => {
    const { context, calls } = machine({ signIn: { copy: "memory", why: null }, memorySignIn: { copy: null, why: "the app's page did not open" } });
    const measured = await measureStarts(context);
    expect(measured.disk.warm).toHaveLength(0);
    expect(measured.memory.warm).toHaveLength(0);
    expect(measured.problems).toEqual(["the Disk start's sign-in: the start was a Memory start, not a Disk start", "the Memory start's sign-in: the app's page did not open"]);
    expect(calls).toContain("AddPath");
  });

  it("says how many of a folder kind's launches its figures count, a late one left out (run 50560316934: 4 of 5)", async () => {
    // Launches 0-9 are the Disk start's; 10 is the fresh folders' uncounted first, 11-15 the counted ones; 16 the kept folder's first.
    const { context } = machine({ lateAt: [12] });
    const text = describeMeasured(await measureStarts(context)).join("\n");
    expect(text).toMatch(/a fresh folder at each start, as the build makes it, 5 launches \(4 counted; 1 late, left out\), 1,800 ms median/);
    expect(text).toMatch(/one folder kept between launches \(WEBVIEW2_USER_DATA_FOLDER\), 5 launches, 1,500 ms median/);
  });

  it("describes each series with its label, its counts and its targets, and prints no path", async () => {
    const { context } = machine();
    const lines = describeMeasured(await measureStarts(context));
    const text = lines.join("\n");
    expect(lines.every((line) => line.includes(LABEL_LOCAL))).toBe(true);
    expect(text).toContain("on the Windows runner, with Defender's real-time protection off");
    expect(text).toMatch(/Disk start, warm \(7 of 7 launches reached the member's page\): .*window shown 900 ms median/);
    expect(text).toMatch(/first page with the check 2,003 ms median \(p95 2,006/);
    expect(text).toMatch(/Disk start, warm .*the app's document arrived \(ContentLoading: where the window would show at the frame's first paint\) 560 ms median.*its load ended \(NavigationCompleted: where ADR 0016's rule shows it\) 930 ms median/);
    expect(text).toContain("the frame's target, 1,000 ms median: met");
    expect(text).toContain("a later start's, 1,500 ms median and 2,500 ms p95: missed");
    expect(text).toMatch(/Disk start, cold \(the standby list purged before each; 3 of 3/);
    expect(text).toContain("a start after a reboot's, 3,000 ms: met");
    expect(text).toMatch(/Memory start, warm .*window shown 1,400 ms median/);
    expect(text).toContain("the frame's target, 1,000 ms median: missed");
    expect(text).toMatch(/the gate at start .*Disk, 7 readings: the mode waited 60 ms median/);
    expect(text).toMatch(/Disk, 7 readings: .*the window's folder's own reading \(a Disk start's second\) 40 ms median \(max 40\) in 7 of 7; the gate's time before the window's web view 100 ms median \(max 100\)/);
    expect(text).toMatch(/Memory, 7 readings: .*the window's folder's own reading \(a Disk start's second\) in 0 of 7; the gate's time before the window's web view 30 ms median \(max 30\)/);
    expect(text).toContain("K17's limits, fveapi 2,000 ms and the shell 250 ms after it: met");
    expect(text).toMatch(/the fresh folder's cost .*: 300 ms at the median/);
    expect(text).toMatch(/leaves 5,482 ms at the median and 10,479 ms at the p95 for the full sync's apply/);
    expect(text).not.toMatch(/[A-Za-z]:\\/);
  });
});
