/*
  What the start keeps in the member's web folder's local storage (8s), and nothing else: native
  gives each member session its own WebView2 folder and deletes it whole at sign-out (PLAN-phase8 K1,
  local-protection.md), so both go with it.
    - The notice's marker (K7; D4 #1, row 13): the encryption notice was shown in this folder. Read
      and written in a Disk start only: in Memory the notice is not shown.
    - The route pattern (ADR 0022 decision 1; 8s's frame): the pattern of the page the start opened
      (`/players/[id]`, never an id or a query), which index.html's frame script reads at the next
      start to draw that page's outline. In Memory it stays in this module, never in web storage, so
      a start there shows the neutral outline.
  The store is "memory" until the start says otherwise (setFolderMode): nothing is written before
  the status has given the disk, and a Memory start removes the pattern an earlier Disk start kept.
*/
import type { CopyMode } from "./copy-store";

/** The keys, which index.html's frame script reads too (frame.test.ts holds them equal). */
export const NOTICE_KEY = "uniiverse:encryption-notice";
export const PATTERN_KEY = "uniiverse:route-pattern";

let mode: CopyMode = "memory";
let patternInMemory: string | null = null;

/**
 * The status's mode, once the start has read it. In Memory, a pattern an earlier Disk start kept is
 * removed: the next start's frame then shows the neutral outline, as ADR 0022 decision 1 has it for a
 * PC whose drive is not confirmed encrypted.
 */
export function setFolderMode(next: CopyMode): void {
  mode = next;
  if (mode === "disk") return;
  try {
    localStorage.removeItem(PATTERN_KEY);
  } catch {
    // A refused storage holds nothing this start could remove.
  }
}

/** Whether the encryption notice was shown in this web folder. */
export function noticeShown(): boolean {
  try {
    return localStorage.getItem(NOTICE_KEY) === "shown";
  } catch {
    return false;
  }
}

/** The notice was shown and the member chose Continue: kept in a Disk start only. */
export function markNoticeShown(): void {
  if (mode !== "disk") return;
  localStorage.setItem(NOTICE_KEY, "shown");
}

/** Keeps the pattern of the page the start opened: in the web folder on a Disk start, in this module in Memory. */
export function keepRoutePattern(pattern: string): void {
  if (mode !== "disk") {
    patternInMemory = pattern;
    return;
  }
  try {
    localStorage.setItem(PATTERN_KEY, pattern);
  } catch {
    // A full or refused storage loses the outline only: the next start shows the neutral one.
  }
}

/** The pattern kept in this module, in Memory. */
export function routePatternInMemory(): string | null {
  return patternInMemory;
}
