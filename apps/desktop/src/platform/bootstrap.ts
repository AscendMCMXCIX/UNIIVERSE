/*
  The desktop's bootstrap: the local database is already open and filled by the sync service, so
  there is nothing to seed. Demo fixtures and the first-run static-data sync are the web server's
  (src/server/bootstrap.ts). Replaces that module in the desktop build.
*/
import type { Db } from "@/server/db/types";
import { getDbHandle, type DbHandle } from "./db-client";

export async function ensureBootstrapped(): Promise<DbHandle> {
  return getDbHandle();
}

export function demoFullRoster(): boolean {
  return false;
}

export function demoWideChampion(): boolean {
  return false;
}

export function demoNewSeason(): boolean {
  return false;
}

export async function getAppDb(): Promise<Db> {
  return (await getDbHandle()).db;
}
