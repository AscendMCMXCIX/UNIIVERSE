/*
  The desktop's sign-in (PLAN-phase8 8t; desktop-session.md §3.12). The web's form
  (src/app/login/login-form.tsx) is the desktop's too, unchanged: it calls loginAction through
  useActionState, with its pending state, its error alert and the hidden `next`. The desktop's build
  runs desktopLoginAction in loginAction's place (NATIVE_ON_DESKTOP, src/lib/desktop-actions.ts;
  build/server-actions.ts and server-actions.ts, onDevice), so the sign-in goes through the shell's
  sign_in, which keeps the session's token in the operating system's store and never gives it to the
  page (ADR 0006).
    - One attempt id for each submit (crypto.randomUUID()): the shell sends one request for it, and
      the same id again gets the first outcome without one (K11).
    - Once the shell holds the session, `next` loads as a new document (router/document.ts), through
      the web's own rule for where a sign-in returns (src/lib/return-path.ts). The start then runs
      again with the session native holds, and its gate and decision send the member on: a
      temporary password to /welcome (row 11), a setup still to finish to the website's (row 12).
    - A 200 that restarts the app (another member's sign-in, 8p) leaves the page as it is: the shell
      hides the window and restarts the process moments later, so the form stays pending.
    - Anything else gives the form a message, and the username to show again, never the password.
      The server's own refusals show its text (the throttle, empty fields, a wrong password); the
      rest have the page's, below, by status or by the shell's error kind. None names the product
      or the member: on a shared Windows account the next person at the PC reads them.
    - Nothing here deletes anything (K3): a wrong password, at a PC anyone can sit at, never removes
      a member's data. The shell itself changes nothing for a refusal.
    - A username or password longer than the shell takes is not sent: the shell would refuse it
      with the kind it gives an answer too large to read (src-tauri/src/error.rs, TooLong), whose
      message would be wrong here. No account has one (the web's own limits are far below), so it
      reads as a wrong one, in the web's words.
*/
import type { loginAction, LoginState } from "@/server/actions/auth";
import { explainLoginFailure } from "@/domain/login-messages";
import { safeReturnPath } from "@/lib/return-path";
import { loadDocument } from "../router/document";
import { PROTECTION_ADVICE } from "./device-advice";
import { NativeError, signIn, type NativeErrorKind, type SignInReply } from "./native";

/** The longest username the shell sends, in UTF-8 bytes (src-tauri/src/commands.rs, MAX_USERNAME_BYTES). */
export const MAX_USERNAME_BYTES = 256;
/** The longest password the shell sends, in UTF-8 bytes (src-tauri/src/commands.rs, MAX_PASSWORD_BYTES). */
export const MAX_PASSWORD_BYTES = 1_024;

/** The page's messages (desktop-session §3.12, and for the identity changes local-protection §3.3-3.4). */
export const SIGN_IN_MESSAGES = {
  unreachable: "Signing in needs a connection to the server. Check this PC's internet connection and try again.",
  noAnswer: "The server did not answer. Try again in a few minutes.",
  /** 503: the server is not set up for sign-ins. */
  unavailable: "Sign-in is not available on the server right now. Try again later.",
  /** badResponse, tooLarge: the shell could not read the server's answer. */
  unreadable: "The server's answer could not be read. Try again later; if it keeps happening, update the app.",
  credentialStore: "Windows could not keep your sign-in (Credential Manager). Restart the app and try again.",
  origin: "This installation has no valid server address. Install it again from your team's website.",
  /** 426: the server's version gate (the sign-in is exempt today; kept for safety). */
  outdated: "This version is too old to sign in. Update it from your team's website.",
  /**
   * The shell's folder check did not give `own` (commands.rs, sign_in_attempt): WebView2's data
   * folder elsewhere (a variable, a policy or a link moved it), or not known (row 11's state file
   * that could not be read, a start that fell back or could not end the record, a check that failed
   * or did not answer in time). With no record the sign-in form shows, so every cause meets the
   * member here: the text names none of them and no sign-out, opens as the start's stop for the same
   * block (session-screens.ts), and gives the steps: reopening the app clears the causes that pass,
   * and an administrator can look for what moves the folder (RV-E-B5).
   */
  dataFolder: "The app's folder on this PC could not be prepared, so signing in is turned off. Close and reopen the app. If this happens again, an administrator of this PC can check for a policy, an environment variable or a link that moves Microsoft Edge WebView2's data folder.",
  sessionChanged: "This PC signed in or out again while your sign-in was on its way, so it was not kept. Sign in again.",
  storage: "This PC could not save your sign-in, so it was not kept. Restart the app and try again.",
  restarting: "The app is restarting. Sign in again once it has opened.",
  /**
   * encryption-gate.md §3.2 and §5.7: the web view could not be set up to keep the team's data off
   * the drive. Its text is the device advice's, with the stop's steps (device-advice.ts; RV-G2-A2).
   */
  protection: PROTECTION_ADVICE.signInOff,
  /** invalid, and anything else. */
  failed: "Signing in failed. Try again in a few minutes.",
} as const;

const bytes = (text: string) => new TextEncoder().encode(text).length;

/** The message for a sign-in the shell could not carry out, by its error's kind (null: not the shell's error). */
function nativeFailure(kind: NativeErrorKind | null): string {
  switch (kind) {
    case "unreachable":
      return SIGN_IN_MESSAGES.unreachable;
    case "noAnswer":
      return SIGN_IN_MESSAGES.noAnswer;
    case "badResponse":
    case "tooLarge":
      return SIGN_IN_MESSAGES.unreadable;
    case "credentialStore":
      return SIGN_IN_MESSAGES.credentialStore;
    case "origin":
      return SIGN_IN_MESSAGES.origin;
    case "dataFolder":
      return SIGN_IN_MESSAGES.dataFolder;
    case "sessionChanged":
      return SIGN_IN_MESSAGES.sessionChanged;
    case "storage":
      return SIGN_IN_MESSAGES.storage;
    case "restarting":
      return SIGN_IN_MESSAGES.restarting;
    case "protection":
      return SIGN_IN_MESSAGES.protection;
    // Phase 9's copy-only routes' kinds, and the connection state's: never a sign-in's.
    case "protectionChanged":
    case "protectionUnread":
    case "notRelayed":
    case "invalid":
    case "path":
    case "method":
    case "signedOut":
    case "update":
    case "refused":
    case "unavailable":
    case null:
      return SIGN_IN_MESSAGES.failed;
  }
}

/**
 * The message for a refused sign-in: the server's own text when it gives one ({ok: false, error,
 * message?, retryAfter?}, as the shell passes it on), otherwise the page's for its status. A 503 and
 * a 426 are the page's whatever their body.
 */
function refusalMessage(reply: SignInReply): string {
  if (reply.status === 503) return SIGN_IN_MESSAGES.unavailable;
  if (reply.status === 426) return SIGN_IN_MESSAGES.outdated;
  const body: unknown = reply.body;
  const message = typeof body === "object" && body !== null && "message" in body && typeof body.message === "string" ? body.message.trim() : "";
  return message || SIGN_IN_MESSAGES.failed;
}

/** loginAction on the desktop: the same form state, through the shell's sign_in. */
export const desktopLoginAction = async function desktopLoginAction(_prev: LoginState, form: FormData): Promise<LoginState> {
  const username = String(form.get("username") ?? "");
  const password = String(form.get("password") ?? form.get("secret") ?? "");
  // No page asked for, or one off the app: "/" sends each account to its own start page, as on the web.
  const next = safeReturnPath(String(form.get("next") ?? ""));
  const values = { username };
  if (bytes(username) > MAX_USERNAME_BYTES || bytes(password) > MAX_PASSWORD_BYTES) return { error: explainLoginFailure(username), values };
  let reply: SignInReply;
  try {
    reply = await signIn(crypto.randomUUID(), username, password);
  } catch (error) {
    return { error: nativeFailure(error instanceof NativeError ? error.kind : null), values };
  }
  if (reply.status !== 200) return { error: refusalMessage(reply), values };
  // The window is hidden and the process restarts within moments (8p): nothing more to show.
  if (reply.restarting) return new Promise<never>(() => {});
  return loadDocument(next);
} satisfies typeof loginAction;
