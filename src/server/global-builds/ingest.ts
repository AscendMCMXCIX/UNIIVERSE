import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { globalBuildCursors, globalBuildNames, globalBuildPopulation, globalBuildTotals, globalBuilds, riotAccounts } from "@/server/db/schema";
import { GLOBAL_PLATFORMS, mergeRows, rowProblem, trimKinds, type GlobalBuildRow, type GlobalRole } from "@/domain/global-builds";
import { WINDOW_LAG_MS, WINDOW_MAX_MS } from "@/domain/high-elo/sample";
import { excludeToken, riotKeyToken } from "./exclude";
import { deleteOldGlobalBuilds, globalBuildsBytes, GLOBAL_BUILDS_MAX_BYTES, keptGlobalPatches, type KeptPatches } from "./store";
import { GLOBAL_BUILDS_REGISTERED, ingestionGate } from "./switch";
import type { NamesBody, PopulationBody, WindowBody } from "./ingest-schema";

/*
  The global builds' ingestion (docs/GLOBAL_BUILDS.md, "The data path"; the route is
  app/api/global-builds/route.ts): the app is the only writer of the global_build* tables, and every
  guard is applied here, whatever the collector did.

  - Refused while the code switch is off, and on the in-memory demo (switch.ts ingestionGate).
  - Retention first: patches older than the previous one, as the app knows them (its current patch
    from Data Dragon), are deleted from every table before anything is written; counts of such a
    patch in a request are dropped. A patch newer than the current one (Riot's patch day before Data
    Dragon's) is kept. With no current patch the app writes nothing (and deletes nothing).
  - The storage cap: over GLOBAL_BUILDS_MAX_BYTES (bloat included) nothing is written, the cursor
    included, so the window is counted by a later run once there is room.
  - Exactly once: a window's counts and its platform's cursor move in one transaction, the cursor by
    compare-and-set from the one the collector read; a retry of a counted window finds the cursor at
    its end and answers "already counted", another window that moved it first answers "taken". All
    writes take one transaction-level lock, so two windows merging the same rows wait for each other
    (about 16 requests a day: no contention worth more).
  - Merge and trim: each row is added to the stored one (domain/global-builds mergeRows) and trimmed
    to its 40 heaviest values per kind; a merged row the contract would refuse stops the whole
    window (nothing written).
  Answers are counts and words: nothing a request sent is repeated.
*/

/** The one lock every write of these tables takes (a transaction-level advisory lock). */
const LOCK = sql`SELECT pg_advisory_xact_lock(hashtext('uniiverse:global-builds'))`;

/** How far a window's end may be ahead of the app's clock (the runner's clock may run a little fast). */
const CLOCK_SKEW_MS = 5 * 60_000;

export type IngestOutcome = "counted" | "already counted" | "taken" | "storage cap" | "off" | "no current patch" | "refused";
export interface IngestAnswer {
  ok: boolean;
  outcome: IngestOutcome;
  /** HTTP status the route answers with. */
  status: number;
  /** Rows written (merged), and the request's rows of patches no longer kept (dropped). */
  rows?: number;
  dropped?: number;
  /** Why it was refused, in words that repeat nothing sent. */
  error?: string;
  off?: string[];
}

export interface IngestOptions {
  now?: number;
  env?: NodeJS.ProcessEnv;
  /** Tests: the code switch (GLOBAL_BUILDS_REGISTERED in every real request). */
  registered?: boolean;
  /** Tests: the storage cap. */
  maxBytes?: number;
}

/** The gate and the kept patches every write needs first; an answer when the write must not go on. */
async function preflight(db: Db, options: IngestOptions): Promise<{ kept: KeptPatches } | IngestAnswer> {
  const gate = ingestionGate(options.env ?? process.env, options.registered ?? GLOBAL_BUILDS_REGISTERED);
  if (!gate.open) return { ok: false, outcome: "off", status: 403, error: "the global builds' collection is off", off: gate.off };
  const kept = await keptGlobalPatches(db);
  if (!kept) return { ok: false, outcome: "no current patch", status: 409, error: "the app knows no current patch yet" };
  return { kept };
}

const keyOf = (r: Pick<GlobalBuildRow, "patch" | "category" | "champion" | "role">) => `${r.champion}|${r.patch}|${r.category}|${r.role}`;
const byKey = (a: GlobalBuildRow, b: GlobalBuildRow) => a.champion - b.champion || (a.patch < b.patch ? -1 : a.patch > b.patch ? 1 : 0) || (a.category < b.category ? -1 : a.category > b.category ? 1 : 0) || (a.role < b.role ? -1 : a.role > b.role ? 1 : 0);
const sameKinds = (row: GlobalBuildRow): GlobalBuildRow => ({ ...row, kinds: trimKinds(row.kinds) });

/** The window's own rules besides the schema: it ends before the app's now less the lag (give or take a few minutes of clock), lasts at most a day, and starts at or after the cursor read. */
function windowProblem(body: WindowBody, now: number): string | null {
  const start = Date.parse(body.start);
  const end = Date.parse(body.end);
  if (!(start < end)) return "a window that ends before it starts";
  if (end - start > WINDOW_MAX_MS + 60_000) return "a window longer than a day";
  if (end > now - WINDOW_LAG_MS + CLOCK_SKEW_MS) return "a window that ends less than an hour ago";
  if (body.cursor !== null && start < Date.parse(body.cursor)) return "a window that starts before its cursor";
  for (const r of body.rows) if (rowProblem(r, Number.MAX_SAFE_INTEGER) !== null) return "a row outside the contract";
  return null;
}

/**
 * One platform's window: its counts merged and its cursor moved, in one transaction, exactly once
 * (the module's header).
 */
export async function ingestWindow(db: Db, body: WindowBody, options: IngestOptions = {}): Promise<IngestAnswer> {
  const now = options.now ?? Date.now();
  const problem = windowProblem(body, now);
  if (problem) return { ok: false, outcome: "refused", status: 400, error: problem };
  const pre = await preflight(db, options);
  if ("outcome" in pre) return pre;
  const { kept } = pre;
  await deleteOldGlobalBuilds(db, kept);
  if ((await globalBuildsBytes(db)) > (options.maxBytes ?? GLOBAL_BUILDS_MAX_BYTES)) return { ok: false, outcome: "storage cap", status: 507, error: "the global builds' tables are over their storage cap" };
  const rows = body.rows.filter((r) => kept.keeps(r.patch));
  const totals = body.totals.filter((t) => kept.keeps(t.patch));
  const dropped = body.rows.length - rows.length;
  // One delta per key (a request could repeat a key: added, as the collector's own merge would).
  const deltas = new Map<string, GlobalBuildRow>();
  for (const r of rows as GlobalBuildRow[]) {
    const was = deltas.get(keyOf(r));
    deltas.set(keyOf(r), was ? mergeRows(was, r, Number.MAX_SAFE_INTEGER) : r);
  }
  const ordered = [...deltas.values()].sort(byKey);
  const end = new Date(body.end);
  const start = new Date(body.start);
  const games = totals.reduce((s, t) => s + t.n, 0);

  return db.transaction(async (tx) => {
    await tx.execute(LOCK);
    // The cursor, by compare-and-set from the one the collector read.
    const claimed =
      body.cursor === null
        ? await tx.insert(globalBuildCursors).values({ platform: body.platform, windowEnd: end, windows: 1, games }).onConflictDoNothing().returning({ platform: globalBuildCursors.platform })
        : await tx
            .update(globalBuildCursors)
            .set({ windowEnd: end, windows: sql`${globalBuildCursors.windows} + 1`, games: sql`${globalBuildCursors.games} + ${games}`, updatedAt: new Date(now) })
            .where(and(eq(globalBuildCursors.platform, body.platform), eq(globalBuildCursors.windowEnd, new Date(body.cursor))))
            .returning({ platform: globalBuildCursors.platform });
    if (!claimed.length) {
      const [at] = await tx.select({ windowEnd: globalBuildCursors.windowEnd }).from(globalBuildCursors).where(eq(globalBuildCursors.platform, body.platform));
      return at && at.windowEnd.getTime() === end.getTime() ? { ok: true, outcome: "already counted" as const, status: 200, rows: 0, dropped } : { ok: false, outcome: "taken" as const, status: 409, error: "another window moved this platform's cursor first" };
    }
    // The stored rows of the window's keys, then each merged and trimmed, written in the key's order.
    const merged: GlobalBuildRow[] = [];
    const champions = [...new Set(ordered.map((r) => r.champion))];
    for (let i = 0; i < champions.length; i += 200) {
      const some = champions.slice(i, i + 200);
      const stored = await tx.select().from(globalBuilds).where(and(inArray(globalBuilds.champion, some), inArray(globalBuilds.patch, kept.patchesIn(ordered))));
      const byKeyStored = new Map(stored.map((s) => [keyOf({ ...s, category: s.category as GlobalBuildRow["category"], role: s.role as GlobalRole }), s]));
      for (const d of ordered.filter((r) => some.includes(r.champion))) {
        const s = byKeyStored.get(keyOf(d));
        const row = s ? mergeRows({ patch: s.patch, category: s.category as GlobalBuildRow["category"], champion: s.champion, role: s.role as GlobalRole, n: s.n, w: s.w, w2: s.w2, ww: s.ww, tl: s.tl, kinds: s.kinds ?? {} }, d) : sameKinds(d);
        const bad = rowProblem(row);
        if (bad) throw new IngestRefused(`a merged row outside the contract (${bad})`);
        merged.push(row);
      }
    }
    for (let i = 0; i < merged.length; i += 200) {
      const chunk = merged.slice(i, i + 200).map((r) => ({ patch: r.patch, category: r.category, champion: r.champion, role: r.role, n: r.n, w: r.w, w2: r.w2, ww: r.ww, tl: r.tl, kinds: r.kinds, updatedAt: new Date(now) }));
      await tx
        .insert(globalBuilds)
        .values(chunk)
        .onConflictDoUpdate({ target: [globalBuilds.champion, globalBuilds.patch, globalBuilds.category, globalBuilds.role], set: { n: sql`excluded.n`, w: sql`excluded.w`, w2: sql`excluded.w2`, ww: sql`excluded.ww`, tl: sql`excluded.tl`, kinds: sql`excluded.kinds`, updatedAt: sql`excluded.updated_at` } });
    }
    // Each category's sample on each patch: games, weights, the servers and tiers seen, the first and last window.
    for (const t of totals) {
      const [was] = await tx.select().from(globalBuildTotals).where(and(eq(globalBuildTotals.patch, t.patch), eq(globalBuildTotals.category, t.category)));
      const platforms = GLOBAL_PLATFORMS.filter((p) => p === body.platform || (Array.isArray(was?.platforms) && was.platforms.includes(p)));
      const tierSet = new Set([...(Array.isArray(was?.tiers) ? was.tiers : []), ...t.tiers]);
      const values = {
        patch: t.patch,
        category: t.category,
        n: (was?.n ?? 0) + t.n,
        w: (was?.w ?? 0) + t.w,
        platforms,
        tiers: [...tierSet],
        firstWindow: was?.firstWindow && was.firstWindow < start ? was.firstWindow : start,
        lastWindow: was?.lastWindow && was.lastWindow > end ? was.lastWindow : end,
        updatedAt: new Date(now),
      };
      await tx.insert(globalBuildTotals).values(values).onConflictDoUpdate({ target: [globalBuildTotals.patch, globalBuildTotals.category], set: { n: values.n, w: values.w, platforms: values.platforms, tiers: values.tiers, firstWindow: values.firstWindow, lastWindow: values.lastWindow, updatedAt: values.updatedAt } });
    }
    return { ok: true, outcome: "counted" as const, status: 200, rows: merged.length, dropped };
  }).catch((err: unknown) => {
    if (err instanceof IngestRefused) return { ok: false, outcome: "refused" as const, status: 400, error: err.message };
    throw err;
  });
}

class IngestRefused extends Error {}

/** A patch's ladder sizes, stratum by stratum (replacing what was stored for those strata on that patch). */
export async function ingestPopulation(db: Db, body: PopulationBody, options: IngestOptions = {}): Promise<IngestAnswer> {
  const pre = await preflight(db, options);
  if ("outcome" in pre) return pre;
  if (!pre.kept.keeps(body.patch)) return { ok: true, outcome: "counted", status: 200, rows: 0, dropped: body.strata.length };
  await deleteOldGlobalBuilds(db, pre.kept);
  if ((await globalBuildsBytes(db)) > (options.maxBytes ?? GLOBAL_BUILDS_MAX_BYTES)) return { ok: false, outcome: "storage cap", status: 507, error: "the global builds' tables are over their storage cap" };
  const readAt = new Date(options.now ?? Date.now());
  await db.transaction(async (tx) => {
    await tx.execute(LOCK);
    for (let i = 0; i < body.strata.length; i += 200) {
      const chunk = body.strata.slice(i, i + 200).map((s) => ({ patch: body.patch, platform: s.platform, tier: s.tier, division: s.division, players: s.players, pages: s.pages, readAt }));
      await tx
        .insert(globalBuildPopulation)
        .values(chunk)
        .onConflictDoUpdate({ target: [globalBuildPopulation.patch, globalBuildPopulation.platform, globalBuildPopulation.tier, globalBuildPopulation.division], set: { players: sql`excluded.players`, pages: sql`excluded.pages`, readAt: sql`excluded.read_at` } });
    }
  });
  return { ok: true, outcome: "counted", status: 200, rows: body.strata.length, dropped: 0 };
}

/** Arena's augment names for a patch (replacing those stored under the same ids). */
export async function ingestNames(db: Db, body: NamesBody, options: IngestOptions = {}): Promise<IngestAnswer> {
  const pre = await preflight(db, options);
  if ("outcome" in pre) return pre;
  if (!pre.kept.keeps(body.patch)) return { ok: true, outcome: "counted", status: 200, rows: 0, dropped: body.names.length };
  await deleteOldGlobalBuilds(db, pre.kept);
  if ((await globalBuildsBytes(db)) > (options.maxBytes ?? GLOBAL_BUILDS_MAX_BYTES)) return { ok: false, outcome: "storage cap", status: 507, error: "the global builds' tables are over their storage cap" };
  const unique = [...new Map(body.names.map((n) => [n.id, n])).values()];
  await db.transaction(async (tx) => {
    await tx.execute(LOCK);
    for (let i = 0; i < unique.length; i += 500) {
      await tx
        .insert(globalBuildNames)
        .values(unique.slice(i, i + 500).map((n) => ({ patch: body.patch, kind: "augment", id: n.id, name: n.name, rarity: n.rarity ?? "" })))
        .onConflictDoUpdate({ target: [globalBuildNames.patch, globalBuildNames.kind, globalBuildNames.id], set: { name: sql`excluded.name`, rarity: sql`excluded.rarity` } });
    }
  });
  return { ok: true, outcome: "counted", status: 200, rows: unique.length, dropped: 0 };
}

/** What the collector reads before it starts (GET /api/global-builds): counts, servers and times, and the team's accounts as keyed digests only. */
export interface CollectorState {
  ok: true;
  collection: { open: boolean; off: string[] };
  /** The app's current patch and the previous one (internal names), or null with none known. */
  currentPatch: string | null;
  previousPatch: string | null;
  /** Each platform's cursor (the end of its last counted window), ISO. */
  cursors: Record<string, string>;
  /** The current patch's ladder sizes, stratum by stratum, with when each was read. */
  population: Array<{ platform: string; tier: string; division: string; players: number; pages: number; readAt: string }>;
  /** Arena augment names stored for the current patch (a count). */
  names: number;
  storage: { bytes: number; maxBytes: number };
  /** The team's own accounts as keyed digests (exclude.ts), only while the collection is open. */
  exclude: string[];
  /** The app's Riot key as a keyed digest (exclude.ts riotKeyToken), only while the collection is open: the collector reads nothing from Riot with another key. */
  keyToken: string | null;
}

/** The collector's state (counts, servers, times, and the team's accounts as digests while open). */
export async function collectorState(db: Db, secret: string, options: Pick<IngestOptions, "env" | "registered"> = {}): Promise<CollectorState> {
  const gate = ingestionGate(options.env ?? process.env, options.registered ?? GLOBAL_BUILDS_REGISTERED);
  const kept = await keptGlobalPatches(db);
  const [cursors, population, [names], bytes, accounts] = await Promise.all([
    db.select({ platform: globalBuildCursors.platform, windowEnd: globalBuildCursors.windowEnd }).from(globalBuildCursors),
    kept ? db.select().from(globalBuildPopulation).where(eq(globalBuildPopulation.patch, kept.current)) : Promise.resolve([]),
    kept ? db.select({ count: sql<number>`count(*)::int` }).from(globalBuildNames).where(eq(globalBuildNames.patch, kept.current)) : Promise.resolve([{ count: 0 }]),
    globalBuildsBytes(db),
    gate.open ? db.select({ puuid: riotAccounts.puuid }).from(riotAccounts).where(eq(riotAccounts.ownerType, "player")) : Promise.resolve([]),
  ]);
  return {
    ok: true,
    collection: { open: gate.open, off: gate.off },
    currentPatch: kept?.current ?? null,
    previousPatch: kept?.previous ?? null,
    cursors: Object.fromEntries(cursors.filter((c) => GLOBAL_PLATFORMS.includes(c.platform)).map((c) => [c.platform, c.windowEnd.toISOString()])),
    population: population.map((p) => ({ platform: p.platform, tier: p.tier, division: p.division, players: p.players, pages: p.pages, readAt: p.readAt.toISOString() })),
    names: Number(names?.count ?? 0),
    storage: { bytes, maxBytes: GLOBAL_BUILDS_MAX_BYTES },
    exclude: [...new Set(accounts.flatMap((a) => (a.puuid ? [excludeToken(secret, a.puuid)] : [])))],
    keyToken: gate.open ? riotKeyToken(secret, (options.env ?? process.env).RIOT_API_KEY) : null,
  };
}
