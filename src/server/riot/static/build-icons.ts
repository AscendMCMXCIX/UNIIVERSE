import { assetUrl, type RiotAssets } from "@/server/riot/static/assets";
import type { BuildIcon, IconResolver } from "@/domain/build-icons";
import { SHARD_ICONS } from "./shard-names";

/*
  Icons with names for a build's counted ids, from the stored Data Dragon names at the current
  version (moved here from server/champion-builds/load on 30 Nov 2026, so Champion Intel's global
  builds and the team's builds draw the same icons; the builds loader re-exports it).
*/

/** Each row's name, for a shard CommunityDragon has not named (none stored yet for its id): never a guessed name. */
export const SHARD_ROWS = ["Offense shard", "Flex shard", "Defense shard"];

/**
 * A stat shard's icon (Data Dragon's) and its name: the stored one (CommunityDragon's perks.json,
 * shard-names.ts, attached to the assets by loadRiotAssets), or else `rowName`. Null for an id not
 * in SHARD_ICONS (the page shows nothing for it). The same for Match History and the builds.
 */
export function shardIcon(assets: Pick<RiotAssets, "shardNames"> | null, id: number, rowName: string): BuildIcon | null {
  if (!Object.hasOwn(SHARD_ICONS, id)) return null;
  return { url: assetUrl.rune(`perk-images/StatMods/${SHARD_ICONS[id]}`), name: assets?.shardNames?.[String(id)] ?? rowName };
}

/** Icons for the counted ids, from the stored names and Data Dragon's URLs at the current version; an id the data cannot name gets a plain name and no URL (the page draws a stand-in). */
export function iconResolver(assets: RiotAssets | null): IconResolver {
  const version = assets?.version ?? null;
  const plain = (name: string): BuildIcon => ({ url: "", name });
  return {
    item: (id) => {
      const name = assets?.items[String(id)];
      return name && version ? { url: assetUrl.item(version, id), name } : plain(name ?? `Item ${id}`);
    },
    rune: (id) => {
      const r = assets?.runes[String(id)];
      return r ? { url: assetUrl.rune(r.icon), name: r.name } : plain(`Rune ${id}`);
    },
    spell: (key) => {
      const s = assets?.spells[String(key)];
      return s && version ? { url: assetUrl.spell(version, s.id), name: s.name } : plain(s?.name ?? "Summoner spell");
    },
    shard: (id, row) => {
      const rowName = SHARD_ROWS[row] ?? "Stat shard";
      return shardIcon(assets, id, rowName) ?? plain(rowName);
    },
    // Without static data nothing can be told apart: everything counts as named.
    known: (kind, id) => !assets || Object.hasOwn(kind === "item" ? assets.items : assets.runes, String(id)),
  };
}
