/** Types for scripts/multikill-facts.mjs (the live check is plain JavaScript run by node). */
export interface MultikillRowRead {
  status: string | null;
  place: number | null;
  score: number | null;
  shown: string | null;
  /** Penta, quadra, triple, double. */
  counts: number[];
  /** The table's kind cells as drawn, penta to double (null where a cell is missing). */
  cells: Array<number | null>;
  /** Whether each kind's cell is drawn (has a width), penta to double: all four on the desktop's and the tablet's table. */
  drawn?: boolean[];
  /** The multikills made (the row's data), and its cell as drawn. */
  made: number | null;
  madeCell: number | null;
  /** The average (the row's data), and its cell as drawn. */
  average: number | null;
  averageCell: number | null;
  /**
   * The average's parts, per position ("ALL" for games with no position): its games and, with the champion rates, their rates added up
   * in thousandths (rate null); on role rates alone the role's rate (thousandths: games × the rate in thousandths).
   */
  parts?: Array<{ role: string | null; games: number | null; rate: number | null; thousandths?: number | null }>;
  counted: number | null;
  /** The games column as drawn. */
  games: number | null;
  /** Riot's counters: double, triple, quadra, penta. */
  riot?: number[];
  leader: boolean;
  crown: boolean;
  /** The role icon's accessible name says the most-played position, a split or an unknown role. */
  roleNamed: boolean;
  scoreButton: boolean;
  height: number;
}
export interface MultikillBoardRead {
  present: boolean;
  rows?: MultikillRowRead[];
  heads?: string[] | null;
  /** The line under the heading, as drawn. */
  basisLine?: string;
  /** What each game is held to, as the board states it: "champion" (the stored champion rates) or "role" (they could not be read). */
  basis?: string | null;
  explained?: boolean;
  /** The legend's parts as drawn. */
  legend?: string[];
  /** The cushion the board states as data. */
  cushion?: number | null;
  rule?: string | null;
  empty?: boolean;
  folds?: number;
  /** Elements in main that scroll inside themselves. */
  scrollers?: number;
}
export interface MultikillBreakdownRead {
  present: boolean;
  score?: number | null;
  calc?: { made: number | null; average: number | null; cushion: number | null; score: number | null } | null;
  /** The first line's multikills made, and each kind's count. */
  made?: number | null;
  kinds?: Array<number | null>;
  /** The average's lines, a position each: its games, its rate a game and its figure (with its decimals), and their total. */
  lines?: Array<{ games: number | null; rate: number | null; average: number | null; digits: number }>;
  total?: number | null;
  /** "champion" or "role", as the breakdown states it. */
  basis?: string | null;
  luck?: boolean;
  rule?: boolean;
  scrolls?: number;
  /** Words of the retired score (points, typical results). */
  retired?: boolean;
}
export interface BreakdownFocusRead {
  open: boolean;
  /** The focus on the first row's Score. */
  onTrigger: boolean;
  /** The focus on something after the Score in the page's order. */
  afterTrigger: boolean;
}
export interface Verdict {
  name: string;
  status: "PASS" | "FAIL" | "WARN";
  detail: unknown;
}
export const MULTIKILL_CUSHION: number;
export const MULTIKILL_ROLE_RATES: Record<"TOP" | "JUNGLE" | "MID" | "ADC" | "SUPPORT" | "ALL", number>;
export const MULTIKILL_ROLE_LABEL: string;
export function roleLabelNamed(label: string | null | undefined): boolean;
export function readMultikillBoard(rolePattern: string): MultikillBoardRead;
export function readMultikillBreakdown(): MultikillBreakdownRead;
export function readBreakdownFocus(): BreakdownFocusRead;
export const MULTIKILL_BASIS: { champion: string; role: string };
export const MULTIKILL_LEGEND_PARTS: { champion: string[]; role: string[] };
export const MULTIKILL_HEADS: string[][];
export function eventsOf(riot: number[], rule: "nested" | "separate"): number[];
export function scoreFrom(calc: { made: number; average: number; cushion: number }): number;
export function averageFrom(parts: Array<{ games: number; rate: number | null; thousandths?: number | null }>): number;
export function multikillVerdicts(input: { kind: string; read: MultikillBoardRead }): Verdict[];
export function breakdownVerdicts(input: { kind: string; read: MultikillBreakdownRead; row: { score: number | null; made: number | null; average: number | null } | null | undefined }): Verdict[];
export function breakdownKeyboardVerdicts(input: { kind: string; forward: BreakdownFocusRead | null; back: BreakdownFocusRead | null }): Verdict[];
