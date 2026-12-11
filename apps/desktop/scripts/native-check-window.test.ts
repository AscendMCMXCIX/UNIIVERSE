import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  BACKUP_SUFFIX,
  type FirstAppearance,
  HIDDEN_LOOKS,
  NONE_SUFFIX,
  SHOWN_WITHIN,
  describeHandOff,
  judgeFirstAppearance,
  noteLook,
  notSeenYet,
  onInterrupt,
  pageStayed,
  putBack,
  setAside,
} from "./native-check-window.mjs";

/*
  The native check's rules about the window (native-check-window.mjs). Its first appearance: the
  check claims "the window starts hidden and is shown by its first page load, before the 5 s
  fallback", so a window it never saw hidden must not pass, and the fallback is judged from when
  the window was made, not from a guess at the process's start. The member's window-state.json,
  which every launch of the check shares on Windows: set aside on disk, so that a run that is killed
  leaves it for the next run to put back.
*/

/** The looks of one launch as the check makes them: the process's age at each, and what it found. */
function watched(looks: Array<[number, "hidden" | "shown" | null]>): FirstAppearance {
  const seen = notSeenYet();
  for (const [at, window] of looks) if (noteLook(seen, { at, window })) break;
  return seen;
}
/** Looks every `step` seconds from `from` to `to`, finding `window`. */
const looksFrom = (from: number, to: number, step: number, window: "hidden" | null): Array<[number, "hidden" | null]> =>
  Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => [Number((from + i * step).toFixed(3)), window]);
const WINDOWS = { watchedFor: 12 };
const LINUX = { watchedFor: 12, hiddenUnseenBecause: "on Linux the X window exists only once GTK shows it" };

describe("the window's first appearance, as the native check judges it", () => {
  it("a window that is absent and then shown is not a pass: looks that find no window say nothing about it", () => {
    // Desktop run 48675422294's numbers ("hidden at 3.27 s, shown at 3.31 s"), had the window not
    // existed before 3.3 s: a window created visible, or one that only appears as it is shown.
    const first = watched([...looksFrom(0.02, 3.27, 0.025, null), [3.31, "shown"]]);
    expect(first).toEqual({ found: 3.31, lastHidden: null, hiddenLooks: 0, shown: 3.31 });
    const onWindows = judgeFirstAppearance(first, WINDOWS);
    expect(onWindows).toEqual({ status: "fail", detail: "its window was first found already shown at 3.31 s of the process's life: it did not start hidden" });
    // Where the platform cannot see a hidden window at all, the check cannot be passed either.
    const onLinux = judgeFirstAppearance(first, LINUX);
    expect(onLinux.status).toBe("skip");
    expect(onLinux.detail).toBe("on Linux the X window exists only once GTK shows it; its window was first found already shown at 3.31 s of the process's life");
  });

  it("passes a window found hidden, kept hidden while its page loads, and shown before the fallback could", () => {
    const first = watched([...looksFrom(0.02, 0.5, 0.025, null), ...looksFrom(0.525, 3.275, 0.025, "hidden"), [3.3, "shown"]]);
    expect(first).toMatchObject({ found: 0.525, lastHidden: 3.275, hiddenLooks: 111, shown: 3.3 });
    expect(judgeFirstAppearance(first, WINDOWS)).toEqual({
      status: "pass",
      detail: "found hidden at 0.53 s, last seen hidden at 3.27 s (111 looks), shown at 3.30 s of the process's life: 2.77 s after it was found, before the fallback could show it (5 s after the window is built)",
    });
    expect(judgeFirstAppearance(first, LINUX).status).toBe("pass");
  });

  it("fails a window hidden for less than one look's interval: shown as it was made, not by its page", () => {
    expect(HIDDEN_LOOKS).toBe(2);
    const first = watched([...looksFrom(0.02, 1.17, 0.025, null), [1.2, "hidden"], [1.24, "shown"]]);
    const verdict = judgeFirstAppearance(first, WINDOWS);
    expect(verdict.status).toBe("fail");
    expect(verdict.detail).toBe("found hidden at 1.20 s, last seen hidden at 1.20 s (1 look), shown at 1.24 s of the process's life: 0.04 s after it was found; hidden for less than one look's interval, as a window shown as it is made is, not until its first page load");
  });

  it("judges the fallback from when the window was found: its timer starts once the window is built", () => {
    // A slow start (a busy machine, an unsigned build scanned as it starts): the page shows the window
    // at 4.2 s of the process's life, 3 s after it was made. The fallback could not have shown it
    // before 6.2 s. (With the threshold at 4 s of the process's age, this failed.)
    const slow = watched([...looksFrom(0.02, 1.175, 0.025, null), ...looksFrom(1.2, 4.175, 0.025, "hidden"), [4.2, "shown"]]);
    expect(judgeFirstAppearance(slow, WINDOWS)).toMatchObject({ status: "pass" });
    // A window shown 4.6 s after it was found may be the fallback's: within its half second, no one can tell.
    expect(SHOWN_WITHIN).toBe(4.5);
    const late = watched([...looksFrom(0.4, 4.975, 0.025, "hidden"), [5.0, "shown"]]);
    const verdict = judgeFirstAppearance(late, WINDOWS);
    expect(verdict.status).toBe("fail");
    expect(verdict.detail).toContain("4.60 s after it was found; not clearly before the fallback, which shows the window 5 s after it is built (due within 4.5 s of its being found)");
  });

  it("fails a window never shown, saying whether one was found and how the app ended", () => {
    expect(judgeFirstAppearance({ found: null, lastHidden: null, hiddenLooks: 0, shown: null, exitCode: 101 }, WINDOWS)).toEqual({
      status: "fail",
      detail: "not shown within 12 s; no window of the app's was found; the app exited with 101",
    });
    expect(judgeFirstAppearance({ found: 0.8, lastHidden: 11.9, hiddenLooks: 400, shown: null, exitCode: null }, LINUX)).toEqual({
      status: "fail",
      detail: "not shown within 12 s; its window was found hidden at 0.80 s",
    });
  });
});

/*
  Whether the page stayed, after the check sent it to an address the shell must refuse (or hand to
  the system browser): judged by the document the window holds, not by the page's address, which the
  app's own router moves within its document. Desktop run 48705294799: the release build's start sent
  "/" to /public while the check went through the refused addresses on Windows, and the check, which
  compared paths, counted ipc://localhost as an address the page had left for.
*/
describe("whether the page stayed, as the native check judges it", () => {
  const HOME = { origin: "https://tauri.localhost", path: "/", document: "mark-1" };

  it("the app's router moving the address within its document is not leaving: the start's / to /public", () => {
    expect(pageStayed(HOME, { origin: "https://tauri.localhost", path: "/public", document: "mark-1" })).toBe(true);
    expect(pageStayed(HOME, { ...HOME })).toBe(true);
  });

  it("a new document is leaving, at the same address too: it carries no mark, or another", () => {
    expect(pageStayed(HOME, { origin: "https://tauri.localhost", path: "/", document: null })).toBe(false);
    expect(pageStayed(HOME, { origin: "https://tauri.localhost", path: "/", document: "mark-0" })).toBe(false);
  });

  it("another origin is leaving, and so is a page that could not be read", () => {
    expect(pageStayed(HOME, { origin: "https://ipc.localhost", path: "/native-check-6", document: null })).toBe(false);
    expect(pageStayed(HOME, { origin: "null", path: "blank", document: "mark-1" })).toBe(false);
    expect(pageStayed(HOME, null)).toBe(false);
    expect(pageStayed(HOME, undefined)).toBe(false);
  });

  it("a home whose document was never marked matches no page, not even an unmarked one", () => {
    const unmarked = { ...HOME, document: null };
    expect(pageStayed(unmarked, { ...HOME, document: null })).toBe(false);
  });
});

/*
  What a refused navigation's check says of a hand-off to the system browser (R5A-4). On Windows the
  shell's opener is ShellExecuteW and the check puts no stand-in in its place, so a shell that handed
  an image address (or any refused one) to the system browser instead of refusing it would pass there
  as one that refused it: the page stays, and the browser it starts reaches neither the check's server
  nor the run's proxy. The detail must say so, so that a Windows result is not read as the refusal.
*/
describe("what a refused navigation's check says of a hand-off to the system browser", () => {
  const nativeCheck = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "native-check.mjs"), "utf8");

  it("counts the stand-in opener's calls where it is there (Linux)", () => {
    expect(describeHandOff(true, 0)).toBe("the opener was asked 0 time(s)");
    expect(describeHandOff(true, 2)).toBe("the opener was asked 2 time(s)");
  });

  it("says on Windows that a hand-off is not observed, and that the refusal is held by links.rs's tests", () => {
    const said = describeHandOff(false, 0);
    expect(said).toMatch(/not observed on Windows/);
    expect(said).toMatch(/not that the shell refused it/);
    expect(said).toMatch(/src-tauri\/src\/links\.rs's tests hold the refusal/);
    expect(said).not.toMatch(/asked \d/);
  });

  it("is in the details of both refused-navigation checks, the navigation policy's and the image scheme's", () => {
    expect(nativeCheck).toMatch(/refusedName,\n\s+left\.length === 0[^\n]*\n\s+`[^\n]*\$\{describeHandOff\(opener, added\.length\)\}/);
    expect(nativeCheck).toMatch(/CHECK\.imageNavigation,\n[^\n]*\n\s+`[^\n]*\$\{describeHandOff\(opener, openedFor\)\}`/);
  });
});

/*
  The member's window-state.json on Windows: every launch of the check shares the member's own data
  folder there, so the check sets the member's file aside as it starts and puts it back as it ends.
  Held in memory, it was lost whenever the check was killed (Ctrl+C, a closed console, a time limit):
  the check's last test state stayed in its place. On disk, beside itself, it survives that.
*/
describe("the member's window state, set aside while the check runs", () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });
  /** A data folder with the member's own window-state.json in it, or none. */
  function memberFolder(contents: string | null) {
    const folder = mkdtempSync(join(tmpdir(), "native-check-window-state-"));
    folders.push(folder);
    const file = join(folder, "window-state.json");
    if (contents !== null) writeFileSync(file, contents);
    return file;
  }
  const MEMBERS = '{"version":1,"x":1930,"y":40,"width":1200,"height":800,"scale":1.5,"maximized":true}';
  const CHECKS = '{"version":1,"x":-5000,"y":80,"width":800,"height":560,"scale":1,"maximized":false}';
  const moduleUrl = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "native-check-window.mjs")).href;
  /** A run of the check in a process of its own: sets the member's file aside, writes its own state, says "ready", and waits to be ended; with `interruptible`, Ctrl+C puts the member's file back first. */
  function run(file: string, interruptible: boolean) {
    const script = `import { writeFileSync } from "node:fs";
      import { onInterrupt, putBack, setAside } from ${JSON.stringify(moduleUrl)};
      const file = ${JSON.stringify(file)};
      setAside(file);
      ${interruptible ? `onInterrupt(["SIGINT"], () => putBack(file), { log: () => {} });` : ""}
      writeFileSync(file, ${JSON.stringify(CHECKS)});
      console.log("ready");
      setInterval(() => {}, 1000);`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "inherit"] });
    const ready = new Promise<void>((resolve, reject) => {
      child.stdout.on("data", (data) => String(data).includes("ready") && resolve());
      child.once("exit", (code) => reject(new Error(`the run exited (${code}) before it was ready`)));
    });
    const exited = new Promise<{ code: number | null; signal: string | null }>((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
    return { child, ready, exited };
  }

  it("a run that is killed leaves the member's file for the next run to put back", async () => {
    const file = memberFolder(MEMBERS);
    const killed = run(file, false);
    await killed.ready;
    expect(readFileSync(file, "utf8")).toBe(CHECKS);
    killed.child.kill("SIGKILL");
    await killed.exited;
    // The next run, as it starts, before anything else.
    expect(putBack(file)).toBe("restored");
    expect(readFileSync(file, "utf8")).toBe(MEMBERS);
    expect(existsSync(`${file}${BACKUP_SUFFIX}`)).toBe(false);
    expect(putBack(file)).toBeNull();
  }, 20_000);

  it("where the member had no file, the check's own is removed when put back, after a kill too", async () => {
    const file = memberFolder(null);
    const killed = run(file, false);
    await killed.ready;
    killed.child.kill("SIGKILL");
    await killed.exited;
    expect(existsSync(`${file}${NONE_SUFFIX}`)).toBe(true);
    expect(putBack(file)).toBe("removed");
    expect(existsSync(file)).toBe(false);
    expect(existsSync(`${file}${NONE_SUFFIX}`)).toBe(false);
  }, 20_000);

  it("does not set aside over what an interrupted run left: that is put back first", () => {
    const file = memberFolder(MEMBERS);
    expect(setAside(file)).toBe(true);
    writeFileSync(file, CHECKS);
    expect(() => setAside(file)).toThrow(/window-state\.json\.native-check-backup is still there from an earlier run: put it back first/);
    expect(readFileSync(`${file}${BACKUP_SUFFIX}`, "utf8")).toBe(MEMBERS);
    expect(putBack(file)).toBe("restored");
    expect(setAside(file)).toBe(true);
    expect(putBack(file)).toBe("restored");
    expect(readFileSync(file, "utf8")).toBe(MEMBERS);
  });

  // Windows has no POSIX signals to send: Node there ends the process at once whatever the signal.
  it.skipIf(process.platform === "win32")("Ctrl+C puts the member's file back before the check exits", async () => {
    const file = memberFolder(MEMBERS);
    const interrupted = run(file, true);
    await interrupted.ready;
    interrupted.child.kill("SIGINT");
    expect(await interrupted.exited).toEqual({ code: 130, signal: null });
    expect(readFileSync(file, "utf8")).toBe(MEMBERS);
    expect(existsSync(`${file}${BACKUP_SUFFIX}`)).toBe(false);
  }, 20_000);

  it("an interrupt runs the cleanup once, then exits with 130, even if the cleanup fails", async () => {
    const exits: number[] = [];
    const logged: string[] = [];
    let cleanups = 0;
    // SIGBREAK: Ctrl+Break on Windows; elsewhere no signal, only the event, which is all this needs.
    const off = onInterrupt(
      ["SIGBREAK"],
      async () => {
        cleanups += 1;
        throw new Error("no access");
      },
      { exit: (code) => exits.push(code), log: (text) => logged.push(text) },
    );
    try {
      process.emit("SIGBREAK", "SIGBREAK");
      process.emit("SIGBREAK", "SIGBREAK");
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(cleanups).toBe(1);
      expect(exits).toEqual([130]);
      expect(logged).toEqual(["check interrupted (SIGBREAK)", "the cleanup after SIGBREAK failed: no access"]);
    } finally {
      off();
    }
  });
});
