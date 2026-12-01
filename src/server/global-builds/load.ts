import { unstable_cache, revalidateTag } from "next/cache";
import type { Db } from "@/server/db/types";
import { getDbHandle } from "@/server/db/client";
import { getCurrentPatch, listPatchesDesc } from "@/server/repositories/champions";
import { loadRiotAssets } from "@/server/riot/static/assets";
import { iconResolver } from "@/server/riot/static/build-icons";
import { log } from "@/server/observability/log";
import { cachedFor } from "@/server/observability/cache";
import { patchFromVersion, publicPatchName, recentPatches } from "@/domain/patch";
import type { IconResolver } from "@/domain/build-icons";
import { GLOBAL_BUILDS_FORMAT, globalBuildsViews, RANK_GROUPS, unavailableGlobalBuilds, WINDOW_PATCHES, type GlobalBuildsView, type GlobalBuildsViews, type GlobalCategory, type GlobalPatchWindow } from "@/domain/global-builds";
import { readChampionGlobalBuilds, type ChampionGlobalBuilds } from "./store";

/*
  Champion Intel's global builds for one champion (docs/GLOBAL_BUILDS.md, "What the page shows"),
  built on the server: the patch window (the current patch and the two before it, never across a
  season: domain/patch recentPatches), the stored counts pooled over it (one read per champion,
  store.ts, every rank group at once), and each category's view, and Summoner's Rift's in each rank
  group, with every id made an icon with its name (domain/global-builds).

  - No permission gate here: the counts hold nothing about any member or any player (anonymous
    weighted counts of a public sample); the page decides who sees the page.
  - Nothing without the game's current patch from Data Dragon (the offline fixture knows none): null,
    so the page shows no section, as the team's builds did.
  - The read is cached for CACHE_SECONDS in Next's data cache, shared by every server instance (a
    per-instance cache would miss on every cold instance), keyed by the champion, the patch window
    and GLOBAL_BUILDS_FORMAT, tagged GLOBAL_BUILDS_CACHE_TAG (the ingestion route may drop it after a
    write). Only on the production database: the in-memory demo (seeded afresh at every start and
    read by the browser tests) reads each time.
  - Never throws: a failure is logged (the error only: no identifier) and every collected category
    says "unavailable"; ARAM: Mayhem's line needs no data and stays.
*/

export const GLOBAL_BUILDS_CACHE_TAG = "global-builds";
/** The counts change once a day while collection is on (one ingestion per platform window): an hour. */
const CACHE_SECONDS = 3600;

/** The champion asked for: Riot's numeric key (the rows' key) and the name the page shows. */
export interface GlobalBuildsChampion {
  key: number;
  name: string;
}

/** Whether reads go through Next's data cache: inside the Next server, on the production database only. */
async function sharedCacheFor(db: Db): Promise<boolean> {
  if (!process.env.NEXT_RUNTIME) return false;
  try {
    const handle = await getDbHandle();
    return handle.db === db && handle.mode === "postgres";
  } catch {
    return false;
  }
}

/** The read's cache key: the champion, the window's patches, the rank groups read (every one: the page switches between them without a request) and the contract's revision. */
export function globalBuildsCacheKey(champion: number, window: GlobalPatchWindow): string[] {
  return ["global-builds", String(GLOBAL_BUILDS_FORMAT), String(champion), window.patches.join("+"), RANK_GROUPS.join("+")];
}

async function readCached(db: Db, champion: number, window: GlobalPatchWindow): Promise<ChampionGlobalBuilds> {
  // The counts pooled over the window, then the pooled kinds of only the keys the views show (store.ts).
  const read = () => readChampionGlobalBuilds(db, { champion, patches: window.patches, window });
  return (await sharedCacheFor(db)) ? unstable_cache(read, globalBuildsCacheKey(champion, window), { revalidate: CACHE_SECONDS, tags: [GLOBAL_BUILDS_CACHE_TAG] })() : read();
}

/**
 * The icons for the window's views: an item or rune the static data cannot name is left out of the
 * choices (domain/global-builds, removed since an older patch of the window) only when that data is
 * the current patch's own; an older copy (a new patch's files not stored yet) would hide the new
 * patch's new items, so then everything counts as named (and draws as a stand-in, as before).
 */
export function windowIcons(icons: IconResolver, assetsVersion: string | null, currentPatch: string): IconResolver {
  return assetsVersion && patchFromVersion(assetsVersion) === currentPatch ? icons : { ...icons, known: undefined };
}

/**
 * Every category's view of one champion, or null without the game's current patch from Data
 * Dragon. Never throws: a failure is the "unavailable" views.
 */
export async function loadGlobalBuilds(db: Db, champion: GlobalBuildsChampion): Promise<GlobalBuildsViews | null> {
  let currentPatch: string | null = null;
  try {
    const current = await getCurrentPatch(db);
    if (!current || current.isFixture) return null;
    currentPatch = current.patch;
    // The known patches (cached with the current patch's cache name, so a new patch drops it too) and the names and icons every match view already reads.
    const [known, assets] = await Promise.all([cachedFor("patch:known", 10 * 60_000, () => listPatchesDesc(db), db), loadRiotAssets(db)]);
    const window: GlobalPatchWindow = { current: current.patch, patches: recentPatches(current.patch, known, WINDOW_PATCHES) };
    const stored = await readCached(db, champion.key, window);
    return globalBuildsViews({ championName: champion.name, window, ...stored, icons: windowIcons(iconResolver(assets), assets?.version ?? null, current.patch) });
  } catch (err) {
    log("error", "global-builds.failed", { error: err });
    return unavailableGlobalBuilds(champion.name, currentPatch ? publicPatchName(currentPatch) : null);
  }
}

/** One category's view of one champion (the same read), or null without a current patch. */
export async function loadGlobalBuildsView(db: Db, champion: GlobalBuildsChampion, category: GlobalCategory): Promise<GlobalBuildsView | null> {
  return (await loadGlobalBuilds(db, champion))?.views[category] ?? null;
}

/** Drops every cached read (after an ingestion's write). Only inside a request of the Next server; elsewhere there is no data cache to drop. */
export function forgetGlobalBuilds(): void {
  try {
    revalidateTag(GLOBAL_BUILDS_CACHE_TAG, { expire: 0 });
  } catch {
    // Outside a request of the Next server: nothing cached here.
  }
}
