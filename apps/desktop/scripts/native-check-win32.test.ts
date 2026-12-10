import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type Monitor,
  OUTPUT_ENDS_WITHIN,
  WIN32_SOURCE,
  buildWin32Tool,
  centreOn,
  defaultPlacement,
  fitOn,
  frameworkCompiler,
  normalOnScreen,
  outerRect,
  parseToolAnswer,
  placedFromWin32,
  primaryMonitor,
  runWin32Tool,
} from "./native-check-win32.mjs";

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

// The tool is built with the .NET Framework's csc.exe, which knows C# 5 and nothing newer.
const powershell = process.platform !== "win32" && spawnSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", "$PSVersionTable.PSVersion.ToString()"], { encoding: "utf8" }).status === 0;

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
      const result = spawnSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", env: { ...process.env, WIN32_SOURCE }, timeout: 110_000 });
      expect(`${result.stdout}${result.stderr}`.trim()).toBe("compiled");
    },
    120_000,
  );
});
