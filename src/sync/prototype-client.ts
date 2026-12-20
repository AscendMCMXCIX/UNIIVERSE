import { sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { REPLICATED, replicatedTable } from "./prototype-catalogue";
import { applyChanges, applySnapshotPage, copyWrite, enforceScope, heldScope, NOTHING_HELD, scopeGrowth } from "./prototype-apply";
import type { PrototypeScopeView as ScopeView, PullResult, SnapshotPage, StartResult } from "./prototype-protocol";

/*
  The phase 6 prototype's sync loop, kept as it was only for tests/db/sync-protocol.test.ts until 9m
  ports that suite (prototype-apply.ts says why). The device's runner core is client.ts.

  The client's sync loop (docs/2.0/SYNC.md, "The client"), independent of how it reaches the server:
  the desktop passes a transport over HTTPS, the tests one that calls the server's functions.

    first start, or a resync: empty the copy, read every table the viewer receives (snapshot), then
                              continue from the cursor taken before the snapshot began;
    every pull:               enforce the returned scope (rows that left it go), apply the changes,
                              then read in full whatever the scope gained;
    until the server says there is no more below its horizon, or after maxPulls pulls (the report
    says which: `complete`).

  Writes are applied in order of reading, so a newer read always lands after an older one.

  The saved scope never claims more than the copy holds in full: each pull reads in full whatever
  the server's scope holds beyond it. Each write commits on its own, so a run can stop between any
  two of them (the app closes, the connection drops), and the scope can change while a run reads:
    - before the copy is narrowed to a pull's scope, the saved scope is narrowed with it
      (heldScope), so what a stopped run removed is read again in full when it returns;
    - a read counts only if every page was filtered by the scope it was read for (the page's
      digest); otherwise the saved scope leaves it out, and the next pull reads it again.
  One run at a time per copy (the store's `exclusive`): two runs at once could each save a scope
  whose rows the other removed.
*/

export interface SyncTransport {
  start(): Promise<StartResult>;
  snapshot(table: string, after: unknown[] | null, owners?: readonly string[]): Promise<SnapshotPage>;
  pull(cursor: string): Promise<PullResult>;
}

export interface SyncState {
  cursor: string;
  /** What the copy holds in full: a scope the server sent, or the part of one the copy still holds. */
  scope: ScopeView;
}

export interface SyncStateStore {
  load(): Promise<SyncState | null>;
  save(state: SyncState | null): Promise<void>;
  /**
   * Runs `run` while no other sync of this copy runs. The desktop's lock must hold across its
   * windows, which share one copy (navigator.locks, as the database worker's own election does);
   * the tests chain the runs.
   */
  exclusive<T>(run: () => Promise<T>): Promise<T>;
}

export interface SyncReport {
  snapshot: boolean;
  pulls: number;
  upserted: number;
  deleted: number;
  removedByScope: number;
  /** The last pull said there was no more below the server's horizon: the copy had caught up then. False when the run stopped at maxPulls. */
  complete: boolean;
  /** The cursor the copy has reached, as saved. */
  cursor: string;
}

/** Reads a table, or some owners' rows of it, in full. Whole when every page was filtered by the scope `digest` names. */
async function readTable(db: Db, transport: SyncTransport, table: string, digest: string, owners?: readonly string[]): Promise<{ written: number; whole: boolean }> {
  let after: unknown[] | null = null;
  let written = 0;
  let whole = true;
  do {
    const page: SnapshotPage = await transport.snapshot(table, after, owners);
    written += await applySnapshotPage(db, page);
    if (page.digest !== digest) whole = false;
    after = page.next;
  } while (after);
  return { written, whole };
}

/** Empties every replicated table of the local copy before a full snapshot. Not for sign-out: SQL deletes leave the values in PGlite's files, so sign-out is to delete the copy's folder (ADR 0019, D4). */
export async function clearCopy(db: Db): Promise<void> {
  await copyWrite(db, async (tx) => {
    for (const table of [...REPLICATED].reverse()) await tx.execute(sql.raw(`DELETE FROM "${table.table}"`));
  });
}

/** Brings the local copy up to date with the server, as far as the server's horizon or `maxPulls` pulls. */
export async function syncNow(db: Db, transport: SyncTransport, store: SyncStateStore, { maxPulls = 50 }: { maxPulls?: number } = {}): Promise<SyncReport> {
  return store.exclusive(() => run(db, transport, store, maxPulls));
}

/** One run, holding the copy (syncNow): a resync starts again within it. */
async function run(db: Db, transport: SyncTransport, store: SyncStateStore, maxPulls: number): Promise<SyncReport> {
  let state = await store.load();
  const report: SyncReport = { snapshot: false, pulls: 0, upserted: 0, deleted: 0, removedByScope: 0, complete: false, cursor: state?.cursor ?? "" };
  if (!state) {
    const start = await transport.start();
    await clearCopy(db);
    let whole = true;
    // A table this client does not know is a newer server's: nothing in this version reads it.
    for (const table of start.tables.filter((name) => replicatedTable(name))) {
      const read = await readTable(db, transport, table, start.scope.digest);
      report.upserted += read.written;
      whole &&= read.whole;
    }
    report.removedByScope += await enforceScope(db, start.scope);
    // Read partly under another scope, the snapshot holds nothing that depends on the viewer for certain: the next pull reads it again.
    state = { cursor: start.cursor, scope: whole ? start.scope : NOTHING_HELD };
    await store.save(state);
    report.snapshot = true;
  }
  while (report.pulls < maxPulls) {
    const result = await transport.pull(state.cursor);
    report.pulls += 1;
    if (result.resync) {
      await store.save(null);
      // At least one pull after the snapshot: it continues from the cursor taken before the snapshot was read.
      const again = await run(db, transport, store, Math.max(1, maxPulls - report.pulls));
      return { ...again, snapshot: true, pulls: report.pulls + again.pulls, upserted: report.upserted + again.upserted, deleted: report.deleted + again.deleted, removedByScope: report.removedByScope + again.removedByScope };
    }
    // Saved before the copy is narrowed: if the run stops after that, whatever left the scope is read again in full when it returns.
    const held = heldScope(state.scope, result.scope);
    if (held !== state.scope) {
      state = { cursor: state.cursor, scope: held };
      await store.save(state);
    }
    report.removedByScope += await enforceScope(db, result.scope);
    const applied = await applyChanges(db, result.changes);
    report.upserted += applied.upserted;
    report.deleted += applied.deleted;
    const growth = scopeGrowth(state.scope, result.scope);
    let whole = true;
    for (const table of growth.tables) {
      const read = await readTable(db, transport, table, result.scope.digest);
      report.upserted += read.written;
      whole &&= read.whole;
    }
    for (const { table, owners } of growth.owners) {
      const read = await readTable(db, transport, table, result.scope.digest, owners);
      report.upserted += read.written;
      whole &&= read.whole;
    }
    state = { cursor: result.cursor, scope: whole ? result.scope : state.scope };
    await store.save(state);
    if (!result.more) {
      report.complete = true;
      break;
    }
  }
  report.cursor = state.cursor;
  return report;
}
