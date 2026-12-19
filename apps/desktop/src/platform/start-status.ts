import type { Session } from "@/server/auth/permissions";
import type { CopyMode } from "./copy-store";
import { readServerFacts, type ServerFacts } from "./server-facts";
import { readSession } from "./session-snapshot";
import type { StartStatus } from "./start-decision";

/*
  Native's session status as the start reads it (8s): what decideStart is given (start-decision.ts),
  the copy's mode, and what the status says besides. It reads strictly and fails closed:
    - a state it does not know, or one without what it needs (a live or ended record without its
      account), is storeError: row 1's stop, with nothing opened and nothing deleted;
    - a live record's snapshot is the web's Session (session-snapshot.ts), null when none is stored,
      "unreadable" when one is stored but does not parse (row 8);
    - the copy's mode (K17; encryption-gate.md §3.11): "disk" only when the status says so; anything
      else, a missing field included, is Memory;
    - a live record is checked when this read was the check (`refresh`) and its answer updated the
      record (`refreshed`): the snapshot is then the server's fresh one (ADR 0022, decision 1);
    - `outdated`: the check's answer was 426 (the update screen);
    - `changed`: a Disk process in which a reading of the drive refused since it started (§5.4),
      with the reason's line: suspended, or any other;
    - `expiresAt`: a live record's end, in ms since the epoch by this PC's clock (K5), for the watch
      while the app is open (session-watch.ts, 8v); null when it is not a positive, finite number.
  Phase 8's later steps add `blocked` (8o) and `restarting` (8p) to native's status; both are read
  here already, as start-decision.ts takes them.
*/

/** What changed mid-session (encryption-gate.md §5.4): the drive's encryption suspended, or no longer confirmed for any other reason. */
export type ProtectionChange = "suspended" | "notConfirmed";

export interface StatusRead {
  status: StartStatus;
  mode: CopyMode;
  /** The server's facts a live record holds; null otherwise. */
  facts: ServerFacts | null;
  /** The check's answer was 426: this version is refused. */
  outdated: boolean;
  /** A Disk process whose reading refused (§5.4); null when nothing changed. */
  changed: ProtectionChange | null;
  /** A live record's end (ms since the epoch, this PC's clock); null otherwise. */
  expiresAt: number | null;
}

const object = (value: unknown): Record<string, unknown> | null => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const id = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);

/** A live record's snapshot: null when none is stored, "unreadable" when the stored one does not parse. */
function snapshotOf(raw: unknown): Session | null | "unreadable" {
  if (raw === null || raw === undefined) return null;
  return readSession(raw) ?? "unreadable";
}

function stateOf(fields: Record<string, unknown>, checking: boolean): StartStatus {
  switch (fields.state) {
    case "none":
      return fields.notice === "accountEnded" ? { state: "none", notice: "accountEnded" } : { state: "none" };
    case "newer":
      return { state: "newer" };
    case "blocked":
      return fields.reason === "dataFolder" ? { state: "blocked", reason: "dataFolder" } : { state: "storeError" };
    case "restarting":
      return { state: "restarting" };
    case "ended": {
      const userId = id(fields.userId);
      return userId === null ? { state: "storeError" } : { state: "ended", userId };
    }
    case "live": {
      const userId = id(fields.userId);
      if (userId === null) return { state: "storeError" };
      return { state: "live", userId, snapshot: snapshotOf(fields.snapshot), checked: checking && fields.refreshed === true };
    }
    default:
      return { state: "storeError" };
  }
}

/** The status as the start reads it; `checking` when it was asked with `refresh` (the check). */
export function readStatus(raw: unknown, { checking }: { checking: boolean }): StatusRead {
  const fields = object(raw);
  if (!fields) return { status: { state: "storeError" }, mode: "memory", facts: null, outdated: false, changed: null, expiresAt: null };
  const status = stateOf(fields, checking);
  const mode: CopyMode = fields.copy === "disk" ? "disk" : "memory";
  return {
    status,
    mode,
    facts: status.state === "live" ? readServerFacts(fields.facts) : null,
    outdated: checking && status.state === "live" && fields.outdated === true,
    changed: mode === "disk" && fields.changed === true ? (fields.reason === "suspended" ? "suspended" : "notConfirmed") : null,
    expiresAt: status.state === "live" && typeof fields.expiresAt === "number" && Number.isFinite(fields.expiresAt) && fields.expiresAt > 0 ? fields.expiresAt : null,
  };
}
