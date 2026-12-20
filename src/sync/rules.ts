import { sql, type SQL } from "drizzle-orm";
import { holds, isPlayerSet, members, type AudienceSets, type IdSet } from "./audience";
import { EPOCH, type ColumnRule, type Fallback, type FallbackValue, type TableRule } from "./catalogue";

/*
  The catalogue's rules as both sides apply them (docs/2.0/design/phase-9/catalogue-privacy.md §3.3).

  - Row rules are SQL, built here once over the row (alias t) and bound to the sets as parameters:
    the server's snapshot and pull filters and the device's DELETE … WHERE NOT (rule) are the same
    text, on PostgreSQL and on PGlite.
  - Column rules are applied to each row by redactRow (redact.ts): by the server after it reads, by
    the device again before it writes.
  - For rows the device already holds, columnEnforcement turns each column rule into one guarded
    statement, which gives what redactRow gives for the same sets; the multikill rates' reduction is
    the exception, read, reduced and written back by the device (jsReduced).

  Every table in the SQL is qualified with `public.`. The only values that are not parameters are the
  catalogue's own constants (its filters and fallbacks); no key material is ever part of the SQL: the
  stand-ins are made in the server process (src/server/sync/stand-in.ts).
*/

/** A stand-in's form: "~1." and 22 base64url characters (src/server/sync/stand-in.ts). */
export const STAND_IN_FORM = /^~1\.[A-Za-z0-9_-]{22}$/;
/** The same form for PostgreSQL's `~` operator. */
const STAND_IN_PATTERN = "^~1\\.[A-Za-z0-9_-]{22}$";

/** Whether the device may store this PUUID-bearing value: a stand-in, "" (an erased participant) or NULL. */
export function isStandInValue(value: unknown): boolean {
  return value === null || value === undefined || value === "" || (typeof value === "string" && STAND_IN_FORM.test(value));
}

/** A column's rule; undefined for a column the catalogue does not know, which is never sent. */
export function columnRule(rule: TableRule, column: string): ColumnRule | undefined {
  return Object.prototype.hasOwnProperty.call(rule.columns, column) ? rule.columns[column] : undefined;
}

/** The columns never selected or sent. */
export function neverColumns(rule: TableRule): string[] {
  return Object.entries(rule.columns)
    .filter(([, r]) => r.kind === "never")
    .map(([c]) => c);
}

/** Of these columns, in their order, those the table sends to someone: a rule that is not `never`. */
export function sentColumns(rule: TableRule, columns: readonly string[]): string[] {
  return columns.filter((c) => {
    const r = columnRule(rule, c);
    return r !== undefined && r.kind !== "never";
  });
}

/** The columns that hold PUUIDs, as values or inside JSON. */
export function standInColumns(rule: TableRule): string[] {
  return Object.entries(rule.columns)
    .filter(([, r]) => r.kind === "standIn")
    .map(([c]) => c);
}

/** The columns the device enforces by reading the row and applying redactRow (catalogue §3.4, W5): the multikill rates. */
export function jsReduced(rule: TableRule): string[] {
  return Object.entries(rule.columns)
    .filter(([, r]) => r.kind === "reduce" && r.fn === "multikillRates")
    .map(([c]) => c);
}

/**
 * Whose a row is, for change capture and growth reads: the player or Riot account column the row
 * rule's sets are tested on; null for rows every holder of the table gets (team-wide rows).
 */
export function rowOwner(rule: TableRule): { kind: "player" | "account"; column: string } | null {
  const sets = rule.rows.sets;
  if (!sets?.length) return null;
  const kinds = new Set(sets.map((s) => (isPlayerSet(s) ? "player" : "account")));
  if (kinds.size !== 1) throw new Error(`sync catalogue: ${rule.table}'s row sets mix players and accounts`);
  const kind = [...kinds][0] as "player" | "account";
  const column = rule.ids?.[kind];
  if (!column) throw new Error(`sync catalogue: ${rule.table} has no ${kind} column for its row sets`);
  return { kind, column };
}

const ident = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const col = (name: string): SQL => sql.raw(`t.${ident(name)}`);
const ids = (values: readonly string[]): SQL => sql`(SELECT jsonb_array_elements_text(${JSON.stringify(values)}::jsonb)::uuid)`;
const or = (parts: SQL[]): SQL => (parts.length ? sql`(${sql.join(parts, sql` OR `)})` : sql`false`);
const and = (parts: SQL[]): SQL => (parts.length ? sql`(${sql.join(parts, sql` AND `)})` : sql`true`);

/**
 * Whether the row's player, account or user is in one of these sets: SQL over alias t, NULL where the
 * column is NULL (callers wrap it in coalesce). "self" tests the player column, or with `by` "user" the
 * user column against the viewer's user id.
 */
function inSets(rule: TableRule, sets: AudienceSets, names: readonly IdSet[], by: "player" | "account" | "user"): SQL {
  const parts: SQL[] = [];
  const byKind: Record<"player" | "account", Set<string>> = { player: new Set(), account: new Set() };
  for (const name of names) {
    if (name === "self" && by === "user") {
      const user = rule.ids?.user;
      if (!user) throw new Error(`sync catalogue: ${rule.table} has no user column`);
      parts.push(sql`${col(user)} = ${sets.userId}::uuid`);
      continue;
    }
    for (const id of members(sets, name)) byKind[isPlayerSet(name) ? "player" : "account"].add(id);
  }
  for (const kind of ["player", "account"] as const) {
    const wanted = names.filter((n) => !(n === "self" && by === "user")).some((n) => (isPlayerSet(n) ? "player" : "account") === kind);
    if (!wanted) continue;
    const column = rule.ids?.[kind];
    if (!column) throw new Error(`sync catalogue: ${rule.table} has no ${kind} column`);
    if (byKind[kind].size) parts.push(sql`${col(column)} IN ${ids([...byKind[kind]].sort())}`);
  }
  return or(parts);
}

/** Games two players of these played together: account_matches rows with a champion, of player accounts (catalogue §3.4, team_bookmarks). */
function together(match: string, players: readonly string[]): SQL {
  if (!players.length) return sql`false`;
  return sql`EXISTS (SELECT 1 FROM public.account_matches am JOIN public.riot_accounts ra ON ra.id = am.account_id WHERE am.match_id = ${col(match)} AND am.champion_id IS NOT NULL AND ra.owner_type = 'player' AND ra.player_id IN ${ids([...players].sort())} GROUP BY am.match_id HAVING count(DISTINCT ra.player_id) >= 2)`;
}

/**
 * The row rule for this viewer: SQL over the row (alias t), never NULL. Without sets (no scope)
 * nothing is held. The retention window is added by the retention rules (PLAN-phase9 9d).
 */
export function rowCondition(rule: TableRule, sets: AudienceSets | null): SQL {
  const rows = rule.rows;
  if (!sets || !holds(sets, rows.viewers)) return sql`false`;
  const parts: SQL[] = [];
  if (rows.filter) parts.push(sql.raw(`(${rows.filter})`));
  for (const gate of rows.gates ?? []) if (!holds(sets, gate.viewers)) parts.push(sql.raw(`NOT (${gate.where})`));
  if (rows.sets && !(rows.all && holds(sets, rows.all))) {
    const owners = [inSets(rule, sets, rows.sets, "player")];
    if (rows.together) owners.push(together(rows.together.match, members(sets, rows.together.members)));
    parts.push(or(owners));
  }
  return sql`coalesce(${and(parts)}, false)`;
}

/** A catalogue constant as SQL text: the copy's column type gives it its type. */
function literal(value: FallbackValue): SQL {
  if (Array.isArray(value)) return sql.raw("'[]'");
  if (typeof value === "string") return sql.raw(`'${value.replace(/'/g, "''")}'`);
  if (typeof value === "number" && Number.isInteger(value)) return sql.raw(String(value));
  if (typeof value === "boolean") return sql.raw(value ? "true" : "false");
  throw new Error(`sync catalogue: no SQL form for the fallback ${JSON.stringify(value)}`);
}

/** A fallback as SQL over the row (alias t): what redactRow's fallback gives for the stored value. */
function fallbackSql(fallback: Fallback | undefined, column: string): SQL {
  if (!fallback || "null" in fallback) return sql`NULL`;
  if ("literal" in fallback) return literal(fallback.literal);
  if ("uniqueText" in fallback) return sql`(${literal(fallback.uniqueText)} || ${col("id")}::text)`;
  // Typed here: a CASE of untyped constants would be text.
  return sql`(CASE WHEN ${col(column)} IS NULL THEN NULL ELSE ${literal(EPOCH)}::timestamptz END)`;
}

/** players.social_links as everyone but the member sees them: the links shown publicly (domain/social-links isShownPublicly), NULL when none is. */
const PUBLIC_LINKS = sql.raw(
  `(SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(CASE WHEN jsonb_typeof(t.social_links) = 'object' THEN t.social_links END) AS e WHERE jsonb_typeof(e.value) = 'object' AND (e.value -> 'public' = 'true'::jsonb OR e.value ->> 'show' = 'public'))`,
);

const update = (rule: TableRule, column: string, value: SQL, where: SQL): SQL =>
  sql`UPDATE ${sql.raw(`public.${ident(rule.table)}`)} AS t SET ${sql.raw(ident(column))} = ${value} WHERE ${where} AND ${col(column)} IS DISTINCT FROM ${value}`;
const outside = (rule: TableRule, sets: AudienceSets, names: readonly IdSet[], by: "player" | "account" | "user"): SQL => sql`NOT coalesce(${inSets(rule, sets, names, by)}, false)`;
const remove = (rule: TableRule, where: SQL): SQL => sql`DELETE FROM ${sql.raw(`public.${ident(rule.table)}`)} AS t WHERE ${where}`;

/** A PUUID-bearing text that is not a stand-in, "" or NULL. */
const notStandIn = (value: SQL): SQL => sql`(${value} IS NOT NULL AND NOT (${value} = '' OR ${value} ~ ${sql.raw(`'${STAND_IN_PATTERN}'`)}))`;

/** The stand-in check of one column: what the device must hold, as SQL over alias t that is true for a value it may not hold. */
function standInViolation(column: string, path: string | undefined): SQL {
  const c = col(column);
  if (!path) return notStandIn(c);
  if (path === "$[*].puuid") {
    const puuid = sql.raw("(e.v -> 'puuid')");
    return sql`(${c} IS NOT NULL AND (jsonb_typeof(${c}) <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements(${c}) AS e(v) WHERE jsonb_typeof(e.v) = 'object' AND ${puuid} IS NOT NULL AND NOT (jsonb_typeof(${puuid}) = 'null' OR (jsonb_typeof(${puuid}) = 'string' AND NOT ${notStandIn(sql.raw("(e.v ->> 'puuid')"))})))))`;
  }
  if (path === "$.p.keyvalue().key") {
    const p = sql`(${c} -> 'p')`;
    return sql`(${c} IS NOT NULL AND (jsonb_typeof(${c}) <> 'object' OR (${p} IS NOT NULL AND (jsonb_typeof(${p}) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(${p}) AS k(v) WHERE ${notStandIn(sql.raw("k.v"))})))))`;
  }
  throw new Error(`sync catalogue: no stand-in check for the path ${path}`);
}

/**
 * What the device runs over the rows it holds, after the row rule's DELETE, so that every held row
 * equals what redactRow would give it for these sets: one guarded UPDATE per column rule that can
 * withhold a value, and the stand-in checks (a row whose key or JSON holds a value that is not a
 * stand-in is deleted whole; a single PUUID column is set to NULL). Idempotent: a second run changes
 * nothing. The columns of jsReduced(rule) are left to the caller.
 */
export function columnEnforcement(rule: TableRule, sets: AudienceSets): SQL[] {
  const out: SQL[] = [];
  for (const [column, r] of Object.entries(rule.columns)) {
    switch (r.kind) {
      case "send":
        break;
      case "never":
        out.push(update(rule, column, fallbackSql(r.fallback, column), sql`true`));
        break;
      case "to":
        out.push(update(rule, column, fallbackSql(r.else, column), outside(rule, sets, r.sets, r.by)));
        break;
      case "standIn":
        if (r.path || rule.key.includes(column)) out.push(remove(rule, standInViolation(column, r.path)));
        else out.push(sql`UPDATE ${sql.raw(`public.${ident(rule.table)}`)} AS t SET ${sql.raw(ident(column))} = NULL WHERE ${standInViolation(column, undefined)}`);
        break;
      case "reduce":
        switch (r.fn) {
          case "historyBackfill":
            out.push(update(rule, column, sql`NULL`, outside(rule, sets, ["L"], "account")));
            break;
          case "setupDone":
            out.push(update(rule, column, fallbackSql({ epochIfSet: true }, column), outside(rule, sets, ["self"], "player")));
            break;
          case "demoMark":
            out.push(update(rule, column, sql`(CASE WHEN ${col(column)} = 'demo' THEN 'demo' ELSE ${fallbackSql(r.else, column)} END)`, outside(rule, sets, ["L"], "account")));
            break;
          case "publicLinks":
            out.push(update(rule, column, sql`NULL`, outside(rule, sets, ["self", "R", "K", "D"], "player")));
            out.push(update(rule, column, PUBLIC_LINKS, sql`${outside(rule, sets, ["self"], "player")} AND coalesce(${inSets(rule, sets, ["R", "K", "D"], "player")}, false)`));
            break;
          case "multikillRates":
            break;
        }
        break;
    }
  }
  return out;
}
