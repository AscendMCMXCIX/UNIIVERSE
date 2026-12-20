/**
 * The memory-only prototype's data (PLAN-phase8 8ac; scripts/memory-prototype.mjs measures it, and
 * memory-prototype-plan.mjs holds the plan): the web demo's synthetic database (test-data/demo-db.tar.gz,
 * pnpm demo-image) scaled to production's volume at the audit of 3 Nov 2026, never production's data,
 * then served as the sync would serve it to the demo's member, written to test-data/ (never committed):
 *
 *   memory-prototype.json   the member's first sync (its start and every snapshot page, as
 *                           src/server/sync/pull.ts makes them) and the hour's pulls, one every
 *                           3 minutes, each after one account's refresh as the account sync writes it;
 *   empty-schema.tar.gz     the empty-schema image: a database in memory made by initdb, prepared
 *                           with the embedded migrations (src/platform/db-prepare.ts), dumped;
 *   empty-schema-wal1.tar.gz the same, made with lever 1's WAL segments of 1 MB (?settings=lean).
 *
 * The volume: 4,951 account games of 3,670 distinct games over 11 accounts (the demo's 7 and 4 more
 * of their players'), copied from the demo's games and spread over 300 days, with the history folded
 * from them, mastery for each account's champions and a rank reading after each ranked game. It
 * prints counts and sizes only: no name, Riot ID, PUUID or match of the data. On a failure it names
 * the step and the error's class and code; MEMORY_PROTOTYPE_DEBUG=1 prints the error itself, for a
 * local run only.
 *
 *   pnpm --dir apps/desktop memory-data            (pnpm demo-image first)
 */
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { AUDIT, gamePlan, LABEL, pullPlan } from "./memory-prototype-plan.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const DATA = join(root, "test-data");
const DAY = 86_400_000;
/** How far back the games reach: production's season so far. */
const SPAN_DAYS = 300;
/** The hour of use the prototype measures, and its pulls' interval. */
export const HOUR = { minutes: 60, every: 3 };
/** Games each pull's refresh adds: an evening's session of one account. */
const GAMES_PER_PULL = 3;
const SNAPSHOT_PAGE = 1000;

let step = "start";

type Row = Record<string, unknown>;

async function main() {
  const demo = join(DATA, "demo-db.tar.gz");
  if (!existsSync(demo)) throw new Error("the demo database image is missing: run pnpm demo-image");
  const started = performance.now();
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { queueGroupFor } = await import("@/server/accounts/sync");
  const { createUser } = await import("@/server/repositories/users");
  const { installCapture } = await import("@/server/sync/capture");
  const { prototypeCaptureTables } = await import("@/server/sync/prototype-capture");
  const { syncScope } = await import("@/server/sync/scope");
  const { pullChanges, snapshotPage, startSync } = await import("@/server/sync/pull");
  const { DEMO_MEMBER_PLAYER } = await import("@/server/auth/demo-viewer");
  const { prepareLocalDatabase } = await import("../src/platform/db-prepare");
  const { LEAN } = await import("../src/testing/memory-prototype");
  type Db = import("@/server/db/types").Db;
  type Session = import("@/server/auth/permissions").Session;

  step = "open the demo image";
  const pg = new PGlite({ loadDataDir: new Blob([readFileSync(demo)]) });
  const db = drizzle(pg as never) as unknown as Db;
  const rows = async <T = Row>(text: string, params: unknown[] = []) => (await pg.query<{ j: string }>(`SELECT row_to_json(r)::text AS j FROM (${text}) r`, params)).rows.map((r) => JSON.parse(r.j) as T);
  const insert = async (table: string, items: readonly Row[]) => {
    for (let i = 0; i < items.length; i += 500) await pg.query(`INSERT INTO ${table} SELECT * FROM json_populate_recordset(NULL::${table}, $1::json)`, [JSON.stringify(items.slice(i, i + 500))]);
  };

  step = "read the demo's games";
  const base = await rows<Row & { game_creation: number; game_duration: number | null; patch: string | null; win: boolean | null; champion_id: string | null }>(
    "SELECT * FROM account_matches WHERE champion_id IS NOT NULL ORDER BY game_creation DESC, match_id, account_id",
  );
  if (base.length === 0) throw new Error("the demo image holds no games");
  const newest = Math.max(...base.map((r) => r.game_creation));
  const latest = base.map((r) => r.patch ?? "").filter((p) => /^\d+\.\d+$/.test(p)).sort((a, b) => Number(b.split(".")[1]) - Number(a.split(".")[1]))[0]!;
  const [major, minor] = latest.split(".").map(Number) as [number, number];
  /** The patch a game of that time was played on: the demo's latest for its last two weeks, one back each two weeks before. */
  const patchAt = (time: number) => `${major}.${Math.max(1, minor - Math.floor((newest - time) / (14 * DAY)))}`;

  step = "add the members' accounts";
  const demoAccounts = await rows<{ id: string; player_id: string }>("SELECT id, player_id FROM riot_accounts WHERE owner_type = 'player' AND player_id IS NOT NULL ORDER BY id");
  for (let i = 0; demoAccounts.length + i < AUDIT.accounts; i++) {
    const owner = demoAccounts[i % demoAccounts.length]!;
    await pg.query(
      `INSERT INTO riot_accounts (owner_type, player_id, game_name, tag_line, platform, puuid, label, sort_order, sync_status) VALUES ('player', $1, $2, $3, 'euw1', $4, 'alt', $5, 'ok')`,
      [owner.player_id, `Scale Alt ${i + 1}`, `ALT${i + 1}`, `synthetic-scale-${i + 1}-${randomBytes(8).toString("hex")}`, i + 1],
    );
  }
  const accounts = (await rows<{ id: string }>("SELECT id FROM riot_accounts WHERE owner_type = 'player' AND player_id IS NOT NULL ORDER BY label <> 'demo', id")).map((r) => r.id);
  if (accounts.length !== AUDIT.accounts) throw new Error(`expected ${AUDIT.accounts} accounts, found ${accounts.length}`);

  step = "write the games";
  await pg.exec("DELETE FROM account_matches; DELETE FROM account_champion_history; DELETE FROM account_mastery; DELETE FROM rank_snapshots;");
  const spacing = Math.floor((SPAN_DAYS * DAY) / AUDIT.distinctGames);
  const games: (Row & { account_id: string; game_creation: number; game_duration: number | null; win: boolean | null; champion_id: string; queue_id: number | null; role: string | null; patch: string })[] = [];
  for (const [g, players] of gamePlan(AUDIT).entries()) {
    const time = newest - g * spacing;
    const first = base[(2 * g) % base.length]!;
    for (const [p, account] of players.entries()) {
      const from = base[(2 * g + p) % base.length]!;
      // A game played together: one game, its time, queue and length, the same side and outcome.
      const together = p === 0 ? {} : { queue_id: first.queue_id, game_duration: first.game_duration, win: first.win, team_id: first.team_id, team_kills: first.team_kills, team_damage: first.team_damage };
      const duration = (together.game_duration ?? from.game_duration ?? 1800) as number;
      games.push({ ...from, ...together, account_id: accounts[account]!, match_id: `SCALE_${String(g).padStart(5, "0")}`, game_creation: time, patch: patchAt(time), summarised_at: new Date(time + duration * 1000).toISOString() } as never);
    }
  }
  await insert("account_matches", games);

  step = "fold the history";
  const history = new Map<string, Row & { games: number; wins: number; kills: number; deaths: number; assists: number; last: number }>();
  for (const game of games) {
    const key = [game.account_id, game.champion_id, game.role ?? "UNKNOWN", queueGroupFor(game.queue_id ?? 0), game.patch].join("\u0000");
    const entry = history.get(key) ?? { account_id: game.account_id, champion_id: game.champion_id, role: game.role ?? "UNKNOWN", queue_group: queueGroupFor(game.queue_id ?? 0), patch: game.patch, games: 0, wins: 0, kills: 0, deaths: 0, assists: 0, last: 0 };
    entry.games += 1;
    entry.wins += game.win ? 1 : 0;
    entry.kills += Number(game.kills ?? 0);
    entry.deaths += Number(game.deaths ?? 0);
    entry.assists += Number(game.assists ?? 0);
    entry.last = Math.max(entry.last, game.game_creation);
    history.set(key, entry);
  }
  await insert(
    "account_champion_history",
    [...history.values()].map(({ last, ...entry }) => ({ ...entry, last_played_at: new Date(last).toISOString() })),
  );

  step = "write the mastery";
  const champions = (await rows<{ id: string }>("SELECT id FROM champions ORDER BY id")).map((r) => r.id);
  const mastery: Row[] = [];
  for (const [a, account] of accounts.entries()) {
    const own = games.filter((g) => g.account_id === account);
    const played = new Map<string, { n: number; last: number }>();
    for (const g of own) played.set(g.champion_id, { n: (played.get(g.champion_id)?.n ?? 0) + 1, last: Math.max(played.get(g.champion_id)?.last ?? 0, g.game_creation) });
    const order = [...[...played.entries()].sort((x, y) => y[1].n - x[1].n).map(([c]) => c), ...champions.map((_, i) => champions[(i + a * 13) % champions.length]!).filter((c) => !played.has(c))];
    // Riot lists every champion an account has played; an active account's list runs past a hundred.
    for (const [r, champion] of order.slice(0, Math.min(order.length, 110 + ((a * 7) % 50))).entries()) {
      const points = Math.round(400_000 / (1 + r / 3));
      mastery.push({ account_id: account, champion_id: champion, points, level: Math.min(60, 1 + Math.floor(points / 11_000)), last_played_at: new Date(played.get(champion)?.last ?? newest - (SPAN_DAYS + r) * DAY).toISOString() });
    }
  }
  await insert("account_mastery", mastery);

  step = "write the rank readings";
  const TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND"];
  const DIVISIONS = ["IV", "III", "II", "I"];
  const ladders = new Map<string, { tier: number; division: number; lp: number; wins: number; losses: number; at: number }>();
  /** A rank reading after a ranked game: 22 points for a win, 18 lost for a loss, a division at 100. */
  const reading = (account: string, accountIndex: number, queue: "solo" | "flex", win: boolean, at: number): Row => {
    const key = `${account}:${queue}`;
    const ladder = ladders.get(key) ?? { tier: 2 + (accountIndex % 3), division: 0, lp: 50, wins: 20, losses: 20, at: 0 };
    if (win) {
      ladder.wins += 1;
      ladder.lp += 22;
      if (ladder.lp >= 100 && !(ladder.tier === TIERS.length - 1 && ladder.division === DIVISIONS.length - 1)) {
        ladder.lp -= 100;
        if (++ladder.division === DIVISIONS.length) [ladder.tier, ladder.division] = [ladder.tier + 1, 0];
      }
    } else {
      ladder.losses += 1;
      ladder.lp -= 18;
      if (ladder.lp < 0) {
        if (ladder.division > 0) [ladder.division, ladder.lp] = [ladder.division - 1, 75];
        else if (ladder.tier > 0) [ladder.tier, ladder.division, ladder.lp] = [ladder.tier - 1, DIVISIONS.length - 1, 75];
        else ladder.lp = 0;
      }
    }
    ladder.at = at;
    ladders.set(key, ladder);
    const when = new Date(at).toISOString();
    return { id: randomUUID(), account_id: account, queue, tier: TIERS[ladder.tier], division: DIVISIONS[ladder.division], league_points: ladder.lp, wins: ladder.wins, losses: ladder.losses, captured_at: when, confirmed_at: when };
  };
  const readings: Row[] = [];
  for (const game of [...games].sort((x, y) => x.game_creation - y.game_creation)) {
    const queue = game.queue_id === 420 ? "solo" : game.queue_id === 440 ? "flex" : null;
    if (queue) readings.push(reading(game.account_id, accounts.indexOf(game.account_id), queue, !!game.win, game.game_creation + (game.game_duration ?? 1800) * 1000 + 180_000));
  }
  await insert("rank_snapshots", readings);
  const rankOf = async (account: string) => {
    const solo = ladders.get(`${account}:solo`);
    if (!solo) return;
    await pg.query("UPDATE riot_accounts SET tier = $2, division = $3, league_points = $4, ranked_wins = $5, ranked_losses = $6, rank_queue = 'solo', rank_updated_at = $7, last_sync_at = $7, sync_status = 'ok' WHERE id = $1", [
      account,
      TIERS[solo.tier],
      DIVISIONS[solo.division],
      solo.lp,
      solo.wins,
      solo.losses,
      new Date(solo.at).toISOString(),
    ]);
  };
  for (const account of accounts) await rankOf(account);

  step = "make the member";
  const [adc] = await rows<{ id: string }>("SELECT id FROM players WHERE display_name = $1", [DEMO_MEMBER_PLAYER]);
  if (!adc) throw new Error("the demo has no member player");
  const user = (await rows<{ id: string; username: string }>("SELECT id, username FROM users WHERE player_id = $1", [adc.id]))[0] ?? (await createUser(db, { username: "prototype-member", displayName: DEMO_MEMBER_PLAYER, role: "player", playerId: adc.id }));
  const viewer: Session = { userId: user.id, role: "player", label: DEMO_MEMBER_PLAYER, playerId: adc.id, username: user.username, hasPassword: true, mustChangePassword: false, setupComplete: true, avatarVersion: null, teamMember: true, admin: false };

  step = "serve the first sync";
  // The prototype reader's owners and filters (prototype-capture.ts), until 9m's read path.
  await installCapture(db, prototypeCaptureTables());
  const scope = await syncScope(db, viewer);
  if (!scope) throw new Error("the member may not sync");
  const start = await startSync(db, scope);
  const pages: unknown[] = [];
  const perTable: Record<string, number> = {};
  for (const table of start.tables) {
    let after: unknown[] | null = null;
    do {
      const page: Awaited<ReturnType<typeof snapshotPage>> = await snapshotPage(db, scope, table, after, { limit: SNAPSHOT_PAGE });
      pages.push(page);
      perTable[table] = (perTable[table] ?? 0) + page.rows.length;
      after = page.next;
    } while (after);
  }

  step = "serve the hour's pulls";
  let cursor = start.cursor;
  const pulls: { minute: number; changes: unknown[]; scope: unknown; rows: number }[] = [];
  for (const [i, { minute, account: a }] of pullPlan({ ...HOUR, accounts: accounts.length }).entries()) {
    const account = accounts[a]!;
    const added: typeof games = [];
    for (let k = 0; k < GAMES_PER_PULL; k++) {
      const from = base[(i * GAMES_PER_PULL + k) % base.length]!;
      const time = newest + (i + 1) * DAY / 4 + k * 2_400_000;
      added.push({ ...from, account_id: account, match_id: `SCALE_PULL_${i}_${k}`, game_creation: time, queue_id: 420, patch: latest, summarised_at: new Date(time + (from.game_duration ?? 1800) * 1000).toISOString() } as never);
    }
    await insert("account_matches", added);
    for (const game of added) {
      const at = new Date(game.game_creation).toISOString();
      await pg.query(
        `INSERT INTO account_mastery (account_id, champion_id, points, level, last_played_at) VALUES ($1, $2, 900, 1, $3)
         ON CONFLICT (account_id, champion_id) DO UPDATE SET points = account_mastery.points + 900, last_played_at = EXCLUDED.last_played_at`,
        [account, game.champion_id, at],
      );
      await pg.query(
        `INSERT INTO account_champion_history (account_id, champion_id, role, queue_group, patch, games, wins, kills, deaths, assists, last_played_at) VALUES ($1, $2, $3, 'solo', $4, 1, $5, $6, $7, $8, $9)
         ON CONFLICT (account_id, champion_id, role, queue_group, patch) DO UPDATE SET games = account_champion_history.games + 1, wins = account_champion_history.wins + EXCLUDED.wins,
           kills = account_champion_history.kills + EXCLUDED.kills, deaths = account_champion_history.deaths + EXCLUDED.deaths, assists = account_champion_history.assists + EXCLUDED.assists, last_played_at = EXCLUDED.last_played_at`,
        [account, game.champion_id, game.role ?? "UNKNOWN", latest, game.win ? 1 : 0, Number(game.kills ?? 0), Number(game.deaths ?? 0), Number(game.assists ?? 0), at],
      );
    }
    const last = added.at(-1)!;
    await insert("rank_snapshots", [reading(account, a, "solo", !!last.win, last.game_creation + (last.game_duration ?? 1800) * 1000 + 180_000)]);
    await rankOf(account);
    const changes: unknown[] = [];
    let rowsIn = 0;
    let pulled: Awaited<ReturnType<typeof pullChanges>>;
    do {
      pulled = await pullChanges(db, (await syncScope(db, viewer))!, cursor);
      if (pulled.resync) throw new Error(`a pull asked for a resync (${pulled.resync})`);
      cursor = pulled.cursor;
      changes.push(...pulled.changes);
      rowsIn += pulled.changes.reduce((n, c) => n + c.rows.length + c.del.length, 0);
    } while (pulled.more);
    pulls.push({ minute, changes, scope: pulled.scope, rows: rowsIn });
  }
  await pg.close();

  // PGlite's own, and lever 1's (memory-prototype.ts, LEAN): WAL segments of 1 MB, which only initdb sets.
  const makeImage = async (initDbStartParams: string[]) => {
    const empty = new PGlite(initDbStartParams.length ? { initDbStartParams } : {});
    try {
      await prepareLocalDatabase(empty, { sealed: false });
    } catch (error) {
      // Never the migration's tag or statement (ADR 0026): the stage alone.
      throw new Error(`the embedded migrations failed (${(error as { stage?: string }).stage ?? "unknown stage"})`);
    }
    const dumped = Buffer.from(await (await empty.dumpDataDir("gzip")).arrayBuffer());
    await empty.close();
    return dumped;
  };
  step = "make the empty-schema image";
  const image = await makeImage([]);
  step = "make the empty-schema image with lever 1's WAL segments";
  const leanImage = await makeImage([...LEAN.initdb]);

  step = "write the files";
  mkdirSync(DATA, { recursive: true });
  const payload = JSON.stringify({ format: 1, label: LABEL, start: { scope: start.scope, tables: start.tables }, pages, pulls: pulls.map(({ minute, changes, scope: s }) => ({ minute, changes, scope: s })) });
  writeFileSync(join(DATA, "memory-prototype.json"), payload);
  writeFileSync(join(DATA, "empty-schema.tar.gz"), image);
  writeFileSync(join(DATA, "empty-schema-wal1.tar.gz"), leanImage);
  const snapshotText = JSON.stringify(pages);
  console.log(
    JSON.stringify({
      label: LABEL,
      accounts: accounts.length,
      accountGames: games.length,
      distinctGames: new Set(games.map((g) => g.match_id)).size,
      snapshot: { pages: pages.length, rows: perTable, bytes: Buffer.byteLength(snapshotText), gzipBytes: gzipSync(snapshotText).length },
      pulls: { count: pulls.length, rows: pulls.reduce((n, p) => n + p.rows, 0), bytes: Buffer.byteLength(JSON.stringify(pulls.map((p) => p.changes))) },
      emptySchemaImageBytes: image.length,
      emptySchemaWal1ImageBytes: leanImage.length,
      payloadBytes: Buffer.byteLength(payload),
      seconds: Math.round((performance.now() - started) / 100) / 10,
    }),
  );
}

main().catch((error: unknown) => {
  const code = (error as { code?: unknown })?.code;
  console.error(`memory-data failed at "${step}": ${error instanceof Error ? error.constructor.name : typeof error}${typeof code === "string" ? ` (${code})` : ""}`);
  if (process.env.MEMORY_PROTOTYPE_DEBUG === "1") console.error(error);
  process.exit(1);
});
