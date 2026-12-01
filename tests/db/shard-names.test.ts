import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import { appSettings } from "@/server/db/schema";
import { compactAssets, loadRiotAssets } from "@/server/riot/static/assets";
import { loadShardNamesRecord, perksUrl, seedShardNamesFromFixture, SHARD_NAMES_KEY, SHARD_RETRY_MS, syncShardNames } from "@/server/riot/static/shard-names";
import { invalidateCache } from "@/server/observability/cache";
import { runJob } from "@/server/jobs";

/*
  The stat shards' names in the database (OD7, settled 1 Dec 2026; server/riot/static/shard-names.ts):
  version-check's read stores CommunityDragon's names with the patch and the path that answered; a
  failure keeps every stored name; an id the newest file does not name keeps its earlier name; the
  match views read them with the item and rune names; the demo's copy never replaces names read.
*/

const PERKS = [
  { id: 8369, name: "First Strike" },
  { id: 5008, name: "Adaptive Force" },
  { id: 5005, name: "Attack Speed" },
  { id: 5001, name: "Health Scaling" },
  { id: 5011, name: "Health" },
];

function cdragon(answers: Record<string, () => Response>) {
  const asked: string[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input) => {
    asked.push(String(input));
    const answer = answers[String(input)];
    return answer ? answer() : new Response("not found", { status: 404 });
  });
  return { fetchImpl, asked };
}
const ok = (body: unknown) => () => new Response(JSON.stringify(body), { status: 200 });
const fail = () => new Response("", { status: 503 });

let handle: DbHandle;
beforeAll(async () => {
  handle = await testDb();
});
afterAll(async () => {
  await handle.close();
});

describe("the stat shards' names", () => {
  let clock = Date.parse("2026-12-01T02:00:00Z");
  const now = () => clock;

  it("a first read stores the names with the patch and the path that answered, and the match views name the shards", async () => {
    const db = handle.db;
    const { fetchImpl, asked } = cdragon({ [perksUrl("16.23")]: ok(PERKS) });
    expect(await syncShardNames(db, "16.23.1", { fetchImpl, now })).toEqual({ patch: "16.23", source: "patch", named: 4, kept: 0 });
    expect(asked).toEqual([perksUrl("16.23")]);
    const record = await loadShardNamesRecord(db);
    expect(record).toEqual({
      format: 1,
      names: {
        "5001": { name: "Health Scaling", patch: "16.23", source: "patch" },
        "5005": { name: "Attack Speed", patch: "16.23", source: "patch" },
        "5008": { name: "Adaptive Force", patch: "16.23", source: "patch" },
        "5011": { name: "Health", patch: "16.23", source: "patch" },
      },
      read: { patch: "16.23", source: "patch", at: "2026-12-01T02:00:00.000Z" },
      last: { patch: "16.23", at: "2026-12-01T02:00:00.000Z", ok: true },
    });
    // Nothing from the file but the shards' names: no rune, no tooltip.
    const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, SHARD_NAMES_KEY));
    expect(JSON.stringify(row?.value)).not.toMatch(/First Strike|8369|tooltip/);
    // The item and rune names carry them (one read for both rows), and a store drops the cached copy.
    await db.insert(appSettings).values({ key: "riot_assets", value: compactAssets("16.23.1", { data: {} }, { data: {} }, []), updatedAt: new Date() }).onConflictDoNothing();
    invalidateCache("riot_assets");
    expect((await loadRiotAssets(db))?.shardNames).toEqual({ "5001": "Health Scaling", "5005": "Attack Speed", "5008": "Adaptive Force", "5011": "Health" });
  });

  it("the patch's own file read, nothing more is asked until the next patch", async () => {
    const { fetchImpl, asked } = cdragon({});
    clock += 3 * SHARD_RETRY_MS;
    expect(await syncShardNames(handle.db, "16.23.1", { fetchImpl, now })).toBeNull();
    expect(asked).toEqual([]);
  });

  it("a failure keeps every stored name and records the attempt; it is tried again after a day, not before", async () => {
    const db = handle.db;
    const { fetchImpl, asked } = cdragon({ [perksUrl("16.24")]: fail, [perksUrl("latest")]: fail });
    expect(await syncShardNames(db, "16.24.1", { fetchImpl, now })).toEqual({ patch: "16.24", source: null, named: 0, kept: 4 });
    expect(asked).toEqual([perksUrl("16.24"), perksUrl("16.24"), perksUrl("latest"), perksUrl("latest")]);
    const record = await loadShardNamesRecord(db);
    expect(Object.values(record!.names).map((n) => n.name).sort()).toEqual(["Adaptive Force", "Attack Speed", "Health", "Health Scaling"]);
    expect(record!.read).toMatchObject({ patch: "16.23", source: "patch" });
    expect(record!.last).toEqual({ patch: "16.24", at: new Date(clock).toISOString(), ok: false });
    invalidateCache("riot_assets");
    expect((await loadRiotAssets(db))?.shardNames?.["5008"]).toBe("Adaptive Force");
    // Within the day: nothing asked.
    clock += SHARD_RETRY_MS - 60_000;
    const quiet = cdragon({});
    expect(await syncShardNames(db, "16.24.1", { fetchImpl: quiet.fetchImpl, now })).toBeNull();
    expect(quiet.asked).toEqual([]);
  });

  it("latest as the fallback: an id the newest file does not name keeps its earlier name, and the record says which path named each", async () => {
    const db = handle.db;
    clock += 60_000;
    const { fetchImpl } = cdragon({ [perksUrl("latest")]: ok([{ id: 5008, name: "Adaptive Force" }, { id: 5013, name: "Tenacity and Slow Resist" }, { id: 5005, name: "<b>Attack Speed</b>" }]) });
    expect(await syncShardNames(db, "16.24.1", { fetchImpl, now })).toEqual({ patch: "16.24", source: "latest", named: 2, kept: 3 });
    const record = await loadShardNamesRecord(db);
    expect(record!.names["5008"]).toEqual({ name: "Adaptive Force", patch: "16.24", source: "latest" });
    expect(record!.names["5013"]).toEqual({ name: "Tenacity and Slow Resist", patch: "16.24", source: "latest" });
    // The markup was not kept: Attack Speed stays as the 16.23 file named it.
    expect(record!.names["5005"]).toEqual({ name: "Attack Speed", patch: "16.23", source: "patch" });
    expect(record!.read).toEqual({ patch: "16.24", source: "latest", at: new Date(clock).toISOString() });
  });

  it("the demo's copy is stored only where nothing is: never over names read from CommunityDragon", async () => {
    expect(await seedShardNamesFromFixture(handle.db)).toBe(false);
    expect((await loadShardNamesRecord(handle.db))!.read?.source).toBe("latest");
    const fresh = await testDb();
    try {
      expect(await seedShardNamesFromFixture(fresh.db, now)).toBe(true);
      const record = await loadShardNamesRecord(fresh.db);
      expect(Object.keys(record!.names)).toHaveLength(9);
      expect(record!.names["5008"]).toEqual({ name: "Adaptive Force", patch: "16.23", source: "fixture" });
      expect(record!.read?.source).toBe("fixture");
      // Without the item and rune names there is nothing to attach them to.
      invalidateCache("riot_assets");
      expect(await loadRiotAssets(fresh.db)).toBeNull();
    } finally {
      await fresh.close();
    }
  });
});

/*
  The version-check job against a small Data Dragon and CommunityDragon (a fetch that answers like
  both): the run reads the shards' names once the item and rune names are stored, says so in its
  summary (counts only), and a CommunityDragon that fails never degrades the run; the seeded demo
  asks CommunityDragon nothing.
*/
describe("version-check and the stat shards' names", () => {
  const requested: string[] = [];
  let cdragonDown = false;
  const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const fake = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    requested.push(`${url.host}${url.pathname}`);
    if (init?.method === "HEAD") return new Response(null, { status: 404 });
    if (url.host === "raw.communitydragon.org") return cdragonDown ? new Response("", { status: 503 }) : url.pathname.startsWith("/16.23/") ? answer(PERKS) : new Response("", { status: 404 });
    if (url.pathname === "/api/versions.json") return answer(["16.23.1", "16.22.1"]);
    if (url.pathname.endsWith("/data/en_US/champion.json")) return answer({ version: "16.23.1", data: { Ahri: { id: "Ahri", key: "103", name: "Ahri", title: "", tags: ["Mage"], partype: "Mana", info: { attack: 3, defense: 4, magic: 8, difficulty: 5 }, stats: { attackrange: 550 }, image: { full: "Ahri.png" } } } });
    if (url.pathname.endsWith("/data/en_US/champion/Ahri.json")) return answer({ version: "16.23.1", data: { Ahri: { id: "Ahri", passive: { name: "Essence Theft" }, spells: ["Q", "W", "E", "R"].map((k) => ({ id: `Ahri${k}`, name: k, maxrank: k === "R" ? 3 : 5, cooldown: [5, 5, 5, 5, 5] })), stats: { hp: 590 }, skins: [{ id: "103000", num: 0, name: "default" }] } } });
    if (url.pathname.endsWith("/runesReforged.json")) return answer([{ id: 8000, name: "Precision", icon: "p.png", slots: [{ runes: [{ id: 8005, name: "Press the Attack", icon: "a.png" }] }] }]);
    if (url.pathname.endsWith("/item.json")) return answer({ data: { "1001": { name: "Boots", maps: { "11": true } } } });
    if (url.pathname.endsWith("/summoner.json")) return answer({ data: { SummonerFlash: { id: "SummonerFlash", key: "4", name: "Flash", cooldown: [300] } } });
    return new Response("not found", { status: 404 });
  });
  const cdragonAsked = () => requested.filter((r) => r.startsWith("raw.communitydragon.org"));
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("the seeded demo asks CommunityDragon nothing", async () => {
    const demo = await testDb();
    try {
      vi.stubGlobal("fetch", fake);
      vi.stubEnv("UNIIVERSE_SEED_DEMO", "true");
      const run = await runJob(demo.db, "version-check", "test");
      expect(run.summary).toMatchObject({ version: "16.23.1", shardNames: null });
      expect(cdragonAsked()).toEqual([]);
      expect(await loadShardNamesRecord(demo.db)).toBeNull();
    } finally {
      vi.unstubAllEnvs();
      await demo.close();
    }
  });

  it("a run reads the names once a patch and says so in counts; a failure keeps them and never degrades the run", async () => {
    const job = await testDb();
    try {
      vi.stubGlobal("fetch", fake);
      vi.stubEnv("UNIIVERSE_SEED_DEMO", "");
      requested.length = 0;
      const first = await runJob(job.db, "version-check", "test");
      expect(first.summary).toMatchObject({ version: "16.23.1", shardNames: { patch: "16.23", source: "patch", named: 4, kept: 0 } });
      expect(cdragonAsked()).toEqual(["raw.communitydragon.org/16.23/plugins/rcp-be-lol-game-data/global/default/v1/perks.json"]);
      invalidateCache("riot_assets");
      expect((await loadRiotAssets(job.db))?.shardNames?.["5008"]).toBe("Adaptive Force");
      // The next run: nothing is due, nothing asked.
      requested.length = 0;
      const second = await runJob(job.db, "version-check", "test");
      expect(second.summary).toMatchObject({ shardNames: null });
      expect(cdragonAsked()).toEqual([]);
      // Forced (static-sync by hand) with CommunityDragon down: the names stay, the run is not degraded for it, and its log says so (counts only).
      cdragonDown = true;
      const forced = await runJob(job.db, "static-sync", "test");
      expect(forced.summary).toMatchObject({ shardNames: { patch: "16.23", source: null, named: 0, kept: 4 } });
      expect(String(forced.error ?? "")).not.toMatch(/shard/i);
      expect((forced.summary as { logs: string[] }).logs).toContain("Stat shard names not read from CommunityDragon for 16.23; 4 stored names kept, tried again after a day.");
      invalidateCache("riot_assets");
      expect((await loadRiotAssets(job.db))?.shardNames?.["5008"]).toBe("Adaptive Force");
    } finally {
      cdragonDown = false;
      vi.unstubAllEnvs();
      await job.close();
    }
  });
});
