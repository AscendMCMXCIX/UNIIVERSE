import { describe, expect, it } from "vitest";
import { AUDIT, figure, gamePlan, LABEL, linuxTree, pictureKind, processKind, pullPlan, summary, ussBytes, windowsAppMemory } from "./memory-prototype-plan.mjs";

/*
  The memory-only prototype's plan (PLAN-phase8 8ac; memory-prototype-plan.mjs): how production's
  volume at the audit of 3 Nov 2026 is laid over the demo's synthetic accounts, the pulls of the
  hour, the figures' summaries and labels, and the whole app's memory read from each system's
  processes. The measurements themselves run in a browser (scripts/memory-prototype.mjs).
*/

describe("the games of production's volume", () => {
  const plan = gamePlan(AUDIT);
  const rows = plan.flat();

  it("are the audit's 4,951 account games of 3,670 distinct games, over the members' 11 accounts", () => {
    expect(AUDIT).toEqual({ accountGames: 4951, distinctGames: 3670, accounts: 11 });
    expect(plan).toHaveLength(3670);
    expect(rows).toHaveLength(4951);
    expect(plan.filter((accounts) => accounts.length === 2)).toHaveLength(4951 - 3670);
    expect(plan.every((accounts) => accounts.length === 1 || accounts.length === 2)).toBe(true);
  });

  it("gives a game played together two different accounts, and each account its share, within one game", () => {
    for (const accounts of plan) expect(new Set(accounts).size).toBe(accounts.length);
    const counts = Array.from({ length: 11 }, (_, account) => rows.filter((a) => a === account).length);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(4951);
  });

  it("spreads the games played together through the season, not at one end of it", () => {
    const half = plan.slice(0, 1835).filter((accounts) => accounts.length === 2).length;
    expect(Math.abs(half - (4951 - 3670) / 2)).toBeLessThanOrEqual(1);
  });

  it("refuses counts no plan can meet", () => {
    expect(() => gamePlan({ distinctGames: 10, accountGames: 9, accounts: 3 })).toThrow(/between/);
    expect(() => gamePlan({ distinctGames: 10, accountGames: 21, accounts: 3 })).toThrow(/between/);
    expect(() => gamePlan({ distinctGames: 10, accountGames: 12, accounts: 1 })).toThrow(/two accounts/);
    expect(gamePlan({ distinctGames: 4, accountGames: 4, accounts: 1 })).toEqual([[0], [0], [0], [0]]);
  });
});

describe("the hour's pulls", () => {
  it("are one every 3 minutes, an account's refresh each, round the accounts", () => {
    const pulls = pullPlan({ minutes: 60, every: 3, accounts: 11 });
    expect(pulls).toHaveLength(20);
    expect(pulls.map((pull) => pull.minute)).toEqual(Array.from({ length: 20 }, (_, i) => 3 * (i + 1)));
    expect(pulls.map((pull) => pull.account)).toEqual(Array.from({ length: 20 }, (_, i) => i % 11));
    expect(pullPlan({ minutes: 2, every: 3, accounts: 11 })).toEqual([]);
    expect(() => pullPlan({ minutes: 60, every: 0, accounts: 11 })).toThrow();
  });
});

describe("the figures", () => {
  it("summarise a measurement: its count, median, 95th percentile (nearest rank), least and most", () => {
    expect(summary([5, 1, 4, 2, 3])).toEqual({ n: 5, median: 3, p95: 5, min: 1, max: 5 });
    expect(summary([4, 1, 3, 2])).toEqual({ n: 4, median: 2.5, p95: 4, min: 1, max: 4 });
    const twenty = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(summary(twenty)?.p95).toBe(19);
    expect(summary([])).toBeNull();
  });

  it("carry the label every figure of the prototype has (8w: no cold start either, ADR 0022)", () => {
    expect(LABEL).toBe("local: synthetic data, no network, no cold start");
    expect(figure("load", 1234.5, "ms")).toBe("load: 1235 ms (local: synthetic data, no network, no cold start)");
    expect(figure("app memory", 402_653_184, "MB")).toBe("app memory: 384.0 MB (local: synthetic data, no network, no cold start)");
    expect(figure("app memory", null, "MB")).toBe("app memory: not read (local: synthetic data, no network, no cold start)");
  });
});

describe("the pictures the page asks the image scheme for (8w: P, encryption-gate.md §6.3)", () => {
  it("names each by its kind: members' avatars and banners, public or not, the team's branding, Data Dragon's and CommunityDragon's art", () => {
    expect(pictureKind("https://imagecache.localhost/server/api/avatars/u1?v=3")).toBe("avatar");
    expect(pictureKind("https://imagecache.localhost/server/api/public/avatars/u1?v=3")).toBe("avatar");
    expect(pictureKind("http://imagecache.localhost/server/api/card-banners/u1?v=2")).toBe("banner");
    expect(pictureKind("https://imagecache.localhost/server/api/public/card-banners/u1?v=2")).toBe("banner");
    expect(pictureKind("https://imagecache.localhost/server/api/branding/logo?v=1")).toBe("branding");
    expect(pictureKind("https://imagecache.localhost/ddragon/cdn/14.1.1/img/champion/Ahri.png")).toBe("ddragon");
    expect(pictureKind("imagecache://localhost/cdragon/latest/x.png")).toBe("cdragon");
    expect(pictureKind("https://imagecache.localhost:4321/server/api/avatars/u1")).toBe("avatar");
    expect(pictureKind("https://imagecache.localhost/server/api/other/u1")).toBe("other");
  });

  it("names nothing that is not the image scheme's", () => {
    for (const url of ["https://tauri.localhost/team", "https://imagecache.example/server/api/avatars/u1", "https://example.com/server/api/avatars/u1", "data:image/png;base64,AAAA", "not a url"]) expect(pictureKind(url), url).toBeNull();
  });
});

describe("the whole app's memory", () => {
  it("on Linux: the private pages (clean and dirty) of each of the browser's processes, from smaps_rollup", () => {
    const rollup = ["00400000-7fff0000 ---p 00000000 00:00 0 [rollup]", "Rss:              204800 kB", "Pss:              150000 kB", "Private_Clean:      1024 kB", "Private_Dirty:     99840 kB", "Shared_Clean:     50000 kB"].join("\n");
    expect(ussBytes(rollup)).toBe((1024 + 99840) * 1024);
    expect(ussBytes("")).toBeNull();
    // The browser and every process under it, by parent; not its parent, not a stranger.
    const stats = [
      { pid: 1, ppid: 0 },
      { pid: 100, ppid: 1 },
      { pid: 101, ppid: 100 },
      { pid: 102, ppid: 101 },
      { pid: 103, ppid: 100 },
      { pid: 200, ppid: 1 },
    ];
    expect(linuxTree(stats, 100).sort()).toEqual([100, 101, 102, 103]);
    expect(linuxTree(stats, 999)).toEqual([]);
  });

  it("on Windows: the private working sets of the shell and every process it started, summed by id and creation time", () => {
    const processes = [
      { ProcessId: 4, ParentProcessId: 0, Created: "100" },
      { ProcessId: 500, ParentProcessId: 4, Created: "1000", Kind: "uniiverse-test.exe" },
      { ProcessId: 600, ParentProcessId: 500, Created: "1100", Kind: "browser" },
      { ProcessId: 601, ParentProcessId: 600, Created: "1200", Kind: "renderer" },
      // A process that took an id a parent of the shell's once had, before the shell started: not the shell's.
      { ProcessId: 700, ParentProcessId: 500, Created: "900" },
      { ProcessId: 800, ParentProcessId: 4, Created: "1300" },
    ];
    const perf = [
      { IDProcess: 500, WorkingSetPrivate: "10485760" },
      { IDProcess: 600, WorkingSetPrivate: 52428800 },
      { IDProcess: 700, WorkingSetPrivate: 999999999 },
      { IDProcess: 800, WorkingSetPrivate: 999999999 },
    ];
    expect(windowsAppMemory(processes, perf, 500)).toEqual({ processes: 3, bytes: 10485760 + 52428800, committed: null, unread: 1, kinds: { "uniiverse-test.exe": 10485760, browser: 52428800 } });
    expect(windowsAppMemory(processes, perf, 999)).toEqual({ processes: 0, bytes: 0, committed: null, unread: 0, kinds: {} });
  });

  it("on Windows: also the private bytes the tree has committed, which a working set Windows trimmed leaves out", () => {
    const processes = [
      { ProcessId: 500, ParentProcessId: 4, Created: "1000", Kind: "uniiverse-test.exe" },
      { ProcessId: 600, ParentProcessId: 500, Created: "1100", Kind: "renderer" },
    ];
    const perf = [
      { IDProcess: 500, WorkingSetPrivate: "1048576", PrivateBytes: "4194304" },
      { IDProcess: 600, WorkingSetPrivate: 2097152, PrivateBytes: 8388608 },
    ];
    expect(windowsAppMemory(processes, perf, 500)).toMatchObject({ processes: 2, bytes: 3145728, committed: 12582912, unread: 0 });
    // A process read without the counter: the tree's committed bytes are not read, never a part of them.
    expect(windowsAppMemory(processes, [perf[0]!, { IDProcess: 600, WorkingSetPrivate: 2097152 }], 500)).toMatchObject({ bytes: 3145728, committed: null });
  });

  it("names each process by its kind, never by more of its command line", () => {
    expect(processKind('"C:\\x\\msedgewebview2.exe" --type=renderer --user-data-dir="C:\\Users\\a" --lang=en', "msedgewebview2.exe")).toBe("renderer");
    expect(processKind('"C:\\x\\msedgewebview2.exe" --embedded-browser-webview=1 --user-data-dir="C:\\Users\\a"', "msedgewebview2.exe")).toBe("browser");
    expect(processKind("/opt/chromium/chrome --type=gpu-process --no-sandbox", "chrome")).toBe("gpu-process");
    expect(processKind("/opt/chromium/chrome --headless", "chrome")).toBe("browser");
    expect(processKind(null, "uniiverse-test.exe")).toBe("uniiverse-test.exe");
  });
});
