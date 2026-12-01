import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import type { Db } from "@/server/db/types";
import { patches } from "@/server/db/schema";
import { FixtureStaticProvider } from "@/server/riot/static/fixture";
import { syncStaticData } from "@/server/riot/static/sync";
import { invalidateChampionCaches } from "@/server/repositories/champions";
import { invalidateCache } from "@/server/observability/cache";
import { patchSortKey } from "@/domain/patch";
import { GLOBAL_BUILD_TABLES, globalBuildsBytes, putGlobalBuilds, readChampionGlobalBuilds } from "@/server/global-builds/store";
import { loadGlobalBuilds, loadGlobalBuildsView } from "@/server/global-builds/load";
import { globalBuildsHealth, globalBuildsState } from "@/server/global-builds/state";
import { demoGlobalBuilds, seedDemoGlobalBuilds } from "@/server/demo/global-builds";
import { countObservations, globalBuildsViews, rowProblem, totalsProblem, validKindValue, type GlobalKind } from "@/domain/global-builds";
import type { IconResolver } from "@/domain/build-icons";

/** Icons by id alone (the views' shape, without the static data). */
const testIcons: IconResolver = {
  item: (id) => ({ url: "", name: `Item ${id}` }),
  rune: (id) => ({ url: "", name: `Rune ${id}` }),
  shard: (id, row) => ({ url: "", name: `Shard ${id} ${row}` }),
  spell: (key) => ({ url: "", name: `Spell ${key}` }),
};

/*
  Champion Intel's global builds against a real database (docs/GLOBAL_BUILDS.md, "Storage"): the five
  tables of migration 0073 have no column that could hold a player, a match or a Riot ID, row level
  security on; a stored row reads back exactly; the page's read is one champion's rows on the
  window's patches as a range of the key, with the totals and only the augment names that champion's
  Arena rows hold; the in-memory demo's seed gives the states the browser tests read (shown with two
  roles, previous patch, few, none, Arena with names, Mayhem blocked) and is the same on a second
  start; the loader says nothing without a current patch and "unavailable" when the read fails; the
  state is counts and the switch's reasons only.
*/

const rowsOf = <T,>(r: unknown): T[] => ((r as { rows?: T[] }).rows ?? (r as T[])) as T[];
const KEYS = { Thresh: 412, Leona: 89, Ahri: 103, Cassiopeia: 69, Garen: 86, Jinx: 222, Nasus: 75 } as const;

async function makeCurrent(db: Db, current: string, previous: string) {
  await db.update(patches).set({ isCurrent: false });
  for (const [id, isCurrent] of [[previous, false], [current, true]] as const) {
    await db.insert(patches).values({ id, ddragonVersion: `${id}.1`, isCurrent, sortKey: patchSortKey(id) }).onConflictDoUpdate({ target: patches.id, set: { isCurrent, ddragonVersion: `${id}.1` } });
  }
  invalidateChampionCaches();
  invalidateCache("patch");
}

describe("the global builds' storage, read and demo (switched off)", () => {
  let handle: DbHandle;
  let db: Db;
  beforeAll(async () => {
    handle = await testDb();
    db = handle.db;
    await syncStaticData(db, new FixtureStaticProvider(), { fingerprint: false });
  }, 120_000);
  afterAll(async () => handle?.close());

  it("has five tables with RLS on and no column that could hold a player, a match or a Riot ID", async () => {
    const tables = rowsOf<{ relname: string; relrowsecurity: boolean }>(await db.execute(sql`SELECT relname, relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND relname LIKE 'global_build%' ORDER BY relname`));
    expect(tables.map((t) => t.relname)).toEqual([...GLOBAL_BUILD_TABLES].sort());
    expect(tables.every((t) => t.relrowsecurity)).toBe(true);
    const columns = rowsOf<{ table_name: string; column_name: string }>(await db.execute(sql`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name LIKE 'global_build%' ORDER BY table_name, ordinal_position`));
    expect(columns.length).toBeGreaterThan(20);
    for (const c of columns) expect(c.column_name, `${c.table_name}.${c.column_name}`).not.toMatch(/puuid|match|riot|game_?name|tag_?line|summoner|account|player_id|user|email/i);
  });

  // Added 30 Nov 2026 (review integrity-stale-master-docs): tests/db/high-elo.test.ts held this for migration 0072's tables until it was removed with the Master+ code.
  it("keeps the Master+ design's tables (kept, read by nothing) free of any column that could hold a player, a match or a Riot ID", async () => {
    const columns = rowsOf<{ table_name: string; column_name: string }>(await db.execute(sql`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name LIKE 'high_elo%' ORDER BY table_name, ordinal_position`));
    expect(new Set(columns.map((c) => c.table_name))).toEqual(new Set(["high_elo_counts", "high_elo_cursors", "high_elo_population"]));
    for (const c of columns) expect(c.column_name, `${c.table_name}.${c.column_name}`).not.toMatch(/puuid|match|riot|game_?name|tag_?line|summoner|account|player_id|user|email/i);
  });

  it("stores a row and reads it back exactly, every number and every packed value", async () => {
    const [row] = countObservations(
      [
        { category: "rift", champion: 1, role: "TOP", win: true, weight: 2.5, timeline: true, values: { page: "8000:8010,9111,9104,8299|8400:8444,8451#5005,5008,5001", spells: "4,12", core: "6631>3071>3053" } },
        { category: "rift", champion: 1, role: "TOP", win: false, weight: 1.25, timeline: false, values: { page: "8000:8010,9111,9104,8299|8400:8444,8451#5005,5008,5001", spells: "4,14" } },
      ],
      "16.10",
    );
    await putGlobalBuilds(db, { rows: [row!] });
    const read = await readChampionGlobalBuilds(db, { champion: 1, patches: ["16.10"] });
    expect(read.rows).toEqual([row]);
    expect(rowProblem(read.rows[0])).toBeNull();
    // Writing it again replaces it (the demo's second start).
    await putGlobalBuilds(db, { rows: [row!] });
    expect((await readChampionGlobalBuilds(db, { champion: 1, patches: ["16.10"] })).rows).toEqual([row]);
    await db.execute(sql`DELETE FROM global_builds WHERE champion = 1`);
  });

  it("seeds the in-memory demo's counts at the current and previous patch, valid in every value, the same on a second start", async () => {
    await makeCurrent(db, "16.22", "16.21");
    await seedDemoGlobalBuilds(db);
    const snapshot = async () => rowsOf<Record<string, unknown>>(await db.execute(sql`SELECT patch, category, champion, role, n, w, w2, ww, tl, kinds FROM global_builds ORDER BY champion, patch, category, role`));
    const first = await snapshot();
    expect(new Set(first.map((r) => r.patch))).toEqual(new Set(["16.22", "16.21"]));
    expect(new Set(first.map((r) => r.champion))).toEqual(new Set([KEYS.Thresh, KEYS.Leona, KEYS.Ahri, KEYS.Cassiopeia, KEYS.Garen, KEYS.Jinx]));
    for (const r of first) {
      expect(rowProblem(r), JSON.stringify([r.champion, r.patch, r.role])).toBeNull();
      for (const [kind, entries] of Object.entries(r.kinds as Record<string, Array<[string]>>)) for (const [value] of entries) if (value !== "") expect(validKindValue(kind as GlobalKind, value)).toBe(true);
    }
    const totals = rowsOf<Record<string, unknown>>(await db.execute(sql`SELECT patch, category, n, w, platforms, tiers FROM global_build_totals ORDER BY patch, category`));
    expect(totals.map((t) => [t.patch, t.category])).toEqual([["16.21", "arena"], ["16.21", "rift"], ["16.22", "arena"], ["16.22", "rift"]]);
    for (const t of totals) expect(totalsProblem({ ...t, firstWindow: null, lastWindow: null })).toBeNull();
    await seedDemoGlobalBuilds(db);
    expect(await snapshot()).toEqual(first);
    // The demo's rows are a few KB per champion: well inside the cap, and the cap counts every table.
    expect(await globalBuildsBytes(db)).toBeGreaterThan(0);
  });

  it("reads one champion's rows as a range of the key, with the totals and only its own augments' names", async () => {
    const garen = await readChampionGlobalBuilds(db, { champion: KEYS.Garen, patches: ["16.22", "16.21"] });
    expect(new Set(garen.rows.map((r) => `${r.patch} ${r.category} ${r.role}`))).toEqual(new Set(["16.22 rift TOP", "16.21 rift TOP", "16.22 arena all", "16.21 arena all"]));
    expect(garen.totals).toHaveLength(4);
    const held = new Set(garen.rows.filter((r) => r.category === "arena").flatMap((r) => (r.kinds.augment ?? []).map((e) => e[0]).filter((v) => v !== "")));
    expect(garen.names.length).toBeGreaterThan(0);
    expect(garen.names.every((n) => held.has(String(n.id)))).toBe(true);
    // Jinx's augments that Garen's rows do not hold are not read for Garen.
    const jinx = await readChampionGlobalBuilds(db, { champion: KEYS.Jinx, patches: ["16.22"] });
    const jinxOnly = jinx.names.map((n) => n.id).filter((id) => !held.has(String(id)));
    expect(jinxOnly.length).toBeGreaterThan(0);
    expect(garen.names.some((n) => jinxOnly.includes(n.id))).toBe(false);
    expect(await readChampionGlobalBuilds(db, { champion: KEYS.Nasus, patches: ["16.22", "16.21"] })).toMatchObject({ rows: [], names: [] });
    expect(await readChampionGlobalBuilds(db, { champion: KEYS.Garen, patches: [] })).toEqual({ rows: [], totals: [], names: [] });
    const plan = await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL enable_seqscan = off`);
      return rowsOf<Record<string, string>>(await tx.execute(sql`EXPLAIN SELECT * FROM global_builds WHERE champion = 86 AND patch IN ('16.22', '16.21')`));
    });
    expect(plan.map((r) => Object.values(r)[0]).join("\n")).toContain("global_builds_pk");
  });

  // Added 30 Nov 2026 (review ops-6): the page read every row's packed kinds on both patches (about 150–250 KB a champion at full rows) though it shows one patch's shown roles.
  it("reads the packed kinds only of the rows the page shows: the patch shown's roles with enough games and its Arena row", async () => {
    const window = { current: "16.22", previous: "16.21" };
    for (const [name, key] of Object.entries(KEYS)) {
      const all = await readChampionGlobalBuilds(db, { champion: key, patches: ["16.22", "16.21"] });
      const shown = await readChampionGlobalBuilds(db, { champion: key, patches: ["16.22", "16.21"], window });
      // Every row's counts still come (the patch and the roles are chosen from them); only their kinds are left out.
      expect(shown.rows.map(({ kinds: _k, ...r }) => r), name).toEqual(all.rows.map(({ kinds: _k, ...r }) => r));
      const views = (stored: typeof all) => globalBuildsViews({ championName: name, window, ...stored, icons: testIcons });
      expect(views(shown), name).toEqual(views(all));
      expect(JSON.stringify(shown).length, name).toBeLessThanOrEqual(JSON.stringify(all).length);
    }
    // Thresh is shown on the current patch: its previous patch's rows come without kinds, and the current patch's thin role too.
    const thresh = await readChampionGlobalBuilds(db, { champion: KEYS.Thresh, patches: ["16.22", "16.21"], window });
    const withKinds = thresh.rows.filter((r) => Object.keys(r.kinds).length).map((r) => `${r.patch} ${r.category} ${r.role}`);
    expect(withKinds.length).toBeGreaterThan(0);
    expect(withKinds.every((k) => k.startsWith("16.22 "))).toBe(true);
    expect(thresh.rows.some((r) => r.patch === "16.21" && Object.keys(r.kinds).length === 0)).toBe(true);
  });

  it("gives the page the demo's states: two roles and a close part, the previous patch, too few, none, Arena with names, Mayhem blocked", async () => {
    const thresh = await loadGlobalBuilds(db, { key: KEYS.Thresh, name: "Thresh" });
    expect(thresh).toMatchObject({ championName: "Thresh", currentPatch: "26.22" });
    const rift = thresh!.views.rift;
    if (rift.status !== "shown" || rift.category !== "rift") throw new Error(rift.status);
    expect(rift.roles.map((r) => r.role)).toEqual(["SUPPORT", "ADC"]);
    expect(rift.defaultRole).toBe("SUPPORT");
    expect(rift.sample).toMatchObject({ patch: "26.22", previousPatch: false, categoryGames: 41_250 });
    expect(rift.sample.platforms).toHaveLength(15);
    // The frame's tiers, every one from Iron to Challenger (1 Dec 2026; Diamond to Challenger from 30 Nov).
    expect(rift.sample.tiers).toEqual(["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"]);
    const support = rift.builds.SUPPORT!;
    expect(support.games).toBeLessThan(support.observed); // weighted: fewer effective games than seats
    expect(support.small).toBe(false);
    expect(rift.builds.ADC!.small).toBe(true);
    expect(support.page).toMatchObject({ status: "shown", clear: true });
    expect(support.boots.status).toBe("shown");
    expect(support.boots.clear).toBe(false);
    expect(support.boots.options.map((o) => o.key)).toEqual(["3158", "3047", "3111"]);
    expect(support.core.options[0]!.value.every((i) => i.name !== "")).toBe(true);
    expect(support.core.options.some((o) => o.winRate !== null && o.winRange !== null)).toBe(true);
    expect(thresh!.views.arena).toEqual({ status: "none", category: "arena", currentPatch: "26.22" });
    expect(thresh!.views.mayhem).toEqual({ status: "blocked", category: "mayhem" });

    const ahri = await loadGlobalBuildsView(db, { key: KEYS.Ahri, name: "Ahri" }, "rift");
    expect(ahri).toMatchObject({ status: "shown", roles: [{ role: "MID" }], sample: { patch: "26.21", currentPatch: "26.22", previousPatch: true } });
    const cass = await loadGlobalBuildsView(db, { key: KEYS.Cassiopeia, name: "Cassiopeia" }, "rift");
    expect(cass).toMatchObject({ status: "few", role: "MID", patch: "26.22" });
    expect(cass?.status === "few" && cass.games).toBeGreaterThan(30);
    expect(cass?.status === "few" && cass.games).toBeLessThan(50);
    const nasus = await loadGlobalBuilds(db, { key: KEYS.Nasus, name: "Nasus" });
    expect(nasus!.views).toEqual({ rift: { status: "none", category: "rift", currentPatch: "26.22" }, arena: { status: "none", category: "arena", currentPatch: "26.22" }, mayhem: { status: "blocked", category: "mayhem" } });

    for (const [name, key, role] of [["Garen", KEYS.Garen, "TOP"], ["Jinx", KEYS.Jinx, "ADC"]] as const) {
      const views = (await loadGlobalBuilds(db, { key, name }))!.views;
      expect(views.rift).toMatchObject({ status: "shown", defaultRole: role });
      const arena = views.arena;
      if (arena.status !== "shown" || arena.category !== "arena") throw new Error(arena.status);
      expect(arena.augments.status).toBe("shown");
      expect(arena.augments.options.every((o) => !/^Augment \d+$/.test(o.value.name) && o.value.rarity !== null)).toBe(true);
      for (const part of [arena.augments, arena.aitems, arena.boots, arena.skills]) for (const o of part.options) expect([o.winRate, o.winRange]).toEqual([null, null]);
      expect(arena.sample.categoryGames).toBe(6_120);
    }
  });

  it("says nothing without the game's current patch from Data Dragon, and 'unavailable' when the read fails, logging no identifier", async () => {
    await db.update(patches).set({ isCurrent: false });
    await db.insert(patches).values({ id: "0.0", ddragonVersion: "0.0.0-fixture", isCurrent: true, sortKey: 0 }).onConflictDoUpdate({ target: patches.id, set: { isCurrent: true } });
    invalidateChampionCaches();
    expect(await loadGlobalBuilds(db, { key: KEYS.Thresh, name: "Thresh" })).toBeNull();
    await makeCurrent(db, "16.22", "16.21");

    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await db.execute(sql`ALTER TABLE global_builds RENAME TO global_builds_away`);
      const failed = await loadGlobalBuilds(db, { key: KEYS.Thresh, name: "Thresh" });
      expect(failed).toEqual({ championName: "Thresh", currentPatch: "26.22", views: { rift: { status: "unavailable", category: "rift" }, arena: { status: "unavailable", category: "arena" }, mayhem: { status: "blocked", category: "mayhem" } } });
      const logged = errors.mock.calls.map((c) => String(c[0])).join("\n");
      expect(logged).toContain("global-builds.failed");
      expect(logged).not.toContain("Thresh");
    } finally {
      await db.execute(sql`ALTER TABLE global_builds_away RENAME TO global_builds`);
      errors.mockRestore();
    }
  });

  it("states the collection off for the reason the app can see, with counts only", async () => {
    const state = await globalBuildsState(db, {} as NodeJS.ProcessEnv);
    expect(state).toMatchObject({ collection: "off", off: ["not-registered"], cursors: { platforms: 0, latest: null, lastIngestAt: null } });
    expect(state.rows).toBeGreaterThan(10);
    expect(state.bytes).toBeGreaterThan(0);
    expect(state.bytes).toBeLessThan(state.maxBytes);
    expect(state.samples.map((s) => `${s.patch} ${s.category}`)).toEqual(["16.22 arena", "16.22 rift", "16.21 arena", "16.21 rift"]);
    expect(JSON.stringify(state)).not.toMatch(/puuid|Thresh/i);
    expect(globalBuildsHealth({} as NodeJS.ProcessEnv)).toEqual({ collection: "off" });
    expect(globalBuildsHealth({ UNIIVERSE_DB_MODE: "memory" } as unknown as NodeJS.ProcessEnv)).toEqual({ collection: "off" });
  });

  it("keeps the demo's rows inside a few KB per champion (the design's 10–30 MB for every champion on two patches)", () => {
    const demo = demoGlobalBuilds({ current: "16.22", previous: "16.21" }, new Map(Object.entries(KEYS)));
    const perRow = JSON.stringify(demo.rows).length / demo.rows.length;
    expect(perRow).toBeLessThan(4_000);
  });
});
