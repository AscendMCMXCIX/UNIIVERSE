import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import { NOT_REPLICATED, REPLICATED, type ReplicatedTable } from "@/server/sync/catalogue";

/*
  The desktop sync's catalogue (src/server/sync/catalogue.ts) against the migrated schema: every
  table is classified once, and what a replicated table declares (its key, its other unique keys,
  the columns it leaves out and the owner its rows follow) is what the database holds. A new
  table, a new unique index or a new NOT NULL column without a default on an omitted column fails
  here until the catalogue is updated, so the desktop copy never drifts from the schema silently.
*/

const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];

interface Column {
  table_name: string;
  column_name: string;
  is_nullable: "YES" | "NO";
  column_default: string | null;
  udt_name: string;
}

interface UniqueIndex {
  table: string;
  name: string;
  primary: boolean;
  /** Each key part as Postgres prints it (a column name, or an expression). */
  parts: string[];
  predicate: string | null;
}

/** Spaces, quotes, parentheses, case and casts to text dropped: "lower($.username)" and Postgres's "lower((username)::text)" compare equal. */
const normalise = (s: string): string =>
  s
    .replaceAll("$.", "")
    .replace(/::text\b/g, "")
    .replace(/["()\s]/g, "")
    .toLowerCase();

describe("the desktop sync catalogue", () => {
  let handle: DbHandle;
  let tables: string[];
  let columns: Column[];
  let uniques: UniqueIndex[];
  let foreignKeys: Array<{ table: string; column: string; target: string; target_column: string }>;

  beforeAll(async () => {
    handle = await testDb();
    const db = handle.db;
    tables = rowsOf<{ table_name: string }>(
      await db.execute(sql`SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY 1`),
    ).map((r) => r.table_name);
    columns = rowsOf<Column>(
      await db.execute(sql`SELECT table_name, column_name, is_nullable, column_default, udt_name FROM information_schema.columns WHERE table_schema = current_schema() ORDER BY table_name, ordinal_position`),
    );
    const indexes = rowsOf<{ table: string; name: string; primary: boolean; n: number; predicate: string | null; oid: number }>(
      await db.execute(sql`
        SELECT c.relname AS table, i.relname AS name, x.indisprimary AS primary, x.indnkeyatts::int AS n,
               pg_get_expr(x.indpred, x.indrelid, true) AS predicate, x.indexrelid::int AS oid
        FROM pg_index x
        JOIN pg_class i ON i.oid = x.indexrelid
        JOIN pg_class c ON c.oid = x.indrelid
        JOIN pg_namespace s ON s.oid = c.relnamespace
        WHERE x.indisunique AND s.nspname = current_schema()
        ORDER BY 1, 2`),
    );
    uniques = [];
    for (const index of indexes) {
      const parts: string[] = [];
      for (let k = 1; k <= index.n; k++) {
        const [part] = rowsOf<{ def: string }>(await db.execute(sql`SELECT pg_get_indexdef(${index.oid}::oid, ${k}::int, true) AS def`));
        parts.push(part!.def);
      }
      uniques.push({ table: index.table, name: index.name, primary: index.primary, parts, predicate: index.predicate });
    }
    foreignKeys = rowsOf<{ table: string; column: string; target: string; target_column: string }>(
      await db.execute(sql`
        SELECT c.relname AS table, a.attname AS column, t.relname AS target, ta.attname AS target_column
        FROM pg_constraint k
        JOIN pg_class c ON c.oid = k.conrelid
        JOIN pg_class t ON t.oid = k.confrelid
        JOIN pg_namespace s ON s.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
        JOIN pg_attribute ta ON ta.attrelid = k.confrelid AND ta.attnum = k.confkey[1]
        WHERE k.contype = 'f' AND array_length(k.conkey, 1) = 1 AND s.nspname = current_schema()`),
    );
  });
  afterAll(async () => {
    await handle?.close();
  });

  const columnsOf = (table: string) => columns.filter((c) => c.table_name === table);

  it("classifies every table of the schema exactly once", () => {
    const replicated = REPLICATED.map((t) => t.table);
    expect(new Set(replicated).size, "a table listed twice in REPLICATED").toBe(replicated.length);
    expect(replicated.filter((t) => t in NOT_REPLICATED), "replicated and not replicated at once").toEqual([]);
    const classified = new Set([...replicated, ...Object.keys(NOT_REPLICATED)]);
    // sync_log is the change log itself (created by the sync's own migration, never replicated).
    expect(tables.filter((t) => t !== "sync_log" && !classified.has(t)), "tables without a decision").toEqual([]);
    expect([...classified].filter((t) => !tables.includes(t)), "entries for tables that do not exist").toEqual([]);
  });

  it("names columns that exist, for every key, omission, redaction, owner and retention", () => {
    for (const table of REPLICATED) {
      const names = new Set(columnsOf(table.table).map((c) => c.column_name));
      const named = [
        ...table.key,
        ...(table.omit ?? []),
        ...(table.statsOnly ?? []),
        ...(table.retention ? [table.retention.column] : []),
        ...(table.audience.kind === "player" ? [table.audience.owner.column] : []),
        ...(table.unique ?? []).flatMap((u) => u.columns.filter((c) => !c.includes("$."))),
      ];
      expect(named.filter((c) => !names.has(c)), `${table.table}: unknown columns`).toEqual([]);
    }
  });

  it("uses each table's primary key, or a unique key where it has none", () => {
    for (const table of REPLICATED) {
      const own = uniques.filter((u) => u.table === table.table);
      const primary = own.find((u) => u.primary);
      const key = (u: UniqueIndex) => [...u.parts].map(normalise).sort().join(",");
      const declared = [...table.key].map(normalise).sort().join(",");
      if (primary) expect(key(primary), `${table.table}: the key is not the primary key`).toBe(declared);
      else expect(own.some((u) => !u.predicate && key(u) === declared), `${table.table}: no unique index on its key`).toBe(true);
    }
  });

  it("declares every other unique index, so a stale local row never blocks a newer one", () => {
    const mismatched: Array<{ table: string; declared: string[]; actual: string[] }> = [];
    for (const table of REPLICATED) {
      const declaredKey = [...table.key].map(normalise).sort().join(",");
      const actual = uniques
        .filter((u) => u.table === table.table && !u.primary)
        .filter((u) => u.predicate || [...u.parts].map(normalise).sort().join(",") !== declaredKey)
        .map((u) => `${u.parts.map(normalise).join(",")}${u.predicate ? ` WHERE ${normalise(u.predicate)}` : ""}`)
        .sort();
      const declared = (table.unique ?? []).map((u) => `${u.columns.map(normalise).join(",")}${u.where ? ` WHERE ${normalise(u.where)}` : ""}`).sort();
      if (JSON.stringify(declared) !== JSON.stringify(actual)) mismatched.push({ table: table.table, declared, actual });
    }
    expect(mismatched).toEqual([]);
  });

  it("omits only columns a row can be written without, and every column that looks like a secret", () => {
    const unwritable: string[] = [];
    const sent: string[] = [];
    for (const table of REPLICATED) {
      const own = columnsOf(table.table);
      for (const name of table.omit ?? []) {
        const column = own.find((c) => c.column_name === name)!;
        if ((column.is_nullable === "NO" && column.column_default === null) || table.key.includes(name)) unwritable.push(`${table.table}.${name}`);
      }
      for (const c of own) if (/password|secret|token|hash|api_?key/i.test(c.column_name) && !(table.omit ?? []).includes(c.column_name)) sent.push(`${table.table}.${c.column_name}`);
    }
    expect(unwritable, "omitted columns that are NOT NULL without a default, or part of the key").toEqual([]);
    expect(sent, "secret-looking columns sent").toEqual([]);
  });

  it("follows owners through the foreign keys the rows really have", () => {
    for (const table of REPLICATED) {
      if (table.audience.kind !== "player") continue;
      const { owner } = table.audience;
      if (table.table === "players") {
        expect(owner, "players own themselves").toEqual({ kind: "player", column: "id" });
        continue;
      }
      const target = owner.kind === "player" ? "players" : "riot_accounts";
      const fk = foreignKeys.find((k) => k.table === table.table && k.column === owner.column);
      expect(fk, `${table.table}.${owner.column} has no foreign key`).toBeDefined();
      expect([fk!.target, fk!.target_column], `${table.table}.${owner.column} references`).toEqual([target, "id"]);
    }
  });

  it("redacts only on tables whose rows have a player owner", () => {
    const check = (table: ReplicatedTable) => !table.statsOnly?.length || (table.audience.kind === "player" && table.audience.owner.kind === "player");
    expect(REPLICATED.filter((t) => !check(t)).map((t) => t.table)).toEqual([]);
  });

  it("lists parents before children, as the applier writes them", () => {
    const order = new Map(REPLICATED.map((t, i) => [t.table, i]));
    const late = foreignKeys
      .filter((k) => order.has(k.table) && order.has(k.target) && k.table !== k.target)
      .filter((k) => order.get(k.target)! > order.get(k.table)!)
      .map((k) => `${k.table}.${k.column} -> ${k.target}`);
    expect(late).toEqual([]);
  });
});
