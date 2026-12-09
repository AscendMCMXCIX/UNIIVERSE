import { sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { REPLICATED } from "./catalogue";
import { applyChanges, applySnapshotPage, enforceScope, scopeGrowth } from "./apply";
import type { PullResult, ScopeView, SnapshotPage, StartResult } from "./protocol";

/*
  The client's sync loop (docs/2.0/SYNC.md, "The client"), independent of how it reaches the server:
  the desktop passes a transport over HTTPS, the tests one that calls the server's functions.

    first start, or a resync: empty the copy, read every table the viewer receives (snapshot), then
                              continue from the cursor taken before the snapshot began;
    every pull:               enforce the returned scope (rows that left it go), apply the changes,
                              then read in full whatever the scope gained;
    until the server says there is no more below its horizon.

  Writes are applied in order of reading, so a newer read always lands after an older one.
*/

export interface SyncTransport {
  start(): Promise<StartResult>;
  snapshot(table: string, after: unknown[] | null, owners?: readonly string[]): Promise<SnapshotPage>;
  pull(cursor: string): Promise<PullResult>;
}

export interface SyncState {
  cursor: string;
  scope: ScopeView;
}

export interface SyncStateStore {
  load(): Promise<SyncState | null>;
  save(state: SyncState | null): Promise<void>;
}

export interface SyncReport {
  snapshot: boolean;
  pulls: number;
  upserted: number;
  deleted: number;
  removedByScope: number;
}

async function readTable(db: Db, transport: SyncTransport, table: string, owners?: readonly string[]): Promise<number> {
  let after: unknown[] | null = null;
  let written = 0;
  do {
    const page: SnapshotPage = await transport.snapshot(table, after, owners);
    written += await applySnapshotPage(db, page);
    after = page.next;
  } while (after);
  return written;
}

/** Empties every replicated table of the local copy (before a full snapshot, and at sign-out). */
export async function clearCopy(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL session_replication_role = replica`);
    for (const table of [...REPLICATED].reverse()) await tx.execute(sql.raw(`DELETE FROM "${table.table}"`));
  });
}

/** Brings the local copy up to date with the server, as far as the server's horizon. */
export async function syncNow(db: Db, transport: SyncTransport, store: SyncStateStore, { maxPulls = 50 }: { maxPulls?: number } = {}): Promise<SyncReport> {
  const report: SyncReport = { snapshot: false, pulls: 0, upserted: 0, deleted: 0, removedByScope: 0 };
  let state = await store.load();
  if (!state) {
    const start = await transport.start();
    await clearCopy(db);
    for (const table of start.tables) report.upserted += await readTable(db, transport, table);
    state = { cursor: start.cursor, scope: start.scope };
    report.removedByScope += await enforceScope(db, state.scope);
    await store.save(state);
    report.snapshot = true;
  }
  while (report.pulls < maxPulls) {
    const result = await transport.pull(state.cursor);
    report.pulls += 1;
    if (result.resync) {
      await store.save(null);
      const again = await syncNow(db, transport, store, { maxPulls: maxPulls - report.pulls });
      return { snapshot: true, pulls: report.pulls + again.pulls, upserted: report.upserted + again.upserted, deleted: report.deleted + again.deleted, removedByScope: report.removedByScope + again.removedByScope };
    }
    report.removedByScope += await enforceScope(db, result.scope);
    const applied = await applyChanges(db, result.changes);
    report.upserted += applied.upserted;
    report.deleted += applied.deleted;
    const growth = scopeGrowth(state.scope, result.scope);
    for (const table of growth.tables) report.upserted += await readTable(db, transport, table);
    for (const { table, owners } of growth.owners) report.upserted += await readTable(db, transport, table, owners);
    state = { cursor: result.cursor, scope: result.scope };
    await store.save(state);
    if (!result.more) break;
  }
  return report;
}
