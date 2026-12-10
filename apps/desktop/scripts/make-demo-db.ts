/**
 * The desktop's demo database image (scripts/ensure-demo-image.mjs runs it). It builds the web app's
 * demo database in a throw-away PGlite directory: the same bootstrap `pnpm dev` runs, with Data
 * Dragon's champions, the demo roster, linked accounts and synthetic games. Then it writes it as a
 * gzipped data-directory dump that the desktop's test flavor can load in the browser. It never
 * touches a real database. The image's directory is created if it is missing: test-data/ is not in
 * the repository, because it holds only generated files.
 *
 *   pnpm --dir apps/desktop exec tsx scripts/make-demo-db.ts <out.tar.gz>
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

async function main() {
  const out = resolve(process.argv[2] ?? "demo-db.tar.gz");
  const dir = mkdtempSync(join(tmpdir(), "uniiverse-demo-"));
  process.env.UNIIVERSE_DATA_DIR = dir;
  delete process.env.DATABASE_URL;
  const started = Date.now();
  const { ensureBootstrapped } = await import("@/server/bootstrap");
  const handle = await ensureBootstrapped();
  await handle.close();
  const { PGlite } = await import("@electric-sql/pglite");
  const pg = new PGlite(dir);
  const counts = await pg.query<{ t: string; n: number }>(
    `select 'players' t, count(*)::int n from players union all select 'riot_accounts', count(*)::int from riot_accounts
     union all select 'account_matches', count(*)::int from account_matches union all select 'match_details', count(*)::int from match_details
     union all select 'match_timelines', count(*)::int from match_timelines union all select 'champions', count(*)::int from champions`,
  );
  const dump = await pg.dumpDataDir("gzip");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, Buffer.from(await dump.arrayBuffer()));
  await pg.close();
  console.log(JSON.stringify({ out, bytes: dump.size, seconds: (Date.now() - started) / 1000, counts: counts.rows }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
