/*
  The recovery log: what the local copy's recovery remembers between starts (copy-lifecycle.ts), in
  localStorage under "uniiverse.copy.recovery", outside the copy, so a deleted or damaged copy
  cannot take it with it:
    - rebuilds: when each rebuild began, the member's Repairs included, for the limit: once two
      began in the last 24 hours, a start no longer replaces the copy by itself (copy-lifecycle.ts,
      MAX_AUTO_REBUILDS_24H), while a Repair still goes past the limit and counts in its turn. A
      rebuild is written before its deletion starts, so one cut short still counts;
    - damaged: the copy that met damage while the app ran (a runtime message), which the next start
      rebuilds;
    - repair: the copy the member asked to repair (Repair), which the next start rebuilds past the
      limits, still after the control check.
  Text that is not a log reads as an empty one, and rebuilds older than 24 hours are dropped as it is
  read. It is advice, not state: if the origin loses it, or its storage refuses, the limit starts
  again from zero, which is accepted.
*/

export const RECOVERY_KEY = "uniiverse.copy.recovery";

/** The window over which rebuilds are counted, Repairs included (ms). */
export const RECOVERY_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface RecoveryLog {
  /** When each rebuild of the last 24 hours began (ms since the epoch), oldest first. */
  rebuilds: number[];
  /** Damage met while the app ran, in this copy. */
  damaged?: { copyId: string; code?: string };
  /** The member asked to repair this copy. */
  repair?: { copyId: string };
}

/** What the log needs of localStorage. */
export interface LogStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const copyMark = (value: unknown): { copyId: string } | undefined => (isObject(value) && typeof value.copyId === "string" && value.copyId !== "" ? { copyId: value.copyId } : undefined);

/** The log in this text, as of `now`: anything unreadable is left out, and rebuilds older than 24 hours are dropped. */
export function parseLog(text: string | null, now: number): RecoveryLog {
  let value: unknown = null;
  try {
    value = text === null ? null : JSON.parse(text);
  } catch {
    value = null;
  }
  if (!isObject(value)) return { rebuilds: [] };
  const rebuilds = Array.isArray(value.rebuilds) ? value.rebuilds.filter((at): at is number => typeof at === "number" && Number.isFinite(at) && at <= now && now - at < RECOVERY_WINDOW_MS).sort((a, b) => a - b) : [];
  const log: RecoveryLog = { rebuilds };
  const damaged = copyMark(value.damaged);
  if (damaged) {
    const code = (value.damaged as Record<string, unknown>).code;
    log.damaged = typeof code === "string" && code !== "" ? { ...damaged, code } : damaged;
  }
  const repair = copyMark(value.repair);
  if (repair) log.repair = repair;
  return log;
}

export interface RecoveryLogStore {
  /** The log as stored now. */
  read(): RecoveryLog;
  /** Counts a rebuild beginning now. */
  recordRebuild(): void;
  /** Damage met while the app ran in this copy: the next start rebuilds it. */
  markDamaged(copyId: string, code?: string): void;
  /** The member's Repair for this copy: the next start rebuilds it past the limits. */
  requestRepair(copyId: string): void;
  /** Takes the repair request: this start acts on it. */
  clearRepair(): void;
  /** Drops the marks that name a copy other than this one, which opened or was just made. */
  keepMarksFor(copyId: string): void;
}

/** The log in this storage (localStorage in the window), as of the clock given. */
export function recoveryLog(storage: LogStorage, now: () => number = Date.now): RecoveryLogStore {
  const read = (): RecoveryLog => {
    try {
      return parseLog(storage.getItem(RECOVERY_KEY), now());
    } catch {
      return { rebuilds: [] };
    }
  };
  const write = (log: RecoveryLog) => {
    try {
      storage.setItem(RECOVERY_KEY, JSON.stringify(log));
    } catch {
      // A storage that refuses only loses the advice: the limit starts again from zero.
    }
  };
  const without = (log: RecoveryLog, key: "damaged" | "repair"): RecoveryLog => {
    const { [key]: _dropped, ...rest } = log;
    return rest;
  };
  return {
    read,
    recordRebuild: () => {
      const log = read();
      write({ ...log, rebuilds: [...log.rebuilds, now()] });
    },
    markDamaged: (copyId, code) => write({ ...read(), damaged: code ? { copyId, code } : { copyId } }),
    requestRepair: (copyId) => write({ ...read(), repair: { copyId } }),
    clearRepair: () => write(without(read(), "repair")),
    keepMarksFor: (copyId) => {
      let log = read();
      if (log.damaged && log.damaged.copyId !== copyId) log = without(log, "damaged");
      if (log.repair && log.repair.copyId !== copyId) log = without(log, "repair");
      write(log);
    },
  };
}
