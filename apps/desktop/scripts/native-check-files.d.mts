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
/** A file or folder the scan could not read: its root's index, its path under that root, its kind, a file's size and the error's code. */
export interface Unread {
  root: number;
  path: string;
  kind: "file" | "folder" | null;
  size: number | null;
  code: string;
}
export interface Scan {
  holding: string[];
  files: number;
  unreadable: number;
  unread: Unread[];
}
/** The file system filesHolding reads: node:fs's own unless given. */
export type ScanFileSystem = Pick<typeof import("node:fs"), "lstatSync" | "readdirSync" | "openSync" | "readSync" | "closeSync">;
export declare function filesHolding(roots: readonly string[], needle: Uint8Array, fs?: ScanFileSystem): Scan;
export declare const HOLDER_KINDS: Readonly<{ entry: string; imageCache: string; webView: string; other: string }>;
export type HolderKind = keyof typeof HOLDER_KINDS;
export declare function holderKinds(holding: readonly string[], places: { entry: string; imageCache: string; webViews?: readonly string[] }, options?: { caseless?: boolean }): Record<HolderKind, number>;
export declare function listable(folder: string): boolean;
export declare function sweptFrom(folder: string, appFolder: string, options?: { caseless?: boolean }): boolean;
export declare const UNREAD_NAMED: number;
export declare function mightHold(entry: Unread, pictureLength: number): boolean;
export declare function describeHolders(
  scan: { holding: readonly string[]; files: number; unreadable: number; unread?: readonly Unread[] },
  kinds: Record<HolderKind, number>,
  about?: { pictureLength?: number; places?: readonly string[] },
): string;
export declare function pictureVerdict(
  scan: { scoped: boolean; holding: readonly string[]; unreadable: number; kinds: Record<HolderKind, number> },
  expected: { holders: "entry" | "none"; complete?: boolean },
): boolean;
export declare function pictureOnDisk(copy: unknown): boolean | null;
export declare function pictureKept(seen: {
  copy: unknown;
  sessions: readonly string[];
  sessionFolder: string;
  inSession: readonly string[];
  entryName: string;
  scan: { scoped: boolean; holding: readonly string[]; unreadable: number; kinds: Record<HolderKind, number> };
}): boolean;
export declare function foldersNamed(roots: readonly string[], name: string, options: { caseless: boolean }, fs?: Pick<typeof import("node:fs"), "readdirSync">): { found: number; unlisted: number };
export declare function nameOf(path: string): string;
export declare function fileError(error: unknown): string;
export declare function removeFiles(files: readonly string[], options?: { remove?: (file: string) => void; tries?: number; delay?: number }): Promise<{ name: string; code: string }[]>;
