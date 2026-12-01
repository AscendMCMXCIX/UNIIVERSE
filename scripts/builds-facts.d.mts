/** Types for scripts/builds-facts.mjs (the live check is plain JavaScript run by node). */
export interface BuildsOptionRead {
  share: number | null;
  games: number | null;
  /** The choice's own effective games (its win rate's gate besides its shown games); absent on a page before 30 Nov 2026. */
  sampleGames?: number | null;
  win: number | null;
  shown: string;
  winText: string;
  winTip: string;
  pictures: number;
  words: string;
}

export interface BuildsPartRead {
  part: string;
  status: string;
  clear: boolean | null;
  total: number | null;
  mostCommon: boolean;
  close: boolean;
  top: number;
  options: BuildsOptionRead[];
}

export interface BuildsColumnRead {
  n: number;
  status: string | null;
  category: string | null;
  group: string | null;
  categories: Array<{ value: string | null; name: string; on: boolean }>;
  role: string | null;
  defaultRole: string | null;
  roles: Array<{ role: string; games: number; share: number }>;
  line: string;
  /** The window's current patch, public name (the source's data-current-patch). */
  currentPatch: string | null;
  sourceTip: string;
  sampleGames: number | null;
  roleGames: number | null;
  small: boolean | null;
  stateLine: string;
  state: string | null;
  noWin: string;
  /** ARAM's line (the Howling Abyss's ARAM only, never ARAM: Mayhem); "" elsewhere, and on a page before 1 Dec 2026. */
  aramOnly?: string;
  wins: number;
  top: number;
  parts: BuildsPartRead[];
  teamWords: boolean;
  identity: boolean;
  scrollers: number;
}

export interface BuildsRead {
  url: string;
  buildInAddress: string | null;
  queueInAddress: string | null;
  roleInAddress: string | null;
  loads: number;
  mark: boolean;
  columns: BuildsColumnRead[];
}

export interface Verdict {
  name: string;
  status: "PASS" | "FAIL" | "WARN";
  detail: unknown;
}

export type Collection = "on" | "off" | "demo" | null | undefined;

export const BUILD_RULES: { show: number; small: number; part: number; optionGames: number; optionShare: number; options: number; winGames: number };
export const CATEGORY_NAMES: Record<"rift" | "arena" | "aram" | "mayhem", string>;
export const SOURCE_LINE: RegExp;
export const NONE_LINE: RegExp;
export const FEW_LINE: RegExp;
export const MAYHEM_LINE: string;
export const ARENA_NO_WIN: string;
export const ARAM_ONLY_LINE: string;
export const TEAM_WORDS: RegExp;
export const POPULAR_CHAMPIONS: string[];
export const LOCAL_CHAMPIONS: string[];
export function buildsPath(champions: readonly string[], category?: "rift" | "arena" | "aram" | "mayhem"): string;
export function buildsPlan(collection: Collection, local: boolean): string[][];
export function readBuildsColumns(): BuildsRead;
export function partProblems(p: BuildsPartRead, winRates: boolean, rules?: typeof BUILD_RULES): string[];
export function sectionProblems(col: BuildsColumnRead, game: string | null, rules?: typeof BUILD_RULES): string[];
export function lineProblems(col: BuildsColumnRead): string[];
export const RIFT_GROUPS: string[];
export function withGroups(col: BuildsColumnRead, also?: BuildsRead[]): BuildsColumnRead;
export function buildsVerdicts(input: { kind: string; collection: Collection; at?: BuildsRead; groups?: BuildsRead[]; arena?: BuildsRead; aram?: BuildsRead; mayhem?: BuildsRead; back?: BuildsRead; tried?: BuildsRead[]; healthPatch?: string | null }): Verdict[];
