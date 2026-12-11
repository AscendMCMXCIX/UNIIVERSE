/** Types of scripts/build-shells.mjs, for its unit test and the native check's modes. */
export declare const SHELLS: Readonly<{
  release: Readonly<{ binary: string; config: null }>;
  test: Readonly<{ binary: string; config: string }>;
}>;
export declare function shellBinary(mode: "release" | "test", windows: boolean): string;
export type Step = { kind: "tauri"; what: string; args: string[] } | { kind: "copy"; what: string; from: string; to: string };
export declare function shellSteps(options: { root: string; windows: boolean; webdriverConfig?: string | null }): Step[];
