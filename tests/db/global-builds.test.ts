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
import { loadGlobalBuilds, loadGlobalBuildsView, windowIcons } from "@/server/global-builds/load";
import { globalBuildsHealth, globalBuildsState } from "@/server/global-builds/state";
import { demoGlobalBuilds, seedDemoGlobalBuilds } from "@/server/demo/global-builds";
import { allRanksRows, countObservations, globalBuildsViews, poolRows, RANK_GROUPS, rowProblem, shownRowKeys, totalsProblem, validKindValue, type GlobalKind } from "@/domain/global-builds";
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
  Arena rows hold, pooled over the window's three patches (the kinds pooled in SQL as poolRows pools
  them); the in-memory demo's seed gives the states the browser tests read (shown with two roles over
  three patches, shown from the previous patch alone, few, none, Arena over two patches with names,
  ARAM over three patches with win rates and apart from the Rift, Mayhem blocked) and is the same on
  a second start; the loader says nothing without a current patch
  and "unavailable" when the read fails; the state is counts and the switch's reasons only.
*/

const WINDOW = { current: "16.22", patches: ["16.22", "16.21", "16.20"] };
/** Every number to ten significant digits: the database adds the pooled weights in its own order, so the last digit can differ. */
const rounded = (x: unknown): unknown => (typeof x === "number" ? Number(x.toPrecision(10)) : Array.isArray(x) ? x.map(rounded) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, rounded(v)])) : x);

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

  // Added 30 Nov 2026 (review integrity-stale-master-docs): this held migration 0072's Master+ tables free of identifiers while they were kept;
  // changed 1 Dec 2026: migration 0074 dropped them (empty, with the owner's approval; tests/db/retire-high-elo.test.ts).
  it("has none of the Master+ design's tables left (migration 0074)", async () => {
    const left = rowsOf<{ relname: string }>(await db.execute(sql`SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND relname LIKE 'high_elo%'`));
    expect(left).toEqual([]);
  });

  it("stores a row and reads it back exactly, every number and every packed value", async () => {
    const [row] = countObservations(
      [
        { category: "rift", champion: 1, role: "TOP", group: "gold-platinum", win: true, weight: 2.5, timeline: true, values: { page: "8000:8010,9111,9104,8299|8400:8444,8451#5005,5008,5001", spells: "4,12", core: "6631>3071>3053" } },
        { category: "rift", champion: 1, role: "TOP", group: "gold-platinum", win: false, weight: 1.25, timeline: false, values: { page: "8000:8010,9111,9104,8299|8400:8444,8451#5005,5008,5001", spells: "4,14" } },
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

  // Added 1 Dec 2026 (the owner's request: ARAM in the builds and runes, not just Mayhem): no migration, the category column is text.
  it("stores ARAM's counts in rows of their own beside the same champion's Summoner's Rift row, and reads both back exactly", async () => {
    const page = "8000:8021,9111,9104,8014|8300:8304,8345#5005,5008,5001";
    const counted = countObservations(
      [
        { category: "rift", champion: 2, role: "BOTTOM", group: "master-plus", win: true, weight: 2, timeline: true, values: { page, spells: "4,7", core: "6672>3031>3094" } },
        { category: "aram", champion: 2, role: "all", group: "all", win: false, weight: 3, timeline: true, values: { page, spells: "4,32", start: "1038,2003", core: "6672>3094>3031", boots: "3006" } },
        { category: "aram", champion: 2, role: "all", group: "all", win: true, weight: 1.5, timeline: false, values: { page, spells: "4,32" } },
      ],
      "16.10",
    );
    expect(counted.map((r) => `${r.category} ${r.role} ${r.n}`)).toEqual(["rift BOTTOM 1", "aram all 2"]);
    try {
      await putGlobalBuilds(db, { rows: counted, totals: [{ patch: "16.10", category: "aram", group: "all", n: 2, w: 4.5, platforms: ["euw1"], tiers: ["GOLD"], firstWindow: null, lastWindow: null }] });
      const read = await readChampionGlobalBuilds(db, { champion: 2, patches: ["16.10"] });
      const byCategory = (a: { category: string }, b: { category: string }) => a.category.localeCompare(b.category);
      expect([...read.rows].sort(byCategory)).toEqual([...counted].sort(byCategory));
      for (const r of read.rows) expect(rowProblem(r)).toBeNull();
      expect(read.totals).toEqual([{ patch: "16.10", category: "aram", group: "all", n: 2, w: 4.5, platforms: ["euw1"], tiers: ["GOLD"], firstWindow: null, lastWindow: null }]);
      // The pooled read keeps them apart too: one pooled row per category (and Summoner's Rift's rank group, and its All ranks).
      const pooled = await readChampionGlobalBuilds(db, { champion: 2, patches: ["16.10"], window: { current: "16.10", patches: ["16.10"] } });
      expect(pooled.rows.map((r) => `${r.category} ${r.role} ${r.group} ${r.n}`).sort()).toEqual(["aram all all 2", "rift BOTTOM all 1", "rift BOTTOM master-plus 1"]);
    } finally {
      await db.execute(sql`DELETE FROM global_builds WHERE champion = 2`);
      await db.execute(sql`DELETE FROM global_build_totals WHERE patch = '16.10'`);
    }
  });

  it("seeds the in-memory demo's counts on the window's three patches, valid in every value, the same on a second start", async () => {
    await makeCurrent(db, "16.22", "16.21");
    await seedDemoGlobalBuilds(db);
    const snapshot = async () => rowsOf<Record<string, unknown>>(await db.execute(sql`SELECT patch, category, champion, role, rank_group AS "group", n, w, w2, ww, tl, kinds FROM global_builds ORDER BY champion, patch, category, role, rank_group`));
    const first = await snapshot();
    // 16.20 is not in the known patches: the window's third comes from the numbers (domain/patch recentPatches).
    expect(new Set(first.map((r) => r.patch))).toEqual(new Set(["16.22", "16.21", "16.20"]));
    expect(new Set(first.map((r) => r.champion))).toEqual(new Set([KEYS.Thresh, KEYS.Leona, KEYS.Ahri, KEYS.Cassiopeia, KEYS.Garen, KEYS.Jinx]));
    // ARAM: Jinx's and Garen's rows on all three patches, one role each.
    expect(new Set(first.filter((r) => r.category === "aram").map((r) => `${r.champion} ${r.patch} ${r.role}`))).toEqual(new Set(["16.22", "16.21", "16.20"].flatMap((p) => [`${KEYS.Garen} ${p} all`, `${KEYS.Jinx} ${p} all`])));
    for (const r of first) {
      expect(rowProblem(r), JSON.stringify([r.champion, r.patch, r.role])).toBeNull();
      for (const [kind, entries] of Object.entries(r.kinds as Record<string, Array<[string]>>)) for (const [value] of entries) if (value !== "") expect(validKindValue(kind as GlobalKind, value)).toBe(true);
    }
    // Summoner's Rift's rows are each a rank group's, ARAM's and Arena's "all" (1 Dec 2026).
    expect(new Set(first.filter((r) => r.category === "rift").map((r) => r.group))).toEqual(new Set(RANK_GROUPS));
    expect(first.filter((r) => r.category !== "rift").every((r) => r.group === "all")).toBe(true);
    const totals = rowsOf<Record<string, unknown>>(await db.execute(sql`SELECT patch, category, rank_group AS "group", n, w, platforms, tiers FROM global_build_totals ORDER BY patch, category, rank_group`));
    // Arena on the current and previous patches only; ARAM and the Rift (in each of its four rank groups, and its distinct games, "all") on all three.
    const rift = (patch: string) => ["all", ...RANK_GROUPS].sort().map((g) => [patch, "rift", g]);
    expect(totals.map((t) => [t.patch, t.category, t.group])).toEqual([["16.20", "aram", "all"], ...rift("16.20"), ["16.21", "aram", "all"], ["16.21", "arena", "all"], ...rift("16.21"), ["16.22", "aram", "all"], ["16.22", "arena", "all"], ...rift("16.22")]);
    for (const t of totals) expect(totalsProblem({ ...t, firstWindow: null, lastWindow: null })).toBeNull();
    // Each patch's Summoner's Rift games split by group add up to the patch's.
    expect(totals.filter((t) => t.patch === "16.22" && t.category === "rift" && t.group !== "all").reduce((n, t) => n + Number(t.n), 0)).toBe(41_250);
    expect(totals.find((t) => t.patch === "16.22" && t.category === "rift" && t.group === "all")?.n).toBe(41_250);
    await seedDemoGlobalBuilds(db);
    expect(await snapshot()).toEqual(first);
    // The demo's rows are a few KB per champion: well inside the cap, and the cap counts every table.
    expect(await globalBuildsBytes(db)).toBeGreaterThan(0);
  });

  it("reads one champion's rows as a range of the key, with the totals and only its own augments' names", async () => {
    const garen = await readChampionGlobalBuilds(db, { champion: KEYS.Garen, patches: WINDOW.patches });
    expect(new Set(garen.rows.map((r) => `${r.patch} ${r.category} ${r.role}`))).toEqual(new Set(["16.22 rift TOP", "16.21 rift TOP", "16.20 rift TOP", "16.22 arena all", "16.21 arena all", "16.22 aram all", "16.21 aram all", "16.20 aram all"]));
    // Summoner's Rift's per rank group and "all" on three patches (15), Arena's on two, ARAM's on three.
    expect(garen.totals).toHaveLength(20);
    const held = new Set(garen.rows.filter((r) => r.category === "arena").flatMap((r) => (r.kinds.augment ?? []).map((e) => e[0]).filter((v) => v !== "")));
    expect(garen.names.length).toBeGreaterThan(0);
    expect(garen.names.every((n) => held.has(String(n.id)))).toBe(true);
    // Jinx's augments that Garen's rows do not hold are not read for Garen.
    const jinx = await readChampionGlobalBuilds(db, { champion: KEYS.Jinx, patches: ["16.22"] });
    const jinxOnly = jinx.names.map((n) => n.id).filter((id) => !held.has(String(id)));
    expect(jinxOnly.length).toBeGreaterThan(0);
    expect(garen.names.some((n) => jinxOnly.includes(n.id))).toBe(false);
    expect(await readChampionGlobalBuilds(db, { champion: KEYS.Nasus, patches: WINDOW.patches })).toMatchObject({ rows: [], names: [] });
    expect(await readChampionGlobalBuilds(db, { champion: KEYS.Garen, patches: [] })).toEqual({ rows: [], totals: [], names: [] });
    const plan = await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL enable_seqscan = off`);
      return rowsOf<Record<string, string>>(await tx.execute(sql`EXPLAIN SELECT * FROM global_builds WHERE champion = 86 AND patch IN ('16.22', '16.21', '16.20')`));
    });
    expect(plan.map((r) => Object.values(r)[0]).join("\n")).toContain("global_builds_pk");
  });

  // Added 30 Nov 2026 (review ops-6): the page read every row's packed kinds on both patches (about 150–250 KB a champion at full rows) though it shows one patch's shown roles.
  // Changed 1 Dec 2026 (the window of three patches): the read pools the window, the shown keys' kinds in SQL.
  it("reads the window pooled: every key's counts, and the kinds of only the keys the page shows, pooled in the database as poolRows pools them", async () => {
    for (const [name, key] of Object.entries(KEYS)) {
      const all = await readChampionGlobalBuilds(db, { champion: key, patches: WINDOW.patches });
      const pooled = await readChampionGlobalBuilds(db, { champion: key, patches: WINDOW.patches, window: WINDOW });
      // Each rank group's rows pooled, and Summoner's Rift's All ranks: its groups added up.
      const want = [...poolRows(all.rows, WINDOW), ...poolRows(allRanksRows(all.rows), WINDOW)];
      // One row per key, every key's counts (the roles and their shares are chosen from them).
      expect(pooled.rows.map(({ kinds: _k, ...r }) => rounded(r)), name).toEqual(want.map(({ kinds: _k, ...r }) => rounded(r)));
      // The shown keys' kinds are poolRows' (the same values in the same order, the same counts); the others come without.
      const shown = new Set(shownRowKeys(want, WINDOW).map((k) => `${k.category}|${k.role}|${k.group}`));
      for (const r of pooled.rows) {
        const w = want.find((x) => x.category === r.category && x.role === r.role && x.group === r.group)!;
        expect(rounded(r.kinds), `${name} ${r.category} ${r.role} ${r.group}`).toEqual(shown.has(`${r.category}|${r.role}|${r.group}`) ? rounded(w.kinds) : {});
      }
      const views = (stored: typeof all) => globalBuildsViews({ championName: name, window: WINDOW, ...stored, icons: testIcons });
      expect(rounded(views(pooled)), name).toEqual(rounded(views(all)));
      expect(JSON.stringify(pooled).length, name).toBeLessThanOrEqual(JSON.stringify(all).length);
    }
    // Thresh: two shown roles for All ranks (support and bottom), each one pooled row with its kinds, read once for the three patches and four groups.
    const thresh = await readChampionGlobalBuilds(db, { champion: KEYS.Thresh, patches: WINDOW.patches, window: WINDOW });
    const allRanks = thresh.rows.filter((r) => r.group === "all");
    expect(allRanks.map((r) => [r.patch, r.role, Object.keys(r.kinds).length > 0])).toEqual(expect.arrayContaining([["16.22", "UTILITY", true], ["16.22", "BOTTOM", true]]));
    expect(allRanks).toHaveLength(2);
    // Gold–Platinum's support has its kinds (shown there); its bot lane (too few games in the group) comes without.
    expect(thresh.rows.filter((r) => r.group === "gold-platinum").map((r) => [r.role, Object.keys(r.kinds).length > 0]).sort()).toEqual([["BOTTOM", false], ["UTILITY", true]]);
    // A window of one patch reads only that patch's rows.
    const one = await readChampionGlobalBuilds(db, { champion: KEYS.Thresh, patches: ["16.22"], window: { current: "16.22", patches: ["16.22"] } });
    const current = (await readChampionGlobalBuilds(db, { champion: KEYS.Thresh, patches: ["16.22"] })).rows;
    expect(one.rows.filter((r) => r.group !== "all").map((r) => r.n).sort()).toEqual(current.map((r) => r.n).sort());
  });

  // Added 1 Dec 2026 (the owner's request: rank-specific statistics told apart from global ones, with their own sample sizes).
  it("gives Summoner's Rift's rank groups their own views, whose seats add up to All ranks", async () => {
    const thresh = (await loadGlobalBuilds(db, { key: KEYS.Thresh, name: "Thresh" }))!;
    const rows = (await readChampionGlobalBuilds(db, { champion: KEYS.Thresh, patches: WINDOW.patches })).rows.filter((r) => r.category === "rift" && r.role === "UTILITY");
    const all = thresh.views.rift;
    if (all.status !== "shown" || all.category !== "rift") throw new Error(all.status);
    // The groups' stored seats add up to All ranks' (3,700).
    expect(rows.reduce((n, r) => n + r.n, 0)).toBe(all.builds.SUPPORT!.observed);
    expect(new Set(rows.map((r) => r.group))).toEqual(new Set(RANK_GROUPS));
    // Gold–Platinum: shown in support alone, its own games and sample (the group's totals).
    const gold = thresh.riftRanks["gold-platinum"];
    if (gold.status !== "shown" || gold.category !== "rift") throw new Error(gold.status);
    expect(gold.rank).toBe("gold-platinum");
    expect(gold.roles.map((r) => r.role)).toEqual(["SUPPORT"]);
    expect(gold.builds.SUPPORT!.observed).toBe(rows.filter((r) => r.group === "gold-platinum").reduce((n, r) => n + r.n, 0));
    expect(gold.builds.SUPPORT!.observed).toBeLessThan(all.builds.SUPPORT!.observed);
    expect(gold.sample).toMatchObject({ rank: "gold-platinum", tiers: ["GOLD", "PLATINUM"] });
    expect(gold.sample.categoryGames).toBeLessThan(all.sample.categoryGames);
    expect(all.sample.rank).toBeNull();
    // Ahri: mostly the top groups, so Gold–Platinum has too few games ("few", with its games), where All ranks shows.
    const ahri = (await loadGlobalBuilds(db, { key: KEYS.Ahri, name: "Ahri" }))!;
    expect(ahri.views.rift.status).toBe("shown");
    const ahriGold = ahri.riftRanks["gold-platinum"];
    expect(ahriGold).toMatchObject({ status: "few", category: "rift", rank: "gold-platinum", role: "MID" });
    expect(ahriGold.status === "few" && ahriGold.games).toBeGreaterThan(0);
    expect(ahriGold.status === "few" && ahriGold.games).toBeLessThan(100);
  });

  it("gives the page the demo's states: two roles over three patches and a close part, shown from the previous patch alone, too few, none, Arena over two patches with names, ARAM apart with win rates, Mayhem blocked", async () => {
    const thresh = await loadGlobalBuilds(db, { key: KEYS.Thresh, name: "Thresh" });
    expect(thresh).toMatchObject({ championName: "Thresh", currentPatch: "26.22" });
    const rift = thresh!.views.rift;
    if (rift.status !== "shown" || rift.category !== "rift") throw new Error(rift.status);
    expect(rift.roles.map((r) => r.role)).toEqual(["SUPPORT", "ADC"]);
    expect(rift.defaultRole).toBe("SUPPORT");
    expect(rift.sample).toMatchObject({ currentPatch: "26.22", patches: ["26.22", "26.21", "26.20"], windowPatches: ["26.22", "26.21", "26.20"], categoryGames: 41_250 + 63_480 + 58_900 });
    expect(rift.sample.platforms).toHaveLength(15);
    // The frame's tiers, every one from Iron to Challenger (1 Dec 2026; Diamond to Challenger from 30 Nov).
    expect(rift.sample.tiers).toEqual(["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"]);
    const support = rift.builds.SUPPORT!;
    // Every patch's seats pooled: 1,600 + 1,200 + 900 (and 100 + 60 + 40 in the bot lane).
    expect(support.observed).toBe(3_700);
    expect(support.games).toBeLessThan(support.observed); // weighted: fewer effective games than seats
    expect(support.small).toBe(false);
    expect(rift.builds.ADC!.observed).toBe(200);
    expect(rift.builds.ADC!.small).toBe(true);
    expect(support.page).toMatchObject({ status: "shown", clear: true });
    expect(support.boots.status).toBe("shown");
    expect(support.boots.clear).toBe(false);
    expect(support.boots.options.map((o) => o.key).sort()).toEqual(["3047", "3111", "3158"]);
    expect(support.core.options[0]!.value.every((i) => i.name !== "")).toBe(true);
    expect(support.core.options.some((o) => o.winRate !== null && o.winRange !== null)).toBe(true);
    expect(thresh!.views.arena).toEqual({ status: "none", category: "arena", currentPatch: "26.22", patches: ["26.22", "26.21", "26.20"] });
    expect(thresh!.views.aram).toEqual({ status: "none", category: "aram", currentPatch: "26.22", patches: ["26.22", "26.21", "26.20"] });
    expect(thresh!.views.mayhem).toEqual({ status: "blocked", category: "mayhem" });

    // Ahri: none on the current patch, 600 seats on the previous one: shown, the window pooled.
    const ahri = await loadGlobalBuildsView(db, { key: KEYS.Ahri, name: "Ahri" }, "rift");
    expect(ahri).toMatchObject({ status: "shown", roles: [{ role: "MID" }], builds: { MID: { observed: 600 } }, sample: { currentPatch: "26.22", patches: ["26.22", "26.21", "26.20"] } });
    const cass = await loadGlobalBuildsView(db, { key: KEYS.Cassiopeia, name: "Cassiopeia" }, "rift");
    expect(cass).toMatchObject({ status: "few", role: "MID", currentPatch: "26.22", patches: ["26.22", "26.21", "26.20"] });
    expect(cass?.status === "few" && cass.games).toBeGreaterThan(30);
    expect(cass?.status === "few" && cass.games).toBeLessThan(100);
    const nasus = await loadGlobalBuilds(db, { key: KEYS.Nasus, name: "Nasus" });
    const window = ["26.22", "26.21", "26.20"];
    expect(nasus!.views).toEqual({ rift: { status: "none", category: "rift", currentPatch: "26.22", patches: window }, arena: { status: "none", category: "arena", currentPatch: "26.22", patches: window }, aram: { status: "none", category: "aram", currentPatch: "26.22", patches: window }, mayhem: { status: "blocked", category: "mayhem" } });

    for (const [name, key, role] of [["Garen", KEYS.Garen, "TOP"], ["Jinx", KEYS.Jinx, "ADC"]] as const) {
      const views = (await loadGlobalBuilds(db, { key, name }))!.views;
      expect(views.rift).toMatchObject({ status: "shown", defaultRole: role });
      const arena = views.arena;
      if (arena.status !== "shown" || arena.category !== "arena") throw new Error(arena.status);
      expect(arena.augments.status).toBe("shown");
      expect(arena.augments.options.every((o) => !/^Augment \d+$/.test(o.value.name) && o.value.rarity !== null)).toBe(true);
      for (const part of [arena.augments, arena.aitems, arena.boots, arena.skills]) for (const o of part.options) expect([o.winRate, o.winRange]).toEqual([null, null]);
      // Arena is counted on the current and previous patches: the last 2 patches, 12 of 15 regions.
      expect(arena.sample).toMatchObject({ categoryGames: 6_120 + 9_870, patches: ["26.22", "26.21"] });
      expect(arena.sample.platforms).toHaveLength(12);
      // ARAM: Summoner's Rift's parts with no role, win rates where 100 games, its own sample (all three patches, every region).
      const aram = views.aram;
      if (aram.status !== "shown" || aram.category !== "aram") throw new Error(aram.status);
      expect(aram.sample).toMatchObject({ categoryGames: 18_420 + 27_960 + 25_270, patches: ["26.22", "26.21", "26.20"] });
      expect(aram.sample.platforms).toHaveLength(15);
      expect(aram.observed).toBe(name === "Jinx" ? 2_400 : 400);
      expect(aram.small).toBe(name === "Garen");
      for (const part of [aram.page, aram.spells, aram.skills, aram.start, aram.boots, aram.core]) expect(part.status).toBe("shown");
      expect(aram.page.options[0]!.winRate).not.toBeNull();
      expect(aram.page.options[0]!.winRange).not.toBeNull();
      expect(aram.spells.options[0]!.key).toBe("4,32");
    }
    // Jinx's ARAM and Summoner's Rift counts are apart: her ARAM rune page leads with Fleet Footwork, her Rift one with Press the Attack.
    const jinx = (await loadGlobalBuilds(db, { key: KEYS.Jinx, name: "Jinx" }))!.views;
    if (jinx.aram.status !== "shown" || jinx.aram.category !== "aram" || jinx.rift.status !== "shown" || jinx.rift.category !== "rift") throw new Error("Jinx not shown");
    expect(jinx.aram.page.options[0]!.key).toMatch(/^8000:8021,/);
    expect(jinx.rift.builds.ADC!.page.options[0]!.key).toMatch(/^8000:8008,/);
    expect(jinx.rift.builds.ADC!.spells.options.map((o) => o.key)).not.toContain("4,32");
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
      const rift = { status: "unavailable", category: "rift" };
      expect(failed).toEqual({ championName: "Thresh", currentPatch: "26.22", views: { rift, arena: { status: "unavailable", category: "arena" }, aram: { status: "unavailable", category: "aram" }, mayhem: { status: "blocked", category: "mayhem" } }, riftRanks: Object.fromEntries(RANK_GROUPS.map((g) => [g, rift])) });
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
    // Summoner's Rift's per rank group (four a patch).
    expect([...new Set(state.samples.map((s) => `${s.patch} ${s.category}`))]).toEqual(["16.22 aram", "16.22 arena", "16.22 rift", "16.21 aram", "16.21 arena", "16.21 rift", "16.20 aram", "16.20 rift"]);
    expect(state.samples.filter((s) => s.patch === "16.22" && s.category === "rift").map((s) => s.group).sort()).toEqual(["all", ...RANK_GROUPS].sort());
    expect(JSON.stringify(state)).not.toMatch(/puuid|Thresh/i);
    expect(globalBuildsHealth({} as NodeJS.ProcessEnv)).toEqual({ collection: "off" });
    expect(globalBuildsHealth({ UNIIVERSE_DB_MODE: "memory" } as unknown as NodeJS.ProcessEnv)).toEqual({ collection: "off" });
  });

  // Added 1 Dec 2026 (the window of three patches): a value with an item removed since an older patch is left out of the choices, judged only by the current patch's own static data.
  it("leaves out the ids the static data cannot name only when that data is the current patch's own", () => {
    const icons = { ...testIcons, known: () => false };
    expect(windowIcons(icons, "16.22.1", "16.22").known).toBeDefined();
    expect(windowIcons(icons, "16.21.1", "16.22").known).toBeUndefined();
    expect(windowIcons(icons, null, "16.22").known).toBeUndefined();
    expect(windowIcons(icons, "16.21.1", "16.22").item(3190)).toEqual(testIcons.item(3190));
  });

  it("keeps the demo's rows inside a few KB per champion (the design's 15–52 MB for every champion on three patches)", () => {
    const demo = demoGlobalBuilds(WINDOW, new Map(Object.entries(KEYS)));
    expect(new Set(demo.rows.map((r) => r.patch))).toEqual(new Set(WINDOW.patches));
    const perRow = JSON.stringify(demo.rows).length / demo.rows.length;
    expect(perRow).toBeLessThan(4_000);
  });
});
