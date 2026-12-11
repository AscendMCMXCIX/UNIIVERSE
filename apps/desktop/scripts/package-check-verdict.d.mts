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
