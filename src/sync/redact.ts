import { isShownPublicly } from "@/domain/social-links";
import { isPlayerSet, memberSet, type AudienceSets, type IdSet } from "./audience";
import { EPOCH, MULTIKILL_RATES_KEY, type Fallback, type ReduceFn, type StandInPath, type TableRule } from "./catalogue";
import { isStandInValue } from "./rules";

/*
  redactRow: a row as one viewer may hold it (docs/2.0/design/phase-9/catalogue-privacy.md §3.3).

  The server applies it to every row it reads, before it sends; the device applies it again to every
  row before it writes, with the scope it holds. Only the catalogue's columns come out: a column it
  does not know is dropped, a `never` column comes out as its fallback (so a new row of the copy gets
  it), and a column the viewer may not hold comes out as its rule's fallback. Applied to its own
  output it changes nothing, and applied with narrower sets to a row redacted with wider ones it gives
  what the narrower sets give the server's row: the device can only remove or blank (invariant 2).

  PUUIDs: the server passes `standIn` (src/server/sync/stand-in.ts), which turns each into its
  stand-in, keeping "" and NULL. The device passes none, and every PUUID-bearing value is checked
  instead: a value that is not a stand-in, "" or NULL is refused. A single PUUID column becomes NULL;
  a key or a JSON value that holds one refuses the whole row (a cached game is refused whole, §3.3).
  The server refuses a row whose JSON does not have the shape its stand-ins are made in.
*/

export type Row = Record<string, unknown>;

export interface RedactContext {
  sets: AudienceSets;
  /** The server's: a raw PUUID's stand-in. Absent on the device, which checks values instead. */
  standIn?: (puuid: string) => string;
  /** The device's: told of each value its stand-in check refused (table, column), for its counts. */
  refused?: (table: string, column: string) => void;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const own = (row: Row, column: string) => Object.prototype.hasOwnProperty.call(row, column);

/**
 * Whether the row's player, account or user is in one of these sets, as rules.ts's inSets says in
 * SQL: player sets on the player column, account sets on the account column, "self" by user on the
 * user column against the viewer's user id.
 */
function inSets(rule: TableRule, sets: AudienceSets, row: Row, names: readonly IdSet[], by: "player" | "account" | "user"): boolean {
  for (const name of names) {
    if (name === "self" && by === "user") {
      const user = rule.ids?.user;
      if (user && row[user] !== null && row[user] !== undefined && String(row[user]) === sets.userId) return true;
      continue;
    }
    const column = isPlayerSet(name) ? rule.ids?.player : rule.ids?.account;
    const id = column ? row[column] : undefined;
    if (id !== null && id !== undefined && memberSet(sets, name).has(String(id))) return true;
  }
  return false;
}

function fallbackValue(fallback: Fallback | undefined, row: Row, value: unknown): unknown {
  if (!fallback || "null" in fallback) return null;
  if ("literal" in fallback) return Array.isArray(fallback.literal) ? [] : fallback.literal;
  if ("uniqueText" in fallback) return row.id === null || row.id === undefined ? null : `${fallback.uniqueText}${String(row.id)}`;
  return value === null || value === undefined ? null : EPOCH;
}

/** A season's history collection without its per-queue positions (catalogue §3.4): what account-status.ts and overview.ts read. */
function backfillSummary(value: unknown): unknown {
  if (!isObject(value)) return null;
  const queues = isObject(value.queues) ? Object.values(value.queues).filter(isObject) : [];
  const offset = queues.reduce((sum, q) => sum + (typeof q.offset === "number" && Number.isFinite(q.offset) ? q.offset : 0), 0);
  const out: Record<string, unknown> = {
    season: value.season ?? null,
    startedAt: value.startedAt ?? null,
    completedAt: value.completedAt ?? null,
    queues: { all: { offset, done: queues.every((q) => q.done === true) } },
  };
  if (own(value, "previous")) out.previous = isObject(value.previous) ? { season: value.previous.season ?? null, completedAt: value.previous.completedAt ?? null, queues: {} } : null;
  return out;
}

/** The links a member shows publicly (domain/social-links isShownPublicly), NULL when none is: rules.ts's PUBLIC_LINKS. */
function publicLinks(value: unknown): unknown {
  if (!isObject(value)) return null;
  const kept = Object.entries(value).filter(([, link]) => isObject(link) && isShownPublicly(link));
  return kept.length ? Object.fromEntries(kept) : null;
}

/** One season's rates: no match counts, and only the `own` entries of players in St. Nothing is added. */
function seasonRates(rates: unknown, stats: ReadonlySet<string>): unknown {
  if (!isObject(rates)) return rates;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rates)) {
    if (key === "matches") continue;
    if (key === "own") {
      if (isObject(value)) out.own = Object.fromEntries(Object.entries(value).filter(([player]) => stats.has(player)));
      continue;
    }
    out[key] = value;
  }
  return out;
}

/** The multikill rates as a stats holder may hold them (catalogue §3.4): no erasure marks, no match counts, `own` within St. */
function multikillRates(value: unknown, stats: ReadonlySet<string>): unknown {
  if (!isObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === "clearedAt" || key === "generation") continue;
    out[key] = key === "seasons" && isObject(entry) ? Object.fromEntries(Object.entries(entry).map(([season, rates]) => [season, seasonRates(rates, stats)])) : entry;
  }
  return out;
}

function reduce(rule: TableRule, column: string, fn: ReduceFn, fallback: Fallback | undefined, row: Row, sets: AudienceSets): unknown {
  const value = row[column];
  switch (fn) {
    case "historyBackfill":
      return inSets(rule, sets, row, ["L"], "account") ? backfillSummary(value) : null;
    case "setupDone":
      return inSets(rule, sets, row, ["self"], "player") ? value : fallbackValue({ epochIfSet: true }, row, value);
    case "demoMark":
      return inSets(rule, sets, row, ["L"], "account") ? value : value === "demo" ? "demo" : fallbackValue(fallback, row, value);
    case "publicLinks":
      if (inSets(rule, sets, row, ["self"], "player")) return value;
      return inSets(rule, sets, row, ["R", "K", "D"], "player") ? publicLinks(value) : null;
    case "multikillRates":
      if (row.key !== MULTIKILL_RATES_KEY) return value;
      return column === "updated_at" ? EPOCH : multikillRates(value, memberSet(sets, "St"));
  }
}

const REFUSED = Symbol("refused");

/** A raw PUUID's stand-in on the server: "" kept, NULL (or anything that is not text) NULL. */
const made = (value: unknown, standIn: (puuid: string) => string): unknown => (typeof value !== "string" ? null : value === "" ? "" : standIn(value));

/** The server's stand-ins inside a JSON value; REFUSED when the value does not have the shape they are made in. */
function madeInJson(value: unknown, path: StandInPath, standIn: (puuid: string) => string): unknown {
  if (value === null || value === undefined) return value;
  if (path === "$[*].puuid") {
    if (!Array.isArray(value)) return REFUSED;
    return value.map((entry) => (isObject(entry) && own(entry, "puuid") ? { ...entry, puuid: made(entry.puuid, standIn) } : entry));
  }
  if (!isObject(value)) return REFUSED;
  if (!own(value, "p")) return value;
  if (!isObject(value.p)) return REFUSED;
  return { ...value, p: Object.fromEntries(Object.entries(value.p).map(([puuid, player]) => [puuid === "" ? "" : standIn(puuid), player])) };
}

/** The device's check of a JSON value: every PUUID in it a stand-in, "" or NULL, in the shape the server makes them (rules.ts standInViolation). */
function checkedJson(value: unknown, path: StandInPath): boolean {
  if (value === null || value === undefined) return true;
  if (path === "$[*].puuid") return Array.isArray(value) && value.every((entry) => !isObject(entry) || !own(entry, "puuid") || isStandInValue(entry.puuid));
  if (!isObject(value)) return false;
  if (!own(value, "p")) return true;
  return isObject(value.p) && Object.keys(value.p).every((puuid) => puuid === "" || isStandInValue(puuid));
}

/**
 * The row as this viewer may hold it, or null when it is refused whole (a stand-in check on the device,
 * a JSON value without its shape on the server). The caller has already applied the row rule.
 */
export function redactRow(rule: TableRule, row: Row, context: RedactContext): Row | null {
  const { sets, standIn } = context;
  const out: Row = {};
  for (const [column, r] of Object.entries(rule.columns)) {
    if (r.kind === "never") {
      out[column] = fallbackValue(r.fallback, row, undefined);
      continue;
    }
    if (!own(row, column)) continue;
    const value = row[column];
    switch (r.kind) {
      case "send":
        out[column] = value;
        break;
      case "to":
        out[column] = inSets(rule, sets, row, r.sets, r.by) ? value : fallbackValue(r.else, row, value);
        break;
      case "reduce":
        out[column] = reduce(rule, column, r.fn, r.else, row, sets);
        break;
      case "standIn": {
        if (standIn) {
          const next = r.path ? madeInJson(value, r.path, standIn) : made(value, standIn);
          if (next === REFUSED) return null;
          out[column] = next;
          break;
        }
        if (r.path ? checkedJson(value, r.path) : isStandInValue(value)) {
          out[column] = value;
          break;
        }
        context.refused?.(rule.table, column);
        if (r.path || rule.key.includes(column)) return null;
        out[column] = null;
        break;
      }
    }
  }
  return out;
}
