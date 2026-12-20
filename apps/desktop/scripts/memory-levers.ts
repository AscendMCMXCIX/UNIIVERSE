/**
 * Lever 1 of the memory-only prototype (PLAN-phase8 8ac: "PGlite's settings (the WAL sizes and
 * buffers)"), measured in Node: the database the prototype makes (the empty-schema image, the
 * embedded migrations, the member's first sync and the hour's 20 pulls, all from pnpm memory-data),
 * with PGlite's defaults and with smaller settings, each in a Node process of its own. For each: the
 * time to make, prepare and fill the database, PGlite's WebAssembly heap, its memory file system, the
 * resident memory the database added to the process, and PGlite's effective settings, after the first
 * sync and after the pulls. The settings go on PGlite's command line (PGlite.defaultStartParams and
 * -c), never into postgresql.conf, which PGlite's own postgresqlconf option would replace whole; the
 * WAL's segment size is initdb's (--wal-segsize), so lever 1 starts from the image pnpm memory-data
 * made with it (empty-schema-wal1.tar.gz), as the prototype's ?settings=lean does (LEAN).
 * The heap cannot start below 128 MiB: PGlite's WebAssembly module declares 2048 pages as its least
 * memory, and refuses a smaller initialMemory (LinkError), so no variant tries one.
 * It prints counts, sizes and settings only, each figure labelled "local: synthetic data, no network, no
 * cold start".
 *
 *   pnpm --dir apps/desktop memory-data
 *   pnpm --dir apps/desktop exec tsx scripts/memory-levers.ts
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LEAN } from "../src/testing/memory-prototype";
import { LABEL, summary } from "./memory-prototype-plan.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const DATA = join(root, "test-data");
const MB = 1048576;
/** Runs of each variant. */
const RUNS = 3;

interface Variant {
  name: string;
  /** The image it starts from: the prototype's, or one made by initdb with 1 MB WAL segments. */
  image: "empty-schema.tar.gz" | "empty-schema-wal1.tar.gz";
  settings: string[];
}

/** PGlite's defaults first, then the settings one lever at a time. */
export const VARIANTS: Variant[] = [
  { name: "PGlite's defaults", image: "empty-schema.tar.gz", settings: [] },
  { name: "shared_buffers 16MB", image: "empty-schema.tar.gz", settings: ["shared_buffers=16MB"] },
  { name: "lever 1 (?settings=lean): shared_buffers 16MB, 1 MB WAL segments, min_wal_size 2MB, max_wal_size 16MB", image: "empty-schema-wal1.tar.gz", settings: [...LEAN.settings] },
];

const gc = () => (globalThis as { gc?: () => void }).gc?.();

/** One variant, in this process: the database made, filled and read, as JSON on stdout. */
async function measureVariant(variant: Variant) {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { applyChanges, applySnapshotPage, enforceScope } = await import("@/sync/prototype-apply");
  const { prepareLocalDatabase } = await import("../src/platform/db-prepare");
  const { memfsUsage, PROTOTYPE_SETTINGS } = await import("../src/testing/memory-prototype");
  type Db = import("@/server/db/types").Db;
  const payloadText = readFileSync(join(DATA, "memory-prototype.json"), "utf8");
  const image = new Blob([readFileSync(join(DATA, variant.image))]);
  gc();
  const before = process.memoryUsage().rss;

  const t0 = performance.now();
  const startParams = [...PGlite.defaultStartParams, ...variant.settings.flatMap((s) => ["-c", s])];
  const client = new PGlite({ loadDataDir: image, startParams });
  await client.waitReady;
  const t1 = performance.now();
  try {
    await prepareLocalDatabase(client, { sealed: false });
  } catch (error) {
    // Never a migration's tag or statement (ADR 0026): the stage alone.
    throw new Error(`the embedded migrations failed (${(error as { stage?: string }).stage ?? "unknown stage"})`);
  }
  const t2 = performance.now();
  const db = drizzle(client as never) as unknown as Db;
  let payload = JSON.parse(payloadText) as { start: { scope: never }; pages: never[]; pulls: { changes: never[]; scope: never }[] };
  for (const page of payload.pages) await applySnapshotPage(db, page);
  await enforceScope(db, payload.start.scope);
  const t3 = performance.now();

  const mod = client.Module as unknown as { HEAPU8: Uint8Array; FS: Parameters<typeof memfsUsage>[0] };
  const pgdata = (PGlite as unknown as { paths: { PGDATA: string } }).paths.PGDATA;
  const reading = async () => {
    gc();
    const settings: Record<string, string> = {};
    for (const name of PROTOTYPE_SETTINGS) settings[name] = (await client.query<{ v: string }>("SELECT current_setting($1) AS v", [name])).rows[0]!.v;
    const fs = memfsUsage(mod.FS, pgdata);
    return { wasmBytes: mod.HEAPU8.byteLength, fs, residentAdded: process.memoryUsage().rss - before, settings };
  };
  const pulls = payload.pulls;
  payload = { start: payload.start, pages: [], pulls: [] };
  const afterLoad = await reading();
  let pullMs = 0;
  for (const pull of pulls) {
    const p0 = performance.now();
    await applyChanges(db, pull.changes);
    await enforceScope(db, pull.scope);
    pullMs += performance.now() - p0;
  }
  const afterPulls = await reading();
  await client.close();
  return { createMs: t1 - t0, prepareMs: t2 - t1, loadMs: t3 - t2, pulls: pulls.length, pullMs, afterLoad, afterPulls };
}

const mb = (bytes: number) => `${(bytes / MB).toFixed(1)} MB`;

async function main() {
  const index = process.argv.indexOf("--variant");
  if (index > 0) {
    console.log(JSON.stringify(await measureVariant(VARIANTS[Number(process.argv[index + 1])]!)));
    return;
  }
  for (const file of ["memory-prototype.json", "empty-schema.tar.gz", "empty-schema-wal1.tar.gz"]) if (!existsSync(join(DATA, file))) throw new Error(`test-data/${file} is missing: run pnpm memory-data`);
  const wal1Bytes = readFileSync(join(DATA, "empty-schema-wal1.tar.gz")).length;
  console.log(`# Lever 1 of the memory-only prototype (8ac), in Node ${process.version}: PGlite's settings (${LABEL})`);
  console.log(`- the empty-schema image with 1 MB WAL segments (installer bytes, gzip): ${mb(wal1Bytes)}; the prototype's: ${mb(readFileSync(join(DATA, "empty-schema.tar.gz")).length)} (${LABEL})`);
  for (const [i, variant] of VARIANTS.entries()) {
    // Each variant RUNS times, each in a process of its own: the medians, since a process's resident
    // memory varies by tens of MB from run to run.
    const runs: Awaited<ReturnType<typeof measureVariant>>[] = [];
    for (let n = 0; n < RUNS; n++) {
      const run = spawnSync(process.execPath, [...process.execArgv, "--expose-gc", fileURLToPath(import.meta.url), "--variant", String(i)], { cwd: root, encoding: "utf8", timeout: 600_000 });
      if (run.status !== 0) {
        if (process.env.MEMORY_PROTOTYPE_DEBUG === "1") console.error(run.stderr);
        break;
      }
      runs.push(JSON.parse(run.stdout.trim().split("\n").at(-1)!));
    }
    if (runs.length < RUNS) {
      console.log(`## ${variant.name}: failed`);
      process.exitCode = 1;
      continue;
    }
    const mid = (read: (r: (typeof runs)[number]) => number) => summary(runs.map(read))!.median;
    const first = runs[0]!;
    console.log(`## ${variant.name} (median of ${RUNS} runs)`);
    console.log(`- made ${Math.round(mid((r) => r.createMs))} ms, prepared ${Math.round(mid((r) => r.prepareMs))} ms, first sync ${Math.round(mid((r) => r.loadMs))} ms, ${first.pulls} pulls ${Math.round(mid((r) => r.pullMs))} ms (${LABEL})`);
    for (const when of ["afterLoad", "afterPulls"] as const) {
      const x = first[when];
      console.log(
        `- ${when === "afterLoad" ? "after the first sync" : "after the pulls"}: heap ${mb(mid((r) => r[when].wasmBytes))}, files ${mb(mid((r) => r[when].fs.allocated))} ` +
          `(pg_wal ${mb(mid((r) => r[when].fs.walBytes))}, base ${mb(mid((r) => r[when].fs.baseBytes))}), resident memory added ${mb(mid((r) => r[when].residentAdded))} ` +
          `(least ${mb(Math.min(...runs.map((r) => r[when].residentAdded)))}, most ${mb(Math.max(...runs.map((r) => r[when].residentAdded)))}); ` +
          `shared_buffers ${x.settings.shared_buffers}, min_wal_size ${x.settings.min_wal_size}, max_wal_size ${x.settings.max_wal_size}, wal_segment_size ${x.settings.wal_segment_size} (${LABEL})`,
      );
    }
  }
}

main().catch((error: unknown) => {
  const code = (error as { code?: unknown })?.code;
  console.error(`memory-levers failed: ${error instanceof Error ? error.constructor.name : typeof error}${typeof code === "string" ? ` (${code})` : ""}`);
  if (process.env.MEMORY_PROTOTYPE_DEBUG === "1") console.error(error);
  process.exit(1);
});
