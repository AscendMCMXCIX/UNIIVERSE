import { eq } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { appSettings } from "@/server/db/schema";
import { invalidateCache } from "@/server/observability/cache";
import { patchFromVersion } from "@/domain/patch";

/*
  The stat shards' names (OD7, settled by the owner on 1 Dec 2026: "CommunityDragon accepted for
  augment names and the seven stat shards' names"). A game's runes keep its three shards by id
  (records stored from 20 Nov 2026 on). Data Dragon has their icons (cdn/img/perk-images/StatMods)
  but no names, and runesReforged.json has no shards, so the names come from CommunityDragon's
  perks.json: a community copy of the game client's data, not Riot's. version-check reads it once a
  patch, after the item and rune names: the patch's own file (`<patch>/…/perks.json`, "16.23"), or
  `latest` (the path the augments' reader uses, server/global-builds/static.ts) when the patch's own
  file is missing (CommunityDragon has no folder for a new patch for a while), cannot be read or names
  no shard. Each request is given up after a few seconds and tried once more, and its body is read
  only up to 1 MB.
  Only the stat shards' ids (SHARD_ICONS) are kept, each with a plain-text name; nothing else in the
  file is stored. The record (app_settings "riot_shard_names") says which patch and which path named
  each id. A failed read keeps every name already stored and is tried again after a day; an id never
  named shows its row's name ("Offense shard"), never a guessed one. The pages never ask
  CommunityDragon: the names are read with the item and rune names (assets.ts loadRiotAssets), and
  the icons stay Data Dragon's. The request is a plain GET with no cookie, key or anything about
  anyone: no personal data is sent.
*/

/**
 * Riot's stat shard ids and their Data Dragon icons (cdn/img/perk-images/StatMods). runesReforged.json
 * has no shards, so the table is fixed here: the seven current shards and two older ones (armor and
 * magic resist, before 14.1). An id not in it shows nothing. Data Dragon's two health files are named
 * crosswise to what they show (StatModsHealthPlusIcon is the heart with an arrow, the shard that grows
 * with level; StatModsHealthScalingIcon the plain heart, flat health): each id has the file the game
 * client's own perks.json gives it (CommunityDragon, 16.23), so 5001 "Health Scaling" draws the
 * growing heart (swapped on 1 Dec 2026, when the shards got their names).
 */
export const SHARD_ICONS: Readonly<Record<number, string>> = {
  5001: "StatModsHealthPlusIcon.png",
  5002: "StatModsArmorIcon.png",
  5003: "StatModsMagicResIcon.png",
  5005: "StatModsAttackSpeedIcon.png",
  5007: "StatModsCDRScalingIcon.png",
  5008: "StatModsAdaptiveForceIcon.png",
  5010: "StatModsMovementSpeedIcon.png",
  5011: "StatModsHealthScalingIcon.png",
  5013: "StatModsTenacityIcon.png",
};

/**
 * A stored shard name: a letter first, then letters, digits, spaces and a little punctuation, up to
 * 40 characters ("Tenacity and Slow Resist" is 24). No "<", "@", "{" or "#": never markup, a
 * placeholder or a Riot ID. Nor the four Hangul fillers (U+115F, U+1160, U+3164, U+FFA0): Unicode
 * counts them as letters, but they draw nothing, so a name of them would be a blank one.
 */
export const SHARD_NAME = /^(?![\s\S]*[\u115F\u1160\u3164\uFFA0])\p{L}[\p{L}\p{N} '’,.&-]{0,39}$/u;

/** The largest perks.json kept, in bytes as decoded (it is about 100 KB at 16.23): reading stops, and nothing is kept, once an answer passes it. */
export const SHARD_FILE_MAX_BYTES = 1_000_000;

/** How long a request waits for CommunityDragon before it is given up (and tried once more). */
export const SHARD_TIMEOUT_MS = 6_000;

/** How long a failed read, or one that fell back to `latest`, waits before the patch's own file is asked for again. */
export const SHARD_RETRY_MS = 24 * 60 * 60_000;

export const SHARD_NAMES_KEY = "riot_shard_names";

/** Where a name was read: the patch's own perks.json, CommunityDragon's `latest` one, or the committed copy the demo stores. */
export type ShardSource = "patch" | "latest" | "fixture";

/** What app_settings "riot_shard_names" holds. */
export interface ShardNamesRecord {
  format: 1;
  /** Each shard named so far, by id: its name, and the patch and path of the read that named it last. */
  names: Record<string, { name: string; patch: string; source: ShardSource }>;
  /** The newest read that kept names: its patch, its path and when; null before any. */
  read: { patch: string; source: ShardSource; at: string } | null;
  /** The newest attempt, whether it kept names or not: for which patch and when. */
  last: { patch: string; at: string; ok: boolean };
}

const PATCH = /^\d{1,2}\.\d{1,2}$/;
const SOURCES: readonly ShardSource[] = ["patch", "latest", "fixture"];
const known = (id: unknown): id is number => typeof id === "number" && Number.isInteger(id) && Object.hasOwn(SHARD_ICONS, id);

/**
 * The stat shards' names from CommunityDragon's perks.json: only ids in SHARD_ICONS, each with a
 * trimmed name that passes SHARD_NAME; anything else in the file is left out. An id listed twice
 * with two different names is left out too (neither can be trusted). Not a list: nothing.
 */
export function parseShardNames(perks: unknown): Record<string, string> {
  const out = new Map<string, string>();
  const doubtful = new Set<string>();
  for (const p of Array.isArray(perks) ? (perks as unknown[]) : []) {
    if (!p || typeof p !== "object") continue;
    const { id, name } = p as { id?: unknown; name?: unknown };
    if (!known(id) || typeof name !== "string") continue;
    const clean = name.trim();
    if (!SHARD_NAME.test(clean)) continue;
    const key = String(id);
    const was = out.get(key);
    if (was !== undefined && was !== clean) doubtful.add(key);
    out.set(key, clean);
  }
  for (const key of doubtful) out.delete(key);
  return Object.fromEntries([...out.entries()].sort(([a], [b]) => Number(a) - Number(b)));
}

/** CommunityDragon's perks.json for a patch folder ("16.23") or "latest". */
export function perksUrl(folder: string): string {
  return `https://raw.communitydragon.org/${folder}/plugins/rcp-be-lol-game-data/global/default/v1/perks.json`;
}

/** A read that should not be tried again at the same address: the folder is not there (404), or the file is too large or not JSON. */
class FinalError extends Error {}

/**
 * A body's bytes, up to SHARD_FILE_MAX_BYTES: read as they arrive, and the read cancelled as soon as
 * they pass it, so an oversized answer is never held whole. CommunityDragon sends perks.json
 * compressed and without a Content-Length, so the header alone cannot tell; fetch decompresses, so
 * the count is of the bytes as decoded.
 */
async function readCapped(res: Response): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > SHARD_FILE_MAX_BYTES) {
      await reader.cancel().catch(() => {});
      throw new FinalError("CommunityDragon's perks.json is larger than expected");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** One GET of a file, given up after `timeoutMs`; a body over SHARD_FILE_MAX_BYTES (reading stops there), or not JSON, is not kept. */
async function getJson(url: string, fetchImpl: typeof fetch, timeoutMs: number): Promise<unknown> {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: "application/json" } });
  if (res.status === 404) throw new FinalError("CommunityDragon has no such file (404)");
  if (!res.ok) throw new Error(`CommunityDragon answered ${res.status}`);
  if (Number(res.headers.get("content-length") ?? 0) > SHARD_FILE_MAX_BYTES) {
    await res.body?.cancel().catch(() => {});
    throw new FinalError("CommunityDragon's perks.json is larger than expected");
  }
  const text = new TextDecoder().decode(await readCapped(res));
  try {
    return JSON.parse(text);
  } catch {
    throw new FinalError("CommunityDragon's perks.json is not JSON");
  }
}

/**
 * The shards' names for a patch from CommunityDragon: the patch's own perks.json, or `latest` when
 * the patch's file is missing, cannot be read or names no shard. Each address is tried twice at most
 * (a timeout, a network error or a 5xx is tried once more; a 404, a file over the cap or one that is
 * not JSON is not). Null when neither names a shard.
 */
export async function fetchShardNames(patch: string, options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Promise<{ source: "patch" | "latest"; names: Record<string, string> } | null> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? SHARD_TIMEOUT_MS;
  const attempts: Array<["patch" | "latest", string]> = PATCH.test(patch) ? [["patch", patch], ["latest", "latest"]] : [["latest", "latest"]];
  for (const [source, folder] of attempts) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const names = parseShardNames(await getJson(perksUrl(folder), fetchImpl, timeoutMs));
        if (Object.keys(names).length) return { source, names };
        break;
      } catch (err) {
        if (err instanceof FinalError) break;
      }
    }
  }
  return null;
}

/** A stored record as kept, its names checked again (only known ids with a name that passes SHARD_NAME); null for anything else. */
export function storedShardNames(value: unknown): ShardNamesRecord | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<ShardNamesRecord>;
  if (v.format !== 1 || !v.last || typeof v.last.patch !== "string" || typeof v.last.at !== "string") return null;
  const names: ShardNamesRecord["names"] = {};
  for (const [id, n] of Object.entries(v.names ?? {})) {
    if (!known(Number(id)) || !n || typeof n.name !== "string" || !SHARD_NAME.test(n.name) || typeof n.patch !== "string" || !SOURCES.includes(n.source)) continue;
    names[id] = { name: n.name, patch: n.patch, source: n.source };
  }
  const read = v.read && typeof v.read.patch === "string" && typeof v.read.at === "string" && SOURCES.includes(v.read.source) ? { patch: v.read.patch, source: v.read.source, at: v.read.at } : null;
  return { format: 1, names, read, last: { patch: v.last.patch, at: v.last.at, ok: v.last.ok === true } };
}

/** The names alone, by id, as the pages draw them (loadRiotAssets attaches them); undefined when none is stored. */
export function shardNamesOf(value: unknown): Record<string, string> | undefined {
  const record = storedShardNames(value);
  const entries = record ? Object.entries(record.names).map(([id, n]) => [id, n.name] as const) : [];
  return entries.length ? Object.fromEntries(entries) : undefined;
}

/**
 * Whether a read is due for this patch: never read, or last tried for another patch; or the last
 * attempt failed, fell back to `latest` or is the demo's copy, and was a day ago or more. The patch's
 * own file, once read, is not asked for again until the next patch.
 */
export function shardNamesDue(record: ShardNamesRecord | null, patch: string, now: number): boolean {
  if (!record || record.last.patch !== patch) return true;
  if (record.last.ok && record.read?.source === "patch" && record.read.patch === patch) return false;
  const at = Date.parse(record.last.at);
  return !Number.isFinite(at) || now - at >= SHARD_RETRY_MS;
}

export async function loadShardNamesRecord(db: Db): Promise<ShardNamesRecord | null> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, SHARD_NAMES_KEY));
  return storedShardNames(row?.value);
}

async function store(db: Db, value: ShardNamesRecord): Promise<void> {
  await db.insert(appSettings).values({ key: SHARD_NAMES_KEY, value, updatedAt: new Date() }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
  // The names are attached to the item and rune names' cached read (assets.ts loadRiotAssets).
  invalidateCache("riot_assets");
}

/** What one sync did, counts only: the patch, the path that answered (null: none did), how many ids it named and how many kept an earlier name. Null: nothing was due. */
export interface ShardSyncResult {
  patch: string;
  source: "patch" | "latest" | null;
  named: number;
  kept: number;
}

/**
 * Reads the shards' names for the current Data Dragon version's patch when they are due
 * (shardNamesDue, or always with `force`) and stores them: a name read replaces that id's earlier
 * one, an id the file does not name keeps its earlier name. A failure stores only the attempt (the
 * names stay), so it is tried again after a day. Never throws for CommunityDragon; a database error
 * does.
 */
export async function syncShardNames(db: Db, version: string, options: { fetchImpl?: typeof fetch; timeoutMs?: number; now?: () => number; force?: boolean } = {}): Promise<ShardSyncResult | null> {
  const patch = patchFromVersion(version);
  if (!patch || !PATCH.test(patch)) return null;
  const now = options.now ?? (() => Date.now());
  const record = await loadShardNamesRecord(db);
  if (!options.force && !shardNamesDue(record, patch, now())) return null;
  const read = await fetchShardNames(patch, options);
  const at = new Date(now()).toISOString();
  const names = { ...(record?.names ?? {}) };
  if (!read) {
    await store(db, { format: 1, names, read: record?.read ?? null, last: { patch, at, ok: false } });
    return { patch, source: null, named: 0, kept: Object.keys(names).length };
  }
  for (const [id, name] of Object.entries(read.names)) names[id] = { name, patch, source: read.source };
  await store(db, { format: 1, names, read: { patch, source: read.source, at }, last: { patch, at, ok: true } });
  return { patch, source: read.source, named: Object.keys(read.names).length, kept: Object.keys(names).length - Object.keys(read.names).length };
}

/**
 * Admin's line on the shards' names (Data & Integrations, components/admin/static-diff.tsx
 * shardNamesLines): how many of the ids are named, the newest read that kept names, and the newest
 * attempt when it kept nothing. Counts, patches and times only.
 */
export function shardNamesSummary(record: ShardNamesRecord | null): { named: number; total: number; read: ShardNamesRecord["read"]; failed: { patch: string; at: string } | null } {
  return {
    named: record ? Object.keys(record.names).length : 0,
    total: Object.keys(SHARD_ICONS).length,
    read: record?.read ?? null,
    failed: record && !record.last.ok ? { patch: record.last.patch, at: record.last.at } : null,
  };
}

/**
 * The names as CommunityDragon's perks.json gave them on 1 Dec 2026 (16.23, the same in `latest`):
 * the demo's stored copy (seedShardNamesFromFixture), so the demo and the browser tests name the
 * shards without asking CommunityDragon.
 */
export const SHARD_NAMES_FIXTURE: Readonly<Record<string, string>> = {
  "5001": "Health Scaling",
  "5002": "Armor",
  "5003": "Magic Resist",
  "5005": "Attack Speed",
  "5007": "Ability Haste",
  "5008": "Adaptive Force",
  "5010": "Move Speed",
  "5011": "Health",
  "5013": "Tenacity and Slow Resist",
};
const FIXTURE_PATCH = "16.23";

/** The demo's names (SHARD_NAMES_FIXTURE), labelled `fixture`, stored only where no record exists: never over names read from CommunityDragon. */
export async function seedShardNamesFromFixture(db: Db, now: () => number = () => Date.now()): Promise<boolean> {
  if (await loadShardNamesRecord(db)) return false;
  const at = new Date(now()).toISOString();
  const names = Object.fromEntries(Object.entries(SHARD_NAMES_FIXTURE).map(([id, name]) => [id, { name, patch: FIXTURE_PATCH, source: "fixture" as const }]));
  await store(db, { format: 1, names, read: { patch: FIXTURE_PATCH, source: "fixture", at }, last: { patch: FIXTURE_PATCH, at, ok: true } });
  return true;
}

/**
 * Whether version-check leaves CommunityDragon alone: the seeded demo (the browser tests' server
 * among them) stores the committed copy instead, so it makes no request for the names.
 */
export function shardNamesOffline(env: Record<string, string | undefined> = process.env): boolean {
  return env.UNIIVERSE_SEED_DEMO === "true";
}
