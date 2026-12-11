/** Types for scripts/one-screen-facts.mjs (the live check is plain JavaScript run by node). */
export type OneScreenPage = "leaderboards" | "profile";
export interface OneScreenBox {
  id: string;
  present: boolean;
  top?: number;
  bottom?: number;
}
export interface OneScreenFold {
  board: string;
  present: boolean;
  total?: number;
  shown?: number;
  button?: boolean;
  words?: string | null;
}
export interface OneScreenRead {
  window: number;
  width: number;
  height: number;
  /** The page's own bottom padding (#content's), in px: the room under the sections is measured above it (Release 19). Absent in older readings. */
  pad?: number;
  boxes: OneScreenBox[];
  folds: OneScreenFold[];
  /** Leaderboards only: words drawn across two lines (tiles: none since 25 Nov 2026, the tiles having gone). */
  words?: { broken: number; tiles: number; oneLine: number } | null;
  /** Leaderboards only: each board's room under its last line (its foot's), in px. */
  spare?: OneScreenSpare[];
  /** The page carries data-workspace (the one-screen workspace, 28 Nov 2026): the room is the workspace's rule. Absent in older readings. */
  workspace?: boolean;
  /** How many elements in #content scroll (a window over the page aside). */
  scrollers?: number;
  /** Each drawn paged card's room to spare, in px: its foot above the window's limit, or, its footer pinned to its foot, that footer less its lowest row. */
  margins?: number[];
  /** readHoles' reading, where the check took it (fit, don't fill: a warning for now). */
  holes?: string[];
}
export interface OneScreenSpare {
  board: string;
  present: boolean;
  rows?: number;
  /** The room between the board's last line (its foot, where it has one) and its end, in px. */
  spare?: number;
  /** The gap between the last row and the foot, in px; null without a foot. */
  footGap?: number | null;
  /** The rows have grown as far as they may: their list at its cap (3.5rem a row on average), or held taller by its content. */
  grown?: boolean;
  /** The board is in pages (its rows at their own height, whole rows a page). */
  paged?: boolean;
  /** In pages: the room between its last line and its pager's footer, in px. */
  room?: number;
  /** In pages: its tallest row's height, in px. */
  row?: number;
}
export interface OneScreenInput {
  sections: Array<[string, string]>;
  overviews: Array<[string, string, string]>;
  whole: { root: string; tiles: string | null } | null;
  fills: Array<[string, string, string | null]> | null;
}
export interface Verdict {
  name: string;
  status: "PASS" | "FAIL" | "WARN";
  detail: unknown;
}
export const ONE_SCREEN_SECTIONS: Record<OneScreenPage, Array<[string, string]>>;
export const FILL_ROW_MAX_REM: number;
export const FILL_SPARE_MAX: number;
/** The room the one-screen pages keep under their sections, above the page's bottom padding, in px (a warning under it). */
export const ROOM_MIN: number;
export function oneScreenInput(page: OneScreenPage): OneScreenInput;
export function readOneScreen(input: OneScreenInput): OneScreenRead;
export function showAllCounts(words: string | null | undefined): [number | null, number | null];
export function oneScreenVerdicts(input: { page: OneScreenPage; size: string; read: OneScreenRead }): Verdict[];

/** A workspace page's paged list as drawn: its `data-ws-region` name and figures (NaN where one is not drawn). */
export interface WorkspaceRegion {
  region: string;
  per: number;
  page: number;
  pages: number;
  total: number;
}
/** A workspace page's paged lists: each settled (drawn with its page size), and the settled ones' pages holding every row. */
export function workspaceRegionVerdicts(input: { kind: string; name: string; regions: WorkspaceRegion[] }): Verdict[];
/** The reasons a container may be taller than its content (data-ws-fill="<reason>"), each with its sentence. */
export const FILL_REASONS: Record<"equal-row" | "centred" | "canvas" | "docked-panel" | "panes", string>;
/** The empty band a card may hold before it is a hole, in rem. */
export const HOLE_REM: number;
export interface HolesInput {
  /** The least band reported, in rem (HOLE_REM). */
  holeRem?: number;
  /** The data-ws-fill reasons that exempt an element (the keys of FILL_REASONS). */
  reasons?: string[];
  /** The margin a paged list's page before its last may leave under its rows besides a row and the guard, in px. */
  margin?: number;
}
/** Each drawn card's, panel's and workspace window's largest empty band over holeRem ("div[test-id].a.b.c: 312px trailing"), and each unknown data-ws-fill reason. */
export function readHoles(input?: HolesInput): string[];
/** readHoles' input for the check's pages: HOLE_REM, the FILL_REASONS keys and the margin. */
export function holesInput(): Required<HolesInput>;
/** No card, panel or window holds an empty band over 3rem: PASS, or WARN with readHoles' findings (test ids, classes and px). */
export function holeVerdicts(input: { kind: string; holes: string[] }): Verdict[];
