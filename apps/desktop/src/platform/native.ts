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
  /** The web view does not use the data folder the shell chose, or that could not be told (8o): a sign-in sent nothing. */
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
  | "restarting";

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
]);

export class NativeError extends Error {
  constructor(
    readonly kind: NativeErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "NativeError";
  }
}

function asNativeError(error: unknown): NativeError {
  if (error instanceof NativeError) return error;
  if (typeof error === "object" && error !== null) {
    const { kind, message } = error as { kind?: unknown; message?: unknown };
    if (typeof kind === "string" && KINDS.has(kind) && typeof message === "string") return new NativeError(kind as NativeErrorKind, message);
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
  /** A live or ended session this process does not use: the web view's folder is not the one the shell chose, or that could not be told (8o). Nothing of the session is given; `reason` names the block. */
  | (StatusOf & { state: "blocked"; reason: "dataFolder" })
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
    });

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

/**
 * The session as the shell holds it; with `refresh`, a live session is first asked of the server
 * (or the shell's early check is joined). The copy's mode is "disk" only when the shell says so.
 */
export async function sessionStatus(options: { refresh?: boolean } = {}): Promise<SessionStatus> {
  const status = await command<SessionStatus>("session_status", { refresh: options.refresh === true });
  if (typeof status !== "object" || status === null) return status;
  const copy: CopyMode = (status as { copy?: unknown }).copy === "disk" ? "disk" : "memory";
  return { ...status, copy };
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

/** A request to one of the server's desktop endpoints, with the stored session. */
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
  return reply;
}

export function updateCheck(): Promise<UpdateInfo | null> {
  return command<UpdateInfo | null>("update_check");
}

/** Downloads the update found by updateCheck, verifies its signature, installs it and restarts the app. */
export function updateInstall(): Promise<void> {
  return command<void>("update_install");
}
