/*
  The native shell's commands, typed, in the only module that calls them (docs/2.0/decisions/0002-desktop-shell.md).

  Each command is granted by name in src-tauri/capabilities/main.json and checks its own arguments
  again (src-tauri/src/commands.rs and server.rs: the attempt, the paths, the methods, the session),
  so nothing here is a security boundary. It is the one place where the page's code meets the shell, and the one place
  their contract is written down: a command's arguments and answer here match its Rust signature in
  src-tauri/src/commands.rs.

  Errors: a failed command answers { kind, message } (src-tauri/src/error.rs), which becomes a
  NativeError whose kind code branches on and whose message is for people. A command the shell
  refuses before running it (one the capability does not grant) answers with a plain string, which
  becomes the kind "refused". Outside the shell (a browser, the client's browser tests without a
  stand-in) every command fails with the kind "unavailable", and nothing is sent anywhere.
*/
import { invoke } from "@tauri-apps/api/core";
import type { CopyMode } from "./copy-store";
import { RESIDUAL_KINDS, type ResidualKind } from "./device-advice";
import { noteServerAnswered } from "./sync-status";

export type NativeErrorKind =
  /** This build has no usable server address, or the credential store could not be opened. */
  | "origin"
  /** Not one of the server's desktop endpoints. */
  | "path"
  /** A method other than GET or POST, or one the path does not take. */
  | "method"
  /** A command's argument is not in the shape it takes (a sign-in's attempt id that is not a UUID): nothing was sent. */
  | "invalid"
  /** No live session is stored on this device. */
  | "signedOut"
  | "credentialStore"
  /** No connection could be made: nothing was sent. */
  | "unreachable"
  /** The request may have reached the server, but no complete answer came back: what it did is not known. */
  | "noAnswer"
  | "badResponse"
  | "tooLarge"
  | "update"
  /** The web view does not use the data folder the shell chose, or that could not be told (8o), or the live session's member does not own the window's folder: a sign-in or a server request sent nothing. */
  | "dataFolder"
  /** The shell refused the command itself (not granted). */
  | "refused"
  /** Not running in the shell. */
  | "unavailable"
  /*
    The kinds of the identity changes (local-protection §3.3-3.4; the shell's commit, sign-out and
    restart, 8p). The page's sign-in has a message for each (platform/sign-in.ts, 8t).
  */
  /** A sign-out or another sign-in on this PC came while the sign-in was on its way, so its session was not kept (8p). */
  | "sessionChanged"
  /** The app's state on this PC could not be written, so the sign-in's session was not kept (8p). */
  | "storage"
  /** The app is restarting for an identity change, and sends nothing until it has (8p). */
  | "restarting"
  /*
    The protection's kinds (8ab; encryption-gate.md §2.5, §3.2, §3.11).
  */
  /** This start's web view could not be set up to keep the team's data off the drive (WebView2's policies, its crash reports' folder, or InPrivate): a sign-in or a server request sent nothing. */
  | "protection"
  /** A copy-only route (phase 9) in a Disk process whose drive reading refused since it started: nothing was sent. */
  | "protectionChanged"
  /** A copy-only route (phase 9) whose reading before the write failed: its answer is not given, and reads as a failed pull. */
  | "protectionUnread"
  /** connection_state's `applied` named no answer the shell relayed in this session, or one already spent: nothing changed (client.md 3.8). */
  | "notRelayed";

const KINDS: ReadonlySet<string> = new Set<NativeErrorKind>([
  "origin",
  "path",
  "method",
  "invalid",
  "signedOut",
  "credentialStore",
  "unreachable",
  "noAnswer",
  "badResponse",
  "tooLarge",
  "update",
  "refused",
  "unavailable",
  "dataFolder",
  "sessionChanged",
  "storage",
  "restarting",
  "protection",
  "protectionChanged",
  "protectionUnread",
  "notRelayed",
]);

/**
 * What the shell could tell of a failure's cause (src-tauri/src/error.rs, `Detail`): an unreachable
 * server's certificate refused for its dates, so this PC's clock may be wrong (client.md 3.7).
 */
export type NativeErrorDetail = "certificateDate";

export class NativeError extends Error {
  constructor(
    readonly kind: NativeErrorKind,
    message: string,
    /** Only on `unreachable`, and only when the shell gives it. */
    readonly detail?: NativeErrorDetail,
  ) {
    super(message);
    this.name = "NativeError";
  }
}

function asNativeError(error: unknown): NativeError {
  if (error instanceof NativeError) return error;
  if (typeof error === "object" && error !== null) {
    const { kind, message, detail } = error as { kind?: unknown; message?: unknown; detail?: unknown };
    if (typeof kind === "string" && KINDS.has(kind) && typeof message === "string") {
      const known = kind === "unreachable" && detail === "certificateDate" ? detail : undefined;
      return new NativeError(kind as NativeErrorKind, message, known);
    }
  }
  return new NativeError("refused", typeof error === "string" ? error : "the shell refused the command");
}

/** Whether the page runs inside the shell, which defines its internals before the page's own scripts run. */
export function inShell(): boolean {
  return typeof window !== "undefined" && typeof (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ === "object";
}

/** The shell's image scheme (src-tauri/src/images/mod.rs, SCHEME). */
export const IMAGE_SCHEME = "imagecache";

/**
 * The image base outside the shell: the address the shell gives its scheme on Windows. The page's
 * policy names it (img-src: imagecache: https://imagecache.localhost), so under vite preview, which
 * serves the shell's policy, the browser tests see these requests and can answer them (K9). There
 * is no http form: the policy names none, and would block it.
 */
export const IMAGE_BASE_OUTSIDE_SHELL = "https://imagecache.localhost/";

let imageBase: string | undefined;

/**
 * Where the page asks the shell for an image (src/platform/image-src.ts puts the image's path after
 * it): the address the shell gives its image scheme, imagecache://localhost/ on Linux and
 * https://imagecache.localhost/ on Windows (tauri-2.13.0/scripts/core.js), read once.
 *   - It comes from the shell's own internals, convertFileSrc('', 'imagecache'). The path is empty
 *     because convertFileSrc percent-encodes the whole of it, slashes included. @tauri-apps/api's
 *     convertFileSrc is not used: it calls the internals without checking they have one.
 *   - Outside the shell, or with internals that have no convertFileSrc (the browser tests' stand-in
 *     for the shell has only invoke), or one that answers anything but an address ending in "/",
 *     it is IMAGE_BASE_OUTSIDE_SHELL.
 */
export function imageProtocolBase(): string {
  return (imageBase ??= findImageBase());
}

function findImageBase(): string {
  const internals = typeof window === "undefined" ? undefined : (window as { __TAURI_INTERNALS__?: { convertFileSrc?: unknown } }).__TAURI_INTERNALS__;
  const convert = typeof internals === "object" && internals !== null ? internals.convertFileSrc : undefined;
  if (typeof convert !== "function") return IMAGE_BASE_OUTSIDE_SHELL;
  try {
    const base: unknown = convert.call(internals, "", IMAGE_SCHEME);
    if (typeof base === "string" && base.endsWith("/")) return base;
  } catch (error) {
    console.error("[desktop] the shell gave no address for its image scheme:", error);
  }
  return IMAGE_BASE_OUTSIDE_SHELL;
}

async function command<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  if (!inShell()) throw new NativeError("unavailable", "UNIIVERSE's desktop shell is not available here.");
  try {
    return await invoke<T>(name, args);
  } catch (error) {
    throw asNativeError(error);
  }
}

/*
  The session's end. The shell ends the stored session when the server answers an action call 401
  for its token (the reply's `ended`), and has none once signed out; either way the page learns of
  it here, whichever request found out first, so the app can ask for a sign-in rather than fail call
  by call. A 401 for an older session's token, which a sign-in replaced while the call was out, ends
  nothing (PLAN-phase8.md K3, RC1): the reply's `ended` is false, and the newer session stays.
*/
const signedOutListeners = new Set<() => void>();

/** Calls `listener` whenever the shell reports that this device has no session; returns the unsubscribe. */
export function onSignedOut(listener: () => void): () => void {
  signedOutListeners.add(listener);
  return () => signedOutListeners.delete(listener);
}

function reportSignedOut(): void {
  for (const listener of [...signedOutListeners]) {
    try {
      listener();
    } catch (error) {
      console.error("[desktop] a signed-out listener failed:", error);
    }
  }
}

/** A server answer as the shell passes it on: the status, the JSON body (null for an empty or unreadable error answer), and whether this answer ended the stored session. */
export interface ServerReply {
  status: number;
  body: unknown;
  /** True when this answer ended the session the request was sent with, which is still the stored one (a 401). */
  ended: boolean;
  /**
   * Whether the page may keep this answer in a copy on the drive (8ab; encryption-gate.md §2.5): true
   * only in a Disk process whose drive's protection has not changed, under a full confirming reading
   * no older than 60 s when the answer arrived. A missing or other value reads as false. Any other
   * field the shell adds is passed on as it is.
   */
  disk: boolean;
  /**
   * The relay's stamp of a sync route's 200 (client.md 3.8; X9): the page reports it once it has
   * applied the answer, and the shell's age then runs from the answer's arrival. Null for every
   * other answer; anything but a positive whole number reads as null.
   */
  stamp: number | null;
}

/** A residual place Windows may write the app's memory to, on a drive that is not confirmed (encryption-gate.md §2.3). */
export interface ResidualPlace {
  kind: ResidualKind;
  /** Its drive's letter, such as "D"; null when none could be told. */
  drive: string | null;
}

/** Why the drive's protection is not confirmed (encryption-gate.md §3.11). */
export type ProtectionReason = "off" | "clearKey" | "converting" | "decrypting" | "suspended" | "locked" | "unknown";

interface StatusOf {
  /** The server this build talks to, as an origin. */
  server: string;
  /** Whether this build checks for updates. */
  updates: boolean;
  /** Where the copy may be kept (K17), as the shell's start decided it; it never changes within a process. A missing or unknown value reads as "memory". */
  copy: CopyMode;
  /** The drive letter the protection's reason concerns, such as "D"; null when none. */
  drive: string | null;
  /** A Disk process in which a reading of the drive refused since it started (encryption-gate.md §2.5). A missing or other value reads as false. */
  changed: boolean;
  /** This start removed a copy kept on the drive in Disk mode (§3.1, §5.3). A missing or other value reads as false. */
  removed: boolean;
  /** The residual places that are not confirmed (§2.3): only known kinds, each with a drive letter or null. */
  residual: ResidualPlace[];
  /**
   * With `refresh`, when the shell sent one: whether the server answered it with an answer of its
   * own, whatever it said (X13). Every such answer is noted for the sync's status
   * (`noteServerAnswered`, client.md 3.7); a network failure, no answer in time or a page that is
   * not the server's is not an answer.
   */
  answered?: boolean;
  /** With `write`: the sync write's permit (X8). */
  write?: WritePermit;
}

/**
 * session_status({write: true}): whether a sync write may go to the copy on the drive (X8; client.md
 * 3.3). The shell reads the drive first if its last full confirming reading is older than 45 s.
 */
export interface WritePermit {
  /** True only in a Disk process whose drive's protection has not changed, under a full confirming reading no older than 45 s. */
  ok: boolean;
  /** That reading's age when the status was given, in milliseconds; null when refused. The page refuses the write once this and the time since pass 60 s. */
  ageMs: number | null;
}

/** The latest reading of the drive's protection: why it did not confirm it, or null when it did. */
interface ProtectionOf {
  reason: ProtectionReason | null;
}

/** session_status: the session the shell holds, never its token (src-tauri/src/commands.rs, SessionState). */
export type SessionStatus =
  /** No session. `notice` says why, when the shell knows: the account ended (K3), until a sign-in claims the folder. */
  | (StatusOf & ProtectionOf & { state: "none"; notice?: "accountEnded" })
  /** A sign-out, a member switch or an ended account's removal is restarting the app (K2): nothing else is read or sent until it has. */
  | (StatusOf & ProtectionOf & { state: "restarting" })
  /** A newer app's session, or a newer app's web folder, kept as it is. */
  | (StatusOf & ProtectionOf & { state: "newer" })
  /**
   * A live or ended session this process does not use. `dataFolder`: the web view's folder is not
   * the one the shell chose, or that could not be told (8o); or a live session's member does not
   * own the window's folder, as after a start that read the record as absent or unreadable, or
   * between a member switch's record and its restart (LP1; RV-F1-1). `protection`: its web view
   * could not be set up to keep the team's data off the drive (8ab). Nothing of the session is
   * given; `reason` names the block (commands.rs's `SessionState::Blocked` and `Block`).
   */
  | (StatusOf & { state: "blocked"; reason: "dataFolder" | "protection" })
  /** A session that ended: hidden, with no snapshot. */
  | (StatusOf & ProtectionOf & { state: "ended"; userId: string; endedAt: number })
  | (StatusOf & ProtectionOf & {
      state: "live";
      userId: string;
      /** The device's times, in milliseconds since the epoch. */
      signedInAt: number;
      expiresAt: number;
      /** The server's session snapshot, or null when none is stored: a refresh then gives it. */
      snapshot: unknown;
      facts: unknown;
      /** With `refresh`: whether the server's answer updated the session. */
      refreshed?: boolean;
      /** With `refresh`: the server refused this version (426); the session is kept. */
      outdated?: boolean;
      /** With `refresh`, when the server's answer updated the session: the server's time, in milliseconds (K5; X10), which the start's adoption compares (client.md 3.9). */
      serverTime?: number;
    });

/** Why the window is locked (client.md 3.8): no pull applied in the session, the grace reached, the wall clock set back; "none" while it is not. */
export type ConnectionWhy = "never" | "grace" | "clockBack" | "none";

/** What woke the window: restored from minimised, activated, the session unlocked, the PC resumed, shown after being hidden. */
export type WakeKind = "restore" | "activate" | "unlock" | "resume" | "shown";

/**
 * connection_state's answer (src-tauri/src/connection.rs, Snapshot): the shell's connection state.
 * The shell decides the lock; the page reads it, and never decides it from its own clock.
 */
export interface ConnectionSnapshot {
  /** One more at every change a page acts on: the long-poll waits for a version above the one it has. */
  version: number;
  /** The session generation: each change of the session locks the window until a pull is applied in the new one. */
  generation: number;
  /** When the last applied pull's answer arrived, on the shell's wall clock; null before one in this session. */
  lastAppliedMs: number | null;
  /** How old that answer is: the larger of the shell's wall-clock and monotonic differences. */
  ageMs: number | null;
  /** True unless the shell said unlocked, with no reason. */
  locked: boolean;
  why: ConnectionWhy;
  graceMs: number;
  /** Not minimised, not hidden, the Windows session not locked and the PC not suspended. Focus never counts. */
  visible: boolean;
  /** The process's last wake, numbered from 1; null before the first. */
  wake: { seq: number; kind: WakeKind } | null;
  /** The app's own pages that finished loading in the process. */
  pageLoads: number;
  /** Those of the last 10 minutes, the process's first left out. */
  recentLoads: number;
  /** When the PC started, on the wall clock; null when the shell could not tell. */
  bootMs: number | null;
}

/** sign_in's answer: `{ok: true}` after a 200, otherwise the server's refusal, reduced to `{ok: false, error, message?, retryAfter?}`. Never the token. */
export interface SignInReply {
  status: number;
  body: unknown;
  /** Whether the app restarts now: true after another member's sign-in, which leaves the previous member's folder for a new one (8p). */
  restarting: boolean;
}

/** sign_out's answer. */
export interface SignedOut {
  /** Whether the app restarts now: true once the sign-out is made on this PC (K2). */
  restarting: boolean;
}

/** update_check: an update found and verified as offered, not yet installed. */
export interface UpdateInfo {
  version: string;
  current: string;
  notes: string | null;
  date: string | null;
}

const KNOWN_RESIDUAL: ReadonlySet<string> = new Set<string>(RESIDUAL_KINDS);

/** The residual places the shell gave: only entries of a known kind with a drive letter or null; anything else, none. */
function residualPlaces(given: unknown): ResidualPlace[] {
  if (!Array.isArray(given)) return [];
  return given.flatMap((entry: unknown): ResidualPlace[] => {
    if (typeof entry !== "object" || entry === null) return [];
    const { kind, drive } = entry as { kind?: unknown; drive?: unknown };
    if (typeof kind !== "string" || !KNOWN_RESIDUAL.has(kind)) return [];
    if (drive !== null && typeof drive !== "string") return [];
    return [{ kind: kind as ResidualKind, drive }];
  });
}

const REFUSED: WritePermit = Object.freeze({ ok: false, ageMs: null });

/** The permit the shell gave: granted only with a whole, non-negative age; anything else refused. */
function writePermit(given: unknown): WritePermit {
  if (typeof given !== "object" || given === null) return { ...REFUSED };
  const { ok, ageMs } = given as { ok?: unknown; ageMs?: unknown };
  if (ok !== true || typeof ageMs !== "number" || !Number.isSafeInteger(ageMs) || ageMs < 0) return { ...REFUSED };
  return { ok: true, ageMs };
}

/** A positive whole number, as the shell's stamps are; anything else, none. */
function stampOf(given: unknown): number | null {
  return typeof given === "number" && Number.isSafeInteger(given) && given > 0 ? given : null;
}

/** A whole number no smaller than `least`; anything else, null. */
function wholeOf(given: unknown, least: number): number | null {
  return typeof given === "number" && Number.isSafeInteger(given) && given >= least ? given : null;
}

const WHYS: ReadonlySet<string> = new Set<ConnectionWhy>(["never", "grace", "clockBack", "none"]);
const WAKES: ReadonlySet<string> = new Set<WakeKind>(["restore", "activate", "unlock", "resume", "shown"]);

/**
 * The connection state the shell gave, read so that a fault can only lock: unlocked only when the
 * shell says `locked: false` with the reason "none" (a lock with no reason, or an unknown one, reads
 * as "never"); in sight only when it says `visible: true`; counts and times only as whole numbers;
 * a wake only of a known kind, numbered from 1. An answer with no version is not understood: thrown
 * as `badResponse`, so that the page's loop waits before it asks again.
 */
function connectionOf(given: unknown): ConnectionSnapshot {
  const fields = typeof given === "object" && given !== null ? (given as Record<string, unknown>) : null;
  const version = fields ? wholeOf(fields.version, 0) : null;
  if (!fields || version === null) throw new NativeError("badResponse", "the shell's connection state was not understood");
  const named = typeof fields.why === "string" && WHYS.has(fields.why) ? (fields.why as ConnectionWhy) : "never";
  const why: ConnectionWhy = named === "none" && fields.locked !== false ? "never" : named;
  const wake = typeof fields.wake === "object" && fields.wake !== null ? (fields.wake as { seq?: unknown; kind?: unknown }) : null;
  const seq = wake ? wholeOf(wake.seq, 1) : null;
  const kind = wake && typeof wake.kind === "string" && WAKES.has(wake.kind) ? (wake.kind as WakeKind) : null;
  const bootMs = wholeOf(fields.bootMs, 1);
  return {
    version,
    generation: wholeOf(fields.generation, 0) ?? 0,
    lastAppliedMs: wholeOf(fields.lastAppliedMs, Number.MIN_SAFE_INTEGER),
    ageMs: wholeOf(fields.ageMs, 0),
    locked: why !== "none",
    why,
    graceMs: wholeOf(fields.graceMs, 0) ?? 0,
    visible: fields.visible === true,
    wake: seq !== null && kind !== null ? { seq, kind } : null,
    pageLoads: wholeOf(fields.pageLoads, 0) ?? 0,
    recentLoads: wholeOf(fields.recentLoads, 0) ?? 0,
    bootMs,
  };
}

/**
 * The session as the shell holds it; with `refresh`, a live session is first asked of the server
 * (or the shell's early check is joined); with `write`, the sync write's permit (X8). Every status,
 * the start's check's answer among them, is received here, and a refresh the server answered is
 * noted for the sync's status (X13). The copy's mode is "disk" only when the shell says so;
 * `changed` and `removed` are true only when it says so, and `residual` holds only the places it
 * names in full. `answered` is kept only as a boolean, `serverTime` only as a whole number on a live
 * session, and `write` only when asked for, refused unless the shell granted it in full.
 */
export async function sessionStatus(options: { refresh?: boolean; write?: boolean } = {}): Promise<SessionStatus> {
  const refresh = options.refresh === true;
  const status = await command<SessionStatus>("session_status", options.write === true ? { refresh, write: true } : { refresh });
  if (typeof status !== "object" || status === null) return status;
  const given = status as { state?: unknown; copy?: unknown; changed?: unknown; removed?: unknown; residual?: unknown; answered?: unknown; write?: unknown; serverTime?: unknown };
  if (given.answered === true) noteServerAnswered();
  const copy: CopyMode = given.copy === "disk" ? "disk" : "memory";
  const read: SessionStatus = { ...status, copy, changed: given.changed === true, removed: given.removed === true, residual: residualPlaces(given.residual) };
  const added = read as { answered?: boolean; write?: WritePermit; serverTime?: number };
  delete added.answered;
  delete added.write;
  delete added.serverTime;
  if (typeof given.answered === "boolean") added.answered = given.answered;
  if (options.write === true) added.write = writePermit(given.write);
  if (given.state === "live" && typeof given.serverTime === "number" && Number.isSafeInteger(given.serverTime)) added.serverTime = given.serverTime;
  return read;
}

/**
 * Signs in on the server. `attempt` is a UUID the page makes once for each typed attempt
 * (crypto.randomUUID()): the shell sends one request for it, and the same attempt sent again gets
 * the first one's answer (K11). The answer never carries the token, which the shell keeps.
 */
export function signIn(attempt: string, username: string, password: string): Promise<SignInReply> {
  return command<SignInReply>("sign_in", { attempt, username, password });
}

/**
 * Forgets the session on this device before anything touches the network (K2): the shell leaves the
 * member's folder for a new one with no owner, keeps the token only to end it, moves the members'
 * pictures out and restarts the app; the next process ends the session on the server.
 */
export async function signOut(): Promise<SignedOut> {
  const reply = await command<SignedOut>("sign_out");
  reportSignedOut();
  return reply;
}

/**
 * A request to one of the server's desktop endpoints, with the stored session: refused with nothing
 * sent where the session status blocks it (`dataFolder`, `protection`).
 */
export async function serverRequest(method: "GET" | "POST", path: string, body?: unknown): Promise<ServerReply> {
  let reply: ServerReply;
  try {
    reply = await command<ServerReply>("server_request", body === undefined ? { method, path } : { method, path, body });
  } catch (error) {
    if (error instanceof NativeError && error.kind === "signedOut") reportSignedOut();
    throw error;
  }
  // Only an answer that ended the stored session: never a bare 401 (K3).
  if (reply.ended === true) reportSignedOut();
  // Kept on the drive only when the shell marks it so (8ab): anything else, a missing mark included, is false.
  // Stamped only as the shell stamps (client.md 3.8): anything else is no stamp.
  if (typeof reply !== "object" || reply === null) return reply;
  const { disk, stamp } = reply as { disk?: unknown; stamp?: unknown };
  return { ...reply, disk: disk === true, stamp: stampOf(stamp) };
}

/**
 * The shell's connection state (client.md 3.8). With `applied`, the stamp of a sync answer the page
 * has applied (`ServerReply.stamp`): the shell takes it only if it relayed it in this session,
 * unspent and newer than the last one applied, and refuses it as `notRelayed` otherwise; it answers
 * at once. With `since`, the long-poll: the state once its version is above `since`, or after 30 s
 * as it is then. With neither, the state now. Read strictly (`connectionOf`).
 */
export async function connectionState(options: { applied?: number; since?: number } = {}): Promise<ConnectionSnapshot> {
  const args: Record<string, number> = {};
  if (options.applied !== undefined) args.applied = options.applied;
  if (options.since !== undefined) args.since = options.since;
  return connectionOf(await command<unknown>("connection_state", args));
}

export function updateCheck(): Promise<UpdateInfo | null> {
  return command<UpdateInfo | null>("update_check");
}

/** Downloads the update found by updateCheck, verifies its signature, installs it and restarts the app. */
export function updateInstall(): Promise<void> {
  return command<void>("update_install");
}
