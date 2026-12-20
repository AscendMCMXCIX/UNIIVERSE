/** Types of scripts/native-check-attach.mjs, for its unit test. */
export declare const PORT_FILE: string;
export declare const BROWSER_FOLDER: string;
export declare const WEB_FOLDER_STATE: string;
export declare const WEB_ROOT: string;
export declare const STATE_AT_MOST: number;
export declare const PORT_FILE_WITHIN: number;
export declare const ATTACH_WITHIN: number;
export declare const CDP_WITHIN: number;
export declare const PROBE_WITHIN: number;
export declare const POLL_EVERY: number;
/** Where the app's web view runs, as folderInUse found it. */
export type FolderInUse = { folder: string; from: "top-level" | "web-folder.json" } | { folder: null; why: string };
export declare function parsePortFile(text: string): { port: number; browser: string } | null;
export declare function attachCapabilities(port: number): { capabilities: { alwaysMatch: { browserName: "webview2"; "ms:edgeOptions": { debuggerAddress: string } } } };
export declare function attachEnvironment(env: Record<string, string | undefined>, proxy: string): Record<string, string | undefined>;
export declare function readText(path: string): string | null;
export declare function webFolderState(text: string): { folder: string; newer: boolean } | { folder: null; why: string };
export declare function ownerTag(userId: string): string;
export declare function claimedState(text: string, tag: string): string | null;
export declare function folderInUse(appFolder: string, read?: (path: string) => string | null): FolderInUse;
export declare function describeFolder(found: { from: "top-level" | "web-folder.json" }): string;
export declare function sameWindowsFolder(a: string, b: string): boolean;
export declare function withoutPaths(text: string): string;
export declare function browserOf(port: number, options?: { fetch?: typeof fetch; within?: number }): Promise<string | null>;
export declare function waitForPort(options: {
  where: () => FolderInUse;
  read?: (path: string) => string | null;
  browserAt?: (port: number) => Promise<string | null>;
  previous?: string | null;
  gone?: () => boolean | Promise<boolean>;
  within?: number;
  every?: number;
}): Promise<{ ok: true; port: number; browser: string; folder: string; from: "top-level" | "web-folder.json"; ms: number } | { ok: false; why: string; ms: number }>;
export declare function pageTarget(targets: unknown, where: { port: number; origin: string }): { socket: string } | null;
export declare function cdpEvaluate(port: number, expression: string, options: { origin: string; within?: number; fetch?: typeof fetch; WebSocket?: typeof WebSocket }): Promise<unknown>;
/** A renderer crash of the app's page over the DevTools protocol (LM24): whether it crashed, and why not. Never throws. */
export declare function cdpCrashPage(port: number, options: { origin: string; within?: number; fetch?: typeof fetch; WebSocket?: typeof WebSocket }): Promise<{ crashed: boolean; why: string | null }>;
export declare function retryUntil<T>(
  attempt: () => T | Promise<T>,
  accept: (value: T) => true | string,
  options: { within: number; every?: number },
): Promise<{ ok: true; value: T; ms: number } | { ok: false; why: string; ms: number }>;
