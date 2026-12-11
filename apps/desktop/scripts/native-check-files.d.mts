/** Types of scripts/native-check-files.mjs, for its unit test. */
export type ImageKind = "png" | "jpeg" | "gif" | "webp" | "svg";
export declare const IMAGE_CACHE: string;
export declare const IMAGE_LAYOUT: string;
export declare const ENTRY_HEADER: number;
export declare const IMAGE_KINDS: Readonly<Record<ImageKind, number>>;
export declare function digestHex(parts: readonly string[], chars: number): string;
export declare function imageKey(source: string, upstream: string): string;
export declare function imageSession(token: string): string;
export declare function imageEntryPath(cacheFolder: string, key: string, session?: string | null): string;
export declare function imageEntry(kind: ImageKind, body: Uint8Array, fetchedAt: number): Buffer;
export declare function png(width: number, height: number, rgb?: readonly [number, number, number]): Buffer;
export declare function userDirs(folder: string): string;
export interface Scan {
  holding: string[];
  files: number;
  unreadable: number;
}
export declare function filesHolding(roots: readonly string[], needle: Uint8Array): Scan;
export declare const HOLDER_KINDS: Readonly<{ entry: string; imageCache: string; webView: string; other: string }>;
export type HolderKind = keyof typeof HOLDER_KINDS;
export declare function holderKinds(holding: readonly string[], places: { entry: string; imageCache: string; webViews?: readonly string[] }, options?: { caseless?: boolean }): Record<HolderKind, number>;
export declare function listable(folder: string): boolean;
export declare function describeHolders(scan: { holding: readonly string[]; files: number; unreadable: number }, kinds: Record<HolderKind, number>): string;
export declare function nameOf(path: string): string;
export declare function fileError(error: unknown): string;
export declare function removeFiles(files: readonly string[], options?: { remove?: (file: string) => void; tries?: number; delay?: number }): Promise<{ name: string; code: string }[]>;
