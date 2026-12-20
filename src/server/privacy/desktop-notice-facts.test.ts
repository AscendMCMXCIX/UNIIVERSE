import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Db } from "@/server/db/types";
import { CERTIFICATION_NOTES } from "@/lib/certification-notes";
import { ENDED_NOTE_KEEP_MS, ENDED_SESSION_KEEP_MS } from "@/server/auth/sessions";
import { sessionFromUser } from "@/server/auth/session-record";
import { syncScope } from "@/server/sync/scope";

/*
  The facts the owner words the privacy notice's desktop paragraph from (docs/2.0/DECISION_REGISTER.md,
  Q1a, "Phase 8's facts to word"), and the records that say the same: D4's "What is stored, and where"
  and its crash reports, P8-R and the summary rows of P8-C and P8-M, ADR 0030's limits and LM12's row
  (docs/2.0/TESTING.md). A notice worded from a fact that leaves out what the code keeps, what it
  leaves on the PC or what it reaches, or that calls built what a later phase builds, promises what the
  app does not do. So each check reads what the code does (the shell's sources, the server's own
  functions and constants) and holds the records to it (RV-X-A3, B2, B5, B6 and B7, and the rechecks'
  AR1, AR4 and BR2, RV-G2's BR1 and CR1, and RV-E's B3 and B4), as certification-notes.test.ts holds CERTIFICATION.md to the panel's text. When
  the code changes, the check's first expectation fails: change the records with it, and this test.
*/

const ROOT = path.resolve(__dirname, "../../..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
const REGISTER = read("docs/2.0/DECISION_REGISTER.md");

/** The text from `start` to the first `end` after it; each must be there, `start` once. */
function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  expect(from, start).toBeGreaterThanOrEqual(0);
  expect(text.indexOf(start, from + 1), `a second ${start}`).toBe(-1);
  const to = text.indexOf(end, from + start.length);
  expect(to, `${end}, after ${start}`).toBeGreaterThan(from);
  return text.slice(from, to);
}

/** The one line of `text` that starts with `start`. */
function lineStarting(text: string, start: string): string {
  const lines = text.split("\n").filter((line) => line.startsWith(start));
  expect(lines, start).toHaveLength(1);
  return lines[0]!;
}

const Q1A = between(REGISTER, "### Q1a · Privacy notice: a paragraph for the desktop", "### Q1b");
const MUST_STATE = between(Q1A, "**What it must state:**", "**Phase 8's facts to word**");

/** Q1a's fact `n`: its numbered line and what follows it, up to the next fact. */
function fact(n: number): string {
  const list = Q1A.slice(Q1A.indexOf("**Phase 8's facts to word**"));
  const start = list.search(new RegExp(`^${n}\\. `, "m"));
  expect(start, `fact ${n}`).toBeGreaterThanOrEqual(0);
  const next = list.slice(start + 1).search(/^\d+\. /m);
  return next < 0 ? list.slice(start) : list.slice(start, start + 1 + next);
}

/** The body of the Rust function `name` in `source`: from its first brace to the one that closes it. */
function rustFn(source: string, name: string): string {
  const at = source.search(new RegExp(`\\bfn ${name}\\b`));
  expect(at, `fn ${name}`).toBeGreaterThanOrEqual(0);
  const open = source.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    if (source[i] === "}" && (depth -= 1) === 0) return source.slice(open, i + 1);
  }
  throw new Error(`fn ${name} does not close`);
}

describe("the records of the desktop's data, against the code (Q1a's facts)", () => {
  it("name the session's details beside the token, which the live credential record keeps on a confirmed PC (RV-X-A3)", () => {
    // The live record's keys, as the shell writes it (session.rs, live_value): the server's snapshot among them.
    const live = rustFn(read("apps/desktop/src-tauri/src/session.rs"), "live_value");
    const keys = [...live.matchAll(/"(\w+)":/g)].map((match) => match[1]);
    expect(keys, "the live record keeps the snapshot: if it no longer does, change fact 2 and D4's storage paragraph").toContain("snapshot");
    // The snapshot is the session as the server builds it: the member's username and display name (label) among it.
    const snapshot = sessionFromUser({ id: "u", role: "player", displayName: "d", playerId: null, username: "n", hasPassword: true, mustChangePassword: false, setupCompletedAt: null });
    expect(Object.keys(snapshot)).toEqual(expect.arrayContaining(["username", "label", "role", "capabilities"]));
    const storage = between(REGISTER, "**What is stored, and where.**", "**Why:**");
    for (const [where, text] of [
      ["Q1a's fact 2", fact(2)],
      ["D4's What is stored, and where", storage],
    ] as const) {
      expect(text, where).toContain("username");
      expect(text, where).toContain("display name");
    }
  });

  it("say that a Disk start keeps WebView2's crash reports where it finds them outside the web folder, which sign-out does not remove (RV-X-B2), until a session finds the protection lost (RV-G2-C1)", () => {
    const webviewEnv = read("apps/desktop/src-tauri/src/webview_env.rs");
    // In Disk, a crash-report folder outside the web folder, on a confirmed volume, lets the start go on.
    const judge = rustFn(webviewEnv, "judge_crash_folder");
    expect(judge, "a Disk start accepts an outside folder on a confirmed volume: if it no longer does, change fact 7 and the items below").toMatch(/Mode::Disk => [\s\S]*Ok\(CrashReports::OnConfirmedVolume\)/);
    // A Memory start deletes crash reports from its window on. A Disk start keeps them, and deletes
    // them only from the moment its copy may not stay (RV-G2-C1): the reading that sets `changed`,
    // or a failed web view process the write gate does not answer Disk for.
    expect(rustFn(webviewEnv, "attach_guards"), "the window's one deletion rule").toMatch(/follow_reports\(guards, mode, reports, &app\.state::<Shell>\(\)\.protection\);/);
    const follow = rustFn(webviewEnv, "follow_reports");
    expect(follow, "Memory deletes from the window on").toMatch(/Mode::Memory => \{\s*guards\.delete_reports_in\(folder\);\s*\}/);
    expect(follow, "Disk keeps them until changed").toMatch(/Mode::Disk => \{\s*if guards\.keep_reports_in\(folder\) \{[\s\S]*protection\.when_changed\([\s\S]*\.delete_reports_now\(\);/);
    expect(rustFn(webviewEnv, "web_view_failed"), "a failed process deletes in Disk unless the write gate answers Disk").toMatch(/if guards\.keeps_reports\(\) && shell\.write_gate\(held\)\.await != WriteGate::Disk \{\s*guards\.delete_reports_now\(\);\s*\}/);
    // And nothing else deletes them: outside the shell's tests, those are the deletion's calls.
    const shell = "apps/desktop/src-tauri/src";
    const calls = readdirSync(path.join(ROOT, shell), { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".rs"))
      .flatMap((file) => [...read(path.join(shell, file)).split("\n#[cfg(test)]\nmod tests")[0]!.matchAll(/\.delete_reports_(?:in|now)\(/g)].map(() => file));
    expect(calls, "the crash reports' deletions outside the tests").toEqual(["webview_env.rs", "webview_env.rs", "webview_env.rs"]);
    for (const [where, text] of [
      ["Q1a's fact 7", fact(7)],
      ["Q1a's sign-out item", lineStarting(MUST_STATE, "- sign-out deletes")],
      ["D4's crash reports", lineStarting(REGISTER, "- **Crash reports.**")],
    ] as const) {
      expect(text, where).toMatch(/outside the member's web folder/);
    }
    for (const [where, text] of [
      ["Q1a's fact 7", fact(7)],
      ["D4's crash reports", lineStarting(REGISTER, "- **Crash reports.**")],
    ] as const) {
      expect(text, `${where}: the reports outside are deleted once a session finds the protection lost (RV-G2-C1)`).toMatch(/finds the protection lost/);
      expect(text, where).not.toMatch(/nothing the app does removes them/);
    }
  });

  it("say that a Memory start's web view leaves its crash report on the disk until the app deletes it, wherever they say WebView2 keeps nothing there (RV-X-AR1)", () => {
    // A Memory start deletes the crash reports under the web folder: so they are written there first.
    // The window's guards follow the mode's rule (follow_reports, RV-G2-C1).
    const webviewEnv = read("apps/desktop/src-tauri/src/webview_env.rs");
    expect(rustFn(webviewEnv, "attach_guards"), "the window's one deletion rule").toMatch(/follow_reports\(guards, mode, reports, &app\.state::<Shell>\(\)\.protection\);/);
    expect(rustFn(webviewEnv, "follow_reports"), "a Memory start deletes the crash reports: if it no longer does, change fact 9 and the Memory item").toMatch(/Mode::Memory => \{\s*guards\.delete_reports_in\(folder\);/);
    const memoryItem = lineStarting(MUST_STATE, "- on a PC where the app cannot confirm that protection");
    const memoryBullet = lineStarting(fact(9), "   - WebView2 keeps");
    for (const [where, text] of [
      ["Q1a's Memory item", memoryItem],
      ["Q1a's fact 9", memoryBullet],
    ] as const) {
      // Each clause that says WebView2 keeps nothing on the disk names the crash report beside it.
      const clauses = text.split(/;\s*/).filter((clause) => /keeps nothing of the session on the disk/.test(clause));
      expect(clauses.length, where).toBeGreaterThan(0);
      for (const clause of clauses) expect(clause, where).toMatch(/crash report/);
      expect(text, where).toMatch(/free space until overwritten/);
    }
  });

  it("say that the app deletes a crash report within 2 minutes of the crash only while it runs (RV-X-AR4)", () => {
    // The schedule: every 60 s, and at +5, +30 and +120 s after a failed web view process, in the
    // app's own process (Guards::deletions), so an app that stops first leaves the report for a later start.
    const webviewEnv = read("apps/desktop/src-tauri/src/webview_env.rs");
    expect(webviewEnv).toMatch(/pub const CLEANUP_AFTER_FAILURE: \[Duration; 3\] = \[\s*Duration::from_secs\(5\),\s*Duration::from_secs\(30\),\s*Duration::from_secs\(120\),\s*\];/);
    expect(webviewEnv).toContain("pub const CLEANUP_EVERY: Duration = Duration::from_secs(60);");
    for (const [where, text] of [
      ["Q1a's fact 7", fact(7)],
      ["D4's crash reports", lineStarting(REGISTER, "- **Crash reports.**")],
    ] as const) {
      expect(text, where).toContain("every 60 s and within 2 minutes of a crash while the app runs");
      expect(text, where).toMatch(/a later start removes/);
    }
  });

  it("mark as later phases' what the certification testers see and the Memory start's download, which phase 8 does not build (RV-X-B5)", async () => {
    // Phase 8 gives the certification account no scope at all: syncScope answers before any query.
    const unused = new Proxy({}, { get: () => { throw new Error("syncScope queried the database"); } }) as unknown as Db;
    const certification = sessionFromUser({ id: "c", role: "player", displayName: "Certification", playerId: null, username: "certification", hasPassword: false, mustChangePassword: false, setupCompletedAt: new Date(), certification: true });
    expect(await syncScope(unused, certification), "the certification account syncs nothing: if it now does, change fact 8").toBeNull();
    // And nothing serves a copy yet: outside the tests, the server's scope and pull are called nowhere.
    const sources = ["src", "apps/desktop/src"].flatMap((dir) =>
      readdirSync(path.join(ROOT, dir), { recursive: true, encoding: "utf8" })
        .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
        .map((file) => path.join(dir, file)),
    );
    expect(sources.length).toBeGreaterThan(100);
    const pull = /\b(syncScope|startSync|snapshotPage|pullChanges)\(/;
    const served = sources.flatMap((file) =>
      read(file)
        .split("\n")
        .filter((line) => pull.test(line) && !/\bfunction \w+\(/.test(line))
        .map(() => file),
    );
    expect(served, "a call that serves the copy: change facts 8 and 9").toEqual([]);

    const testers = fact(8);
    expect(testers, "Q1a's fact 8").toMatch(/phases? 9\b/);
    // What the copy keeps of the other players in members' games (ADR 0030; CERTIFICATION.md).
    expect(testers, "Q1a's fact 8").toContain("lane opponent's champion");
    // So do the notes Microsoft's testers read (certification-notes.test.ts holds CERTIFICATION.md's copy equal to them).
    expect(CERTIFICATION_NOTES, "the notes for certification").toContain("lane opponent's champion");
    const download = fact(9)
      .split("\n")
      .filter((line) => line.includes("downloads"));
    expect(download).toHaveLength(1);
    expect(download[0], "Q1a's fact 9").toMatch(/phase 9\b/);
    // The register's summary rows, which the owner answers from, say the same of P8-C's projection and
    // P8-M's download (RV-X-BR2): the sections already do ("What phases 8 to 10 build", "What phases 8 and 9 build").
    for (const row of ["| P8-C |", "| P8-M |"]) expect(lineStarting(REGISTER, row), row).toMatch(/phases? 9\b/);
  });

  it("say that a change made in SQL is reached once the housekeeping notes the PC's ended session (RV-X-B6)", () => {
    // The housekeeping notes every desktop row it deletes, with its account's id (sessions.ts; tests/db's
    // ended-desktop-sessions: "reaches a change made in SQL"), and a note outlives the week the row waits.
    expect(topLevelFunction(read("src/server/auth/sessions.ts"), "deleteEndedSessions"), "the housekeeping notes the rows it deletes").toContain("deleteNoting(");
    expect(ENDED_NOTE_KEEP_MS, "a note lasts longer than an ended session's row").toBeGreaterThan(ENDED_SESSION_KEEP_MS);
    for (const [where, text] of [
      ["Q1a's fact 5", fact(5)],
      ["P8-R part 3", between(REGISTER, "**Part 3: a refused sign-in on a PC the answer cannot reach.**", "**Why it is yours**")],
      ["ADR 0030's limits", between(read("docs/2.0/decisions/0030-desktop-sign-in-and-sessions.md"), "### What it cannot reach (K3)", "## Alternatives rejected")],
      ["LM12's row", lineStarting(read("docs/2.0/TESTING.md"), "| LM12 |")],
    ] as const) {
      expect(text, where).toMatch(/SQL|database/);
      expect(text, where).toContain("housekeeping");
    }
  });

  it("say that sign-out and a new sign-in keep the token in a second entry until the server ends the session, and that an end that never reaches it leaves a note (RV-X-B7)", () => {
    const session = read("apps/desktop/src-tauri/src/session.rs");
    // Sign-out (take_to_pending) and a new sign-in (replace) move a token that can still be used to the pending end: a
    // second credential, emptied only by the server's answer to its end (200 or 401) or by a start after its expiry.
    expect(rustFn(session, "take_to_pending"), "sign-out moves the token: if it no longer does, change facts 1 and 2").toContain("push_pending(");
    expect(rustFn(session, "replace"), "a new sign-in moves the earlier token: if it no longer does, change fact 2").toContain("push_pending(");
    expect(read("apps/desktop/src-tauri/src/secure.rs"), "the pending end's name").toContain('format!("desktop-session-end:{identifier}@{authority}")');
    // On the server, the housekeeping notes the desktop rows it deletes, so a row whose end never came is noted.
    expect(topLevelFunction(read("src/server/auth/sessions.ts"), "deleteEndedSessions")).toContain("deleteNoting(");
    const saved = fact(2);
    expect(saved, "Q1a's fact 2").toContain("`desktop-session-end`");
    expect(saved, "Q1a's fact 2").toContain("until the server has ended that session");
    expect(fact(1), "Q1a's fact 1").toContain("whose sign-out never reached the server");
  });

  it("say what the member's browser may keep of the pages the app opens there, as the account menu's panel does (RV-G2-B4, BR1)", () => {
    // The panel's paragraph ends with the browser's sentence (device-advice.ts; device-advice.test.ts holds the paragraph whole).
    const advice = read("apps/desktop/src/platform/device-advice.ts");
    const browser = /^const BROWSER_KEEPS = "([^"]+)";$/m.exec(advice);
    expect(browser, "BROWSER_KEEPS: if the panel no longer says what the browser keeps, change the records below").not.toBeNull();
    expect(browser![1]).toBe("Pages the app opens in your browser, such as a player's OP.GG page, may stay in that browser's history and cache on the drive.");
    expect(advice, "the panel's paragraph says it").toMatch(/paragraph: `[^`]*\$\{BROWSER_KEEPS\}`/);
    const adr = read("docs/2.0/decisions/0032-encryption-gate-and-memory-only-mode.md");
    for (const [where, text] of [
      ["Q1a's fact 9", fact(9)],
      ["Q1a's memory-only item", lineStarting(MUST_STATE, "- on a PC where the app cannot confirm that protection")],
      ["D4's browser item", lineStarting(REGISTER, "- **The member's browser.**")],
      ["P8-M", between(REGISTER, "**What phases 8 and 9 build without waiting**", "**Part 1:")],
      ["ADR 0032's residual", between(adr, "## Residual", "## Alternatives rejected")],
    ] as const) {
      expect(text, where).toMatch(/pages the app opens in the member's browser, such as a player's OP\.GG page/i);
      expect(text, where).toContain("history and cache");
    }
  });

  it("say that once a reading refuses, a crash report of the web view can still reach the drive until the app deletes it, and that deleting is not erasing (RV-G2-C1, CR1)", () => {
    // From the reading that sets `changed`, a Disk process deletes its crash reports as a Memory start
    // does (follow_reports): one written after it lies on the drive until then.
    const webviewEnv = read("apps/desktop/src-tauri/src/webview_env.rs");
    expect(rustFn(webviewEnv, "follow_reports"), "Disk deletes its reports once changed: if it no longer does, change ADR 0032's lines below").toMatch(/Mode::Disk => \{\s*if guards\.keep_reports_in\(folder\) \{[\s\S]*protection\.when_changed\([\s\S]*\.delete_reports_now\(\);/);
    expect(webviewEnv).toMatch(/pub const CLEANUP_AFTER_FAILURE: \[Duration; 3\] = \[\s*Duration::from_secs\(5\),\s*Duration::from_secs\(30\),\s*Duration::from_secs\(120\),\s*\];/);
    const adr = read("docs/2.0/decisions/0032-encryption-gate-and-memory-only-mode.md");
    expect(lineStarting(adr, "- A reading that refuses sets `changed`"), "ADR 0032's changed bullet names the crash report beside what no longer reaches the disk").toMatch(/crash report/);
    const after = between(adr, "## Residual", "## Alternatives rejected")
      .split("\n")
      .filter((line) => line.startsWith("- ") && /a reading that refuses/i.test(line) && /crash report/.test(line));
    expect(after, "ADR 0032's residual: the crash report after a reading that refuses").toHaveLength(1);
    expect(after[0]).toContain("within 2 minutes");
    expect(after[0]).toContain("free space until overwritten");
  });

  it("say that the next start after a loss of protection condemns the folder only if its own reading still does not confirm, and keeps it in Disk once that reading confirms again (RV-E-B3)", () => {
    // The start's mode is its own reading's (first_mode): Disk when that reading confirms, whatever an
    // earlier session read. A Disk start keeps the member's own folder (plan_start's row 8); a Memory
    // start puts a new one in its place, which condemns it. LM26 relaunches after Resume-BitLocker:
    // copy "disk", the folder kept.
    const webFolder = read("apps/desktop/src-tauri/src/web_folder.rs");
    expect(rustFn(webFolder, "first_mode"), "the start's mode follows its own reading: if it no longer does, change the records below").toMatch(/let mode = if first\.decision\.confirmed \{\s*Mode::Disk\s*\} else \{\s*Mode::Memory\s*\};/);
    expect(lineStarting(webFolder, "/// | 8 |"), "row 8: Disk keeps the folder, Memory makes a new one").toBe("/// | 8 | owner T | member T | keep; sweep | new folder, owner T; sweep; pictures out |");
    const plan = rustFn(webFolder, "plan_start");
    expect(plan, "row 8 condemns nothing by itself").toMatch(/\(Some\(owner\), Holder::Member \{ tag, \.\. \}\) if tag == owner => \(8, None\)/);
    expect(plan, "a Disk start keeps the state's folder").toMatch(/Mode::Disk => \{[^}]*let kept = State \{\s*disk: true,\s*\.\.state\s*\};\s*swept\(row, kept,/);
    // The sentences that say what the next start does once the protection is lost.
    const nextStart = (text: string) => text.split(/(?<=\.)\s+/).filter((sentence) => /\bnext start\b/.test(sentence));
    const adr = nextStart(lineStarting(read("docs/2.0/decisions/0032-encryption-gate-and-memory-only-mode.md"), "- A reading that refuses sets `changed`"));
    expect(adr, "ADR 0032's changed bullet: the next start").toHaveLength(1);
    expect(adr[0], "ADR 0032's changed bullet: condemned only if the next start's reading still does not confirm").toMatch(/condemns the folder if its reading still does not confirm/);
    expect(adr[0], "ADR 0032's changed bullet: kept in Disk once it confirms again").toMatch(/confirms again[^.]*\bDisk\b[^.]*keeps the folder/);
    const additionOne = nextStart(lineStarting(REGISTER, "1. **Encryption first, enforced**"));
    expect(additionOne, "D4's addition 1: the next start").toHaveLength(1);
    expect(additionOne[0], "D4's addition 1: the data removed only at a start that still cannot confirm").toMatch(/next start that still cannot confirm the protection/);
  });

  it("say that on a memory-only PC the web view's crash report reaches the app's files until the app deletes it, wherever the register says the app writes no member data there (RV-E-B4)", () => {
    // A Memory start's crash reports lie in its web folder, or the start is blocked (judge_crash_folder),
    // and the window deletes them there (follow_reports): a crash's report is written to the app's files first.
    const webviewEnv = read("apps/desktop/src-tauri/src/webview_env.rs");
    expect(rustFn(webviewEnv, "judge_crash_folder"), "a Memory start's crash reports lie in its web folder: if they no longer must, change D4's lines below").toMatch(/Mode::Memory => Err\(Guard::CrashReports\)/);
    expect(rustFn(webviewEnv, "follow_reports"), "a Memory start deletes them").toMatch(/Mode::Memory => \{\s*guards\.delete_reports_in\(folder\);/);
    // Every clause of the register that says the app writes no member data, or nothing of it, to its files
    // names the crash report beside it, as RV-X-AR1's test holds Q1a's Memory item and fact 9.
    const writesNone = /writes no member data|nothing of (?:that|the) data is written|never written to (?:its|the app's) files/i;
    const clauses = REGISTER.split("\n").flatMap((line) => line.split(/(?<=[.;])\s+/)).filter((clause) => writesNone.test(clause));
    const d4 = between(REGISTER, "### D4 · The local copy at rest", "### D5");
    const needsYou = lineStarting(d4, "**Needs you:**");
    const ownCopies = lineStarting(d4, "- **Windows' own copies of memory.**");
    for (const [where, text] of [
      ["D4's Needs you", needsYou],
      ["D4's addition 1", lineStarting(d4, "1. **Encryption first, enforced**")],
      ["D4's Windows' own copies of memory", ownCopies],
    ] as const) {
      expect(clauses.filter((clause) => text.includes(clause)), `${where}: its clause that the app writes no member data`).not.toHaveLength(0);
    }
    for (const clause of clauses) expect(clause, "a clause that says the app writes no member data to its files").toMatch(/crash report/);
    // Where D4 says it of a memory-only PC: the deletion while the app runs, and the free space.
    for (const [where, text] of [
      ["D4's Needs you", needsYou],
      ["D4's Windows' own copies of memory", ownCopies],
    ] as const) {
      expect(text, where).toContain("within 2 minutes of the crash while it runs");
      expect(text, where).toContain("free space until overwritten");
    }
    // Addition 1's free-space advice covers a deleted report's contents too: the Memory panel gives it
    // once the app has run on the PC, for every reason (device-advice.ts, RV-X-A2).
    const advice = read("apps/desktop/src/platform/device-advice.ts");
    const afterUse = advice.slice(advice.indexOf("afterUse: (reason"), advice.indexOf("removed: (reason"));
    expect(afterUse, "the panel's after-use line: if it no longer gives the wipe, change D4's addition 1").toContain("Because the app has already run on this PC");
    expect(afterUse.match(/wipeFreeSpace\(/g), "the wipe, for every reason").toHaveLength(2);
    expect(lineStarting(d4, "1. **Encryption first, enforced**"), "D4's addition 1").toMatch(/the account menu's panel gives it once the app has run/);
  });
});

/** The top-level TypeScript function `name` in `source`: from its name to the brace that closes it, alone on its line. */
function topLevelFunction(source: string, name: string): string {
  const at = source.search(new RegExp(`\\bfunction ${name}\\b`));
  expect(at, `function ${name}`).toBeGreaterThanOrEqual(0);
  const end = source.indexOf("\n}\n", at);
  expect(end, `the end of ${name}`).toBeGreaterThan(at);
  return source.slice(at, end + 2);
}
