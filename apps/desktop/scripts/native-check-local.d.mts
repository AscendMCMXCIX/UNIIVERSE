/** Types of scripts/native-check-local.mjs, for its unit test and the type check. */
import type { readdirSync, rmSync } from "node:fs";
import type { MemberKind, RecordedRequest } from "./local-server.mjs";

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
export interface VolumeScan {
  found: number;
  files: number;
  unreadable: number;
  said: string;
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
  /** `requested`: whether the page received the menu's request (its contextmenu event), when it could be read. */
  menu(): Promise<{ foreground: boolean; opened: boolean; items: string[]; requested?: boolean | null } | null>;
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
  menu: { foreground: boolean; opened: boolean; items: string[]; requested?: boolean | null } | null;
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
  resumed: DiskPassDone | null;
  relaunched: Launched | null;
  back: ProtectionStatus | null;
  kept: boolean | null;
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
  /** The shell's session status: its state, whether it names `member`, and its snapshot's mustChangePassword. */
  status(member: CheckMember): Promise<{ state: string | null; member: boolean; mustChangePassword: boolean | null }>;
  /** The page's own server_request: refused (with the error's kind), or the status it answered. */
  pageRequest(method: string, path: string): Promise<{ refused: boolean; kind: string | null; status: number | null }>;
  /** Clears the field `selector`, then types `text` into it. */
  type(selector: string, text: string): Promise<void>;
  click(selector: string): Promise<void>;
  /** The text of the element `selector`, or null. */
  text(selector: string): Promise<string | null>;
  /** Whether the document holds a marker of `member` (its username, its display name). */
  holdsMarker(member: CheckMember): Promise<boolean>;
  /** The shell's sign_out. */
  signOut(): Promise<{ ok: boolean; error: string | null }>;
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
export declare function appOpened(outcome: StartOutcome | null, path?: string): boolean;
export declare function describeOutcome(outcome: StartOutcome | null): string;
type LocalVerdict = Promise<{ status: "pass" | "fail" | "skip"; detail: string }>;
export declare function lm6(context: SessionContext): LocalVerdict;
export declare function lm7(context: SessionContext): LocalVerdict;
export declare function lm8(context: SessionContext): LocalVerdict;
export declare function lm10(context: SessionContext): LocalVerdict;
export declare function lm11(context: SessionContext): LocalVerdict;
export declare function lm18(context: SessionContext): LocalVerdict;
