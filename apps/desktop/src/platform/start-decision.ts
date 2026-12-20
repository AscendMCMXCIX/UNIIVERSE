import type { Session } from "@/server/auth/permissions";
import { needsSetup } from "@/server/auth/session-record";

/*
  The start's decision: K1's merged table (PLAN-phase8), a pure function of what the start has read.
  It runs in the page after native's start has settled the member's web folder and the record (8o),
  so it only decides what the page shows or opens. It never deletes: a copy sealed for another
  account, or for none, stops the start with Sign out on this PC, and native's sign-out leaves the
  folder for a new, empty one (K1). The first matching row wins:

     1  storeError            stop credentialStore: nothing opened, nothing deleted
     2  newer                 stop updateNeeded: nothing deleted
     3  blocked               stop dataFolder (its web folder: 8o), with Sign out on this PC; or stop
                              protection (its web view could not keep the team's data off the
                              drive: 8ab; encryption-gate.md §5.7), with no action
     4  restarting            signingOut, with no actions
     5  none                  signed out; with the notice accountEnded (K3), its stop comes first
     6  ended                 signed out; the copy stays, hidden (ADR 0006), for the same member's next
                              sign-in, for at most 30 days (ADR 0022)
     7  live: the copy cannot be read                      stop storage (I4)
     8  live: the snapshot does not parse                  stop updateNeeded
     9  live: the copy is sealed for another account, or for none (also when this build cannot open it)
                                                           stop foreignCopy, with Sign out on this PC
    10  live: no snapshot stored                           the same wait for the check as rows 11-14
    11  live: mustChangePassword                           passwordOnly: only /welcome and /privacy
    12  live: needsSetup                                   setupOnWebsite: no copy
    13  live: the notice not yet shown in this web folder  notice (D4 #1): no copy yet
    14  live: otherwise                                    open: the copy, with the record's account

  Rows 10-14 wait for the check (ADR 0022, decision 1), the refresh native sends at launch (K6).
  Until it has answered (checked: false), the decision is awaitCheck, naming the row the stored
  snapshot would give, which decides nothing. Once it has answered with the account's session
  (checked: true), rows 11-13 decide from that fresh session, never from the stored one: /welcome
  shows the username (src/app/welcome/page.tsx). What the check's other answers give (401,
  account-ended, 426, no answer) is the start's, not this table's.
*/

/** The record's state, as native's session status gives it, with the snapshot the start holds for a live record. */
export type StartStatus =
  | { state: "storeError" }
  | { state: "newer" }
  | { state: "blocked"; reason: "dataFolder" | "protection" }
  | { state: "restarting" }
  | { state: "none"; notice?: "accountEnded" }
  | { state: "ended"; userId: string }
  | {
      state: "live";
      userId: string;
      /**
       * Before the check (checked: false), the snapshot stored with the record: null when none is
       * stored, "unreadable" when one is stored but does not parse. After it (checked: true), the
       * session its answer brought.
       */
      snapshot: Session | null | "unreadable";
      /** Whether the start's check has answered with the account's session (ADR 0022, decision 1). */
      checked: boolean;
    };

/**
 * What the start found of the copy in the member's web folder, from its seal alone (copy-files.ts):
 * none, incomplete and incompatible are the copy's lifecycle's to handle; "unreadable" is a copy
 * whose files could not be read at all (I4).
 */
export type CopyFinding =
  | { state: "none" }
  | { state: "incomplete" }
  /**
   * A copy this build cannot open. A seal of this format (another PostgreSQL major; an image's, in a
   * release build) gives the account it names, null for none, which row 9 reads as a sealed copy's
   * (RV-P-1); another format's seal gives none, its account not being read.
   */
  | { state: "incompatible"; account?: string | null }
  /** A sealed copy, with the account its seal names: null for a seal that names none. */
  | { state: "sealed"; account: string | null }
  | { state: "unreadable" };

export interface StartFacts {
  status: StartStatus;
  copy: CopyFinding;
  /** Whether the encryption notice was shown in this web folder already (K7: the folder's own marker). */
  noticeShown: boolean;
}

/** Rows 10-14: the row the snapshot gives. */
type WaitingRow = 10 | 11 | 12 | 13 | 14;

export type StartDecision =
  | { row: 1; kind: "stop"; stop: "credentialStore" }
  | { row: 2; kind: "stop"; stop: "updateNeeded" }
  | { row: 3; kind: "stop"; stop: "dataFolder" | "protection" }
  | { row: 4; kind: "signingOut" }
  | { row: 5; kind: "signedOut" }
  | { row: 5; kind: "stop"; stop: "accountEnded" }
  | { row: 6; kind: "signedOut" }
  | { row: 7; kind: "stop"; stop: "storage" }
  | { row: 8; kind: "stop"; stop: "updateNeeded" }
  | { row: 9; kind: "stop"; stop: "foreignCopy" }
  | { row: WaitingRow; kind: "awaitCheck"; account: string }
  | { row: 11; kind: "passwordOnly" }
  | { row: 12; kind: "setupOnWebsite" }
  | { row: 13; kind: "notice" }
  | { row: 14; kind: "open"; account: string };

/** The row a live record's snapshot gives, once rows 7-9 have passed it. */
function waitingRow(snapshot: Session | null, noticeShown: boolean): WaitingRow {
  if (!snapshot) return 10;
  if (snapshot.mustChangePassword) return 11;
  if (needsSetup(snapshot)) return 12;
  if (!noticeShown) return 13;
  return 14;
}

export function decideStart({ status, copy, noticeShown }: StartFacts): StartDecision {
  switch (status.state) {
    case "storeError":
      return { row: 1, kind: "stop", stop: "credentialStore" };
    case "newer":
      return { row: 2, kind: "stop", stop: "updateNeeded" };
    case "blocked":
      return { row: 3, kind: "stop", stop: status.reason };
    case "restarting":
      return { row: 4, kind: "signingOut" };
    case "none":
      return status.notice === "accountEnded" ? { row: 5, kind: "stop", stop: "accountEnded" } : { row: 5, kind: "signedOut" };
    case "ended":
      return { row: 6, kind: "signedOut" };
    case "live":
      break;
  }

  const account = status.userId;
  const { snapshot, checked } = status;
  if (copy.state === "unreadable") return { row: 7, kind: "stop", stop: "storage" };
  // A snapshot is the record's own only when it names the record's account. One that names another,
  // or none, does not parse as this record's; and a check that answered without a session leaves
  // rows 11-13 nothing to decide from, and nothing more to wait for.
  if (snapshot === "unreadable" || (snapshot !== null && snapshot.userId !== account) || (checked && snapshot === null)) {
    return { row: 8, kind: "stop", stop: "updateNeeded" };
  }
  // The account a seal of this format names, whether this build can open its copy or not (RV-P-1).
  const sealedFor = copy.state === "sealed" || copy.state === "incompatible" ? copy.account : undefined;
  if (sealedFor !== undefined && sealedFor !== account) return { row: 9, kind: "stop", stop: "foreignCopy" };

  const row = waitingRow(snapshot, noticeShown);
  if (!checked) return { row, kind: "awaitCheck", account };
  switch (row) {
    case 11:
      return { row, kind: "passwordOnly" };
    case 12:
      return { row, kind: "setupOnWebsite" };
    case 13:
      return { row, kind: "notice" };
    case 14:
      return { row, kind: "open", account };
    case 10:
      // Unreachable: a checked record with no snapshot is row 8's.
      return { row: 8, kind: "stop", stop: "updateNeeded" };
  }
}
