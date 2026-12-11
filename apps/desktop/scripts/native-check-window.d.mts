/** Types of scripts/native-check-window.mjs, for its unit test. */
/** What the check saw of the window's first appearance, in seconds of the process's life (null: never seen). */
export interface FirstAppearance {
  found: number | null;
  lastHidden: number | null;
  hiddenLooks: number;
  shown: number | null;
  exitCode?: number | null;
}
export interface Verdict {
  status: "pass" | "fail" | "skip";
  detail: string;
}
export declare const FALLBACK_SECONDS: number;
export declare const SHOWN_WITHIN: number;
export declare const HIDDEN_LOOKS: number;
export declare function notSeenYet(): FirstAppearance;
export declare function noteLook(seen: FirstAppearance, look: { at: number; window: "hidden" | "shown" | null; shownAt?: number }): boolean;
export declare function judgeFirstAppearance(first: FirstAppearance, options: { watchedFor: number; hiddenUnseenBecause?: string | null }): Verdict;
/** Where the page is, as the check reads it: its origin, its path, and the mark its document carries (null: none). */
export interface PageAt {
  origin: string;
  path: string;
  document: string | null;
}
export declare function pageStayed(home: PageAt, at: PageAt | null | undefined): boolean;
export declare function describeHandOff(opener: boolean, asked: number): string;
export declare const BACKUP_SUFFIX: string;
export declare const NONE_SUFFIX: string;
export declare function setAside(file: string): boolean;
export declare function putBack(file: string): "restored" | "removed" | null;
export declare function onInterrupt(
  signals: NodeJS.Signals[],
  cleanup: (signal: NodeJS.Signals) => unknown,
  options?: { exit?: (code: number) => void; log?: (text: string) => void },
): () => void;
