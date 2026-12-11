import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { COPY_PG_MAJOR } from "./copy-files";
import type { CopyFailure, StopCopy, StopReason } from "./copy-lifecycle";
import type { DbRuntime } from "./db-messages";
import {
  copyRuntime,
  DETAIL_KEYS,
  detailsFor,
  detailsText,
  engineOf,
  nextStage,
  OPENING,
  PGLITE_VERSION,
  reasonFor,
  replacedSentence,
  runtimeNotices,
  screenFor,
  stageLine,
  START_SCREEN_DELAY_MS,
  SLOW_NOTICE_MS,
} from "./start-screen-model";

/*
  What the start screen and the copy's notices say (start-screen-model.ts): the stage line, each
  stop screen with its actions, the reason shown, the allowlist Copy details holds, and the runtime
  subscriber that marks damage before it shows anything. Drawn in start-screen.test.ts; in the app,
  in e2e/copy-lifecycle.spec.ts.
*/

const REASONS: readonly StopReason[] = ["busy", "storage-full", "resources", "unsupported", "storage-unavailable", "stuck", "app-broken", "limit", "unknown"];
/** What the start did with the copy on disk before it stopped (copy-lifecycle.ts, CopyStop.copy). */
const COPIES: readonly StopCopy[] = ["kept", "removed", "none"];

describe("the stage line", () => {
  it("shows from 1.5 s, and says it is taking longer at 15 s", () => {
    expect(START_SCREEN_DELAY_MS).toBe(1500);
    expect(SLOW_NOTICE_MS).toBe(15_000);
  });

  it("says what the start is doing", () => {
    expect(stageLine("opening")).toEqual({ line: "Opening your local copy…" });
    expect(stageLine("creating")).toEqual({ line: "Setting up your local copy…" });
    expect(stageLine("updating")).toEqual({ line: "Updating your local copy for this version…" });
  });

  it("says why it replaces the copy", () => {
    expect(stageLine({ replacing: "damaged" })).toEqual({ line: "Replacing your local copy…", sentence: "It was damaged." });
    expect(stageLine({ replacing: "incompatible" })).toEqual({ line: "Replacing your local copy…", sentence: "It was made by a different version of UNIIVERSE." });
    expect(stageLine({ replacing: "cannot-upgrade" })).toEqual({ line: "Replacing your local copy…", sentence: "It couldn't be updated for this version." });
    expect(stageLine({ replacing: "member" })).toEqual({ line: "Replacing your local copy…", sentence: "You chose Repair." });
  });

  it("keeps the replacement's line while its new copy is made, and follows the worker otherwise", () => {
    expect(nextStage({ replacing: "damaged" }, "creating")).toEqual({ replacing: "damaged" });
    expect(nextStage("opening", "creating")).toBe("creating");
    expect(nextStage("opening", "updating")).toBe("updating");
    expect(nextStage("opening", { replacing: "incompatible" })).toEqual({ replacing: "incompatible" });
    expect(nextStage({ replacing: "damaged" }, { replacing: "member" })).toEqual({ replacing: "member" });
  });
});

describe("the stop screens", () => {
  it("give each reason its title, body and actions, for a copy the start kept", () => {
    expect(Object.fromEntries(REASONS.map((reason) => [reason, screenFor(reason, "kept")]))).toEqual({
      busy: { title: "Your local copy is in use", body: "Another UNIIVERSE window may still be open or closing. Close it, then try again.", actions: ["retry"] },
      "storage-full": { title: "There isn't enough free disk space", body: "Free up some space, then try again. Your local copy has not been changed.", actions: ["retry"] },
      resources: { title: "UNIIVERSE ran out of memory", body: "Close some other programs, then try again.", actions: ["retry"] },
      unsupported: { title: "UNIIVERSE needs a newer Microsoft Edge WebView2", body: "Update Windows, then start UNIIVERSE again.", actions: [] },
      "storage-unavailable": { title: "UNIIVERSE couldn't read your local copy", body: "Something on this computer is blocking its files.", actions: ["retry", "repair"] },
      stuck: { title: "Opening your local copy is taking too long", body: "UNIIVERSE stopped waiting for it. Try again, or choose Repair to replace it.", actions: ["retry", "repair"] },
      "app-broken": { title: "UNIIVERSE couldn't prepare your local copy", body: "Your local copy has not been changed. Install the latest version of UNIIVERSE.", actions: ["retry"] },
      limit: { title: "Your local copy needs to be replaced again", body: "It has been replaced more than once in the last 24 hours, so UNIIVERSE won't replace it on its own yet. Try again later, or choose Repair to replace it now.", actions: ["retry", "repair"] },
      unknown: { title: "UNIIVERSE couldn't open your local copy", body: "Try again, or choose Repair to replace it.", actions: ["retry", "repair"] },
    });
  });

  it("say the copy has not been changed only when the start kept it: never after a deletion, nor with no copy (7O-UNCHANGED)", () => {
    const UNCHANGED = "Your local copy has not been changed.";
    // A full disk: making the copy again after a rebuild deleted it, or after an unfinished one was
    // removed, or making the first one.
    expect(screenFor("storage-full", "kept").body).toBe("Free up some space, then try again. Your local copy has not been changed.");
    expect(screenFor("storage-full", "removed").body).toBe("Free up some space, then try again. UNIIVERSE will set up your local copy again.");
    expect(screenFor("storage-full", "none").body).toBe("UNIIVERSE needs space to set up your local copy. Free up some space, then try again.");
    // A broken build: the same three.
    expect(screenFor("app-broken", "kept").body).toBe("Your local copy has not been changed. Install the latest version of UNIIVERSE.");
    expect(screenFor("app-broken", "removed").body).toBe("Install the latest version of UNIIVERSE. It will set up your local copy again.");
    expect(screenFor("app-broken", "none").body).toBe("Install the latest version of UNIIVERSE. It will set up your local copy.");
    for (const reason of REASONS) {
      for (const copy of ["removed", "none"] as const) expect(screenFor(reason, copy).body ?? "", `${reason}, ${copy}`).not.toContain(UNCHANGED);
      // Only a body changes with the copy: the title and the actions are the reason's own.
      for (const copy of COPIES) expect({ ...screenFor(reason, copy), body: null }, `${reason}, ${copy}`).toEqual({ ...screenFor(reason, "kept"), body: null });
    }
    // The other screens say nothing of what became of the copy: the same whatever it was.
    for (const reason of REASONS.filter((each) => each !== "storage-full" && each !== "app-broken")) {
      for (const copy of COPIES) expect(screenFor(reason, copy), `${reason}, ${copy}`).toEqual(screenFor(reason, "kept"));
    }
  });

  it("offer Repair only where it can help: never for a busy copy, a full disk, an unsupported web view or a broken build", () => {
    const withRepair = REASONS.filter((reason) => screenFor(reason, "kept").actions.includes("repair"));
    expect(withRepair).toEqual(["storage-unavailable", "stuck", "limit", "unknown"]);
    for (const reason of ["busy", "storage-full", "unsupported", "app-broken"] as const) expect(screenFor(reason, "kept").actions, reason).not.toContain("repair");
    // Try again is first wherever it is offered: it takes the focus.
    for (const reason of REASONS) if (screenFor(reason, "kept").actions.length) expect(screenFor(reason, "kept").actions[0], reason).toBe("retry");
  });

  it("show the reason in ADR 0013's words, whatever step met it", () => {
    expect(OPENING).toBe("The local database could not be opened: ");
    expect(reasonFor({ reason: "app-broken", failure: { stage: "migrate", message: 'relation "e2e_broken" does not exist' } })).toBe('The local database could not be opened: relation "e2e_broken" does not exist');
    // The window's own failures say it once.
    expect(reasonFor({ reason: "stuck", failure: { stage: "watchdog", message: "The local database could not be opened: it was still opening after 60 s" } })).toBe("The local database could not be opened: it was still opening after 60 s");
    expect(reasonFor({ reason: "unsupported", failure: null })).toBe("The local database could not be opened: this web view has no private file system for it");
    expect(reasonFor({ reason: "limit", failure: null })).toBe("The local database could not be opened: it has already been replaced more than once in the last 24 hours");
  });

  it("say at the limit what holds after the member's Repairs as after automatic replacements: no blame on damage or the disk, and no count it cannot know (M1-LC-2)", () => {
    // The limit counts every replacement of the last 24 hours, Repairs included (recovery-log.ts), and
    // stops a replacement the start would make by itself for damage, another version's copy or a
    // failed upgrade. It may stop after two Repairs and no damage, or after three replacements.
    for (const copy of COPIES) {
      const screen = screenFor("limit", copy);
      expect(screen.title).toBe("Your local copy needs to be replaced again");
      expect(screen.body).toBe("It has been replaced more than once in the last 24 hours, so UNIIVERSE won't replace it on its own yet. Try again later, or choose Repair to replace it now.");
      expect(`${screen.title} ${screen.body ?? ""}`).not.toMatch(/damag|disk|twice|two/i);
    }
    const reason = reasonFor({ reason: "limit", failure: null });
    expect(reason).not.toMatch(/damag|disk|twice|two/i);
    // A limit met with the failure that asked for the replacement shows that failure, as every stop does.
    expect(reasonFor({ reason: "limit", failure: { stage: "open", message: "PGlite failed to initialize properly" } })).toBe("The local database could not be opened: PGlite failed to initialize properly");
  });
});

describe("Copy details", () => {
  const context = { app: "2.0.0-test", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.86", now: Date.parse("2026-12-11T12:00:00Z"), rebuilds: 1 };
  /** A failure that carries what must never be copied: a value echoed in its message and its hint. */
  const failure: CopyFailure = { stage: "migrate", name: "DatabaseError", code: "22P02", routine: "pg_strtoint32_safe", hint: "the member's private note", tag: "0076_player_notes", message: 'invalid input syntax for type integer: "a private value"' };

  it("hold the allowlisted keys alone: no message, hint, detail, row, account or copy id", () => {
    const details = detailsFor("app-broken", failure, { ...context, persisted: true, sealedAt: "2026-12-01T09:00:00Z", checkMs: 24.6 });
    expect(details).toEqual({
      app: "2.0.0-test",
      pglite: PGLITE_VERSION,
      pgMajor: COPY_PG_MAJOR,
      engine: "Edge 131",
      persisted: true,
      kind: "app-broken",
      stage: "migrate",
      error: "DatabaseError",
      sqlstate: "22P02",
      routine: "pg_strtoint32_safe",
      migration: "0076_player_notes",
      sealAgeDays: 10,
      rebuilds24h: 1,
      checkMs: 25,
    });
    expect(Object.keys(details).every((key) => key in DETAIL_KEYS)).toBe(true);
    const text = detailsText(details);
    for (const secret of ["a private value", "the member's private note", "invalid input syntax"]) expect(text).not.toContain(secret);
    expect(text.split("\n")).toEqual([
      "UNIIVERSE start details",
      "App version: 2.0.0-test",
      `PGlite: ${PGLITE_VERSION}`,
      `PostgreSQL: ${COPY_PG_MAJOR}`,
      "Engine: Edge 131",
      "Persistent storage: yes",
      "Stopped as: app-broken",
      "Stage: migrate",
      "Error: DatabaseError",
      "SQLSTATE: 22P02",
      "Routine: pg_strtoint32_safe",
      "Migration: 0076_player_notes",
      "Copy age (days): 10",
      "Rebuilds in 24 hours: 1",
      "Opening check (ms): 25",
    ]);
  });

  it("keep each value only in its shape, so a field that carries text is dropped, never copied", () => {
    const odd = { stage: "open", name: "Error: a private value", code: "a private value", routine: "routine with spaces", tag: "../a private value", message: "a private value" } satisfies CopyFailure;
    const details = detailsFor("unknown", odd, context);
    expect(details).toEqual({ app: "2.0.0-test", pglite: PGLITE_VERSION, pgMajor: COPY_PG_MAJOR, engine: "Edge 131", kind: "unknown", stage: "open", rebuilds24h: 1 });
    expect(detailsText(details)).not.toContain("private");
  });

  it("say what they know without a failure: the window's own stops", () => {
    expect(detailsFor("unsupported", null, { ...context, userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)" })).toEqual({ app: "2.0.0-test", pglite: PGLITE_VERSION, pgMajor: COPY_PG_MAJOR, engine: "WebKit 605", kind: "unsupported", rebuilds24h: 1 });
  });

  it("read the web view's engine and its major version", () => {
    expect(engineOf(context.userAgent)).toBe("Edge 131");
    expect(engineOf("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/146.0.7680.31 Safari/537.36")).toBe("Chrome 146");
    expect(engineOf("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)")).toBe("WebKit 605");
    expect(engineOf("something else")).toBeUndefined();
  });

  it("name the PGlite this build pins", () => {
    const installed = JSON.parse(readFileSync(new URL("../../node_modules/@electric-sql/pglite/package.json", import.meta.url), "utf8")) as { version: string };
    expect(PGLITE_VERSION).toBe(installed.version);
  });
});

describe("the copy's notices", () => {
  const damaged: DbRuntime = { type: "uniiverse:db-runtime", kind: "damaged", code: "XX001" };
  const crashed: DbRuntime = { type: "uniiverse:db-runtime", kind: "crashed", name: "RuntimeError" };
  const diskFull: DbRuntime = { type: "uniiverse:db-runtime", kind: "disk-full", name: "QuotaExceededError" };

  it("show damage's dialog before a crash's, close it on Later, and count each full disk", () => {
    const notices = runtimeNotices();
    const heard = vi.fn();
    const stop = notices.subscribe(heard);
    expect([notices.dialog(), notices.diskFull()]).toEqual([null, 0]);
    notices.receive(crashed);
    expect(notices.dialog()).toBe("crashed");
    notices.receive(damaged);
    expect(notices.dialog()).toBe("damaged");
    notices.receive(crashed);
    expect(notices.dialog()).toBe("damaged");
    notices.receive(diskFull);
    expect(notices.diskFull()).toBe(1);
    notices.dismiss();
    expect(notices.dialog()).toBeNull();
    expect(heard).toHaveBeenCalledTimes(5);
    stop();
    notices.receive(crashed);
    expect(heard).toHaveBeenCalledTimes(5);
  });

  it("mark the copy damaged in the recovery log before showing anything, and only for damage", () => {
    const order: string[] = [];
    const log = { markDamaged: vi.fn((copyId: string, code?: string) => void order.push(`mark ${copyId} ${code}`)) };
    const runtime = copyRuntime(log, { receive: (message) => void order.push(`show ${message.kind}`) });
    runtime.opened("copy-1");
    runtime.receive(damaged);
    runtime.receive(crashed);
    runtime.receive(diskFull);
    expect(order).toEqual(["mark copy-1 XX001", "show damaged", "show crashed", "show disk-full"]);
  });

  it("hold what comes before the start knows its copy, then mark and show it", () => {
    const order: string[] = [];
    const runtime = copyRuntime({ markDamaged: (copyId, code) => void order.push(`mark ${copyId} ${code}`) }, { receive: (message) => void order.push(`show ${message.kind}`) });
    runtime.receive(damaged);
    expect(order).toEqual([]);
    runtime.opened("copy-2");
    expect(order).toEqual(["mark copy-2 XX001", "show damaged"]);
  });

  it("mark nothing for a copy in memory: the next start makes a new one anyway", () => {
    const log = { markDamaged: vi.fn() };
    const shown: string[] = [];
    const runtime = copyRuntime(log, { receive: (message) => void shown.push(message.kind) });
    runtime.opened(null);
    runtime.receive(damaged);
    expect(log.markDamaged).not.toHaveBeenCalled();
    expect(shown).toEqual(["damaged"]);
  });

  it("say why the copy was replaced", () => {
    expect(replacedSentence("damaged")).toBe("It was damaged.");
    expect(replacedSentence("member")).toBe("You chose Repair.");
  });
});
