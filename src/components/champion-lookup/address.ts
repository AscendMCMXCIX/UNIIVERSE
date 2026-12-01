import { clampHaste } from "@/domain/champion-lookup/haste";
import { DEFAULT_GLOBAL_CATEGORY, globalCategoryFromParam, rankGroupFromParam, type GlobalCategory, type RankGroup } from "@/domain/global-builds";
import { isRole, type Role } from "@/domain/roles";

/*
  CHAMPION INTEL's address (docs/CHAMPION_INTEL.md, "Address"):
  /lookup?champion=<id>&haste=<n>&role=<role>&champion2=<id>&haste2=<n>&role2=<role>&build=<category>&rank=<group>&section=<section>,
  so a reload, a bookmark and a shared link open the same champions at the same hastes, each builds
  section on the role chosen there (left out for its default), the builds' category
  (build=arena|aram|mayhem, Summoner's Rift left out: both columns' builds read it) and Summoner's
  Rift's rank group (rank=iron-silver|gold-platinum|emerald-diamond|master-plus, All ranks left out;
  both columns' too). The old builds
  source (source=master, the retired Master+ option) is ignored, and so are Matchup Intel's lane and
  queue (lane=, queue=; removed 1 Dec 2026, the owner's request): the page reads neither and
  writes the address again without them. The path stayed /lookup when Champion Lookup was renamed
  Champion Intel (24 Nov 2026), so every link made before still opens. Each part is left out when
  empty or the default (no champion; haste 0; Summoner's Rift). A plain module, used by the page, by
  links elsewhere and by the proxy (Matchup Intel's old address).
*/

/** Champion Intel's page (CHAMPION_INTEL in src/lib/nav.ts). */
export const LOOKUP_PATH = "/lookup";

/** The longest value the address may carry for a champion; anything longer names none. */
const MAX_PARAM = 64;

/** Champion Intel's address for a champion (its Data Dragon id) at a haste; either may be left out. */
export function lookupHref(champion?: string | null, haste?: number | null): string {
  return intelHref({ id: champion ?? null, haste: haste ?? 0 });
}

/** One champion as the address carries it: its Data Dragon id (null for none), its haste and, where one was chosen, the role its builds show. */
export interface AddressChampion {
  id: string | null;
  haste: number;
  role?: Role | null;
}

/** The page's own parts after both champions: the builds' category and the workspace's section. */
export interface AddressPage {
  /** The builds' category (both columns'). */
  build?: GlobalCategory | null;
  /** Summoner's Rift's rank group (both columns'); null for All ranks. */
  rank?: RankGroup | null;
  /** The one-screen workspace's section (intel-sections.tsx: "abilities", "builds"), null for the page's first. */
  section?: string | null;
}

/**
 * Champion Intel's address for one champion, or two side by side: champion, haste and role for
 * the first, champion2, haste2 and role2 for the second, then the page's builds category and
 * section. A second champion with no first is written as the first; a haste of 0, a role not chosen
 * and Summoner's Rift are left out.
 */
export function intelHref(first: AddressChampion | null, second?: AddressChampion | null, page: AddressPage = {}): string {
  const q = new URLSearchParams();
  const both = [first, second ?? null].filter((c): c is AddressChampion => !!c && (!!c.id || clampHaste(c.haste) > 0));
  const [a, b] = both[0]?.id || !both[1] ? [both[0], both[1]] : [both[1], both[0]];
  if (a?.id) q.set("champion", a.id);
  if (a && clampHaste(a.haste) > 0) q.set("haste", String(clampHaste(a.haste)));
  if (a?.id && a.role) q.set("role", a.role);
  if (b?.id) {
    q.set("champion2", b.id);
    if (clampHaste(b.haste) > 0) q.set("haste2", String(clampHaste(b.haste)));
    if (b.role) q.set("role2", b.role);
  }
  if (a?.id) {
    if (page.build && page.build !== DEFAULT_GLOBAL_CATEGORY) q.set("build", page.build);
    if (page.rank) q.set("rank", page.rank);
    // The desktop workspace's section (none for the first): a link and a reload open on it; the flow stacks every section and ignores it.
    if (page.section) q.set("section", page.section);
  }
  const query = q.toString();
  return query ? `${LOOKUP_PATH}?${query}` : LOOKUP_PATH;
}

/** Two champions exchanged: the second becomes the first, each with its own haste (Compare's Swap); the builds' category and rank group and the section stay. */
export function swappedHref(first: AddressChampion, second: AddressChampion, page: AddressPage = {}): string {
  return intelHref(second, first, page);
}

/**
 * Two champions less one (Compare's ✕ on either column): removing the second leaves the first;
 * removing the first makes the second the first, its haste with it. The builds' category and the
 * section stay.
 */
export function withoutHref(first: AddressChampion, second: AddressChampion, removed: 0 | 1, page: AddressPage = {}): string {
  return intelHref(removed === 0 ? second : first, null, { build: page.build, rank: page.rank, section: page.section });
}

/** One value of a parameter: the first of a repeated one, trimmed; "" for none. */
function one(v: string | string[] | undefined): string {
  const s = typeof v === "string" ? v : Array.isArray(v) && typeof v[0] === "string" ? v[0] : "";
  return s.trim();
}

/** The first value of a parameter, trimmed, or undefined: what the page hands the server as a champion's name. */
export function paramOf(v: string | string[] | undefined): string | undefined {
  return one(v) || undefined;
}

/** A role as the address gives it ("SUPPORT", in any case), or null for none or anything else. */
export function roleFromAddress(v: string | string[] | undefined): Role | null {
  const s = one(v).toUpperCase();
  return isRole(s) ? s : null;
}

/** The builds' category as the address gives it ("arena", "aram", "mayhem", in any case), or Summoner's Rift for none or anything else. */
export function buildFromAddress(v: string | string[] | undefined): GlobalCategory {
  return globalCategoryFromParam(one(v).toLowerCase());
}

/** Summoner's Rift's rank group as the address gives it ("gold-platinum", in any case), or null (All ranks) for none or anything else. */
export function rankFromAddress(v: string | string[] | undefined): RankGroup | null {
  return rankGroupFromParam(one(v).toLowerCase());
}

/** A haste as the address gives it, for the page: whole and from 0 to HASTE_MAX, else 0 (an unreadable value names none). */
export function hasteFromAddress(v: string | string[] | undefined): number {
  return clampHaste(one(v));
}

/**
 * Where Matchup Intel's old address leads (/resources/matchups with any of its parameters: role,
 * champion, vs, ally, vs2, ability): Champion Intel's Compare, the two champions' abilities and
 * builds and runes side by side (Champion Intel is a lookup of abilities and builds only since
 * 1 Dec 2026, the owner's request). Your champion (`champion`) and the enemy (`vs`) become the two
 * champions, and the old lane (`role`) is dropped: /resources/matchups?role=top&champion=Riven&
 * vs=Mordekaiser leads to /lookup?champion=Riven&champion2=Mordekaiser. One of the two alone is
 * carried alone; with neither, the bot lane's other enemy (`vs2`), else your duo partner (`ally`),
 * alone: the old two-against-two has no place in the new page. The page checks each name against
 * the roster and drops one it does not know; a value that cannot be a champion's id or name (too
 * long) is left out here, and an ability's details are dropped.
 */
export function legacyMatchupRedirect(sp: Record<string, string | string[] | undefined>): string {
  const named = (key: string) => {
    const v = one(sp[key]);
    return v && v.length <= MAX_PARAM ? v : null;
  };
  const champion = named("champion");
  const vs = named("vs");
  if (champion && vs) return intelHref({ id: champion, haste: 0 }, { id: vs, haste: 0 });
  const alone = vs ?? champion ?? named("vs2") ?? named("ally");
  return alone ? lookupHref(alone) : LOOKUP_PATH;
}
