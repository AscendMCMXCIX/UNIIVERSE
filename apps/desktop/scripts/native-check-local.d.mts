/** Types of scripts/native-check-local.mjs, for its unit test and the type check. */
import type { readdirSync, rmSync } from "node:fs";
import type { RecordedRequest } from "./local-server.mjs";

export declare const SERVER_MODES: readonly ["synthetic", "local"];
export declare function serverMode(argv: readonly string[]): "synthetic" | "local";
export declare const LOCAL_STEPS: readonly ["A", "B"];
export declare function localStep(argv: readonly string[], server: "synthetic" | "local"): "A" | "B" | null;
export declare const LOCAL_CHECKS: Readonly<Record<string, Readonly<{ name: string; step: "A" | "B" }>>>;
export declare function localChecksOf(step: "A" | "B"): string[];

export declare function namesIdentifier(target: unknown, identifier: string): boolean;
export declare function namesHost(target: unknown, host: string): boolean;
export declare function processesNaming(lines: ReadonlyArray<string | null | undefined>, paths: readonly string[], options: { windows: boolean }): number;

export declare function dataFolderProblem(folder: string, where: { windows: boolean; localAppData: string; identifier: string; scratch: string }): string | null;
export declare function resetRefusal(seen: { ci: boolean; first: boolean; folderThere: boolean; credentials: number }): string | null;

/** The platform's side of a reset (native-check.mjs gives Windows' and Linux's). */
export interface ResetOperations {
  /** How many of the app's processes run (matched on its program and data folder in their command lines). */
  processes(): Promise<number>;
  /** Ends them, and every process they started. */
  endProcesses(): Promise<void>;
  /** Whether the app's data folder is there (in the disk pass: whether anything but a volume's own folders is in it). */
  folderThere(): boolean;
  /** Removes the app's data folder (in the disk pass: empties it). */
  clearFolder(): Promise<void>;
  /** How many credentials name the build's identifier. */
  credentials(): Promise<number>;
  /** Deletes them; how many were deleted. */
  deleteCredentials(): Promise<number>;
  /** Clears auth_failures: the rows cleared, and the rows left. */
  clearAuthFailures(): Promise<{ cleared: number; left: number }>;
}
export interface ResetResult {
  ok: boolean;
  refused: string | null;
  processes: { before: number; after: number } | null;
  folder: { before: boolean; after: boolean } | null;
  credentials: { before: number; deleted: number; after: number } | null;
  authFailures: { cleared: number; left: number } | null;
}
export declare function reset(ops: ResetOperations, options: { ci: boolean; first: boolean; keepAuthFailures?: boolean }): Promise<ResetResult>;
export declare function describeReset(result: ResetResult): string;
export declare const MOUNT_KEEPS: readonly string[];
export declare const LAUNCH_TEMP: "tmp";
export declare function emptyFolder(folder: string, options?: { temp?: string | null; fs?: { readdirSync: typeof readdirSync; rmSync: typeof rmSync } }): { removed: number; kept: number; failed: number };

export declare function diskPassState(text: string, where: { localAppData: string; identifier: string }): { letter: string; mount: string; temp: string };
export interface GateReading {
  copy: "disk" | "memory";
  reason: string | null;
  drive: string | null;
  volumes: number;
  confirmedVolumes: number;
  full: boolean;
  modulePath: boolean;
}
export declare function gateReading(line: string): GateReading | null;
export declare function folderHolds(folder: string, options?: { temp?: string | null; fs?: { readdirSync: (path: string) => string[] } }): boolean;
export declare function describeReading(reading: GateReading): string;
export declare function diskOnVerdict(reading: GateReading | null): { pass: boolean; detail: string };
export declare function diskOffVerdict(seen: {
  removed: { ok: boolean; note: string };
  off: GateReading | null;
  added: { ok: boolean; note: string };
  on: GateReading | null;
}): { pass: boolean; detail: string };

/** What a reset clears, as the machine reads it. */
export interface MachineState {
  processes: number;
  folder: boolean;
  credentials: number;
  authFailures: number;
}
/** The local harness a check runs through (native-check.mjs). */
export interface LocalContext {
  reset(): Promise<ResetResult>;
  state(): Promise<MachineState>;
  /** Starts the app (on Windows attached, K8), its page ready. */
  start(): Promise<void>;
  /** Opens /login: where the page went and its heading, or why it cannot render here, or null when nothing came. */
  login(): Promise<{ path: string; heading: string | null } | { skip: string } | null>;
  /** A sign-in with a synthetic member's username and a wrong password: the status the page got, and whether the app is signed in after it. */
  signInRefused(): Promise<{ status: number | null; signedIn: boolean | null }>;
  /** Every request the recording proxy has recorded so far. */
  requests(): RecordedRequest[];
  /** Plants a credential naming the identifier and host, and a row of auth_failures. */
  plant(): Promise<void>;
  /** Ends the app's session as a member ends it. */
  end(): Promise<void>;
}
/** LM0's web view, as openLogin reads it. */
export interface LoginPage {
  /** Whether the web view has an origin-private file system. */
  opfs(): Promise<boolean>;
  /** Opens `path` of the app's origin in the session's window: a new document. */
  open(path: string): Promise<void>;
  /** Where the page is, and its first heading; it may throw while a document loads. */
  read(): Promise<{ path: string; heading: string | null } | null>;
  sleep(ms: number): Promise<void>;
  /** The clock (Date.now when left out). */
  now?(): number;
}
export declare function openLogin(page: LoginPage, options?: { within?: number; every?: number }): Promise<{ path: string; heading: string | null } | { skip: string } | null>;
export declare function lm0(context: LocalContext): Promise<{ status: "pass" | "fail" | "skip"; detail: string }>;
/** LM19's harness (native-check.mjs, local mode, on Windows). */
export interface Lm19Context {
  reset(): Promise<ResetResult>;
  /** A launch with WEBVIEW2_USER_DATA_FOLDER at a folder of the check's own, its session attached at the DevTools port under that folder: whether it attached, and why not. */
  startElsewhere(): Promise<{ attached: boolean; why: string | null }>;
  /** Starts the app attached on its own folder (K8), its page ready. */
  start(): Promise<void>;
  /** Whether the attached launch's web view runs on the folder web-folder.json names: its EBWebView there. */
  ownFolder(): boolean;
  /** A sign-in with the normal member's password: the status the page got, or the kind of the error it was refused with. */
  signIn(): Promise<{ status: number | null; kind: string | null }>;
  /** Every request the recording proxy has recorded so far. */
  requests(): RecordedRequest[];
  /** Ends the app's session as a member ends it, and removes a launch's own web view folder. */
  end(): Promise<void>;
}
export declare function lm19(context: Lm19Context): Promise<{ status: "pass" | "fail"; detail: string }>;
