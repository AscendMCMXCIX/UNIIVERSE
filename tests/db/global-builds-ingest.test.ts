import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import type { Db } from "@/server/db/types";
import { globalBuildPopulation, patches, riotAccounts } from "@/server/db/schema";
import { FixtureStaticProvider } from "@/server/riot/static/fixture";
import { syncStaticData } from "@/server/riot/static/sync";
import { invalidateChampionCaches } from "@/server/repositories/champions";
import { invalidateCache } from "@/server/observability/cache";
import { patchSortKey } from "@/domain/patch";
import { allRanksRows, countObservations, globalBuildsViews, mergeRows, poolRows, rowProblem, STORED_VALUES_PER_KIND, trimKinds, type GlobalBuildRow, type GlobalObservation, type RankGroup } from "@/domain/global-builds";
import { processEgress } from "@/server/db/egress";
import { createPlayer, getOrCreateTeam } from "@/server/repositories/team";

/*
  The global builds' ingestion route against a real database (docs/GLOBAL_BUILDS.md, "The data
  path"): a platform's window is counted exactly once (a retry answers "already counted", a stale
  cursor "taken", two windows at once both land without a lost update), merged and trimmed; older
  patches go before every write and their counts are dropped; nothing is written over the storage
  cap; invalid or identifier-like values are refused without being repeated; every write is refused
  while the code switch is off (it is, in this build: the "on" here is the test's) and on the
  in-memory demo; the route answers only under CRON_SECRET; its state gives the team's accounts as
  keyed digests only, and only while the collection is open.
*/

const state = vi.hoisted(() => ({ db: null as unknown, on: true }));
vi.mock("@/server/bootstrap", () => ({ getAppDb: async () => state.db }));
vi.mock("@/server/global-builds/switch", async (orig) => {
  const real = await orig<typeof import("@/server/global-builds/switch")>();
  return {
    ...real,
    get GLOBAL_BUILDS_REGISTERED() {
      return state.on;
    },
    ingestionGate: (env: NodeJS.ProcessEnv = process.env, registered?: boolean) => real.ingestionGate(env, registered ?? state.on),
  };
});

import { GET, POST } from "@/app/api/global-builds/route";
import { collectorState, ingestWindow } from "@/server/global-builds/ingest";
import { windowSchema } from "@/server/global-builds/ingest-schema";
import { excludeToken, riotKeyToken } from "@/server/global-builds/exclude";
import { globalBuildsBytes, globalBuildsDiskBytes, GLOBAL_BUILDS_MAX_BYTES, keptGlobalPatches, pruneGlobalBuilds, putGlobalBuilds, readChampionGlobalBuilds } from "@/server/global-builds/store";

const rowsOf = <T,>(r: unknown): T[] => ((r as { rows?: T[] }).rows ?? (r as T[])) as T[];
const SECRET = "global-builds-ingest-test-secret";
const NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000;
const H = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const PAGE = "8000:8005,9111,9104,8299|8300:8304,8345#5005,5008,5001";

async function makeCurrent(db: Db, current: string, previous: string) {
  await db.update(patches).set({ isCurrent: false });
  for (const [id, isCurrent] of [[previous, false], [current, true]] as const) {
    await db.insert(patches).values({ id, ddragonVersion: `${id}.1`, isCurrent, sortKey: patchSortKey(id) }).onConflictDoUpdate({ target: patches.id, set: { isCurrent, ddragonVersion: `${id}.1` } });
  }
  invalidateChampionCaches();
  invalidateCache("patch");
}

const seat = (champion: number, role: GlobalObservation["role"], weight: number, win: boolean, values: GlobalObservation["values"] = {}): GlobalObservation => ({ category: "rift", champion, role, group: "emerald-diamond", win, weight, timeline: true, values: { page: PAGE, spells: "4,14", ...values } });
function rows(patch = "16.23", weight = 2, seats = 4): GlobalBuildRow[] {
  return countObservations(
    Array.from({ length: seats }, (_, i) => seat(222, "BOTTOM", weight, i % 2 === 0, { core: i % 2 ? "6672>3031>3036" : "3031>6672>3036" })),
    patch,
  );
}
function windowBody(over: Partial<{ platform: string; cursor: string | null; start: string; end: string; rows: GlobalBuildRow[]; totals: unknown[] }> = {}) {
  const end = NOW - H;
  return { kind: "window" as const, platform: "euw1", cursor: null, start: iso(end - 24 * H), end: iso(end), rows: rows(), totals: [{ patch: "16.23", category: "rift", group: "emerald-diamond", n: 1, w: 2, tiers: ["DIAMOND"] }], ...over };
}
const parsed = (body: unknown) => windowSchema.parse(body);
const ON = { registered: true, env: {} as NodeJS.ProcessEnv, now: NOW };

async function post(body: unknown, auth: string | null = `Bearer ${SECRET}`) {
  const res = await POST(new NextRequest("http://localhost/api/global-builds", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) } }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, text: "" };
}
async function stored(db: Db, champion = 222) {
  return (await readChampionGlobalBuilds(db, { champion, patches: ["16.24", "16.23", "16.22", "16.21", "16.20"] })).rows;
}
async function cursorOf(db: Db, platform: string) {
  const [c] = rowsOf<{ window_end: Date | string; windows: number; games: number }>(await db.execute(sql`SELECT window_end, windows, games FROM global_build_cursors WHERE platform = ${platform}`));
  return c ? { end: new Date(c.window_end).toISOString(), windows: Number(c.windows), games: Number(c.games) } : null;
}

describe("the global builds' ingestion", () => {
  let handle: DbHandle;
  let db: Db;
  const savedSecret = process.env.CRON_SECRET;
  beforeAll(async () => {
    handle = await testDb();
    db = handle.db;
    state.db = db;
    process.env.CRON_SECRET = SECRET;
    await syncStaticData(db, new FixtureStaticProvider(), { fingerprint: false });
    await makeCurrent(db, "16.23", "16.22");
  }, 120_000);
  afterAll(async () => {
    if (savedSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = savedSecret;
    await handle?.close();
  });
  beforeEach(async () => {
    state.on = true;
    for (const table of ["global_builds", "global_build_totals", "global_build_cursors", "global_build_population", "global_build_names"]) await db.execute(sql.raw(`DELETE FROM ${table}`));
  });

  it("counts a window once: its rows, totals and cursor together; a retry answers 'already counted' and adds nothing", async () => {
    const body = windowBody();
    expect(await ingestWindow(db, parsed(body), ON)).toMatchObject({ ok: true, outcome: "counted", rows: 1, dropped: 0 });
    const [row] = await stored(db);
    expect(row).toEqual(rows()[0]);
    expect(await cursorOf(db, "euw1")).toEqual({ end: body.end, windows: 1, games: 1 });
    const [t] = rowsOf<Record<string, unknown>>(await db.execute(sql`SELECT n, w, platforms, tiers, first_window, last_window FROM global_build_totals WHERE patch = '16.23' AND category = 'rift'`));
    expect(t).toMatchObject({ n: 1, w: 2, platforms: ["euw1"], tiers: ["DIAMOND"] });
    expect(new Date(t!.first_window as string).toISOString()).toBe(body.start);
    // The same window again (a retried request): nothing more.
    expect(await ingestWindow(db, parsed(body), ON)).toMatchObject({ ok: true, outcome: "already counted", rows: 0 });
    expect((await stored(db))[0]!.n).toBe(4);
    expect(await cursorOf(db, "euw1")).toEqual({ end: body.end, windows: 1, games: 1 });
  });

  it("merges the next window from the cursor, and refuses a window from a cursor that moved ('taken')", async () => {
    const first = windowBody({ end: iso(NOW - 25 * H), start: iso(NOW - 49 * H) });
    await ingestWindow(db, parsed(first), ON);
    const next = windowBody({ cursor: first.end, start: first.end, totals: [{ patch: "16.23", category: "rift", group: "emerald-diamond", n: 2, w: 4, tiers: ["EMERALD", "DIAMOND"] }] });
    expect(await ingestWindow(db, parsed(next), ON)).toMatchObject({ outcome: "counted" });
    const [row] = await stored(db);
    expect(row).toMatchObject({ n: 8, w: 16, w2: 32, ww: 8 });
    expect(rowProblem(row)).toBeNull();
    expect(await cursorOf(db, "euw1")).toMatchObject({ end: next.end, windows: 2, games: 3 });
    const [t] = rowsOf<Record<string, unknown>>(await db.execute(sql`SELECT n, tiers FROM global_build_totals WHERE patch = '16.23' AND category = 'rift'`));
    expect(t).toMatchObject({ n: 3, tiers: ["DIAMOND", "EMERALD"] });
    // A collector that read the old cursor: the window is not counted again.
    const stale = windowBody({ cursor: first.end, start: first.end, end: iso(NOW - 2 * H) });
    expect(await ingestWindow(db, parsed(stale), ON)).toMatchObject({ ok: false, outcome: "taken", status: 409 });
    // A first window for a platform that already has a cursor: taken too.
    expect(await ingestWindow(db, parsed(windowBody({ end: iso(NOW - 3 * H), start: iso(NOW - 27 * H) })), ON)).toMatchObject({ outcome: "taken" });
    expect((await stored(db))[0]!.n).toBe(8);
  });

  // Added 1 Dec 2026 (the owner's request: ARAM in the builds and runes, not just Mayhem).
  it("counts a window's ARAM games in rows and totals of their own, beside the same champion's Summoner's Rift rows, merged apart across windows", async () => {
    const aram = (n: number, weight: number) =>
      countObservations(
        Array.from({ length: n }, (_, i): GlobalObservation => ({ category: "aram", champion: 222, role: "all", group: "all", win: i % 2 === 0, weight, timeline: true, values: { page: PAGE, spells: "4,32", start: "1038,2003", core: "6672>3094>3031", boots: "3006" } })),
        "16.23",
      );
    const first = windowBody({ end: iso(NOW - 25 * H), start: iso(NOW - 49 * H), rows: [...rows(), ...aram(3, 5)], totals: [{ patch: "16.23", category: "rift", group: "gold-platinum", n: 1, w: 2, tiers: ["GOLD"] }, { patch: "16.23", category: "aram", group: "all", n: 1, w: 5, tiers: ["SILVER"] }] });
    expect(await ingestWindow(db, parsed(first), ON)).toMatchObject({ ok: true, outcome: "counted", rows: 2 });
    const next = windowBody({ cursor: first.end, start: first.end, rows: aram(2, 4), totals: [{ patch: "16.23", category: "aram", group: "all", n: 1, w: 4, tiers: ["IRON"] }] });
    expect(await ingestWindow(db, parsed(next), ON)).toMatchObject({ ok: true, outcome: "counted", rows: 1 });
    const all = await stored(db);
    const rift = all.find((r) => r.category === "rift")!;
    const aramRow = all.find((r) => r.category === "aram")!;
    // The Rift row is the first window's alone; ARAM's holds both windows' ARAM seats, merged as mergeRows merges them.
    expect(rift).toEqual(rows()[0]);
    expect(aramRow).toEqual(mergeRows(aram(3, 5)[0]!, aram(2, 4)[0]!));
    expect(aramRow).toMatchObject({ role: "all", n: 5, w: 23 });
    expect(rowProblem(aramRow)).toBeNull();
    const totals = rowsOf<Record<string, unknown>>(await db.execute(sql`SELECT category, n, w, tiers FROM global_build_totals WHERE patch = '16.23' ORDER BY category`));
    expect(totals).toEqual([
      { category: "aram", n: 2, w: 9, tiers: ["SILVER", "IRON"] },
      { category: "rift", n: 1, w: 2, tiers: ["GOLD"] },
    ]);
    // An ARAM row with a Summoner's Rift position, or a Rift row with ARAM's one role, is refused (ARAM has no roles), and ARAM: Mayhem is no category at all.
    // And (1 Dec 2026) a Summoner's Rift row of "all" (its totals of "all" are its distinct games: taken), an ARAM or Arena row or total of a rank group: Summoner's Rift's are a rank group's, ARAM's and Arena's "all".
    for (const bad of [{ ...aram(1, 1)[0]!, role: "BOTTOM" }, { ...rows()[0]!, role: "all" }, { ...aram(1, 1)[0]!, category: "mayhem" }, { ...rows()[0]!, group: "all" }, { ...aram(1, 1)[0]!, group: "gold-platinum" }, { ...rows()[0]!, group: "diamond" }]) expect(windowSchema.safeParse(windowBody({ rows: [bad as GlobalBuildRow] })).success).toBe(false);
    for (const bad of [{ patch: "16.23", category: "mayhem", group: "all", n: 1, w: 1, tiers: [] }, { patch: "16.23", category: "arena", group: "gold-platinum", n: 1, w: 1, tiers: [] }, { patch: "16.23", category: "rift", group: "gold-platinum", n: 1, w: 1, tiers: ["DIAMOND"] }, { patch: "16.23", category: "rift", n: 1, w: 1, tiers: [] }])
      expect(windowSchema.safeParse(windowBody({ totals: [bad] })).success, JSON.stringify(bad)).toBe(false);
    // Each category's totals (Summoner's Rift's per rank group) on each of a window's patches fit in one request.
    // And Summoner's Rift's distinct games, "all" (fix round of 1 Dec 2026): seven a patch, 28 in all.
    const groups: Array<[string, string, string[]]> = [["rift", "iron-silver", ["SILVER"]], ["rift", "gold-platinum", ["GOLD"]], ["rift", "emerald-diamond", ["DIAMOND"]], ["rift", "master-plus", ["MASTER"]], ["rift", "all", ["SILVER", "MASTER"]], ["arena", "all", ["GOLD"]], ["aram", "all", ["GOLD"]]];
    const many = ["16.21", "16.22", "16.23", "16.24"].flatMap((patch) => groups.map(([category, group, tiers]) => ({ patch, category, group, n: 1, w: 1, tiers })));
    expect(many).toHaveLength(28);
    expect(windowSchema.safeParse(windowBody({ totals: many })).success).toBe(true);
    expect(windowSchema.safeParse(windowBody({ totals: [...many, many[0]] })).success).toBe(false);
  });

  // Added in the fix round of 1 Dec 2026: the source line's All ranks game count is exact, a game reached through players of two groups once.
  it("counts a game reached through two rank groups once in All ranks' total, and once in each group's", async () => {
    const goldSeats = (n: number) => countObservations(Array.from({ length: n }, (_, i) => ({ ...seat(222, "BOTTOM", 2, i % 2 === 0), group: "gold-platinum" as const })), "16.23");
    const masterSeats = (n: number) => countObservations(Array.from({ length: n }, (_, i) => ({ ...seat(222, "BOTTOM", 1, i % 2 === 0), group: "master-plus" as const })), "16.23");
    // One window: three Summoner's Rift games, one of them reached through a Gold player and a Master player.
    const totals = [
      { patch: "16.23", category: "rift", group: "gold-platinum", n: 2, w: 4, tiers: ["GOLD"] },
      { patch: "16.23", category: "rift", group: "master-plus", n: 2, w: 2, tiers: ["MASTER"] },
      { patch: "16.23", category: "rift", group: "all", n: 3, w: 6, tiers: ["GOLD", "MASTER"] },
    ];
    expect(await ingestWindow(db, parsed(windowBody({ rows: [...goldSeats(120), ...masterSeats(30)], totals })), ON)).toMatchObject({ outcome: "counted", rows: 2 });
    const read = await readChampionGlobalBuilds(db, { champion: 222, patches: ["16.23", "16.22", "16.21"], window: { current: "16.23", patches: ["16.23", "16.22", "16.21"] } });
    expect(read.totals.map((t) => `${t.group} ${t.n}`).sort()).toEqual(["all 3", "gold-platinum 2", "master-plus 2"]);
    const views = globalBuildsViews({ championName: "Jinx", window: { current: "16.23", patches: ["16.23", "16.22", "16.21"] }, ...read, icons: { item: (id) => ({ url: "", name: String(id) }), rune: (id) => ({ url: "", name: String(id) }), spell: (k) => ({ url: "", name: String(k) }), shard: (id) => ({ url: "", name: String(id) }) } });
    // All ranks: 3 games (not the groups' 4); Gold–Platinum its own 2.
    expect(views.views.rift).toMatchObject({ status: "shown", sample: { rank: null, categoryGames: 3 } });
    expect(views.riftRanks["gold-platinum"]).toMatchObject({ status: "shown", sample: { rank: "gold-platinum", categoryGames: 2 } });
    // A row of Summoner's Rift's "all" is still refused: rows are a rank group's.
    expect(windowSchema.safeParse(windowBody({ rows: [{ ...goldSeats(1)[0]!, group: "all" } as GlobalBuildRow] })).success).toBe(false);
  });

  it("lands two windows at once without a lost update, and counts the same window sent twice at once once", async () => {
    const [a, b] = await Promise.all([ingestWindow(db, parsed(windowBody({ platform: "euw1" })), ON), ingestWindow(db, parsed(windowBody({ platform: "kr" })), ON)]);
    expect([a.outcome, b.outcome]).toEqual(["counted", "counted"]);
    expect((await stored(db))[0]).toMatchObject({ n: 8, w: 16 });
    const same = windowBody({ platform: "na1" });
    const both = await Promise.all([ingestWindow(db, parsed(same), ON), ingestWindow(db, parsed(same), ON)]);
    expect(both.map((x) => x.outcome).sort()).toEqual(["already counted", "counted"]);
    expect((await stored(db))[0]).toMatchObject({ n: 12, w: 24 });
  });

  it("trims each kind to its 40 heaviest values and keeps its total, across merges", async () => {
    const many = countObservations(
      Array.from({ length: 120 }, (_, i) => seat(103, "MIDDLE", 1 + (i % 7), i % 3 === 0, { start: `${1000 + i}` })),
      "16.23",
    );
    expect(many[0]!.kinds.start!.length).toBe(121);
    await ingestWindow(db, parsed(windowBody({ rows: many })), ON);
    const [row] = await stored(db, 103);
    expect(row!.kinds.start!.length).toBe(41);
    expect(row!.kinds.start![0]).toEqual(["", 120, many[0]!.kinds.start![0]![2], many[0]!.kinds.start![0]![3], many[0]!.kinds.start![0]![4]]);
    expect(rowProblem(row)).toBeNull();
  });

  /** A seeded generator (mulberry32), so the rows are the same on every run. */
  const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  /** A window's rows: `champions` × five roles, `seats` each, every kind with many values and fractional weights (as the collector's). */
  function busyRows(random: () => number, patch: string, champions: number[], seats: number, spread = 60, groups: readonly RankGroup[] = ["emerald-diamond"]): GlobalBuildRow[] {
    const roles = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"] as const;
    const id = (base: number) => `${base + Math.floor(random() ** 2 * spread)}`;
    const obs: GlobalObservation[] = [];
    for (const champion of champions)
      for (const role of roles)
        for (let i = 0; i < seats; i += 1) {
          const items = [id(3000), id(3100), id(3200), id(3300), id(3400), id(3500)];
          if (new Set(items).size < 6) continue;
          obs.push({ category: "rift", champion, role, group: groups[i % groups.length]!, win: random() < 0.5, weight: 50 + random() * 4_000, timeline: true, values: { page: PAGE, spells: "4,14", start: id(1000), core: items.slice(0, 3).join(">"), build: items.slice(0, 5).join(">"), item4: items[3]!, item5: items[4]!, item6: items[5]!, boots: random() < 0.1 ? "none" : "3006" } });
        }
    return countObservations(obs, patch);
  }

  // Added 30 Nov 2026 (review integrity-ingest-egress, ops-1): the merge read every stored row of the window's champions back into the app, about the whole patch per window.
  it("merges inside the database: a window over a full patch sends back a few kilobytes, not the stored rows", async () => {
    const random = rng(11);
    const champions = Array.from({ length: 40 }, (_, i) => 1 + i);
    // A patch's rows at their bound (40 values a kind), stored.
    await putGlobalBuilds(db, { rows: busyRows(random, "16.23", champions, 120).map((r) => ({ ...r, kinds: trimKinds(r.kinds) })) });
    const storedText = rowsOf<{ bytes: number | string }>(await db.execute(sql`SELECT sum(length(kinds::text)) AS bytes FROM global_builds`))[0]!.bytes;
    expect(Number(storedText)).toBeGreaterThan(1_500_000);
    const delta = busyRows(random, "16.23", champions, 6);
    const before = processEgress().bytes;
    expect(await ingestWindow(db, parsed(windowBody({ rows: delta })), ON)).toMatchObject({ ok: true, outcome: "counted", rows: delta.length });
    const sent = processEgress().bytes - before;
    expect(sent).toBeLessThan(20_000);
  });

  // Added 30 Nov 2026 (review integrity-ingest-egress, integrity-trim-lockout): the database's merge is domain/global-builds mergeRows, window after window.
  // Rows of two rank groups (1 Dec 2026): each merges into its own group's row only.
  it("merges as mergeRows does: the same counts, the same values kept in the same order, the window's freshest values included, each rank group apart", async () => {
    const random = rng(29);
    const champions = [222, 103];
    let expected = new Map<string, GlobalBuildRow>();
    for (let i = 0; i < 6; i += 1) {
      // The spread grows: later windows bring values the first never saw.
      const delta = busyRows(random, "16.23", champions, 40, 30 + i * 25, ["gold-platinum", "master-plus"]);
      const end = NOW - (30 - i * 2) * H;
      const cursor = i === 0 ? null : iso(end - 2 * H);
      expect(await ingestWindow(db, parsed(windowBody({ cursor, start: iso(end - 2 * H), end: iso(end), rows: delta })), ON)).toMatchObject({ outcome: "counted" });
      const next = new Map(expected);
      for (const d of delta) {
        const key = `${d.champion}|${d.role}|${d.group}`;
        const was = next.get(key);
        next.set(key, was ? mergeRows(was, d) : { ...d, kinds: trimKinds(d.kinds) });
      }
      expected = next;
    }
    const got = [...(await stored(db, 222)), ...(await stored(db, 103))];
    expect(got).toHaveLength(expected.size);
    for (const row of got) {
      const want = expected.get(`${row.champion}|${row.role}|${row.group}`)!;
      expect(rowProblem(row)).toBeNull();
      expect(row.n).toBe(want.n);
      expect(row.tl).toBe(want.tl);
      for (const k of ["w", "w2", "ww"] as const) expect(row[k] / want[k]).toBeCloseTo(1, 12);
      expect(Object.keys(row.kinds).sort()).toEqual(Object.keys(want.kinds).sort());
      for (const [kind, entries] of Object.entries(want.kinds)) {
        const mine = row.kinds[kind as keyof typeof row.kinds]!;
        expect(mine.map((e) => e[0]), kind).toEqual(entries!.map((e) => e[0]));
        for (const [j, e] of entries!.entries()) {
          expect(mine[j]![1]).toBe(e[1]);
          for (const c of [2, 3, 4] as const) expect(Math.abs(mine[j]![c] - e[c])).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(e[c])));
        }
      }
    }
    // Some kind holds more than its 40 heaviest: a window's freshest values stayed.
    expect(got.some((r) => Object.values(r.kinds).some((e) => e!.length > 41))).toBe(true);
    expect(new Set(got.map((r) => r.group))).toEqual(new Set(["gold-platinum", "master-plus"]));
  });

  // Added 1 Dec 2026 (the window of three patches): the page's read pools the window's kinds inside the database, as poolRows does, and reads about one stored row's kinds per shown key.
  // Changed 1 Dec 2026 (rank groups): two groups' rows, pooled per group and, for All ranks, the groups added up.
  it("pools the window's kinds inside the database as poolRows does, per rank group and for All ranks, and reads about one row's kinds per key the page shows", async () => {
    const random = rng(41);
    const champion = 222;
    const window = { current: "16.23", patches: ["16.23", "16.22", "16.21"] };
    // Each patch's rows at their stored bound (50 values a kind), with fractional weights, in two rank groups; a fourth patch outside the window.
    const perPatch = ["16.23", "16.22", "16.21", "16.20"].flatMap((patch, i) => busyRows(random, patch, [champion], 120 + i * 10, 60 + i * 15, ["gold-platinum", "master-plus"]).map((r) => ({ ...r, kinds: trimKinds(r.kinds, STORED_VALUES_PER_KIND) })));
    await putGlobalBuilds(db, { rows: perPatch });
    let before = processEgress().bytes;
    const full = await readChampionGlobalBuilds(db, { champion, patches: window.patches });
    const fullBytes = processEgress().bytes - before;
    expect(new Set(full.rows.map((r) => r.patch))).toEqual(new Set(window.patches));
    const want = [...poolRows(full.rows, window), ...poolRows(allRanksRows(full.rows), window)];
    before = processEgress().bytes;
    const pooled = await readChampionGlobalBuilds(db, { champion, patches: window.patches, window });
    const pooledBytes = processEgress().bytes - before;
    const shown = pooled.rows.filter((r) => Object.keys(r.kinds).length);
    // Five roles for All ranks and in each of the two groups.
    expect(shown).toHaveLength(15);
    expect(new Set(shown.map((r) => r.group))).toEqual(new Set(["all", "gold-platinum", "master-plus"]));
    for (const row of pooled.rows) {
      const w = want.find((x) => x.role === row.role && x.group === row.group)!;
      expect(row.n).toBe(w.n);
      expect(row.tl).toBe(w.tl);
      for (const k of ["w", "w2", "ww"] as const) expect(row[k] / w[k]).toBeCloseTo(1, 12);
      expect(Object.keys(row.kinds).sort()).toEqual(Object.keys(w.kinds).sort());
      for (const [kind, entries] of Object.entries(w.kinds)) {
        const mine = row.kinds[kind as keyof typeof row.kinds]!;
        expect(mine.map((e) => e[0]), kind).toEqual(entries!.map((e) => e[0]));
        for (const [j, e] of entries!.entries()) {
          expect(mine[j]![1]).toBe(e[1]);
          for (const c of [2, 3, 4] as const) expect(Math.abs(mine[j]![c] - e[c])).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(e[c])));
        }
      }
    }
    // Some kind was trimmed: more values over the three patches than the stored bound.
    expect(shown.some((r) => Object.values(r.kinds).some((e) => e!.length === STORED_VALUES_PER_KIND + 1))).toBe(true);
    // About one row's kinds per shown key (a full row is about 12 KB), well under the three patches' rows of both groups (All ranks' keys pool both groups: 15 keys against 30 stored rows).
    // Bytes are counted on the PostgreSQL client only (src/server/db/egress.ts): PGlite sends nothing over a connection, so there both reads count 0.
    if (process.env.TEST_DATABASE_URL) {
      expect(pooledBytes / shown.length).toBeLessThan(30_000);
      expect(pooledBytes).toBeLessThan(fullBytes * 0.7);
    }
  });

  // Added 30 Nov 2026 (review integrity-cap-latch, ops-5): the cap counted the files' size, which the retention's deletions and autovacuum never shrink, so once over it every write was refused for good.
  it("counts live data against the cap: after rewrites and the retention's deletion of a patch, the next window is counted", async () => {
    const random = rng(5);
    const champions = Array.from({ length: 12 }, (_, i) => 300 + i);
    await putGlobalBuilds(db, { rows: [...busyRows(random, "16.22", champions, 60), ...busyRows(random, "16.23", champions, 60)].map((r) => ({ ...r, kinds: trimKinds(r.kinds) })) });
    const full = await globalBuildsBytes(db);
    const cap = Math.round(full * 1.25);
    // Several windows rewrite the current patch's rows (each merge leaves the old versions behind until a vacuum).
    for (let i = 0; i < 4; i += 1) {
      const end = NOW - (20 - i * 2) * H;
      expect(await ingestWindow(db, parsed(windowBody({ cursor: i === 0 ? null : iso(end - 2 * H), start: iso(end - 2 * H), end: iso(end), rows: busyRows(random, "16.23", champions, 4) })), { ...ON, maxBytes: cap })).toMatchObject({ outcome: "counted" });
    }
    expect(await globalBuildsDiskBytes(db)).toBeGreaterThan(cap);
    // A new patch: 16.22 is no longer kept, and its deletion makes room at once.
    await makeCurrent(db, "16.24", "16.23");
    try {
      const end = NOW - 4 * H;
      expect(await ingestWindow(db, parsed(windowBody({ cursor: iso(NOW - 14 * H), start: iso(NOW - 14 * H), end: iso(end), rows: busyRows(random, "16.24", champions, 4), totals: [{ patch: "16.24", category: "rift", group: "emerald-diamond", n: 1, w: 2, tiers: ["DIAMOND"] }] })), { ...ON, maxBytes: cap })).toMatchObject({ outcome: "counted" });
      expect(await globalBuildsBytes(db)).toBeLessThan(cap);
    } finally {
      await makeCurrent(db, "16.23", "16.22");
    }
  });

  // Changed 1 Dec 2026 (the window of three patches): the current patch and the one before it were kept.
  it("deletes patches older than the two before the current one before every write, drops their counts, and keeps a patch newer than the current one", async () => {
    // The known patches are 16.23 and 16.22: the window's third, 16.21, comes from the numbers.
    expect(await keptGlobalPatches(db)).toMatchObject({ current: "16.23", previous: "16.22", window: ["16.23", "16.22", "16.21"], oldest: "16.21" });
    await db.execute(sql`INSERT INTO global_build_totals (patch, category, rank_group, n, w) VALUES ('16.20', 'rift', 'gold-platinum', 5, 5), ('16.21', 'rift', 'gold-platinum', 5, 5), ('16.22', 'rift', 'gold-platinum', 5, 5)`);
    await db.execute(sql`INSERT INTO global_build_names (patch, kind, id, name) VALUES ('16.19', 'augment', 1, 'Old')`);
    const body = windowBody({ rows: [...rows("16.23"), ...rows("16.21"), ...rows("16.20"), ...rows("16.24")], totals: [{ patch: "16.20", category: "rift", group: "gold-platinum", n: 1, w: 2, tiers: [] }, { patch: "16.21", category: "rift", group: "gold-platinum", n: 1, w: 2, tiers: [] }, { patch: "16.24", category: "rift", group: "gold-platinum", n: 1, w: 2, tiers: [] }] });
    expect(await ingestWindow(db, parsed(body), ON)).toMatchObject({ outcome: "counted", rows: 3, dropped: 1 });
    expect((await stored(db)).map((r) => r.patch).sort()).toEqual(["16.21", "16.23", "16.24"]);
    const left = rowsOf<{ patch: string }>(await db.execute(sql`SELECT patch FROM global_build_totals UNION SELECT patch FROM global_build_names ORDER BY 1`)).map((r) => r.patch);
    expect(left).toEqual(["16.21", "16.22", "16.24"]);
    // The daily housekeeping runs the same retention with the collection off.
    state.on = false;
    await db.execute(sql`INSERT INTO global_build_totals (patch, category, n, w) VALUES ('16.19', 'arena', 1, 1), ('16.20', 'arena', 1, 1)`);
    expect(await pruneGlobalBuilds(db)).toBe(2);
    // A new patch: the oldest of the three goes.
    await makeCurrent(db, "16.24", "16.23");
    expect(await pruneGlobalBuilds(db)).toBe(2); // 16.21's row and totals
    expect(rowsOf<{ patch: string }>(await db.execute(sql`SELECT patch FROM global_build_totals UNION SELECT patch FROM global_builds ORDER BY 1`)).map((r) => r.patch)).toEqual(["16.22", "16.23", "16.24"]);
    // A season's first patch keeps only itself (and anything newer).
    await makeCurrent(db, "17.1", "16.24");
    expect((await keptGlobalPatches(db))?.window).toEqual(["17.1"]);
    // With no current patch known, nothing is deleted and nothing written.
    await db.update(patches).set({ isCurrent: false });
    invalidateChampionCaches();
    expect(await pruneGlobalBuilds(db)).toBe(0);
    expect(await ingestWindow(db, parsed(windowBody({ platform: "kr" })), ON)).toMatchObject({ ok: false, outcome: "no current patch" });
    await db.execute(sql`DELETE FROM patches WHERE id IN ('17.1', '16.24')`);
    await makeCurrent(db, "16.23", "16.22");
  });

  it("writes nothing over the storage cap, the cursor included", async () => {
    expect(await ingestWindow(db, parsed(windowBody()), { ...ON, maxBytes: 0 })).toMatchObject({ ok: false, outcome: "storage cap", status: 507 });
    expect(await stored(db)).toEqual([]);
    expect(await cursorOf(db, "euw1")).toBeNull();
  });

  it("refuses a window that is not one: in the future, longer than a day, before its cursor", async () => {
    const end = NOW - H;
    for (const [over, words] of [
      [{ end: iso(NOW), start: iso(NOW - 24 * H) }, "ends less than an hour ago"],
      [{ start: iso(end - 30 * H) }, "longer than a day"],
      [{ cursor: iso(end - 2 * H), start: iso(end - 3 * H) }, "starts before its cursor"],
      [{ start: iso(end), end: iso(end) }, "ends before it starts"],
    ] as const)
      expect(await ingestWindow(db, parsed(windowBody(over)), ON)).toMatchObject({ ok: false, outcome: "refused", error: expect.stringContaining(words) });
    expect(await cursorOf(db, "euw1")).toBeNull();
  });

  it("refuses writes while the code switch is off, and on the in-memory demo", async () => {
    expect(await ingestWindow(db, parsed(windowBody()), { ...ON, registered: false })).toMatchObject({ ok: false, outcome: "off", status: 403, off: ["not-registered"] });
    expect(await ingestWindow(db, parsed(windowBody()), { ...ON, env: { UNIIVERSE_DB_MODE: "memory" } as unknown as NodeJS.ProcessEnv })).toMatchObject({ outcome: "off", off: ["demo"] });
    state.on = false;
    const res = await post(windowBody());
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ ok: false, outcome: "off", off: ["not-registered"] });
    expect(await stored(db)).toEqual([]);
  });

  it("answers only under CRON_SECRET, compared in full", async () => {
    for (const auth of [null, "Bearer wrong", `Bearer ${SECRET}x`, SECRET, `Basic ${SECRET}`]) {
      expect((await post(windowBody(), auth)).status).toBe(401);
      const res = await GET(new NextRequest("http://localhost/api/global-builds", { headers: auth ? { authorization: auth } : {} }));
      expect(res.status).toBe(401);
    }
    delete process.env.CRON_SECRET;
    try {
      expect((await post(windowBody())).status).toBe(503);
    } finally {
      process.env.CRON_SECRET = SECRET;
    }
    expect(await stored(db)).toEqual([]);
  });

  it("counts a window through the route, and drops the page's cache", async () => {
    const res = await post(windowBody());
    expect(res).toMatchObject({ status: 200, body: { ok: true, outcome: "counted", rows: 1 } });
    expect((await post(windowBody())).body).toMatchObject({ outcome: "already counted" });
  });

  it("refuses identifier-like and invalid values without repeating them, and writes nothing", async () => {
    const PUUID = "x".repeat(20) + "-PUUID-like-0123456789abcdef0123456789abcdef";
    const base = windowBody();
    const row = base.rows[0]!;
    const cases: unknown[] = [
      { ...base, rows: [{ ...row, puuid: PUUID }] },
      { ...base, matchId: "EUW1_7234567890" },
      { ...base, rows: [{ ...row, kinds: { ...row.kinds, spells: [[PUUID, 1, 1, 1, 0]] } }] },
      { ...base, rows: [{ ...row, kinds: { [PUUID]: [["1", 1, 1, 1, 0]] } }] },
      { ...base, rows: [{ ...row, kinds: { core: [["", 1, 1, 1, 0], ["Someone#EUW", 1, 1, 1, 0]] } }] },
      { ...base, rows: [{ ...row, role: "ADC" }] },
      { ...base, rows: [{ ...row, champion: 0 }] },
      { ...base, rows: [{ ...row, n: 1.5 }] },
      { ...base, rows: [{ ...row, w: -1 }] },
      { ...base, rows: [{ ...row, category: "mayhem" }] },
      { ...base, platform: "EUW1_7234567890" },
      { ...base, platform: "ph2" },
      { ...base, totals: [{ patch: "16.23", category: "rift", group: "gold-platinum", n: 1, w: 1, tiers: ["WOOD"] }] },
      { ...base, totals: [{ patch: "16.23", category: "rift", group: "gold-platinum", n: 1, w: 1, tiers: [], platforms: ["euw1"] }] },
      { ...base, rows: [{ ...row, group: "EUW1_7234567890" }] },
      { ...base, cursor: "yesterday" },
      { kind: "names", patch: "16.23", names: [{ id: 1, name: "Someone#EUW", rarity: null }] },
      { kind: "names", patch: "16.23", names: [{ id: 1, name: "x".repeat(70), rarity: null }] },
      { kind: "population", patch: "16.23", strata: [{ platform: "euw1", tier: "DIAMOND", division: "I", players: 500, pages: 0 }] },
      { kind: "population", patch: "16.23", strata: [{ platform: "euw1", tier: "MASTER", division: "I", players: 10, pages: 1, puuids: [PUUID] }] },
      { kind: "delete", patch: "16.23" },
      "not json at all",
      [],
    ];
    for (const body of cases) {
      const res = await post(body);
      expect(res.status, JSON.stringify(body).slice(0, 120)).toBe(400);
      expect(res.body.ok).toBe(false);
      const text = JSON.stringify(res.body);
      for (const sent of [PUUID, "EUW1_7234567890", "Someone#EUW", "WOOD", "xxxxxxxxxx"]) expect(text).not.toContain(sent);
    }
    expect(await stored(db)).toEqual([]);
    expect(await cursorOf(db, "euw1")).toBeNull();
    // A body over the limit is refused unread.
    expect((await post(JSON.stringify({ ...base, pad: "x".repeat(4_100_000) }))).status).toBe(413);
  });

  // Changed 1 Dec 2026 (every rank, Iron IV to Challenger): from 30 Nov the route refused the tiers below Diamond.
  it("refuses a window's totals tier and a population stratum that is not the ladder's, naming the field and never the value", async () => {
    const base = windowBody();
    const stratum = { platform: "euw1", tier: "GOLD", division: "IV", players: 41_000, pages: 200 };
    const cases: Array<[unknown, RegExp]> = [
      [{ ...base, totals: [{ patch: "16.23", category: "rift", group: "gold-platinum", n: 1, w: 2, tiers: ["GOLD", "DIAMOND IV"] }] }, /^totals\.\[0\]\.tiers\.\[1\]: /],
      [{ ...base, totals: [{ patch: "16.23", category: "rift", group: "gold-platinum", n: 1, w: 2, tiers: ["gold"] }] }, /^totals\.\[0\]\.tiers\.\[0\]: /],
      // A rank group's totals hold its own tiers only (1 Dec 2026).
      [{ ...base, totals: [{ patch: "16.23", category: "rift", group: "gold-platinum", n: 1, w: 2, tiers: ["GOLD", "DIAMOND"] }] }, /^totals\.\[0\]: totals: tiers$/],
      [{ kind: "population", patch: "16.23", strata: [stratum, { ...stratum, tier: "WOOD", division: "II" }] }, /^strata\.\[1\]\.tier: /],
      // An apex tier has one division, I: Master II is no stratum of the frame.
      [{ kind: "population", patch: "16.23", strata: [{ ...stratum, tier: "MASTER", division: "II" }] }, /^strata\.\[0\]\.division: not a stratum of the frame$/],
      [{ kind: "population", patch: "16.23", strata: [{ ...stratum, division: "V" }] }, /^strata\.\[0\]\.division: /],
      // At most every platform's 31 strata (465).
      [{ kind: "population", patch: "16.23", strata: Array.from({ length: 466 }, () => stratum) }, /^strata: /],
    ];
    for (const [body, error] of cases) {
      const res = await post(body);
      expect(res.status, JSON.stringify(body).slice(0, 160)).toBe(400);
      expect(res.body).toMatchObject({ ok: false, outcome: "refused" });
      expect(String(res.body.error)).toMatch(error);
      for (const sent of ["DIAMOND IV", "gold", "WOOD"]) expect(JSON.stringify(res.body)).not.toContain(sent);
    }
    expect(await cursorOf(db, "euw1")).toBeNull();
    expect(rowsOf(await db.execute(sql`SELECT 1 FROM global_build_population`))).toEqual([]);
    expect(rowsOf(await db.execute(sql`SELECT 1 FROM global_build_totals`))).toEqual([]);
    // Every platform's 31 strata, Iron IV to Challenger, in one request are taken.
    const strata = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND"].flatMap((tier) => ["IV", "III", "II", "I"].map((division) => `${tier} ${division}`)).concat(["MASTER I", "GRANDMASTER I", "CHALLENGER I"]);
    expect(strata).toHaveLength(31);
    const all = { kind: "population", patch: "16.23", strata: ["oc1", "euw1", "eun1", "na1", "kr", "br1", "la1", "la2", "jp1", "tr1", "ru", "me1", "sg2", "tw2", "vn2"].flatMap((platform) => strata.map((s) => ({ platform, tier: s.split(" ")[0], division: s.split(" ")[1], players: 400, pages: 2 }))) };
    expect((await post(all)).body).toMatchObject({ ok: true, outcome: "counted", rows: 465 });
    // A window's totals of the lower tiers are taken too: a rank group's own, and ARAM's of any.
    expect((await post({ ...base, totals: [{ patch: "16.23", category: "rift", group: "iron-silver", n: 1, w: 2, tiers: ["IRON", "SILVER"] }, { patch: "16.23", category: "aram", group: "all", n: 1, w: 2, tiers: ["IRON", "GOLD", "CHALLENGER"] }] })).body).toMatchObject({ ok: true, outcome: "counted" });
  });

  // Changed 1 Dec 2026 (every rank): from 30 Nov this left out the strata below Diamond.
  it("gives the collector only the frame's strata of the current patch's ladder sizes (never Master II, never another platform)", async () => {
    const readAt = new Date(NOW);
    await db.insert(globalBuildPopulation).values([
      { patch: "16.23", platform: "euw1", tier: "GOLD", division: "II", players: 41_000, pages: 200, readAt },
      { patch: "16.23", platform: "euw1", tier: "MASTER", division: "II", players: 10, pages: 1, readAt },
      { patch: "16.23", platform: "euw1", tier: "DIAMOND", division: "I", players: 9_000, pages: 45, readAt },
      { patch: "16.23", platform: "kr", tier: "CHALLENGER", division: "I", players: 300, pages: 2, readAt },
      { patch: "16.23", platform: "ph2", tier: "IRON", division: "IV", players: 300, pages: 2, readAt },
    ]);
    const answer = await collectorState(db, SECRET, { registered: true, env: {} as NodeJS.ProcessEnv });
    expect(answer.population.map((p) => [p.platform, p.tier, p.division]).sort()).toEqual([
      ["euw1", "DIAMOND", "I"],
      ["euw1", "GOLD", "II"],
      ["kr", "CHALLENGER", "I"],
    ]);
  });

  it("stores a patch's ladder sizes and Arena's names, and gives them in the state", async () => {
    const population = { kind: "population", patch: "16.23", strata: [{ platform: "euw1", tier: "DIAMOND", division: "II", players: 41_000, pages: 200 }, { platform: "kr", tier: "CHALLENGER", division: "I", players: 300, pages: 2 }] };
    expect((await post(population)).body).toMatchObject({ ok: true, outcome: "counted", rows: 2 });
    expect((await post({ kind: "names", patch: "16.23", names: [{ id: 1205, name: "ADAPt", rarity: "silver" }, { id: 2087, name: "Archmage", rarity: "prismatic" }] })).body).toMatchObject({ ok: true, rows: 2 });
    // Another patch's names are not the current patch's.
    await post({ kind: "names", patch: "16.22", names: [{ id: 1, name: "Old", rarity: null }] });
    const res = await GET(new NextRequest("http://localhost/api/global-builds", { headers: { authorization: `Bearer ${SECRET}` } }));
    const body = (await res.json()) as Awaited<ReturnType<typeof collectorState>>;
    expect(body).toMatchObject({ ok: true, collection: { open: true, off: [] }, currentPatch: "16.23", previousPatch: "16.22", oldestPatch: "16.21", names: 2, cursors: {} });
    expect(body.population.map((p) => [p.platform, p.tier, p.division, p.players, p.pages])).toEqual(
      expect.arrayContaining([
        ["euw1", "DIAMOND", "II", 41_000, 200],
        ["kr", "CHALLENGER", "I", 300, 2],
      ]),
    );
    // The cap, raised with the window of three patches (1 Dec 2026).
    expect(body.storage.maxBytes).toBe(GLOBAL_BUILDS_MAX_BYTES);
    expect(GLOBAL_BUILDS_MAX_BYTES).toBe(90 * 1024 * 1024);
  });

  it("gives the team's accounts as keyed digests only, and only while the collection is open", async () => {
    const team = await getOrCreateTeam(db);
    const player = await createPlayer(db, team.id, { displayName: "Ingest", primaryRole: "MID", primaryPool: [] });
    const PUUID = "gb-member-puuid-0123456789";
    await db.insert(riotAccounts).values({ ownerType: "player", playerId: player.id, gameName: "Member", tagLine: "TEST", platform: "oc1", puuid: PUUID, label: "main", syncStatus: "ok" });
    const open = await collectorState(db, SECRET, { registered: true, env: {} as NodeJS.ProcessEnv });
    expect(open.exclude).toContain(excludeToken(SECRET, PUUID));
    expect(open.exclude.every((t) => /^[0-9a-f]{32}$/.test(t))).toBe(true);
    expect(JSON.stringify(open)).not.toContain(PUUID);
    expect(JSON.stringify(open)).not.toContain("Member");
    expect((await collectorState(db, SECRET, { registered: false, env: {} as NodeJS.ProcessEnv })).exclude).toEqual([]);
    // Through the route, the digests survive the answer's redaction.
    const res = await GET(new NextRequest("http://localhost/api/global-builds", { headers: { authorization: `Bearer ${SECRET}` } }));
    const text = await res.text();
    expect(text).toContain(excludeToken(SECRET, PUUID));
    expect(text).not.toContain(PUUID);
  });

  // Added 30 Nov 2026 (review security-3): the collector compares its key with the app's, so members' PUUIDs (encrypted per Riot application) can be matched.
  it("gives the app's Riot key as a keyed digest only, and only while the collection is open", async () => {
    const KEY = "RGAPI-12345678-1234-1234-1234-123456789abc";
    const open = await collectorState(db, SECRET, { registered: true, env: { RIOT_API_KEY: KEY } as unknown as NodeJS.ProcessEnv });
    expect(open.keyToken).toBe(riotKeyToken(SECRET, KEY));
    expect(open.keyToken).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(open)).not.toContain("12345678");
    expect((await collectorState(db, SECRET, { registered: true, env: {} as NodeJS.ProcessEnv })).keyToken).toBeNull();
    expect((await collectorState(db, SECRET, { registered: false, env: { RIOT_API_KEY: KEY } as unknown as NodeJS.ProcessEnv })).keyToken).toBeNull();
  });
});
