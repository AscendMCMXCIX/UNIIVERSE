import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type Monitor,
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
} from "./native-check-win32.mjs";

/*
  The native check's Windows side (native-check-win32.mjs): where it expects the shell to place a
  window, checked against src-tauri/src/window_state.rs's own cases (the Rust tests use the same
  monitors and frame), and how it reads the Win32 tool. The tool itself, and the windows it reads,
  are the native check in the Desktop workflow's Windows job.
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
