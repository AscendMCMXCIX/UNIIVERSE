/** Types of scripts/package-check-verdict.mjs, for its unit test. */
export interface CheckResult {
  name: string;
  outcome: "pass" | "fail" | "inconclusive" | "skip" | string;
  after?: "design" | "inconclusive" | "failure" | string;
  detail?: string;
}
export interface Verdict {
  code: 0 | 1 | 2;
  word: "passed" | "failed" | "inconclusive";
  passed: number;
  failed: number;
  inconclusive: number;
  skipped: number;
}
export declare const EXIT: Readonly<{ passed: 0; failed: 1; inconclusive: 2 }>;
export declare function verdict(results: CheckResult[], expected: number, stopped?: boolean): Verdict;
export declare function anonymize(text: unknown, names?: { machines?: unknown[]; accounts?: unknown[] }): string;
export declare function actionAnswer(stdout: unknown, print: (line: string) => void, names?: { machines?: unknown[]; accounts?: unknown[] }): string | undefined;
export declare function commandMessage(text: unknown): string;
export declare function summaryCell(text: unknown): string;
/** A reading of PGlite's store inside the package (package-check.mjs: readCopy). */
export interface StoreReading {
  copy: boolean;
  state: boolean;
  names: string[];
  error?: string;
}
/** A reading once the count settled or its time ran out (settle). */
export interface SettledStore extends StoreReading {
  counts: number[];
  settled: boolean;
  seconds: number;
}
export interface Outcome {
  outcome: "pass" | "fail" | "inconclusive";
  detail: string;
}
export declare const POOL: Readonly<{ initial: number; maintained: number }>;
export declare function settle<T extends StoreReading>(
  read: () => Promise<T>,
  options: { every?: number; limit?: number; sleep: (ms: number) => Promise<void>; now?: () => number },
): Promise<T & { counts: number[]; settled: boolean; seconds: number }>;
export declare function storeVerdict(store: SettledStore, wrote: { ok: boolean; value?: unknown; error?: string }): Outcome;
export declare function restartPool(before: { names: string[] }, after: SettledStore): Outcome;
