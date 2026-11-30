import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import type { Db } from "@/server/db/types";
import { highEloCounts } from "@/server/db/schema";
import { highEloChampionCounts } from "@/server/champion-builds/high-elo/store";
import { demoHighEloDeltas } from "@/server/demo/high-elo";
import { highEloBuildRows } from "@/domain/high-elo/counts";
import { championBuildsView, hasPerformer, validBuildValue } from "@/domain/champion-builds";

/*
  Champion Intel's Master+ source (docs/HIGH_ELO_EVIDENCE.md), SUPERSEDED on 30 Nov 2026 by the
  global builds (docs/GLOBAL_BUILDS.md): its sampling job is retired and nothing collects for it; its
  tables (migration 0072) stay as they are, and the page's Master+ option reads the in-memory demo's
  counts until the page moves to the global builds. Against a real database: the tables have no
  column that could hold a player, a game or a Riot ID; the page's read is a range of the key; the
  demo's counts give the views the browser tests read.
*/

const rowsOf = <T,>(r: unknown): T[] => ((r as { rows?: T[] }).rows ?? (r as T[])) as T[];
const PATCH = "16.22";

describe("the Master+ source's storage and demo (superseded, nothing collects)", () => {
  let handle: DbHandle;
  let db: Db;
  beforeAll(async () => {
    handle = await testDb();
    db = handle.db;
  }, 120_000);
  afterAll(async () => handle?.close());
  beforeEach(async () => {
    await db.execute(sql`DELETE FROM high_elo_counts`);
  });

  it("has three tables with row-level security and no column that could hold a player, a game or a Riot ID", async () => {
    const cols = rowsOf<{ table_name: string; column_name: string }>(await db.execute(sql`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name LIKE 'high_elo_%'`));
    expect(new Set(cols.map((c) => c.table_name))).toEqual(new Set(["high_elo_counts", "high_elo_cursors", "high_elo_population"]));
    for (const c of cols) expect(c.column_name, `${c.table_name}.${c.column_name}`).not.toMatch(/puuid|match|riot|summoner|name|account|player|game_name|tag_line/);
    const rls = rowsOf<{ relname: string; relrowsecurity: boolean }>(await db.execute(sql`SELECT relname, relrowsecurity FROM pg_class WHERE relname LIKE 'high_elo_%' AND relkind = 'r'`));
    expect(rls.every((r) => r.relrowsecurity)).toBe(true);
    expect(rls).toHaveLength(3);
  });

  it("gives the page one champion's counts for all regions as a range of its key", async () => {
    await db.insert(highEloCounts).values(demoHighEloDeltas(PATCH));
    const rows = await highEloChampionCounts(db, { champion: "Thresh", patches: [PATCH] });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.kind !== "" && r.n > 0)).toBe(true);
    const plan = await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL enable_seqscan = off`);
      return rowsOf<Record<string, string>>(await tx.execute(sql`EXPLAIN SELECT * FROM high_elo_counts WHERE champion = 'Riven' AND patch = ANY(ARRAY['16.22']) AND region = 'all' AND opponent = ''`));
    });
    expect(plan.map((r) => Object.values(r)[0]).join("\n")).toContain("high_elo_counts_pk");
  });

  it("the demo's synthetic counts give a Highest win rate, two roles, too few and none, through the builds' own rules", async () => {
    const deltas = demoHighEloDeltas("16.22");
    for (const d of deltas) expect(validBuildValue(d.kind, d.value), `${d.kind} ${d.value}`).toBe(true);
    // One row per key (the regions' "all" rows summed), so seeding stores every game.
    const keys = deltas.map((d) => [d.champion, d.patch, d.role, d.region, d.opponent, d.kind, d.value].join("|"));
    expect(new Set(keys).size).toBe(keys.length);
    const games = (region: string) => deltas.filter((d) => d.champion === "Thresh" && d.kind === "games" && d.region === region).reduce((s, d) => s + d.n, 0);
    expect(games("all")).toBe(games("americas") + games("europe") + games("asia") + games("sea"));
    const icons = { item: (id: number) => ({ url: "", name: `Item ${id}` }), rune: (id: number) => ({ url: "", name: `Rune ${id}` }), spell: (k: number) => ({ url: "", name: `Spell ${k}` }), shard: (id: number, row: number) => ({ url: "", name: `Shard ${row}` }) };
    const view = (champion: string) => championBuildsView(champion, highEloBuildRows(deltas.filter((d) => d.champion === champion && d.region === "all")), { current: "16.22", previous: "16.21" }, icons, "solo", "master");
    const thresh = view("Thresh");
    expect(thresh.status === "shown" && hasPerformer(thresh.builds.SUPPORT!)).toBe(true);
    if (thresh.status === "shown") expect(thresh.builds.SUPPORT!.observed).toBeGreaterThan(thresh.builds.SUPPORT!.games);
    const leona = view("Leona");
    expect(leona.status === "shown" && leona.roles.map((r) => r.role)).toEqual(["SUPPORT", "ADC"]);
    expect(view("Nasus")).toMatchObject({ status: "few", source: "master" });
    expect(view("Ahri")).toMatchObject({ status: "few", games: 0, role: null });
  });
});
