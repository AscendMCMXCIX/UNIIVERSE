/*
  The desktop's server actions (docs/2.0/decisions/0012-desktop-action-call.md).

  The build replaces every "use server" module of the web app with calls to callServerAction
  (build/server-actions.ts), so a client component that imports saveLineupAction calls the server's
  own saveLineupAction, with the member's session, through the shell (POST /api/desktop/actions/run,
  src/server/desktop/action-call.ts). The device decides nothing: the action's own guard and checks
  run on the server. Around the call, this does what the web's action call does:
    - the arguments and the result cross as the action wire (src/lib/action-wire.ts);
    - an action that revalidated renders the page again (router.refresh());
    - redirect() inside the action navigates (pushed, as Next pushes an action's redirect), then
      rejects the call with a redirect marked as handled, so the router's boundary only remounts the
      caller (Next's createRedirectErrorForAction). Only to a path of this app: an answer that
      redirects anywhere else cannot be read;
    - after an action that changes the session itself (SESSION_ACTIONS: a temporary password made
      permanent, the first setup finished; 8v, desktop-session.md §3.14), the session is refreshed
      from the server (native's session_status with refresh) and the redirect loads as a new
      document (router/document.ts), which passes the start's gate again with the new session;
    - notFound() inside the action rejects with the not-found signal;
    - an action that threw rejects with the error the web's client gets in production: React's
      message for an error in a server render, and the server's digest, which its log names. So
      does an action whose result the wire cannot carry, as React's own serialiser fails on the
      web. Either way the page is rendered again first if the action revalidated before it
      failed, as Next sends the new tree with the error.

  What the web has no counterpart for fails with a DesktopActionError. Its kind says what the caller
  can rely on: only "no-answer" leaves open whether the action ran; every other kind means it did not.
  A 401 means signed out only when native says the answer ended the session it holds (`ended`, K3);
  a 401 for a session a newer sign-in had already replaced is "stale": nothing was done, and the
  same call can be made again. The certification account's 403 (ADR 0021's D2; the server side is
  8z) is "certification", with only its message, which names no product and no member.

  An export the desktop does on the device (NATIVE_ON_DESKTOP: the sign-in, 8t) never reaches this
  call: the build's stub runs the desktop's own function for it (onDevice, below), and this call
  refuses it, as it refuses every name the catalogue does not list.

  The cursor in the answer (after any action but a read) is the sync cursor that holds the write.
  The sync client (phase 9) is to wait for a pull to reach it before rendering the page again, so the
  device shows the change from its own copy; until then the page is rendered again at once.
*/
import { decodeWire, encodeWire, WireError } from "@/lib/action-wire";
import { desktopAction } from "@/lib/desktop-actions";
import { appPath } from "@/lib/return-path";
import { currentRouter } from "../router/context";
import { loadDocument } from "../router/document";
import { NotFoundSignal, RedirectSignal } from "../router/signals";
import { NativeError, serverRequest, sessionStatus } from "./native";
import { desktopLoginAction } from "./sign-in";

export const ACTION_ENDPOINT = "/api/desktop/actions/run";

export type ActionFailure =
  /** Nothing was sent: no connection could be made, or the shell is not there. */
  | "offline"
  /** Sent, but no answer that could be read came back: the action may have run. */
  | "no-answer"
  /** This device has no session any more. */
  | "signed-out"
  /** Refused for a session this device had already replaced with a newer sign-in: nothing was done, and the call can be made again. */
  | "stale"
  /** The certification account, which can only view (ADR 0021's D2): nothing was done. */
  | "certification"
  /** The server is not set up for sign-ins (its production setup is missing). */
  | "unavailable"
  /**
   * The app and the server are from different versions: the server does not know this action, or
   * no longer answers this version of the app (its minimum version, 426 "outdated").
   */
  | "outdated"
  /** The server or this build would not take the call as made (malformed, too large, not an action). */
  | "refused";

function messageFor(failure: ActionFailure, read: boolean): string {
  switch (failure) {
    case "offline":
      return "UNIIVERSE could not reach the server, so nothing was sent. Check the connection and try again.";
    case "no-answer":
      return read ? "The server did not answer. Try again." : "The server did not answer, so the change may or may not have been saved. Check before trying again.";
    case "signed-out":
      return "Your session has ended. Sign in again to continue.";
    case "stale":
      return "This was sent with an earlier sign-in, so nothing was done. Try again.";
    case "certification":
      return read ? "This isn't available to this account." : "This account can only view. Nothing was changed.";
    case "unavailable":
      return "The server is not available right now. Try again later.";
    case "outdated":
      return "This version of UNIIVERSE does not match the server's. Update the app to continue.";
    case "refused":
      return "The server could not take that request.";
  }
}

export class DesktopActionError extends Error {
  constructor(
    readonly failure: ActionFailure,
    /** The action's exported name. */
    readonly action: string,
    message: string,
  ) {
    super(message);
    this.name = "DesktopActionError";
  }
}

/*
  What the web's client receives for an action that threw, in production: React replaces the
  server's message with error #441 ("An error occurred in the Server Components render. The specific
  message is omitted in production builds…") and keeps the digest
  (react-server-dom-webpack-client.browser.production.js, resolveErrorProd).
*/
export const SERVER_ERROR_MESSAGE =
  "Minified React error #441; visit https://react.dev/errors/441 for the full message or use the non-minified dev environment for full errors and additional helpful warnings.";

function serverError(digest: string): Error & { digest: string } {
  const error = Object.assign(new Error(SERVER_ERROR_MESSAGE), { digest });
  error.stack = `Error: ${SERVER_ERROR_MESSAGE}`;
  return error;
}

type Answer =
  | { kind: "result"; result: unknown; refresh: boolean; cursor?: string }
  | { kind: "redirect"; url: string; refresh: boolean; cursor?: string }
  | { kind: "notFound"; refresh: boolean; cursor?: string };

/** The endpoint's 200 answer, read strictly; null for anything else. */
function readAnswer(body: unknown): Answer | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const fields = body as Record<string, unknown>;
  if (fields.ok !== true || typeof fields.refresh !== "boolean") return null;
  if (fields.cursor !== undefined && typeof fields.cursor !== "string") return null;
  const common = { refresh: fields.refresh, ...(typeof fields.cursor === "string" ? { cursor: fields.cursor } : {}) };
  const outcomes = ["result", "redirect", "notFound"].filter((key) => Object.hasOwn(fields, key));
  if (outcomes.length !== 1) return null;
  if (outcomes[0] === "result") return { kind: "result", result: fields.result, ...common };
  if (outcomes[0] === "notFound") return fields.notFound === true ? { kind: "notFound", ...common } : null;
  const redirect = fields.redirect as { url?: unknown; type?: unknown } | null;
  if (typeof redirect !== "object" || redirect === null || redirect.type !== "push") return null;
  // A path of this app, never another origin: the app's own window navigates only within the app.
  const url = typeof redirect.url === "string" ? appPath(redirect.url) : null;
  return url === null ? null : { kind: "redirect", url, ...common };
}

/**
 * The actions that change the session itself (desktop-session.md §3.14): after either, the session is
 * refreshed from the server and the redirect loads as a new document, so the start decides again
 * from the new session (the copy made once the password is permanent, the setup screen gone).
 */
export const SESSION_ACTIONS: readonly string[] = Object.freeze(["setPermanentPasswordAction", "finishSetupAction"]);

/** What an export of a "use server" module the desktop does not use does when called (NOT_ON_DESKTOP gives each reason). */
export function notOnDesktop(name: string): never {
  throw new DesktopActionError("refused", name, `${name} is not used by the desktop app.`);
}

/**
 * The desktop's own function for each export it does on the device, by the export's name: a fixed
 * map, whose names are NATIVE_ON_DESKTOP's (server-actions.test.ts holds them equal).
 */
export const ON_DEVICE: Readonly<Record<string, (...args: never[]) => Promise<unknown>>> = Object.freeze({
  loginAction: desktopLoginAction,
});

/** What an export the desktop does on the device does when called: the desktop's own function, with every argument. */
export async function onDevice(name: string, args: unknown[]): Promise<unknown> {
  const run = Object.hasOwn(ON_DEVICE, name) ? ON_DEVICE[name] : undefined;
  if (!run) throw new DesktopActionError("refused", name, `${name} is not done on the device by the desktop app.`);
  return run(...(args as never[]));
}

/** Calls the server's action `name` with `args`, as the web's client calls a server action. */
export async function callServerAction(name: string, args: unknown[]): Promise<unknown> {
  const entry = desktopAction(name);
  const read = entry?.kind === "read";
  const fail = (failure: ActionFailure, message = messageFor(failure, read)) => new DesktopActionError(failure, name, message);
  // The build stubs only catalogued actions; refusing others here as well keeps a mistake from reaching the server.
  if (!entry) throw fail("refused", `${name} is not an action the desktop can call.`);

  let wire: unknown;
  try {
    wire = encodeWire(args);
  } catch (error) {
    // What the action's types cannot hold (src/lib/desktop-actions.test.ts checks them): nothing is sent.
    if (error instanceof WireError) throw fail("refused", `UNIIVERSE could not send that request: ${error.message}.`);
    throw error;
  }

  let status: number;
  let body: unknown;
  let ended: boolean;
  try {
    ({ status, body, ended } = await serverRequest("POST", ACTION_ENDPOINT, { action: name, args: wire }));
  } catch (error) {
    if (!(error instanceof NativeError)) throw error;
    switch (error.kind) {
      case "unreachable":
      case "unavailable":
        throw fail("offline");
      case "signedOut":
        throw fail("signed-out");
      case "noAnswer":
      case "tooLarge":
      case "badResponse":
        // The request was sent; if an answer came, it could not be read.
        throw fail("no-answer");
      default:
        // A fault in this build that the shell refuses before sending (an address, a path, a method).
        throw fail("refused", `UNIIVERSE could not send that request (${error.kind}).`);
    }
  }

  if (status !== 200) {
    const fields: Record<string, unknown> = typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const code = fields.error;
    const digest = fields.digest;
    // The action ran, and threw ("failed") or returned what the wire cannot carry ("unanswerable").
    if (status === 500 && (code === "failed" || code === "unanswerable") && typeof digest === "string" && /^\d{1,20}$/.test(digest)) {
      if (fields.refresh === true) currentRouter()?.refresh();
      throw serverError(digest);
    }
    // Each of the endpoint's own refusals comes before the action runs (src/server/desktop/action-call.ts).
    // A 401 ended this device's session only when native says so (K3): one for a session a newer
    // sign-in had already replaced leaves the newer one, and the call can be made again.
    if (status === 401) throw fail(ended === true ? "signed-out" : "stale");
    if (status === 403 && code === "certification") throw fail("certification");
    if (status === 404) throw fail("outdated");
    if (status === 413) throw fail("refused", "That is too large to send to the server.");
    if (status === 503 && code === "unavailable") throw fail("unavailable");
    // The server's minimum desktop version (src/proxy.ts), whose answer is a contract with installed
    // desktops: only that answer says so; any other 426 is a refusal like the rest.
    if (status === 426 && code === "outdated") throw fail("outdated");
    if (status === 400) throw fail("refused");
    // Not the endpoint's answer (a gateway's timeout, a crashed function): the action may have run.
    if (status >= 500) throw fail("no-answer");
    throw fail("refused");
  }

  const answer = readAnswer(body);
  if (!answer) throw fail("no-answer");
  let result: unknown;
  if (answer.kind === "result") {
    try {
      result = decodeWire(answer.result);
    } catch {
      throw fail("no-answer");
    }
  }

  if (answer.kind === "redirect" && SESSION_ACTIONS.includes(name)) {
    // The session changed: native asks the server for it, then the redirect loads as a new document,
    // which passes the start's gate with the new session. A refresh that fails changes nothing here:
    // the new document's start checks the session itself.
    await sessionStatus({ refresh: true }).catch(() => undefined);
    return loadDocument(answer.url);
  }

  const router = currentRouter();
  // Refreshed before a redirect's navigation, so the navigation, the newer of the two, renders the new
  // address with its layouts rendered again (src/router/app.tsx).
  if (answer.refresh) router?.refresh();
  if (answer.kind === "redirect") {
    router?.push(answer.url);
    // With no router to navigate (not yet mounted), the router's boundary navigates when it catches it.
    throw new RedirectSignal(answer.url, "push", { handled: router !== null });
  }
  if (answer.kind === "notFound") throw new NotFoundSignal();
  return result;
}
