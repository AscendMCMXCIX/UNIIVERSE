/** Types of scripts/run-sync-suites.mjs, for its unit tests and the type check. */
export declare const ROOT: string;
export declare const VITEST_BIN: string;
export declare const SYNC_SUITES: readonly string[];

export declare function presentSuites(suites?: readonly string[], root?: string): string[];
export declare function vitestLaunch(options: { filters: readonly string[]; report: string; env: Record<string, string | undefined>; root?: string; config?: string; bin?: string }): {
  command: string;
  args: string[];
  options: { cwd: string; env: Record<string, string | undefined>; stdio: ["ignore", "ignore", "ignore"]; windowsHide: true };
};

/**
 * One listed entry that exists, as vitest's report has it: its files run, their tests, the failed and
 * the skipped ones (each that did not run), its files with an error of their own, and its idle files,
 * in which no test ran. It passed only when it ran, with no failed test, error or idle file (RV-A-1).
 */
export interface SuiteOutcome {
  suite: string;
  files: number;
  tests: number;
  failed: number;
  skipped: number;
  errors: number;
  idle: number;
  passed: boolean;
}
export declare function suiteOutcomes(report: unknown, present: readonly string[], root?: string): SuiteOutcome[];
export declare function reportLines(options: { where: string; listed: number; outcomes: readonly SuiteOutcome[]; reported: boolean; code?: number | null }): string[];
export declare function exitCodeOf(code: number | null, outcomes: readonly SuiteOutcome[]): number;

export declare function versionText(value: unknown): string | null;
export declare function serverVersion(databaseUrl: string): Promise<string | null>;
export declare function runSuites(options: {
  where: string;
  suites?: readonly string[];
  root?: string;
  config?: string;
  env?: Record<string, string | undefined>;
  print?: (line: string) => void;
}): Promise<number>;
export declare function main(env?: Record<string, string | undefined>, print?: (line: string) => void): Promise<number>;
