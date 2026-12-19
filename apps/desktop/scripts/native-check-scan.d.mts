/** Types of scripts/native-check-scan.mjs, for its unit test and the native check's modules. */
export declare const ENCODINGS: readonly ["utf8", "utf16le", "percent", "base64url"];
export type Encoding = (typeof ENCODINGS)[number];
export declare const MARKER_LENGTH: number;
export declare function newMarker(kind: string, random?: (size: number) => Buffer): string;
export declare function encodedForms(text: string): { encoding: Encoding; bytes: Buffer }[];
/** A folder to scan, the words that name it in the output, and for %TEMP% the time before which a file is left out. */
export interface Place {
  path: string;
  place: string;
  newerThan?: number;
}
/** A marker: its name, which the output may print, and its text, which it never prints. */
export interface Marker {
  name: string;
  text: string;
}
export interface Found {
  marker: string;
  encoding: string;
  place: string;
  files: number;
}
export interface MarkerScan {
  files: number;
  older: number;
  unreadable: number;
  codes: Record<string, number>;
  holding: number;
  found: Found[];
  byMarker: Record<string, number>;
  markers: number;
}
export type ScanFileSystem = Pick<typeof import("node:fs"), "lstatSync" | "readdirSync" | "openSync" | "readSync" | "closeSync">;
export declare function scanForMarkers(places: readonly Place[], markers: readonly Marker[], options?: { fs?: ScanFileSystem }): MarkerScan;
export declare function describeScan(scan: MarkerScan): string;
