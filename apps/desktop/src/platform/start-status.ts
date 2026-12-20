import type { Session } from "@/server/auth/permissions";
import type { CopyMode } from "./copy-store";
import { PROTECTION_REASONS, RESIDUAL_KINDS, type ProtectionReason, type ResidualKind } from "./device-advice";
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
      while the app is open (session-watch.ts, 8v); null when it is not a positive, finite number;
    - `protection` (8u; encryption-gate.md §3.11, §5.2-5.5): what the status says of the drive's
      protection, for the account menu's line, its panel and the line under the page header
      (protection-state.ts, protection-line.tsx): the mode, the reason (one native names; one it
      does not know is "unknown"; a blocked status's reason names the block, never the drive), the
      drive, whether this start removed a copy, a Disk process's change, and the residual places of
      a known kind.
  Phase 8's later steps add `blocked` (8o; with reason "protection", 8ab) and `restarting` (8p) to
  native's status; both are read here already, as start-decision.ts takes them.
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
  /** What the status says of the drive's protection (8u). */
  protection: ProtectionRead;
}

/** A residual place Windows may write the app's memory to (§2.3), as the page reads it. */
export interface ResidualRead {
  kind: ResidualKind;
  drive: string | null;
}

/** What a status says of the drive's protection (encryption-gate.md §3.11), as the page reads it. */
export interface ProtectionRead {
  /** Where the copy is kept (K17): "disk" only when the status says so. */
  mode: CopyMode;
  /** Why the latest reading did not confirm the drive; null when it did, or when none is given. */
  reason: ProtectionReason | null;
  /** The drive letter the reason concerns, as given; null when none. */
  drive: string | null;
  /** This start removed a copy kept on the drive in Disk mode (§5.3). */
  removed: boolean;
  /** A Disk process whose reading refused since it started (§5.4), by its reason's line; null when nothing changed. */
  changed: ProtectionChange | null;
  /** The residual places that are not confirmed (§2.3, §5.5). */
  residual: readonly ResidualRead[];
}

const object = (value: unknown): Record<string, unknown> | null => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const id = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);

const REASONS: ReadonlySet<string> = new Set<string>(PROTECTION_REASONS);
const RESIDUAL: ReadonlySet<string> = new Set<string>(RESIDUAL_KINDS);

/** The reason a status gives for the drive: one native names, "unknown" for another string, null for none. A blocked status's reason names the block. */
function reasonOf(fields: Record<string, unknown>): ProtectionReason | null {
  if (fields.state === "blocked" || typeof fields.reason !== "string") return null;
  return REASONS.has(fields.reason) ? (fields.reason as ProtectionReason) : "unknown";
}

/** The residual places a status gives: only entries of a known kind with a drive letter or none. */
function residualOf(given: unknown): ResidualRead[] {
  if (!Array.isArray(given)) return [];
  return given.flatMap((entry: unknown): ResidualRead[] => {
    const place = object(entry);
    if (!place || typeof place.kind !== "string" || !RESIDUAL.has(place.kind)) return [];
    if (place.drive !== null && typeof place.drive !== "string") return [];
    return [{ kind: place.kind as ResidualKind, drive: place.drive }];
  });
}

/** A Disk process's change mid-session, by its reason's line (§5.4): suspended, or any other. */
function changeOf(fields: Record<string, unknown>, mode: CopyMode): ProtectionChange | null {
  return mode === "disk" && fields.changed === true ? (fields.reason === "suspended" ? "suspended" : "notConfirmed") : null;
}

/** What a status says of the drive's protection (8u): anything but an object is Memory, with nothing known. */
export function readProtection(raw: unknown): ProtectionRead {
  const fields = object(raw);
  if (!fields) return { mode: "memory", reason: null, drive: null, removed: false, changed: null, residual: [] };
  const mode: CopyMode = fields.copy === "disk" ? "disk" : "memory";
  return {
    mode,
    reason: reasonOf(fields),
    drive: typeof fields.drive === "string" ? fields.drive : null,
    removed: fields.removed === true,
    changed: changeOf(fields, mode),
    residual: residualOf(fields.residual),
  };
}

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
      return fields.reason === "dataFolder" || fields.reason === "protection" ? { state: "blocked", reason: fields.reason } : { state: "storeError" };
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
  const protection = readProtection(raw);
  if (!fields) return { status: { state: "storeError" }, mode: "memory", facts: null, outdated: false, changed: null, expiresAt: null, protection };
  const status = stateOf(fields, checking);
  return {
    status,
    mode: protection.mode,
    facts: status.state === "live" ? readServerFacts(fields.facts) : null,
    outdated: checking && status.state === "live" && fields.outdated === true,
    changed: protection.changed,
    expiresAt: status.state === "live" && typeof fields.expiresAt === "number" && Number.isFinite(fields.expiresAt) && fields.expiresAt > 0 ? fields.expiresAt : null,
    protection,
  };
}
