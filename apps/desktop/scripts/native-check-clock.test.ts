import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { chromium } from "@playwright/test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HOOK_MARKERS, TEST_MARKERS } from "../build/release-scan.mjs";
import { waitForPort } from "./native-check-attach.mjs";
import {
  ACK_SUFFIX,
  ACK_WITHIN,
  ackFileOf,
  advanceBoth,
  CLOCK_VARIABLE,
  installPageClock,
  openPageClock,
  PAGE_CLOCK,
  pageClockScript,
  readAck,
  removeStepFiles,
  shellClock,
  STEP_TEMPORARY_SUFFIX,
  stepLine,
  waitForAck,
  writeStep,
} from "./native-check-clock.mjs";

/*
  The native check's clock (native-check-clock.mjs; kickoff answer 5.3; PLAN-phase9.md 9ab). The
  shell's half is a step file the harness writes and the shell acknowledges: its Rust side has its own
  tests (src-tauri/src/clock_steps.rs), and here a stand-in reads the file as the shell does. The page's
  half runs in Node on vitest's fake timers, then in Playwright's Chromium through a DevTools port, as
  it will run in WebView2 (the plan's test). That last part is skipped where no Chromium is installed:
  the Desktop workflow's unit-test steps run before it installs Playwright's.
*/

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const scratch = mkdtempSync(join(tmpdir(), "uniiverse-clock-test-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
let files = 0;
/** A step file of its own, in the test's folder. */
const stepFile = () => join(scratch, `steps-${++files}`);

/**
 * A stand-in for the shell's reader (src-tauri/src/clock_steps.rs): every `every` ms it reads the step
 * file, and acknowledges a new step whose total is not below the last, after `delay` ms. What it applied.
 */
function standInShell(file: string, { every = 20, delay = 0, answer = true } = {}) {
  let last = 0;
  let total = 0;
  const applied: Array<{ step: number; total: number }> = [];
  const timer = setInterval(() => {
    let text = "";
    try {
      text = readFileSync(file, "utf8");
    } catch {
      return;
    }
    const match = /^(\d+) (\d+)\r?\n?$/.exec(text);
    if (!match) return;
    const [step, next] = [Number(match[1]), Number(match[2])];
    if (step <= last || next < total) return;
    [last, total] = [step, next];
    applied.push({ step, total });
    if (!answer) return;
    setTimeout(() => {
      // As the shell does: a temporary file, renamed onto the acknowledgement.
      writeFileSync(`${ackFileOf(file)}.tmp`, `${step}\n`);
      renameSync(`${ackFileOf(file)}.tmp`, ackFileOf(file));
    }, delay);
  }, every);
  return { applied, stop: () => clearInterval(timer) };
}

describe("the shell's half: the step file and its acknowledgement", () => {
  it("names the shell's own variable, and the release scan holds the page clock's global and the hook's names", () => {
    const hook = readFileSync(join(desktop, "src-tauri", "src", "clock_steps.rs"), "utf8");
    const constant = (name: string) => new RegExp(`pub const ${name}: &str = "([^"]+)";`).exec(hook)?.[1];
    expect(CLOCK_VARIABLE).toBe(constant("CLOCK_VARIABLE"));
    expect(ACK_SUFFIX).toBe(constant("ACK_SUFFIX"));
    expect(HOOK_MARKERS).toContain(CLOCK_VARIABLE);
    expect(TEST_MARKERS).toContain(PAGE_CLOCK);
  });

  it("writes a step as one line, the step and the total offset in milliseconds", () => {
    expect(stepLine(1, 600_000)).toBe("1 600000\n");
    expect(stepLine(2, 0)).toBe("2 0\n");
    for (const [step, total] of [
      [0, 5],
      [-1, 5],
      [1.5, 5],
      [Number.NaN, 5],
      [1, -1],
      [1, 0.5],
      [1, 2 ** 53],
    ] as const) {
      expect(() => stepLine(step, total), `${step} ${total}`).toThrow(RangeError);
    }
  });

  it("puts a step in place through a temporary file and a rename, tried again while Windows refuses it for a moment", async () => {
    const file = stepFile();
    writeFileSync(file, "1 5\n");
    await writeStep(file, 2, 600_000);
    expect(readFileSync(file, "utf8")).toBe("2 600000\n");
    expect(existsSync(`${file}${STEP_TEMPORARY_SUFFIX}`)).toBe(false);
    // A refusal for a moment (EPERM), then the rename goes through.
    let refusals = 2;
    const renames: Array<[string, string]> = [];
    await writeStep(file, 3, 600_001, {
      every: 1,
      rename: (from, to) => {
        renames.push([from, to]);
        if (refusals-- > 0) throw Object.assign(new Error("refused"), { code: "EPERM" });
        writeFileSync(to, readFileSync(from));
        rmSync(from);
      },
    });
    expect(renames).toHaveLength(3);
    expect(renames.every(([from, to]) => from === `${file}${STEP_TEMPORARY_SUFFIX}` && to === file)).toBe(true);
    expect(readFileSync(file, "utf8")).toBe("3 600001\n");
    // Any other error, or a refusal that lasts, fails the step; its message names no path.
    const failing = (code: string) => () => {
      throw Object.assign(new Error(`${code}: ${file}`), { code });
    };
    await expect(writeStep(file, 4, 1, { rename: failing("ENOENT") })).rejects.toThrow("step 4 could not be put in place (ENOENT, after 1 tries)");
    await expect(writeStep(file, 4, 1, { rename: failing("EBUSY"), tries: 3, every: 1 })).rejects.toThrow("step 4 could not be put in place (EBUSY, after 3 tries)");
    await expect(writeStep(file, 5, 1, { rename: failing("EACCES"), tries: 2, every: 1 })).rejects.not.toThrow(file);
  });

  it("reads an acknowledgement as its step alone, and waits for it within a limit", async () => {
    const file = stepFile();
    const ack = ackFileOf(file);
    expect(ack).toBe(`${file}.ack`);
    expect(readAck(ack)).toBeNull();
    for (const [text, step] of [
      ["1\n", 1],
      ["12", 12],
      ["3\r\n", 3],
      ["", null],
      ["x\n", null],
      ["1 2\n", null],
      ["-1\n", null],
      ["1\n\n", null],
    ] as const) {
      writeFileSync(ack, text);
      expect(readAck(ack), JSON.stringify(text)).toBe(step);
    }
    // An acknowledgement that comes later, or a later step's, answers.
    writeFileSync(ack, "1\n");
    setTimeout(() => writeFileSync(ack, "2\n"), 60);
    const waited = await waitForAck(file, 2, { within: 5_000, every: 5 });
    expect(waited.ok).toBe(true);
    expect(waited.ms).toBeGreaterThanOrEqual(40);
    expect((await waitForAck(file, 1, { within: 0 })).ok).toBe(true);
    // An older one does not, and nothing at all does not: each fails at the limit.
    expect(await waitForAck(file, 3, { within: 100, every: 5 })).toMatchObject({ ok: false, why: "step 2 acknowledged, not step 3, after 0.1 s" });
    rmSync(ack);
    expect(await waitForAck(file, 3, { within: 100, every: 5 })).toMatchObject({ ok: false, why: "no acknowledgement of step 3 in 0.1 s" });
    expect(ACK_WITHIN).toBe(10_000);
  });

  it("a launch's shell clock starts from what an earlier launch left removed, and moves by the total", async () => {
    const file = stepFile();
    // An earlier launch's step and acknowledgement: never read as this launch's.
    writeFileSync(file, "5 900000\n");
    writeFileSync(ackFileOf(file), "5\n");
    writeFileSync(`${file}${STEP_TEMPORARY_SUFFIX}`, "6 1\n");
    const shell = shellClock(file, { within: 5_000 });
    expect([file, ackFileOf(file), `${file}${STEP_TEMPORARY_SUFFIX}`].some((path) => existsSync(path))).toBe(false);
    const stand = standInShell(file);
    try {
      expect(await shell.advance(180_000)).toMatchObject({ step: 1, total: 180_000 });
      expect(await shell.advance(420_000)).toMatchObject({ step: 2, total: 600_000 });
      expect(await shell.advance(0)).toMatchObject({ step: 3, total: 600_000 });
      expect(stand.applied).toEqual([
        { step: 1, total: 180_000 },
        { step: 2, total: 600_000 },
        { step: 3, total: 600_000 },
      ]);
      await expect(shell.advance(-1)).rejects.toThrow(RangeError);
    } finally {
      stand.stop();
    }
    // Unanswered, the advance fails at its limit; the total stays, and the step is not used again.
    const quiet = shellClock(stepFile(), { within: 100 });
    await expect(quiet.advance(60_000)).rejects.toThrow("the shell did not take step 1: no acknowledgement of step 1 in 0.1 s");
    expect([quiet.step, quiet.total]).toEqual([1, 0]);
    shell.remove();
    expect(existsSync(file) || existsSync(ackFileOf(file))).toBe(false);
    removeStepFiles(file);
  });
});

describe("one advance moves both halves, the shell's first", () => {
  it("moves the page's clock only once the shell has acknowledged the step", async () => {
    const file = stepFile();
    const shell = shellClock(file, { within: 5_000 });
    const stand = standInShell(file, { delay: 150 });
    const order: string[] = [];
    const page = {
      advance: async (ms: number) => {
        order.push(`page ${ms} after ${stand.applied.length} step(s), acknowledged ${readAck(ackFileOf(file))}`);
        return { offset: ms, fired: 1 };
      },
    };
    try {
      const moved = await advanceBoth({ shell, page }, 180_000);
      expect(moved).toMatchObject({ step: 1, total: 180_000, pageOffset: 180_000, fired: 1 });
      expect(moved.ackMs).toBeGreaterThanOrEqual(100);
      expect(order).toEqual(["page 180000 after 1 step(s), acknowledged 1"]);
    } finally {
      stand.stop();
    }
  });

  it("leaves the page's clock where it was when the shell does not acknowledge the step", async () => {
    const file = stepFile();
    const shell = shellClock(file, { within: 150 });
    const stand = standInShell(file, { answer: false });
    const page = { advance: vi.fn(async (ms: number) => ({ offset: ms, fired: 0 })) };
    try {
      await expect(advanceBoth({ shell, page }, 600_000)).rejects.toThrow("the shell did not take step 1");
      expect(stand.applied).toEqual([{ step: 1, total: 600_000 }]);
      expect(page.advance).not.toHaveBeenCalled();
    } finally {
      stand.stop();
    }
  });
});

describe("the page's half, on vitest's fake timers", () => {
  /** A page's global as the page clock sees one, on the fake timers. */
  type Scope = {
    Date: DateConstructor;
    performance: { now(): number };
    setTimeout(handler: unknown, delay?: number, ...args: unknown[]): unknown;
    clearTimeout(id: unknown): void;
    setInterval(handler: unknown, delay?: number, ...args: unknown[]): unknown;
    clearInterval(id: unknown): void;
    reportError(error: unknown): void;
    errors: unknown[];
  };
  let scope: Scope;
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 1), toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
    const errors: unknown[] = [];
    scope = {
      Date: globalThis.Date,
      performance: { now: globalThis.performance.now.bind(globalThis.performance) },
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval,
      reportError: (error: unknown) => errors.push(error),
      errors,
    };
  });
  afterEach(() => vi.useRealTimers());

  it("reads Date and performance.now the offset later; a date made from a value is that value's", () => {
    const realDate = Date.now();
    const realPerf = scope.performance.now();
    const clock = installPageClock(scope, PAGE_CLOCK, 1_000);
    expect(scope.Date.now()).toBe(realDate + 1_000);
    expect(new scope.Date().getTime()).toBe(realDate + 1_000);
    expect(scope.Date()).toBe(new Date(realDate + 1_000).toString());
    expect(scope.performance.now()).toBe(realPerf + 1_000);
    expect(new scope.Date(0).getTime()).toBe(0);
    expect(new scope.Date(2026, 0, 1).getTime()).toBe(new Date(2026, 0, 1).getTime());
    expect(scope.Date.UTC(2026, 0, 1)).toBe(Date.UTC(2026, 0, 1));
    expect(scope.Date.parse("2026-01-01T00:00:00Z")).toBe(Date.UTC(2026, 0, 1));
    expect(new scope.Date() instanceof Date && new Date() instanceof scope.Date).toBe(true);
    expect([scope.Date.name, scope.Date.length]).toEqual(["Date", 7]);
    expect(clock.advance(179_000)).toEqual({ offset: 180_000, fired: 0 });
    expect(scope.Date.now()).toBe(realDate + 180_000);
    expect(scope.performance.now()).toBe(realPerf + 180_000);
    // Time passing moves both, as it moves the real clocks.
    vi.advanceTimersByTime(5);
    expect(scope.Date.now()).toBe(realDate + 180_005);
    expect(clock.offset()).toBe(180_000);
  });

  it("fires a 180 s timer at an advance of 180 s, once, and the timers that fall due in their order", () => {
    const clock = installPageClock(scope, PAGE_CLOCK, 0);
    const fired: string[] = [];
    scope.setTimeout(() => fired.push(`180 s at +${scope.Date.now() - Date.now()}`), 180_000);
    scope.setTimeout((what: string) => fired.push(what), 60_000, "60 s, with its argument");
    scope.setTimeout(() => fired.push("300 s"), 300_000);
    expect(clock.pending()).toBe(3);
    expect(clock.advance(179_999)).toEqual({ offset: 179_999, fired: 1 });
    expect(fired).toEqual(["60 s, with its argument"]);
    expect(clock.advance(1)).toEqual({ offset: 180_000, fired: 1 });
    expect(fired).toEqual(["60 s, with its argument", "180 s at +180000"]);
    // Not fired again, by an advance or by its real timer.
    vi.advanceTimersByTime(200_000);
    expect(fired).toHaveLength(3);
    expect(fired[2]).toBe("300 s");
    expect(clock.pending()).toBe(0);
  });

  it("leaves a timer not yet due on a real timer for what is left of it", () => {
    const clock = installPageClock(scope, PAGE_CLOCK, 0);
    let fired = 0;
    scope.setTimeout(() => (fired += 1), 300_000);
    clock.advance(180_000);
    vi.advanceTimersByTime(119_999);
    expect(fired).toBe(0);
    vi.advanceTimersByTime(1);
    expect(fired).toBe(1);
  });

  it("fires an interval once per advance, then again an interval later", () => {
    const clock = installPageClock(scope, PAGE_CLOCK, 0);
    let fired = 0;
    const id = scope.setInterval(() => (fired += 1), 60_000);
    expect(clock.advance(600_000)).toEqual({ offset: 600_000, fired: 1 });
    vi.advanceTimersByTime(59_999);
    expect(fired).toBe(1);
    vi.advanceTimersByTime(1);
    expect(fired).toBe(2);
    scope.clearInterval(id);
    clock.advance(600_000);
    vi.advanceTimersByTime(600_000);
    expect(fired).toBe(2);
  });

  it("forgets a cleared timer, also one cleared by another's callback, and reports an error a timer throws", () => {
    // The real timers, as a page has them: a string of code is theirs (Node's refuse one).
    const [fakeSet, fakeClear] = [scope.setTimeout, scope.clearTimeout];
    const real: { set: unknown[]; cleared: unknown[] } = { set: [], cleared: [] };
    scope.setTimeout = (handler: unknown, delay?: number, ...rest: unknown[]) => (typeof handler === "string" ? (real.set.push(handler), 777) : fakeSet(handler, delay, ...rest));
    scope.clearTimeout = (id: unknown) => (real.cleared.push(id), fakeClear(id));
    const clock = installPageClock(scope, PAGE_CLOCK, 0);
    const fired: string[] = [];
    const later = scope.setTimeout(() => fired.push("cleared by the first"), 20_000);
    scope.setTimeout(() => {
      fired.push("first");
      scope.clearTimeout(later);
      throw new Error("a page's bug");
    }, 10_000);
    const cleared = scope.setTimeout(() => fired.push("cleared"), 5_000);
    scope.setTimeout(() => fired.push("last"), 30_000);
    scope.clearTimeout(cleared);
    expect(clock.advance(60_000)).toEqual({ offset: 60_000, fired: 2 });
    expect(fired).toEqual(["first", "last"]);
    expect(scope.errors).toHaveLength(1);
    expect(String(scope.errors[0])).toContain("a page's bug");
    // A string of code is the real timer's; a clear of an id the clock never gave goes to the real one.
    expect(scope.setTimeout("globalThis.ran = true", 1_000)).toBe(777);
    expect(real.set).toEqual(["globalThis.ran = true"]);
    expect(clock.pending()).toBe(0);
    real.cleared.length = 0;
    scope.clearTimeout(777);
    scope.clearTimeout(undefined);
    expect(real.cleared).toEqual([777, undefined]);
    expect(() => clock.advance(-1)).toThrow(RangeError);
    expect(() => clock.advance(1.5)).toThrow(RangeError);
  });

  it("is installed once, and its global is neither enumerable nor writable", () => {
    const first = installPageClock(scope, PAGE_CLOCK, 5);
    expect(installPageClock(scope, PAGE_CLOCK, 99)).toBe(first);
    expect(first.offset()).toBe(5);
    expect(Object.keys(scope)).not.toContain(PAGE_CLOCK);
    expect(Object.getOwnPropertyDescriptor(scope, PAGE_CLOCK)).toMatchObject({ enumerable: false, writable: false, configurable: false });
    expect(Object.isFrozen(first)).toBe(true);
  });

  it("sends a script that uses nothing from outside its own body", () => {
    // A context of its own: the script finds only that context's global, as a page's script does.
    const sandbox: Record<string, unknown> = {
      setTimeout: scope.setTimeout,
      clearTimeout: scope.clearTimeout,
      setInterval: scope.setInterval,
      clearInterval: scope.clearInterval,
      performance: { now: scope.performance.now },
    };
    runInNewContext(pageClockScript(42_000), sandbox);
    const clock = sandbox[PAGE_CLOCK] as { offset(): number; advance(ms: number): { offset: number; fired: number } };
    expect(clock.offset()).toBe(42_000);
    let fired = false;
    runInNewContext("setTimeout(() => { globalThis.fired = true; }, 60000)", sandbox);
    expect(clock.advance(60_000)).toEqual({ offset: 102_000, fired: 1 });
    fired = sandbox.fired === true;
    expect(fired).toBe(true);
    expect(() => pageClockScript(-1)).toThrow(RangeError);
  });
});

// The plan's test, in a real browser through its DevTools port: Playwright's Chromium.
const chromiumPath = process.env.PW_CHROMIUM_PATH || chromium.executablePath();
const haveChromium = existsSync(chromiumPath);
/** What the /timer page holds, with the page's Date.now() beside it. */
type Timed = { seen: { start: number; fired: number | null }; now: number };

describe.skipIf(!haveChromium)("in Playwright's Chromium, through a DevTools port (skipped where it is not installed)", () => {
  const pages: Record<string, string> = {
    "/start": "<!doctype html><title>start</title>",
    "/timer": `<!doctype html><title>timer</title><script>
      window.seen = { start: Date.now(), fired: null };
      setTimeout(() => { window.seen.fired = Date.now(); }, 180000);
    </script>`,
    "/pending": `<!doctype html><title>pending</title><script>
      window.seen = { late: 0, every: 0, soon: 0 };
      setTimeout(() => { window.seen.late += 1; }, 300000);
      setInterval(() => { window.seen.every += 1; }, 60000);
      setTimeout(() => { window.seen.soon += 1; }, 50);
    </script>`,
  };
  let server: Server;
  let origin = "";
  let browser: ChildProcess;
  let profile = "";
  let port = 0;

  beforeAll(async () => {
    server = createServer((request, response) => {
      const page = pages[request.url ?? ""];
      response.writeHead(page ? 200 : 404, { "content-type": "text/html" });
      response.end(page ?? "");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    profile = mkdtempSync(join(tmpdir(), "uniiverse-clock-chromium-"));
    browser = spawn(
      chromiumPath,
      [
        "--headless",
        "--no-sandbox",
        "--no-first-run",
        "--no-default-browser-check",
        "--no-proxy-server",
        "--disable-background-networking",
        "--disable-component-update",
        `--user-data-dir=${profile}`,
        "--remote-debugging-port=0",
        `${origin}/start`,
      ],
      { stdio: "ignore" },
    );
    // As attach mode finds WebView2's: the DevToolsActivePort file in the profile, its port answering.
    const found = await waitForPort({ where: () => ({ folder: profile, from: "top-level" }), gone: () => browser.exitCode !== null, within: 30_000 });
    if (!found.ok) throw new Error(found.why);
    port = found.port;
  }, 60_000);

  afterAll(async () => {
    if (browser && browser.exitCode === null && browser.signalCode === null) {
      const exited = new Promise((resolve) => browser.once("exit", resolve));
      browser.kill();
      const late = setTimeout(() => browser.kill("SIGKILL"), 5_000);
      await exited;
      clearTimeout(late);
    }
    await new Promise((resolve) => server?.close(resolve));
    // The browser's own processes may still write in its profile for a moment after it exits: the
    // folder is a temporary one, so what cannot be removed in 5 s stays there.
    if (profile) {
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
      } catch {
        // Left in the system's temporary folder.
      }
    }
  });

  it("a page's 180 s timer fires after an advance of 180 s, and Date.now() moves by the same step, with no real wait", async () => {
    const started = Date.now();
    const page = await openPageClock(port, { origin });
    try {
      await page.install(0);
      await page.navigate(`${origin}/timer`);
      const before = await page.evaluate<Timed>("({ seen: window.seen, now: Date.now() })");
      expect(before.seen.fired).toBeNull();
      expect(before.now - Date.now()).toBeLessThanOrEqual(0);
      expect(await page.advance(180_000)).toEqual({ offset: 180_000, fired: 1 });
      const after = await page.evaluate<Timed>("({ seen: window.seen, now: Date.now() })");
      const real = Date.now();
      // Fired, 180 s after the page started on its own clock.
      const fired = after.seen.fired;
      if (fired === null) throw new Error("the page's 180 s timer did not fire with the advance");
      expect(fired - after.seen.start).toBeGreaterThanOrEqual(180_000);
      expect(fired - after.seen.start).toBeLessThan(180_000 + (real - started));
      // Date.now() is the step ahead of this process's clock, which reads the same system clock.
      expect(after.now - real).toBeGreaterThan(180_000 - 5_000);
      expect(after.now - real).toBeLessThanOrEqual(180_000);
      expect(page.total).toBe(180_000);
    } finally {
      page.close();
    }
    expect(Date.now() - started).toBeLessThan(20_000);
  });

  it("leaves a timer not yet due waiting, fires an interval once per advance, and starts a new document at the total", async () => {
    const page = await openPageClock(port, { origin });
    try {
      await page.install(0);
      await page.navigate(`${origin}/pending`);
      // Real timers still run: the 50 ms one fires on its own.
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(await page.evaluate("window.seen")).toEqual({ late: 0, every: 0, soon: 1 });
      expect(await page.advance(180_000)).toEqual({ offset: 180_000, fired: 1 });
      expect(await page.evaluate("window.seen")).toEqual({ late: 0, every: 1, soon: 1 });
      expect(await page.advance(120_000)).toEqual({ offset: 300_000, fired: 2 });
      expect(await page.evaluate("window.seen")).toEqual({ late: 1, every: 2, soon: 1 });
      // The global is not the page's to list.
      expect(await page.evaluate(`Object.keys(window).includes(${JSON.stringify(PAGE_CLOCK)})`)).toBe(false);
      // A new document starts at the total.
      await page.reload();
      const reloaded = await page.evaluate<{ offset: number; ahead: number }>(`({ offset: globalThis[${JSON.stringify(PAGE_CLOCK)}].offset(), ahead: Date.now() })`);
      const real = Date.now();
      expect(reloaded.offset).toBe(300_000);
      expect(reloaded.ahead - real).toBeGreaterThan(300_000 - 5_000);
      expect(reloaded.ahead - real).toBeLessThanOrEqual(300_000);
    } finally {
      page.close();
    }
  });

  it("refuses a page of another origin, and an advance where no clock is installed", async () => {
    await expect(openPageClock(port, { origin: "http://127.0.0.1:1" })).rejects.toThrow("no page of the app's origin");
    const page = await openPageClock(port, { origin });
    try {
      // This session's script reaches new documents only; one installed earlier came with an earlier session.
      await page.navigate(`${origin}/start`);
      await expect(page.advance(1_000)).rejects.toThrow("the expression threw");
    } finally {
      page.close();
    }
  });
});
