import { defineJob, type JobContext } from "./registry";
import { DataDragonProvider } from "@/server/riot/static/ddragon";
import { FixtureStaticProvider } from "@/server/riot/static/fixture";
import { syncStaticData } from "@/server/riot/static/sync";
import { checkSkinSplashes, remapSkinSelections } from "@/server/riot/static/skin-art";
import { StaticValidationError, syncRiotAssets } from "@/server/riot/static/assets";
import { invalidateChampionMap } from "@/server/champions/map";
import { invalidateChampionCaches } from "@/server/repositories/champions";
import { invalidateCache } from "@/server/observability/cache";
import { ensureStaticDigests } from "@/server/riot/static/digests";
import { seedChampionAbilitiesFromFixture, syncChampionAbilities, type AbilitySyncResult } from "@/server/riot/static/abilities";
import { ensureRangeReviewCounts, type RangeReviewCounts } from "@/server/riot/static/range-review";
import { shardNamesOffline, syncShardNames, type ShardSyncResult } from "@/server/riot/static/shard-names";

/** The longest the champion abilities may take inside a run (their files are requested only on a new version or a first fill). */
const ABILITY_SYNC_MS = 30_000;
/** The time a run must have left to ask CommunityDragon for the shards' names (four requests of 6 s at the worst). */
const SHARD_SYNC_MS = 30_000;

/**
 * Version check + champion sync. Cheap when nothing changed (one request). When a new version
 * is detected it syncs champions and skins, records the new patch and clears the relevant
 * caches. Also registered as "version-check" for a clearer schedule entry.
 */
async function run(ctx: Pick<JobContext, "db" | "log" | "startedAt" | "budgetMs">, force: boolean) {
  const provider = new DataDragonProvider();
  // The browser tests' server reads one Data Dragon version (DDRAGON_VERSION); a run says so, as the
  // champions, patch, abilities and item names below all come from that version.
  if (provider.pinnedVersion) ctx.log(`Data Dragon pinned to ${provider.pinnedVersion} (DDRAGON_VERSION): no newer version is read.`);
  const result = await syncStaticData(ctx.db, provider, { force, fixture: new FixtureStaticProvider(), log: ctx.log });
  if (result.changed) {
    invalidateChampionMap();
    invalidateChampionCaches();
    invalidateCache("shell-facts");
  }
  // Champion Intel: each champion's abilities from Data Dragon, once per game version, from the
  // detail files the champion sync just read (the missing ones are requested); the committed
  // offline copy when the champions came from the offline fixture. When nothing changed it is one
  // statement, which reads the stored abilities once. Its own failure never stops the rest of the run.
  let abilities: AbilitySyncResult | null = null;
  try {
    if (result.usedFixture) abilities = await seedChampionAbilitiesFromFixture(ctx.db, { log: ctx.log });
    else if (result.ok && !result.degraded && result.version) {
      const deadline = Math.min(ctx.startedAt + ctx.budgetMs, Date.now() + ABILITY_SYNC_MS);
      abilities = await syncChampionAbilities(ctx.db, result.version, { provider, details: result.championDetails, force, deadline, log: ctx.log });
    }
  } catch (err) {
    ctx.log(`Champion abilities not refreshed: ${(err as Error).message}`);
  }
  // Ability ranges (docs/CHAMPION_INTEL.md, "Ranges"): how the reviewed table stands against the
  // abilities just stored, counted once per version (and after a deploy that changes the table),
  // for Admin's Data & Integrations. One small read on an ordinary run; never fails the run.
  let ranges: RangeReviewCounts | null = null;
  if (abilities && !abilities.degraded) {
    try {
      ranges = await ensureRangeReviewCounts(ctx.db, abilities.version, { changed: abilities.changed, log: ctx.log });
    } catch (err) {
      ctx.log(`Ability range counts not recorded: ${(err as Error).message}`);
    }
  }
  // Card artwork: check splash images of real skins (bounded per run, and none started after the
  // job's budget) and move saved choices off chromas, duplicate images and missing art. Skipped
  // offline (fixture data has no skins).
  let skinArt: { checked: number; ok: number; missing: number; cardsMoved: number } | null = null;
  if (!result.usedFixture) {
    try {
      const checked = await checkSkinSplashes(ctx.db, { budget: 300, deadline: ctx.startedAt + ctx.budgetMs });
      const cardsMoved = await remapSkinSelections(ctx.db);
      skinArt = { ...checked, cardsMoved };
      if (checked.checked || cardsMoved) invalidateCache("champions:skins");
    } catch (err) {
      ctx.log(`Skin art check failed: ${(err as Error).message}`);
    }
  }
  if (result.skinsUpserted) invalidateCache("champions:skins");
  // Item, summoner spell and rune names for the match history (once per game version).
  // Validated before keeping (assets.ts, staticProblems): on a failure the last good copy stays, the
  // attempt is recorded for /api/health, and the run is degraded, saying why (counts only).
  let assetsUpdated = false;
  let assetsError: string | null = null;
  if (!result.usedFixture && result.version) {
    try {
      assetsUpdated = await syncRiotAssets(ctx.db, result.version);
    } catch (err) {
      assetsError = err instanceof StaticValidationError ? err.message : `Item/rune data not refreshed: ${(err as Error).message}`;
      ctx.log(assetsError);
    }
  }
  // The stat shards' names (shard-names.ts): CommunityDragon's perks.json once a patch, after the
  // item and rune names they are shown with. A failure keeps the stored names and never degrades the
  // run (a shard then keeps its earlier name, or its row's); the seeded demo stores its own copy and
  // asks nothing (shardNamesOffline).
  let shardNames: ShardSyncResult | null = null;
  if (!result.usedFixture && result.version && !shardNamesOffline()) {
    try {
      if (ctx.startedAt + ctx.budgetMs - Date.now() >= SHARD_SYNC_MS) {
        shardNames = await syncShardNames(ctx.db, result.version, { force });
        if (shardNames && !shardNames.source) ctx.log(`Stat shard names not read from CommunityDragon for ${shardNames.patch}; ${shardNames.kept} stored names kept, tried again after a day.`);
      } else ctx.log("Stat shard names not checked: too little of the run's time left.");
    } catch (err) {
      ctx.log(`Stat shard names not refreshed: ${(err as Error).message}`);
    }
  }
  // The per-version diff (Admin's Data & Integrations, /api/health): this patch's digests, once
  // (three Data Dragon files), after the abilities they read. A failure leaves the counts alone.
  let digests: number | null = null;
  if (!result.usedFixture && result.ok && !result.degraded && result.version && !abilities?.degraded) {
    try {
      digests = (await ensureStaticDigests(ctx.db, result.version))?.recorded ?? null;
    } catch (err) {
      ctx.log(`Patch digests not recorded: ${(err as Error).message}`);
    }
  }
  const summary = {
    digests,
    version: result.version,
    patch: result.patch,
    newPatch: result.newPatch,
    changed: result.changed,
    usedFixture: result.usedFixture,
    championsUpserted: result.championsUpserted,
    newChampions: result.newChampions,
    skinsUpserted: result.skinsUpserted ?? 0,
    skinArt,
    assetsUpdated,
    // Counts only: the patch, the path that answered (patch, latest, or null when neither did), how many ids it named and how many kept an earlier name. Null: nothing was due.
    shardNames,
    // Counts only: no champion is named in a job's output.
    abilities: abilities && {
      version: abilities.version,
      source: abilities.source,
      stored: abilities.stored,
      refreshed: abilities.refreshed,
      kept: abilities.kept,
      failed: abilities.failed,
      deferred: abilities.deferred,
      fetched: abilities.fetched,
      degraded: abilities.degraded,
    },
    // Counts only, when counted this run (a new version or table): what the page shows of the reviewed ranges.
    abilityRanges: ranges && {
      version: ranges.version,
      shown: ranges.shown,
      global: ranges.global,
      self: ranges.self,
      none: ranges.none,
      changedSinceReview: ranges.changedSinceReview,
      hiddenSinceReview: ranges.hiddenSinceReview,
      notReviewed: ranges.notReviewed,
      noRangeYet: ranges.noRangeYet,
    },
  };
  if (!result.ok) return { ok: false, error: result.error, summary };
  const error = [result.error, abilities?.error, assetsError].filter(Boolean).join(" ") || undefined;
  return { ok: true, degraded: result.degraded || Boolean(abilities?.degraded) || assetsError !== null, error, summary };
}

defineJob({
  key: "version-check",
  kind: "refresh",
  description: "Check Data Dragon for a new game version and sync champions when one appears.",
  defaultIntervalMinutes: 60,
  run: (ctx) => run(ctx, false),
});

defineJob({
  key: "static-sync",
  kind: "refresh",
  asks: "Download every champion, item and rune file from Riot's Data Dragon again now? It runs by itself when a new patch comes out, and can take a minute.",
  description: "Force a full champion/static data synchronisation from Data Dragon.",
  defaultIntervalMinutes: null,
  run: (ctx) => run(ctx, true),
});
