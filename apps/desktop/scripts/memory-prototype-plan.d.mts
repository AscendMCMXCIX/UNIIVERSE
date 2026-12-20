/** Types of scripts/memory-prototype-plan.mjs, for its unit test and scripts/make-scale-data.ts. */
export interface Counts {
  distinctGames: number;
  accountGames: number;
  accounts: number;
}
export declare const AUDIT: Readonly<{ accountGames: 4951; distinctGames: 3670; accounts: 11 }>;
export declare const LABEL: "local: synthetic data, no network, no cold start";
export type PictureKind = "avatar" | "banner" | "branding" | "ddragon" | "cdragon" | "other";
export declare function pictureKind(url: string): PictureKind | null;
export declare function gamePlan(counts: Counts): number[][];
export declare function pullPlan(options: { minutes: number; every: number; accounts: number }): { minute: number; account: number }[];
export interface Summary {
  n: number;
  median: number;
  p95: number;
  min: number;
  max: number;
}
export declare function summary(values: readonly number[]): Summary | null;
export declare function figure(name: string, value: number | null | undefined, unit: "ms" | "MB"): string;
export declare function ussBytes(rollup: string): number | null;
export declare function processKind(commandLine: string | null | undefined, name: string): string;
export declare function linuxTree(stats: readonly { pid: number; ppid: number }[], root: number): number[];
export declare function windowsAppMemory(
  processes: readonly { ProcessId: number; ParentProcessId: number; Created: string | null; Kind?: string }[],
  perf: readonly { IDProcess: number; WorkingSetPrivate: number | string; PrivateBytes?: number | string }[],
  shell: number,
): { processes: number; bytes: number; committed: number | null; unread: number; kinds: Record<string, number> };
