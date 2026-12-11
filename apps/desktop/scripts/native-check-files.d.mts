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
