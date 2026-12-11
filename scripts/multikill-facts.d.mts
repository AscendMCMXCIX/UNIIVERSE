/** Types for scripts/multikill-facts.mjs (its unit test, src/server/ops/live-check-multikills.test.ts). */
export interface MultikillRowRead {
  place: number | null;
  unplaced: string | null;
  status: string | null;
  /** Double, triple, quadra, penta and Total: the row's own figures. */
  counts: Array<number | null>;
  /** The same as drawn in its cells. */
  cells: Array<number | null>;
  cellsDrawn: boolean[];
  /** The kinds' labels drawn on a phone's second line. */
  labels: string[];
  games: number | null;
  counted: number | null;
  gamesShown: boolean;
  rate: number | null;
  performance: number | null;
  comparison: string | null;
  figureKind: string | null;
  figureReason: string | null;
  figureText: string | null;
  figureValue: number | null;
  reasonText: string | null;
  linked: boolean;
  opener: boolean;
  height: number;
  twoLines: boolean;
}
export interface MultikillHeadRead {
  col: string | null;
  sort: string | null;
  button: boolean;
  shown: string | null;
}
export interface MultikillBoardRead {
  present: boolean;
  mode?: string | null;
  sort?: string | null;
  comparison?: string | null;
  rule?: string | null;
  line?: string;
  modes?: Array<{ value: string | null; name: string; checked: boolean }>;
  heads?: MultikillHeadRead[];
  rows?: MultikillRowRead[];
  multipliers?: boolean;
  tips?: number;
  peeks?: number;
  publicPage?: boolean;
  empty?: boolean;
}
export interface Verdict {
  name: string;
  status: "PASS" | "FAIL" | "WARN";
  detail: unknown;
}
export const MULTIKILL_COLUMNS: Record<"double" | "triple" | "quadra" | "penta" | "total", string>;
export const MULTIKILL_MODE_NAMES: Record<"performance" | "total" | "rate", string>;
export const MULTIKILL_NO_COMPARISON: string;
export const MULTIKILL_REASONS: RegExp[];
export function readMultikillBoard(): MultikillBoardRead;
export function shownFigure(v: number): number;
export function multikillVerdicts(input: { kind: string; read: MultikillBoardRead | null | undefined }): Verdict[];
