/*
  The memory-only prototype (PLAN-phase8 8ac; ADR 0022's decision 6; encryption-gate.md §3.5 and §6),
  in the test flavor only: ?prototype=image or ?prototype=initdb (with ?store=memory) makes the copy
  in memory as a PC whose encryption is not confirmed would, and fills it with the synthetic data at
  production's volume that scripts/make-scale-data.ts writes. scripts/memory-prototype.mjs drives it,
  in Chromium and in the test shell, and hands it the data through the page (__desktopPrototype.feed):
  no network, as the figures say.
    - The database: PGlite in memory, made from the empty-schema image (loadDataDir) or by initdb,
      then prepared with the embedded migrations (src/platform/db-prepare.ts), each timed.
    - The data: the member's first sync, applied as the prototype sync applies it (src/sync/prototype-apply.ts), timed;
      then, on the driver's call, each pull of the hour.
    - The readings: PGlite's own memory (its WebAssembly heap, and its memory file system, whose files
      are the page's typed arrays), the page's JavaScript heap where the browser reports it, PGlite's
      effective WAL and buffer settings, and the rows held.
  The test flavor's copy in memory is made on the page's thread (start-inputs.ts, openMemory), not in
  the copy worker that encryption-gate.md §3.5 gives it, so "the worker's memory" is read as what that
  worker would hold: PGlite's heap and its memory file system.
  The start loads this module only when it is asked for (prototype-hook.ts), so the test flavor's
  first chunk holds none of it.
*/
import { PGlite, type PGliteOptions } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import type { Db } from "@/server/db/types";
import { applyChanges, applySnapshotPage, enforceScope } from "@/sync/prototype-apply";
import type { TableChanges } from "@/sync/protocol";
import type { PrototypeScopeView as ScopeView, SnapshotPage } from "@/sync/prototype-protocol";
import { prepareLocalDatabase } from "../platform/db-prepare";

import type { PrototypeSettings, PrototypeWay } from "./prototype-hook";

/** PGlite's effective settings the prototype reads (lever 1 of 8ac: the WAL sizes and the buffers). */
export const PROTOTYPE_SETTINGS = ["shared_buffers", "min_wal_size", "max_wal_size", "wal_segment_size"] as const;

/**
 * Lever 1 (?settings=lean): smaller buffers and WAL bounds, on PGlite's command line after its own
 * start parameters (never in postgresql.conf, which PGlite's postgresqlconf option replaces whole),
 * and WAL segments of 1 MB, which only initdb sets: so "image" needs an image made with them
 * (scripts/make-scale-data.ts writes both), and refuses one of 16 MB segments (min_wal_size must be at
 * least two segments). The heap cannot start below 128 MiB, the least PGlite's WebAssembly module
 * declares, so nothing sets initialMemory.
 */
export const LEAN = { settings: ["shared_buffers=16MB", "min_wal_size=2MB", "max_wal_size=16MB"], initdb: ["--wal-segsize=1"] } as const;

/** PGlite's options for a way and its settings. */
function pgliteOptions(way: PrototypeWay, image: Blob | null, settings: PrototypeSettings): PGliteOptions {
  const lean: PGliteOptions =
    settings === "lean" ? { startParams: [...PGlite.defaultStartParams, ...LEAN.settings.flatMap((setting) => ["-c", setting])], ...(way === "initdb" ? { initDbStartParams: [...LEAN.initdb] } : {}) } : {};
  return way === "image" ? { loadDataDir: image!, ...lean } : lean;
}

/** What the driver hands the page: the empty-schema image (for "image"), and the member's first sync as scripts/make-scale-data.ts wrote it. */
export interface PrototypeFeed {
  image: Blob | null;
  snapshot: string;
}

/** Milliseconds of each part of the database's making and filling, and what it applied and holds. */
export interface PrototypeTimes {
  createMs: number;
  prepareMs: number;
  loadMs: number;
  applied: number;
  rows: number;
}

/** The parts of Emscripten's file system the readings walk (PGlite's Module.FS). */
export interface MemFs {
  readdir(path: string): string[];
  stat(path: string): { mode: number; size: number };
  isDir(mode: number): boolean;
  lookupPath(path: string): { node: { contents?: { length: number } | null } };
}

/** Bytes under a folder of the memory file system: the files' sizes, and the memory their contents take (MEMFS grows a file's array ahead of its size). */
export interface MemfsUsage {
  files: number;
  bytes: number;
  allocated: number;
  /** pg_wal's part: its segments, which max_wal_size and min_wal_size bound. */
  walBytes: number;
  /** base's part: the databases' own files. */
  baseBytes: number;
}

export function memfsUsage(fs: MemFs, root: string): MemfsUsage {
  const usage: MemfsUsage = { files: 0, bytes: 0, allocated: 0, walBytes: 0, baseBytes: 0 };
  const walk = (path: string, top: string | null) => {
    const stat = fs.stat(path);
    if (fs.isDir(stat.mode)) {
      for (const name of fs.readdir(path)) if (name !== "." && name !== "..") walk(`${path}/${name}`, top ?? name);
      return;
    }
    usage.files += 1;
    usage.bytes += stat.size;
    usage.allocated += fs.lookupPath(path).node.contents?.length ?? 0;
    if (top === "pg_wal") usage.walBytes += stat.size;
    if (top === "base") usage.baseBytes += stat.size;
  };
  walk(root, null);
  return usage;
}

/** PGlite's data folder in its memory file system. */
const pgData = () => (PGlite as unknown as { paths?: { PGDATA?: string } }).paths?.PGDATA ?? "/pglite/data";
const dbOf = (client: PGlite) => drizzle(client as never) as unknown as Db;

/**
 * Makes the prototype's database and fills it: PGlite in memory, from the image or by initdb, with
 * PGlite's defaults or lever 1's settings, the embedded migrations (none to apply on the image, whose
 * schema they made), then the member's first sync, each timed. The database is closed when any part
 * fails.
 */
export async function openPrototype(
  way: PrototypeWay,
  feed: PrototypeFeed,
  settings: PrototypeSettings = "defaults",
): Promise<{ client: PGlite; times: PrototypeTimes; checkMs: number; applied: string[] }> {
  if (way === "image" && !feed.image) throw new Error("the prototype was asked to start from the image, and was given none");
  let client: PGlite | undefined;
  try {
    const t0 = performance.now();
    client = new PGlite(pgliteOptions(way, feed.image, settings));
    await client.waitReady;
    const t1 = performance.now();
    const prepared = await prepareLocalDatabase(client, { sealed: false });
    const t2 = performance.now();
    const { start, pages } = JSON.parse(feed.snapshot) as { start: { scope: ScopeView }; pages: SnapshotPage[] };
    const db = dbOf(client);
    let rows = 0;
    for (const page of pages) rows += await applySnapshotPage(db, page);
    await enforceScope(db, start.scope);
    const t3 = performance.now();
    return { client, times: { createMs: t1 - t0, prepareMs: t2 - t1, loadMs: t3 - t2, applied: prepared.applied.length, rows }, checkMs: prepared.checkMs, applied: prepared.applied };
  } catch (error) {
    await client?.close().catch(() => {});
    throw error;
  }
}

/** Applies one pull of the hour (its changes, then its scope), as the sync applies one; timed. */
export async function applyPull(client: PGlite, text: string): Promise<{ ms: number; upserted: number; deleted: number }> {
  const { changes, scope } = JSON.parse(text) as { changes: TableChanges[]; scope: ScopeView };
  const t0 = performance.now();
  const db = dbOf(client);
  const stats = await applyChanges(db, changes);
  await enforceScope(db, scope);
  return { ms: performance.now() - t0, ...stats };
}

/** The readings at one point: PGlite's memory, the page's heap where reported, the settings and the rows held. */
export async function measure(client: PGlite) {
  const mod = client.Module as unknown as { HEAPU8: Uint8Array; FS: MemFs };
  const settings: Record<string, string | null> = {};
  for (const name of PROTOTYPE_SETTINGS) settings[name] = (await client.query<{ v: string }>("SELECT current_setting($1) AS v", [name])).rows[0]?.v ?? null;
  const [rows] = (
    await client.query<Record<string, number>>(
      `SELECT (SELECT count(*) FROM account_matches)::int AS account_matches, (SELECT count(*) FROM account_mastery)::int AS account_mastery,
        (SELECT count(*) FROM account_champion_history)::int AS account_champion_history, (SELECT count(*) FROM rank_snapshots)::int AS rank_snapshots`,
    )
  ).rows;
  const fs = memfsUsage(mod.FS, pgData());
  const heap = (performance as unknown as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } }).memory;
  return {
    wasmBytes: mod.HEAPU8.byteLength,
    fs,
    // What the copy worker would hold: PGlite's heap and its files.
    pgliteBytes: mod.HEAPU8.byteLength + fs.allocated,
    jsHeap: heap ? { used: heap.usedJSHeapSize, total: heap.totalJSHeapSize } : null,
    settings,
    rows: rows ?? {},
  };
}
