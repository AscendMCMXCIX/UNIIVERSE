import { sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";

/*
  A table's columns as the database lists them: the server sends rows in that order, and the device
  writes only the columns both sides know (docs/2.0/SYNC.md §6). A column the server has and the
  device does not is ignored, which is harmless only while the device stays behind; other
  differences are not (docs/2.0/SYNC.md §14).
*/

/** postgres-js returns the rows; PGlite wraps them in { rows }. */
const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];

/** Read once per database handle. */
const columnCache = new WeakMap<object, Map<string, string[]>>();

export async function tableColumns(db: Db, table: string): Promise<string[]> {
  let tables = columnCache.get(db);
  if (!tables) {
    tables = new Map();
    columnCache.set(db, tables);
  }
  const cached = tables.get(table);
  if (cached) return cached;
  const rows = rowsOf<{ column_name: string }>(
    await db.execute(sql`SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ${table} ORDER BY ordinal_position`),
  );
  const columns = rows.map((r) => r.column_name);
  tables.set(table, columns);
  return columns;
}
