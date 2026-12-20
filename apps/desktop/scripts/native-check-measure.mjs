// @ts-check
/*
  8w's four measurements (PLAN-phase8 8w; ADR 0022): the first three, which the native check makes
  at the end of local mode A, on Windows, in the disk pass (scripts/native-check.mjs builds the
  context). The fourth, the whole app's memory after an hour of use, is the memory_prototype step's
  (scripts/memory-prototype.mjs).
    1. The window's show time under ADR 0016's rule (shown at the first load of the app's own
       document, or after 5 s), against the frame's target of 1 s median (docs/2.0/PERFORMANCE.md):
       the Win32 tool's watch launches the app and looks for its window every 25 ms.
    2. Launch to the first page with the check, in a Disk start (the disk pass's BitLocker volume at
       the app's folder), warm and cold. The page's own watch (watchFirstPage), sent over the
       DevTools protocol as soon as the launch's port answers, takes the first look at the member's
       page. A cold launch follows the purge tool's run: the standby list purged, so the operating
       system's file cache holds nothing that no process holds, as after a reboot.
    3. The same in a Memory start (the access path removed: the app's folder on an unencrypted
       drive). Within it, the gate's time at start (gate_probe --start: the start's own reader, with
       its limits, in a process of its own) and the fresh folder's cost: signed-out launches to the
       sign-in page, with a fresh folder at each start as the build makes it, against one folder kept
       between launches through WEBVIEW2_USER_DATA_FOLDER. Phase 8 has no sync, so this is the start's
       own part, on an empty copy; the full sync's apply with 8ac's synthetic data is the
       memory_prototype step's, and its transfer at 10 Mbit/s an estimate from 8ac's gzipped bytes.
  Every figure is labelled "local: no network, no cold start" (PERFORMANCE.md; encryption-gate.md
  §7.4) and said to be the Windows runner's, with Defender's real-time protection off. The output is
  counts, milliseconds and the app's own words: no path, no name, nothing of a member.
  First made on Windows in Desktop run 50560316934 (at 87d11b1, Defender's real-time protection read
  off): 30 counted launches and 6 purges in 190 s at local mode A's end; its "8w's" lines and JSON
  line are the figures 8x records.
*/
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { summary } from "./memory-prototype-plan.mjs";
import { withoutPaths } from "./native-check-attach.mjs";
import { frameworkCompiler } from "./native-check-win32.mjs";

/** What every figure here is (PERFORMANCE.md; encryption-gate.md §7.4). */
export const LABEL_LOCAL = "local: no network, no cold start";
/** What the Memory start's and the hour's figures with 8ac's data are. */
export const LABEL_SYNTHETIC = "local: synthetic data, no network, no cold start";
/** Where the figures come from. */
export const WHERE = "on the Windows runner, with Defender's real-time protection off";

/**
 * The targets: PERFORMANCE.md's frame (launch to the window showing the frame, 1 s median), later
 * start (1.5 s median, 2.5 s p95) and start after a reboot (3 s); 8ac's Memory start (10 s median,
 * 15 s p95, with the check and the full sync at 10 Mbit/s); K17's limits for the mode (fveapi 2 s,
 * then the shell 250 ms more).
 */
export const TARGETS = Object.freeze({ frameMedianMs: 1000, laterMedianMs: 1500, laterP95Ms: 2500, coldMs: 3000, memoryMedianMs: 10_000, memoryP95Ms: 15_000, fveMs: 2000, shellAfterFveMs: 250 });
/** How many: warm and cold launches of each start, launches of each folder kind, gate readings in each mode. */
export const COUNTS = Object.freeze({ warm: 7, cold: 3, folder: 5, gate: 7 });
/**
 * What each part may take at most in a run that goes as it should, and what is kept for the end (the
 * last reset and the access path added back, then the check's own end): no part starts that the
 * step's limit could cut short.
 */
export const TAKES = Object.freeze({ setup: 120_000, launch: 30_000, cold: 60_000, gate: 10_000, end: 120_000 });
/** 8ac's first sync, gzipped (Desktop run 50466646710), and the rate 8ac's target is set at. */
export const SYNC_BYTES = 616_244;
export const SYNC_RATE = 10_000_000;

/** The time `bytes` take at `bitsPerSecond`, in whole milliseconds: an estimate, never a measurement. */
export function transferMs(bytes, bitsPerSecond) {
  return Math.round((bytes * 8 * 1000) / bitsPerSecond);
}

/** Windows' FILETIME of 1970-01-01. */
const FILETIME_UNIX = 116_444_736_000_000_000n;
/**
 * A process's creation time as the Win32 tool prints it (FILETIME: 100 ns since 1601, as text), in
 * Unix milliseconds; null for anything else.
 * @param {unknown} created
 */
export function filetimeToEpochMs(created) {
  if (typeof created !== "string" || !/^\d{1,20}$/.test(created)) return null;
  const value = BigInt(created);
  return value < FILETIME_UNIX ? null : Number((value - FILETIME_UNIX) / 10_000n);
}

// ---- In the page: run there over the DevTools protocol (cdpEvaluate), so self-contained ----------
/**
 * The page's watch for its first page, run in the page as soon as the launch's DevTools port answers:
 * resolves at the first look at the member's page (`named`: the app's shell with the account's name
 * shown, heading or none: the member's home with the copy still empty, their profile, has no
 * heading, release.spec.ts) or, signed out, at the sign-in page with its heading; at a start screen
 * or a stop, named by the app's own word; at a failed start; or after `within` ms with nothing. `at`
 * is the look's time in Unix milliseconds (the document's timeOrigin and its clock), taken as the
 * document changed, before its paint;
 * `already` says the page was there as the watch began, so that its time is no measurement. It reads
 * the app's own markers only, never a page's text.
 * @param {{ named: boolean, within: number }} options
 */
export function watchFirstPage(options) {
  const named = options.named;
  const within = options.within;
  // The start's calls are read from the resource timings once the first page came (readPageTimings): room for all of them.
  if (typeof performance.setResourceTimingBufferSize === "function") performance.setResourceTimingBufferSize(5000);
  return new Promise((resolve) => {
    const one = (selector) => document.querySelector(selector);
    const look = () => {
      if (one("[data-frame]")) return null;
      const body = document.body;
      if (one('[data-testid="start-failed"]') || (body && String(body.textContent).startsWith("UNIIVERSE could not start"))) return { kind: "failed", screen: null };
      const stop = one('[data-testid="start-stop"]');
      if (stop) return { kind: "stop", screen: stop.getAttribute("data-reason") };
      const screen = one('[data-testid="start-session"]');
      if (screen) return { kind: "screen", screen: screen.getAttribute("data-kind") };
      if (one('[data-testid="start-stage"]')) return null;
      if (named ? !(one('[data-testid="account-menu-button"]') || one('[data-testid="account-current-name"]')) : location.pathname !== "/login" || !one("h1")) return null;
      return { kind: "page", screen: null };
    };
    const now = () => performance.timeOrigin + performance.now();
    const first = look();
    if (first) {
      resolve({ kind: first.kind, screen: first.screen, at: now(), origin: performance.timeOrigin, already: true });
      return;
    }
    let timer = null;
    const observer = new MutationObserver(() => {
      const found = look();
      if (!found) return;
      observer.disconnect();
      clearTimeout(timer);
      resolve({ kind: found.kind, screen: found.screen, at: now(), origin: performance.timeOrigin, already: false });
    });
    observer.observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
    timer = setTimeout(() => {
      observer.disconnect();
      resolve({ kind: "none", screen: null, at: null, origin: performance.timeOrigin, already: false });
    }, within);
  });
}

/** watchFirstPage as one expression for Runtime.evaluate. @param {{ named: boolean, within: number }} options */
export function firstPageExpression(options) {
  return `(${watchFirstPage.toString()})(${JSON.stringify({ named: options.named, within: options.within })})`;
}

/**
 * The document's timings, read once its first page is there: its timeOrigin, its loads, its first
 * paint (the frame's, which index.html draws before the bundle runs) and first contentful paint, and
 * each IPC call's command and times (Tauri's IPC is a fetch to ipc.localhost on Windows: the command
 * is the path, never the arguments). Nothing of the page's content.
 */
export function readPageTimings() {
  const navigation = performance.getEntriesByType("navigation")[0];
  const paint = (name) => {
    const entry = performance.getEntriesByName(name, "paint")[0];
    return entry ? entry.startTime : null;
  };
  const ipc = [];
  for (const entry of performance.getEntriesByType("resource")) {
    const match = /^(?:https?:\/\/ipc\.localhost|ipc:\/\/localhost)\/([^?#]+)/.exec(entry.name);
    if (!match) continue;
    let command;
    try {
      command = decodeURIComponent(match[1]);
    } catch {
      continue;
    }
    ipc.push({ command, start: entry.startTime, end: entry.responseEnd });
  }
  return {
    origin: performance.timeOrigin,
    responseEnd: navigation ? navigation.responseEnd : null,
    domContentLoaded: navigation ? navigation.domContentLoadedEventEnd : null,
    load: navigation ? navigation.loadEventEnd : null,
    firstPaint: paint("first-paint"),
    firstContentfulPaint: paint("first-contentful-paint"),
    ipc,
  };
}
/** readPageTimings as one expression for Runtime.evaluate. */
export const PAGE_TIMINGS = `(${readPageTimings.toString()})()`;

// ---- One launch's figures ------------------------------------------------------------------------
/**
 * The check among the start's IPC calls: the second session_status. The start reads the status, then
 * refreshes it at the server (start.ts: readNative, then check); a signed-out start has no check.
 * @param {readonly { command: string, start: number, end: number }[]} ipc
 */
export function checkEntry(ipc) {
  const statuses = ipc.filter((entry) => entry.command === "session_status").sort((a, b) => a.start - b.start);
  return statuses[1] ?? null;
}

/**
 * One launch's figures, each in whole milliseconds from the process's creation: when the window was
 * found (hidden) and when it was first seen shown (the Win32 tool's looks, 25 ms apart), the frame's
 * first paint, when the check's answer arrived and the check's own time, and the first page. A first
 * page the watch found already there (`late`), or in another document than the timings' (`reloaded`),
 * is kept apart by the summaries.
 * @param {{ watch: import("./native-check-measure.d.mts").WatchAnswer | null, page: import("./native-check-measure.d.mts").FirstPage | null, timings: import("./native-check-measure.d.mts").PageTimings | null }} raw
 * @returns {import("./native-check-measure.d.mts").LaunchFigures}
 */
export function launchFigures({ watch, page, timings }) {
  const created = watch ? filetimeToEpochMs(watch.created) : null;
  /** @param {number} epoch */
  const since = (epoch) => (created === null ? null : Math.round(epoch - created));
  /** @param {unknown} value */
  const seconds = (value) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value * 1000) : null);
  const check = timings ? checkEntry(timings.ipc) : null;
  const reached = page?.kind === "page";
  return {
    foundMs: seconds(watch?.found),
    shownMs: seconds(watch?.shown),
    documentMs: timings && typeof timings.responseEnd === "number" ? since(timings.origin + timings.responseEnd) : null,
    loadEndMs: timings && typeof timings.load === "number" ? since(timings.origin + timings.load) : null,
    framePaintMs: timings && timings.firstPaint !== null ? since(timings.origin + timings.firstPaint) : null,
    checkEndMs: timings && check ? since(timings.origin + check.end) : null,
    checkMs: check ? Math.round(check.end - check.start) : null,
    firstPageMs: reached && page.at !== null ? since(page.at) : null,
    reached,
    late: page?.already === true,
    outcome: page?.kind ?? "none",
    screen: page?.screen ?? null,
    reloaded: Boolean(page && timings && page.origin !== timings.origin),
  };
}

// ---- The gate at start (gate_probe --start) ------------------------------------------------------
/** @param {unknown} value */
const wholeMs = (value) => Number.isInteger(value) && /** @type {number} */ (value) >= 0;
/** @param {unknown} value */
function gatePart(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { copy, waitedMs, fveMs, shellMs } = /** @type {Record<string, unknown>} */ (value);
  if ((copy !== "disk" && copy !== "memory") || !wholeMs(waitedMs) || !(fveMs === null || wholeMs(fveMs)) || !(shellMs === null || wholeMs(shellMs))) return null;
  return { copy, waitedMs: /** @type {number} */ (waitedMs), fveMs: /** @type {number | null} */ (fveMs), shellMs: /** @type {number | null} */ (shellMs) };
}
/**
 * gate_probe --start's line (src-tauri/examples/gate_probe.rs): the start's mode, made with the
 * start's limits (how long it waited, and when fveapi and the shell had answered, null for a reader
 * that had not); in a Disk start, the window's folder's own reading (web_folder.rs,
 * web_folder_confirmed: a second mode, before the web view is made), how long it waited, and null in
 * a Memory start, which makes none; then the full reading the start completes. Null for any other
 * line.
 * @param {string} line
 * @returns {import("./native-check-measure.d.mts").GateStart | null}
 */
export function gateStart(line) {
  let value;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  const mode = gatePart(value);
  const full = gatePart(value?.full);
  if (!mode || !full || !("webFolderMs" in value)) return null;
  const webFolderMs = value.webFolderMs;
  if (mode.copy === "disk" ? !wholeMs(webFolderMs) : webFolderMs !== null) return null;
  return { ...mode, webFolderMs, full };
}

// ---- The purge tool: the file cache emptied before a cold launch ---------------------------------
/**
 * The purge tool's source (C# 5, the .NET Framework's own compiler, as the Win32 tool's): it enables
 * SeProfileSingleProcessPrivilege (the runner's administrator holds it), then asks
 * NtSetSystemInformation(SystemMemoryListInformation) to write the modified list out
 * (MemoryFlushModifiedList, 3) and to purge the standby list (MemoryPurgeStandbyList, 4): what no
 * process holds leaves the file cache, as after a reboot. It prints whether the privilege was taken
 * and the two NTSTATUS values, and exits 0 only when the purge returned 0.
 */
export const PURGE_SOURCE = `using System;
using System.Runtime.InteropServices;

static class PurgeStandby
{
    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    struct TokenPrivileges { public int Count; public long Luid; public int Attributes; }

    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool OpenProcessToken(IntPtr process, int access, out IntPtr token);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool LookupPrivilegeValueW(string system, string name, out long luid);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool AdjustTokenPrivileges(IntPtr token, bool disableAll, ref TokenPrivileges state, int length, IntPtr previous, IntPtr returned);
    [DllImport("kernel32.dll")]
    static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);
    [DllImport("ntdll.dll")]
    static extern int NtSetSystemInformation(int infoClass, ref int info, int length);

    static int Main()
    {
        bool privilege = false;
        IntPtr token;
        // TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY
        if (OpenProcessToken(GetCurrentProcess(), 0x0020 | 0x0008, out token))
        {
            long luid;
            if (LookupPrivilegeValueW(null, "SeProfileSingleProcessPrivilege", out luid))
            {
                TokenPrivileges state = new TokenPrivileges();
                state.Count = 1;
                state.Luid = luid;
                state.Attributes = 2; // SE_PRIVILEGE_ENABLED
                // ERROR_NOT_ALL_ASSIGNED (1300) when the token does not hold it.
                privilege = AdjustTokenPrivileges(token, false, ref state, 0, IntPtr.Zero, IntPtr.Zero) && Marshal.GetLastWin32Error() == 0;
            }
            CloseHandle(token);
        }
        // SystemMemoryListInformation (80): MemoryFlushModifiedList (3), then MemoryPurgeStandbyList (4).
        int flush = 3;
        int flushed = NtSetSystemInformation(80, ref flush, 4);
        int purge = 4;
        int purged = NtSetSystemInformation(80, ref purge, 4);
        Console.WriteLine("{\\"privilege\\":" + (privilege ? "true" : "false") + ",\\"flushed\\":\\"0x" + flushed.ToString("X8") + "\\",\\"purged\\":\\"0x" + purged.ToString("X8") + "\\"}");
        return purged == 0 ? 0 : 1;
    }
}
`;

const NTSTATUS = /^0x[0-9A-F]{8}$/;
/**
 * The purge tool's answer: whether the purge was done (its NTSTATUS 0), whether the privilege was
 * taken, and both values; null for any other line.
 * @param {string} line
 */
export function purgeAnswer(line) {
  let value;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { privilege, flushed, purged } = value;
  if (typeof privilege !== "boolean" || typeof flushed !== "string" || !NTSTATUS.test(flushed) || typeof purged !== "string" || !NTSTATUS.test(purged)) return null;
  return { ok: purged === "0x00000000", privilege, flushed, purged };
}

/** Builds the purge tool into `folder` with the .NET Framework's compiler: { tool } or { problem }. @param {string} folder */
export function buildPurgeTool(folder) {
  const csc = frameworkCompiler();
  if (!csc) return { tool: null, problem: "no C# compiler of the .NET Framework (csc.exe), to build the purge tool" };
  const source = join(folder, "purge-standby.cs");
  const tool = join(folder, "purge-standby.exe");
  writeFileSync(source, PURGE_SOURCE);
  const built = spawnSync(csc, ["/nologo", "/target:exe", "/optimize+", `/out:${tool}`, source], { encoding: "utf8", timeout: 120_000, windowsHide: true });
  if (built.status === 0 && existsSync(tool)) return { tool, problem: null };
  const said = [built.error?.message, built.stdout, built.stderr].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  return { tool: null, problem: `csc.exe could not build the purge tool (exit ${built.status}): ${said.slice(0, 300)}` };
}

/** Runs the purge tool: whether the purge was done, and why not. @param {string} tool */
export function runPurge(tool) {
  const ran = spawnSync(tool, [], { encoding: "utf8", timeout: 120_000, windowsHide: true });
  const answer = purgeAnswer((ran.stdout ?? "").trim().split(/\r?\n/).pop() ?? "");
  if (answer?.ok) return { ok: true, why: null };
  if (!answer) return { ok: false, why: `the purge tool gave no answer (exit ${ran.status})` };
  return { ok: false, why: `the purge returned ${answer.purged}${answer.privilege ? "" : ", without SeProfileSingleProcessPrivilege"}` };
}

// ---- What the figures say ------------------------------------------------------------------------
/** A whole number of milliseconds, as the check prints it. @param {number} value */
const ms = (value) => Math.round(value).toLocaleString("en-US");

/**
 * What the Memory start's own part (its median and p95) leaves under 8ac's target for the full sync's
 * apply, once the full sync's transfer at 10 Mbit/s (an estimate) is counted.
 * @param {{ median: number, p95: number }} own
 */
export function memoryLeft(own) {
  const transfer = transferMs(SYNC_BYTES, SYNC_RATE);
  return { transferMs: transfer, medianLeftMs: TARGETS.memoryMedianMs - own.median - transfer, p95LeftMs: TARGETS.memoryP95Ms - own.p95 - transfer };
}

/**
 * The plan's two outcomes for the Memory folder (encryption-gate.md §3.1): a fresh folder at each
 * Memory start stays only while the Memory start (its median and p95) and the frame (its median)
 * meet their targets; otherwise one kept Memory folder, whose crash-report folder is emptied at each
 * start. Null, with why, without the figures.
 * @param {{ memoryMedianMs: number | null, memoryP95Ms: number | null, frameMedianMs: number | null }} figures
 * @returns {{ outcome: "fresh" | "kept" | null, why: string[] }}
 */
export function folderOutcome({ memoryMedianMs, memoryP95Ms, frameMedianMs }) {
  const missing = [];
  if (memoryMedianMs === null || memoryP95Ms === null) missing.push("no Memory start was measured");
  if (frameMedianMs === null) missing.push("no frame was measured");
  if (memoryMedianMs === null || memoryP95Ms === null || frameMedianMs === null) return { outcome: null, why: missing };
  const why = [];
  if (memoryMedianMs > TARGETS.memoryMedianMs) why.push(`the Memory start's median ${ms(memoryMedianMs)} ms is over ${ms(TARGETS.memoryMedianMs)} ms`);
  if (memoryP95Ms > TARGETS.memoryP95Ms) why.push(`the Memory start's p95 ${ms(memoryP95Ms)} ms is over ${ms(TARGETS.memoryP95Ms)} ms`);
  if (frameMedianMs > TARGETS.frameMedianMs) why.push(`the frame's median ${ms(frameMedianMs)} ms is over ${ms(TARGETS.frameMedianMs)} ms`);
  return { outcome: why.length ? "kept" : "fresh", why };
}

// ---- The series ----------------------------------------------------------------------------------
/** @param {unknown} error */
const messageOf = (error) => (error instanceof Error ? error.message : String(error));

/**
 * The series, in order, each launch closed before the next (the context's launch ends it as a member
 * does):
 *   - Disk, in the disk pass: a reset; the gate's readings; a member signed in and the app's page
 *     opened through the encryption notice (the context's signIn, which closes the app); warm
 *     launches; cold ones, each after a purge;
 *   - Memory: a reset and the access path removed; the gate's readings; signed-out launches, first
 *     with a fresh folder each (the build's own), then with one kept folder, the first of each
 *     uncounted (it makes its folder); a member signed in; warm and cold launches; then always a reset
 *     and the access path added back.
 * No part starts that the step's limit could cut short (TAKES): the measurements stop there, and say
 * so. A launch that fails is a problem, and the series goes on.
 * @param {import("./native-check-measure.d.mts").MeasureContext} context
 * @returns {Promise<import("./native-check-measure.d.mts").Measured>}
 */
export async function measureStarts(context) {
  /** @type {import("./native-check-measure.d.mts").Measured} */
  const measured = {
    disk: { gate: [], warm: [], cold: [] },
    memory: { gate: [], fresh: [], kept: [], warm: [], cold: [] },
    gateUnread: 0,
    purges: 0,
    problems: [],
    stopped: null,
  };
  /** A problem, said without any path it held (a Windows path names the account). @param {string} text */
  const problem = (text) => measured.problems.push(withoutPaths(text));
  /** Whether a part that may take `takes` ms fits before the step's end, keeping TAKES.end for it. @param {number} takes */
  const room = (takes) => {
    const elapsed = context.elapsedMs();
    if (elapsed + takes + TAKES.end <= context.limitMs) return true;
    measured.stopped ??= `the step's time: ${Math.round(elapsed / 1000)} s of the step's ${Math.round(context.limitMs / 1000)} had passed; what was left (a part may take ${Math.round(takes / 1000)} s, and ${Math.round(TAKES.end / 1000)} s are kept for the end) was not measured`;
    return false;
  };
  /**
   * One launch into `series` (null: uncounted), its problem said.
   * @param {import("./native-check-measure.d.mts").LaunchFigures[] | null} series
   * @param {string} what
   * @param {{ named: boolean, folder: string | null }} options
   */
  const launch = async (series, what, options) => {
    try {
      const raw = await context.launch(options);
      series?.push(launchFigures(raw));
      if (raw.why) problem(`a launch (${what}): ${raw.why}`);
    } catch (error) {
      problem(`a launch (${what}) failed: ${messageOf(error)}`);
    }
  };
  /** The gate's readings for `mode`. @param {import("./native-check-measure.d.mts").GateStart[]} into */
  const gates = async (into) => {
    for (let i = 0; i < COUNTS.gate && room(TAKES.gate); i++) {
      const reading = await context.gate();
      if (reading) into.push(reading);
      else measured.gateUnread++;
    }
  };
  /** Warm, then cold launches of a signed-in start. @param {{ warm: import("./native-check-measure.d.mts").LaunchFigures[], cold: import("./native-check-measure.d.mts").LaunchFigures[] }} into @param {string} mode */
  const signedInLaunches = async (into, mode) => {
    for (let i = 0; i < COUNTS.warm && room(TAKES.launch); i++) await launch(into.warm, `${mode}, warm`, { named: true, folder: null });
    for (let i = 0; i < COUNTS.cold && room(TAKES.cold); i++) {
      const purged = await context.purge();
      if (!purged.ok) {
        problem(`the cold launches (${mode}): the file cache could not be emptied: ${purged.why}`);
        return;
      }
      measured.purges++;
      await launch(into.cold, `${mode}, cold`, { named: true, folder: null });
    }
  };
  /** The member signed in for a start in `mode`, or why not. @param {"disk" | "memory"} mode */
  const signedIn = async (mode) => {
    const name = mode === "disk" ? "Disk" : "Memory";
    const other = mode === "disk" ? "Memory" : "Disk";
    try {
      const setup = await context.signIn();
      if (setup.copy === mode && setup.why === null) return true;
      problem(`the ${name} start's sign-in: ${setup.why ?? (setup.copy === null ? "the start named no copy" : `the start was a ${other} start, not a ${name} start`)}`);
    } catch (error) {
      problem(`the ${name} start's sign-in failed: ${messageOf(error)}`);
    }
    return false;
  };

  // Disk, in the disk pass.
  const cleared = await context.reset();
  if (!cleared.ok) problem(`the reset before the Disk start: ${cleared.why}`);
  else {
    await gates(measured.disk.gate);
    if (room(TAKES.setup) && (await signedIn("disk"))) await signedInLaunches(measured.disk, "Disk");
  }

  // Memory: the access path removed, and always added back.
  if (measured.stopped === null && room(TAKES.setup)) {
    const again = await context.reset();
    if (!again.ok) problem(`the reset before the Memory start: ${again.why}`);
    else {
      const removed = await context.diskPass("RemovePath");
      if (!removed.ok) problem(`the access path could not be removed for the Memory start: ${removed.note}`);
      else {
        try {
          await gates(measured.memory.gate);
          for (let i = 0; i <= COUNTS.folder && room(TAKES.launch); i++) await launch(i === 0 ? null : measured.memory.fresh, "Memory, a fresh folder, signed out", { named: false, folder: null });
          const kept = context.keptFolder();
          for (let i = 0; i <= COUNTS.folder && room(TAKES.launch); i++) await launch(i === 0 ? null : measured.memory.kept, "Memory, a kept folder, signed out", { named: false, folder: kept });
          if (room(TAKES.setup) && (await signedIn("memory"))) await signedInLaunches(measured.memory, "Memory");
        } finally {
          // The access path goes back whatever the reset did: the steps after this one need the volume at the app's folder.
          try {
            const last = await context.reset();
            if (!last.ok) problem(`the reset after the Memory start: ${last.why}`);
          } catch (error) {
            problem(`the reset after the Memory start failed: ${messageOf(error)}`);
          }
          const added = await context.diskPass("AddPath");
          if (!added.ok) problem(`the access path was not added back after the Memory start: ${added.note}`);
        }
      }
    }
  }
  return measured;
}

// ---- The lines -----------------------------------------------------------------------------------
/** @param {(number | null)[]} values */
const summaryOf = (values) => summary(/** @type {number[]} */ (values.filter((value) => typeof value === "number")));
/** A summary as the lines print it. @param {import("./memory-prototype-plan.d.mts").Summary | null} s */
const spread = (s) => (s ? `${ms(s.median)} ms median (p95 ${ms(s.p95)}, ${ms(s.min)}–${ms(s.max)})` : "not measured");
/** Met or missed. @param {boolean} met */
const verdict = (met) => (met ? "met" : "missed");

/**
 * A signed-in start's figures: the window shown, the frame's first paint, the check's answer and its
 * own time, the first page; and how many launches reached the member's page, and how many were late.
 * @param {import("./native-check-measure.d.mts").LaunchFigures[]} launches
 */
function startFigures(launches) {
  const counted = launches.filter((launch) => launch.reached && !launch.late && !launch.reloaded);
  return {
    reached: launches.filter((launch) => launch.reached).length,
    late: launches.filter((launch) => launch.reached && (launch.late || launch.reloaded)).length,
    shown: summaryOf(launches.map((launch) => launch.shownMs)),
    document: summaryOf(launches.map((launch) => launch.documentMs)),
    loadEnd: summaryOf(launches.map((launch) => launch.loadEndMs)),
    paint: summaryOf(launches.map((launch) => launch.framePaintMs)),
    checkEnd: summaryOf(counted.map((launch) => launch.checkEndMs)),
    check: summaryOf(counted.map((launch) => launch.checkMs)),
    page: summaryOf(counted.map((launch) => launch.firstPageMs)),
    screens: [...new Set(launches.filter((launch) => !launch.reached).map((launch) => (launch.screen ? `${launch.outcome} ${launch.screen}` : launch.outcome)))],
  };
}

/**
 * How many launches a series had and, when its figures do not count them all, how many they count
 * and why the others are left out.
 * @param {import("./native-check-measure.d.mts").LaunchFigures[]} launches
 * @param {string} page the page a counted launch reached
 */
function launchCount(launches, page) {
  const counted = launches.filter((launch) => launch.reached && !launch.late && !launch.reloaded).length;
  if (counted === launches.length) return `${launches.length} launches`;
  const late = launches.filter((launch) => launch.reached && (launch.late || launch.reloaded)).length;
  const missed = launches.filter((launch) => !launch.reached).length;
  const parts = [`${counted} counted`];
  if (late) parts.push(`${late} late, left out`);
  if (missed) parts.push(`${missed} that did not reach ${page}`);
  return `${launches.length} launches (${parts.join("; ")})`;
}

/**
 * A start's line: what reached the member's page, then each figure.
 * @param {string} name
 * @param {import("./native-check-measure.d.mts").LaunchFigures[]} launches
 * @param {string} [note] what the launches had in common, said first
 */
function startLine(name, launches, note) {
  const f = startFigures(launches);
  const late = f.late ? `; ${f.late} late (the page's watch began after the first page, or in another document), left out of the first page's figures` : "";
  const missed = f.screens.length ? `; the others ended at ${f.screens.join(", ")}` : "";
  return {
    f,
    text:
      `${name} (${note ? `${note}; ` : ""}${f.reached} of ${launches.length} launches reached the member's page${late}${missed}): window shown ${spread(f.shown)}; ` +
      `the app's document arrived (ContentLoading: where the window would show at the frame's first paint) ${spread(f.document)}; its load ended (NavigationCompleted: where ADR 0016's rule shows it) ${spread(f.loadEnd)}; ` +
      `the frame's first paint ${spread(f.paint)}; ` +
      `the check's answer at ${spread(f.checkEnd)}, its own time ${spread(f.check)}; first page with the check ${spread(f.page)}`,
  };
}

/**
 * The gate's line for one mode.
 * @param {string} mode
 * @param {import("./native-check-measure.d.mts").GateStart[]} readings
 */
function gateLine(mode, readings) {
  if (readings.length === 0) return `the gate at start, ${mode}: not measured`;
  const waited = summaryOf(readings.map((r) => r.waitedMs));
  const fve = summaryOf(readings.map((r) => r.fveMs));
  const shell = summaryOf(readings.map((r) => r.shellMs));
  const second = summaryOf(readings.map((r) => r.webFolderMs));
  const before = summaryOf(readings.map((r) => r.waitedMs + (r.webFolderMs ?? 0)));
  const answered = (key) => readings.filter((r) => r[key] !== null).length;
  const modeLimit = TARGETS.fveMs + TARGETS.shellAfterFveMs;
  const within = readings.every((r) => r.waitedMs <= modeLimit && (r.fveMs === null || r.fveMs <= TARGETS.fveMs) && (r.webFolderMs === null || r.webFolderMs <= modeLimit));
  const copies = [...new Set(readings.map((r) => r.copy))].join(" and ");
  /** @param {import("./memory-prototype-plan.d.mts").Summary | null} s */
  const most = (s) => `${ms(s.median)} ms median (max ${ms(s.max)})`;
  return (
    `the gate at start (gate_probe --start: the start's own reader and limits, in a process of its own), ${mode}, ${readings.length} readings: ` +
    `the mode waited ${waited ? most(waited) : "not read"}; ` +
    `fveapi answered at ${fve ? most(fve) : "no time"} in ${answered("fveMs")} of ${readings.length}, ` +
    `the shell at ${shell ? most(shell) : "no time"} in ${answered("shellMs")} of ${readings.length} within the mode's wait; ` +
    `the window's folder's own reading (a Disk start's second)${second ? ` ${most(second)}` : ""} in ${answered("webFolderMs")} of ${readings.length}; ` +
    `the gate's time before the window's web view ${before ? most(before) : "not read"}; ` +
    `the mode decided: ${copies}; ` +
    `K17's limits, fveapi ${ms(TARGETS.fveMs)} ms and the shell ${ms(TARGETS.shellAfterFveMs)} ms after it: ${verdict(within)}`
  );
}

/**
 * The measurements' lines for the step's summary, each labelled: the series, their figures against
 * their targets, the gate, the fresh folder's cost and what the Memory start leaves for the sync.
 * @param {import("./native-check-measure.d.mts").Measured} measured
 * @returns {string[]}
 */
export function describeMeasured(measured) {
  const label = ` (${LABEL_LOCAL})`;
  const { disk, memory } = measured;
  const launches = disk.warm.length + disk.cold.length + memory.fresh.length + memory.kept.length + memory.warm.length + memory.cold.length;
  const lines = [
    `8w's measurements (ADR 0022) 1-3, ${WHERE}, the release build in the disk pass: ${launches} counted launches, ${measured.purges} purges of the standby list` +
      `${measured.gateUnread ? `, ${measured.gateUnread} gate readings unread` : ""}${measured.stopped ? `; stopped early: ${measured.stopped}` : ""}` +
      `${measured.problems.length ? `; ${measured.problems.length} problem(s): ${measured.problems.join("; ")}` : ""}${label}`,
  ];
  const diskWarm = startLine("Disk start, warm", disk.warm);
  const laterMet = diskWarm.f.page !== null && diskWarm.f.page.median <= TARGETS.laterMedianMs && diskWarm.f.page.p95 <= TARGETS.laterP95Ms;
  lines.push(
    `${diskWarm.text}; targets: the frame's target, ${ms(TARGETS.frameMedianMs)} ms median: ${diskWarm.f.shown ? verdict(diskWarm.f.shown.median <= TARGETS.frameMedianMs) : "not measured"}; ` +
      `a later start's, ${ms(TARGETS.laterMedianMs)} ms median and ${ms(TARGETS.laterP95Ms)} ms p95: ${diskWarm.f.page ? verdict(laterMet) : "not measured"} (phase 9's applied pull is not in these)${label}`,
  );
  const diskCold = startLine("Disk start, cold", disk.cold, "the standby list purged before each");
  lines.push(
    `${diskCold.text}; target: a start after a reboot's, ${ms(TARGETS.coldMs)} ms: ${diskCold.f.page ? `${verdict(diskCold.f.page.median <= TARGETS.coldMs)} at the median` : "not measured"}${label}`,
  );
  lines.push(`${gateLine("Disk", disk.gate)}${label}`);
  lines.push(`${gateLine("Memory", memory.gate)}${label}`);
  const fresh = summaryOf(memory.fresh.filter((l) => l.reached && !l.late && !l.reloaded).map((l) => l.firstPageMs));
  const kept = summaryOf(memory.kept.filter((l) => l.reached && !l.late && !l.reloaded).map((l) => l.firstPageMs));
  const freshShown = summaryOf(memory.fresh.map((l) => l.shownMs));
  const keptShown = summaryOf(memory.kept.map((l) => l.shownMs));
  lines.push(
    `the fresh folder's cost (Memory, signed out, launch to the sign-in page): a fresh folder at each start, as the build makes it, ${launchCount(memory.fresh, "the sign-in page")}, ${spread(fresh)}; ` +
      `one folder kept between launches (WEBVIEW2_USER_DATA_FOLDER), ${launchCount(memory.kept, "the sign-in page")}, ${spread(kept)}: ` +
      `${fresh && kept ? `${ms(fresh.median - kept.median)} ms at the median` : "not measured"} (window shown ${spread(freshShown)} against ${spread(keptShown)})${label}`,
  );
  const memoryWarm = startLine("Memory start, warm", memory.warm);
  const left = memoryWarm.f.page ? memoryLeft(memoryWarm.f.page) : null;
  lines.push(
    `${memoryWarm.text}; targets: the frame's target, ${ms(TARGETS.frameMedianMs)} ms median: ${memoryWarm.f.shown ? verdict(memoryWarm.f.shown.median <= TARGETS.frameMedianMs) : "not measured"}; ` +
      (left
        ? `the start's own part (the gate, a fresh folder, an empty copy made in memory, the check), with the full sync's transfer at 10 Mbit/s (${ms(left.transferMs)} ms, estimated from 8ac's ${ms(SYNC_BYTES)} gzipped bytes), ` +
          `leaves ${ms(left.medianLeftMs)} ms at the median and ${ms(left.p95LeftMs)} ms at the p95 for the full sync's apply under 8ac's target (${ms(TARGETS.memoryMedianMs)} ms median, ${ms(TARGETS.memoryP95Ms)} ms p95); ` +
          `the memory_prototype step measures the apply with 8ac's data (${LABEL_SYNTHETIC})`
        : "the Memory start's target: not measured") +
      label,
  );
  const memoryCold = startLine("Memory start, cold", memory.cold, "the standby list purged before each");
  lines.push(`${memoryCold.text}${label}`);
  return lines;
}
