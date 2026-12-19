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

// ---- 8p: the identity changes (LM13-LM17, LM21-LM21c) ----
export declare const RESTART_WITHIN: number;
export declare const FOLDER_GONE_WITHIN: number;
export declare const SERVER_TOLD_WITHIN: number;
export declare const INTERRUPTIONS: Readonly<{ count: number; longest: number }>;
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
   */
  launch(options?: { keep?: boolean; restarts?: boolean }): Promise<{ attached: boolean; why: string | null; restart?: RestartSeen | null }>;
  /** A session attached to the app that runs now (after a restart): whether it attached, and why not. */
  attach(): Promise<{ attached: boolean; why: string | null }>;
  /**
   * A sign-in of the member `who`: through the page's own form (typed, then its button), or with form false through the
   * page's own invoke. The status (200 once the session is live), the error's kind, and whether the app restarts (then
   * the restart seen).
   */
  signIn(who: string, options?: { form?: boolean }): Promise<{ status: number | null; kind: string | null; restarting: boolean; restart: RestartSeen | null }>;
  /** Waits for the start's outcome; presses Continue on the notice when it shows: whether it showed, and the screen otherwise. */
  notice(): Promise<{ shown: boolean; screen: string | null }>;
  /** session_status: the state, the member whose session it is (by key), and the notice. */
  status(): Promise<{ state: string | null; member: string | null; notice: string | null }>;
  /** Waits until session_status's state is `state`, `within` ms at most: whether it came. */
  until(state: string, within: number): Promise<boolean>;
  /** The sign-out through the page's own invoke: its reply (restarting, or the problem), and the restart that follows. */
  signOut(): Promise<{ restarting: boolean | null; problem: string | null; restart: RestartSeen | null }>;
  /** A sign-out through the page's own invoke, interrupted after `after` ms by WM_CLOSE or TerminateProcess; then every process of the app ended. */
  interruptSignOut(how: "close" | "terminate", after: number): Promise<void>;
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
  markersIn(who: string, folder: string | null, options?: { username?: boolean }): Promise<{ found: number; said: string }>;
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
