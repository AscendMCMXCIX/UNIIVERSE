import { itemClasses, type BuildItemInfo, type ItemClasses, type SkillRanks } from "@/domain/champion-builds";
import { AUGMENT_NAME, augmentRarity, PATCH_FORMAT, type AugmentRarity } from "@/domain/global-builds";
import { isRiftItem } from "@/server/riot/static/assets";

/*
  The static data the global builds' collector reads on GitHub's runner (docs/GLOBAL_BUILDS.md,
  "The data source"): Data Dragon's versions, each counted patch's item.json (Summoner's Rift's
  items, map 11, ARAM's, map 12, and Arena's, map 30) and championFull.json (the abilities' ranks, for the skill
  order), and CommunityDragon's cherry-augments.json (Arena's augment names and rarity, once a patch:
  names only, no icons). Riot's static files, never the Riot API: no key is sent. Each file is read
  once a run once it has been read; one that failed is read again on a later game, at most once
  every RETRY_MS (a timeout or a 5xx is not kept for the whole run). Meanwhile its patch gives no
  item kinds or no skill order, never another patch's.
*/

const DDRAGON = (process.env.DDRAGON_BASE_URL ?? "https://ddragon.leagueoflegends.com").replace(/\/$/, "");
const CDRAGON_AUGMENTS = "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/cherry-augments.json";

type Json = Record<string, unknown>;
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Data Dragon's shop facts of one item, as the builds' rules read them. */
function itemInfo(v: Json): BuildItemInfo {
  const gold = (v.gold ?? {}) as Json;
  return { gold: { total: num(gold.total), purchasable: gold.purchasable === true }, tags: strings(v.tags), from: strings(v.from), into: strings(v.into), depth: typeof v.depth === "number" ? v.depth : 1 };
}

/** Whether Data Dragon's item is one of Arena's (map 30, its own copies of six digits included). */
export function isArenaItem(id: string, v: { maps?: Record<string, boolean> } | undefined): boolean {
  return /^\d{1,6}$/.test(id) && v?.maps?.["30"] === true;
}

/**
 * Whether Data Dragon's item is sold on ARAM's Howling Abyss (map 12): the standard items of up to
 * four digits, as Summoner's Rift's (never Arena's six-digit copies, whatever their maps say). A
 * seat that bought an item outside these gives no item kinds, never a wrong one.
 */
export function isAramItem(id: string, v: { maps?: Record<string, boolean> } | undefined): boolean {
  return /^\d{1,4}$/.test(id) && v?.maps?.["12"] === true;
}

/**
 * Arena's item classes from item.json (map 30): boots are the items tagged Boots or built from them
 * (Arena's carry no depth, and it sells no first-tier Boots); a completed item is neither boots nor a
 * consumable nor a trinket, worth 1,000 gold or more, and builds into no Arena item that can be
 * bought. Unlike Summoner's Rift's rule it need not be purchasable itself: Arena's prismatic items,
 * the anvils' and the transformations (Muramana) are finished items a seat ends the game with.
 */
export function arenaItemClasses(items: Readonly<Record<string, BuildItemInfo>>): ItemClasses {
  const bootsFamily = (id: string, seen = new Set<string>()): boolean => {
    const info = items[id];
    if (!info || seen.has(id)) return false;
    seen.add(id);
    return info.tags.includes("Boots") || info.from.some((f) => bootsFamily(f, seen));
  };
  const ids = Object.keys(items).sort((a, b) => Number(a) - Number(b));
  const boots: string[] = [];
  const completed: string[] = [];
  for (const id of ids) {
    const info = items[id]!;
    if (bootsFamily(id)) {
      boots.push(id);
      continue;
    }
    if (info.gold.total < 1000) continue;
    if (info.tags.includes("Consumable") || info.tags.includes("Trinket")) continue;
    if (info.into.some((t) => items[t]?.gold.purchasable === true)) continue;
    completed.push(id);
  }
  return { completed, boots, known: ids };
}

/** A patch's item classes for each counted map, from its item.json: Summoner's Rift's (map 11) and ARAM's (map 12, its own items only: one sold on the Rift alone is not ARAM's) by the builds' own rule (domain/champion-builds itemClasses), Arena's by arenaItemClasses. */
export function itemClassesByMap(itemJson: unknown): { rift: ItemClasses; arena: ItemClasses; aram: ItemClasses } {
  const data = ((itemJson as Json | null)?.data ?? {}) as Record<string, Json>;
  const rift: Record<string, BuildItemInfo> = {};
  const arena: Record<string, BuildItemInfo> = {};
  const aram: Record<string, BuildItemInfo> = {};
  for (const [id, v] of Object.entries(data)) {
    if (!v || typeof v !== "object") continue;
    const maps = v as { maps?: Record<string, boolean> };
    if (isRiftItem(id, maps)) rift[id] = itemInfo(v);
    if (isArenaItem(id, maps)) arena[id] = itemInfo(v);
    if (isAramItem(id, maps)) aram[id] = itemInfo(v);
  }
  return { rift: itemClasses(rift), arena: arenaItemClasses(arena), aram: itemClasses(aram) };
}

/** Each champion's Q, W, E and R ranks (Data Dragon's maxrank) by Riot's numeric key, from championFull.json; a champion missing one is left out. */
export function skillRanksFrom(championFull: unknown): Map<number, SkillRanks> {
  const data = ((championFull as Json | null)?.data ?? {}) as Record<string, { key?: unknown; spells?: Array<{ maxrank?: unknown }> }>;
  const out = new Map<number, SkillRanks>();
  for (const c of Object.values(data)) {
    const key = Number(c?.key);
    const ranks = (c?.spells ?? []).map((s) => (typeof s?.maxrank === "number" && Number.isInteger(s.maxrank) && s.maxrank >= 1 ? s.maxrank : 0));
    if (!Number.isInteger(key) || key < 1 || ranks.length !== 4 || ranks.some((r) => r === 0)) continue;
    out.set(key, { 1: ranks[0]!, 2: ranks[1]!, 3: ranks[2]!, 4: ranks[3]! });
  }
  return out;
}

/** The Data Dragon version of an internal patch ("16.23" → the newest "16.23.x" listed), or null when Data Dragon has none yet. */
export function ddragonVersionFor(patch: string, versions: readonly string[]): string | null {
  if (!PATCH_FORMAT.test(patch)) return null;
  return versions.find((v) => v.startsWith(`${patch}.`) && /^\d+\.\d+\.\d+$/.test(v)) ?? null;
}

/** CommunityDragon's augments as stored (global_build_names): an id, a name in plain words and a rarity; anything else is left out. */
export function augmentNames(cherryAugments: unknown): Array<{ id: number; name: string; rarity: AugmentRarity | null }> {
  const out = new Map<number, { id: number; name: string; rarity: AugmentRarity | null }>();
  for (const a of Array.isArray(cherryAugments) ? (cherryAugments as Json[]) : []) {
    const id = a?.id;
    const name = typeof a?.nameTRA === "string" ? a.nameTRA.trim() : "";
    if (typeof id !== "number" || !Number.isInteger(id) || id < 1 || id > 99_999 || !AUGMENT_NAME.test(name)) continue;
    out.set(id, { id, name, rarity: augmentRarity(a.rarity) });
  }
  return [...out.values()].sort((a, b) => a.id - b.id);
}

/** What the collector reads of a patch: its item classes on each counted map and the abilities' ranks; null parts where Data Dragon had nothing. */
export interface PatchStatic {
  items: { rift: ItemClasses; arena: ItemClasses; aram: ItemClasses } | null;
  ranks: Map<number, SkillRanks> | null;
}

/** How long a file that could not be read waits before it is asked for again. */
export const RETRY_MS = 60_000;

/** Reads Data Dragon and CommunityDragon for the collector, each file once a run once read (a failure retried, the module's header). `fetchImpl` and `now` are the tests'. */
export function staticReader(options: { fetchImpl?: typeof fetch; timeoutMs?: number; now?: () => number } = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const now = options.now ?? (() => Date.now());
  const json = async (url: string): Promise<unknown> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { signal: controller.signal, headers: { accept: "application/json" } });
      if (!res.ok) throw new Error(`static data answered ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  };
  // Each file by its address: read and parsed once, or, after a failure, asked for again from RETRY_MS on (concurrent games share one request).
  const files = new Map<string, { at: number; ok: boolean; value: Promise<unknown> }>();
  const read = <T,>(url: string, parse: (v: unknown) => T): Promise<T | null> => {
    const was = files.get(url);
    if (was && (was.ok || now() - was.at < RETRY_MS)) return was.value as Promise<T | null>;
    const entry = { at: now(), ok: false, value: Promise.resolve<unknown>(null) };
    entry.value = json(url).then(
      (v) => {
        entry.ok = true;
        return parse(v);
      },
      () => null,
    );
    files.set(url, entry);
    return entry.value as Promise<T | null>;
  };
  return {
    /** A patch's item classes and ranks; a part Data Dragon cannot give (yet) is null. */
    async patch(patch: string): Promise<PatchStatic> {
      const version = ddragonVersionFor(patch, (await read(`${DDRAGON}/api/versions.json`, strings)) ?? []);
      if (!version) return { items: null, ranks: null };
      const [items, ranks] = await Promise.all([read(`${DDRAGON}/cdn/${version}/data/en_US/item.json`, itemClassesByMap), read(`${DDRAGON}/cdn/${version}/data/en_US/championFull.json`, skillRanksFrom)]);
      return { items, ranks };
    },
    /** Arena's augment names from CommunityDragon (an empty list when it cannot be read). */
    async augments(): Promise<Array<{ id: number; name: string; rarity: AugmentRarity | null }>> {
      return augmentNames(await json(CDRAGON_AUGMENTS).catch(() => []));
    },
  };
}

export type StaticReader = ReturnType<typeof staticReader>;
