import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PROTECTION_ADVICE } from "../src/platform/device-advice";
import { CHECK_EVERY_MS } from "../src/platform/session-watch";
import {
  BROWSER_LOGGING,
  CALIBRATION_ARGUMENTS,
  CALIBRATION_CHECKS,
  CALIBRATION_VARIABLE,
  CHANGED_WITHIN,
  CRASH_GONE_WITHIN,
  CRASH_POLL_EVERY,
  CRASH_SEEN_WITHIN,
  CRASH_STAYS_FOR,
  CRASH_SWITCH,
  CRASH_SWITCHES,
  GUID_FORM_READS,
  LINE_WITHIN,
  LM28_CASES,
  LOCAL_CHECKS,
  OLD_FOLDER_GONE_WITHIN,
  STALE_AFTER,
  STORE_MARKERS,
  calibrationChecksOf,
  calibrationEnforcedVerdict,
  calibrationOffVerdict,
  calibrationSwitchesVerdict,
  describeProtection,
  localChecksOf,
  lm23,
  lm23Verdict,
  lm24,
  lm24Verdict,
  lm25,
  lm25Verdict,
  lm26,
  lm26Verdict,
  lm27,
  lm27Verdict,
  lm28,
  lm28Verdict,
  plainText,
  protectionOf,
  savesOrPrints,
  watchCrash,
  wideScanVerdict,
  type CalibrationOffSeen,
  type ChangedShown,
  type DiskPassAction,
  type Lm23Seen,
  type Lm24Seen,
  type Lm25Seen,
  type Lm26Seen,
  type Lm27Seen,
  type Lm28Seen,
  type MarkersWritten,
  type Observed,
  type ProtectionContext,
  type ProtectionShown,
  type ProtectionStatus,
  type ResetResult,
} from "./native-check-local.mjs";

/*
  8ab's local-mode rows (PLAN-phase8 8w's table: LM23-LM28, step B; encryption-gate.md §7.4), written
  in lane G against the disk pass (K18) and run by 8w, and the calibration of LM23 and LM24 (once,
  from a throwaway build). Each row is a function over its harness (native-check.mjs gives Windows'
  in local mode B), which builds what it saw, and a verdict over what it saw: the verdicts are tested
  here case by case, and each row's order of steps with a stand-in harness. What a row says is
  counts, booleans and the shell's own words: never a marker, a member's name or a path.
*/

const done = { ok: true, note: "done" };
const failed = { ok: false, note: "exit 1" };
const attached = { attached: true, why: null };
const status = (over: Partial<ProtectionStatus> = {}): ProtectionStatus => ({
  state: "live",
  blocked: null,
  copy: "memory",
  reason: "off",
  drive: "C",
  changed: false,
  removed: false,
  ...over,
});
const diskStatus = (over: Partial<ProtectionStatus> = {}) => status({ copy: "disk", reason: null, drive: null, ...over });
const written = (over: Partial<MarkersWritten> = {}): MarkersWritten => ({
  stores: Object.fromEntries(STORE_MARKERS.map((name) => [name, true])),
  name: true,
  opfsPage: "NotAllowedError",
  opfsOutside: "written",
  ...over,
});
const observed = (over: Partial<Observed> = {}): Observed => ({
  markers: { found: 0, of: 6, unreadable: 0, said: "none of 6 marker(s) found in 812 file(s) read" },
  pictures: { private: 0, tmp: 0 },
  snapshot: false,
  logs: { files: 0, flagged: false },
  userFiles: 0,
  dumps: 0,
  ...over,
});
const cleared: ResetResult = { ok: true, refused: null, processes: { before: 0, after: 0 }, folder: { before: false, after: false }, credentials: { before: 0, deleted: 0, after: 0 }, authFailures: { cleared: 0, left: 0 } };
/** Nothing of a member's in a verdict: no marker text (the rows' markers start with their kind), no path. */
const quiet = (detail: string) => {
  expect(detail).not.toMatch(/(local|sessionstore|indexed|cache|opfs|name|copy)[0-9a-f]{24}/);
  expect(detail).not.toMatch(/[A-Za-z]:\\/);
};

describe("the rows' place in local mode", () => {
  it("runs LM28, LM23, LM27, LM25, LM26 and LM24 in step B, after the disk pass's own check, in that order", () => {
    const names = ["lm28", "lm23", "lm27", "lm25", "lm26", "lm24"].map((id) => LOCAL_CHECKS[id]?.name);
    for (const name of names) expect(name).toBeTruthy();
    const stepB = localChecksOf("B");
    const at = names.map((name) => stepB.indexOf(name!));
    expect(at.every((index) => index > stepB.indexOf(LOCAL_CHECKS.diskOff!.name))).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    for (const id of ["lm23", "lm24", "lm25", "lm26", "lm27", "lm28"]) expect(LOCAL_CHECKS[id]!.step).toBe("B");
  });

  it("names the calibration's checks apart, by step: the build with InPrivate off, its crash switches and the wide scan in A; the enforced launch and LM23 and LM24 with everything on in B", () => {
    expect(calibrationChecksOf("A")).toEqual([CALIBRATION_CHECKS.off!.name, CALIBRATION_CHECKS.switches!.name, CALIBRATION_CHECKS.wide!.name]);
    expect(calibrationChecksOf("B")).toEqual([CALIBRATION_CHECKS.enforced!.name, LOCAL_CHECKS.lm23!.name, LOCAL_CHECKS.lm24!.name]);
    // Never a check of a normal run: a dispatch without the calibration lists none of them.
    for (const step of ["A", "B"] as const) for (const check of Object.values(CALIBRATION_CHECKS)) expect(localChecksOf(step)).not.toContain(check.name);
    expect(CALIBRATION_VARIABLE).toBe("UNIIVERSE_CALIBRATION");
    expect(CALIBRATION_ARGUMENTS).toBe("UNIIVERSE_CALIBRATION_ARGS");
    expect(CRASH_SWITCHES).toEqual(["--disable-crash-reporter", "--disable-breakpad"]);
  });

  it("keeps the plan's bounds: a dump gone within 2 minutes, changed within 10 s, the old folder within 60 s, a reading stale after 60 s", () => {
    expect(CRASH_GONE_WITHIN).toBe(120_000);
    expect(CHANGED_WITHIN).toBe(10_000);
    // The page learns `changed` at 8v's next check of the status, every 60 s while the window is visible (RV-E-B1).
    expect(LINE_WITHIN).toBeGreaterThanOrEqual(CHECK_EVERY_MS + 10_000);
    expect(LINE_WITHIN).toBeLessThanOrEqual(CHECK_EVERY_MS + 20_000);
    expect(OLD_FOLDER_GONE_WITHIN).toBe(60_000);
    // READING_FRESH_FOR (src-tauri/src/commands.rs) is 60 s: the wait outlasts it.
    expect(STALE_AFTER).toBeGreaterThan(60_000);
    expect(STALE_AFTER).toBeLessThanOrEqual(70_000);
    expect(BROWSER_LOGGING).toBe("--enable-logging --v=1");
    // No crash switch is adopted until the calibration measures one (encryption-gate.md §3.4).
    expect(CRASH_SWITCH).toBeNull();
  });
});

describe("the shell's status, as the rows read it", () => {
  it("reads copy, reason, drive, changed and removed; a blocked status's reason is its block's", () => {
    const value = { state: "live", userId: "x", server: "https://a.example", updates: false, copy: "memory", reason: "off", drive: "C", changed: false, removed: true, residual: [] };
    expect(protectionOf(value)).toEqual({ state: "live", blocked: null, copy: "memory", reason: "off", drive: "C", changed: false, removed: true });
    expect(protectionOf({ ...value, state: "none", copy: "disk", reason: null, drive: null })).toEqual({ state: "none", blocked: null, copy: "disk", reason: null, drive: null, changed: false, removed: true });
    expect(protectionOf({ state: "blocked", reason: "protection", copy: "memory", drive: null, changed: false, removed: false, residual: [] })).toEqual({
      state: "blocked",
      blocked: "protection",
      copy: "memory",
      reason: null,
      drive: null,
      changed: false,
      removed: false,
    });
  });

  it("gives null for anything that is not a status, and reads an unknown copy as not named", () => {
    for (const value of [null, undefined, "live", 3, [], { copy: "memory" }]) expect(protectionOf(value)).toBeNull();
    expect(protectionOf({ state: "live", copy: "tape", reason: null, drive: null, changed: false, removed: false })?.copy).toBeNull();
  });

  it("describes a status in its own words", () => {
    expect(describeProtection(status())).toBe('copy "memory", reason "off" (drive C), changed no, removed no');
    expect(describeProtection(diskStatus({ changed: true, reason: "suspended", drive: "Q" }))).toBe('copy "disk", reason "suspended" (drive Q), changed yes, removed no');
    expect(describeProtection(status({ reason: "off", drive: null, removed: true }))).toBe('copy "memory", reason "off" (no drive), changed no, removed yes');
    expect(describeProtection(status({ state: "blocked", blocked: "protection", reason: null, drive: null }))).toBe('blocked (protection), copy "memory"');
    expect(describeProtection(null)).toBe("no status");
  });

  it("counts the menu's items that save or print, whatever their case", () => {
    expect(savesOrPrints(["Cut", "Copy", "Paste", "Select all", "Undo"])).toBe(0);
    expect(savesOrPrints(["Save as", "Print", "Save image as", "Copy"])).toBe(3);
    expect(savesOrPrints(["SAVE LINK AS", "print…"])).toBe(2);
    expect(savesOrPrints([])).toBe(0);
  });
});

// ---- LM28 ----
describe("LM28: the gate's paths, each case at its launch", () => {
  const good = (): Lm28Seen[] =>
    LM28_CASES.map((spec) => ({ name: spec.name, set: done, launched: attached, status: status({ reason: spec.reason, drive: spec.drive, state: "none" }), undone: done }));

  it("expects memory for each: the image cache's junction and TEMP on C: (off, drive C), the second volume at TEMP (off, as fve_guid_path read the GUID form; no drive)", () => {
    expect(LM28_CASES.map((spec) => [spec.name, spec.reason, spec.drive])).toEqual([
      ["junction", "off", "C"],
      ["temp", "off", "C"],
      ["second", GUID_FORM_READS ? "off" : "unknown", null],
    ]);
    expect(GUID_FORM_READS).toBe(true);
  });

  it("passes when each case's launch reads memory with its reason and drive, and each is undone", () => {
    const verdict = lm28Verdict(good());
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(verdict.detail).toContain('the image cache a junction to a folder on drive C: copy "memory", reason "off" (drive C)');
    expect(verdict.detail).toContain('TEMP the second VHDX\'s volume, unencrypted and with no drive letter: copy "memory", reason "off" (no drive)');
    quiet(verdict.detail);
  });

  it("fails on a copy on disk, another reason or drive, a blocked start, a set-up that failed or was not undone, a launch that did not attach, and a case not run", () => {
    const one = (index: number, over: Partial<Lm28Seen>) => good().map((seen, i) => (i === index ? { ...seen, ...over } : seen));
    expect(lm28Verdict(one(0, { status: diskStatus() })).status, "disk").toBe("fail");
    expect(lm28Verdict(one(1, { status: status({ reason: "unknown" }) })).status, "reason").toBe("fail");
    expect(lm28Verdict(one(2, { status: status({ reason: "off", drive: "Q" }) })).status, "drive").toBe("fail");
    expect(lm28Verdict(one(0, { status: status({ blocked: "protection", state: "blocked", reason: null }) })).status, "blocked").toBe("fail");
    expect(lm28Verdict(one(2, { set: failed })).status, "set-up").toBe("fail");
    expect(lm28Verdict(one(1, { undone: failed })).status, "undone").toBe("fail");
    expect(lm28Verdict(one(0, { launched: { attached: false, why: "no DevTools port" } })).status, "launch").toBe("fail");
    expect(lm28Verdict(one(0, { status: null })).status, "no status").toBe("fail");
    expect(lm28Verdict(good().slice(0, 2)).status, "missing").toBe("fail");
    expect(lm28Verdict(one(1, { problem: "the reset refused: something" })).status, "reset").toBe("fail");
  });

  it("runs each case from a reset: set up, launched with the case's variables, read, closed and undone, in the cases' order", async () => {
    const calls: string[] = [];
    const context = stand({
      calls,
      gateCase: async (name, phase) => {
        calls.push(`${phase} ${name}`);
        return name === "temp" && phase === "set" ? { ...done, variables: { TEMP: "C:\\gate-t", TMP: "C:\\gate-t" } } : done;
      },
      launch: async (options) => {
        calls.push(`launch ${JSON.stringify(options?.variables ?? {})}`);
        return attached;
      },
      status: async () => {
        calls.push("status");
        const name = calls.filter((call) => call.startsWith("set ")).pop()?.slice(4);
        const spec = LM28_CASES.find((each) => each.name === name)!;
        return status({ reason: spec.reason, drive: spec.drive });
      },
    });
    const verdict = await lm28(context);
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(calls).toEqual([
      "reset",
      "set junction",
      "launch {}",
      "status",
      "close",
      "undo junction",
      "reset",
      "set temp",
      'launch {"TEMP":"C:\\\\gate-t","TMP":"C:\\\\gate-t"}',
      "status",
      "close",
      "undo temp",
      "reset",
      "set second",
      "launch {}",
      "status",
      "close",
      "undo second",
    ]);
  });

  it("undoes a case even when its launch fails, and never launches one whose set-up failed", async () => {
    const calls: string[] = [];
    const verdict = await lm28(
      stand({
        calls,
        gateCase: async (name, phase) => {
          calls.push(`${phase} ${name}`);
          return name === "junction" && phase === "set" ? failed : done;
        },
        launch: async () => {
          calls.push("launch");
          return { attached: false, why: "the app did not start" };
        },
      }),
    );
    expect(verdict.status).toBe("fail");
    expect(calls.slice(0, 3)).toEqual(["reset", "set junction", "undo junction"]);
    expect(calls).toContain("undo temp");
    expect(calls).toContain("undo second");
  });
});

// ---- LM23 ----
describe("LM23: a Memory session leaves no member data on disk", () => {
  const good = (): Lm23Seen => ({
    removed: done,
    launched: attached,
    status: status({ state: "none" }),
    signedIn: { status: 200, kind: null },
    opened: { path: "/settings", screen: null, opened: true },
    written: written(),
    picture: { loaded: true, ms: 40 },
    keys: { foreground: true, sent: 3, dialogs: 0 },
    menu: { foreground: true, opened: true, items: ["Copy", "Select all"] },
    during: observed(),
    closed: { exited: true },
    after: observed({ logs: { files: 0, flagged: null } }),
  });

  it("passes on a Memory start (off, drive C), every marker written, the page's OPFS refused, the picture shown, no dialog, no Save As or Print item, and nothing on disk during the session and after exit", () => {
    const verdict = lm23Verdict(good());
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(verdict.detail).toContain("InPrivate held: the start was not blocked");
    expect(verdict.detail).toContain("an OPFS write from a document of the origin that runs none of the app's script was taken (written)");
    quiet(verdict.detail);
  });

  it("fails without the Memory start it needs: the access path kept, a launch that did not attach, a copy on disk, another reason or drive, a blocked start", () => {
    expect(lm23Verdict({ ...good(), removed: failed }).status).toBe("fail");
    expect(lm23Verdict({ ...good(), launched: { attached: false, why: "x" } }).status).toBe("fail");
    expect(lm23Verdict({ ...good(), status: diskStatus() }).status).toBe("fail");
    expect(lm23Verdict({ ...good(), status: status({ reason: "unknown" }) }).status).toBe("fail");
    expect(lm23Verdict({ ...good(), status: status({ drive: "D" }) }).status).toBe("fail");
    expect(lm23Verdict({ ...good(), status: status({ state: "blocked", blocked: "protection", reason: null, drive: null }) }).status).toBe("fail");
    expect(lm23Verdict({ ...good(), status: null }).status).toBe("fail");
  });

  it("fails when the session's data could not be made: no sign-in, the page not opened, a store's marker not written, the name not shown, the picture not drawn", () => {
    expect(lm23Verdict({ ...good(), signedIn: { status: null, kind: "protection" } }).status).toBe("fail");
    expect(lm23Verdict({ ...good(), opened: { path: "/login", screen: null, opened: false } }).status).toBe("fail");
    for (const store of STORE_MARKERS) {
      const verdict = lm23Verdict({ ...good(), written: written({ stores: { ...written().stores, [store]: false } }) });
      expect(verdict.status, store).toBe("fail");
      expect(verdict.detail).toContain(`the ${store} marker could not be written`);
    }
    expect(lm23Verdict({ ...good(), written: written({ name: false }) }).status).toBe("fail");
    expect(lm23Verdict({ ...good(), picture: { loaded: false, ms: null } }).status).toBe("fail");
    expect(lm23Verdict({ ...good(), written: null }).status).toBe("fail");
  });

  it("fails when the page's own OPFS write is not refused; the other document's write is recorded either way", () => {
    expect(lm23Verdict({ ...good(), written: written({ opfsPage: "written" }) }).status).toBe("fail");
    expect(lm23Verdict({ ...good(), written: written({ opfsPage: null }) }).status).toBe("fail");
    const refused = lm23Verdict({ ...good(), written: written({ opfsOutside: "NotAllowedError" }) });
    expect(refused.status, refused.detail).toBe("pass");
    expect(refused.detail).toContain("was refused (NotAllowedError)");
  });

  it("fails on a key not sent to the window, a dialog, the window not foreground, or a Save As or Print item; a menu that did not open is said, not failed", () => {
    expect(lm23Verdict({ ...good(), keys: { foreground: false, sent: 0, dialogs: 0 } }).status).toBe("fail");
    expect(lm23Verdict({ ...good(), keys: { foreground: true, sent: 2, dialogs: 0 } }).status).toBe("fail");
    expect(lm23Verdict({ ...good(), keys: { foreground: true, sent: 3, dialogs: 1 } }).status).toBe("fail");
    expect(lm23Verdict({ ...good(), keys: null }).status).toBe("fail");
    // A tool that reports no dialog count (an older build of it) fails closed.
    const uncounted = lm23Verdict({ ...good(), keys: { foreground: true, sent: 3 } as unknown as Lm23Seen["keys"] });
    expect(uncounted.status, uncounted.detail).toBe("fail");
    expect(uncounted.detail).toContain("the dialogs could not be counted");
    expect(lm23Verdict({ ...good(), menu: { foreground: true, opened: true, items: ["Copy", "Print"] } }).status).toBe("fail");
    expect(lm23Verdict({ ...good(), menu: { foreground: false, opened: false, items: [] } }).status).toBe("fail");
    expect(lm23Verdict({ ...good(), menu: null }).status).toBe("fail");
    const shut = lm23Verdict({ ...good(), menu: { foreground: true, opened: false, items: [] } });
    expect(shut.status, shut.detail).toBe("pass");
    expect(shut.detail).toContain("no menu item could be read");
  });

  it("fails on any menu item the shell does not keep, the spelling group's included (RV-G2-B1: its suggestions and Add to dictionary), over the misspelled word in the check's own field; the kept items pass under their labels, an accelerator's ampersand or a shortcut beside them", () => {
    for (const items of [["Copy", "Add to dictionary"], ["Undo", "Paste", "Replacement"], ["Copy", "Spelling and grammar"]]) {
      const verdict = lm23Verdict({ ...good(), menu: { foreground: true, opened: true, items } });
      expect(verdict.status, verdict.detail).toBe("fail");
      expect(verdict.detail).toMatch(/the context menu: \d item\(s\), 1 the shell does not keep/);
      quiet(verdict.detail);
    }
    const kept = lm23Verdict({ ...good(), menu: { foreground: true, opened: true, items: ["Undo", "Redo", "Cu&t", "Copy\tCtrl+C", "Paste", "Paste as plain text", "Select all"] } });
    expect(kept.status, kept.detail).toBe("pass");
    expect(kept.detail).toContain("the context menu: 7 item(s), each one the shell keeps");
    const read = lm23Verdict({ ...good(), menu: { foreground: true, opened: true, items: ["Copy", "Add to dictionary"], by: "automation" } });
    expect(read.status, read.detail).toBe("fail");
    expect(read.detail).toContain("the context menu: 2 item(s) (read through UI Automation), 1 the shell does not keep, 0 saving or printing");
  });

  it("says what the page received: how many of the three keys (the shell takes only the browser's action away from them), and, when no menu item could be read, whether the menu's request reached it (run 50538638294: none read with a field focused)", () => {
    const heard = lm23Verdict({ ...good(), keys: { foreground: true, sent: 3, dialogs: 0, page: 3 } });
    expect(heard.status, heard.detail).toBe("pass");
    expect(heard.detail).toContain("Ctrl+S, Ctrl+P and Ctrl+Shift+S sent: no dialog; the page received 3 of them (the shell takes only the browser's action away)");
    const deaf = lm23Verdict({ ...good(), keys: { foreground: true, sent: 3, dialogs: 0, page: 0 } });
    expect(deaf.status, deaf.detail).toBe("pass");
    expect(deaf.detail).toContain("the page received none of them, so whether they reached the web view is not shown");
    expect(lm23Verdict({ ...good(), keys: { foreground: true, sent: 3, dialogs: 0, page: null } }).detail).toContain("what the page received not read");
    expect(lm23Verdict(good()).detail).toContain("what the page received not read");
    const asked = lm23Verdict({ ...good(), menu: { foreground: true, opened: false, items: [], requested: true } });
    expect(asked.status, asked.detail).toBe("pass");
    expect(asked.detail).toContain("no menu item could be read (the menu did not open, or its items have no names); the page received the menu's request (contextmenu)");
    expect(lm23Verdict({ ...good(), menu: { foreground: true, opened: false, items: [], requested: false } }).detail).toContain("the page received no request for a menu");
    expect(lm23Verdict({ ...good(), menu: { foreground: true, opened: false, items: [] } }).detail).toContain("whether the page received the menu's request not read");
  });

  it("fails on member data on disk during the session or after exit: a marker, a picture's file, a snapshot, a log, a new file, a dump", () => {
    for (const when of ["during", "after"] as const) {
      const at = (over: Partial<Observed>) => lm23Verdict({ ...good(), [when]: observed(over) });
      expect(at({ markers: { found: 1, of: 6, unreadable: 0, said: "1 of 6 marker(s) found" } }).status, `${when} marker`).toBe("fail");
      expect(at({ pictures: { private: 1, tmp: 0 } }).status, `${when} private`).toBe("fail");
      expect(at({ pictures: { private: 0, tmp: 2 } }).status, `${when} tmp`).toBe("fail");
      expect(at({ snapshot: true }).status, `${when} snapshot`).toBe("fail");
      expect(at({ snapshot: null }).status, `${when} snapshot unread`).toBe("fail");
      expect(at({ logs: { files: 1, flagged: false } }).status, `${when} debug.log`).toBe("fail");
      expect(at({ userFiles: 1 }).status, `${when} new file`).toBe("fail");
      expect(at({ dumps: 1 }).status, `${when} dump`).toBe("fail");
      expect(lm23Verdict({ ...good(), [when]: null }).status, `${when} not read`).toBe("fail");
    }
    // The variable reached WebView2: a web view process ran with its logging switch.
    expect(lm23Verdict({ ...good(), during: observed({ logs: { files: 0, flagged: true } }) }).status).toBe("fail");
    expect(lm23Verdict({ ...good(), closed: { exited: false } }).status).toBe("fail");
  });

  it("fails on a file the scan after exit could not read, which may hold a marker; while the app runs, its own open files are said", () => {
    const running = lm23Verdict({ ...good(), during: observed({ markers: { found: 0, of: 6, unreadable: 3, said: "none of 6 marker(s) found in 800 file(s) read; 3 could not be read (EBUSY 3)" } }) });
    expect(running.status, running.detail).toBe("pass");
    expect(running.detail).toContain("3 could not be read");
    expect(lm23Verdict({ ...good(), after: observed({ markers: { found: 0, of: 6, unreadable: 2, said: "x" } }) }).status).toBe("fail");
  });

  it("removes the access path, launches with the logging variable, signs in, writes, sends the keys, opens the menu, reads, closes and reads again", async () => {
    const calls: string[] = [];
    const verdict = await lm23(stand({ calls }));
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(calls).toEqual([
      "reset",
      "diskPass RemovePath",
      `launch {"WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS":"${BROWSER_LOGGING}"}`,
      "status",
      "signIn",
      "openApp",
      "writeMarkers",
      "picture",
      "keys",
      "menu",
      "observe",
      "close",
      "observe",
    ]);
  });

  it("stops before the launch when the access path stays, and reads nothing it could not have made", async () => {
    const calls: string[] = [];
    const verdict = await lm23(stand({ calls, diskPass: async (action) => (calls.push(`diskPass ${action}`), failed) }));
    expect(verdict.status).toBe("fail");
    expect(calls).toEqual(["reset", "diskPass RemovePath"]);
  });
});

// ---- LM27 ----
describe("LM27: Memory to Disk", () => {
  const good = (): Lm27Seen => ({
    added: done,
    launched: attached,
    status: diskStatus({ state: "none" }),
    signedIn: { status: 200, kind: null },
    first: { path: "/settings", screen: "encryptionNotice", opened: false },
    before: { fileSystem: true, copy: false, onVolume: true },
    after: { path: "/settings", screen: null, opened: true },
    made: { fileSystem: true, copy: true, onVolume: true },
  });

  it("passes when the access path is back, the start reads disk, the notice shows with no copy, and Continue makes the copy in the web folder on the volume", () => {
    const verdict = lm27Verdict(good());
    expect(verdict.status, verdict.detail).toBe("pass");
    quiet(verdict.detail);
  });

  it("fails on a memory start, no notice, a copy before Continue, no copy after, or a copy elsewhere than the volume", () => {
    expect(lm27Verdict({ ...good(), added: failed }).status).toBe("fail");
    expect(lm27Verdict({ ...good(), status: status() }).status).toBe("fail");
    expect(lm27Verdict({ ...good(), first: { path: "/settings", screen: null, opened: true } }).status).toBe("fail");
    expect(lm27Verdict({ ...good(), before: { fileSystem: true, copy: null, onVolume: true } }).status).toBe("fail");
    expect(lm27Verdict({ ...good(), after: { path: "/settings", screen: "storage", opened: false } }).status).toBe("fail");
    expect(lm27Verdict({ ...good(), made: { fileSystem: false, copy: false, onVolume: false } }).status).toBe("fail");
    expect(lm27Verdict({ ...good(), made: { fileSystem: true, copy: true, onVolume: false } }).status).toBe("fail");
    expect(lm27Verdict({ ...good(), signedIn: { status: 401, kind: null } }).status).toBe("fail");
  });

  it("judges the copy itself before Continue, read through the page: the start reads the copy's seal (copy-window.ts, readCopyFinding, 8s), which makes the origin's file system, so its File System folder may be there already (run 50538638294)", () => {
    const sealRead = lm27Verdict(good());
    expect(sealRead.status, sealRead.detail).toBe("pass");
    expect(sealRead.detail).toContain("before Continue: no copy in the origin's private file system (its File System folder there, as the start's reading of the copy's seal makes it)");
    const untouched = lm27Verdict({ ...good(), before: { fileSystem: false, copy: false, onVolume: false } });
    expect(untouched.status, untouched.detail).toBe("pass");
    expect(untouched.detail).toContain("before Continue: no copy in the origin's private file system (no File System folder yet)");
    const early = lm27Verdict({ ...good(), before: { fileSystem: true, copy: true, onVolume: true } });
    expect(early.status).toBe("fail");
    expect(early.detail).toContain("before Continue: the copy already in the origin's private file system");
    expect(lm27Verdict({ ...good(), before: { fileSystem: false, copy: null, onVolume: false } }).status).toBe("fail");
    expect(lm27Verdict({ ...good(), before: null }).status).toBe("fail");
  });

  it("empties the plain folder, adds the access path back, then launches, signs in, reads the copy before and after Continue, through the page both times", async () => {
    const calls: string[] = [];
    const verdict = await lm27(stand({ calls }));
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(calls).toEqual(["reset", "diskPass AddPath", "launch {}", "status", "signIn", "openApp", "copyOnDisk true", "continueNotice", "copyOnDisk true", "close"]);
  });
});

// ---- What the page shows (8u), as LM25 and LM26 read it (RV-E-B1) ----
/** LM25's reading of the account menu and its panel after a Memory start for suspended, its status's drive Q. */
const panelShown = (over: Partial<ProtectionShown> = {}): ProtectionShown => ({
  opened: { path: "/settings", screen: null, opened: true },
  before: false,
  menu: true,
  line: { reason: "suspended", text: PROTECTION_ADVICE.line },
  panel: { reason: "suspended", removed: "true", removedText: plainText(PROTECTION_ADVICE.removed("suspended", "Q")) },
  ...over,
});
/** LM26's reading of the lines after a change mid-session for suspended. */
const changedShown = (over: Partial<ChangedShown> = {}): ChangedShown => ({
  visible: true,
  header: { change: "suspended", text: PROTECTION_ADVICE.changed("suspended"), ms: 41_000 },
  menu: true,
  inMenu: { change: "suspended", text: PROTECTION_ADVICE.changed("suspended") },
  ...over,
});

describe("device-advice.ts's texts as the page shows them (plainText)", () => {
  it("drops the marks Marked draws, and keeps the rest as it is", () => {
    expect(plainText("Choose **Resume protection** in **Manage BitLocker**, or try `manage-bde -w D:`.")).toBe("Choose Resume protection in Manage BitLocker, or try manage-bde -w D:.");
    expect(plainText(PROTECTION_ADVICE.line)).toBe(PROTECTION_ADVICE.line);
    expect(plainText("a ** b ` c")).toBe("a ** b ` c");
  });
});

// ---- LM25 ----
const diskSession = () => ({
  launched: attached,
  status: diskStatus({ state: "none" }),
  signedIn: { status: 200, kind: null },
  notice: { path: "/settings", screen: "encryptionNotice", opened: false },
  opened: { path: "/settings", screen: null, opened: true },
});

describe("LM25: Disk to Memory at a start", () => {
  const good = (): Lm25Seen => ({
    session: diskSession(),
    marked: { written: true, found: true },
    kept: { loaded: true, ms: 50 },
    keptFiles: { private: 1, tmp: 0 },
    folder: "0123456789abcdef0123456789abcdef",
    claim: { planted: true, owned: false },
    suspended: done,
    relaunched: attached,
    status: status({ reason: "suspended", drive: "Q", removed: true }),
    gone: { gone: true, ms: 800 },
    pictures: { private: 0, tmp: 0 },
    snapshot: false,
    volume: { found: 0, files: 40, unreadable: 0, said: "none of 1 marker(s) found in 40 file(s) read" },
    resumed: done,
    shown: panelShown(),
    expected: { line: PROTECTION_ADVICE.line, removed: PROTECTION_ADVICE.removed("suspended", "Q") },
  });

  it("passes when a suspended volume makes the next start Memory, removed, the old folder gone, no snapshot, no kept picture, and the copy's marker on none of the volume's files", () => {
    const verdict = lm25Verdict(good());
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(verdict.detail).toContain('the account menu\'s line for "suspended"');
    expect(verdict.detail).toContain("the panel, opened by the line");
    expect(verdict.detail).not.toContain("not read here");
    quiet(verdict.detail);
  });

  it("reads the account menu's Memory line and the panel it opens (RV-E-B1): fails when either is missing, unread or for another reason, when the panel opened by itself, or when its removed text is not suspended's", () => {
    const panel = panelShown().panel!;
    const cases: Array<[string, ProtectionShown | null]> = [
      ["not read", null],
      ["the app's page not opened", panelShown({ opened: { path: "/settings", screen: "loading", opened: false } })],
      ["the panel open before the click", panelShown({ before: true })],
      ["the panel before the click unread", panelShown({ before: null })],
      ["no account menu", panelShown({ menu: false, line: null, panel: null })],
      ["no Memory line in the menu", panelShown({ line: null, panel: null })],
      ["the line for another reason", panelShown({ line: { reason: "off", text: PROTECTION_ADVICE.line } })],
      ["the line confirmed", panelShown({ line: { reason: "confirmed", text: PROTECTION_ADVICE.line } })],
      ["the line's text not §5.2's", panelShown({ line: { reason: "suspended", text: "Kept in memory." } })],
      ["no panel from the line", panelShown({ panel: null })],
      ["the panel for another reason", panelShown({ panel: { ...panel, reason: "off" } })],
      ["the panel not removed", panelShown({ panel: { ...panel, removed: "false" } })],
      ["no removed text", panelShown({ panel: { ...panel, removedText: null } })],
      ["off's removed text", panelShown({ panel: { ...panel, removedText: plainText(PROTECTION_ADVICE.removed("off", "Q")) } })],
      ["the removed text fallen back to unknown's", panelShown({ panel: { ...panel, removedText: plainText(PROTECTION_ADVICE.removed("unknown", null)) } })],
    ];
    for (const [what, shown] of cases) {
      const verdict = lm25Verdict({ ...good(), shown });
      expect(verdict.status, `${what}: ${verdict.detail}`).toBe("fail");
      expect(verdict.detail, what).toContain("the account menu");
      quiet(verdict.detail);
    }
    expect(lm25Verdict({ ...good(), expected: null }).status).toBe("fail");
  });

  it("fails without its controls: the copy's marker not on disk in the Disk session, or its picture not kept there", () => {
    expect(lm25Verdict({ ...good(), marked: { written: true, found: false } }).status).toBe("fail");
    expect(lm25Verdict({ ...good(), marked: { written: false, found: false } }).status).toBe("fail");
    expect(lm25Verdict({ ...good(), keptFiles: { private: 0, tmp: 0 } }).status).toBe("fail");
    expect(lm25Verdict({ ...good(), session: { ...diskSession(), status: status() } }).status).toBe("fail");
    expect(lm25Verdict({ ...good(), session: { ...diskSession(), notice: { path: "/settings", screen: null, opened: true } } }).status).toBe("fail");
    expect(lm25Verdict({ ...good(), folder: null }).status).toBe("fail");
  });

  it("fails when the start after the suspension is not Memory for suspended, or not removed, or keeps the folder, a snapshot, a picture or the marker; or the volume is not resumed", () => {
    expect(lm25Verdict({ ...good(), suspended: failed }).status).toBe("fail");
    expect(lm25Verdict({ ...good(), status: diskStatus() }).status).toBe("fail");
    expect(lm25Verdict({ ...good(), status: status({ reason: "off", removed: true }) }).status).toBe("fail");
    expect(lm25Verdict({ ...good(), status: status({ reason: "suspended", removed: false }) }).status).toBe("fail");
    expect(lm25Verdict({ ...good(), gone: { gone: false, ms: 60_000 } }).status).toBe("fail");
    expect(lm25Verdict({ ...good(), pictures: { private: 1, tmp: 0 } }).status).toBe("fail");
    expect(lm25Verdict({ ...good(), snapshot: true }).status).toBe("fail");
    expect(lm25Verdict({ ...good(), volume: { found: 1, files: 40, unreadable: 0, said: "1 of 1 marker(s) found" } }).status).toBe("fail");
    expect(lm25Verdict({ ...good(), volume: null }).status).toBe("fail");
    expect(lm25Verdict({ ...good(), resumed: failed }).status).toBe("fail");
  });

  it("fails when the VHDX's scan, once the app has closed, could not read a file: it may hold the copy's marker (RV-X-A7)", () => {
    const unread = lm25Verdict({ ...good(), volume: { found: 0, files: 40, unreadable: 1, said: "none of 1 marker(s) found in 40 file(s) read; 1 could not be read (EPERM 1)" } });
    expect(unread.status).toBe("fail");
    expect(unread.detail).toContain("the VHDX's files: none of 1 marker(s) found in 40 file(s) read; 1 could not be read (EPERM 1)");
  });

  it("claims the folder for the member once the Disk session has ended, as 8p's sign-in will (until 8p a sign-in claims nothing, so the next start ends the record and condemns no owned folder, start row 7: removed no, run 50538638294); a folder the sign-in claimed is said so", () => {
    const planted = lm25Verdict(good());
    expect(planted.status, planted.detail).toBe("pass");
    expect(planted.detail).toContain("the folder claimed for the member once the session ended, as 8p's sign-in will");
    const bySignIn = lm25Verdict({ ...good(), claim: { planted: false, owned: true } });
    expect(bySignIn.status, bySignIn.detail).toBe("pass");
    expect(bySignIn.detail).toContain("the folder claimed by the sign-in (8p)");
    const unclaimed = lm25Verdict({ ...good(), claim: { planted: false, owned: false } });
    expect(unclaimed.status).toBe("fail");
    expect(unclaimed.detail).toContain("the folder could not be claimed for the member");
    expect(lm25Verdict({ ...good(), claim: { planted: false, owned: null } }).status).toBe("fail");
    expect(lm25Verdict({ ...good(), claim: null }).status).toBe("fail");
  });

  it("closes the Disk session, suspends, relaunches on the same profile, reads, closes, scans the volume, and resumes even after a failure", async () => {
    const calls: string[] = [];
    const verdict = await lm25(stand({ calls }));
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(calls).toEqual([
      "reset",
      "launch {}",
      "status",
      "signIn",
      "openApp",
      "continueNotice",
      "markCopy",
      "picture",
      "pictureFiles",
      "webFolder",
      "close",
      "claimFolder",
      "diskPass Suspend",
      "launch keep {}",
      "status",
      "folderGone",
      "pictureFiles",
      "hasSnapshot",
      "protectionPanel",
      "close",
      "scanVolume",
      "diskPass Resume",
    ]);
    const after: string[] = [];
    const broken = await lm25(stand({ calls: after, launch: async (options) => (after.push(`launch${options?.keep ? " keep" : ""}`), options?.keep ? { attached: false, why: "no port" } : attached) }));
    expect(broken.status).toBe("fail");
    expect(after.at(-1)).toBe("diskPass Resume");
  });
});

// ---- LM26 ----
describe("LM26: a change mid-session", () => {
  const good = (): Lm26Seen => ({
    session: diskSession(),
    first: { loaded: true, ms: 40 },
    before: { private: 1, tmp: 0 },
    folder: "0123456789abcdef0123456789abcdef",
    quiet: { quiet: true, ms: STALE_AFTER },
    suspended: done,
    second: { loaded: true, ms: 900 },
    changed: { status: diskStatus({ changed: true, reason: "suspended", drive: "Q" }), ms: 1200 },
    third: { loaded: true, ms: 30 },
    after: { private: 1, tmp: 0 },
    snapshot: false,
    crash: { crashed: true, appeared: 1000, gone: 5200, inside: 1, outside: 0 },
    resumed: done,
    relaunched: attached,
    back: diskStatus(),
    kept: true,
    line: changedShown(),
    expected: { changed: PROTECTION_ADVICE.changed("suspended") },
  });

  it("passes when, once the reading is stale, the suspension makes the next picture's write read again: changed within 10 s for suspended, no new file, then disk again with the folder kept", () => {
    const verdict = lm26Verdict(good());
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(verdict.detail).toContain("the line under the page header for \"suspended\", 41.0 s after changed");
    expect(verdict.detail).toContain('the account menu\'s line for "suspended"');
    expect(verdict.detail).not.toContain("not read here");
    quiet(verdict.detail);
  });

  it("reads the mid-session line under the page header and in the account menu (RV-E-B1): fails when either is missing, unread, for another change or late", () => {
    const cases: Array<[string, ChangedShown | null]> = [
      ["not read", null],
      ["no line under the header within its wait", changedShown({ header: null })],
      ["the header's line for another change", changedShown({ header: { change: "notConfirmed", text: PROTECTION_ADVICE.changed("off"), ms: 41_000 } })],
      ["the header's line with another text", changedShown({ header: { change: "suspended", text: PROTECTION_ADVICE.changed("off"), ms: 41_000 } })],
      ["the header's line late", changedShown({ header: { change: "suspended", text: PROTECTION_ADVICE.changed("suspended"), ms: LINE_WITHIN + 1 } })],
      ["no account menu", changedShown({ menu: false, inMenu: null })],
      ["no line in the menu", changedShown({ inMenu: null })],
      ["the menu's line for another change", changedShown({ inMenu: { change: "notConfirmed", text: PROTECTION_ADVICE.changed("off") } })],
      ["the menu's line with another text", changedShown({ inMenu: { change: "suspended", text: "Changed." } })],
    ];
    for (const [what, line] of cases) {
      const verdict = lm26Verdict({ ...good(), line });
      expect(verdict.status, `${what}: ${verdict.detail}`).toBe("fail");
      expect(verdict.detail, what).toContain("the line under the page header");
      quiet(verdict.detail);
    }
    expect(lm26Verdict({ ...good(), expected: null }).status).toBe("fail");
    // A window the page reads as hidden is said: the watch checks every 60 s only while it is visible.
    const hidden = lm26Verdict({ ...good(), line: changedShown({ visible: false, header: null, inMenu: null }) });
    expect(hidden.status).toBe("fail");
    expect(hidden.detail).toContain("the page's document hidden");
  });

  it("fails when changed comes late, for another reason, or not at all; or a picture leaves a file; or a snapshot is kept", () => {
    expect(lm26Verdict({ ...good(), changed: { status: diskStatus({ changed: true, reason: "suspended" }), ms: CHANGED_WITHIN + 1 } }).status).toBe("fail");
    expect(lm26Verdict({ ...good(), changed: { status: diskStatus({ changed: true, reason: "off" }), ms: 500 } }).status).toBe("fail");
    expect(lm26Verdict({ ...good(), changed: { status: diskStatus(), ms: null } }).status).toBe("fail");
    expect(lm26Verdict({ ...good(), after: { private: 2, tmp: 0 } }).status).toBe("fail");
    expect(lm26Verdict({ ...good(), after: { private: 1, tmp: 1 } }).status).toBe("fail");
    expect(lm26Verdict({ ...good(), snapshot: true }).status).toBe("fail");
    expect(lm26Verdict({ ...good(), second: { loaded: false, ms: null } }).status).toBe("fail");
  });

  it("fails when, after changed, a renderer crash's dump stays in the web folder past 2 minutes, never appears, or lands outside it (RV-G2-C1)", () => {
    for (const crash of [
      { crashed: true, appeared: 1000, gone: null, inside: 1, outside: 0 },
      { crashed: true, appeared: 1000, gone: CRASH_GONE_WITHIN + 1, inside: 1, outside: 0 },
      { crashed: true, appeared: null, gone: null, inside: 0, outside: 0 },
      { crashed: true, appeared: 1000, gone: 5200, inside: 1, outside: 1 },
      { crashed: false, appeared: null, gone: null, inside: 0, outside: 0 },
      null,
    ]) {
      const verdict = lm26Verdict({ ...good(), crash });
      expect(verdict.status, verdict.detail).toBe("fail");
      expect(verdict.detail).toContain("a renderer crash after changed:");
      quiet(verdict.detail);
    }
    expect(lm26Verdict(good()).detail).toContain("a renderer crash after changed: a dump appeared after 1.0 s, gone after 5.2 s; 1 inside the web folder at most, 0 outside it");
  });

  it("fails without its controls: a first picture not kept, a reading not stale before the suspension, a Disk session that did not open", () => {
    expect(lm26Verdict({ ...good(), before: { private: 0, tmp: 0 } }).status).toBe("fail");
    expect(lm26Verdict({ ...good(), quiet: { quiet: false, ms: 2 * STALE_AFTER } }).status).toBe("fail");
    expect(lm26Verdict({ ...good(), session: { ...diskSession(), opened: null } }).status).toBe("fail");
  });

  it("fails when the volume is not resumed, or the relaunch is not disk, or the folder is not kept", () => {
    expect(lm26Verdict({ ...good(), resumed: failed }).status).toBe("fail");
    expect(lm26Verdict({ ...good(), back: status({ reason: "suspended" }) }).status).toBe("fail");
    expect(lm26Verdict({ ...good(), kept: false }).status).toBe("fail");
    expect(lm26Verdict({ ...good(), relaunched: { attached: false, why: "x" } }).status).toBe("fail");
  });

  it("waits for a stale reading before the suspension, asks a new picture after it, and resumes before the relaunch", async () => {
    const calls: string[] = [];
    const verdict = await lm26(stand({ calls }));
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(calls).toEqual([
      "reset",
      "launch {}",
      "status",
      "signIn",
      "openApp",
      "continueNotice",
      "picture",
      "pictureFiles",
      "webFolder",
      `quiet ${STALE_AFTER}`,
      "diskPass Suspend",
      "picture",
      `waitStatus ${CHANGED_WITHIN}`,
      `changedLine ${LINE_WITHIN}`,
      "picture",
      "pictureFiles",
      "hasSnapshot",
      "crashPage gone",
      "close",
      "diskPass Resume",
      "launch keep {}",
      "status",
      "webFolder",
      "folderThere",
      "close",
    ]);
  });
});

// ---- LM24 ----
describe("LM24: crash reports", () => {
  const good = (): Lm24Seen => ({
    disk: { launched: attached, status: diskStatus({ state: "none" }), crash: { crashed: true, appeared: 1500, gone: null, inside: 1, outside: 0 } },
    removed: done,
    memory: {
      launched: attached,
      status: status({ state: "none" }),
      signedIn: { status: 200, kind: null },
      written: written(),
      crash: { crashed: true, appeared: 1200, gone: 5400, inside: 0, outside: 0 },
      closed: { exited: true },
      after: observed(),
    },
    shell: { launched: attached, signedIn: { status: 200, kind: null }, crash: { started: true, exited: true, files: 2, marker: false } },
    added: done,
  });

  it("passes when the Disk crash's report stays inside the web folder, and the Memory crash's dump appears and is gone within 2 minutes, none after exit and no marker; the shell's crash is recorded", () => {
    const verdict = lm24Verdict(good());
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(verdict.detail).toContain("the shell's crash (recorded, never failing the row): a thread at address 0 started: yes; the shell exited: yes; a new file in CrashDumps or the WER queues: yes; a marker in them: no");
    quiet(verdict.detail);
  });

  it("fails when the Disk crash's report is not inside the web folder, does not stay, or another lies outside", () => {
    const disk = (crash: Partial<NonNullable<NonNullable<Lm24Seen["disk"]>["crash"]>>) => ({ ...good(), disk: { ...good().disk!, crash: { ...good().disk!.crash!, ...crash } } });
    expect(lm24Verdict(disk({ appeared: null, inside: 0 })).status).toBe("fail");
    expect(lm24Verdict(disk({ inside: 0 })).status).toBe("fail");
    expect(lm24Verdict(disk({ outside: 1 })).status).toBe("fail");
    expect(lm24Verdict(disk({ crashed: false })).status).toBe("fail");
    expect(lm24Verdict({ ...good(), disk: { ...good().disk!, status: status() } }).status).toBe("fail");
  });

  it("fails when the Memory crash leaves no dump to see deleted, keeps it past 2 minutes, leaves one outside, or one remains after exit, or a marker is found", () => {
    const memory = (over: Partial<NonNullable<Lm24Seen["memory"]>>) => ({ ...good(), memory: { ...good().memory!, ...over } });
    const crash = good().memory!.crash!;
    expect(lm24Verdict(memory({ crash: { ...crash, appeared: null, gone: null } })).status).toBe("fail");
    expect(lm24Verdict(memory({ crash: { ...crash, gone: null } })).status).toBe("fail");
    expect(lm24Verdict(memory({ crash: { ...crash, gone: CRASH_GONE_WITHIN + 1 } })).status).toBe("fail");
    expect(lm24Verdict(memory({ crash: { ...crash, outside: 1 } })).status).toBe("fail");
    expect(lm24Verdict(memory({ after: observed({ dumps: 1 }) })).status).toBe("fail");
    expect(lm24Verdict(memory({ after: observed({ markers: { found: 1, of: 6, unreadable: 0, said: "1 found" } }) })).status).toBe("fail");
    expect(lm24Verdict(memory({ written: written({ stores: { local: false, sessionstore: false, indexed: false, cache: false } }) })).status).toBe("fail");
    expect(lm24Verdict(memory({ status: diskStatus() })).status).toBe("fail");
    expect(lm24Verdict({ ...good(), removed: failed, memory: null }).status).toBe("fail");
  });

  it("never fails on the shell's crash, whatever it left or could not do", () => {
    for (const crash of [
      { started: false, exited: false, files: 0, marker: false },
      { started: true, exited: true, files: 3, marker: true },
      { started: true, exited: false, files: 0, marker: false },
    ]) {
      const verdict = lm24Verdict({ ...good(), shell: { launched: attached, signedIn: { status: 200, kind: null }, crash } });
      expect(verdict.status, verdict.detail).toBe("pass");
    }
    expect(lm24Verdict({ ...good(), shell: null }).status).toBe("pass");
  });

  it("crashes the Disk page first, then removes the access path for the Memory crash and the shell's, and adds it back at the end, even after a failure", async () => {
    const calls: string[] = [];
    const verdict = await lm24(stand({ calls }));
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(calls).toEqual([
      "reset",
      "launch {}",
      "status",
      "crashPage stays",
      "close",
      "reset",
      "diskPass RemovePath",
      "launch {}",
      "status",
      "signIn",
      "openApp",
      "writeMarkers",
      "crashPage gone",
      "close",
      "observe",
      "reset",
      "launch {}",
      "signIn",
      "openApp",
      "picture",
      "crashShell",
      "close",
      "reset",
      "diskPass AddPath",
    ]);
    const after: string[] = [];
    await lm24(stand({ calls: after, crashPage: async () => (after.push("crashPage"), { crashed: false, appeared: null, gone: null, inside: 0, outside: 0 }) }));
    expect(after.at(-1)).toBe("diskPass AddPath");
  });
});

// ---- The calibration ----
describe("the calibration of LM23 and LM24 (a throwaway build: InPrivate off, the enforcement off, the deletion off)", () => {
  const good = (): CalibrationOffSeen => ({
    removed: done,
    launched: attached,
    status: status({ state: "none" }),
    signedIn: { status: 200, kind: null },
    written: written({ opfsOutside: "written" }),
    crash: { crashed: true, appeared: 1500, gone: null, inside: 1, outside: 0 },
    closed: { exited: true },
    holders: {
      local: [{ place: "the app's folder", path: "webview\\0123\\EBWebView\\Default\\Local Storage\\leveldb\\000003.log" }],
      sessionstore: [],
      indexed: [{ place: "the app's folder", path: "webview\\0123\\EBWebView\\Default\\IndexedDB\\https_tauri.localhost_0.indexeddb.leveldb\\000003.log" }],
      cache: [{ place: "the app's folder", path: "webview\\0123\\EBWebView\\Default\\Service Worker\\CacheStorage\\x\\y\\0123_0" }],
      opfs: [],
      name: [],
    },
    dumps: 1,
  });

  it("passes when LM23 fails as it should: each store's marker on disk, its file recorded, a store never on disk recorded; and the dump appears and stays", () => {
    const verdict = calibrationOffVerdict(good());
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(verdict.detail).toContain("local: 1 file(s): the app's folder\\webview\\0123\\EBWebView\\Default\\Local Storage\\leveldb\\000003.log");
    expect(verdict.detail).toContain("sessionstore: never on disk (the record drops its claim for it)");
    expect(verdict.detail).toContain("the dump appeared after 1.5 s and stayed");
  });

  it("fails when no store's marker reaches the disk (the scan is not shown to find one), or the dump does not appear or does not stay, or the launch did not run as the calibration's", () => {
    const none = { local: [], sessionstore: [], indexed: [], cache: [], opfs: [], name: [] };
    expect(calibrationOffVerdict({ ...good(), holders: none }).status).toBe("fail");
    expect(calibrationOffVerdict({ ...good(), holders: null }).status).toBe("fail");
    expect(calibrationOffVerdict({ ...good(), crash: { crashed: true, appeared: null, gone: null, inside: 0, outside: 0 } }).status).toBe("fail");
    expect(calibrationOffVerdict({ ...good(), crash: { crashed: true, appeared: 1000, gone: 5000, inside: 0, outside: 0 } }).status).toBe("fail");
    expect(calibrationOffVerdict({ ...good(), dumps: 0 }).status).toBe("fail");
    expect(calibrationOffVerdict({ ...good(), status: diskStatus() }).status).toBe("fail");
    expect(calibrationOffVerdict({ ...good(), signedIn: { status: null, kind: "protection" } }).status).toBe("fail");
  });

  it("records each crash switch's renderer crash: a dump anywhere, and the app alive; a switch is a candidate only with no dump and the app alive", () => {
    const verdict = calibrationSwitchesVerdict([
      { name: "--disable-crash-reporter", launched: attached, crash: { crashed: true, appeared: null, gone: null, inside: 0, outside: 0 }, dumps: 0, alive: true },
      { name: "--disable-breakpad", launched: attached, crash: { crashed: true, appeared: 900, gone: null, inside: 1, outside: 0 }, dumps: 1, alive: true },
    ]);
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(verdict.detail).toContain("--disable-crash-reporter: no dump anywhere, the app still running: a candidate");
    expect(verdict.detail).toContain("--disable-breakpad: a dump (1), the app still running: not a candidate");
    expect(calibrationSwitchesVerdict([{ name: "--disable-breakpad", launched: { attached: false, why: "x" }, crash: null, dumps: null, alive: null }]).status).toBe("fail");
  });

  it("with InPrivate off and the enforcement on: blocked for protection, the sign-in refused as protection, nothing sent", () => {
    const blocked = { removed: done, launched: attached, status: status({ state: "blocked", blocked: "protection", reason: null, drive: null }), signedIn: { status: null, kind: "protection" }, sent: 0 };
    expect(calibrationEnforcedVerdict(blocked).status).toBe("pass");
    expect(calibrationEnforcedVerdict({ ...blocked, status: status() }).status).toBe("fail");
    expect(calibrationEnforcedVerdict({ ...blocked, signedIn: { status: 200, kind: null } }).status).toBe("fail");
    expect(calibrationEnforcedVerdict({ ...blocked, sent: 1 }).status).toBe("fail");
    expect(calibrationEnforcedVerdict({ ...blocked, removed: failed }).status).toBe("fail");
  });

  it("with no record (C2's fresh start, run 50530357965), the status stays none, as the shell gives it without waiting for the checks, and the block shows at the sign-in: refused as protection, nothing sent", () => {
    const fresh = { removed: done, launched: attached, status: status({ state: "none" }), signedIn: { status: null, kind: "protection" }, sent: 0 };
    const verdict = calibrationEnforcedVerdict(fresh);
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(verdict.detail).toContain("no record, so no blocked state: the block shows at the sign-in");
    // A record must read blocked; a fresh start still fails when its copy is on disk, the sign-in goes through or is refused otherwise, or anything is sent.
    expect(calibrationEnforcedVerdict({ ...fresh, status: status({ state: "ended" }) }).status).toBe("fail");
    expect(calibrationEnforcedVerdict({ ...fresh, status: diskStatus({ state: "none" }) }).status).toBe("fail");
    expect(calibrationEnforcedVerdict({ ...fresh, signedIn: { status: 200, kind: null } }).status).toBe("fail");
    expect(calibrationEnforcedVerdict({ ...fresh, signedIn: { status: null, kind: "dataFolder" } }).status).toBe("fail");
    expect(calibrationEnforcedVerdict({ ...fresh, sent: 1 }).status).toBe("fail");
    expect(calibrationEnforcedVerdict({ ...fresh, status: null }).status).toBe("fail");
  });

  it("records the wide scan's holders by marker and place, and fails only when it read nothing", () => {
    const verdict = wideScanVerdict({ files: 5000, older: 900000, unreadable: 12, unfinished: false, holders: { local: [{ place: "C:", path: "Users\\%USERNAME%\\x.log" }], name: [] } });
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(verdict.detail).toContain("local: 1 file(s): C:\\Users\\%USERNAME%\\x.log");
    expect(verdict.detail).toContain("name: none");
    expect(wideScanVerdict({ files: 0, older: 0, unreadable: 0, unfinished: false, holders: {} }).status).toBe("fail");
    // A scan stopped at its deadline did not read every file: not the record the plan asks for.
    const cut = wideScanVerdict({ files: 5000, older: 10, unreadable: 0, unfinished: true, holders: { local: [] } });
    expect(cut.status).toBe("fail");
    expect(cut.detail).toContain("stopped at its deadline");
  });
});

/**
 * A stand-in harness where everything goes as the design says: a Memory start reads "off" on C:
 * until the access path is back, a Disk start shows the notice before the copy, a suspended volume
 * makes the next start Memory for "suspended" and the next write "changed". Each call is logged in
 * `calls` by its name (and what tells its case apart); `over` replaces any of them.
 */
function stand({ calls, ...over }: Partial<ProtectionContext> & { calls: string[] }): ProtectionContext {
  let mounted = true;
  let suspended = false;
  let changed = false;
  let noticed = false;
  let crashes = 0;
  const now = (): ProtectionStatus =>
    !mounted ? status({ state: "none" }) : suspended ? (changed ? diskStatus({ changed: true, reason: "suspended", drive: "Q" }) : status({ reason: "suspended", drive: "Q", removed: true })) : diskStatus({ state: "none" });
  const context: ProtectionContext = {
    reset: async () => (calls.push("reset"), cleared),
    diskPass: async (action: DiskPassAction) => {
      calls.push(`diskPass ${action}`);
      if (action === "RemovePath") mounted = false;
      if (action === "AddPath") mounted = true;
      if (action === "Suspend") suspended = true;
      if (action === "Resume") {
        suspended = false;
        changed = false;
      }
      return done;
    },
    launch: async (options) => (calls.push(`launch${options?.keep ? " keep" : ""} ${JSON.stringify(options?.variables ?? {})}`), attached),
    status: async () => (calls.push("status"), now()),
    waitStatus: async (test, within) => {
      calls.push(`waitStatus ${within}`);
      const seen = now();
      return { status: seen, ms: test(seen) ? 800 : null };
    },
    signIn: async () => (calls.push("signIn"), { status: 200, kind: null }),
    openApp: async () => {
      calls.push("openApp");
      return mounted && !suspended && !noticed ? { path: "/settings", screen: "encryptionNotice", opened: false } : { path: "/settings", screen: null, opened: true };
    },
    continueNotice: async () => {
      calls.push("continueNotice");
      noticed = true;
      return { path: "/settings", screen: null, opened: true };
    },
    writeMarkers: async () => (calls.push("writeMarkers"), written()),
    markCopy: async () => (calls.push("markCopy"), { written: true, found: true }),
    copyOnDisk: async ({ page }) => (calls.push(`copyOnDisk ${page}`), noticed ? { fileSystem: true, copy: true, onVolume: true } : { fileSystem: page, copy: page ? false : null, onVolume: page }),
    picture: async () => {
      calls.push("picture");
      if (suspended && mounted) changed = true;
      return { loaded: true, ms: 30 };
    },
    pictureFiles: async () => (calls.push("pictureFiles"), suspended && !changed ? { private: 0, tmp: 0 } : { private: 1, tmp: 0 }),
    hasSnapshot: async () => (calls.push("hasSnapshot"), false),
    keys: async () => (calls.push("keys"), { foreground: true, sent: 3, dialogs: 0 }),
    menu: async () => (calls.push("menu"), { foreground: true, opened: true, items: ["Copy"] }),
    observe: async () => (calls.push("observe"), observed()),
    webFolder: () => (calls.push("webFolder"), "0123456789abcdef0123456789abcdef"),
    claimFolder: async () => (calls.push("claimFolder"), { planted: true, owned: false }),
    folderThere: () => (calls.push("folderThere"), true),
    folderGone: async () => (calls.push("folderGone"), { gone: true, ms: 500 }),
    quiet: async (ms) => (calls.push(`quiet ${ms}`), { quiet: true, ms }),
    crashPage: async ({ until }) => {
      calls.push(`crashPage ${until}`);
      crashes += 1;
      return until === "stays" ? { crashed: true, appeared: 1000, gone: null, inside: 1, outside: 0 } : { crashed: true, appeared: 1000, gone: 5200, inside: 0, outside: 0 };
    },
    crashShell: async () => (calls.push("crashShell"), { started: true, exited: true, files: 1, marker: false }),
    scanVolume: async () => (calls.push("scanVolume"), { found: 0, files: 30, unreadable: 0, said: "none of 1 marker(s) found in 30 file(s) read" }),
    gateCase: async (name, phase) => (calls.push(`${phase} ${name}`), done),
    protectionPanel: async () => (calls.push("protectionPanel"), suspended && !changed ? panelShown() : panelShown({ line: null, panel: null })),
    changedLine: async (within) => (calls.push(`changedLine ${within}`), changed ? changedShown() : changedShown({ header: null, inMenu: null })),
    close: async () => (calls.push("close"), { exited: true }),
    ...over,
  };
  void crashes;
  return context;
}

describe("watching a renderer crash's dumps inside the web folder (LM24's harness)", () => {
  /** The dumps the web folder holds at each poll (the last repeated), on a clock that each sleep moves on. */
  const polled = (counts: number[]) => {
    let at = 0;
    let polls = 0;
    return {
      io: {
        count: () => counts[Math.min(polls++, counts.length - 1)] ?? 0,
        now: () => at,
        sleep: async (ms: number) => {
          at += ms;
        },
      },
      polls: () => polls,
    };
  };

  it("'gone': when the dump appeared and when it went, counted from the crash, polled every CRASH_POLL_EVERY", async () => {
    const { io } = polled([0, 0, 1, 2, 1, 0, 3]);
    expect(await watchCrash(io, { until: "gone", within: CRASH_GONE_WITHIN })).toEqual({ appeared: 2 * CRASH_POLL_EVERY, gone: 5 * CRASH_POLL_EVERY, most: 2 });
  });

  it("'gone': stops at its limit with the dump still there", async () => {
    const { io, polls } = polled([1]);
    expect(await watchCrash(io, { until: "gone", within: CRASH_GONE_WITHIN })).toEqual({ appeared: 0, gone: null, most: 1 });
    expect(polls()).toBe(CRASH_GONE_WITHIN / CRASH_POLL_EVERY + 1);
  });

  it("stops once no dump has appeared within CRASH_SEEN_WITHIN, whatever it waits for", async () => {
    for (const until of ["gone", "stays"] as const) {
      const { io, polls } = polled([0]);
      expect(await watchCrash(io, { until, within: CRASH_STAYS_FOR }), until).toEqual({ appeared: null, gone: null, most: 0 });
      expect(polls(), until).toBe(CRASH_SEEN_WITHIN / CRASH_POLL_EVERY + 1);
    }
  });

  it("'stays': watches `within` after the dump appeared, and says when it went if it did", async () => {
    const stayed = polled([0, 1]);
    expect(await watchCrash(stayed.io, { until: "stays", within: CRASH_STAYS_FOR })).toEqual({ appeared: CRASH_POLL_EVERY, gone: null, most: 1 });
    expect(stayed.polls()).toBe(CRASH_STAYS_FOR / CRASH_POLL_EVERY + 2);
    const went = polled([0, 1, 1, 0]);
    expect(await watchCrash(went.io, { until: "stays", within: CRASH_STAYS_FOR })).toEqual({ appeared: CRASH_POLL_EVERY, gone: 3 * CRASH_POLL_EVERY, most: 1 });
  });
});

describe("LM23's context menu in native-check.mjs (8ab's harness)", () => {
  const nativeCheck = readFileSync(new URL("./native-check.mjs", import.meta.url), "utf8");
  /** The menu step's source: from its name to the step after it. */
  const menuStep = () => {
    const from = "    menu: async () =>";
    const start = nativeCheck.indexOf(from);
    expect(start, from).toBeGreaterThan(-1);
    expect(nativeCheck.indexOf(from, start + 1), `${from} once`).toBe(-1);
    return nativeCheck.slice(start, nativeCheck.indexOf("\n    observe: async", start));
  };

  it("opens over a misspelled word in a field of the check's own, focused first: the shell keeps only editing items (MENU_ITEMS_KEPT), so over the page with nothing editable focused the menu is empty and nothing can be read (run 50530357965); the field is removed after", () => {
    const menu = menuStep();
    const focused = menu.indexOf("field.focus();");
    const opened = menu.indexOf('win(["menu", identity(attachedLaunch.root), IDENTIFIER, 3000]');
    expect(focused, "the field focused").toBeGreaterThan(-1);
    expect(opened, "the menu opened after it").toBeGreaterThan(focused);
    expect(menu.indexOf("finally", opened), "the field removed whatever the menu did").toBeGreaterThan(opened);
    expect(menu.indexOf("field.remove();", opened), "the field removed").toBeGreaterThan(opened);
  });

  // RV-G2-B1's proof on Windows rests on these lines: only a marked word asks the menu for its
  // spelling group, so a field that is empty, unmarked or not yet checked shows no spelling item
  // whether the shell keeps it or not (RV-G2-BR2).
  it("the field holds the row's marker in letters only, spellchecked and selected, and the menu opens once the spellchecker has had time to mark it (RV-G2-B1)", () => {
    const menu = menuStep();
    const word = menu.indexOf('const word = marker("menu", true);');
    const call = menu.indexOf("await inPage(");
    expect(word, "the word: a marker of the row's, in letters").toBeGreaterThan(-1);
    expect(call, "the field made in the page after it").toBeGreaterThan(word);
    const script = menu.slice(call, menu.indexOf("[word],", call));
    expect(menu.indexOf("[word],", call), "the word passed to the page's script").toBeGreaterThan(call);
    expect(script, "spellchecked").toContain("field.spellcheck = true;");
    expect(script, "holding the word").toContain("field.value = arguments[0];");
    const focused = script.indexOf("field.focus();");
    expect(focused, "focused").toBeGreaterThan(-1);
    expect(script.indexOf("field.setSelectionRange(0, field.value.length);", focused), "the word selected after the focus").toBeGreaterThan(focused);
    const waited = menu.indexOf("await sleep(MENU_WORD_MARKED_WITHIN);");
    expect(waited, "time for the spellchecker").toBeGreaterThan(call);
    expect(menu.indexOf('win(["menu"', waited), "the menu opened after the wait").toBeGreaterThan(waited);
    // Blink marks a field's text once it has been idle for a second (its cold mode).
    const within = /^const MENU_WORD_MARKED_WITHIN = (\d+);$/m.exec(nativeCheck);
    expect(within, "MENU_WORD_MARKED_WITHIN").not.toBeNull();
    expect(Number(within![1])).toBeGreaterThanOrEqual(2000);
    // A marker in letters is newLetterMarker's (native-check-scan.test.ts holds it to no digit).
    expect(nativeCheck).toContain("const text = letters ? markerScan.newLetterMarker(name) : markerScan.newMarker(name);");
  });

  it("the after-exit scan reads Windows' spelling dictionaries, where Add to dictionary writes a word, for files written since the row began (RV-G2-B1)", () => {
    const from = "  const places = () => {";
    const start = nativeCheck.indexOf(from);
    expect(start, from).toBeGreaterThan(-1);
    expect(nativeCheck.indexOf(from, start + 1), `${from} once`).toBe(-1);
    const places = nativeCheck.slice(start, nativeCheck.indexOf("\n  };\n", start));
    expect(places).toContain("const since = row.started;");
    expect(places).toContain('{ path: join(process.env.APPDATA, "Microsoft", "Spelling"), place: "%APPDATA%\\\\Microsoft\\\\Spelling", newerThan: since }');
  });
});

describe("what the records say the native check reads of the protection line (RV-E-BR1)", () => {
  const here = new URL("./", import.meta.url);
  const read = (path: string) => readFileSync(new URL(path, here), "utf8");
  const oneLine = (text: string) => text.replace(/\s+/g, " ");
  /** The protection line's test ids that the native check's scripts read, in WebView2. */
  const readByScripts = [
    ...new Set(
      readdirSync(here)
        .filter((name) => name.endsWith(".mjs"))
        .flatMap((name) => [...read(name).matchAll(/data-testid="(protection-[a-z-]+)"/g)].map((found) => found[1])),
    ),
  ].sort();
  /** The rows a text names, a range such as LM23-LM26 counted as every row in it. */
  const rowsIn = (text: string) => [
    ...new Set(
      [...text.matchAll(/LM(\d+)(?:\s*[-\u2013]\s*LM(\d+))?/g)].flatMap((found) => {
        const from = Number(found[1]);
        const to = found[2] === undefined ? from : Number(found[2]);
        return Array.from({ length: to - from + 1 }, (_, step) => `LM${from + step}`);
      }),
    ),
  ];

  it("finds five: the account menu's line, its panel and the panel's removed text, and both mid-session lines", () => {
    expect(readByScripts).toEqual(["protection-changed", "protection-line", "protection-menu-changed", "protection-panel", "protection-removed"]);
  });

  it("protection-line.tsx names exactly those as what LM25 and LM26 read, and leaves the rest to the release specs", () => {
    const comment = oneLine(read("../src/platform/protection-line.tsx"));
    const said = /In WebView2, the native check's LM25 and LM26 \(8w\) read ([^.]+)\./.exec(comment);
    expect(said, "the sentence that names what LM25 and LM26 read").not.toBeNull();
    expect((said?.[1] ?? "").split(/, | and /).map((id) => id.trim()).sort()).toEqual(readByScripts);
    expect(comment).toContain("release.spec.ts reads every one of them");
  });

  it("FEATURE_PARITY.md's 8u bullet and release.spec.ts give the line's WebView2 result to LM25 and LM26 alone", () => {
    const bullet = read("../../../docs/2.0/FEATURE_PARITY.md")
      .split("\n")
      .find((line) => line.startsWith("- Built in phase 8 (8u):"));
    expect(bullet, "FEATURE_PARITY.md's 8u bullet").toBeDefined();
    expect(rowsIn(bullet!)).toEqual(["LM25", "LM26"]);
    const sentence = /the protection line's texts get a WebView2 result only (?:with|from) ([^.;]+)/.exec(oneLine(read("../e2e/release.spec.ts")));
    expect(sentence, "release.spec.ts's sentence on the line's WebView2 result").not.toBeNull();
    expect(rowsIn(sentence?.[1] ?? "")).toEqual(["LM25", "LM26"]);
  });
});
