/*
  The desktop's process-wide database handle, opened once at start-up (src/platform/start.ts) and
  handed to every loader through the web app's own getDbHandle()/getDb(). Replaces
  src/server/db/client.ts.
*/
import type * as Web from "../../../../src/server/db/client";
import type { DbHandle } from "./db-create";
import type * as Self from "./db-client";

let handle: Promise<DbHandle> | null = null;

export function setDbHandle(next: Promise<DbHandle>): void {
  handle = next;
}

export function getDbHandle(): Promise<DbHandle> {
  if (!handle) return Promise.reject(new Error("The local database is not open yet"));
  return handle;
}

export async function getDb() {
  return (await getDbHandle()).db;
}

export type { DbHandle } from "./db-create";

/** The same exports as the web module, checked when the desktop is type-checked. */
type Provides<T extends typeof Web> = T;
export type ProvidesWebExports = Provides<typeof Self>;
