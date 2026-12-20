/** Types of scripts/native-check-local.mjs, for its unit test and the type check. */
import type { readdirSync, rmSync } from "node:fs";
import type { MemberKind, RecordedRequest } from "./local-server.mjs";
import type { TokenScan } from "./native-check-scan.mjs";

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
export declare const VOLUME_SYSTEM_FOLDER: "System Volume Information";
export declare const MOUNT_KEEPS: readonly string[];
export declare function appFolderPlace(folder: string, where: { mounted: boolean }): { place: string; path: string; except?: string[] };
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

// ---- 8ab: the disk pass's protection rows (LM23-LM28) and their calibration ----
/** An action of scripts/disk-pass.ps1 on the state's volumes. */
export type DiskPassAction = "RemovePath" | "AddPath" | "Suspend" | "Resume" | "MountSecond" | "UnmountSecond";
export interface DiskPassDone {
  ok: boolean;
  note: string;
}
/** session_status's protection fields (src-tauri/src/commands.rs, SessionStatus), as the rows read them. */
export interface ProtectionStatus {
  state: string | null;
  /** A blocked status's own reason (protection, dataFolder); null when not blocked. */
  blocked: string | null;
  copy: "disk" | "memory" | null;
  /** The drive's reason (off, suspended, ...): null when the reading confirmed, and in a blocked status. */
  reason: string | null;
  drive: string | null;
  changed: boolean;
  removed: boolean;
}
export declare function protectionOf(status: unknown): ProtectionStatus | null;
export declare function describeProtection(status: ProtectionStatus | null): string;
export declare const GUID_FORM_READS: boolean;
export type GateCase = "junction" | "temp" | "second";
export declare const LM28_CASES: ReadonlyArray<Readonly<{ name: GateCase; label: string; reason: string; drive: string | null }>>;
export declare const BROWSER_LOGGING: string;
export declare const STORE_MARKERS: readonly ["local", "sessionstore", "indexed", "cache"];
export declare const CRASH_SWITCH: string | null;
export declare const CRASH_GONE_WITHIN: number;
export declare const CRASH_SEEN_WITHIN: number;
export declare const CRASH_POLL_EVERY: number;
export declare const CRASH_STAYS_FOR: number;
export declare const CHANGED_WITHIN: number;
export declare const LINE_WITHIN: number;
export declare function plainText(text: string): string;
export declare const OLD_FOLDER_GONE_WITHIN: number;
export declare const STALE_AFTER: number;
export declare function savesOrPrints(items: readonly string[]): number;
export interface Launched {
  attached: boolean;
  why: string | null;
}
/** Where the start left the window: its path, its session screen (null for none), and whether the app's page opened. */
export interface Opened {
  path: string | null;
  screen: string | null;
  opened: boolean;
}
/** The markers a row wrote through the page: each store's, the session's (the member's display name, shown), and OPFS's two writes (the page's own; a document of the origin that runs none of the app's script): "written", or the error's name. */
export interface MarkersWritten {
  stores: Record<string, boolean>;
  name: boolean;
  opfsPage: string | null;
  opfsOutside: string | null;
}
/** What a row reads of the machine, while the app runs or once it has exited. */
export interface Observed {
  markers: { found: number; of: number; unreadable: number; said: string };
  pictures: { private: number; tmp: number };
  snapshot: boolean | null;
  logs: { files: number; flagged: boolean | null };
  userFiles: number;
  dumps: number;
}
export interface PageCrash {
  crashed: boolean;
  appeared: number | null;
  gone: number | null;
  inside: number;
  outside: number;
}
export interface ShellCrash {
  started: boolean;
  exited: boolean;
  files: number;
  marker: boolean;
}
/**
 * What markersIn found: how many of the markers it looked for, how many files or folders it could
 * not read, whether its walk stopped unfinished, and the scan in words. After the exit (folder null)
 * it reads again while something stays unread, 10 s at most (RV-X-A7).
 */
export interface MarkersIn {
  found: number;
  unreadable: number;
  unfinished: boolean;
  said: string;
}

export interface VolumeScan {
  found: number;
  files: number;
  unreadable: number;
  said: string;
}
/** What the page showed of the drive's protection after a Memory start (8u; encryption-gate.md §5.2, §5.3): LM25's account menu and panel (RV-E-B1). */
export interface ProtectionShown {
  /** The app's page, opened for the reading. */
  opened: Opened | null;
  /** Whether the panel showed before any click: it opens by itself only for off and decrypting (§5.3); null when not read. */
  before: boolean | null;
  /** Whether the account menu opened. */
  menu: boolean;
  /** The menu's Memory line (protection-line): its data-reason and its text; null when it is not in the menu. */
  line: { reason: string | null; text: string } | null;
  /** The panel the line opened (protection-panel): its data-reason, its data-removed, and its removed paragraph's text (protection-removed, null without one); null when none opened. */
  panel: { reason: string | null; removed: string | null; removedText: string | null } | null;
}
/** A change mid-session as the page showed it (8u; encryption-gate.md §5.4): LM26's lines (RV-E-B1). */
export interface ChangedShown {
  /** Whether the page's document was visible as the wait began: 8v's watch reads the status every 60 s only while it is; null when not read. */
  visible: boolean | null;
  /** The line under the page header (protection-changed): its data-change, its text, and how long after the wait began it showed; null when it did not within the wait. */
  header: { change: string | null; text: string; ms: number } | null;
  /** Whether the account menu opened. */
  menu: boolean;
  /** The menu's line (protection-menu-changed): its data-change and its text; null when it is not in the menu. */
  inMenu: { change: string | null; text: string } | null;
}
/** 8ab's rows' harness (native-check.mjs, local mode B, on Windows in the disk pass). */
export interface ProtectionContext {
  /** A reset (LocalContext's); the row's markers and its start time begin again. */
  reset(): Promise<ResetResult>;
  diskPass(action: DiskPassAction): Promise<DiskPassDone>;
  /** A launch attached (K8): these variables over the launches' (TEMP and TMP included); `keep` keeps the web view profile the last session left. */
  launch(options?: { variables?: Record<string, string>; keep?: boolean }): Promise<Launched>;
  status(): Promise<ProtectionStatus | null>;
  /** session_status read until `test` holds, `within` ms at most: the last status read, and when it held (null if never). */
  waitStatus(test: (status: ProtectionStatus) => boolean, within: number): Promise<{ status: ProtectionStatus | null; ms: number | null }>;
  /** A new synthetic member, its display name the row's session marker and a picture of its own, signed in through sign_in. */
  signIn(): Promise<{ status: number | null; kind: string | null }>;
  /** The app's page opened at its address, and the start settled. */
  openApp(): Promise<Opened | null>;
  /** Continue on the encryption notice, and the start settled after it. */
  continueNotice(): Promise<Opened | null>;
  writeMarkers(): Promise<MarkersWritten>;
  /** A marker written into the copy's own folder through the page, and whether the web folder's files hold it (the control). */
  markCopy(): Promise<{ written: boolean; found: boolean }>;
  /** The copy on disk: the web folder's File System folder; the copy's name at the origin-private file system's root (read only when `page`); the same files through the volume's drive letter. */
  copyOnDisk(options: { page: boolean }): Promise<{ fileSystem: boolean; copy: boolean | null; onVolume: boolean }>;
  /** The member's picture drawn in the page, a version not drawn before. */
  picture(): Promise<{ loaded: boolean; ms: number | null }>;
  pictureFiles(): Promise<{ private: number; tmp: number }>;
  hasSnapshot(): Promise<boolean | null>;
  /** `page`: how many of the keys the page received (its keydown, counted), when it could be read. */
  keys(): Promise<{ foreground: boolean; sent: number; dialogs: number; page?: number | null } | null>;
  /**
   * `requested`: whether the page received the menu's request (its contextmenu event), when it could be read; `by`: what read
   * the items (Active Accessibility, else UI Automation), when any was read.
   */
  menu(): Promise<{ foreground: boolean; opened: boolean; items: string[]; requested?: boolean | null; by?: "accessibility" | "automation" | null } | null>;
  /** web-folder.json claimed for the row's member once its app has ended, as 8p's sign-in will write it; `owned` when it already named an owner (the sign-in's claim), null when it could not be read. */
  claimFolder(): Promise<{ planted: boolean; owned: boolean | null }>;
  observe(): Promise<Observed>;
  /** The web folder web-folder.json names now (its id), or null. */
  webFolder(): string | null;
  folderThere(folder: string): boolean;
  folderGone(folder: string, within: number): Promise<{ gone: boolean; ms: number }>;
  /** Waits `ms` with no request reaching the server, twice at most: whether a quiet stretch came, and the time it took. */
  quiet(ms: number): Promise<{ quiet: boolean; ms: number }>;
  crashPage(options: { until: "gone" | "stays"; within: number }): Promise<PageCrash>;
  crashShell(): Promise<ShellCrash>;
  scanVolume(): Promise<VolumeScan>;
  gateCase(name: GateCase, phase: "set" | "undo"): Promise<DiskPassDone & { variables?: Record<string, string> }>;
  /**
   * LM25 (RV-E-B1): whether the panel showed by itself, in the launch's own document once its start settled and on the app's
   * page opened at its address; then the account menu opened as a person opens it, its Memory line read and clicked, and the
   * panel it opened read once its own reading of the status has come.
   */
  protectionPanel(): Promise<ProtectionShown>;
  /** LM26 (RV-E-B1): the line under the page header waited for, `within` ms at most, then the account menu opened, its line read, and the menu closed. */
  changedLine(within: number): Promise<ChangedShown>;
  /** Ends the app as a member ends it, its web view profile kept: whether every process exited. */
  close(): Promise<{ exited: boolean }>;
}
type RowVerdict = { status: "pass" | "fail"; detail: string };
export interface Lm28Seen {
  name: GateCase;
  problem?: string;
  set?: DiskPassDone;
  launched?: Launched | null;
  status?: ProtectionStatus | null;
  undone?: DiskPassDone;
}
export declare function lm28Verdict(cases: readonly Lm28Seen[]): RowVerdict;
export declare function lm28(context: ProtectionContext): Promise<RowVerdict>;
export interface Lm23Seen {
  removed: DiskPassDone;
  launched: Launched | null;
  status: ProtectionStatus | null;
  signedIn: { status: number | null; kind: string | null } | null;
  opened: Opened | null;
  written: MarkersWritten | null;
  picture: { loaded: boolean; ms: number | null } | null;
  keys: { foreground: boolean; sent: number; dialogs: number; page?: number | null } | null;
  menu: { foreground: boolean; opened: boolean; items: string[]; requested?: boolean | null; by?: "accessibility" | "automation" | null } | null;
  during: Observed | null;
  closed: { exited: boolean } | null;
  after: Observed | null;
}
export declare function lm23Verdict(seen: Lm23Seen): RowVerdict;
export declare function lm23(context: ProtectionContext): Promise<RowVerdict>;
export interface Lm27Seen {
  added: DiskPassDone;
  launched: Launched | null;
  status: ProtectionStatus | null;
  signedIn: { status: number | null; kind: string | null } | null;
  first: Opened | null;
  before: { fileSystem: boolean; copy: boolean | null; onVolume: boolean } | null;
  after: Opened | null;
  made: { fileSystem: boolean; copy: boolean | null; onVolume: boolean } | null;
}
export declare function lm27Verdict(seen: Lm27Seen): RowVerdict;
export declare function lm27(context: ProtectionContext): Promise<RowVerdict>;
export interface DiskSession {
  launched: Launched | null;
  status: ProtectionStatus | null;
  signedIn: { status: number | null; kind: string | null } | null;
  notice: Opened | null;
  opened: Opened | null;
}
export interface Lm25Seen {
  session: DiskSession;
  marked: { written: boolean; found: boolean } | null;
  kept: { loaded: boolean; ms: number | null } | null;
  keptFiles: { private: number; tmp: number } | null;
  folder: string | null;
  claim: { planted: boolean; owned: boolean | null } | null;
  suspended: DiskPassDone | null;
  relaunched: Launched | null;
  status: ProtectionStatus | null;
  gone: { gone: boolean; ms: number } | null;
  pictures: { private: number; tmp: number } | null;
  snapshot: boolean | null;
  volume: VolumeScan | null;
  resumed: DiskPassDone | null;
  /** The account menu's Memory line and the panel it opens, after the next start (RV-E-B1). */
  shown: ProtectionShown | null;
  /** What device-advice.ts has them say (the line, suspended's removed text for the status's drive); null when its texts could not be loaded. */
  expected: { line: string; removed: string } | null;
}
export declare function lm25Verdict(seen: Lm25Seen): RowVerdict;
export declare function lm25(context: ProtectionContext): Promise<RowVerdict>;
export interface Lm26Seen {
  session: DiskSession;
  first: { loaded: boolean; ms: number | null } | null;
  before: { private: number; tmp: number } | null;
  folder: string | null;
  quiet: { quiet: boolean; ms: number } | null;
  suspended: DiskPassDone | null;
  second: { loaded: boolean; ms: number | null } | null;
  changed: { status: ProtectionStatus | null; ms: number | null } | null;
  third: { loaded: boolean; ms: number | null } | null;
  after: { private: number; tmp: number } | null;
  snapshot: boolean | null;
  /** A renderer crash once changed (RV-G2-C1): its dump must be gone within CRASH_GONE_WITHIN. */
  crash: PageCrash | null;
  resumed: DiskPassDone | null;
  relaunched: Launched | null;
  back: ProtectionStatus | null;
  kept: boolean | null;
  /** The line under the page header and the account menu's, once changed (RV-E-B1). */
  line: ChangedShown | null;
  /** What device-advice.ts has them say (suspended's changed text); null when its texts could not be loaded. */
  expected: { changed: string } | null;
}
export declare function lm26Verdict(seen: Lm26Seen): RowVerdict;
export declare function lm26(context: ProtectionContext): Promise<RowVerdict>;
/** The harness's watch of a renderer crash's dumps inside the web folder (when they appeared and went, from the crash; the most at once). */
export declare function watchCrash(
  io: { count: () => number; now?: () => number; sleep?: (ms: number) => Promise<void> },
  options: { until: "gone" | "stays"; within: number },
): Promise<{ appeared: number | null; gone: number | null; most: number }>;
export interface Lm24Seen {
  disk: { launched: Launched | null; status: ProtectionStatus | null; crash: PageCrash | null } | null;
  removed: DiskPassDone | null;
  memory: {
    launched: Launched | null;
    status: ProtectionStatus | null;
    signedIn: { status: number | null; kind: string | null } | null;
    written: MarkersWritten | null;
    crash: PageCrash | null;
    closed: { exited: boolean } | null;
    after: Observed | null;
  } | null;
  shell: { launched: Launched | null; signedIn: { status: number | null; kind: string | null } | null; crash: ShellCrash | null } | null;
  added: DiskPassDone | null;
}
export declare function lm24Verdict(seen: Lm24Seen): RowVerdict;
export declare function lm24(context: ProtectionContext): Promise<RowVerdict>;

// The calibration (once, from a throwaway build that reads CALIBRATION_VARIABLE; never merged).
export declare const CALIBRATION_VARIABLE: "UNIIVERSE_CALIBRATION";
export declare const CALIBRATION_ARGUMENTS: "UNIIVERSE_CALIBRATION_ARGS";
export declare const CRASH_SWITCHES: readonly ["--disable-crash-reporter", "--disable-breakpad"];
export declare const CALIBRATION_CHECKS: Readonly<Record<string, Readonly<{ name: string; step: "A" | "B" }>>>;
export declare function calibrationChecksOf(step: "A" | "B"): string[];
/** A scan's files that held a marker, by the marker's name: each file's place and its path under that place. */
export type Holders = Record<string, ReadonlyArray<{ place: string; path: string }>>;
export interface CalibrationOffSeen {
  removed: DiskPassDone;
  launched: Launched | null;
  status: ProtectionStatus | null;
  signedIn: { status: number | null; kind: string | null } | null;
  written: MarkersWritten | null;
  crash: PageCrash | null;
  closed: { exited: boolean } | null;
  holders: Holders | null;
  dumps: number | null;
}
export declare function calibrationOffVerdict(seen: CalibrationOffSeen): RowVerdict;
export interface CalibrationSwitchSeen {
  name: string;
  launched: Launched | null;
  crash: PageCrash | null;
  dumps: number | null;
  alive: boolean | null;
}
export declare function calibrationSwitchesVerdict(seen: readonly CalibrationSwitchSeen[]): RowVerdict;
export interface CalibrationEnforcedSeen {
  removed: DiskPassDone;
  launched: Launched | null;
  status: ProtectionStatus | null;
  signedIn: { status: number | null; kind: string | null } | null;
  sent: number;
}
export declare function calibrationEnforcedVerdict(seen: CalibrationEnforcedSeen): RowVerdict;
export interface WideScanSeen {
  files: number;
  older: number;
  unreadable: number;
  /** Whether the scan stopped at its deadline. */
  unfinished: boolean;
  holders: Holders;
}
export declare function wideScanVerdict(seen: WideScanSeen): RowVerdict;

/** Whether the app is signed in, from session_status's state (phase 8); null when it names none. */
export declare function signedInOf(status: unknown): boolean | null;
/** What a reset clears, as the machine reads it. */
export interface MachineState {
  processes: number;
  folder: boolean;
  credentials: number;
  authFailures: number;
}
/** The local harness a check runs through (native-check.mjs). */
export interface LocalContext {
  /** The reset between checks; with keepAuthFailures, the throttle's rows kept (LM20's own, at its end). */
  reset(options?: { keepAuthFailures?: boolean }): Promise<ResetResult>;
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

// ---- 8p: the identity changes (LM13-LM17, LM21-LM21c) ----
export declare const RESTART_WITHIN: number;
export declare const FOLDER_GONE_WITHIN: number;
export declare const SERVER_TOLD_WITHIN: number;
export declare const INTERRUPTIONS: Readonly<{ count: number; longest: number }>;
/** A step of an identity change the cut switch can stop after (src-tauri/src/commands.rs, cut_step). */
export type CutStep = "state" | "record" | "pictures";
export declare const CUT_VARIABLE: string;
export declare const CUT_EXIT_CODE: number;
export declare const CUT_STEPS: readonly CutStep[];
export declare const CUT_WITHIN: number;
export declare function cutEnvironment(env: Record<string, string | undefined>, cut: CutStep | null): Record<string, string | undefined>;
/** Where an interrupted sign-out stopped, read before the relaunch (interruptedPoint). */
export type InterruptedPoint = "notBegun" | "afterState" | "afterRecord" | "done" | "other";
/** web-folder.json's fields the checks compare. */
export interface WebState {
  folder: string;
  owner: string | null;
  notice: string | null;
}
export declare function webState(text: string | null): WebState | null;
/** A restart as the harness saw it: a new process or none, whether every old one exited, and after how long. */
export interface RestartSeen {
  process: boolean;
  exited: boolean;
  ms: number;
}
export declare function describeRestartSeen(restart: RestartSeen | null): string;
/** The start's outcome as the page shows it: its path, and the start's session screen (its data-kind), if one shows. */
export interface PageSeen {
  path: string | null;
  screen: string | null;
}
/** LM13-LM17 and LM21-LM21c's harness (native-check.mjs, local mode, on Windows). Members are named by the check's own keys. */
export interface IdentityContext {
  reset(): Promise<ResetResult>;
  /**
   * Starts the app: attached (K8), its page ready; with keep, on the folder web-folder.json names (else the profile goes
   * first); with restarts, not attached: the launch's restart is awaited instead (RESTART_WITHIN), and attach() follows.
   * With cut, the launch's environment holds the cut switch at that step (CUT_VARIABLE); no other launch's does.
   */
  launch(options?: { keep?: boolean; restarts?: boolean; cut?: CutStep | null }): Promise<{ attached: boolean; why: string | null; restart?: RestartSeen | null }>;
  /** A session attached to the app that runs now (after a restart): whether it attached, and why not. */
  attach(): Promise<{ attached: boolean; why: string | null }>;
  /**
   * A sign-in of the member `who`: through the page's own form (typed, then its button), or with form false through the
   * page's own invoke. The status (200 once the session is live), the error's kind, and whether the app restarts (then
   * the restart seen). With `attempt`, the form's submit takes it as its attempt id (the page's crypto.randomUUID, set
   * in the form's document before the click), so the shell can be asked for its outcome again (K11).
   */
  signIn(who: string, options?: { form?: boolean; attempt?: string }): Promise<{ status: number | null; kind: string | null; restarting: boolean; restart: RestartSeen | null }>;
  /** Waits for the start's outcome; presses Continue on the notice when it shows: whether it showed, and the screen otherwise. */
  notice(): Promise<{ shown: boolean; screen: string | null }>;
  /** session_status: the state, the member whose session it is (by key), and the notice. */
  status(): Promise<{ state: string | null; member: string | null; notice: string | null }>;
  /** Waits until session_status's state is `state`, `within` ms at most: whether it came. */
  until(state: string, within: number): Promise<boolean>;
  /** The sign-out through the page's own invoke: its reply (restarting, or the problem), and the restart that follows. */
  signOut(): Promise<{ restarting: boolean | null; problem: string | null; restart: RestartSeen | null }>;
  /**
   * The sign-out as a member signs out (8u): the visible account menu trigger, then the menu's Sign out, whose form the
   * page takes and signs out through native; then the restart that follows, its new process the next session's. The
   * problem when the menu could not be used (then no restart is awaited).
   */
  menuSignOut(): Promise<{ problem: string | null; restart: RestartSeen | null }>;
  /**
   * A sign-out through the page's own invoke, interrupted after `after` ms by WM_CLOSE or TerminateProcess; then every
   * process of the app ended. Whether a process of the app the launch had not started ran once the launch's had exited:
   * the restart's, so the sign-out had finished.
   */
  interruptSignOut(how: "close" | "terminate", after: number): Promise<{ restarted: boolean }>;
  /**
   * A sign-out through the page's own invoke in a launch with the cut switch (launch's cut): whether the launch's process
   * exited within CUT_WITHIN, its exit code, and after how long; then every process of the app ended. Throws when the app
   * that runs is not a launch of the check's own.
   */
  cutSignOut(): Promise<{ exited: boolean; code: number | null; ms: number }>;
  /** The start's outcome, once settled (30 s at most). */
  page(): Promise<PageSeen>;
  /** Presses a start screen's button, then the page it leads to. */
  press(action: "continue"): Promise<PageSeen>;
  /** web-folder.json, read now. */
  web(): WebState | null;
  /** The owner tag of the member `who`. */
  tag(who: string): string;
  /** Waits until the folder `folder` (its id) is gone from the app's web folders, `within` ms at most. */
  folderGone(folder: string, within: number): Promise<{ gone: boolean; ms: number }>;
  /** Whether the record's credential (main) and the pending end's (pending) are there. */
  credentials(): Promise<{ main: boolean; pending: boolean }>;
  /** Waits until the pending end's credential is absent, `within` ms at most: whether it went. */
  pendingGone(within: number): Promise<boolean>;
  /** The entries under image-cache\v1\private and in its trash, once both are empty or `within` ms passed. */
  pictures(within: number): Promise<{ private: number; trash: number }>;
  /** The member's desktop session rows. */
  rows(who: string): Promise<number>;
  /** Deletes the member's desktop session rows by SQL: how many. */
  deleteRows(who: string): Promise<number>;
  /** The app's next server call (an action call through the page's own invoke): its status. */
  call(): Promise<{ status: number | null }>;
  /** The recording's length now. */
  mark(): number;
  /** Waits until the recording shows POST /api/desktop/session/end with a bearer after `mark`, `within` ms at most. */
  told(mark: number, within: number): Promise<boolean>;
  /** The statuses of the GET /api/desktop/session with a bearer recorded after `mark`. */
  refreshes(mark: number): number[];
  /** Writes the member's markers through the page (local storage, IndexedDB, Cache Storage, the origin-private file system): how many of how many. */
  writeMarkers(who: string): Promise<{ written: number; of: number }>;
  /**
   * How many of the member's markers are found in its folder `folder`, or with null everywhere the app keeps files; in
   * words. With `username` and null, its username too (LM17: the form's typed username): never for a check after which
   * another member's copy of the team's data holds it, as a synthetic member's display name.
   */
  markersIn(who: string, folder: string | null, options?: { username?: boolean }): Promise<MarkersIn>;
  /** Web Data and Login Data, copied from the folder `folder` (or with null from every web folder left) and read with node:sqlite. */
  webData(who: string, folder: string | null): Promise<{ read: number; autofill: number; logins: number }>;
  /** The administrator's action call (Node fetch, no Origin) on the member: whether it was done. */
  admin(action: "deactivate" | "reactivate" | "signOutEverywhere", who: string): Promise<boolean>;
  /** Stops (false) or starts again (true) the local server and its recording proxy, the recording kept (the server's halt and resume). */
  server(up: boolean): Promise<void>;
  /** Ends the app as a member closes it, its folder kept. */
  close(): Promise<void>;
  /** Ends every process of the app, its folder kept. */
  end(): Promise<void>;
}
export declare function interruptedOutcome(seen: {
  state: string | null;
  member: boolean;
  web: WebState | null;
  tag: string;
  folder: string;
  credential: boolean;
  gone: boolean | null;
}): { kind: "signedIn" | "signedOut" | "mix"; said: string };
export declare function interruptedPoint(seen: { web: WebState | null; tag: string; folder: string; main: boolean; restarted: boolean }): InterruptedPoint;
type LocalVerdict = Promise<{ status: "pass" | "fail" | "skip"; detail: string }>;
export declare function lm13(context: IdentityContext): LocalVerdict;
export declare function lm14(context: IdentityContext): LocalVerdict;
export declare function lm15(context: IdentityContext, options?: { random?: () => number }): LocalVerdict;
export declare function lm16(context: IdentityContext): LocalVerdict;
export declare function lm17(context: IdentityContext): LocalVerdict;
export declare function lm21(context: IdentityContext): LocalVerdict;
export declare function lm21b(context: IdentityContext): LocalVerdict;
export declare function lm21c(context: IdentityContext): LocalVerdict;

// ---- 8w: the certification account (LM22) ----
/** LM22's harness (native-check.mjs, local mode, on Windows): the identity harness, with what the certification account adds. */
export interface CertificationContext extends IdentityContext {
  /** Opens Settings at its password panel, types a new password (random per run, never printed) and saves it: whether the read-only message showed. */
  save(): Promise<{ shown: boolean }>;
  /** A fingerprint of the account's row in users (never printed: compared before and after), or null when there is none. */
  accountRow(who: string): Promise<string | null>;
  /** Closes the certification account's window by SQL, as 8z's "Switch off now" does (local-server.mjs, closeSyntheticWindow). */
  closeWindow(): Promise<{ closed: boolean; ended: number }>;
}
export declare const READ_ONLY_MESSAGE: string;
export declare function lm22(context: CertificationContext): LocalVerdict;

// ---- 8v: the session while the app is open (LM6, LM7, LM8, LM10, LM11, LM18) ----
/** A synthetic member as a check holds it: its username and password are not enumerable, and never printed. */
export interface CheckMember {
  id: string;
  kind: MemberKind;
  readonly username: string;
  readonly password: string;
}
/** Where the start left the window's document. */
export interface StartOutcome {
  path: string;
  /** The first heading's text, or null. */
  heading: string | null;
  /** A session screen's kind (data-kind: setupOnWebsite, connectionNeeded…), or null. */
  screen: string | null;
  /** The session screen's buttons, by their labels. */
  buttons: string[];
  /** The start screen's stop reason (data-reason), or null. */
  stop: string | null;
  /** An alert's text, or null. */
  alert: string | null;
  /** Whether the start failed in place of the page. */
  failed: boolean;
  /** Whether the app shows the account's name: it is open for a member. */
  named: boolean;
  /** The document's mark (null in a document the check has not marked). */
  document: string | null;
}
/** A second desktop session the check holds; its token stays in the harness. */
export type RemoteSession = object;
/**
 * The copy on disk as the check reads it in the window's private file system (copy-files.ts): its
 * directory, its seal, whether the seal names the member's account, and its copyId, kept to tell
 * copies apart and never printed.
 */
export interface CopyOnDisk {
  directory: boolean;
  /** The seal is there and reads as one: an object with a copyId. */
  sealed: boolean;
  /** The seal names the member's account. */
  member: boolean;
  copyId: string | null;
}
/** The local harness 8v's checks run through (native-check.mjs): LM0's, and the session's own. */
export interface SessionContext extends LocalContext {
  /** A new synthetic member of `kind`. */
  member(kind: MemberKind): Promise<CheckMember>;
  /** Signs `member` in through the shell's sign_in, as the page's form does: the status it answered, or the error. */
  signIn(member: CheckMember): Promise<{ status: number | null; error: string | null }>;
  /** Opens `path` of the app's origin, a new document: the start's outcome once held for a second, or null after its wait. */
  open(path: string): Promise<StartOutcome | null>;
  /** The window's document now (null while it starts, or while it cannot be read). */
  now(): Promise<StartOutcome | null>;
  /** Marks the window's document; a new document has no mark. */
  mark(): Promise<string>;
  /** What `test` gives first, `ms` at most; null after it. */
  waitFor<T>(test: () => Promise<T | null>, ms: number): Promise<T | null>;
  /** The name the app shows for the account, or null. */
  shownName(): Promise<string | null>;
  /** The page's clock moved past the 10 minutes after which the window's focus refreshes the session, then the focus. */
  comeBack(): Promise<void>;
  /** The shell's session status: its state, whether it names `member`, its snapshot's mustChangePassword, and the copy's mode the start keeps (its `copy`, 8o; null when it names none). */
  status(member: CheckMember): Promise<{ state: string | null; member: boolean; mustChangePassword: boolean | null; copy: "disk" | "memory" | null }>;
  /** The copy on disk in the window's private file system, read in the window's document; null when it cannot be read (a Memory start takes that file system away from the window). */
  copyOnDisk(member: CheckMember): Promise<CopyOnDisk | null>;
  /** Whether the app's folder is the disk pass's BitLocker volume (K18): every start is then to be a Disk start. */
  inDiskPass(): boolean;
  /** The page's own server_request: refused (with the error's kind), or the status it answered. */
  pageRequest(method: string, path: string): Promise<{ refused: boolean; kind: string | null; status: number | null }>;
  /** Clears the field `selector`, then types `text` into it. */
  type(selector: string, text: string): Promise<void>;
  click(selector: string): Promise<void>;
  /** The text of the element `selector`, or null. */
  text(selector: string): Promise<string | null>;
  /** Whether the document holds a marker of `member` (its username, its display name). */
  holdsMarker(member: CheckMember): Promise<boolean>;
  /**
   * The shell's sign_out (K2): its reply (restarting, or the problem: the error's kind), the restart that follows, and
   * whether the harness follows the new process (on Windows it attaches to it, K8), or why not (tauri-driver's launch
   * mode cannot attach to the process a restart starts; it ends that process instead).
   */
  signOut(): Promise<{ restarting: boolean | null; problem: string | null; restart: RestartSeen | null; followed: boolean; why: string | null }>;
  /** A second desktop session of `member`, signed in with Node's fetch (no Origin) straight to the server. */
  remoteSignIn(member: CheckMember): Promise<{ status: number; handle: RemoteSession | null }>;
  /** An action through the action call with that session's token: the status, and whether the action said ok. */
  remoteAction(handle: RemoteSession, action: string, args: unknown[]): Promise<{ status: number; ok: boolean }>;
  /** The session check with that session's token: its status. */
  remoteCheck(handle: RemoteSession): Promise<number>;
  /** The member's display name changed by SQL: the new one (never printed). */
  rename(member: CheckMember): Promise<string>;
  /** The member's desktop sessions' created_at moved back `hours` by SQL: how many rows. */
  ageSessions(member: CheckMember, hours: number): Promise<number>;
  /** The server stopped: nothing listens at the app's server address. */
  halt(): Promise<void>;
  /** The server back, on the same address and database. */
  resume(): Promise<void>;
}
export declare const APP_PAGE: "/settings";
export declare const SHOWN_WITHIN: number;
export declare const BACK_WITHIN: number;
export declare const SESSION_PATHS: readonly string[];
export declare const CONNECTION_MESSAGE: string;
export declare const SETUP_BUTTONS: readonly string[];
export declare const NOTICE_SCREEN: "encryptionNotice";
export declare const NOTICE_CONTINUE: string;
export declare const COPY_WITHIN: number;
export declare const COPY_DIRECTORY: string;
export declare const COPY_SEAL: string;
export declare function appOpened(outcome: StartOutcome | null, path?: string): boolean;
export declare function describeOutcome(outcome: StartOutcome | null): string;
export declare function copyModeOf(status: unknown): "disk" | "memory" | null;
/** The copy's two entries as the window reads them (copyEntries): the seal's account stays in the harness, never printed. */
export interface CopyEntries {
  directory: boolean;
  sealed: boolean;
  copyId: string | null;
  account: string | null;
}
/** What copyEntries asks of a private file system's root (a FileSystemDirectoryHandle has it). */
export interface CopyEntriesRoot {
  getDirectoryHandle(name: string): Promise<unknown>;
  getFileHandle(name: string): Promise<{ getFile(): Promise<{ text(): Promise<string> }> }>;
}
export declare function copyEntries(root: CopyEntriesRoot, directoryName: string, sealName: string): Promise<CopyEntries>;
export declare const COPY_READ: string;
export declare function copyOnDiskFor(entries: CopyEntries, memberId: string): CopyOnDisk;
export declare function sealedFor(seen: CopyOnDisk | null): boolean;
export declare function noCopy(seen: CopyOnDisk | null): boolean;
export declare function sameCopy(before: CopyOnDisk | null, after: CopyOnDisk | null): boolean;
export declare function describeCopy(seen: CopyOnDisk | null): string;
/** What a start that would open the app showed of the encryption notice, and where the window is after it. */
export interface ThroughNotice {
  outcome: StartOutcome | null;
  notice: boolean;
  problem: string | null;
}
export declare function throughNotice(
  context: Pick<SessionContext, "click" | "now" | "waitFor">,
  shown: StartOutcome | null,
  options: { disk: boolean; fresh: boolean; opened: (outcome: StartOutcome) => boolean },
): Promise<ThroughNotice>;
export declare function lm6(context: SessionContext): LocalVerdict;
export declare function lm7(context: SessionContext): LocalVerdict;
export declare function lm8(context: SessionContext): LocalVerdict;
export declare function lm10(context: SessionContext): LocalVerdict;
export declare function lm11(context: SessionContext): LocalVerdict;
export declare function lm18(context: SessionContext): LocalVerdict;

// ---- 8w: the sign-in and what it leaves (LM1-LM5, LM9, LM12, LM20) ----
export declare const GENERIC_REFUSAL: string;
export declare const THROTTLE_MESSAGE: RegExp;
export declare const THROTTLE_AFTER: number;
export declare const THROTTLE_WINDOW_MINUTES: number;
export declare const INSTALLATION_NAME: string;
export declare const BRAND_NAME: string;
export declare const LOGIN_ALERT: string;
export declare const LOGIN_SUBMIT: string;
export declare const SUBMIT_IDLE: string;
export declare const END_CHECK_WITHIN: number;
export declare const END_CHECK_SETTLE: number;
export declare const TOKEN_SCAN_WITHIN: number;
/** The page's places PAGE_TOKENS reads, in its order. */
export declare const PAGE_PLACES: readonly string[];
/** The script native-check.mjs runs in the window's document: each of PAGE_PLACES with the token shapes it holds. */
export declare const PAGE_TOKENS: string;
export declare function atSignIn(outcome: StartOutcome | null): boolean;
export declare function throttleMinutes(text: string | null): number | null;
export declare function describeAlert(text: string | null): string;
/** A wrong sign-in through the page's own form: the request the recording holds for it (null when none came), and the form's alert once idle again. */
export interface WrongSignIn {
  request: RecordedRequest | null;
  alert: string | null;
}
export interface Lm1Seen {
  /** Where the app's own start left the window. */
  landed: StartOutcome | null;
  /** Where "/" opened again left it. */
  opened: StartOutcome | null;
  /** The text the sign-in's frame shows for the brand. */
  name: string | null;
  state: string | null;
  copy: "disk" | "memory" | null;
  onDisk: CopyOnDisk | null;
  credentials: number | null;
  inDiskPass: boolean;
}
export declare function lm1Verdict(seen: Lm1Seen): RowVerdict;
export declare function lm1(context: SessionContext): LocalVerdict;
export interface Lm2Seen {
  form: StartOutcome | null;
  attempt: WrongSignIn | null;
  /** The sign-in requests recorded since the form showed. */
  sent: number;
  before: MachineState;
  after: MachineState;
  state: string | null;
}
export declare function lm2Verdict(seen: Lm2Seen): RowVerdict;
export declare function lm2(context: SessionContext): LocalVerdict;
export interface Lm20Seen {
  form: StartOutcome | null;
  attempts: WrongSignIn[];
  sent: number;
  before: MachineState;
  after: MachineState;
  state: string | null;
  /** The reset that keeps the throttle's rows, at the end. */
  kept: ResetResult | null;
  /** The throttle's rows after it. */
  left: number | null;
}
export declare function lm20Verdict(seen: Lm20Seen): RowVerdict;
export declare function lm20(context: SessionContext): LocalVerdict;
/** LM3, LM4, LM5, LM9 and LM12's harness (native-check.mjs, local mode, on Windows): the identity harness, with what they read. */
export interface SignInContext extends IdentityContext {
  /** Whether the app's folder is the disk pass's BitLocker volume (K18): every start is then to be a Disk start. */
  inDiskPass(): boolean;
  /** The copy's mode the shell's session_status names (its copy, 8o), or null. */
  mode(): Promise<"disk" | "memory" | null>;
  /** The copy on disk for the member `who`, read in the window's document (COPY_READ); null when it cannot be read. */
  copy(who: string): Promise<CopyOnDisk | null>;
  /** The page's attempt `attempt` asked of the shell again (K11): the reply as the page had it, the token shapes its JSON holds, and the sign-in requests the ask sent. */
  replay(attempt: string): Promise<{ status: number | null; restarting: boolean | null; tokens: string[]; sent: number }>;
  /** session_status now: whether its snapshot's username is the member's (compared, never printed; null when it names none), and the token shapes its JSON holds. */
  statusRead(who: string): Promise<{ snapshot: boolean | null; tokens: string[] }>;
  /** The member's session rows: how many, how many with client desktop, how many whose agent is the desktop's (UNIIVERSE-Desktop/). */
  sessions(who: string): Promise<{ rows: number; desktop: number; agent: number }>;
  /** The sign-in form's alert, or null. */
  alert(): Promise<string | null>;
  /** How many credentials name the build's identifier (the reset's count). */
  credentialCount(): Promise<number>;
  /** Each of the page's places (PAGE_PLACES) with the token shapes it holds; null when they could not be read. */
  pageTokens(): Promise<Array<{ place: string; forms: string[] }> | null>;
  /** The token shapes in the app's files (its folder, the WebView2 folder in use, %APPDATA%\<identifier>, %TEMP%'s files newer than the run). */
  fileTokens(): Promise<TokenScan>;
  /** The token shapes in everything the server printed. */
  serverTokens(): string[];
  /** The member's picture, drawn by the page through the shell's bearer route at a version not drawn before. */
  picture(who: string): Promise<{ loaded: boolean; ms: number | null }>;
  /** Every request the recording proxy has recorded so far. */
  requests(): RecordedRequest[];
  /** The member deactivated by SQL (is_active false, nothing else): whether it was, and how many notes ended_desktop_sessions holds for it. */
  deactivate(who: string): Promise<{ done: boolean; notes: number }>;
  /** What `test` gives first, `ms` at most; null after it. */
  waitFor<T>(test: () => Promise<T | null>, ms: number): Promise<T | null>;
  sleep(ms: number): Promise<void>;
}
/** A start's page, as the identity harness reads it, in words. */
export declare function describePage(seen: PageSeen | null): string;
/** Whether a start's page is the app open: a path, not the sign-in or the password step, and no screen. */
export declare function pageOpened(seen: PageSeen | null): boolean;
export interface Lm3Seen {
  who: string;
  tag: string;
  inDiskPass: boolean;
  mode: "disk" | "memory" | null;
  /** web-folder.json before the sign-in. */
  before: WebState | null;
  answer: { status: number | null; kind: string | null; restarting: boolean };
  /** The sign-in requests recorded from before the submit. */
  signIns: RecordedRequest[];
  replay: { status: number | null; restarting: boolean | null; tokens: string[]; sent: number } | null;
  /** The start's page after the sign-in, and after the notice's Continue (the same when no notice showed). */
  shown: PageSeen | null;
  opened: PageSeen | null;
  /** The copy on disk while the notice showed, before its Continue; and once the app opened. */
  atNotice: CopyOnDisk | null;
  made: CopyOnDisk | null;
  status: { state: string | null; member: string | null };
  snapshot: boolean | null;
  statusTokens: string[];
  after: WebState | null;
  rows: { rows: number; desktop: number; agent: number };
}
export declare function lm3Verdict(seen: Lm3Seen): RowVerdict;
export declare function lm3(context: SignInContext): LocalVerdict;
export interface Lm4Seen {
  page: Array<{ place: string; forms: string[] }> | null;
  files: TokenScan;
  server: string[];
}
export declare function lm4Verdict(seen: Lm4Seen): RowVerdict;
export declare function lm4(context: SignInContext): LocalVerdict;
export declare function lm5Verdict(requests: readonly RecordedRequest[]): RowVerdict;
export declare function lm5(context: SignInContext): LocalVerdict;
export interface Lm9Seen {
  who: string;
  tag: string;
  inDiskPass: boolean;
  mode: "disk" | "memory" | null;
  folder: string;
  first: { notice: boolean; page: PageSeen | null; made: CopyOnDisk | null };
  back: { page: PageSeen | null; status: { state: string | null; member: string | null }; web: WebState | null; copy: CopyOnDisk | null };
  ended: { deleted: number; call: number | null; ended: boolean };
  again: {
    answer: { status: number | null; kind: string | null; restarting: boolean };
    page: PageSeen | null;
    status: { state: string | null; member: string | null };
    web: WebState | null;
    copy: CopyOnDisk | null;
  };
}
export declare function lm9Verdict(seen: Lm9Seen): RowVerdict;
export declare function lm9(context: SignInContext): LocalVerdict;
/** A sign-in through the form the server refused, as LM12 reads it. */
export interface Refusal {
  alert: string | null;
  /** The statuses of the sign-in requests it made. */
  statuses: Array<number | null>;
  credentials: { before: number; after: number };
  state: string | null;
  /** The end checks recorded after the refused request (null when not awaited). */
  endChecks: Array<number | null> | null;
}
export interface Lm12Seen {
  who: string;
  tag: string;
  inDiskPass: boolean;
  mode: "disk" | "memory" | null;
  inactive: Refusal;
  folder: string;
  opened: PageSeen | null;
  made: CopyOnDisk | null;
  written: { written: number; of: number };
  control: { found: number; said: string };
  deactivated: { done: boolean; notes: number };
  ended: boolean;
  refresh: number[];
  hidden: CopyOnDisk | null;
  refused: Refusal;
  after: { state: string | null; web: WebState | null; credential: boolean; copy: CopyOnDisk | null };
  kept: { found: number; said: string };
}
export declare function lm12Verdict(seen: Lm12Seen): RowVerdict;
export declare function lm12(context: SignInContext): LocalVerdict;
