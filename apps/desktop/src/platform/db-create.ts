/*
  The desktop's database: PGlite, the same embedded Postgres the web app uses for its demo and tests,
  with the same schema and migrations (src/server/db/migrator.ts, applied by db-prepare.ts). It never
  connects to a server database: data arrives through the sync service (see docs/2.0/SYNC.md).

  Replaces src/server/db/create.ts in the desktop build. The TLS helpers there belong to server
  connections and are not offered.
*/
import type { PGliteInterface } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/server/db/schema";
import type { Db, DbMode } from "@/server/db/types";
import type * as Web from "../../../../src/server/db/create";
import type * as Self from "./db-create";

export interface DbHandle {
  db: Db;
  mode: DbMode;
  /** Human-readable description for the Settings page. */
  description: string;
  close: () => Promise<void>;
}

export interface CreateDbOptions {
  mode?: DbMode;
  databaseUrl?: string;
  dataDir?: string;
  migrate?: boolean;
}

/**
 * A desktop handle over an opened PGlite client, which prepareLocalDatabase (db-prepare.ts) has
 * readied: migrated, and read-only for everything but the sync's own writes (storing what the
 * server sent).
 */
export async function openDesktopDb(client: PGliteInterface, options: { description?: string } = {}): Promise<DbHandle> {
  const db = drizzle(client as never, { schema }) as unknown as Db;
  return { db, mode: "pglite-file", description: options.description ?? "Local database on this computer (PGlite)", close: () => client.close() };
}

export async function createDb(): Promise<DbHandle> {
  throw new Error("The desktop opens its local database at start-up (src/platform/db-client.ts)");
}

export function sslOption(): undefined {
  return undefined;
}

export function sslConnectionOption(): Record<string, never> {
  return {};
}

export function verifying(): never {
  throw new Error("Server database connections are not available in the UNIIVERSE desktop app");
}

/** The same exports as the web module, checked when the desktop is type-checked. */
type Provides<T extends typeof Web> = T;
export type ProvidesWebExports = Provides<typeof Self>;
