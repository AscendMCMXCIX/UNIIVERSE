/** Types of scripts/native-check-scan.mjs, for its unit test and the native check's modules. */
export declare const ENCODINGS: readonly ["utf8", "utf16le", "percent", "base64url"];
export type Encoding = (typeof ENCODINGS)[number];
export declare const MARKER_LENGTH: number;
export declare function newMarker(kind: string, random?: (size: number) => Buffer): string;
export declare function newLetterMarker(kind: string, random?: (size: number) => Buffer): string;
export declare function encodedForms(text: string): { encoding: Encoding; bytes: Buffer }[];
/** A folder to scan, the words that name it in the output, for %TEMP% the time before which a file is left out, and the folders under it never entered. */
export interface Place {
  path: string;
  place: string;
  newerThan?: number;
  except?: readonly string[];
}
/** A file that held a marker: its place's words, and its path under the place. */
export interface Holder {
  place: string;
  path: string;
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
  /** Whether the scan stopped at its deadline. */
  unfinished: boolean;
  /** With the option: the files that held each marker, by the marker's name. */
  holders?: Record<string, Holder[]>;
}
export type ScanFileSystem = Pick<typeof import("node:fs"), "lstatSync" | "readdirSync" | "openSync" | "readSync" | "closeSync">;
export declare function scanForMarkers(places: readonly Place[], markers: readonly Marker[], options?: { fs?: ScanFileSystem; holders?: boolean; caseless?: boolean; deadline?: number }): MarkerScan;
export declare function describeScan(scan: MarkerScan): string;
/** How long the scan after the app's exit reads again while something could not be read, in ms (RV-X-A7). */
export declare const AFTER_EXIT_READ_WITHIN: number;
/** The scan after the app's exit: made again, once a second, while it found no marker and something could not be read or its walk did not finish, for `within` ms at most (RV-X-A7). */
export declare function scanAfterExit(scan: () => MarkerScan, options?: { within?: number; now?: () => number; sleep?: (ms: number) => Promise<void> }): Promise<{ scan: MarkerScan; scans: number }>;

// ---- A desktop token's shape (LM4) ----
/** A desktop token's shape: d1. and 43 base64url characters. */
export declare const DESKTOP_TOKEN: RegExp;
/** The encodings ("utf8", "percent", "base64url") in which a text holds a token's shape; self-contained, so the window's document runs its source. */
export declare function tokenFormsInText(text: string): string[];
/** The encodings in which bytes hold a token's shape, "utf16le" among them, in ENCODINGS' order. */
export declare function tokenFormsInBytes(bytes: Buffer): string[];
export interface TokenFound {
  encoding: string;
  place: string;
  files: number;
}
export interface TokenScan {
  files: number;
  older: number;
  unreadable: number;
  codes: Record<string, number>;
  holding: number;
  found: TokenFound[];
  /** Whether the scan stopped at its deadline. */
  unfinished: boolean;
}
export declare function scanForTokens(places: readonly Place[], options?: { fs?: ScanFileSystem; caseless?: boolean; deadline?: number }): TokenScan;
export declare function describeTokenScan(scan: TokenScan): string;
