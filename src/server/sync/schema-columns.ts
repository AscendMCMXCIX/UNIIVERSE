import { getTableColumns, getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import * as schema from "@/server/db/schema";
import type { Db } from "@/server/db/types";
import { storedTable } from "@/sync/catalogue";
import { tableColumns } from "@/sync/columns";
import { sentColumns } from "@/sync/rules";

/*
  The columns the server sends (docs/2.0/design/phase-9/catalogue-privacy.md §3.3, "Build-known
  columns"; invariant 3): only those its compiled schema lists (src/server/db/schema), that the
  database it reads has, and that the catalogue sends to someone. A column added to the database by a
  newer migration than this build is never sent; nor is one this build has that the database lacks,
  nor one without a rule, nor a `never` one, so the change log's projection (capture.ts) and the
  answers never read or serialise it (brand_assets.data among them).
*/

const COMPILED: ReadonlyMap<string, readonly string[]> = new Map(
  (Object.values(schema) as unknown[])
    .filter((value): value is PgTable => is(value, PgTable))
    .map((table) => [getTableName(table), Object.values(getTableColumns(table)).map((column) => column.name)]),
);

/** A table's columns as this build's schema names them in the database, in the schema's order. */
export function compiledColumns(table: string): readonly string[] {
  return COMPILED.get(table) ?? [];
}

/** The compiled columns a device may receive: those with a rule other than `never`. Empty for a table the device does not store. */
export function projectedColumns(table: string): string[] {
  const rule = storedTable(table);
  return rule ? sentColumns(rule, compiledColumns(table)) : [];
}

/** projectedColumns, less any the database it reads lacks: what an answer selects and sends. */
export async function schemaColumns(db: Db, table: string): Promise<string[]> {
  const live = new Set(await tableColumns(db, table));
  return projectedColumns(table).filter((column) => live.has(column));
}
