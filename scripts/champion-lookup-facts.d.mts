/** Types for scripts/champion-lookup-facts.mjs (the live check is plain JavaScript run by node). */
export interface ChampionLookupRead {
  size: string;
  innerHeight: number;
  scrollHeight: number;
  heading: string;
  champion: string | null;
  name: string;
  source: string;
  slots: string;
  complete: number;
  haste: number;
  qKind: string | null;
  qBase: number[];
  qHasted: number[];
  qOpen: boolean;
  qDescription: number;
  passiveKind: string | null;
  passiveDash: string;
  passive: string;
  passiveHasted: boolean;
  rule: string;
  limit: string;
  range: string;
  mechanics: number;
  slotKeys: string;
  namesCut: number;
  lastBottom: number;
  hasteBottom: number;
  panels: number;
  sideBySide: boolean;
  rowsLevel: boolean;
  scrollers: number;
  timerWords: boolean;
  url: string;
  secondChampion: string | null;
  /** The first champion's builds section: "shown", "few", "none", "blocked", "unavailable", or null (none). */
  buildsStatus: string | null;
  /** The category shown ("rift", "arena", "aram", "mayhem"), the ones offered in order ("rift,arena,aram,mayhem"), and whether the address names one. */
  buildsCategory: string | null;
  buildsCategories: string;
  buildsAddressBuild: boolean;
  buildsLine: string;
  /** The builds' window's current patch, public name (the source's data-current-patch). */
  buildsCurrentPatch?: string | null;
  /** The one line where the section shows nothing. */
  buildsState: string;
  /** The retired team builds' words anywhere in the section. */
  buildsTeamWords: boolean;
  /** Each part: its status, its choices shown, the pictures drawn. */
  buildsParts: Array<{ part: string; status: string; options: number; pictures: number }>;
  /** Compare: the two builds slots level; null with fewer than two. */
  buildsLevel: boolean | null;
  buildsIdentity: boolean;
  /** Each row's range in the first column, and in the second ([] without one). */
  abilityRanges: AbilityRangeRead[];
  abilityRanges2: AbilityRangeRead[];
}

/** One row's range as the page shows it: the row's status, the item's kind (null: no item), Riot's numbers behind it, the ability's ranks, the numbers drawn and the words seen. */
export interface AbilityRangeRead {
  slot: string;
  status: string;
  kind: string | null;
  values: number[];
  ranks: number;
  shown: number[];
  text: string;
}

export interface ChampionWindowRead {
  open: boolean;
  /** Every champion the window holds (on a desktop window, its paged region's total). */
  shown: number;
  /** The portraits drawn (a page of them on a desktop window); absent in older reads. */
  drawn?: number;
  /** The paged region's page size, pages and page on a desktop window; null in the flow. */
  paged?: { per: number; pages: number; page: number } | null;
  counted: number;
  first: string | null;
  found: string;
}

export interface Verdict {
  name: string;
  status: "PASS" | "FAIL" | "WARN";
  detail: unknown;
}

export function readChampionLookup(): ChampionLookupRead;
export function readChampionWindow(): ChampionWindowRead;
export function hasted(base: number, haste: number): number;
export function rangeProblems(ranges: AbilityRangeRead[] | undefined): { wrong: string[]; shown: number; changed: number; self: number; none: number };
export function championLookupVerdicts(input: {
  kind: string;
  champion: string;
  at: ChampionLookupRead;
  wide: ChampionLookupRead;
  hastedRead: ChampionLookupRead;
  all: ChampionWindowRead;
  search: ChampionWindowRead;
  dual?: ChampionLookupRead;
  swapped?: ChampionLookupRead;
  removed?: ChampionLookupRead;
  /** The step of Compare, Swap and ✕ that did not finish; undefined: all finished. */
  stopped?: "compare" | "swap" | "remove";
  /** Matchup Intel's old address, landed: Compare with both champions and the lane (since 27 Nov 2026). */
  legacy: Pick<ChampionLookupRead, "url" | "champion" | "secondChampion" | "heading">;
  healthPatch?: string | null;
  /** /api/health's globalBuilds.collection ("on" or "off"; "demo" for a local run, whose demo counts show while it says off); undefined or null: not said. */
  healthGlobalBuilds?: string | null;
}): Verdict[];
