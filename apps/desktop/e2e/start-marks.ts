/*
  What e2e/copy-lifecycle.spec.ts holds a start's stage line to, kept apart from Playwright so that
  its rule is unit tested on the start's own timing (src/platform/start.test.ts).

  The start screen draws its line 1.5 s into the start, counted from the start's beginning even
  when the screen is made later (8s: the session's status and its check come first), unless the
  start has ended by then (start-screen.tsx: done() ends its timers). The start ends once the first
  page is prepared (src/platform/start.ts: marks.prepared, then screen.done()), not when the copy
  opens (marks.fetched): a start whose copy opens within 1.5 s still draws the line while its first
  page is prepared, as K6 wants (the window's first frame stays only until the line, a stop screen
  or the app). So only a start that ended before 1.5 s draws none. Its marks count from the start's
  own beginning, as the screen's timers do, and the rule judges only a start that ended 100 ms
  before 1.5 s or sooner.
*/

/** What the spec records of the start screen (watchStart): each element as it appears, with when (ms from the page's start). */
export interface SeenEntry {
  kind: string;
  detail: string | null;
  at: number;
}

/** The start's marks (__desktopBoot): ms from the start's beginning to the first page prepared, which ends the start. */
export interface StartMarks {
  prepared: number;
}

/** A start whose first page was prepared before this (ms from its beginning) ended before its screen could draw the line. */
export const QUICK_START_MS = 1400;

/** The stage lines a start drew that it must not have: all of them, for a start that ended before QUICK_START_MS; none otherwise. */
export function linesOfAQuickStart(marks: StartMarks, shown: readonly SeenEntry[]): SeenEntry[] {
  return marks.prepared < QUICK_START_MS ? shown.filter((entry) => entry.kind === "start-stage") : [];
}
