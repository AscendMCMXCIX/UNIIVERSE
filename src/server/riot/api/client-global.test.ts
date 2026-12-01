import { describe, expect, it, vi } from "vitest";

/*
  The Riot client's requests for Champion Intel's global builds (docs/GLOBAL_BUILDS.md), as they
  would be sent once the owner's enabling pull request turns the code switch on (mocked on here; it
  is off in this build, and endpoints.test.ts holds the client to refusing then): the ladder page's
  address, its tier, division and page checked against the ladder's own values (the frame is every
  tier, Iron IV to Challenger, as the registration says); the match lists by type with no queue
  filter, and the old default (Ranked Solo/Duo) unchanged for every other caller; and the
  collector's adapter passing each list's queue through (the ranked list of Ranked Solo/Duo alone,
  queue 420, since 1 Dec 2026; the normal list with none).
*/

vi.mock("@/server/global-builds/switch", async (orig) => ({ ...(await orig<object>()), GLOBAL_BUILDS_REGISTERED: true }));

import { RiotApiClient } from "./client";
import { collectorRiot } from "@/server/global-builds/collector/riot";
import { MATCH_LISTS } from "@/server/global-builds/collector/run";
import { RateLimiter } from "./rate-limiter";

function clientFor(body: unknown) {
  const urls: string[] = [];
  const fetchImpl = vi.fn(async (url: string) => {
    urls.push(url);
    return new Response(JSON.stringify(body), { status: 200 });
  });
  const client = new RiotApiClient({ apiKey: "RGAPI-test", fetchImpl: fetchImpl as unknown as typeof fetch, limiter: new RateLimiter([{ requests: 1000, seconds: 1 }]), sleep: async () => {}, maxRetries: 0 });
  return { client, urls };
}

describe("the global builds' requests (switch on)", () => {
  it("reads a ladder page on the platform's host and keeps only each entry's PUUID", async () => {
    const { client, urls } = clientFor([{ puuid: "p-1", leagueId: "x", tier: "DIAMOND", rank: "II", leaguePoints: 50, wins: 1, losses: 2, hotStreak: false, veteran: false, freshBlood: false, inactive: false }]);
    expect(await client.ladderEntries("euw1", "DIAMOND", "II", 3)).toEqual([{ puuid: "p-1" }]);
    expect(await client.ladderEntries("na1", "MASTER", "I", 2)).toEqual([{ puuid: "p-1" }]);
    expect(await client.ladderEntries("kr", "CHALLENGER", "I", 1)).toEqual([{ puuid: "p-1" }]);
    expect(urls).toEqual([
      "https://euw1.api.riotgames.com/lol/league-exp/v4/entries/RANKED_SOLO_5x5/DIAMOND/II?page=3",
      "https://na1.api.riotgames.com/lol/league-exp/v4/entries/RANKED_SOLO_5x5/MASTER/I?page=2",
      "https://kr.api.riotgames.com/lol/league-exp/v4/entries/RANKED_SOLO_5x5/CHALLENGER/I?page=1",
    ]);
  });

  it("refuses a tier, division or page that is not the ladder's, before any request", async () => {
    const { client, urls } = clientFor([]);
    await expect(client.ladderEntries("euw1", "WOOD" as never, "I", 1)).rejects.toThrow("Not a ladder tier and division");
    await expect(client.ladderEntries("euw1", "MASTER", "II", 1)).rejects.toThrow("Not a ladder tier and division");
    await expect(client.ladderEntries("euw1", "DIAMOND", "V" as never, 1)).rejects.toThrow("Not a ladder tier and division");
    await expect(client.ladderEntries("euw1", "DIAMOND", "I", 0)).rejects.toThrow("Not a ladder page");
    await expect(client.ladderEntries("euw1", "DIAMOND", "I", 1.5)).rejects.toThrow("Not a ladder page");
    await expect(client.ladderEntries("../x", "DIAMOND", "I", 1)).rejects.toThrow("Not a Riot routing value");
    expect(urls).toEqual([]);
  });

  // Changed 1 Dec 2026 (every rank): from 30 Nov the client refused the tiers below Diamond.
  it("reads every tier of the ladder, Iron IV to Challenger, and still refuses an apex tier's lower divisions", async () => {
    const { client, urls } = clientFor([]);
    for (const tier of ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND"] as const) expect(await client.ladderEntries("euw1", tier, "IV", 1), tier).toEqual([]);
    expect(urls).toHaveLength(7);
    expect(urls[0]).toBe("https://euw1.api.riotgames.com/lol/league-exp/v4/entries/RANKED_SOLO_5x5/IRON/IV?page=1");
    for (const tier of ["MASTER", "GRANDMASTER", "CHALLENGER"] as const) await expect(client.ladderEntries("euw1", tier, "II", 1), tier).rejects.toThrow("Not a ladder tier and division of the frame");
    expect(urls).toHaveLength(7);
  });

  it("lists match ids by type with no queue filter, and keeps Ranked Solo/Duo as the default for every other caller", async () => {
    const { client, urls } = clientFor(["OC1_1"]);
    await client.matchIdsByPuuid("euw1", "p/1", { startTime: 1000, endTime: 2000, type: "normal", count: 100 });
    await client.matchIdsByPuuid("euw1", "p", { type: "ranked", queue: null });
    await client.matchIdsByPuuid("euw1", "p", { queue: 1700 });
    await client.matchIdsByPuuid("euw1", "p", { count: 1 });
    await client.matchIdsByPuuid("euw1", "p", { queue: null });
    expect(urls).toEqual([
      "https://europe.api.riotgames.com/lol/match/v5/matches/by-puuid/p%2F1/ids?startTime=1000&endTime=2000&type=normal&count=100",
      "https://europe.api.riotgames.com/lol/match/v5/matches/by-puuid/p/ids?type=ranked&count=100",
      "https://europe.api.riotgames.com/lol/match/v5/matches/by-puuid/p/ids?queue=1700&count=100",
      "https://europe.api.riotgames.com/lol/match/v5/matches/by-puuid/p/ids?queue=420&count=1",
      "https://europe.api.riotgames.com/lol/match/v5/matches/by-puuid/p/ids?count=100",
    ]);
    await expect(client.matchIdsByPuuid("euw1", "p", { type: "x" as never })).rejects.toThrow("Not a match-list type");
  });

  // Added 1 Dec 2026: collector/riot.ts forced every list's queue to none; Summoner's Rift is Ranked Solo/Duo only now.
  it("passes each of the collector's lists' queue through: the ranked list asks for queue 420, the normal one for none", async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(["EUW1_1"]), { status: 200 });
    });
    const riot = collectorRiot("RGAPI-test", Date.now() + 60_000, { fetchImpl: fetchImpl as unknown as typeof fetch });
    for (const list of MATCH_LISTS) await riot.matchIds("euw1", "p", { startTime: 1000, endTime: 2000, type: list.type, queue: list.queue, count: 100 });
    expect(urls).toEqual([
      "https://europe.api.riotgames.com/lol/match/v5/matches/by-puuid/p/ids?startTime=1000&endTime=2000&queue=420&type=ranked&count=100",
      "https://europe.api.riotgames.com/lol/match/v5/matches/by-puuid/p/ids?startTime=1000&endTime=2000&type=normal&count=100",
    ]);
  });
});
