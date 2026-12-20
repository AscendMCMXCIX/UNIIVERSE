import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type EndResult,
  type Monitor,
  OUTPUT_ENDS_WITHIN,
  type SnapshotProcess,
  WIN32_SOURCE,
  buildWin32Tool,
  centreOn,
  defaultPlacement,
  describeEnd,
  fitOn,
  frameworkCompiler,
  identity,
  normalOnScreen,
  outerRect,
  parseToolAnswer,
  placedFromWin32,
  primaryMonitor,
  processTree,
  runWin32Tool,
  webViewDataFolders,
} from "./native-check-win32.mjs";
import { type FirstAppearance, judgeFirstAppearance } from "./native-check-window.mjs";
import { spawnPowerShell } from "./powershell-test-env.ts";

/*
  The native check's Windows side (native-check-win32.mjs): where it expects the shell to place a
  window, checked against src-tauri/src/window_state.rs's own cases (the Rust tests use the same
  monitors and frame), how it reads the Win32 tool, and how long it waits for it. The tool itself,
  and the windows it reads, are the native check in the Desktop workflow's Windows job; how long the
  check waits for it, and its launch of an app holding none of its handles, are tested here on
  Windows too.
*/

/** tauri.conf.json's main window, and about Windows 11's frame at 100% (window_state.rs's tests). */
const SIZES = { default: { width: 1440, height: 900 }, minimum: { width: 768, height: 520 } };
const FRAME = { width: 16, height: 39 };
/** A monitor whose work area is the whole of it, as window_state.rs's tests give one. */
const monitor = (x: number, y: number, width: number, height: number, scale: number): Monitor => ({
  monitor: { x, y, width, height },
  work: { x, y, width, height },
  dpi: scale * 96,
  primary: true,
  scale,
});
/** 1920×1080 at 100%, less a 48 px taskbar at the bottom. */
const primary = monitor(0, 0, 1920, 1032, 1);

describe("where the native check expects the shell to place a window on Windows (window_state.rs's cases)", () => {
  it("with nothing saved, the default size, centred where it fits with its frame (place_2)", () => {
    expect(defaultPlacement(primary, FRAME, SIZES)).toEqual({ maximized: false, size: SIZES.default, position: { x: 232, y: 46 } });
    const exact = monitor(0, 0, 1440 + 16, 900 + 39, 1);
    expect(defaultPlacement(exact, FRAME, SIZES)).toEqual({ maximized: false, size: SIZES.default, position: { x: 0, y: 0 } });
    // One pixel narrower: 1440 still fits, but not with the frame.
    const placed = defaultPlacement(monitor(0, 0, 1440 + 15, 900 + 39, 1), FRAME, SIZES);
    expect(placed.maximized).toBe(true);
    expect(placed.size.width).toBeCloseTo(1455 * 0.9 - 16, 9);
    expect(placed.size.height).toBeCloseTo(939 * 0.9 - 39, 9);
    expect(placed.position).toEqual({ x: 72, y: 47 });
  });

  it("where the default does not fit, maximised, with normal bounds of 90% of the work area (place_3)", () => {
    const small = monitor(0, 0, 1920, 1008, 1.5);
    const placed = defaultPlacement(small, FRAME, SIZES);
    expect(placed.maximized).toBe(true);
    expect(placed.size.width).toBeCloseTo(1280 * 0.9 - 16, 9);
    expect(placed.size.height).toBeCloseTo(672 * 0.9 - 39, 9);
    expect(placed.position).toEqual({ x: 96, y: 50 });
    // Its normal bounds: 1152×604.8 logical with the frame, 1728×907 physical.
    expect(outerRect(small, placed.position, placed.size, FRAME)).toEqual({ x: 96, y: 50, width: 1728, height: 907 });
  });

  it("a size larger than the work area is reduced to it, and one below the minimum raised to it (place_9, place_12)", () => {
    expect(fitOn({ width: 3000, height: 2000 }, primary, FRAME, SIZES.minimum)).toEqual({ width: 1904, height: 993 });
    expect(centreOn(primary, { width: 1904, height: 993 }, FRAME)).toEqual({ x: 0, y: 0 });
    expect(fitOn({ width: 500, height: 300 }, primary, FRAME, SIZES.minimum)).toEqual(SIZES.minimum);
    // 1024×600 at 150% with a 48 px taskbar at the top: a work area smaller than the minimum.
    const tiny = monitor(0, 48, 1024, 552, 1.5);
    expect(defaultPlacement(tiny, FRAME, SIZES)).toEqual({ maximized: true, size: SIZES.minimum, position: { x: 0, y: 48 } });
    expect(fitOn({ width: 1000, height: 700 }, tiny, FRAME, SIZES.minimum)).toEqual(SIZES.minimum);
  });

  it("centres along an axis that fits, and starts along one that does not", () => {
    const short = monitor(0, 48, 1024, 552, 1);
    const size = fitOn({ width: 1000, height: 700 }, short, FRAME, SIZES.minimum);
    expect(size).toEqual({ width: 1000, height: 520 });
    expect(centreOn(short, size, FRAME)).toEqual({ x: 4, y: 48 });
  });
});

describe("how the native check reads the Win32 tool", () => {
  it("takes a window's outer corner, its client area in logical pixels and its frame, as the shell saves them", () => {
    const window = {
      hwnd: 1,
      pid: 2,
      visible: true,
      iconic: false,
      zoomed: false,
      title: "UNIIVERSE",
      rect: { x: 100, y: 80, width: 1216, height: 840 },
      client: { width: 1200, height: 801 },
      frame: null,
      normal: { x: 100, y: 80, width: 1216, height: 840 },
      dpi: 120,
    };
    expect(placedFromWin32(window)).toEqual({
      viewable: true,
      zoomed: false,
      x: 100,
      y: 80,
      width: 960,
      height: 640.8,
      scale: 1.25,
      title: "UNIIVERSE",
      frame: { width: 12.8, height: 31.2 },
      normal: window.normal,
    });
    expect(placedFromWin32({ ...window, iconic: true })?.viewable).toBe(false);
    expect(placedFromWin32(null)).toBeNull();
  });

  it("moves the normal bounds from workspace coordinates by the primary work area's corner", () => {
    const topTaskbar = { ...monitor(0, 0, 1920, 1080, 1), work: { x: 0, y: 48, width: 1920, height: 1032 } };
    expect(normalOnScreen({ x: 10, y: 20, width: 800, height: 600 }, topTaskbar)).toEqual({ x: 10, y: 68, width: 800, height: 600 });
    expect(normalOnScreen({ x: 10, y: 20, width: 800, height: 600 }, primary)).toEqual({ x: 10, y: 20, width: 800, height: 600 });
    expect(normalOnScreen(null, primary)).toBeNull();
  });

  it("finds the primary monitor, and its scale from its DPI", () => {
    const second = { monitor: { x: 1920, y: 0, width: 1280, height: 1024 }, work: { x: 1920, y: 0, width: 1280, height: 984 }, dpi: 96, primary: false };
    const first = { monitor: { x: 0, y: 0, width: 2560, height: 1440 }, work: { x: 0, y: 0, width: 2560, height: 1392 }, dpi: 144, primary: true };
    expect(primaryMonitor([second, first])).toEqual({ ...first, scale: 1.5 });
    expect(primaryMonitor([second])).toEqual({ ...second, scale: 1 });
    expect(primaryMonitor([])).toBeNull();
  });

  it("parses the tool's last line, and turns an error it reports or a line that is not JSON into an Error", () => {
    expect(parseToolAnswer("monitors", 0, 'starting\r\n[{"dpi":96}]\r\n')).toEqual([{ dpi: 96 }]);
    const reported = parseToolAnswer("windows", 1, '{"error":"InvalidOperationException: process 4 has no window"}');
    expect(reported).toBeInstanceOf(Error);
    expect(String(reported)).toContain("the Win32 tool's windows: InvalidOperationException");
    const garbled = parseToolAnswer("watch", 3, "Unhandled exception", "at Main");
    expect(String(garbled)).toContain("the Win32 tool's watch gave no answer (exit 3)");
  });

  it("finds the .NET Framework's own C# compiler, 64-bit first", () => {
    const env = { WINDIR: "C:\\Windows" };
    const at = (folder: string) => join("C:\\Windows", "Microsoft.NET", folder, "v4.0.30319", "csc.exe");
    expect(frameworkCompiler(env, () => true)).toBe(at("Framework64"));
    expect(frameworkCompiler(env, (path) => path === at("Framework"))).toBe(at("Framework"));
    expect(frameworkCompiler(env, () => false)).toBeNull();
  });
});

/*
  Which processes the check ends on Windows. Windows records a process's parent by id when it is
  created and never updates it, and reuses ids: before, the tool's tree followed recorded parents
  alone, and the check ended processes by ids it had read earlier (taskkill /T /F), so a process of
  the member's whose recorded parent's id the app later took, or one that took the id of an app that
  had exited, could be ended with it. Now each process is named by its id and its creation time, a
  recorded parent counts only for a process created after it, and the tool ends only processes still
  running as themselves that run the build under test or WebView2 (checked below on Windows).
*/
describe("which processes the native check ends on Windows: by id and creation time", () => {
  /** A creation time as the tool gives it: a FILETIME (100 ns since 1601), as a string; `at` in seconds. */
  const at = (seconds: number) => String(133_800_000_000_000_000n + BigInt(Math.round(seconds * 10_000_000)));
  const process = (pid: number, parent: number, seconds: number | null, image: string | null = "msedgewebview2.exe"): SnapshotProcess => ({
    pid,
    parent,
    created: seconds === null ? null : at(seconds),
    image,
    build: image === "uniiverse.exe",
  });
  const app = process(4000, 900, 100, "uniiverse.exe");
  const webview = [process(4100, 4000, 101), process(4200, 4100, 102), process(4300, 4100, 102.5)];
  const pids = (found: SnapshotProcess[]) => found.map((p) => p.pid).sort((a, b) => a - b);

  it("finds the app, its web view's browser process and that process's children, and nothing else", () => {
    const snapshot = [process(4, 0, 0, "System"), process(900, 4, 50, "explorer.exe"), app, ...webview, process(5000, 900, 103, "notepad.exe")];
    expect(pids(processTree(snapshot, [app as { pid: number; created: string }]))).toEqual([4000, 4100, 4200, 4300]);
    expect(identity(app)).toBe(`4000:${at(100)}`);
  });

  it("leaves a process whose recorded parent's id is the app's but which was made before the app: that parent was another process", () => {
    // A launcher of the member's had id 4000, started a long-lived process, and exited; the app took 4000 later.
    const orphan = process(3000, 4000, 20, "member-tool.exe");
    const orphansChild = process(3100, 3000, 21, "msedgewebview2.exe");
    const snapshot = [app, ...webview, orphan, orphansChild];
    expect(pids(processTree(snapshot, [app as { pid: number; created: string }]))).toEqual([4000, 4100, 4200, 4300]);
  });

  it("once the app has exited and its id passed to a newer process, leaves what that one started, and still finds the app's leftovers", () => {
    // The app (created at 100 s) has exited; its web view's browser process lingers; a program of the
    // member's took id 4000 at 150 s and started a process of its own.
    const newer = process(4000, 900, 150, "member-app.exe");
    const newersChild = process(6000, 4000, 151, "msedgewebview2.exe");
    const snapshot = [newer, newersChild, ...webview];
    expect(pids(processTree(snapshot, [app as { pid: number; created: string }]))).toEqual([4100, 4200, 4300]);
  });

  it("never puts a process the tool could not open in a tree", () => {
    const unreadable = process(4400, 4000, null, null);
    expect(pids(processTree([app, unreadable, ...webview], [app as { pid: number; created: string }]))).toEqual([4000, 4100, 4200, 4300]);
  });

  it("says what an end did, never that it ended what still runs", () => {
    const result: EndResult = {
      ended: [{ pid: 4000, image: "uniiverse.exe" }, { pid: 4100, image: "msedgewebview2.exe" }, { pid: 4200, image: "msedgewebview2.exe" }],
      gone: [4300],
      refused: [{ pid: 3000, image: "member-tool.exe" }],
      survived: [{ pid: 4500, image: "msedgewebview2.exe" }],
      ms: 10_012,
    };
    expect(describeEnd(result)).toBe(
      "ended 1 uniiverse.exe, 2 msedgewebview2.exe; 1 had exited already; left 3000 (member-tool.exe): neither the build under test nor WebView2, or not the check's to end; still running 10.0 s after being ended: 4500 (msedgewebview2.exe)",
    );
    expect(describeEnd({ ended: [], gone: [4000], refused: [], survived: [], ms: 0 })).toBe("ended none; 1 had exited already");
  });
});

/*
  Where the session's web view keeps its profile on Windows (R5A-3): msedgedriver gives WebView2 a
  folder of its own, in its temporary folder (the Desktop run of 10 Dec 2026 listed the browser's
  processes with --user-data-dir="C:\Windows\SystemTemp\scoped_dir1988_...\EBWebView"), not the
  app's EBWebView, so the image checks' scans read it from the browser processes' command lines. The
  lines below are made up in that shape.
*/
describe("the session's web view profile on Windows, from its processes' command lines", () => {
  const exe = `"C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application\\158.0.4370.61\\msedgewebview2.exe"`;
  const browser = `${exe} --embedded-browser-webview=1 --webview-exe-name=uniiverse.exe --webview-exe-version=2.0.0-alpha.0 --user-data-dir="C:\\Windows\\SystemTemp\\scoped_dir1_2\\EBWebView" --noerrdialogs --lang=en-US`;
  const crashpad = `${exe} --type=crashpad-handler --user-data-dir=C:\\Windows\\SystemTemp\\scoped_dir1_2\\EBWebView /prefetch:4 "--annotation=exe=C:\\Program Files (x86)\\x.exe"`;
  const renderer = `${exe} --type=renderer --noerrdialogs --user-data-dir="C:\\WINDOWS\\SystemTemp\\SCOPED_DIR1_2\\EBWebView" --webview-exe-name=uniiverse.exe --lang=en-US`;

  it("is each --user-data-dir of the processes the app's executable hosts, once whatever its case", () => {
    expect(webViewDataFolders([browser, crashpad, renderer], "uniiverse.exe")).toEqual(["C:\\Windows\\SystemTemp\\scoped_dir1_2\\EBWebView"]);
    expect(webViewDataFolders([browser], "UNIIVERSE.EXE")).toEqual(["C:\\Windows\\SystemTemp\\scoped_dir1_2\\EBWebView"]);
  });

  it("reads the folder in each of the forms a command line quotes it, spaces included", () => {
    const quotedWhole = `${exe} --webview-exe-name=uniiverse.exe "--user-data-dir=C:\\Users\\A B\\AppData\\Local\\Temp\\scoped_dir3_4\\EBWebView" --lang=en-US`;
    const bare = `${exe} --webview-exe-name=uniiverse.exe --user-data-dir=D:\\t\\scoped_dir5_6\\EBWebView --lang=en-US`;
    expect(webViewDataFolders([quotedWhole, bare], "uniiverse.exe")).toEqual(["C:\\Users\\A B\\AppData\\Local\\Temp\\scoped_dir3_4\\EBWebView", "D:\\t\\scoped_dir5_6\\EBWebView"]);
  });

  it("leaves out another app's web view, and the other shell's: none when no process is the app's", () => {
    const other = browser.replace("--webview-exe-name=uniiverse.exe", "--webview-exe-name=msteams.exe").replace("scoped_dir1_2", "other");
    expect(webViewDataFolders([other], "uniiverse.exe")).toEqual([]);
    expect(webViewDataFolders([browser], "uniiverse-test.exe")).toEqual([]);
    expect(webViewDataFolders([crashpad], "uniiverse.exe")).toEqual([]);
    expect(webViewDataFolders([], "uniiverse.exe")).toEqual([]);
  });
});

const windows = process.platform === "win32";
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** Whether a process runs (a zombie, which has ended and waits to be reaped, does not). */
function alive(pid: number): boolean {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return !["Z", "X"].includes(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[0]!);
  } catch {
    if (existsSync("/proc/self/stat")) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }
}
/** `promise`'s outcome (its value, or the Error it rejects with), or "never settled" after `ms`. */
const outcomeWithin = (promise: Promise<unknown>, ms: number) =>
  Promise.race([promise.then((value) => value, (error: unknown) => error), sleep(ms).then(() => "never settled")]);
/** Compiles the C# `source` with the .NET Framework's csc.exe into `folder` (Windows): the program's path. */
function compileOnWindows(folder: string, name: string, source: string, target: "exe" | "winexe"): string {
  const file = join(folder, `${name}.cs`);
  writeFileSync(file, source);
  const program = join(folder, `${name}.exe`);
  const built = spawnSync(frameworkCompiler()!, ["/nologo", `/target:${target}`, `/out:${program}`, file], { encoding: "utf8", timeout: 110_000, windowsHide: true });
  if (built.status !== 0) throw new Error(`csc.exe could not build ${name} (exit ${built.status}): ${built.error?.message ?? ""} ${built.stdout ?? ""}${built.stderr ?? ""}`.trim());
  return program;
}
/** A stand-in app for Windows: a program with no window, which runs on for a minute with whatever it was handed. */
const STAND_IN_APP = "public static class StandInApp { public static void Main() { System.Threading.Thread.Sleep(60000); } }\n";
/** Ends process `pid` on Windows, with the processes it started. */
const endOnWindows = (pid: number) => spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 30_000 });
/** The note runWin32Tool gives when a process the tool started holds its output after the tool has exited. */
const HELD_OPEN = (command: string) => `the Win32 tool's ${command} exited, but a process it started still held its output 2 s later: its answer was read as the tool left it`;

/*
  How long the check waits for the Win32 tool (Desktop run 48483374917). The tool's `watch` launched
  the app with handle inheritance (Process.Start without the shell), and the app, which the check
  leaves running, held the tool's output pipes: the tool answered and exited, but its output never
  ended, the check waited for that end, and its time limit only killed the tool, which had already
  gone. The check hung until the job's limit. Stand-in tools here, shell scripts, start a process
  that holds their pipes as the app held them; they run wherever a POSIX shell does (on Windows the
  real tool's launch is tested below).
*/
describe.skipIf(windows)("how long the native check waits for the Win32 tool (stand-in tools)", () => {
  /** A stand-in tool, the script `body`, in a folder of its own; `$2` is a file it may write the ids of processes to. */
  function standIn(body: string) {
    const dir = mkdtempSync(join(tmpdir(), "native-check-win32-stand-in-"));
    const tool = join(dir, "tool.sh");
    writeFileSync(tool, `#!/bin/sh\n${body}\n`);
    chmodSync(tool, 0o755);
    const pids = join(dir, "pids");
    const started = () => (existsSync(pids) ? readFileSync(pids, "utf8").split("\n").filter(Boolean).map(Number) : []);
    const cleanUp = () => {
      for (const pid of started()) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // gone
        }
      }
      rmSync(dir, { recursive: true, force: true });
    };
    return { tool, pids, started, cleanUp };
  }

  it("settles with the tool's answer once the tool has exited, though a process it started still holds its output", async () => {
    // The answer, then exit; the process it started runs on with the tool's pipes, as the app did.
    const stand = standIn(`sleep 60 &\necho $! >> "$2"\necho '{"pid":7,"lastHidden":0.25,"shown":0.5,"exitCode":null}'`);
    const notes: string[] = [];
    try {
      const startedAt = Date.now();
      const outcome = await outcomeWithin(runWin32Tool(stand.tool, ["watch", stand.pids], { timeout: 10_000, note: (text) => notes.push(text) }), 8_000);
      expect(outcome).toEqual({ pid: 7, lastHidden: 0.25, shown: 0.5, exitCode: null });
      expect(Date.now() - startedAt).toBeLessThan(OUTPUT_ENDS_WITHIN + 2_000);
      expect(notes).toEqual([HELD_OPEN("watch")]);
      // Read without ending what the tool started: the app the real tool launches is to keep running.
      expect(stand.started().map(alive)).toEqual([true]);
    } finally {
      stand.cleanUp();
    }
  }, 20_000);

  it("rejects at its deadline while the tool still runs, ending it and every process it started", async () => {
    // No answer: the tool sleeps on (exec keeps its id), and the process it started holds its pipes.
    const stand = standIn(`sleep 60 &\necho $! >> "$2"\necho $$ >> "$2"\nexec sleep 60`);
    try {
      const startedAt = Date.now();
      const outcome = await outcomeWithin(runWin32Tool(stand.tool, ["watch", stand.pids], { timeout: 1_500 }), 8_000);
      expect(String(outcome)).toBe("Error: the Win32 tool's watch gave no answer within 1.5 s, and was ended with every process it started");
      expect(Date.now() - startedAt).toBeLessThan(4_000);
      expect(stand.started()).toHaveLength(2);
      const goneBy = Date.now() + 3_000;
      while (stand.started().some(alive) && Date.now() < goneBy) await sleep(50);
      expect(stand.started().filter(alive)).toEqual([]);
    } finally {
      stand.cleanUp();
    }
  }, 20_000);

  it("reads an answer at once when the tool's output ends with it, and says what an answer that is not JSON was", async () => {
    const quick = standIn(`echo 'starting'\necho '[{"dpi":96}]'`);
    const garbled = standIn(`echo 'Unhandled exception' >&2\nexit 3`);
    const notes: string[] = [];
    try {
      const startedAt = Date.now();
      expect(await runWin32Tool(quick.tool, ["monitors"], { note: (text) => notes.push(text) })).toEqual([{ dpi: 96 }]);
      expect(Date.now() - startedAt).toBeLessThan(OUTPUT_ENDS_WITHIN);
      expect(String(await outcomeWithin(runWin32Tool(garbled.tool, ["windows"], { note: (text) => notes.push(text) }), 8_000))).toBe(
        "Error: the Win32 tool's windows gave no answer (exit 3): Unhandled exception",
      );
      expect(notes).toEqual([]);
    } finally {
      quick.cleanUp();
      garbled.cleanUp();
    }
  }, 20_000);

  it("rejects, saying so, when the tool cannot run or was not built", async () => {
    expect(String(await outcomeWithin(runWin32Tool(join(tmpdir(), "native-check-no-such-tool"), ["monitors"]), 8_000))).toMatch(/^Error: the Win32 tool's monitors could not run: spawn .*ENOENT/);
    expect(String(await outcomeWithin(runWin32Tool(null, ["monitors"]), 8_000))).toBe("Error: the check's Win32 tool was not built");
  });
});

/*
  The same on Windows, with its own pipes and the launch of run 48483374917: a stand-in tool,
  compiled with csc.exe, starts a stand-in app as the tool's watch did then (Process.Start without
  the shell, which creates the process with handle inheritance on), so the app holds the tool's
  output pipes for as long as it runs.
*/
describe.skipIf(!windows)("how long the native check waits for the Win32 tool (stand-in tools, Windows)", () => {
  let folder = "";
  let app = "";
  let tool = "";
  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), "native-check-win32-stand-in-"));
    app = compileOnWindows(folder, "stand-in-app", STAND_IN_APP, "winexe");
    // Its arguments: the command, the app, a file for the processes' ids, and "answer" or "silent".
    const source = [
      "using System;",
      "using System.Diagnostics;",
      "using System.IO;",
      "public static class StandInTool",
      "{",
      "    public static int Main(string[] args)",
      "    {",
      "        ProcessStartInfo info = new ProcessStartInfo(args[1]);",
      "        info.UseShellExecute = false;",
      "        Process app = Process.Start(info);",
      '        File.AppendAllText(args[2], app.Id + "\\n" + Process.GetCurrentProcess().Id + "\\n");',
      '        if (args[3] == "silent") { System.Threading.Thread.Sleep(60000); return 0; }',
      '        Console.WriteLine("{\\"pid\\":" + app.Id + ",\\"lastHidden\\":0.25,\\"shown\\":0.5,\\"exitCode\\":null}");',
      "        return 0;",
      "    }",
      "}",
      "",
    ].join("\n");
    tool = compileOnWindows(folder, "stand-in-tool", source, "exe");
  }, 240_000);
  afterAll(() => {
    if (folder) rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  /** The ids the stand-in tool wrote: the app's, then its own. */
  const started = (ids: string) => (existsSync(ids) ? readFileSync(ids, "utf8").split(/\r?\n/).filter(Boolean).map(Number) : []);

  it("settles with the tool's answer once the tool has exited, though the app it started holds its output (Windows)", async () => {
    const ids = join(folder, "answer-ids");
    const notes: string[] = [];
    try {
      const startedAt = Date.now();
      const outcome = await outcomeWithin(runWin32Tool(tool, ["watch", app, ids, "answer"], { timeout: 30_000, note: (text) => notes.push(text) }), 20_000);
      expect(outcome).toMatchObject({ lastHidden: 0.25, shown: 0.5, exitCode: null });
      expect(Date.now() - startedAt).toBeLessThan(OUTPUT_ENDS_WITHIN + 8_000);
      expect(notes).toEqual([HELD_OPEN("watch")]);
      // The app is left running, as the check leaves the real tool's launch.
      const [appPid] = started(ids);
      expect((outcome as { pid: number }).pid).toBe(appPid);
      expect(alive(appPid!)).toBe(true);
    } finally {
      for (const pid of started(ids)) endOnWindows(pid);
    }
  }, 60_000);

  it("rejects at its deadline while the tool still runs, ending it and the app it started (Windows)", async () => {
    const ids = join(folder, "silent-ids");
    try {
      const startedAt = Date.now();
      const outcome = await outcomeWithin(runWin32Tool(tool, ["watch", app, ids, "silent"], { timeout: 5_000 }), 40_000);
      expect(String(outcome)).toBe("Error: the Win32 tool's watch gave no answer within 5 s, and was ended with every process it started");
      expect(Date.now() - startedAt).toBeLessThan(20_000);
      const pids = started(ids);
      expect(pids).toHaveLength(2);
      const goneBy = Date.now() + 10_000;
      while (pids.some(alive) && Date.now() < goneBy) await sleep(100);
      expect(pids.filter(alive)).toEqual([]);
    } finally {
      for (const pid of started(ids)) endOnWindows(pid);
    }
  }, 90_000);
});

/*
  The real tool on Windows, on stand-ins. Its watch (Desktop run 48675422294's "hidden at 3.27 s,
  shown at 3.31 s" also fits a window that did not exist until 3.3 s): a look that finds no window
  says nothing, so a window that only appears as it is shown, or is made visible, is never seen
  hidden, and the check does not pass it. Its ends: only a process still running as itself (its id
  and creation time), and only the build under test or WebView2, each through a handle.
*/
/** A stand-in for the app's window, by its environment: STAND_IN_CLASS, then STAND_IN_DELAY_MS before it is made and STAND_IN_HIDDEN_MS hidden once made (0: made visible). */
const STAND_IN_WINDOW = [
  "using System;",
  "using System.Runtime.InteropServices;",
  "using System.Threading;",
  "public static class StandInWindow",
  "{",
  "    delegate IntPtr WindowProcedure(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);",
  "    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]",
  "    struct WNDCLASSEXW",
  "    {",
  "        public int cbSize; public int style; public WindowProcedure lpfnWndProc; public int cbClsExtra; public int cbWndExtra;",
  "        public IntPtr hInstance; public IntPtr hIcon; public IntPtr hCursor; public IntPtr hbrBackground;",
  "        public string lpszMenuName; public string lpszClassName; public IntPtr hIconSm;",
  "    }",
  '    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern ushort RegisterClassExW(ref WNDCLASSEXW windowClass);',
  '    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowExW(int exStyle, string className, string title, uint style, int x, int y, int width, int height, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);',
  '    [DllImport("user32.dll")] static extern IntPtr DefWindowProcW(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);',
  '    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int command);',
  '    [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandleW(IntPtr name);',
  "    static readonly WindowProcedure procedure = Procedure;",
  "    static IntPtr Procedure(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam) { return DefWindowProcW(hwnd, message, wParam, lParam); }",
  "    public static void Main()",
  "    {",
  '        Thread.Sleep(int.Parse(Environment.GetEnvironmentVariable("STAND_IN_DELAY_MS")));',
  '        string name = Environment.GetEnvironmentVariable("STAND_IN_CLASS");',
  "        WNDCLASSEXW windowClass = new WNDCLASSEXW();",
  "        windowClass.cbSize = Marshal.SizeOf(typeof(WNDCLASSEXW));",
  "        windowClass.lpfnWndProc = procedure;",
  "        windowClass.hInstance = GetModuleHandleW(IntPtr.Zero);",
  "        windowClass.lpszClassName = name;",
  "        RegisterClassExW(ref windowClass);",
  '        int hidden = int.Parse(Environment.GetEnvironmentVariable("STAND_IN_HIDDEN_MS"));',
  "        uint style = 0x00CF0000 /* WS_OVERLAPPEDWINDOW */ | (hidden == 0 ? 0x10000000u /* WS_VISIBLE */ : 0u);",
  '        IntPtr hwnd = CreateWindowExW(0, name, "Stand-in", style, 40, 40, 800, 600, IntPtr.Zero, IntPtr.Zero, windowClass.hInstance, IntPtr.Zero);',
  "        if (hidden > 0) { Thread.Sleep(hidden); ShowWindow(hwnd, 4 /* SW_SHOWNOACTIVATE */); }",
  "        Thread.Sleep(60000);",
  "    }",
  "}",
  "",
].join("\n");
/** A stand-in for a process that starts another (its first argument) and runs on for a minute. */
const STAND_IN_PARENT = [
  "public static class StandInParent",
  "{",
  "    public static void Main(string[] args)",
  "    {",
  "        System.Diagnostics.ProcessStartInfo info = new System.Diagnostics.ProcessStartInfo(args[0]);",
  "        info.UseShellExecute = false;",
  "        System.Diagnostics.Process.Start(info);",
  "        System.Threading.Thread.Sleep(60000);",
  "    }",
  "}",
  "",
].join("\n");

describe.skipIf(!windows)("the Win32 tool's watch and its ends, on stand-ins (Windows)", () => {
  let folder = "";
  let tool = "";
  let standInWindow = "";
  let standInApp = "";
  let standInParent = "";
  beforeAll(() => {
    // By its long path (the runner's temporary folder is reached by an 8.3 name), as the build under test is named.
    folder = realpathSync.native(mkdtempSync(join(tmpdir(), "native-check-win32-tool-")));
    const built = buildWin32Tool(folder);
    if (!built.tool) throw new Error(String(built.problem));
    tool = built.tool;
    standInWindow = compileOnWindows(folder, "stand-in-window", STAND_IN_WINDOW, "winexe");
    standInApp = compileOnWindows(folder, "stand-in-app", STAND_IN_APP, "winexe");
    standInParent = compileOnWindows(folder, "stand-in-parent", STAND_IN_PARENT, "winexe");
  }, 240_000);
  afterAll(() => {
    if (folder) rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const CLASS = "NativeCheckStandInWindow";
  type Watched = FirstAppearance & { pid: number; created: string };
  /** The tool's watch of the stand-in window, made after `delay` ms and kept hidden `hidden` ms; the stand-in is ended after. */
  async function watch(delay: number, hidden: number): Promise<Watched> {
    const env = { ...process.env, STAND_IN_CLASS: CLASS, STAND_IN_DELAY_MS: String(delay), STAND_IN_HIDDEN_MS: String(hidden) };
    const answer = (await runWin32Tool(tool, ["watch", standInWindow, CLASS, 12_000, 25], { env, timeout: 30_000 })) as Watched;
    endOnWindows(answer.pid);
    return answer;
  }

  it("a window that appears only as it is shown is never seen hidden, and the check does not pass it", async () => {
    const answer = await watch(800, 0);
    expect(answer.found).toBeGreaterThan(0.7);
    expect(answer.shown).not.toBeNull();
    expect(answer.hiddenLooks).toBeLessThan(2);
    expect(judgeFirstAppearance(answer, { watchedFor: 12 }).status).toBe("fail");
  }, 60_000);

  it("a window made visible is not passed either", async () => {
    const answer = await watch(0, 0);
    expect(answer.hiddenLooks).toBeLessThan(2);
    expect(judgeFirstAppearance(answer, { watchedFor: 12 }).status).toBe("fail");
  }, 60_000);

  it("a window made hidden and shown a second later is seen hidden from when it is found, and passes", async () => {
    const answer = await watch(0, 1000);
    expect(answer.hiddenLooks).toBeGreaterThan(10);
    expect(answer.shown! - answer.found!).toBeGreaterThan(0.9);
    expect(answer.lastHidden!).toBeLessThan(answer.shown!);
    expect(judgeFirstAppearance(answer, { watchedFor: 12 })).toMatchObject({ status: "pass" });
  }, 60_000);

  it("ends a process only while it runs as itself and runs the build under test; wait-exit counts it as gone otherwise", async () => {
    const child = spawn(standInApp, [], { stdio: "ignore", windowsHide: true });
    try {
      const [me] = (await runWin32Tool(tool, ["processes", standInApp])) as Array<{ pid: number; created: string }>;
      expect(me?.pid).toBe(child.pid);
      // As if its id had passed to another process: another creation time.
      const other = `${me!.pid}:${BigInt(me!.created) + 1n}`;
      expect(await runWin32Tool(tool, ["wait-exit", 5000, other])).toMatchObject({ exited: true, running: [] });
      expect(await runWin32Tool(tool, ["end", standInApp, 5000, other])).toMatchObject({ ended: [], gone: [me!.pid], refused: [], survived: [] });
      expect(alive(me!.pid)).toBe(true);
      // Itself, but not the build under test, nor WebView2: left running.
      expect(await runWin32Tool(tool, ["end", join(folder, "uniiverse.exe"), 5000, identity(me!)])).toMatchObject({ ended: [], refused: [{ pid: me!.pid, image: "stand-in-app.exe" }] });
      expect(await runWin32Tool(tool, ["wait-exit", 300, identity(me!)])).toMatchObject({ exited: false, running: [me!.pid] });
      // Itself, and the build under test: ended, and waited for.
      expect(await runWin32Tool(tool, ["end", standInApp, 5000, identity(me!)])).toMatchObject({ ended: [{ pid: me!.pid, image: "stand-in-app.exe" }], gone: [], refused: [], survived: [] });
      expect(alive(me!.pid)).toBe(false);
    } finally {
      endOnWindows(child.pid!);
    }
  }, 60_000);

  it("its snapshot gives each process its creation time, from which the check finds what a process started", async () => {
    const parent = spawn(standInParent, [standInApp], { stdio: "ignore", windowsHide: true });
    try {
      let snapshot: SnapshotProcess[] = [];
      const by = Date.now() + 20_000;
      while (!snapshot.some((p) => p.parent === parent.pid && p.image === "stand-in-app.exe") && Date.now() < by) {
        await sleep(200);
        snapshot = (await runWin32Tool(tool, ["snapshot", standInParent])) as SnapshotProcess[];
      }
      const root = snapshot.find((p) => p.pid === parent.pid);
      expect(root).toMatchObject({ image: "stand-in-parent.exe", build: true });
      expect(root?.created).toMatch(/^\d{17,}$/);
      const tree = processTree(snapshot, [root as { pid: number; created: string }]);
      expect(tree.map((p) => p.image).sort()).toEqual(["stand-in-app.exe", "stand-in-parent.exe"]);
      expect(tree.every((p) => BigInt(p.created!) >= BigInt(root!.created!))).toBe(true);
    } finally {
      endOnWindows(parent.pid!);
    }
  }, 60_000);
});

// The tool is built with the .NET Framework's csc.exe, which knows C# 5 and nothing newer.
const powershell = process.platform !== "win32" && spawnPowerShell("pwsh", ["-NoProfile", "-NonInteractive", "-Command", "$PSVersionTable.PSVersion.ToString()"], { encoding: "utf8" }).status === 0;

describe("the Win32 tool's source", () => {
  it.skipIf(process.platform !== "win32")(
    "compiles with the .NET Framework's csc.exe (Windows)",
    () => {
      const folder = mkdtempSync(join(tmpdir(), "native-check-win32-"));
      try {
        expect(buildWin32Tool(folder)).toMatchObject({ problem: null });
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
    120_000,
  );

  // The real tool's watch, on a stand-in app that runs on for a minute with whatever it was handed:
  // the tool's output must end when the tool exits, so the app holds none of its handles.
  it.skipIf(!windows)(
    "launches an app holding none of its handles: its output ends when it exits, with the app still running (Windows)",
    async () => {
      const folder = mkdtempSync(join(tmpdir(), "native-check-win32-"));
      let app: number | null = null;
      try {
        const { tool, problem } = buildWin32Tool(folder);
        expect(problem).toBeNull();
        const standInApp = compileOnWindows(folder, "stand-in-app", STAND_IN_APP, "winexe");
        const notes: string[] = [];
        const answer = (await runWin32Tool(tool, ["watch", standInApp, "NativeCheckNoSuchClass", 1000, 50], { timeout: 30_000, note: (text) => notes.push(text) })) as { pid: number; shown: number | null; exitCode: number | null };
        app = answer.pid;
        expect(answer).toMatchObject({ shown: null, exitCode: null });
        expect(notes).toEqual([]);
      } finally {
        if (app) endOnWindows(app);
        rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      }
    },
    120_000,
  );

  it.skipIf(!powershell)(
    "compiles as C# 5, the language of the .NET Framework's csc.exe (PowerShell; not on Windows)",
    () => {
      const script = `$source = Get-Content -Raw -LiteralPath $env:WIN32_SOURCE
        Add-Type -TypeDefinition $source -Language CSharp -CompilerOptions '-langversion:5' -ErrorAction Stop
        'compiled'`;
      const result = spawnPowerShell("pwsh", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", env: { ...process.env, WIN32_SOURCE }, timeout: 110_000 });
      expect(`${result.stdout}${result.stderr}`.trim()).toBe("compiled");
    },
    120_000,
  );
});

/*
  Local mode's commands (PLAN-phase8 8c): their arguments and the parts that need no Win32, checked
  here through PowerShell on Linux (the tool's Main answers its argument checks there, and each call
  that reaches Windows' own DLLs fails with DllNotFoundException, which shows it got that far). The
  credential names must match scripts/native-check-local.mjs's on every case.
*/
describe("the Win32 tool's local mode commands (8c), through PowerShell on Linux", () => {
  const TARGETS = [
    ["desktop-session@127.0.0.1.app.uniiverse.desktop", "app.uniiverse.desktop", "127.0.0.1"],
    ["desktop-session:app.uniiverse.desktop@127.0.0.1:3000.UNIIVERSE", "app.uniiverse.desktop", "127.0.0.1"],
    ["desktop-session-end:app.uniiverse.desktop@127.0.0.1:3000.UNIIVERSE", "app.uniiverse.desktop", "127.0.0.1:3000"],
    ["desktop-session@127.0.0.1.app.uniiverse.desktop.test", "app.uniiverse.desktop", "127.0.0.1"],
    ["desktop-session@127.0.0.1.app.uniiverse.desktop.test", "app.uniiverse.desktop.test", "127.0.0.10"],
    ["desktop-session:app.uniiverse.desktop.test@127.0.0.1:3001.UNIIVERSE", "app.uniiverse.desktop", "127.0.0.1:3000"],
    ["desktop-session@127.0.0.1.xapp.uniiverse.desktop", "app.uniiverse.desktop", "127.0.0.1"],
    ["keyring:desktop-session@127.0.0.1@app.uniiverse.desktop", "app.uniiverse.desktop", "127.0.0.1"],
    ["app.uniiverse.desktopx", "app.uniiverse.desktop", "127.0.0.1"],
    ["git:https://github.com", "app.uniiverse.desktop", "github.com"],
  ] as const;
  const SNAPSHOTS: Array<[string, boolean]> = [
    ['{"v":1,"state":"live","snapshot":{"members":[]},"facts":{}}', true],
    ['{"v":1,"snapshot":null}', false],
    ['{ "snapshot" : { } }', true],
    ['{"a":"x\\"snapshot\\":{","snapshot":{}}', true],
    ['{"a":{"snapshot":{}}}', false],
    ['{"a":[1,{"b":"}"}],"snapshot":{"c":[]}}', true],
    ['{"snap\\u0073hot":{}}', true],
    ['[{"snapshot":{}}]', false],
    ['{"v":1', false],
    ["", false],
    ["not json", false],
  ];
  const ASKED: Array<[string[], RegExp]> = [
    [["keys", "1:2", "app.uniiverse.desktop", "ctrl+x"], /ArgumentException: keys sends ctrl\+s, ctrl\+p or ctrl\+shift\+s/],
    [["keys", "notanid", "app.uniiverse.desktop", "ctrl+s"], /ArgumentException: a process is named <pid>:<created>/],
    [["keys", "1:2", "app.uniiverse.desktop"], /ArgumentException: keys needs at least one combination/],
    [["menu", "1:2", ""], /ArgumentException: a window class is needed/],
    [["cred-count", "a"], /ArgumentException: an identifier is reverse-DNS labels/],
    [["cred-clear", "*"], /ArgumentException: an identifier is reverse-DNS labels/],
    [["has-snapshot", "app.uniiverse.desktop", ""], /ArgumentException: has-snapshot needs the server's host/],
    [["crash-thread", "x", "C:\\a.exe"], /ArgumentException: a process is named <pid>:<created>/],
    [["crash-thread", "1:2", ""], /ArgumentException: crash-thread needs the build's executable/],
    [["crash-thread", "1:2"], /IndexOutOfRangeException/],
    [["no-such-command"], /ArgumentException: unknown command/],
  ];
  /**
   * Arguments that pass: the call goes on to Windows' own DLL, which Linux does not have (in
   * PowerShell's in-memory assembly the runtime's search for it fails as ArgumentNullException,
   * elsewhere as DllNotFoundException): an error, never an argument's refusal.
   */
  const PASSING = [
    ["cred-count", "app.uniiverse.desktop", "127.0.0.1"],
    ["cred-clear", "app.uniiverse.desktop"],
    ["has-snapshot", "app.uniiverse.desktop", "127.0.0.1"],
  ];
  let answer: {
    identifier: boolean[];
    host: boolean[];
    snapshot: boolean[];
    text: string[];
    combinations: Array<number[] | "refused">;
    identifiers: string[];
    asked: Array<{ code: number; out: string }>;
  } | null = null;

  beforeAll(() => {
    if (!powershell) return;
    const cases = {
      targets: TARGETS.map(([target, identifier, host]) => ({ target, identifier, host })),
      snapshots: SNAPSHOTS.map(([json]) => json),
      blobs: [Buffer.from('{"snapshot":{}}', "utf8"), Buffer.from('{"snapshot":{}}', "utf16le"), Buffer.from("é\u{1F600}", "utf8")].map((b) => b.toString("base64")),
      combinations: ["ctrl+s", "ctrl+p", "ctrl+shift+s", "ctrl+x", "CTRL+S"],
      identifiers: ["app.uniiverse.desktop", "app.uniiverse.desktop.test", "a", "", "*", "app..desktop", "app.uniiverse.desktop@x"],
      asked: [...ASKED.map(([args]) => args), ...PASSING],
    };
    const script = String.raw`$ErrorActionPreference = 'Stop'
      $source = Get-Content -Raw -LiteralPath $env:WIN32_SOURCE
      Add-Type -TypeDefinition $source -Language CSharp -CompilerOptions '-langversion:5'
      $T = [NativeCheckWin32]
      $cases = $env:CASES | ConvertFrom-Json
      function Ask([string[]] $Arguments) {
        $old = [Console]::Out
        $writer = [IO.StringWriter]::new()
        [Console]::SetOut($writer)
        try { $code = $T::Main($Arguments) } finally { [Console]::SetOut($old) }
        [ordered]@{ code = $code; out = $writer.ToString().Trim() }
      }
      $result = [ordered]@{
        identifier = @($cases.targets | ForEach-Object { $T::NamesIdentifier($_.target, $_.identifier) })
        host = @($cases.targets | ForEach-Object { $T::NamesHost($_.target, $_.host) })
        snapshot = @($cases.snapshots | ForEach-Object { $T::SnapshotIn([string]$_) })
        text = @($cases.blobs | ForEach-Object { $T::BlobText([Convert]::FromBase64String($_)) })
        combinations = @($cases.combinations | ForEach-Object { try { ,@($T::Combination($_) | ForEach-Object { [int]$_ }) } catch { 'refused' } })
        identifiers = @($cases.identifiers | ForEach-Object { try { $T::CheckIdentifier([string]$_); 'ok' } catch { 'refused' } })
        asked = @($cases.asked | ForEach-Object { Ask ([string[]]$_) })
      }
      $result | ConvertTo-Json -Compress -Depth 6`;
    const result = spawnPowerShell("pwsh", ["-NoProfile", "-NonInteractive", "-Command", script], {
      encoding: "utf8",
      env: { ...process.env, WIN32_SOURCE, CASES: JSON.stringify(cases) },
      timeout: 110_000,
    });
    const last = result.stdout.trim().split("\n").pop() ?? "";
    answer = last.startsWith("{") ? JSON.parse(last) : null;
    if (!answer) throw new Error(`PowerShell gave no answer: ${`${result.stdout}${result.stderr}`.slice(-800)}`);
  }, 120_000);

  it.skipIf(!powershell)("matches credential names as the native check's reset does, on every case", async () => {
    const { namesHost, namesIdentifier } = await import("./native-check-local.mjs");
    expect(answer!.identifier).toEqual(TARGETS.map(([target, identifier]) => namesIdentifier(target, identifier)));
    expect(answer!.host).toEqual(TARGETS.map(([target, , host]) => namesHost(target, host)));
    // Both kinds occur among the cases.
    expect(answer!.identifier).toContain(true);
    expect(answer!.identifier).toContain(false);
    expect(answer!.host).toContain(true);
    expect(answer!.host).toContain(false);
  });

  it.skipIf(!powershell)("says whether a record holds a snapshot: a top-level object only, whatever its strings hold", () => {
    expect(answer!.snapshot).toEqual(SNAPSHOTS.map(([, has]) => has));
  });

  it.skipIf(!powershell)("reads a blob as UTF-16LE when it looks so, as UTF-8 otherwise", () => {
    expect(answer!.text).toEqual(['{"snapshot":{}}', '{"snapshot":{}}', "é\u{1F600}"]);
  });

  it.skipIf(!powershell)("sends Ctrl+S, Ctrl+P and Ctrl+Shift+S, and no other combination", () => {
    expect(answer!.combinations).toEqual([[0x11, 0x53], [0x11, 0x50], [0x11, 0x10, 0x53], "refused", "refused"]);
  });

  it.skipIf(!powershell)("takes only a build's identifier, so that no command matches every credential", () => {
    expect(answer!.identifiers).toEqual(["ok", "ok", "refused", "refused", "refused", "refused", "refused"]);
  });

  it.skipIf(!powershell)("refuses wrong arguments before it asks Windows anything, with exit code 1 and the error as JSON", () => {
    expect(answer!.asked).toHaveLength(ASKED.length + PASSING.length);
    for (const [i, [args, said]] of ASKED.entries()) {
      const { code, out } = answer!.asked[i]!;
      expect(code, args.join(" ")).toBe(1);
      const error = (JSON.parse(out) as { error: string }).error;
      expect(error, args.join(" ")).toMatch(said);
    }
    for (const [i, args] of PASSING.entries()) {
      const { code, out } = answer!.asked[ASKED.length + i]!;
      expect(code, args.join(" ")).toBe(1);
      const error = (JSON.parse(out) as { error: string }).error;
      expect(error, args.join(" ")).toMatch(/^(DllNotFoundException|ArgumentNullException): /);
      expect(error, args.join(" ")).not.toMatch(/^ArgumentException: /);
    }
  });
});
