import { assetUrl, type RiotAssets } from "@/server/riot/static/assets";
import type { BuildIcon, IconResolver } from "@/domain/build-icons";

/*
  Icons with names for a build's counted ids, from the stored Data Dragon names at the current
  version (moved here from server/champion-builds/load on 30 Nov 2026, so Champion Intel's global
  builds and the team's builds draw the same icons; the builds loader re-exports it).
*/

/** Riot's stat shard ids and their Data Dragon icons (cdn/img/perk-images/StatMods), the same table as Match History's (server/players/match-history.ts SHARD_ICONS): runesReforged.json has no shards. */
export const SHARD_ICONS: Readonly<Record<number, string>> = {
  5001: "StatModsHealthScalingIcon.png",
  5002: "StatModsArmorIcon.png",
  5003: "StatModsMagicResIcon.png",
  5005: "StatModsAttackSpeedIcon.png",
  5007: "StatModsCDRScalingIcon.png",
  5008: "StatModsAdaptiveForceIcon.png",
  5010: "StatModsMovementSpeedIcon.png",
  5011: "StatModsHealthPlusIcon.png",
  5013: "StatModsTenacityIcon.png",
};
/** Data Dragon has icons for the shards but no names (OD7): each is named by its row. */
export const SHARD_ROWS = ["Offense shard", "Flex shard", "Defense shard"];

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
      const name = SHARD_ROWS[row] ?? "Stat shard";
      return Object.hasOwn(SHARD_ICONS, id) ? { url: assetUrl.rune(`perk-images/StatMods/${SHARD_ICONS[id]}`), name } : plain(name);
    },
    // Without static data nothing can be told apart: everything counts as named.
    known: (kind, id) => !assets || Object.hasOwn(kind === "item" ? assets.items : assets.runes, String(id)),
  };
}
