import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { makeSeason2026Current, testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import { accountMatches, matchDetails, riotAccounts, type MatchParticipantDetail } from "@/server/db/schema";
import { currentSeason } from "@/server/accounts/sync";
import { createPlayer, getOrCreateTeam } from "@/server/repositories/team";
import { invalidateLeaderboardCache, loadLeaderboardData } from "@/server/leaderboards/service";
import { invalidateMultikillCountingCache } from "@/server/accounts/multikill-counting";
import { FixtureStaticProvider } from "@/server/riot/static/fixture";
import { syncStaticData } from "@/server/riot/static/sync";

/*
  The multikill comparison shared by every instance (1 Dec 2026; server/leaderboards/multikill-baseline): on production the
  statement's rows go through Next's data cache, so a fresh instance, whose own cache is empty, reads the shared entry instead
  of running the statement cold. Here Next's data cache is a map keyed as Next keys it, the database handle reads as the
  production database, and the code runs as inside the Next server (NEXT_RUNTIME).
*/

const shared = vi.hoisted(() => ({ entries: new Map<string, string>(), tags: new Map<string, string[]>(), dropped: [] as Array<[string, unknown]>, handle: null as unknown, failDrop: false }));
vi.mock("next/cache", () => ({
  unstable_cache:
    <T,>(fn: () => Promise<T>, key: string[], options: { tags?: string[] }) =>
    async (): Promise<T> => {
      const k = JSON.stringify(key);
      // Stored as JSON, as Next's data cache stores it: what comes back is a copy that went through serialization.
      if (!shared.entries.has(k)) {
        shared.entries.set(k, JSON.stringify(await fn()));
        shared.tags.set(k, options.tags ?? []);
      }
      return JSON.parse(shared.entries.get(k)!) as T;
    },
  revalidateTag: (tag: string, profile: unknown) => {
    if (shared.failDrop) throw new Error("Invariant: static generation store missing");
    shared.dropped.push([tag, profile]);
    for (const [k, tags] of shared.tags) if (tags.includes(tag)) shared.entries.delete(k);
  },
}));
vi.mock("@/server/db/client", async (importOriginal) => ({ ...(await importOriginal<object>()), getDbHandle: async () => shared.handle }));

const { MULTIKILL_CACHE_TAG, baselineCacheKey, forgetMultikillBaseline, invalidateMultikillBaselineCache, loadMultikillBaseline } = await import("@/server/leaderboards/multikill-baseline");
const { clearCachesAfterErasure } = await import("@/server/privacy/after-erasure");
type BaselineTiming = import("@/server/leaderboards/multikill-baseline").BaselineTiming;

let handle: DbHandle;
let teamId: string;
let season: number;
const NOW = Date.UTC(2026, 10, 2, 12);
const POSITIONS = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"] as const;
const GAMES = 12;
const part = (puuid: string, team: number, position: string, championId: string, doubles: number): MatchParticipantDetail => ({ puuid, name: `${puuid}#X`, teamId: team, championId, championKey: 1, champLevel: 15, position, win: team === 100, kills: 5, deaths: 5, assists: 5, cs: 150, gold: 10_000, damage: 15_000, damageTaken: 15_000, vision: 20, wardsPlaced: 8, items: null, spells: null, runes: null, stats: { doubleKills: doubles, tripleKills: 0, quadraKills: 0, pentaKills: 0, largestMultiKill: doubles ? 2 : 1 } });

beforeAll(async () => {
  handle = await testDb();
  const db = handle.db;
  await syncStaticData(db, new FixtureStaticProvider(), { fingerprint: false });
  await makeSeason2026Current(db);
  season = await currentSeason(db);
  teamId = (await getOrCreateTeam(db)).id;
  const ashId = (await createPlayer(db, teamId, { displayName: "Ash", primaryRole: "MID", primaryPool: ["Ahri"] })).id;
  const read = { syncStatus: "ok", syncCursor: Math.floor(NOW / 1000), lastSyncAt: new Date(NOW) } as const;
  const [ash] = await db.insert(riotAccounts).values({ ownerType: "player", playerId: ashId, gameName: "ash", tagLine: "T", platform: "euw1", puuid: "puuid-ash", label: "main", ...read }).returning({ id: riotAccounts.id });
  for (let i = 0; i < GAMES; i++) {
    const matchId = `MKS_${i}`;
    const gameCreation = NOW - (i + 1) * 3_600_000;
    await db.insert(accountMatches).values({ accountId: ash!.id, matchId, gameCreation, queueId: 420, championId: "Ahri", role: "MID", win: true, patch: `${season}.20`, gameDuration: 1800, kills: 6, deaths: 3, assists: 5, cs: 200, damage: 20_000, visionScore: 15 });
    const parts = [part("puuid-ash", 100, "MIDDLE", "Ahri", 1)];
    for (let n = 1; n < 10; n++) parts.push(part(`other-${i}-${n}`, n < 5 ? 100 : 200, POSITIONS[n % 5]!, `Champ${n}`, (i + n) % 2));
    await db.insert(matchDetails).values({ matchId, platform: "euw1", queueId: 420, gameCreation, gameDuration: 1800, gameVersion: `${season}.20.1`, teams: [], participants: parts });
  }
  shared.handle = { db, mode: "postgres" };
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  invalidateLeaderboardCache();
  invalidateMultikillCountingCache();
}, 60_000);
afterAll(async () => {
  vi.unstubAllEnvs();
  await handle.close();
});

describe("the multikill comparison in the data cache every instance shares", () => {
  it("is computed once: a fresh instance (its own cache empty) reads the shared entry, the same comparison, without running the statement", async () => {
    const data = await loadLeaderboardData(handle.db, teamId);
    invalidateMultikillBaselineCache();
    const first: BaselineTiming = {};
    const a = await loadMultikillBaseline(handle.db, teamId, data, season, NOW, first);
    expect(first.source).toBe("statement");
    expect(shared.entries.size).toBe(1);
    expect([...shared.tags.values()][0]).toEqual([MULTIKILL_CACHE_TAG]);
    // A fresh instance: its own cache empty, the shared entry there.
    invalidateMultikillBaselineCache();
    const fresh: BaselineTiming = {};
    const b = await loadMultikillBaseline(handle.db, teamId, data, season, NOW, fresh);
    expect(fresh.source).toBe("shared cache");
    expect(b).toEqual(a);
    expect(b.all.games).toBe(GAMES * 9);
  });

  it("is dropped by an erasure at once (clearCachesAfterErasure), so the next load runs the statement again", async () => {
    const data = await loadLeaderboardData(handle.db, teamId);
    expect(shared.entries.size).toBeGreaterThan(0);
    clearCachesAfterErasure();
    // Expired at once ({ expire: 0 }): never served once more while it refreshes.
    expect(shared.dropped).toContainEqual([MULTIKILL_CACHE_TAG, { expire: 0 }]);
    expect(shared.entries.size).toBe(0);
    invalidateMultikillBaselineCache();
    const after: BaselineTiming = {};
    await loadMultikillBaseline(handle.db, teamId, data, season, NOW, after);
    expect(after.source).toBe("statement");
    // forgetMultikillBaseline alone does the same, and never throws where the drop cannot run (outside a request).
    forgetMultikillBaseline();
    expect(shared.entries.size).toBe(0);
    shared.failDrop = true;
    expect(() => forgetMultikillBaseline()).not.toThrow();
    shared.failDrop = false;
  });

  it("never uses a shared entry more than 30 minutes after it was computed, even where no erasure dropped it (the review of 1 Dec 2026)", async () => {
    const data = await loadLeaderboardData(handle.db, teamId);
    shared.entries.clear();
    invalidateMultikillBaselineCache();
    await loadMultikillBaseline(handle.db, teamId, data, season, NOW);
    expect(shared.entries.size).toBe(1);
    // 29 minutes on, a fresh instance reads the entry; 31 minutes on, it runs the statement although the entry is still there.
    invalidateMultikillBaselineCache();
    const within: BaselineTiming = {};
    await loadMultikillBaseline(handle.db, teamId, data, season, NOW + 29 * 60_000, within);
    expect(within.source).toBe("shared cache");
    invalidateMultikillBaselineCache();
    const past: BaselineTiming = {};
    await loadMultikillBaseline(handle.db, teamId, data, season, NOW + 31 * 60_000, past);
    expect(past.source).toBe("statement");
  });

  it("keys an entry by a digest of the exact games and members: no match id or PUUID in the key, the order irrelevant, any change a new entry", () => {
    const key = baselineCacheKey("team-1", 2026, ["EUW1_2", "EUW1_1"], ["puuid-b", "puuid-a"]);
    expect(key.slice(0, 4)).toEqual(["multikill-baseline", "1", "team-1", "2026"]);
    expect(key[4]).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(key)).not.toMatch(/EUW1_|puuid-/);
    expect(baselineCacheKey("team-1", 2026, ["EUW1_1", "EUW1_2"], ["puuid-a", "puuid-b", "puuid-a"])).toEqual(key);
    expect(baselineCacheKey("team-1", 2026, ["EUW1_1", "EUW1_2", "EUW1_3"], ["puuid-a", "puuid-b"])).not.toEqual(key);
    expect(baselineCacheKey("team-1", 2026, ["EUW1_1", "EUW1_2"], ["puuid-a"])).not.toEqual(key);
    expect(baselineCacheKey("team-1", 2027, ["EUW1_1", "EUW1_2"], ["puuid-a", "puuid-b"])).not.toEqual(key);
  });
});
