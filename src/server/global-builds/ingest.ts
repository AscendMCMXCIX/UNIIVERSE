import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { globalBuildCursors, globalBuildNames, globalBuildPopulation, globalBuildTotals, riotAccounts } from "@/server/db/schema";
import { FRESH_VALUES_PER_KIND, GLOBAL_PLATFORMS, isFrameStratum, MAX_VALUES_PER_KIND, mergeRows, rowProblem, type GlobalBuildRow } from "@/domain/global-builds";
import { WINDOW_LAG_MS, WINDOW_MAX_MS } from "@/domain/high-elo/sample";
import { excludeToken, riotKeyToken } from "./exclude";
import { deleteOldGlobalBuilds, globalBuildsBytes, globalBuildsDiskBytes, GLOBAL_BUILDS_MAX_BYTES, keptGlobalPatches, type KeptPatches } from "./store";
import { GLOBAL_BUILDS_REGISTERED, ingestionGate } from "./switch";
import type { NamesBody, PopulationBody, WindowBody } from "./ingest-schema";

/*
  The global builds' ingestion (docs/GLOBAL_BUILDS.md, "The data path"; the route is
  app/api/global-builds/route.ts): the app is the only writer of the global_build* tables, and every
  guard is applied here, whatever the collector did.

  - Refused while the code switch is off, and on the in-memory demo (switch.ts ingestionGate).
  - Retention first: patches older than the two before the current one, as the app knows them (its
    current patch from Data Dragon; store.ts keptGlobalPatches), are deleted from every table before
    anything is written; counts of such a patch in a request are dropped. A patch newer than the current one (Riot's patch day before Data
    Dragon's) is kept. With no current patch the app writes nothing (and deletes nothing).
  - The storage cap: at or over GLOBAL_BUILDS_MAX_BYTES of live data (store.ts globalBuildsBytes: the
    rows' own sizes, not the files', so the deletions of the retention make room again) nothing is
    written, the cursor included, so the window is counted by a later run once there is room.
  - Exactly once: a window's counts and its platform's cursor move in one transaction, the cursor by
    compare-and-set from the one the collector read; a retry of a counted window finds the cursor at
    its end and answers "already counted", another window that moved it first answers "taken". All
    writes take one transaction-level lock, so two windows merging the same rows wait for each other
    (about 16 requests a day: no contention worth more).
  - Rows and totals are keyed by their rank group too (Summoner's Rift's four; ARAM's and Arena's
    "all"), so a window's group rows merge into their own group's rows only.
  - Merge and trim, inside the database: each row is added to the stored one and each kind trimmed
    to its total, its 40 heaviest values and the window's own 10 heaviest (domain/global-builds
    mergeRows, which mergeStatement does in SQL: tests/db compares the two), in one statement per 200
    rows, so the stored counts never leave Postgres (the egress is the answers' few hundred bytes,
    not the patch's rows). Sums of rows the contract accepts stay inside it (Cauchy-Schwarz for
    w2, a kind's seats under the row's), so the window's rows are checked once, before the write.
  Answers are counts and words: nothing a request sent is repeated.
*/

/** The one lock every write of these tables takes (a transaction-level advisory lock). */
const LOCK = sql`SELECT pg_advisory_xact_lock(hashtext('uniiverse:global-builds'))`;

/** How far a window's end may be ahead of the app's clock (the runner's clock may run a little fast). */
const CLOCK_SKEW_MS = 5 * 60_000;

export type IngestOutcome = "counted" | "already counted" | "taken" | "storage cap" | "off" | "no current patch" | "refused";
export interface IngestAnswer {
  ok: boolean;
  outcome: IngestOutcome;
  /** HTTP status the route answers with. */
  status: number;
  /** Rows written (merged), and the request's rows of patches no longer kept (dropped). */
  rows?: number;
  dropped?: number;
  /** Why it was refused, in words that repeat nothing sent. */
  error?: string;
  off?: string[];
}

export interface IngestOptions {
  now?: number;
  env?: NodeJS.ProcessEnv;
  /** Tests: the code switch (GLOBAL_BUILDS_REGISTERED in every real request). */
  registered?: boolean;
  /** Tests: the storage cap. */
  maxBytes?: number;
}

/** The gate and the kept patches every write needs first; an answer when the write must not go on. */
async function preflight(db: Db, options: IngestOptions): Promise<{ kept: KeptPatches } | IngestAnswer> {
  const gate = ingestionGate(options.env ?? process.env, options.registered ?? GLOBAL_BUILDS_REGISTERED);
  if (!gate.open) return { ok: false, outcome: "off", status: 403, error: "the global builds' collection is off", off: gate.off };
  const kept = await keptGlobalPatches(db);
  if (!kept) return { ok: false, outcome: "no current patch", status: 409, error: "the app knows no current patch yet" };
  return { kept };
}

const keyOf = (r: Pick<GlobalBuildRow, "patch" | "category" | "champion" | "role" | "group">) => `${r.champion}|${r.patch}|${r.category}|${r.role}|${r.group}`;
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byKey = (a: GlobalBuildRow, b: GlobalBuildRow) => a.champion - b.champion || order(a.patch, b.patch) || order(a.category, b.category) || order(a.role, b.role) || order(a.group, b.group);

/**
 * domain/global-builds mergeRows in SQL, for up to 200 window rows given as one JSON array: each
 * row added to its stored row (none: the window's row alone), each kind's entries summed by value,
 * then its total, its MAX_VALUES_PER_KIND heaviest (w, then seats, then the value in byte order, as
 * byWeight) and the window's own FRESH_VALUES_PER_KIND heaviest kept, total first and then by
 * weight; written in one upsert. Weights add as float8, as JavaScript adds them, so the two agree.
 * Nothing is returned: the stored counts stay in the database.
 */
function mergeStatement(rows: readonly GlobalBuildRow[], at: Date) {
  const json = JSON.stringify(rows.map((r) => ({ patch: r.patch, category: r.category, champion: r.champion, role: r.role, rank_group: r.group, n: r.n, w: r.w, w2: r.w2, ww: r.ww, tl: r.tl, kinds: r.kinds })));
  return sql`
    WITH d AS (
      SELECT * FROM jsonb_to_recordset(${json}::jsonb) AS d(patch text, category text, champion integer, role text, rank_group text, n integer, w double precision, w2 double precision, ww double precision, tl integer, kinds jsonb)
    )
    INSERT INTO global_builds (patch, category, champion, role, rank_group, n, w, w2, ww, tl, kinds, updated_at)
    SELECT d.patch, d.category, d.champion, d.role, d.rank_group,
      coalesce(g.n, 0) + d.n, coalesce(g.w, 0) + d.w, coalesce(g.w2, 0) + d.w2, coalesce(g.ww, 0) + d.ww, coalesce(g.tl, 0) + d.tl,
      (SELECT coalesce(jsonb_object_agg(k.kind, k.entries), '{}'::jsonb) FROM (
        SELECT v.kind, jsonb_agg(jsonb_build_array(v.value, v.n, v.w, v.w2, v.ww) ORDER BY v.value <> '', v.w DESC, v.n DESC, v.value COLLATE "C") AS entries
        FROM (
          SELECT u.kind, u.value, sum(u.n)::integer AS n, sum(u.w) AS w, sum(u.w2) AS w2, sum(u.ww) AS ww, max(u.dw) AS dw,
            row_number() OVER (PARTITION BY u.kind, u.value = '' ORDER BY sum(u.w) DESC, sum(u.n) DESC, u.value COLLATE "C") AS heaviest,
            row_number() OVER (PARTITION BY u.kind, u.value = '' ORDER BY max(u.dw) DESC NULLS LAST, max(u.dn) DESC NULLS LAST, u.value COLLATE "C") AS freshest
          FROM (
            SELECT kv.key AS kind, e ->> 0 AS value, (e ->> 1)::integer AS n, (e ->> 2)::double precision AS w, (e ->> 3)::double precision AS w2, (e ->> 4)::double precision AS ww,
              CASE WHEN s.fresh THEN (e ->> 2)::double precision END AS dw, CASE WHEN s.fresh THEN (e ->> 1)::integer END AS dn
            FROM (VALUES (g.kinds, false), (d.kinds, true)) AS s(kinds, fresh), jsonb_each(coalesce(s.kinds, '{}'::jsonb)) AS kv, jsonb_array_elements(kv.value) AS e
          ) u
          GROUP BY u.kind, u.value
        ) v
        WHERE v.value = '' OR v.heaviest <= ${MAX_VALUES_PER_KIND}::integer OR (v.dw IS NOT NULL AND v.freshest <= ${FRESH_VALUES_PER_KIND}::integer)
        GROUP BY v.kind
      ) k),
      ${at.toISOString()}::timestamptz
    FROM d LEFT JOIN global_builds g ON g.champion = d.champion AND g.patch = d.patch AND g.category = d.category AND g.role = d.role AND g.rank_group = d.rank_group
    ON CONFLICT (champion, patch, category, role, rank_group) DO UPDATE SET n = excluded.n, w = excluded.w, w2 = excluded.w2, ww = excluded.ww, tl = excluded.tl, kinds = excluded.kinds, updated_at = excluded.updated_at`;
}

/** The window's own rules besides the schema: it ends before the app's now less the lag (give or take a few minutes of clock), lasts at most a day, and starts at or after the cursor read. */
function windowProblem(body: WindowBody, now: number): string | null {
  const start = Date.parse(body.start);
  const end = Date.parse(body.end);
  if (!(start < end)) return "a window that ends before it starts";
  if (end - start > WINDOW_MAX_MS + 60_000) return "a window longer than a day";
  if (end > now - WINDOW_LAG_MS + CLOCK_SKEW_MS) return "a window that ends less than an hour ago";
  if (body.cursor !== null && start < Date.parse(body.cursor)) return "a window that starts before its cursor";
  for (const r of body.rows) if (rowProblem(r, Number.MAX_SAFE_INTEGER) !== null) return "a row outside the contract";
  return null;
}

/**
 * One platform's window: its counts merged and its cursor moved, in one transaction, exactly once
 * (the module's header).
 */
export async function ingestWindow(db: Db, body: WindowBody, options: IngestOptions = {}): Promise<IngestAnswer> {
  const now = options.now ?? Date.now();
  const problem = windowProblem(body, now);
  if (problem) return { ok: false, outcome: "refused", status: 400, error: problem };
  const pre = await preflight(db, options);
  if ("outcome" in pre) return pre;
  const { kept } = pre;
  await deleteOldGlobalBuilds(db, kept);
  if ((await globalBuildsBytes(db)) >= (options.maxBytes ?? GLOBAL_BUILDS_MAX_BYTES)) return { ok: false, outcome: "storage cap", status: 507, error: "the global builds' tables are over their storage cap" };
  const rows = body.rows.filter((r) => kept.keeps(r.patch));
  const totals = body.totals.filter((t) => kept.keeps(t.patch));
  const dropped = body.rows.length - rows.length;
  // One delta per key (a request could repeat a key: added, as the collector's own merge would).
  const deltas = new Map<string, GlobalBuildRow>();
  for (const r of rows as GlobalBuildRow[]) {
    const was = deltas.get(keyOf(r));
    deltas.set(keyOf(r), was ? mergeRows(was, r, Number.MAX_SAFE_INTEGER) : r);
  }
  const ordered = [...deltas.values()].sort(byKey);
  const end = new Date(body.end);
  const start = new Date(body.start);
  const games = totals.reduce((s, t) => s + t.n, 0);

  return db.transaction(async (tx) => {
    await tx.execute(LOCK);
    // The cursor, by compare-and-set from the one the collector read.
    const claimed =
      body.cursor === null
        ? await tx.insert(globalBuildCursors).values({ platform: body.platform, windowEnd: end, windows: 1, games }).onConflictDoNothing().returning({ platform: globalBuildCursors.platform })
        : await tx
            .update(globalBuildCursors)
            .set({ windowEnd: end, windows: sql`${globalBuildCursors.windows} + 1`, games: sql`${globalBuildCursors.games} + ${games}`, updatedAt: new Date(now) })
            .where(and(eq(globalBuildCursors.platform, body.platform), eq(globalBuildCursors.windowEnd, new Date(body.cursor))))
            .returning({ platform: globalBuildCursors.platform });
    if (!claimed.length) {
      const [at] = await tx.select({ windowEnd: globalBuildCursors.windowEnd }).from(globalBuildCursors).where(eq(globalBuildCursors.platform, body.platform));
      return at && at.windowEnd.getTime() === end.getTime() ? { ok: true, outcome: "already counted" as const, status: 200, rows: 0, dropped } : { ok: false, outcome: "taken" as const, status: 409, error: "another window moved this platform's cursor first" };
    }
    // Each row merged into its stored one inside the database (mergeStatement), in the key's order. Weights
    // go to JSON as their shortest exact text whatever the session's setting, so no digit is lost.
    await tx.execute(sql`SET LOCAL extra_float_digits = 1`);
    for (let i = 0; i < ordered.length; i += 200) await tx.execute(mergeStatement(ordered.slice(i, i + 200), new Date(now)));
    // Each category's sample on each patch, per rank group: games, weights, the servers and tiers seen, the first and last window.
    for (const t of totals) {
      const [was] = await tx.select().from(globalBuildTotals).where(and(eq(globalBuildTotals.patch, t.patch), eq(globalBuildTotals.category, t.category), eq(globalBuildTotals.rankGroup, t.group)));
      const platforms = GLOBAL_PLATFORMS.filter((p) => p === body.platform || (Array.isArray(was?.platforms) && was.platforms.includes(p)));
      const tierSet = new Set([...(Array.isArray(was?.tiers) ? was.tiers : []), ...t.tiers]);
      const values = {
        patch: t.patch,
        category: t.category,
        rankGroup: t.group,
        n: (was?.n ?? 0) + t.n,
        w: (was?.w ?? 0) + t.w,
        platforms,
        tiers: [...tierSet],
        firstWindow: was?.firstWindow && was.firstWindow < start ? was.firstWindow : start,
        lastWindow: was?.lastWindow && was.lastWindow > end ? was.lastWindow : end,
        updatedAt: new Date(now),
      };
      await tx.insert(globalBuildTotals).values(values).onConflictDoUpdate({ target: [globalBuildTotals.patch, globalBuildTotals.category, globalBuildTotals.rankGroup], set: { n: values.n, w: values.w, platforms: values.platforms, tiers: values.tiers, firstWindow: values.firstWindow, lastWindow: values.lastWindow, updatedAt: values.updatedAt } });
    }
    return { ok: true, outcome: "counted" as const, status: 200, rows: ordered.length, dropped };
  });
}

/** A patch's ladder sizes, stratum by stratum (replacing what was stored for those strata on that patch). */
export async function ingestPopulation(db: Db, body: PopulationBody, options: IngestOptions = {}): Promise<IngestAnswer> {
  const pre = await preflight(db, options);
  if ("outcome" in pre) return pre;
  if (!pre.kept.keeps(body.patch)) return { ok: true, outcome: "counted", status: 200, rows: 0, dropped: body.strata.length };
  await deleteOldGlobalBuilds(db, pre.kept);
  if ((await globalBuildsBytes(db)) >= (options.maxBytes ?? GLOBAL_BUILDS_MAX_BYTES)) return { ok: false, outcome: "storage cap", status: 507, error: "the global builds' tables are over their storage cap" };
  const readAt = new Date(options.now ?? Date.now());
  await db.transaction(async (tx) => {
    await tx.execute(LOCK);
    for (let i = 0; i < body.strata.length; i += 200) {
      const chunk = body.strata.slice(i, i + 200).map((s) => ({ patch: body.patch, platform: s.platform, tier: s.tier, division: s.division, players: s.players, pages: s.pages, readAt }));
      await tx
        .insert(globalBuildPopulation)
        .values(chunk)
        .onConflictDoUpdate({ target: [globalBuildPopulation.patch, globalBuildPopulation.platform, globalBuildPopulation.tier, globalBuildPopulation.division], set: { players: sql`excluded.players`, pages: sql`excluded.pages`, readAt: sql`excluded.read_at` } });
    }
  });
  return { ok: true, outcome: "counted", status: 200, rows: body.strata.length, dropped: 0 };
}

/** Arena's augment names for a patch (replacing those stored under the same ids). */
export async function ingestNames(db: Db, body: NamesBody, options: IngestOptions = {}): Promise<IngestAnswer> {
  const pre = await preflight(db, options);
  if ("outcome" in pre) return pre;
  if (!pre.kept.keeps(body.patch)) return { ok: true, outcome: "counted", status: 200, rows: 0, dropped: body.names.length };
  await deleteOldGlobalBuilds(db, pre.kept);
  if ((await globalBuildsBytes(db)) >= (options.maxBytes ?? GLOBAL_BUILDS_MAX_BYTES)) return { ok: false, outcome: "storage cap", status: 507, error: "the global builds' tables are over their storage cap" };
  const unique = [...new Map(body.names.map((n) => [n.id, n])).values()];
  await db.transaction(async (tx) => {
    await tx.execute(LOCK);
    for (let i = 0; i < unique.length; i += 500) {
      await tx
        .insert(globalBuildNames)
        .values(unique.slice(i, i + 500).map((n) => ({ patch: body.patch, kind: "augment", id: n.id, name: n.name, rarity: n.rarity ?? "" })))
        .onConflictDoUpdate({ target: [globalBuildNames.patch, globalBuildNames.kind, globalBuildNames.id], set: { name: sql`excluded.name`, rarity: sql`excluded.rarity` } });
    }
  });
  return { ok: true, outcome: "counted", status: 200, rows: unique.length, dropped: 0 };
}

/** What the collector reads before it starts (GET /api/global-builds): counts, servers and times, and the team's accounts as keyed digests only. */
export interface CollectorState {
  ok: true;
  collection: { open: boolean; off: string[] };
  /** The app's current patch and the previous one (internal names), or null with none known. */
  currentPatch: string | null;
  previousPatch: string | null;
  /** The oldest patch kept (the second before the current one, within its season): a game of it or later counts. Optional for a collector reading an app on an older commit. */
  oldestPatch?: string | null;
  /** Each platform's cursor (the end of its last counted window), ISO. */
  cursors: Record<string, string>;
  /** The current patch's ladder sizes, stratum by stratum of the frame (Iron IV to Challenger: a stored stratum outside it, Master II among them, is left out), with when each was read. */
  population: Array<{ platform: string; tier: string; division: string; players: number; pages: number; readAt: string }>;
  /** Arena augment names stored for the current patch (a count). */
  names: number;
  /** The live data the cap counts, the cap, and the files' size (information only). */
  storage: { bytes: number; maxBytes: number; diskBytes: number };
  /** The team's own accounts as keyed digests (exclude.ts), only while the collection is open. */
  exclude: string[];
  /** The app's Riot key as a keyed digest (exclude.ts riotKeyToken), only while the collection is open: the collector reads nothing from Riot with another key. */
  keyToken: string | null;
}

/** The collector's state (counts, servers, times, and the team's accounts as digests while open). */
export async function collectorState(db: Db, secret: string, options: Pick<IngestOptions, "env" | "registered"> = {}): Promise<CollectorState> {
  const gate = ingestionGate(options.env ?? process.env, options.registered ?? GLOBAL_BUILDS_REGISTERED);
  const kept = await keptGlobalPatches(db);
  const [cursors, population, [names], bytes, diskBytes, accounts] = await Promise.all([
    db.select({ platform: globalBuildCursors.platform, windowEnd: globalBuildCursors.windowEnd }).from(globalBuildCursors),
    kept ? db.select().from(globalBuildPopulation).where(eq(globalBuildPopulation.patch, kept.current)) : Promise.resolve([]),
    kept ? db.select({ count: sql<number>`count(*)::int` }).from(globalBuildNames).where(eq(globalBuildNames.patch, kept.current)) : Promise.resolve([{ count: 0 }]),
    globalBuildsBytes(db),
    globalBuildsDiskBytes(db),
    gate.open ? db.select({ puuid: riotAccounts.puuid }).from(riotAccounts).where(eq(riotAccounts.ownerType, "player")) : Promise.resolve([]),
  ]);
  return {
    ok: true,
    collection: { open: gate.open, off: gate.off },
    currentPatch: kept?.current ?? null,
    previousPatch: kept?.previous ?? null,
    oldestPatch: kept?.oldest ?? null,
    cursors: Object.fromEntries(cursors.filter((c) => GLOBAL_PLATFORMS.includes(c.platform)).map((c) => [c.platform, c.windowEnd.toISOString()])),
    population: population.filter((p) => GLOBAL_PLATFORMS.includes(p.platform) && isFrameStratum(p)).map((p) => ({ platform: p.platform, tier: p.tier, division: p.division, players: p.players, pages: p.pages, readAt: p.readAt.toISOString() })),
    names: Number(names?.count ?? 0),
    storage: { bytes, maxBytes: GLOBAL_BUILDS_MAX_BYTES, diskBytes },
    exclude: [...new Set(accounts.flatMap((a) => (a.puuid ? [excludeToken(secret, a.puuid)] : [])))],
    keyToken: gate.open ? riotKeyToken(secret, (options.env ?? process.env).RIOT_API_KEY) : null,
  };
}
