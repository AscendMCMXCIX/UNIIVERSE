import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { globalBuildNames, globalBuildTotals, globalBuilds } from "@/server/db/schema";
import { ALL_RANKS, ALL_ROLE, allRanksRows, AUGMENT_RARITIES, isCollectedCategory, PATCH_FORMAT, poolRows, RANK_GROUPS, shownRowKeys, STORED_VALUES_PER_KIND, validGroup, validTotalsGroup, WINDOW_PATCHES, type AugmentRarity, type CollectedCategory, type GlobalBuildName, type GlobalBuildRow, type GlobalBuildTotals, type GlobalPatchWindow, type GlobalRole, type StoredRankGroup } from "@/domain/global-builds";
import { comparePatches, recentPatches } from "@/domain/patch";
import { getCurrentPatch, listPatchesDesc } from "@/server/repositories/champions";

/*
  The global builds' tables (docs/GLOBAL_BUILDS.md, "Storage"; migration 0073): the page's read (the
  window's rows pooled), the state's sizes, the kept patches and the retention. Counts only: nothing here takes or returns a
  player, a match or a Riot ID. The collection's writes (the merge, the cursors) are the ingestion
  route's (ingest.ts).
*/

/** The most live data these tables may hold (the design's cap, raised from 60 MB with the window of three patches on 1 Dec 2026: docs/HOSTING_USAGE.md; globalBuildsBytes); over it the ingestion route writes nothing. */
export const GLOBAL_BUILDS_MAX_BYTES = 90 * 1024 * 1024;
/** What globalBuildsBytes counts for a global_builds row besides its kinds: its other columns, the tuple's header and its primary key's index entry (about 100 bytes, rounded up). */
export const ROW_OVERHEAD_BYTES = 128;
/** Every table of the feature: the cap counts them all. */
export const GLOBAL_BUILD_TABLES = ["global_builds", "global_build_totals", "global_build_cursors", "global_build_population", "global_build_names"] as const;

const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];
const iso = (d: Date | string | null | undefined): string | null => (d ? (d instanceof Date ? d : new Date(d)).toISOString() : null);

/** What the page needs of one champion: its rows on the window's patches (every category and rank group), the categories' totals on them (per rank group), and the names of the augments its Arena rows hold. */
export interface ChampionGlobalBuilds {
  rows: GlobalBuildRow[];
  totals: GlobalBuildTotals[];
  names: GlobalBuildName[];
}

/**
 * One champion's stored counts on `patches` (internal names), every category: its rows as a range
 * of the key (it leads with the champion), the totals of those patches, and only the augment names
 * its Arena rows hold (a few hundred bytes, not the patch's whole list). JSON-safe (dates as ISO
 * strings), so the page can cache it. Throws on a database failure (the loader turns that into the
 * "unavailable" view).
 *
 * Without `window`, every row per patch with its kinds (the tests' and the ingestion's checks).
 * With `window` (the page's read), the window's rows pooled (domain/global-builds poolRows), in two
 * steps: every row's counts first (a few hundred bytes each), pooled per rank group, and Summoner's
 * Rift's groups also added up as All ranks (rows of the group ALL_RANKS: allRanksRows); then, for
 * only the keys the views show (shownRowKeys: the roles with enough games in the window, for All
 * ranks and in each group, Arena's and ARAM's row), their kinds pooled over the window's patches
 * (and, for All ranks, its groups) inside the database (pooledKindsStatement), so each shown key
 * costs one pooled row's kinds (about the size of one stored row), not every patch's and group's
 * rows, and the roles it does not show cost nothing. The other keys come with no kinds, which the
 * views never read.
 */
export async function readChampionGlobalBuilds(db: Db, input: { champion: number; patches: readonly string[]; window?: GlobalPatchWindow }): Promise<ChampionGlobalBuilds> {
  const patches = [...new Set(input.patches)];
  if (!patches.length || !Number.isInteger(input.champion)) return { rows: [], totals: [], names: [] };
  const patchList = sql.join(
    patches.map((p) => sql`${p}`),
    sql`, `,
  );
  const ofChampion = and(eq(globalBuilds.champion, input.champion), inArray(globalBuilds.patch, patches));
  const counts = { patch: globalBuilds.patch, category: globalBuilds.category, champion: globalBuilds.champion, role: globalBuilds.role, group: globalBuilds.rankGroup, n: globalBuilds.n, w: globalBuilds.w, w2: globalBuilds.w2, ww: globalBuilds.ww, tl: globalBuilds.tl };
  const namesOf = (arenaRows: SQL) =>
    db.execute(sql`
      SELECT n.patch, n.kind, n.id, n.name, n.rarity
      FROM global_build_names n
      WHERE n.kind = 'augment' AND n.patch IN (${patchList})
        AND n.id IN (
          SELECT (e ->> 0)::int
          FROM global_builds g, jsonb_array_elements(COALESCE(g.kinds -> 'augment', '[]'::jsonb)) e
          WHERE g.champion = ${input.champion} AND g.category = 'arena' AND ${arenaRows} AND e ->> 0 ~ '^[0-9]{1,5}$'
        )`);
  const [countRows, totals] = await Promise.all([
    input.window ? db.select(counts).from(globalBuilds).where(ofChampion) : db.select({ ...counts, kinds: globalBuilds.kinds }).from(globalBuilds).where(ofChampion),
    db.select().from(globalBuildTotals).where(inArray(globalBuildTotals.patch, patches)),
  ]);
  // A row of a group its category does not have (a Summoner's Rift row of "all", which 0075's default would give a row stored before it) is left out.
  const stored = (countRows as Array<(typeof countRows)[number] & { kinds?: GlobalBuildRow["kinds"] | null }>)
    .filter((r) => isCollectedCategory(r.category) && validGroup(r.category, r.group))
    .map((r) => ({ ...r, category: r.category as CollectedCategory, role: r.role as GlobalRole, group: r.group as StoredRankGroup, kinds: r.kinds ?? {} }));
  let rows: GlobalBuildRow[];
  let names: unknown;
  if (!input.window) {
    rows = stored;
    names = await namesOf(sql`g.patch IN (${patchList})`);
  } else {
    const window = { current: input.window.current, patches: input.window.patches.filter((p) => patches.includes(p)) };
    // Each group's rows pooled over the window, and Summoner's Rift's All ranks: its groups' rows added up.
    rows = [...poolRows(stored, window), ...poolRows(allRanksRows(stored), window)];
    const keys = shownRowKeys(rows, window);
    const [kindRows, nameRows] = await Promise.all([keys.length ? db.execute(pooledKindsStatement(input.champion, window.patches, keys)) : Promise.resolve([]), keys.some((k) => k.category === "arena") ? namesOf(sql`g.patch IN (${patchList}) AND g.role = ${ALL_ROLE}`) : Promise.resolve([])]);
    const kindsOf = new Map(rowsOf<{ category: string; role: string; rank_group: string; kinds: GlobalBuildRow["kinds"] | string | null }>(kindRows).map((k) => [`${k.category}|${k.role}|${k.rank_group}`, (typeof k.kinds === "string" ? JSON.parse(k.kinds) : k.kinds) ?? {}]));
    rows = rows.map((r) => ({ ...r, kinds: kindsOf.get(`${r.category}|${r.role}|${r.group}`) ?? {} }));
    names = nameRows;
  }
  return {
    rows,
    totals: totals
      .filter((t) => isCollectedCategory(t.category) && validTotalsGroup(t.category, t.rankGroup))
      .map((t) => ({ patch: t.patch, category: t.category as GlobalBuildTotals["category"], group: t.rankGroup as StoredRankGroup, n: t.n, w: t.w, platforms: Array.isArray(t.platforms) ? t.platforms : [], tiers: Array.isArray(t.tiers) ? t.tiers : [], firstWindow: iso(t.firstWindow), lastWindow: iso(t.lastWindow) })),
    names: rowsOf<{ patch: string; kind: string; id: number | string; name: string; rarity: string }>(names).map((n) => ({ patch: n.patch, kind: "augment" as const, id: Number(n.id), name: n.name, rarity: (AUGMENT_RARITIES as readonly string[]).includes(n.rarity) ? (n.rarity as AugmentRarity) : null })),
  };
}

/**
 * domain/global-builds poolRows for the kinds, in SQL: one champion's rows of `keys` (category, role
 * and rank group; Summoner's Rift's ALL_RANKS takes every rank group's rows, as allRanksRows does) on
 * `patches`, each kind's entries summed by value over the patches (and groups), then its total and
 * its STORED_VALUES_PER_KIND heaviest (w, then seats, then the value in byte order, as byWeight)
 * kept, total first and then by weight; one row back per key with its pooled kinds. Weights add as
 * float8, as JavaScript adds them (the order of the sums may differ in the last digit: tests/db
 * compares the two to that precision). Runs on PGlite too (the in-memory demo).
 */
function pooledKindsStatement(champion: number, patches: readonly string[], keys: ReadonlyArray<{ category: string; role: string; group: string }>) {
  const groups = sql.join(
    RANK_GROUPS.map((g) => sql`${g}`),
    sql`, `,
  );
  return sql`
    SELECT p.category, p.role, p.grp AS rank_group, jsonb_object_agg(p.kind, p.entries) AS kinds
    FROM (
      SELECT v.category, v.role, v.grp, v.kind, jsonb_agg(jsonb_build_array(v.value, v.n, v.w, v.w2, v.ww) ORDER BY v.value <> '', v.w DESC, v.n DESC, v.value COLLATE "C") AS entries
      FROM (
        SELECT k.category, k.role, k.grp, kv.key AS kind, e ->> 0 AS value,
          sum((e ->> 1)::integer)::integer AS n, sum((e ->> 2)::double precision) AS w, sum((e ->> 3)::double precision) AS w2, sum((e ->> 4)::double precision) AS ww,
          row_number() OVER (PARTITION BY k.category, k.role, k.grp, kv.key, (e ->> 0) = '' ORDER BY sum((e ->> 2)::double precision) DESC, sum((e ->> 1)::integer) DESC, (e ->> 0) COLLATE "C") AS heaviest
        FROM (VALUES ${sql.join(
          keys.map((k) => sql`(${k.category}::text, ${k.role}::text, ${k.group}::text)`),
          sql`, `,
        )}) AS k(category, role, grp)
          JOIN global_builds g ON g.category = k.category AND g.role = k.role
            AND (CASE WHEN k.category = 'rift' AND k.grp = ${ALL_RANKS} THEN g.rank_group IN (${groups}) ELSE g.rank_group = k.grp END),
          jsonb_each(coalesce(g.kinds, '{}'::jsonb)) AS kv, jsonb_array_elements(kv.value) AS e
        WHERE g.champion = ${champion}
          AND g.patch IN (${sql.join(
            patches.map((p) => sql`${p}`),
            sql`, `,
          )})
        GROUP BY k.category, k.role, k.grp, kv.key, e ->> 0
      ) v
      WHERE v.value = '' OR v.heaviest <= ${STORED_VALUES_PER_KIND}::integer
      GROUP BY v.category, v.role, v.grp, v.kind
    ) p
    GROUP BY p.category, p.role, p.grp`;
}

/**
 * The tables' live data (bytes): what the cap counts. Each global_builds row's kinds as stored
 * (compressed or in TOAST: pg_column_size reads the size from the value's header and fetches
 * nothing) and ROW_OVERHEAD_BYTES for the rest of it, and the four small tables' rows. Unlike the
 * files' size (globalBuildsDiskBytes), it falls as soon as the retention deletes a patch: the dead
 * versions every merge leaves until autovacuum reuses their space never lock the writes out.
 * One number back: no row leaves the database.
 */
export async function globalBuildsBytes(db: Db): Promise<number> {
  const [row] = rowsOf<{ bytes: number | string }>(
    await db.execute(sql`
      SELECT (SELECT coalesce(sum(pg_column_size(g.kinds)), 0) + count(*) * ${ROW_OVERHEAD_BYTES}::integer FROM global_builds g)
           + (SELECT coalesce(sum(pg_column_size(t.*)), 0) FROM global_build_totals t)
           + (SELECT coalesce(sum(pg_column_size(c.*)), 0) FROM global_build_cursors c)
           + (SELECT coalesce(sum(pg_column_size(p.*)), 0) FROM global_build_population p)
           + (SELECT coalesce(sum(pg_column_size(n.*)), 0) FROM global_build_names n) AS bytes`),
  );
  return Number(row?.bytes ?? 0);
}

/** The tables' size on disk with their indexes and TOAST, free and dead space included (bytes): Admin's and the state's information, never the cap. */
export async function globalBuildsDiskBytes(db: Db): Promise<number> {
  const [row] = rowsOf<{ bytes: number | string }>(
    await db.execute(sql`SELECT ${sql.raw(GLOBAL_BUILD_TABLES.map((t) => `pg_total_relation_size('${t}')`).join(" + "))} AS bytes`),
  );
  return Number(row?.bytes ?? 0);
}

/** Every category's sample per patch and rank group, newest first: Admin's lines (counts and servers only). */
export async function globalBuildsTotals(db: Db): Promise<GlobalBuildTotals[]> {
  const rows = await db.select().from(globalBuildTotals);
  return rows
    .filter((t) => isCollectedCategory(t.category) && validTotalsGroup(t.category, t.rankGroup))
    .map((t) => ({ patch: t.patch, category: t.category as GlobalBuildTotals["category"], group: t.rankGroup as StoredRankGroup, n: t.n, w: t.w, platforms: Array.isArray(t.platforms) ? t.platforms : [], tiers: Array.isArray(t.tiers) ? t.tiers : [], firstWindow: iso(t.firstWindow), lastWindow: iso(t.lastWindow) }))
    .sort((a, b) => b.patch.localeCompare(a.patch, undefined, { numeric: true }) || a.category.localeCompare(b.category));
}

/** Seeds or replaces whole rows, totals and names (the in-memory demo and the tests; the collection's merge is the ingestion route's). */
export async function putGlobalBuilds(db: Db, data: { rows?: readonly GlobalBuildRow[]; totals?: readonly GlobalBuildTotals[]; names?: readonly GlobalBuildName[] }): Promise<void> {
  const rows = data.rows ?? [];
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200).map((r) => ({ patch: r.patch, category: r.category, champion: r.champion, role: r.role, rankGroup: r.group, n: r.n, w: r.w, w2: r.w2, ww: r.ww, tl: r.tl, kinds: r.kinds }));
    await db
      .insert(globalBuilds)
      .values(chunk)
      .onConflictDoUpdate({ target: [globalBuilds.champion, globalBuilds.patch, globalBuilds.category, globalBuilds.role, globalBuilds.rankGroup], set: { n: sql`excluded.n`, w: sql`excluded.w`, w2: sql`excluded.w2`, ww: sql`excluded.ww`, tl: sql`excluded.tl`, kinds: sql`excluded.kinds`, updatedAt: sql`now()` } });
  }
  for (const t of data.totals ?? []) {
    const values = { patch: t.patch, category: t.category, rankGroup: t.group, n: t.n, w: t.w, platforms: t.platforms, tiers: t.tiers, firstWindow: t.firstWindow ? new Date(t.firstWindow) : null, lastWindow: t.lastWindow ? new Date(t.lastWindow) : null };
    await db
      .insert(globalBuildTotals)
      .values(values)
      .onConflictDoUpdate({ target: [globalBuildTotals.patch, globalBuildTotals.category, globalBuildTotals.rankGroup], set: { n: values.n, w: values.w, platforms: values.platforms, tiers: values.tiers, firstWindow: values.firstWindow, lastWindow: values.lastWindow, updatedAt: new Date() } });
  }
  const names = data.names ?? [];
  if (names.length)
    await db
      .insert(globalBuildNames)
      .values(names.map((n) => ({ patch: n.patch, kind: n.kind, id: n.id, name: n.name, rarity: n.rarity ?? "" })))
      .onConflictDoUpdate({ target: [globalBuildNames.patch, globalBuildNames.kind, globalBuildNames.id], set: { name: sql`excluded.name`, rarity: sql`excluded.rarity` } });
}

/** The patches the app keeps: its current patch from Data Dragon and the two before it (the window the page counts together, WINDOW_PATCHES); a newer patch (Riot's patch day, before Data Dragon has it) is kept too. */
export interface KeptPatches {
  current: string;
  /** The patch before the current one (the collector's state carries it besides oldestPatch, for a runner on an older commit). */
  previous: string | null;
  /** The window's patches, newest first (domain/patch recentPatches: the current one first, never across a season). */
  window: string[];
  /** The oldest patch kept: the window's last. */
  oldest: string;
  /** Whether a patch's counts are kept: the oldest patch of the window or any later one. */
  keeps(patch: string): boolean;
  /** The kept patches among some rows' (for a read of their stored rows). */
  patchesIn(rows: ReadonlyArray<{ patch: string }>): string[];
}

/** The kept patches, or null while the app knows no current patch (the offline fixture's is none): then nothing is written or deleted. */
export async function keptGlobalPatches(db: Db): Promise<KeptPatches | null> {
  const current = await getCurrentPatch(db);
  if (!current || current.isFixture || !PATCH_FORMAT.test(current.patch)) return null;
  const window = recentPatches(current.patch, await listPatchesDesc(db), WINDOW_PATCHES);
  const oldest = window[window.length - 1]!;
  const keeps = (patch: string) => PATCH_FORMAT.test(patch) && comparePatches(patch, oldest) >= 0;
  return { current: current.patch, previous: window[1] ?? null, window, oldest, keeps, patchesIn: (rows) => [...new Set(rows.map((r) => r.patch))].filter(keeps) };
}

/**
 * The retention (the privacy notice's "Kept"): deletes every table's rows of patches older than the
 * window, the two patches before the current one (so a patch's counts go about six weeks after it
 * began, when the third patch after it arrives). Nothing without a current patch (never
 * everything). Run before each ingestion's write and by the daily housekeeping (jobs/integrity.ts),
 * whether or not the collection runs. Gives the rows deleted (a count).
 */
export async function deleteOldGlobalBuilds(db: Db, kept: KeptPatches | null): Promise<number> {
  if (!kept) return 0;
  const stored = rowsOf<{ patch: string }>(
    await db.execute(sql`SELECT patch FROM global_builds UNION SELECT patch FROM global_build_totals UNION SELECT patch FROM global_build_names UNION SELECT patch FROM global_build_population`),
  ).map((r) => r.patch);
  const old = stored.filter((p) => !kept.keeps(p));
  if (!old.length) return 0;
  const list = sql.join(
    old.map((p) => sql`${p}`),
    sql`, `,
  );
  const [row] = rowsOf<{ deleted: number | string }>(
    await db.execute(sql`
      WITH a AS (DELETE FROM global_builds WHERE patch IN (${list}) RETURNING 1),
           b AS (DELETE FROM global_build_totals WHERE patch IN (${list}) RETURNING 1),
           c AS (DELETE FROM global_build_names WHERE patch IN (${list}) RETURNING 1),
           d AS (DELETE FROM global_build_population WHERE patch IN (${list}) RETURNING 1)
      SELECT (SELECT count(*) FROM a) + (SELECT count(*) FROM b) + (SELECT count(*) FROM c) + (SELECT count(*) FROM d) AS deleted`),
  );
  return Number(row?.deleted ?? 0);
}

/** deleteOldGlobalBuilds with the kept patches read from the database: the daily housekeeping's step. */
export async function pruneGlobalBuilds(db: Db): Promise<number> {
  return deleteOldGlobalBuilds(db, await keptGlobalPatches(db));
}
