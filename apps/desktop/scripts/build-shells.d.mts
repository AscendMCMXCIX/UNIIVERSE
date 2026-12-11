/** Types of scripts/build-shells.mjs, for its unit test and the native check's modes. */
import type { spawnSync } from "node:child_process";

export declare const SHELLS: Readonly<{
  release: Readonly<{ binary: string; config: null }>;
  test: Readonly<{ binary: string; config: string }>;
}>;
export declare function shellBinary(mode: "release" | "test", windows: boolean): string;
export declare function targetDirectory(tauriDir: string, run?: typeof spawnSync): string;
export type Step = { kind: "tauri"; what: string; args: string[] } | { kind: "move"; what: string; from: string; to: string };
export declare function shellSteps(options: { root: string; windows: boolean; targetDir: string; webdriverConfig?: string | null }): Step[];
export declare function runShellSteps(
  steps: readonly Step[],
  options: { tauri: (args: string[]) => number; note?: string; log?: (line: string) => void; error?: (line: string) => void },
): number;
