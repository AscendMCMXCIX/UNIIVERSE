import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { globalBuildNames, globalBuildTotals, globalBuilds } from "@/server/db/schema";
import { AUGMENT_RARITIES, isCollectedCategory, type AugmentRarity, type GlobalBuildName, type GlobalBuildRow, type GlobalBuildTotals, type GlobalRole } from "@/domain/global-builds";

/*
  The global builds' tables (docs/GLOBAL_BUILDS.md, "Storage"; migration 0073): the page's read and
  the state's sizes. Counts only: nothing here takes or returns a player, a match or a Riot ID. The
  writes (the ingestion route's merge, the cursors, the retention and the cap) are the collection's
  (phase 2).
*/

/** The most these tables may take on disk, bloat included (the design's cap); over it the ingestion route writes nothing. */
export const GLOBAL_BUILDS_MAX_BYTES = 60 * 1024 * 1024;
/** Every table of the feature: the cap counts them all. */
export const GLOBAL_BUILD_TABLES = ["global_builds", "global_build_totals", "global_build_cursors", "global_build_population", "global_build_names"] as const;

const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];
const iso = (d: Date | string | null | undefined): string | null => (d ? (d instanceof Date ? d : new Date(d)).toISOString() : null);

/** What the page needs of one champion: its rows on the window's patches (every category), the categories' totals on them, and the names of the augments its Arena rows hold. */
export interface ChampionGlobalBuilds {
  rows: GlobalBuildRow[];
  totals: GlobalBuildTotals[];
  names: GlobalBuildName[];
}

/**
 * One champion's stored counts on `patches` (internal names; the current and previous patch), every
 * category: its rows as a range of the key (it leads with the champion), the totals of those
 * patches, and only the augment names its Arena rows hold (a few hundred bytes, not the patch's
 * whole list). JSON-safe (dates as ISO strings), so the page can cache it. Throws on a database
 * failure (the loader turns that into the "unavailable" view).
 */
export async function readChampionGlobalBuilds(db: Db, input: { champion: number; patches: readonly string[] }): Promise<ChampionGlobalBuilds> {
  const patches = [...new Set(input.patches)];
  if (!patches.length || !Number.isInteger(input.champion)) return { rows: [], totals: [], names: [] };
  const patchList = sql.join(
    patches.map((p) => sql`${p}`),
    sql`, `,
  );
  const [rows, totals, names] = await Promise.all([
    db
      .select({ patch: globalBuilds.patch, category: globalBuilds.category, champion: globalBuilds.champion, role: globalBuilds.role, n: globalBuilds.n, w: globalBuilds.w, w2: globalBuilds.w2, ww: globalBuilds.ww, tl: globalBuilds.tl, kinds: globalBuilds.kinds })
      .from(globalBuilds)
      .where(and(eq(globalBuilds.champion, input.champion), inArray(globalBuilds.patch, patches))),
    db.select().from(globalBuildTotals).where(inArray(globalBuildTotals.patch, patches)),
    db.execute(sql`
      SELECT n.patch, n.kind, n.id, n.name, n.rarity
      FROM global_build_names n
      WHERE n.kind = 'augment' AND n.patch IN (${patchList})
        AND n.id IN (
          SELECT (e ->> 0)::int
          FROM global_builds g, jsonb_array_elements(COALESCE(g.kinds -> 'augment', '[]'::jsonb)) e
          WHERE g.champion = ${input.champion} AND g.patch IN (${patchList}) AND g.category = 'arena' AND e ->> 0 ~ '^[0-9]{1,5}$'
        )`),
  ]);
  return {
    rows: rows.filter((r) => isCollectedCategory(r.category)).map((r) => ({ ...r, category: r.category as GlobalBuildRow["category"], role: r.role as GlobalRole, kinds: r.kinds ?? {} })),
    totals: totals
      .filter((t) => isCollectedCategory(t.category))
      .map((t) => ({ patch: t.patch, category: t.category as GlobalBuildTotals["category"], n: t.n, w: t.w, platforms: Array.isArray(t.platforms) ? t.platforms : [], tiers: Array.isArray(t.tiers) ? t.tiers : [], firstWindow: iso(t.firstWindow), lastWindow: iso(t.lastWindow) })),
    names: rowsOf<{ patch: string; kind: string; id: number | string; name: string; rarity: string }>(names).map((n) => ({ patch: n.patch, kind: "augment" as const, id: Number(n.id), name: n.name, rarity: (AUGMENT_RARITIES as readonly string[]).includes(n.rarity) ? (n.rarity as AugmentRarity) : null })),
  };
}

/** The tables' size on disk with their indexes and TOAST (bytes): what the cap counts. */
export async function globalBuildsBytes(db: Db): Promise<number> {
  const [row] = rowsOf<{ bytes: number | string }>(
    await db.execute(sql`SELECT ${sql.raw(GLOBAL_BUILD_TABLES.map((t) => `pg_total_relation_size('${t}')`).join(" + "))} AS bytes`),
  );
  return Number(row?.bytes ?? 0);
}

/** Every category's sample per patch, newest first: Admin's lines (counts and servers only). */
export async function globalBuildsTotals(db: Db): Promise<GlobalBuildTotals[]> {
  const rows = await db.select().from(globalBuildTotals);
  return rows
    .filter((t) => isCollectedCategory(t.category))
    .map((t) => ({ patch: t.patch, category: t.category as GlobalBuildTotals["category"], n: t.n, w: t.w, platforms: Array.isArray(t.platforms) ? t.platforms : [], tiers: Array.isArray(t.tiers) ? t.tiers : [], firstWindow: iso(t.firstWindow), lastWindow: iso(t.lastWindow) }))
    .sort((a, b) => b.patch.localeCompare(a.patch, undefined, { numeric: true }) || a.category.localeCompare(b.category));
}

/** Seeds or replaces whole rows, totals and names (the in-memory demo and the tests; the collection's merge is the ingestion route's). */
export async function putGlobalBuilds(db: Db, data: { rows?: readonly GlobalBuildRow[]; totals?: readonly GlobalBuildTotals[]; names?: readonly GlobalBuildName[] }): Promise<void> {
  const rows = data.rows ?? [];
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200).map((r) => ({ patch: r.patch, category: r.category, champion: r.champion, role: r.role, n: r.n, w: r.w, w2: r.w2, ww: r.ww, tl: r.tl, kinds: r.kinds }));
    await db
      .insert(globalBuilds)
      .values(chunk)
      .onConflictDoUpdate({ target: [globalBuilds.champion, globalBuilds.patch, globalBuilds.category, globalBuilds.role], set: { n: sql`excluded.n`, w: sql`excluded.w`, w2: sql`excluded.w2`, ww: sql`excluded.ww`, tl: sql`excluded.tl`, kinds: sql`excluded.kinds`, updatedAt: sql`now()` } });
  }
  for (const t of data.totals ?? []) {
    const values = { patch: t.patch, category: t.category, n: t.n, w: t.w, platforms: t.platforms, tiers: t.tiers, firstWindow: t.firstWindow ? new Date(t.firstWindow) : null, lastWindow: t.lastWindow ? new Date(t.lastWindow) : null };
    await db
      .insert(globalBuildTotals)
      .values(values)
      .onConflictDoUpdate({ target: [globalBuildTotals.patch, globalBuildTotals.category], set: { n: values.n, w: values.w, platforms: values.platforms, tiers: values.tiers, firstWindow: values.firstWindow, lastWindow: values.lastWindow, updatedAt: new Date() } });
  }
  const names = data.names ?? [];
  if (names.length)
    await db
      .insert(globalBuildNames)
      .values(names.map((n) => ({ patch: n.patch, kind: n.kind, id: n.id, name: n.name, rarity: n.rarity ?? "" })))
      .onConflictDoUpdate({ target: [globalBuildNames.patch, globalBuildNames.kind, globalBuildNames.id], set: { name: sql`excluded.name`, rarity: sql`excluded.rarity` } });
}
