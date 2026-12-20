/** Types of scripts/native-check-clock.mjs, for its unit test and the native check. */
export declare const CLOCK_VARIABLE: string;
export declare const PAGE_CLOCK: string;
export declare const ACK_SUFFIX: string;
export declare const STEP_TEMPORARY_SUFFIX: string;
export declare const ACK_WITHIN: number;
export declare const ACK_EVERY: number;
export declare const RENAME_TRIES: number;
export declare const RENAME_EVERY: number;
export declare function stepLine(step: number, totalMs: number): string;
export declare function ackFileOf(file: string): string;
export declare function writeStep(
  file: string,
  step: number,
  totalMs: number,
  io?: { write?: (path: string, text: string) => void; rename?: (from: string, to: string) => void; tries?: number; every?: number },
): Promise<void>;
export declare function readAck(path: string): number | null;
export declare function waitForAck(
  file: string,
  step: number,
  options?: { within?: number; every?: number; read?: (path: string) => number | null },
): Promise<{ ok: true; ms: number } | { ok: false; why: string; ms: number }>;
export declare function removeStepFiles(file: string): void;
/** The shell's half, for one launch. */
export type ShellClock = {
  readonly step: number;
  readonly total: number;
  advance(ms: number): Promise<{ step: number; total: number; ackMs: number }>;
  remove(): void;
};
export declare function shellClock(file: string, options?: { within?: number }): ShellClock;
/** The page clock's global. */
export type PageClockGlobal = { advance(ms: number): { offset: number; fired: number }; offset(): number; pending(): number };
export declare function installPageClock(scope: unknown, name: string, initialMs: number): PageClockGlobal;
export declare function pageClockScript(totalMs: number): string;
/** The page's half: a DevTools protocol session on the app's page. */
export type PageClock = {
  readonly total: number;
  install(totalMs: number): Promise<void>;
  advance(ms: number): Promise<{ offset: number; fired: number }>;
  /** The expression's value, as the page's JSON gives it: the caller names the shape it expects. */
  evaluate<T = unknown>(expression: string): Promise<T>;
  navigate(url: string): Promise<void>;
  reload(): Promise<void>;
  close(): void;
};
export declare function openPageClock(port: number, options: { origin: string; within?: number; fetch?: typeof fetch; WebSocket?: typeof WebSocket }): Promise<PageClock>;
export declare function advanceBoth(
  halves: { shell: { advance(ms: number): Promise<{ step: number; total: number; ackMs: number }> }; page: { advance(ms: number): Promise<{ offset: number; fired: number }> } },
  ms: number,
): Promise<{ step: number; total: number; ackMs: number; pageOffset: number; fired: number }>;
