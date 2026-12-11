/*
  The native shell's commands, typed, in the only module that calls them (docs/2.0/decisions/0002-desktop-shell.md).

  Each command is granted by name in src-tauri/capabilities/main.json and checks its own arguments
  again (src-tauri/src/server.rs: the server, the paths, the methods, the token), so nothing here is
  a security boundary. It is the one place where the page's code meets the shell, and the one place
  their contract is written down: a command's arguments and answer here match its Rust signature in
  src-tauri/src/commands.rs.

  Errors: a failed command answers { kind, message } (src-tauri/src/error.rs), which becomes a
  NativeError whose kind code branches on and whose message is for people. A command the shell
  refuses before running it (one the capability does not grant) answers with a plain string, which
  becomes the kind "refused". Outside the shell (a browser, the client's browser tests without a
  stand-in) every command fails with the kind "unavailable", and nothing is sent anywhere.
*/
import { invoke } from "@tauri-apps/api/core";

export type NativeErrorKind =
  /** This build has no usable server address, or the credential store could not be opened. */
  | "origin"
  /** Not one of the server's desktop endpoints. */
  | "path"
  /** A method other than GET or POST. */
  | "method"
  /** No session is stored on this device. */
  | "signedOut"
  | "credentialStore"
  /** No connection could be made: nothing was sent. */
  | "unreachable"
  /** The request may have reached the server, but no complete answer came back: what it did is not known. */
  | "noAnswer"
  | "badResponse"
  | "tooLarge"
  | "update"
  /** The shell refused the command itself (not granted). */
  | "refused"
  /** Not running in the shell. */
  | "unavailable";

const KINDS: ReadonlySet<string> = new Set<NativeErrorKind>(["origin", "path", "method", "signedOut", "credentialStore", "unreachable", "noAnswer", "badResponse", "tooLarge", "update", "refused", "unavailable"]);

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
  The session's end. The shell forgets the token when the server answers 401, and has none once
  signed out; either way the page learns of it here, whichever request found out first, so the app
  can ask for a sign-in (phase 8) rather than fail call by call.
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

/** A server answer as the shell passes it on: the status and the JSON body (null for an empty or unreadable error answer). */
export interface ServerReply {
  status: number;
  body: unknown;
}

/** session_status. */
export interface SessionStatus {
  signedIn: boolean;
  /** The server this build talks to, as an origin. */
  server: string;
  /** Whether this build checks for updates. */
  updates: boolean;
}

/** update_check: an update found and verified as offered, not yet installed. */
export interface UpdateInfo {
  version: string;
  current: string;
  notes: string | null;
  date: string | null;
}

export function sessionStatus(): Promise<SessionStatus> {
  return command<SessionStatus>("session_status");
}

/** Signs in on the server; the answer comes back without the token, which the shell keeps. */
export function signIn(username: string, password: string): Promise<ServerReply> {
  return command<ServerReply>("sign_in", { username, password });
}

/** Ends the session on the server when it can be reached, and forgets it on this device either way. */
export async function signOut(): Promise<void> {
  await command<null>("sign_out");
  reportSignedOut();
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
  if (reply.status === 401) reportSignedOut();
  return reply;
}

export function updateCheck(): Promise<UpdateInfo | null> {
  return command<UpdateInfo | null>("update_check");
}

/** Downloads the update found by updateCheck, verifies its signature, installs it and restarts the app. */
export function updateInstall(): Promise<void> {
  return command<void>("update_install");
}
