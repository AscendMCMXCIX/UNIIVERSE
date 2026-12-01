import { describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { RiotApiClient, RiotNotRegisteredError } from "./client";
import { RateLimiter } from "./rate-limiter";
import { GLOBAL_BUILDS_REGISTERED } from "@/server/global-builds/switch";

/*
  The Riot API requests UNIIVERSE makes are the ones its registration with Riot describes
  (docs/RIOT_COMPLIANCE.md → "Endpoints used"): Riot's terms make every new use part of the
  product's registration. Every request goes through RiotApiClient (client.ts), with its rate
  limits, and its paths are exactly the list below. A new endpoint fails here until it is added
  to this list, to the compliance page and, by the owner, to the registration's description; a
  path no longer requested must leave the list too, so the list never claims more than is used.
*/
const REGISTERED: Record<string, string> = {
  "/riot/account/v1/accounts/by-riot-id/{}/{}": "account-v1: Riot ID → account (linking, identity checks, a former member's erasure)",
  "/riot/account/v1/accounts/by-puuid/{}": "account-v1: a linked account's current Riot ID",
  "/riot/account/v1/region/by-game/lol/by-puuid/{}": "account-v1: the server a linked account plays on",
  "/lol/match/v5/matches/by-puuid/{}/ids": "match-v5: a linked account's match ids",
  "/lol/match/v5/matches/{}": "match-v5: a match",
  "/lol/match/v5/matches/{}/timeline": "match-v5: a match's timeline",
  "/lol/league/v4/entries/by-puuid/{}": "league-v4: ranked entries (linked accounts, and the players of members' completed games)",
  "/lol/champion-mastery/v4/champion-masteries/by-puuid/{}": "champion-mastery-v4: a linked account's masteries",
  "/lol/status/v4/platform-data": "lol-status-v4: the key check",
};

/**
 * Requests the client holds but refuses to make until Riot's registration describes them and the
 * owner's enabling pull request turns their switch on: then they move to REGISTERED, to the
 * compliance page's "Endpoints used" and to the registration's description.
 */
const PENDING: Record<string, string> = {
  "/lol/league-exp/v4/entries/RANKED_SOLO_5x5/{}/{}": "league-exp-v4: a page of a Ranked Solo/Duo ladder, every tier from Iron IV to Challenger, the sampling frame of Champion Intel's global builds (docs/GLOBAL_BUILDS.md; refused while GLOBAL_BUILDS_REGISTERED is false)",
};

const ROOT = path.resolve(__dirname, "../../../..");
const CLIENT = path.join(ROOT, "src/server/riot/api/client.ts");

/** Every Riot API path written in a file, with its ${…} parts as {} and without its query. */
function riotPaths(source: string): string[] {
  const found = [...source.matchAll(/[`"'](\/(?:lol|riot)\/[^`"']*)[`"']/g)].flatMap((m) => (m[1] ? [m[1]] : []));
  return found.map((p) => p.replace(/\$\{[^}]*\}/g, "{}").split("?")[0] ?? p);
}

/** Source files under a folder, tests left out (they may spell Riot's addresses for mocks). */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : sources(full);
    return /\.(ts|tsx|mjs|js)$/.test(e.name) && !/\.(test|spec)\.(ts|tsx)$/.test(e.name) ? [full] : [];
  });
}

describe("Riot API endpoints", () => {
  it("the client requests exactly the registered paths, and those pending registration", () => {
    const used = [...new Set(riotPaths(readFileSync(CLIENT, "utf8")))].sort();
    expect(used).toEqual([...Object.keys(REGISTERED), ...Object.keys(PENDING)].sort());
  });

  it("refuses a request pending registration while its switch is off, before sending or counting it", async () => {
    expect(GLOBAL_BUILDS_REGISTERED).toBe(false);
    const fetchImpl = vi.fn(async () => new Response("[]", { status: 200 }));
    const client = new RiotApiClient({ apiKey: "RGAPI-00000000-0000-0000-0000-000000000000", fetchImpl: fetchImpl as unknown as typeof fetch, limiter: new RateLimiter([{ requests: 100, seconds: 1 }]) });
    await expect(client.ladderEntries("euw1", "DIAMOND", "II", 1)).rejects.toBeInstanceOf(RiotNotRegisteredError);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(client.requestCount).toBe(0);
  });

  it("every Riot API request goes through the client", () => {
    const direct = [...sources(path.join(ROOT, "src")), ...sources(path.join(ROOT, "scripts"))]
      .filter((f) => f !== CLIENT && readFileSync(f, "utf8").includes("api.riotgames.com"))
      .map((f) => path.relative(ROOT, f));
    expect(direct).toEqual([]);
  });

  it("the compliance page names the same APIs", () => {
    const page = readFileSync(path.join(ROOT, "docs/RIOT_COMPLIANCE.md"), "utf8");
    const line = page.split("\n").find((l) => l.startsWith("Endpoints used:")) ?? "";
    const named = [...new Set([...line.matchAll(/`([a-z-]+-v\d+)`/g)].flatMap((m) => (m[1] ? [m[1]] : [])))].sort();
    const apis = [...new Set(Object.values(REGISTERED).map((use) => use.split(":")[0] ?? use))].sort();
    expect(named).toEqual(apis);
    // A pending request is not claimed as used.
    for (const use of Object.values(PENDING)) expect(named).not.toContain(use.split(":")[0]);
  });
});
