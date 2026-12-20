/**
 * Measures the desktop sync prototype (docs/2.0/FEASIBILITY.md, "P3"): what a first sync and a
 * pull send, what they cost the server in CPU time and database egress, and what the change log's
 * triggers add to writes. Development only, never against production: it creates and drops its own
 * throw-away database on a local PostgreSQL server (or runs on in-memory PGlite without one).
 *
 *   SYNC_MEASURE_URL=postgres://uniiverse:uniiverse@127.0.0.1:5432/uniiverse pnpm exec tsx scripts/sync-measure.ts
 *
 * The data is the demo roster's (seedDemoRoster, seedDemoAccounts): per-row sizes carry over to
 * production, row counts do not, so the summary prints both and docs/2.0/FEASIBILITY.md scales them.
 */
import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";

async function main() {
  const { sql } = await import("drizzle-orm");
  const { createDb } = await import("@/server/db/create");
  const { syncStaticData } = await import("@/server/riot/static/sync");
  const { FixtureStaticProvider } = await import("@/server/riot/static/fixture");
  const { seedDemoRoster, seedDemoAccounts } = await import("@/server/demo/seed");
  const { installCapture } = await import("@/server/sync/capture");
  const { prototypeCaptureTables } = await import("@/server/sync/prototype-capture");
  const { REPLICATED } = await import("@/sync/prototype-catalogue");
  const { syncScope } = await import("@/server/sync/scope");
  const { pullChanges, snapshotPage, startSync } = await import("@/server/sync/pull");
  type Db = import("@/server/db/types").Db;
  type Session = import("@/server/auth/permissions").Session;

  const adminUrl = process.env.SYNC_MEASURE_URL;
  let close = async () => {};
  let handle: Awaited<ReturnType<typeof createDb>>;
  if (adminUrl) {
    // A local server only: the script creates and drops a database on it.
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(new URL(adminUrl).hostname)) throw new Error("SYNC_MEASURE_URL must point at a local PostgreSQL server.");
    const { default: postgres } = await import("postgres");
    const name = `uniiverse_sync_measure_${randomBytes(4).toString("hex")}`;
    const admin = postgres(adminUrl, { max: 1, prepare: false, ssl: false, onnotice: () => {} });
    await admin.unsafe(`CREATE DATABASE "${name}"`);
    const url = new URL(adminUrl);
    url.pathname = `/${name}`;
    handle = await createDb({ mode: "postgres", databaseUrl: url.toString() });
    close = async () => {
      await handle.close();
      await admin.unsafe(`DROP DATABASE "${name}" WITH (FORCE)`);
      await admin.end({ timeout: 5 });
    };
  } else {
    handle = await createDb({ mode: "pglite-memory" });
    close = () => handle.close();
  }
  const db: Db = handle.db;
  const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];
  const one = async <T,>(q: ReturnType<typeof sql>) => rowsOf<T>(await db.execute(q))[0]!;
  const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

  /** Server-side CPU (this process: the function's share) and wall time of a call, in ms. */
  async function cost<T>(run: () => Promise<T>): Promise<{ value: T; cpu: number; wall: number }> {
    const cpu0 = process.cpuUsage();
    const wall0 = performance.now();
    const value = await run();
    const cpu = process.cpuUsage(cpu0);
    return { value, cpu: (cpu.user + cpu.system) / 1000, wall: performance.now() - wall0 };
  }

  try {
    // The prototype reader's owners and filters (prototype-capture.ts), until 9m's read path.
    await installCapture(db, prototypeCaptureTables());
    await syncStaticData(db, new FixtureStaticProvider(), { fingerprint: false });
    await seedDemoRoster(db);
    await seedDemoAccounts(db);
    for (let last = "", i = 0; i < 100; i++) {
      const row = await one<{ s: string }>(sql`SELECT (SELECT count(*) FROM account_mastery) || '/' || (SELECT count(*) FROM account_champion_history) || '/' || (SELECT count(*) FROM sync_log) AS s`);
      if (row.s === last) break;
      last = row.s;
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    const players = rowsOf<{ id: string; display_name: string }>(await db.execute(sql`SELECT id, display_name FROM players`));
    const top = players.find((p) => p.display_name === "Demo Top")!.id;
    const base: Session = { userId: "00000000-0000-4000-8000-00000000aaaa", role: "player", label: "Measure", playerId: top, username: null, hasPassword: true, mustChangePassword: false, setupComplete: true, teamMember: true, admin: false };
    const viewers: Array<[string, Session]> = [
      ["member", base],
      ["administrator", { ...base, playerId: null, admin: true }],
    ];

    console.log(`Server: ${handle.description}`);
    console.log("\n== Rows on the server and a first sync per table (administrator: every row) ==");
    const scopeAdmin = (await syncScope(db, viewers[1]![1]))!;
    const perTable: Array<{ table: string; rows: number; bytes: number; gzip: number }> = [];
    for (const { table } of REPLICATED) {
      let after: unknown[] | null = null;
      let rows = 0;
      let bytes = 0;
      const pages: string[] = [];
      do {
        const page: Awaited<ReturnType<typeof snapshotPage>> = await snapshotPage(db, scopeAdmin, table, after, { limit: 1000 });
        const json = JSON.stringify(page);
        pages.push(json);
        rows += page.rows.length;
        bytes += Buffer.byteLength(json);
        after = page.next;
      } while (after);
      perTable.push({ table, rows, bytes, gzip: gzipSync(pages.join("")).length });
    }
    for (const t of perTable) console.log(`${t.table.padEnd(26)} ${String(t.rows).padStart(6)} rows  ${kb(t.bytes).padStart(10)}  ${(t.rows ? Math.round(t.bytes / t.rows) : 0).toString().padStart(4)} B/row  gzip ${kb(t.gzip)}`);
    const total = perTable.reduce((s, t) => ({ rows: s.rows + t.rows, bytes: s.bytes + t.bytes, gzip: s.gzip + t.gzip }), { rows: 0, bytes: 0, gzip: 0 });
    console.log(`${"total".padEnd(26)} ${String(total.rows).padStart(6)} rows  ${kb(total.bytes).padStart(10)}                gzip ${kb(total.gzip)}`);

    console.log("\n== A first sync, end to end on the server side (pages of 1,000 rows) ==");
    for (const [label, viewer] of viewers) {
      const run = await cost(async () => {
        const scope = (await syncScope(db, viewer))!;
        const start = await startSync(db, scope);
        let bytes = Buffer.byteLength(JSON.stringify(start));
        let requests = 1;
        for (const table of start.tables) {
          let after: unknown[] | null = null;
          do {
            const page: Awaited<ReturnType<typeof snapshotPage>> = await snapshotPage(db, (await syncScope(db, viewer))!, table, after, { limit: 1000 });
            bytes += Buffer.byteLength(JSON.stringify(page));
            requests += 1;
            after = page.next;
          } while (after);
        }
        return { bytes, requests };
      });
      console.log(`${label.padEnd(14)} ${run.value.requests} requests, ${kb(run.value.bytes)} sent, server CPU ${run.cpu.toFixed(0)} ms, wall ${run.wall.toFixed(0)} ms`);
    }

    console.log("\n== Pulls (member) ==");
    const member = viewers[0]![1];
    let cursor = (await startSync(db, (await syncScope(db, member))!)).cursor;
    const idle: Array<{ cpu: number; wall: number; bytes: number }> = [];
    for (let i = 0; i < 25; i++) {
      const run = await cost(async () => pullChanges(db, (await syncScope(db, member))!, cursor));
      cursor = run.value.cursor;
      idle.push({ cpu: run.cpu, wall: run.wall, bytes: Buffer.byteLength(JSON.stringify(run.value)) });
    }
    console.log(`idle pull (nothing changed): response ${idle[0]!.bytes} B, server CPU median ${median(idle.slice(5).map((r) => r.cpu)).toFixed(1)} ms, wall median ${median(idle.slice(5).map((r) => r.wall)).toFixed(1)} ms`);

    // One account refresh as the account sync writes it: new games, changed mastery and history, a rank reading.
    const account = (await one<{ id: string }>(sql`SELECT id FROM riot_accounts WHERE player_id = ${top}`)).id;
    const now = Date.now();
    await db.execute(sql`INSERT INTO account_matches (account_id, match_id, game_creation, queue_id, champion_id, role, win, patch, game_duration, kills, deaths, assists, cs, damage, vision_score)
      SELECT ${account}::uuid, 'MEASURE_' || g, ${now}::bigint - g * 3600000, 420, 'Gwen', 'TOP', g % 2 = 0, '16.20', 1800, 5, 3, 7, 210, 21000, 22 FROM generate_series(1, 10) g`);
    await db.execute(sql`UPDATE account_mastery SET points = points + 900, last_played_at = now() WHERE account_id = ${account}`);
    await db.execute(sql`UPDATE account_champion_history SET games = games + 1, last_played_at = now() WHERE account_id = ${account} AND champion_id = 'Gwen'`);
    await db.execute(sql`INSERT INTO rank_snapshots (account_id, queue, tier, division, league_points, wins, losses) VALUES (${account}, 'solo', 'PLATINUM', 'IV', 30, 40, 35)`);
    await db.execute(sql`UPDATE riot_accounts SET league_points = 30, rank_updated_at = now(), last_sync_at = now() WHERE id = ${account}`);
    const busy = await cost(async () => pullChanges(db, (await syncScope(db, member))!, cursor));
    const changed = busy.value.changes.map((c) => `${c.t} ${c.rows.length}+${c.del.length}`).join(", ");
    console.log(`pull after one account refresh: response ${kb(Buffer.byteLength(JSON.stringify(busy.value)))} (${changed}), server CPU ${busy.cpu.toFixed(1)} ms, wall ${busy.wall.toFixed(1)} ms`);

    console.log("\n== The change log ==");
    const log = await one<{ n: number; bytes: number }>(sql`SELECT count(*)::int AS n, pg_total_relation_size('sync_log')::int AS bytes FROM sync_log`);
    console.log(`${log.n} entries after the seed and the refresh, ${kb(log.bytes)} with its index (${Math.round(log.bytes / Math.max(1, log.n))} B an entry)`);

    if (adminUrl) {
      console.log("\n== What the triggers add to writes (median of 7, ms) ==");
      const triggers = (table: string, on: boolean) => db.execute(sql.raw(`ALTER TABLE "${table}" ${on ? "ENABLE" : "DISABLE"} TRIGGER USER`));
      const time = async (run: () => Promise<unknown>) => {
        const t0 = performance.now();
        await run();
        return performance.now() - t0;
      };
      const cases: Array<[string, string, () => Promise<unknown>, () => Promise<unknown>]> = [
        [
          "insert 100 games",
          "account_matches",
          () => db.execute(sql`INSERT INTO account_matches (account_id, match_id, game_creation, queue_id, champion_id, role, win) SELECT ${account}::uuid, 'TRIG_' || g, ${now}::bigint, 420, 'Gwen', 'TOP', true FROM generate_series(1, 100) g`),
          () => db.execute(sql`DELETE FROM account_matches WHERE match_id LIKE 'TRIG_%'`),
        ],
        ["rewrite mastery, values changed", "account_mastery", () => db.execute(sql`UPDATE account_mastery SET points = points + 1`), async () => {}],
        ["rewrite mastery, nothing changed", "account_mastery", () => db.execute(sql`UPDATE account_mastery SET points = points`), async () => {}],
      ];
      for (const [label, table, run, undo] of cases) {
        const measured: Record<string, number[]> = { off: [], on: [] };
        for (const mode of ["off", "on", "off", "on"] as const) {
          await triggers(table, mode === "on");
          for (let i = 0; i < 4; i++) {
            measured[mode]!.push(await time(run));
            await undo();
          }
        }
        await triggers(table, true);
        const rows = await one<{ n: number }>(sql.raw(`SELECT count(*)::int AS n FROM "${table}"`));
        console.log(`${label.padEnd(34)} without ${median(measured.off!).toFixed(2)}  with ${median(measured.on!).toFixed(2)}  (${rows.n} rows in the table)`);
      }
    }
  } finally {
    await close();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
