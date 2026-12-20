import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Session } from "@/server/auth/permissions";
import { codeNames, pageReads, valueImports } from "../../build/source-scan.ts";
import { decideStart, type CopyFinding, type StartDecision, type StartFacts, type StartStatus } from "./start-decision";

/*
  The start's decision (start-decision.ts): K1's merged table of PLAN-phase8, every row, first match
  wins. It runs in the page after native's start has settled the web folder and the record, so the
  page never deletes: a copy sealed for another account, or for none, stops the start with nothing
  opened or deleted, and no row has a deleting branch at all. Rows 10-14 wait for the start's check
  (ADR 0022, decision 1), and rows 11-14 decide from its fresh answer.
*/

const OWN = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

/** A synthetic member's session: ready for the app unless told otherwise. */
const session = (over: Partial<Session> = {}): Session => ({ userId: OWN, role: "player", label: "Member", playerId: "p-1", username: "member", hasPassword: true, mustChangePassword: false, setupComplete: true, ...over });

const READY = session();
const TEMPORARY = session({ mustChangePassword: true, setupComplete: false });
const UNFINISHED = session({ setupComplete: false });
/** No player profile: setup has nothing to finish (needsSetup is false), so the app opens. */
const NO_PROFILE = session({ setupComplete: false, playerId: null });
const ANOTHERS = session({ userId: OTHER });
/** A snapshot that names no account: the web's local owner, which no deployment and no desktop ever has. */
const NO_ACCOUNT = session({ userId: null, localDev: true });

/** A live record, with the stored snapshot (checked: false) or the start's check's fresh answer (checked: true). */
const live = (snapshot: Session | null | "unreadable", checked = false): StartStatus => ({ state: "live", userId: OWN, checked, snapshot });

const COPIES: Record<string, CopyFinding> = {
  none: { state: "none" },
  incomplete: { state: "incomplete" },
  /** Another format's seal: its account is not read. */
  incompatible: { state: "incompatible" },
  own: { state: "sealed", account: OWN },
  another: { state: "sealed", account: OTHER },
  noAccount: { state: "sealed", account: null },
  // A seal of this format whose copy this build cannot open (another PostgreSQL major; an image's, in a release build), with the account it names (RV-P-1).
  incompatibleOwn: { state: "incompatible", account: OWN },
  incompatibleAnother: { state: "incompatible", account: OTHER },
  incompatibleNoAccount: { state: "incompatible", account: null },
  unreadable: { state: "unreadable" },
};
const READABLE_OWN = ["none", "incomplete", "incompatible", "own", "incompatibleOwn"] as const;

/** The account a seal of this format names, whether this build can open its copy or not; undefined when no such seal was read. */
const sealedFor = (copy: CopyFinding): string | null | undefined => (copy.state === "sealed" || copy.state === "incompatible" ? copy.account : undefined);
/** A copy whose seal names another account than the record's, or none (row 9). */
const sealedForAnother = (copy: CopyFinding): boolean => {
  const account = sealedFor(copy);
  return account !== undefined && account !== OWN;
};

const decide = (status: StartStatus, copy: CopyFinding = COPIES.own!, noticeShown = true) => decideStart({ status, copy, noticeShown });

describe("the start's decision, row by row", () => {
  it("1: a record Windows could not read stops the start (credentialStore), whatever the copy", () => {
    for (const copy of Object.values(COPIES)) expect(decide({ state: "storeError" }, copy)).toEqual({ row: 1, kind: "stop", stop: "credentialStore" });
  });

  it("2: a record or a folder state from a newer version stops the start (updateNeeded)", () => {
    for (const copy of Object.values(COPIES)) expect(decide({ state: "newer" }, copy)).toEqual({ row: 2, kind: "stop", stop: "updateNeeded" });
  });

  it("3: a web folder that is not the app's own stops the start (dataFolder)", () => {
    for (const copy of Object.values(COPIES)) expect(decide({ state: "blocked", reason: "dataFolder" }, copy)).toEqual({ row: 3, kind: "stop", stop: "dataFolder" });
  });

  it("3: a web view that could not keep the team's data off the drive stops the start (protection; 8ab, 8u, encryption-gate.md §5.7)", () => {
    for (const copy of Object.values(COPIES)) expect(decide({ state: "blocked", reason: "protection" }, copy)).toEqual({ row: 3, kind: "stop", stop: "protection" });
  });

  it("4: a start while the app restarts for a sign-out or a switch shows signingOut", () => {
    for (const copy of Object.values(COPIES)) expect(decide({ state: "restarting" }, copy)).toEqual({ row: 4, kind: "signingOut" });
  });

  it("5: no record is signed out; with the accountEnded notice, its stop comes first", () => {
    for (const copy of Object.values(COPIES)) {
      expect(decide({ state: "none" }, copy, false)).toEqual({ row: 5, kind: "signedOut" });
      expect(decide({ state: "none", notice: "accountEnded" }, copy, false)).toEqual({ row: 5, kind: "stop", stop: "accountEnded" });
    }
  });

  it("6: an ended record is signed out, and its copy stays, hidden, whatever its state: nothing is deleted", () => {
    for (const copy of Object.values(COPIES)) expect(decide({ state: "ended", userId: OWN }, copy, false)).toEqual({ row: 6, kind: "signedOut" });
  });

  it("7: a live record whose copy cannot be read stops the start (storage), before anything else is read", () => {
    for (const snapshot of [READY, null, "unreadable" as const, TEMPORARY]) {
      for (const checked of [false, true]) expect(decide(live(snapshot, checked), COPIES.unreadable)).toEqual({ row: 7, kind: "stop", stop: "storage" });
    }
  });

  it("8: a snapshot that does not parse stops the start (updateNeeded); so does one for another account, and a check that brought none", () => {
    for (const name of [...READABLE_OWN, "another", "noAccount"] as const) {
      for (const checked of [false, true]) {
        expect(decide(live("unreadable", checked), COPIES[name])).toEqual({ row: 8, kind: "stop", stop: "updateNeeded" });
        expect(decide(live(ANOTHERS, checked), COPIES[name])).toEqual({ row: 8, kind: "stop", stop: "updateNeeded" });
        expect(decide(live(NO_ACCOUNT, checked), COPIES[name])).toEqual({ row: 8, kind: "stop", stop: "updateNeeded" });
      }
      // The check answered, but no snapshot reached the page: rows 11-13 cannot be decided, and there is nothing left to wait for.
      expect(decide(live(null, true), COPIES[name])).toEqual({ row: 8, kind: "stop", stop: "updateNeeded" });
    }
  });

  it("9: a copy sealed for another account, or for none, stops the start (foreignCopy): nothing opened or deleted", () => {
    for (const name of ["another", "noAccount"] as const) {
      for (const snapshot of [READY, null, TEMPORARY, UNFINISHED, NO_PROFILE]) {
        for (const noticeShown of [false, true]) {
          expect(decide(live(snapshot), COPIES[name], noticeShown)).toEqual({ row: 9, kind: "stop", stop: "foreignCopy" });
          if (snapshot) expect(decide(live(snapshot, true), COPIES[name], noticeShown)).toEqual({ row: 9, kind: "stop", stop: "foreignCopy" });
        }
      }
    }
  });

  it("9: so does a copy whose seal names another account, or none, when this build cannot open it (another major; an image's, in a release build): before the check, never rebuilt (RV-P-1)", () => {
    for (const name of ["incompatibleAnother", "incompatibleNoAccount"] as const) {
      for (const snapshot of [READY, null, TEMPORARY, UNFINISHED, NO_PROFILE]) {
        for (const noticeShown of [false, true]) {
          expect(decide(live(snapshot), COPIES[name], noticeShown)).toEqual({ row: 9, kind: "stop", stop: "foreignCopy" });
          if (snapshot) expect(decide(live(snapshot, true), COPIES[name], noticeShown)).toEqual({ row: 9, kind: "stop", stop: "foreignCopy" });
        }
      }
    }
    // The account's own, and another format's seal (whose account is not read): the copy's lifecycle rebuilds them, once the check has answered.
    for (const name of ["incompatibleOwn", "incompatible"] as const) {
      expect(decide(live(READY), COPIES[name], true)).toEqual({ row: 14, kind: "awaitCheck", account: OWN });
      expect(decide(live(READY, true), COPIES[name], true)).toEqual({ row: 14, kind: "open", account: OWN });
    }
  });

  it("10: a live record with no snapshot stored waits for the check", () => {
    for (const name of READABLE_OWN) {
      for (const noticeShown of [false, true]) expect(decide(live(null), COPIES[name], noticeShown)).toEqual({ row: 10, kind: "awaitCheck", account: OWN });
    }
  });

  it("11-14 wait for the check too, whatever the stored snapshot says: it names the row it would give, which decides nothing", () => {
    for (const name of READABLE_OWN) {
      expect(decide(live(TEMPORARY), COPIES[name], false)).toEqual({ row: 11, kind: "awaitCheck", account: OWN });
      expect(decide(live(UNFINISHED), COPIES[name], false)).toEqual({ row: 12, kind: "awaitCheck", account: OWN });
      expect(decide(live(READY), COPIES[name], false)).toEqual({ row: 13, kind: "awaitCheck", account: OWN });
      expect(decide(live(READY), COPIES[name], true)).toEqual({ row: 14, kind: "awaitCheck", account: OWN });
    }
  });

  it("11: after the check, a temporary password gives passwordOnly, ahead of setup and the notice", () => {
    for (const name of READABLE_OWN) {
      for (const noticeShown of [false, true]) expect(decide(live(TEMPORARY, true), COPIES[name], noticeShown)).toEqual({ row: 11, kind: "passwordOnly" });
    }
  });

  it("12: after the check, unfinished setup gives setupOnWebsite, ahead of the notice", () => {
    for (const name of READABLE_OWN) {
      for (const noticeShown of [false, true]) expect(decide(live(UNFINISHED, true), COPIES[name], noticeShown)).toEqual({ row: 12, kind: "setupOnWebsite" });
    }
  });

  it("13: after the check, the notice not yet shown in this folder gives notice: no copy yet", () => {
    for (const name of READABLE_OWN) expect(decide(live(READY, true), COPIES[name], false)).toEqual({ row: 13, kind: "notice" });
  });

  it("14: after the check, otherwise open, with the record's account: the copy's lifecycle handles none, incomplete, incompatible and sealed", () => {
    for (const name of READABLE_OWN) {
      expect(decide(live(READY, true), COPIES[name], true)).toEqual({ row: 14, kind: "open", account: OWN });
      // An account with no player profile has no setup to finish (needsSetup): it opens too.
      expect(decide(live(NO_PROFILE, true), COPIES[name], true)).toEqual({ row: 14, kind: "open", account: OWN });
    }
  });

  it("the stored snapshot never decides rows 11-13: the check's fresh answer does", () => {
    // Stored: a temporary password. Fresh: the password was changed meanwhile.
    expect(decide(live(TEMPORARY), COPIES.own, true)).toMatchObject({ kind: "awaitCheck" });
    expect(decide(live(READY, true), COPIES.own, true)).toEqual({ row: 14, kind: "open", account: OWN });
    // Stored: ready. Fresh: an administrator gave a new temporary password.
    expect(decide(live(READY), COPIES.own, true)).toMatchObject({ kind: "awaitCheck" });
    expect(decide(live(TEMPORARY, true), COPIES.own, true)).toEqual({ row: 11, kind: "passwordOnly" });
  });
});

/** Every input the decision can be given, as the rows read them. */
function everyInput(): StartFacts[] {
  const statuses: StartStatus[] = [
    { state: "storeError" },
    { state: "newer" },
    { state: "blocked", reason: "dataFolder" },
    { state: "blocked", reason: "protection" },
    { state: "restarting" },
    { state: "none" },
    { state: "none", notice: "accountEnded" },
    { state: "ended", userId: OWN },
    ...[null, "unreadable" as const, READY, TEMPORARY, UNFINISHED, NO_PROFILE, ANOTHERS, NO_ACCOUNT].flatMap((snapshot) => [live(snapshot), live(snapshot, true)]),
  ];
  return statuses.flatMap((status) => Object.values(COPIES).flatMap((copy) => [false, true].map((noticeShown) => ({ status, copy, noticeShown }))));
}

const KINDS = ["stop", "signingOut", "signedOut", "awaitCheck", "passwordOnly", "setupOnWebsite", "notice", "open"];

describe("what no row does", () => {
  const all = everyInput().map((facts) => ({ facts, decision: decideStart(facts) }));

  it("covers all fourteen rows over every input", () => {
    expect(all.length).toBeGreaterThan(250);
    expect([...new Set(all.map(({ decision }) => decision.row))].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  });

  it("no row opens a copy sealed for another account or for none, or opens for anyone but the record's account", () => {
    const opens = all.filter(({ decision }) => decision.kind === "open");
    expect(opens.length).toBeGreaterThan(0);
    for (const { facts, decision } of opens) {
      expect(sealedForAnother(facts.copy), JSON.stringify(facts)).toBe(false);
      expect(facts.status).toMatchObject({ state: "live", userId: OWN, checked: true });
      expect(decision).toEqual({ row: 14, kind: "open", account: OWN });
    }
  });

  it("nothing is opened or prepared for a foreign seal: it never waits for the check either", () => {
    let foreign = 0;
    for (const { facts, decision } of all) {
      if (facts.status.state !== "live" || !sealedForAnother(facts.copy)) continue;
      foreign += 1;
      expect(["open", "awaitCheck"], JSON.stringify(facts)).not.toContain(decision.kind);
    }
    expect(foreign).toBeGreaterThan(0);
  });

  it("no row deletes: each decision is one of the kinds that open, stop or show, and carries nothing else", () => {
    for (const { decision } of all) {
      expect(KINDS).toContain(decision.kind);
      expect(Object.keys(decision).filter((key) => !["row", "kind", "stop", "account"].includes(key))).toEqual([]);
    }
  });

  it("a record that is not live decides alike for every copy and notice: only a live record's rows read them", () => {
    const byStatus = new Map<string, Set<string>>();
    for (const { facts, decision } of all.filter(({ facts }) => facts.status.state !== "live")) {
      const key = JSON.stringify(facts.status);
      byStatus.set(key, (byStatus.get(key) ?? new Set()).add(JSON.stringify(decision)));
    }
    for (const [status, decisions] of byStatus) expect(decisions.size, status).toBe(1);
  });

  it("a live record decides rows 11-14 only once the check has answered", () => {
    for (const { facts, decision } of all) {
      if (["passwordOnly", "setupOnWebsite", "notice", "open"].includes(decision.kind)) expect(facts.status).toMatchObject({ state: "live", checked: true });
    }
  });
});

describe("the module itself", () => {
  const source = readFileSync(new URL("./start-decision.ts", import.meta.url), "utf8");

  it("is pure: it loads only the web's session rule, and reads nothing of the page, its address or its storage", () => {
    expect(valueImports(source)).toEqual(["@/server/auth/session-record"]);
    expect(pageReads(source)).toEqual([]);
  });

  it("has no deleting branch: it names no way to delete a copy, a folder, a record or web storage", () => {
    const names = codeNames(source);
    const deleting = ["deleteCopy", "removeEntry", "removeControl", "removeItem", "clear", "wipe", "wipeLocal", "unsealCopy", "signOut", "take", "takeToPending", "endAccount", "indexedDB", "caches", "localStorage", "sessionStorage", "invoke"];
    expect(deleting.filter((name) => names.has(name))).toEqual([]);
    // The scan sees such a name where one is used.
    expect(codeNames("await deleteCopy(root);").has("deleteCopy")).toBe(true);
  });
});

// The decision's type names every row: a row added to the table without a decision fails the type check.
const _rows: Record<StartDecision["row"], true> = { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true, 7: true, 8: true, 9: true, 10: true, 11: true, 12: true, 13: true, 14: true };
void _rows;
