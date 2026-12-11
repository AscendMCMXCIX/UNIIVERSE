/*
  The native check's view of the window on Windows (scripts/native-check.mjs): the Win32 tool
  (scripts/native-check-win32.cs), compiled when the check starts by the .NET Framework's own C#
  compiler, which every Windows has, and run once per question; and where the shell's placement
  rules (src-tauri/src/window_state.rs) put a window on a monitor, for the check to compare the window
  Win32 reads against.

  On Linux the window checks read the X server (xwininfo, xprop) under a display with no window
  manager: no frame, and the whole screen to work in. On Windows the window has a frame and the
  monitor a taskbar, so where a window opens depends on both: these functions take the monitor's
  work area and scale and the window's frame, as the shell does, and say where it must open.
*/
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The tool's source, beside this file. */
export const WIN32_SOURCE = join(dirname(fileURLToPath(import.meta.url)), "native-check-win32.cs");

/** The .NET Framework 4's C# compiler (C# 5), 64-bit first; null where there is none. */
export function frameworkCompiler(env = process.env, exists = existsSync) {
  const windir = env.WINDIR ?? env.SystemRoot ?? "C:\\Windows";
  return ["Framework64", "Framework"].map((folder) => join(windir, "Microsoft.NET", folder, "v4.0.30319", "csc.exe")).find((path) => exists(path)) ?? null;
}

/** Compiles the tool into `folder`: { tool } on success, { problem } with the compiler's words otherwise. */
export function buildWin32Tool(folder) {
  const csc = frameworkCompiler();
  if (!csc) return { tool: null, problem: "no C# compiler of the .NET Framework (csc.exe) under %WINDIR%\\Microsoft.NET, to build the check's Win32 tool" };
  const tool = join(folder, "native-check-win32.exe");
  const built = spawnSync(csc, ["/nologo", "/target:exe", "/optimize+", `/out:${tool}`, WIN32_SOURCE], { encoding: "utf8", timeout: 120_000, windowsHide: true });
  if (built.status === 0 && existsSync(tool)) return { tool, problem: null };
  const said = [built.error?.message, built.stdout, built.stderr].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  const how = built.error?.code === "ETIMEDOUT" ? "it did not finish within 120 s" : `exit ${built.status}`;
  return { tool: null, problem: `csc.exe could not build the check's Win32 tool (${how}): ${said.slice(0, 600)}` };
}

/**
 * How long the tool's output may stay open once the tool has exited. Its pipes close when every
 * process holding them has: a process the tool started with handle inheritance would keep them open
 * for as long as it runs (Desktop run 48483374917: the app its `watch` launched, which the check
 * leaves running, held them, and the check waited for an end of output that never came).
 */
export const OUTPUT_ENDS_WITHIN = 2000;

/**
 * Ends process `pid` and every process it started, theirs included: on Windows with taskkill /T /F
 * (bounded: 30 s), elsewhere by its process group, which runWin32Tool's child leads there.
 */
export function endProcessTree(pid, windows = process.platform === "win32") {
  if (!pid) return;
  if (windows) {
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 30_000 });
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // The group has gone.
  }
}

/**
 * Runs the tool with `args` (in `env`, which a launch it makes inherits): the one line of JSON it
 * prints, parsed. An error it reports or an answer that is not JSON rejects, with what it said. It
 * settles whatever the tool's pipes do:
 *   - when its output ends, with its answer;
 *   - once it has exited and its output has stayed open for OUTPUT_ENDS_WITHIN ms more (a process it
 *     started holds its pipes), with the answer it wrote, which `note` is told of;
 *   - at `timeout` ms if it is still running then: it is ended with every process it started, and
 *     the call rejects, saying so.
 */
export function runWin32Tool(tool, args, { env = process.env, timeout = 30_000, note = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    const command = String(args[0]);
    if (!tool) {
      reject(new Error("the check's Win32 tool was not built"));
      return;
    }
    const windows = process.platform === "win32";
    // windowsHide for the tool's own console only: an app the tool launches gets the default show state.
    // Elsewhere (a stand-in tool in the tests) the child leads a process group, so that its tree can be ended.
    const child = spawn(tool, args.map(String), { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], detached: !windows });
    let out = "";
    let err = "";
    let exitCode = null;
    let exited = false;
    let settled = false;
    let lingering = null;
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const settle = (outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      clearTimeout(lingering);
      // This end of the pipes, whoever else still holds theirs.
      child.stdout.destroy();
      child.stderr.destroy();
      if (outcome instanceof Error) reject(outcome);
      else resolve(outcome);
    };
    const answer = () => parseToolAnswer(command, exitCode, out, err);
    /** Once the tool has exited, what it wrote is all it will write, however long its pipes stay open. */
    const heldOpen = (after) => {
      note(`the Win32 tool's ${command} exited, but a process it started still held its output ${after} later: its answer was read as the tool left it`);
      settle(answer());
    };
    const deadline = setTimeout(() => {
      if (exited) {
        heldOpen("at the call's deadline");
        return;
      }
      endProcessTree(child.pid, windows);
      const said = `${out}${err}`.replace(/\s+/g, " ").trim().slice(0, 300);
      settle(new Error(`the Win32 tool's ${command} gave no answer within ${timeout / 1000} s, and was ended with every process it started${said ? `; it had said: ${said}` : ""}`));
    }, timeout);
    child.once("error", (error) => settle(new Error(`the Win32 tool's ${command} could not run: ${error.message}`)));
    child.once("exit", (code) => {
      exited = true;
      exitCode = code;
      lingering = setTimeout(() => heldOpen(`${OUTPUT_ENDS_WITHIN / 1000} s`), OUTPUT_ENDS_WITHIN);
    });
    child.once("close", (code) => {
      exitCode = code ?? exitCode;
      settle(answer());
    });
  });
}

/** The tool's answer to `command`: its last line as JSON, or an Error saying what came instead. */
export function parseToolAnswer(command, code, out, err = "") {
  const line = String(out).trim().split(/\r?\n/).pop() ?? "";
  let value;
  try {
    value = JSON.parse(line);
  } catch {
    return new Error(`the Win32 tool's ${command} gave no answer (exit ${code}): ${`${out}${err}`.trim().slice(0, 300)}`);
  }
  if (value && typeof value === "object" && !Array.isArray(value) && typeof value.error === "string") return new Error(`the Win32 tool's ${command}: ${value.error}`);
  return value;
}

/**
 * A monitor as the tool reports it, with its scale (its DPI over 96, as Windows and tao count it):
 * the primary one of `monitors`, or the first if none says it is primary.
 */
export function primaryMonitor(monitors) {
  const monitor = monitors.find((m) => m.primary) ?? monitors[0] ?? null;
  return monitor ? { ...monitor, scale: monitor.dpi / 96 } : null;
}

/**
 * The window as the shell saves it (window_state.rs Saved): its outer position in physical pixels
 * (tao's outer_position, which is GetWindowRect's corner), its inner size in logical pixels (the
 * client area over the window's scale); and its state, its frame and its normal bounds.
 */
export function placedFromWin32(window) {
  if (!window) return null;
  const scale = window.dpi / 96;
  return {
    viewable: window.visible && !window.iconic,
    zoomed: window.zoomed,
    x: window.rect.x,
    y: window.rect.y,
    width: window.client.width / scale,
    height: window.client.height / scale,
    scale,
    title: window.title,
    // The frame, in logical pixels: the outer size less the inner size (window_state.rs frame_of).
    frame: { width: (window.rect.width - window.client.width) / scale, height: (window.rect.height - window.client.height) / scale },
    // The normal bounds (GetWindowPlacement), in workspace coordinates.
    normal: window.normal,
  };
}

/**
 * GetWindowPlacement's normal bounds, from workspace coordinates (whose corner is the primary
 * monitor's work area's) to screen coordinates, the ones GetWindowRect and the shell's position use.
 */
export function normalOnScreen(normal, primary) {
  return normal ? { x: normal.x + primary.work.x - primary.monitor.x, y: normal.y + primary.work.y - primary.monitor.y, width: normal.width, height: normal.height } : null;
}

/** A monitor's work area in its logical pixels (window_state.rs logical_work). */
const logicalWork = (monitor) => ({ width: monitor.work.width / monitor.scale, height: monitor.work.height / monitor.scale });

/** window_state.rs fit(): at least the minimum and, on the monitor, no larger than its work area less the frame. */
export function fitOn(size, monitor, frame, minimum) {
  const work = logicalWork(monitor);
  return {
    width: Math.max(Math.min(size.width, work.width - frame.width), minimum.width),
    height: Math.max(Math.min(size.height, work.height - frame.height), minimum.height),
  };
}

/**
 * window_state.rs centre(): the outer position that centres a window of inner `size` (logical) and
 * `frame` on the monitor's work area; along an axis where it does not fit, the work area's start.
 */
export function centreOn(monitor, size, frame) {
  const axis = (start, room, length) => {
    const outer = Math.round(length * monitor.scale);
    return start + (outer <= room ? Math.floor((room - outer) / 2) : 0);
  };
  return { x: axis(monitor.work.x, monitor.work.width, size.width + frame.width), y: axis(monitor.work.y, monitor.work.height, size.height + frame.height) };
}

/**
 * window_state.rs place(), with nothing saved: the default size centred where it fits the work area
 * with its frame; otherwise maximised, with normal bounds of 90% of the work area (never below the
 * minimum), centred.
 */
export function defaultPlacement(monitor, frame, sizes) {
  const work = logicalWork(monitor);
  const fits = sizes.default.width + frame.width <= work.width && sizes.default.height + frame.height <= work.height;
  if (fits) return { maximized: false, size: sizes.default, position: centreOn(monitor, sizes.default, frame) };
  const normal = fitOn({ width: work.width * 0.9 - frame.width, height: work.height * 0.9 - frame.height }, monitor, frame, sizes.minimum);
  return { maximized: true, size: normal, position: centreOn(monitor, normal, frame) };
}

/**
 * The outer rectangle, in screen coordinates and physical pixels, of a window of inner `size`
 * (logical) and `frame` at `position` on `monitor`: what its normal bounds are.
 */
export function outerRect(monitor, position, size, frame) {
  return { x: position.x, y: position.y, width: Math.round((size.width + frame.width) * monitor.scale), height: Math.round((size.height + frame.height) * monitor.scale) };
}
