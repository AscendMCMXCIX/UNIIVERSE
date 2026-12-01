import { describe, expect, it, vi } from "vitest";
import { fetchShardNames, parseShardNames, perksUrl, SHARD_FILE_MAX_BYTES, SHARD_ICONS, SHARD_NAME, SHARD_NAMES_FIXTURE, shardNamesDue, shardNamesOf, shardNamesOffline, shardNamesSummary, SHARD_RETRY_MS, storedShardNames, type ShardNamesRecord } from "./shard-names";
import { iconResolver, shardIcon } from "./build-icons";
import type { RiotAssets } from "./assets";

/*
  The stat shards' names (OD7, settled 1 Dec 2026): CommunityDragon's perks.json read and checked as
  strictly as the augments' names, only the shards' ids kept with plain-text names; the patch's own
  file first, `latest` as the fallback, each address given up after a timeout and tried once more;
  and the pages' fallback to the row's name where no name is stored.
*/

/** The nine shards as CommunityDragon's perks.json lists them at 16.23 (with their tooltips' markup, which is never kept), and a rune and a retired shard around them. */
const PERKS = [
  { id: 8369, name: "First Strike", iconPath: "/lol-game-data/assets/v1/perk-images/Styles/Inspiration/FirstStrike/FirstStrike.png", tooltip: "<b>First Strike</b>" },
  { id: 5003, name: "Magic Resist", tooltip: "+8 Magic Resist" },
  { id: 5012, name: "Resist Scaling", tooltip: "+@f1@ Armor and Magic Resist (based on level)" },
  { id: 5002, name: "Armor", tooltip: "+6 Armor" },
  { id: 5011, name: "Health", iconPath: "/lol-game-data/assets/v1/perk-images/StatMods/StatModsHealthScalingIcon.png", tooltip: "<scaleHealth>+65 Health</scaleHealth>" },
  { id: 5013, name: "Tenacity and Slow Resist", tooltip: "+15% Tenacity and Slow Resist" },
  { id: 5008, name: "Adaptive Force", tooltip: "<scaleAD>+@f2@ Attack Damage</scaleAD>" },
  { id: 5001, name: "Health Scaling", iconPath: "/lol-game-data/assets/v1/perk-images/StatMods/StatModsHealthPlusIcon.png", tooltip: "<scaleHealth>+@f1@ Health</scaleHealth> (based on level)" },
  { id: 5007, name: "Ability Haste", tooltip: "<attention>+8 Ability Haste</attention>" },
  { id: 5005, name: "Attack Speed", tooltip: "+10% Attack Speed" },
  { id: 5010, name: "Move Speed", tooltip: "<speed>+2.5% Move Speed</speed>" },
];

const NINE = { "5001": "Health Scaling", "5002": "Armor", "5003": "Magic Resist", "5005": "Attack Speed", "5007": "Ability Haste", "5008": "Adaptive Force", "5010": "Move Speed", "5011": "Health", "5013": "Tenacity and Slow Resist" };

describe("parseShardNames", () => {
  it("a good file: the nine shards' names, by id, and nothing else in it", () => {
    expect(parseShardNames(PERKS)).toEqual(NINE);
    // The demo's committed copy is the same file's names.
    expect(SHARD_NAMES_FIXTURE).toEqual(NINE);
    // Every id the icons know is named, and only those.
    expect(Object.keys(NINE).map(Number).sort()).toEqual(Object.keys(SHARD_ICONS).map(Number).sort());
  });

  it("a malformed file names nothing: not a list, entries that are not objects, ids or names of the wrong type", () => {
    for (const bad of [null, undefined, "perks", 42, {}, { 5008: "Adaptive Force" }, { data: PERKS }]) expect(parseShardNames(bad)).toEqual({});
    expect(parseShardNames([null, "5008", 5008, [5008, "Adaptive Force"], { id: 5008 }, { name: "Adaptive Force" }, { id: 5008, name: 7 }, { id: 5008, name: ["Adaptive Force"] }])).toEqual({});
  });

  it("unknown ids are left out: a rune, a retired shard, an id as a string, a fraction, a negative", () => {
    expect(parseShardNames([{ id: 8369, name: "First Strike" }, { id: 5012, name: "Resist Scaling" }, { id: "5008", name: "Adaptive Force" }, { id: 5008.5, name: "Adaptive Force" }, { id: -5008, name: "Adaptive Force" }, { id: 99999, name: "Armor" }])).toEqual({});
  });

  it("a name over 40 characters, or empty, is left out; spaces around one are trimmed", () => {
    expect(parseShardNames([{ id: 5008, name: "A".repeat(41) }, { id: 5005, name: "" }, { id: 5007, name: "   " }, { id: 5002, name: "  Armor  " }])).toEqual({ "5002": "Armor" });
    expect(parseShardNames([{ id: 5008, name: "A".repeat(40) }])).toEqual({ "5008": "A".repeat(40) });
  });

  it("markup, placeholders and anything that is not plain words is left out", () => {
    const names = ["<b>Armor</b>", "Armor<script>", "+6 Armor", "@f1@ Health", "{{ Item_Melee_Ranged_Split }}", "Health#EUW", "Move\nSpeed", "Armor\u0000", "javascript:alert(1)", "https://example.com"];
    expect(parseShardNames(names.map((name) => ({ id: 5002, name })))).toEqual({});
    // The Hangul fillers are letters to Unicode but draw nothing: alone or among real letters, a name with one would be blank or hide a gap.
    const blank = ["\u3164\u3164\u3164", "\u115F", "\u1160\u1160", "\uFFA0", "Armor\u3164", "Adaptive\uFFA0Force"];
    for (const name of blank) expect(SHARD_NAME.test(name)).toBe(false);
    expect(parseShardNames(blank.map((name) => ({ id: 5008, name })))).toEqual({});
    expect(storedShardNames({ format: 1, names: { "5008": { name: "\u3164\u3164\u3164", patch: "16.23", source: "patch" } }, read: null, last: { patch: "16.23", at: "2026-12-01T00:00:00Z", ok: true } })?.names).toEqual({});
    // Letters of any script and a little punctuation are plain words.
    expect(parseShardNames([{ id: 5013, name: "Ténacité et résistance" }, { id: 5011, name: "Health’s" }])).toEqual({ "5011": "Health’s", "5013": "Ténacité et résistance" });
  });

  it("an id listed twice with two names is left out; the same name twice is kept", () => {
    expect(parseShardNames([{ id: 5008, name: "Adaptive Force" }, { id: 5008, name: "Attack Damage" }, { id: 5005, name: "Attack Speed" }, { id: 5005, name: "Attack Speed" }])).toEqual({ "5005": "Attack Speed" });
  });
});

/** A fetch that answers each perks.json address from a table of answers in turn, and records what was asked. */
function cdragon(answers: Record<string, Array<() => Response | Promise<Response>>>) {
  const asked: string[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    asked.push(url);
    const next = answers[url]?.shift();
    if (!next) return new Response("not found", { status: 404 });
    // A request that never answers is given up by its own signal (the timeout).
    return Promise.race([next(), new Promise<never>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))]);
  });
  return { fetchImpl, asked };
}
const ok = (body: unknown) => () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const status = (n: number) => () => new Response("", { status: n });
const never = () => new Promise<Response>(() => {});
const PATCH_URL = perksUrl("16.23");
const LATEST_URL = perksUrl("latest");

describe("fetchShardNames", () => {
  it("reads the patch's own file first, and says so", async () => {
    const { fetchImpl, asked } = cdragon({ [PATCH_URL]: [ok(PERKS)] });
    expect(await fetchShardNames("16.23", { fetchImpl })).toEqual({ source: "patch", names: NINE });
    expect(asked).toEqual([PATCH_URL]);
    expect(PATCH_URL).toBe("https://raw.communitydragon.org/16.23/plugins/rcp-be-lol-game-data/global/default/v1/perks.json");
  });

  it("falls back to latest when the patch's folder is not there (a 404 is not asked again)", async () => {
    const { fetchImpl, asked } = cdragon({ [PATCH_URL]: [status(404)], [LATEST_URL]: [ok(PERKS)] });
    expect(await fetchShardNames("16.23", { fetchImpl })).toEqual({ source: "latest", names: NINE });
    expect(asked).toEqual([PATCH_URL, LATEST_URL]);
  });

  it("a request that times out is tried once more", async () => {
    const { fetchImpl, asked } = cdragon({ [PATCH_URL]: [never, ok(PERKS)] });
    expect(await fetchShardNames("16.23", { fetchImpl, timeoutMs: 20 })).toEqual({ source: "patch", names: NINE });
    expect(asked).toEqual([PATCH_URL, PATCH_URL]);
  });

  it("a 5xx or a network error twice moves on to latest; both failing twice gives null", async () => {
    const down = cdragon({ [PATCH_URL]: [status(503), () => Promise.reject(new TypeError("fetch failed"))], [LATEST_URL]: [ok(PERKS)] });
    expect(await fetchShardNames("16.23", { fetchImpl: down.fetchImpl })).toEqual({ source: "latest", names: NINE });
    expect(down.asked).toEqual([PATCH_URL, PATCH_URL, LATEST_URL]);
    const gone = cdragon({ [PATCH_URL]: [status(500), status(500)], [LATEST_URL]: [never, never] });
    expect(await fetchShardNames("16.23", { fetchImpl: gone.fetchImpl, timeoutMs: 20 })).toBeNull();
    expect(gone.asked).toEqual([PATCH_URL, PATCH_URL, LATEST_URL, LATEST_URL]);
  });

  it("a file over the cap is not read, nor asked for again (by its length, or by what it holds)", async () => {
    const big = () => new Response("[]", { status: 200, headers: { "content-length": String(SHARD_FILE_MAX_BYTES + 1) } });
    const huge = () => new Response(JSON.stringify([...PERKS, { id: 1, name: "x".repeat(SHARD_FILE_MAX_BYTES) }]), { status: 200 });
    const { fetchImpl, asked } = cdragon({ [PATCH_URL]: [big], [LATEST_URL]: [huge] });
    expect(await fetchShardNames("16.23", { fetchImpl })).toBeNull();
    expect(asked).toEqual([PATCH_URL, LATEST_URL]);
  });

  it("a large body with no Content-Length (CommunityDragon sends perks.json so) is read only up to the cap, then cancelled", async () => {
    // 5 MB in 64 KB pieces, made only as they are read: the reader stops soon after the cap, never at the end.
    const piece = new TextEncoder().encode(" ".repeat(64 * 1024));
    const streamed = () => {
      const tally = { bytes: 0, cancelled: false };
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (tally.bytes >= 5 * SHARD_FILE_MAX_BYTES) return controller.close();
          tally.bytes += piece.byteLength;
          controller.enqueue(piece);
        },
        cancel() {
          tally.cancelled = true;
        },
      });
      return { tally, answer: () => new Response(body, { status: 200 }) };
    };
    const patch = streamed();
    const latest = streamed();
    const { fetchImpl, asked } = cdragon({ [PATCH_URL]: [patch.answer], [LATEST_URL]: [latest.answer] });
    expect(await fetchShardNames("16.23", { fetchImpl })).toBeNull();
    // Over the cap is final: neither address is asked twice.
    expect(asked).toEqual([PATCH_URL, LATEST_URL]);
    for (const { tally } of [patch, latest]) {
      expect(tally.cancelled).toBe(true);
      expect(tally.bytes).toBeGreaterThan(SHARD_FILE_MAX_BYTES);
      expect(tally.bytes).toBeLessThan(SHARD_FILE_MAX_BYTES + 4 * piece.byteLength);
    }
  });

  it("the cap counts bytes, not characters: a file just under it in characters but over it in bytes is not kept", async () => {
    // "é" is two bytes in UTF-8: about 600,000 characters of it are 1.2 MB.
    const body = JSON.stringify([...PERKS, { id: 1, name: "é".repeat(600_000) }]);
    expect(body.length).toBeLessThan(SHARD_FILE_MAX_BYTES);
    const { fetchImpl } = cdragon({ [PATCH_URL]: [() => new Response(body, { status: 200 })], [LATEST_URL]: [ok(PERKS)] });
    expect(await fetchShardNames("16.23", { fetchImpl })).toEqual({ source: "latest", names: NINE });
  });

  it("a file that is not JSON, or names no shard, moves on to latest without asking again", async () => {
    const { fetchImpl, asked } = cdragon({ [PATCH_URL]: [() => new Response("<html>", { status: 200 })], [LATEST_URL]: [ok([{ id: 8369, name: "First Strike" }])] });
    expect(await fetchShardNames("16.23", { fetchImpl })).toBeNull();
    expect(asked).toEqual([PATCH_URL, LATEST_URL]);
  });

  it("a patch that is not one (never put in an address) reads latest alone", async () => {
    const { fetchImpl, asked } = cdragon({ [LATEST_URL]: [ok(PERKS)] });
    expect(await fetchShardNames("../16.23", { fetchImpl })).toEqual({ source: "latest", names: NINE });
    expect(asked).toEqual([LATEST_URL]);
  });
});

const at = Date.parse("2026-12-01T12:00:00Z");
const record = (r: Partial<ShardNamesRecord> & Pick<ShardNamesRecord, "last">): ShardNamesRecord => ({ format: 1, names: {}, read: null, ...r });

describe("shardNamesDue", () => {
  it("due when never read, or last tried for another patch", () => {
    expect(shardNamesDue(null, "16.23", at)).toBe(true);
    expect(shardNamesDue(record({ read: { patch: "16.22", source: "patch", at: "2026-11-20T00:00:00Z" }, last: { patch: "16.22", at: "2026-11-20T00:00:00Z", ok: true } }), "16.23", at)).toBe(true);
  });

  it("not due again once the patch's own file was read", () => {
    const iso = new Date(at - 10 * SHARD_RETRY_MS).toISOString();
    expect(shardNamesDue(record({ read: { patch: "16.23", source: "patch", at: iso }, last: { patch: "16.23", at: iso, ok: true } }), "16.23", at)).toBe(false);
  });

  it("a failure, the latest fallback or the demo's copy is tried again after a day, not before", () => {
    for (const r of [
      { read: null, last: { ok: false } },
      { read: { source: "latest" as const }, last: { ok: true } },
      { read: { source: "fixture" as const }, last: { ok: true } },
      { read: { source: "patch" as const }, last: { ok: false } },
    ]) {
      const make = (ms: number) => {
        const iso = new Date(at - ms).toISOString();
        return record({ read: r.read && { patch: "16.23", source: r.read.source, at: iso }, last: { patch: "16.23", at: iso, ok: r.last.ok } });
      };
      expect(shardNamesDue(make(SHARD_RETRY_MS - 60_000), "16.23", at)).toBe(false);
      expect(shardNamesDue(make(SHARD_RETRY_MS), "16.23", at)).toBe(true);
    }
  });
});

describe("the stored record", () => {
  it("is checked again when read: unknown ids, names that are not plain words and unknown sources are dropped", () => {
    const stored = storedShardNames({
      format: 1,
      names: { "5008": { name: "Adaptive Force", patch: "16.23", source: "patch" }, "5012": { name: "Resist Scaling", patch: "16.23", source: "patch" }, "5002": { name: "<b>Armor</b>", patch: "16.23", source: "patch" }, "5005": { name: "Attack Speed", patch: "16.23", source: "elsewhere" } },
      read: { patch: "16.23", source: "patch", at: "2026-12-01T00:00:00Z" },
      last: { patch: "16.23", at: "2026-12-01T00:00:00Z", ok: true },
    });
    expect(stored?.names).toEqual({ "5008": { name: "Adaptive Force", patch: "16.23", source: "patch" } });
    expect(shardNamesOf(stored)).toEqual({ "5008": "Adaptive Force" });
    for (const bad of [null, "x", { format: 2, names: {}, last: { patch: "16.23", at: "x" } }, { format: 1, names: {} }]) expect(storedShardNames(bad)).toBeNull();
    expect(shardNamesOf({ format: 1, names: {}, read: null, last: { patch: "16.23", at: "x", ok: false } })).toBeUndefined();
  });

  it("Admin's summary: counts, the newest read, and the newest attempt when it kept nothing", () => {
    expect(shardNamesSummary(null)).toEqual({ named: 0, total: 9, read: null, failed: null });
    const r = record({ names: { "5008": { name: "Adaptive Force", patch: "16.22", source: "patch" } }, read: { patch: "16.22", source: "patch", at: "2026-11-20T00:00:00Z" }, last: { patch: "16.23", at: "2026-12-01T00:00:00Z", ok: false } });
    expect(shardNamesSummary(r)).toEqual({ named: 1, total: 9, read: { patch: "16.22", source: "patch", at: "2026-11-20T00:00:00Z" }, failed: { patch: "16.23", at: "2026-12-01T00:00:00Z" } });
  });

  it("the seeded demo asks CommunityDragon nothing", () => {
    expect(shardNamesOffline({ UNIIVERSE_SEED_DEMO: "true" })).toBe(true);
    expect(shardNamesOffline({})).toBe(false);
    expect(shardNamesOffline({ UNIIVERSE_SEED_DEMO: "false" })).toBe(false);
  });
});

describe("the pages' shard icons", () => {
  const assets = { version: "16.23.1", items: {}, spells: {}, runes: {}, shardNames: { "5008": "Adaptive Force", "5001": "Health Scaling" } } satisfies RiotAssets;

  it("a stored name where there is one, the row's name where there is none, nothing for an unknown id", () => {
    expect(shardIcon(assets, 5008, "Flex shard")).toEqual({ url: "https://ddragon.leagueoflegends.com/cdn/img/perk-images/StatMods/StatModsAdaptiveForceIcon.png", name: "Adaptive Force" });
    expect(shardIcon(assets, 5013, "Defense shard")?.name).toBe("Defense shard");
    expect(shardIcon(null, 5008, "Flex shard")?.name).toBe("Flex shard");
    expect(shardIcon(assets, 5012, "Flex shard")).toBeNull();
    const icons = iconResolver(assets);
    expect([5005, 5008, 5001].map((id, row) => icons.shard(id, row).name)).toEqual(["Offense shard", "Adaptive Force", "Health Scaling"]);
    // An id the icons do not know: its row's name and a stand-in, never a guessed name.
    expect(icons.shard(5012, 2)).toEqual({ url: "", name: "Defense shard" });
  });

  it("the two health shards draw the icons the game client gives them (Data Dragon's files are named crosswise)", () => {
    expect(SHARD_ICONS[5001]).toBe("StatModsHealthPlusIcon.png");
    expect(SHARD_ICONS[5011]).toBe("StatModsHealthScalingIcon.png");
    // As CommunityDragon's perks.json gives them.
    for (const p of PERKS.filter((x) => x.iconPath?.includes("/StatMods/"))) expect(p.iconPath!.endsWith(`/${SHARD_ICONS[p.id]}`)).toBe(true);
  });
});
