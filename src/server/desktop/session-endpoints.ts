import { unstable_rethrow } from "next/navigation";
import { explainLoginFailure } from "@/domain/login-messages";
import { getAppDb } from "@/server/bootstrap";
import { desktopRequest, runAsDesktopRequest } from "@/server/auth/desktop-request";
import { missingProductionSetup } from "@/server/auth/mode";
import { endDesktopSession, findSession } from "@/server/auth/sessions";
import { attemptSignIn, clientIp, createSessionForSignIn, type SignInRefusal } from "@/server/auth/sign-in";
import { desktopBearer } from "@/server/auth/token-shape";
import { fromBrowser } from "./browser";
import { DESKTOP_AGENT, desktopVersion } from "./client-version";
import { desktopServerFacts } from "./server-facts";
import { TOO_LARGE, answer, logDesktopStop, noLiveSession, readBody, runDesktopSessionCall, type DesktopRefusal, type DesktopRefusalReason } from "./session-call";

/*
  The desktop's session on the server (docs/2.0/PLAN.md, phase 8; ADR 0006; the server design §3.8 to
  §3.11): the shell signs in with a member's username and password and gets the desktop session's
  token once, refreshes its member's snapshot with that token, and ends the session with it. Behind
  POST and GET /api/desktop/session and POST /api/desktop/session/end.

  The sign-in checks the password exactly as the website's does (auth/sign-in.ts: the throttle, the
  stand-in hash, the 400 ms, one sentence for every account that cannot sign in) and opens a desktop
  session through the locked opening, so a change of the account that races it refuses it or ends it.
  Its answers:
    200 { ok: true, token, session, facts, serverTime, expiresAt }
        the token ("d1.", the one time it is ever sent), the session as the website builds it
        (sessionFromUser), the server's facts (./server-facts.ts), and the server's time and the
        session's end, in whole milliseconds since the epoch (PLAN-phase8 K5);
    400 bad-request (an Authorization or Cookie header, a body that is not a JSON object of strings),
    400 incomplete (an empty username or password), 401 credentials (every other refusal of the
    account: a wrong password, an unknown, inactive or passwordless account, an expired temporary
    password, a password changed during the sign-in), 403 browser, 413 too-large, 415 bad-request (a
    media type other than JSON), 429 throttled (with Retry-After), 503 unavailable.
  The certification account (auth/certification-account.ts; PLAN-phase8 8z) signs in here alone, and
  only with its open window's password; otherwise it gets the credentials refusal every account that
  cannot sign in gets. Its refresh is let through the prelude, which refuses its session at every
  endpoint that does not (403 certification).
  No refusal tells the device to delete anything (K3): only the refresh's and the action call's
  account-ended does. The refresh's answers are the action call's: 200 { ok: true, session, facts,
  serverTime, expiresAt } (never the token, and the end never moves: there is no renewal), or 401
  signed-out or account-ended, 403 browser, 503 unavailable. The sign-out answers 200 { ok: true } for
  any desktop bearer token, whether or not a session matched, so the shell can repeat one that never
  reached the server; it reads no body and looks up no session.

  Every answer is JSON, kept by no cache (no-store, and Pragma for HTTP/1.0 caches), and none sets a
  cookie or carries a CORS header. A refusal logs nothing; a failure logs one line (logDesktopStop):
  the stage, the digest and the error's code, never a username, a password, a token or a message. The
  body's own parse error is dropped unread, because V8's message quotes the input. Not a "use server"
  module: every export of one becomes an action anyone can call.
*/

/** The largest sign-in body read: a username and a password, with room to spare. */
export const SIGN_IN_BODY_LIMIT = 4096;

/** Every answer's headers beside the JSON type and no-store: nothing between keeps a session's answer. */
const NO_CACHE = { pragma: "no-cache" } as const;

const reply = (status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) => answer(status, body, { ...NO_CACHE, ...headers });

/** The refusals the refresh and the sign-out share with the action call. */
function sessionRefusal(status: DesktopRefusal, reason?: DesktopRefusalReason): Response {
  if (status === 403) return reply(403, { ok: false, error: reason === "certification" ? "certification" : "browser" });
  if (status === 401) return reply(401, { ok: false, error: reason === "account-ended" ? "account-ended" : "signed-out" });
  return reply(503, { ok: false, error: "unavailable" });
}

/** Whether a Content-Type is JSON's: application/json, in any letter case, with or without parameters. */
export function isJsonMediaType(value: string | null): boolean {
  return value !== null && value.split(";", 1)[0]!.trim().toLowerCase() === "application/json";
}

/**
 * The sign-in's two fields, from a body of at most SIGN_IN_BODY_LIMIT bytes of strict UTF-8 holding a
 * JSON object: a missing field reads as "", an unknown one is ignored, and one that is not a string
 * refuses the body ("bad-request"), as does anything that is not such an object. "too-large" past the
 * limit, without reading further. A body that cannot be read at all throws.
 */
export async function readSignIn(request: Request): Promise<{ username: string; password: string } | "bad-request" | "too-large"> {
  const text = await readBody(request, SIGN_IN_BODY_LIMIT);
  if (text === TOO_LARGE) return "too-large";
  if (text === null) return "bad-request";
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    // Dropped, never logged: the parser's message quotes what was sent.
    return "bad-request";
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return "bad-request";
  const fields = { username: "", password: "" };
  for (const name of ["username", "password"] as const) {
    if (!Object.hasOwn(body, name)) continue;
    const value = (body as Record<string, unknown>)[name];
    if (typeof value !== "string") return "bad-request";
    fields[name] = value;
  }
  return fields;
}

/**
 * The agent a desktop session's row keeps: the shell's product token and its version, rebuilt from
 * what was read (client-version.ts), without build metadata or anything after it; "" for any other
 * agent. So no free text from a client reaches the table (ADR 0006).
 */
export function storedDesktopAgent(userAgent: string | null | undefined): string {
  const version = desktopVersion(userAgent);
  if (!version) return "";
  return `${DESKTOP_AGENT}/${version.core.join(".")}${version.prerelease.length > 0 ? `-${version.prerelease.join(".")}` : ""}`;
}

/** The sign-in core's refusal, as the desktop is told it. */
function refusedSignIn(refusal: SignInRefusal): Response {
  if (refusal.code === "throttled") return reply(429, { ok: false, error: "throttled", message: refusal.message, retryAfter: refusal.retryAfter }, { "retry-after": String(refusal.retryAfter) });
  if (refusal.code === "incomplete") return reply(400, { ok: false, error: "incomplete", message: refusal.message });
  return reply(401, { ok: false, error: "credentials", message: refusal.message });
}

/** POST /api/desktop/session: a member's username and password for a desktop session's token. */
export async function desktopSignIn(request: Request): Promise<Response> {
  // A browser never reaches the desktop's sign-in, whatever it carries.
  if (fromBrowser(request.headers)) return reply(403, { ok: false, error: "browser" });
  // The shell's sign-in sends no credentials of its own, so nothing that holds a session (the page's
  // server_request always sends a bearer token) can sign in through here.
  if (request.headers.has("authorization") || request.headers.has("cookie")) return reply(400, { ok: false, error: "bad-request" });
  // A deployment missing its production setup answers before it opens any database (auth/mode.ts).
  if (missingProductionSetup().length > 0) return reply(503, { ok: false, error: "unavailable" });
  if (!isJsonMediaType(request.headers.get("content-type"))) return reply(415, { ok: false, error: "bad-request" });
  try {
    const read = await readSignIn(request);
    if (read === "too-large") return reply(413, { ok: false, error: "too-large" });
    if (read === "bad-request") return reply(400, { ok: false, error: "bad-request" });
    const db = await getAppDb();
    // A desktop request with no token: nothing the sign-in runs can start or end a browser session, or read a cookie.
    return await runAsDesktopRequest(null, async () => {
      const checked = await attemptSignIn(db, { username: read.username, password: read.password, ip: clientIp(request.headers), client: "desktop" });
      if (!checked.ok) return refusedSignIn(checked);
      const facts = desktopServerFacts();
      const opened = await createSessionForSignIn(db, checked.user, { client: "desktop", userAgent: storedDesktopAgent(request.headers.get("user-agent")) });
      if (!opened) {
        // The account changed between the check and the opening: the answer every refused account gets, after the same wait.
        await new Promise((resolve) => setTimeout(resolve, 400));
        return reply(401, { ok: false, error: "credentials", message: explainLoginFailure(read.username) });
      }
      return reply(200, { ok: true, token: opened.token, session: opened.session, facts, serverTime: Date.now(), expiresAt: opened.expiresAt.getTime() });
    });
  } catch (error) {
    unstable_rethrow(error);
    // The body, the database, the check, the facts or the opening failed: nothing was opened (the opening rolls back).
    logDesktopStop("[desktop session] sign-in stopped", error);
    return reply(503, { ok: false, error: "unavailable" });
  }
}

/** GET /api/desktop/session: the member's snapshot again, for the session the bearer token names. */
export async function desktopSessionSnapshot(request: Request): Promise<Response> {
  return runDesktopSessionCall(
    request,
    async (db, session) => {
      // The prelude found the token's live session; this lookup gives its end, which never moves.
      const token = desktopRequest()?.token ?? null;
      const found = token ? await findSession(db, token) : null;
      // Gone since the prelude's lookup (ended, or its account ended): answered as the prelude answers (K3).
      if (!found) return token ? noLiveSession(db, token, sessionRefusal) : sessionRefusal(401);
      return reply(200, { ok: true, session, facts: desktopServerFacts(), serverTime: Date.now(), expiresAt: found.endsAt.getTime() });
    },
    sessionRefusal,
    "[desktop session] the snapshot stopped",
    // The refresh reads only the session the token names, the certification account's fixed one included.
    { certification: "allow" },
  );
}

/** POST /api/desktop/session/end: ends the desktop session the bearer token names, live or not; idempotent. */
export async function desktopSignOut(request: Request): Promise<Response> {
  // A browser never reaches the desktop's sign-out, whatever it carries.
  if (fromBrowser(request.headers)) return sessionRefusal(403);
  const token = desktopBearer(request.headers.get("authorization"));
  if (!token) return sessionRefusal(401);
  if (missingProductionSetup().length > 0) return sessionRefusal(503);
  try {
    const db = await getAppDb();
    // Its own row alone, live or ended, and no note: the PC itself ended it (auth/sessions.ts).
    await runAsDesktopRequest(token, () => endDesktopSession(db, token));
  } catch (error) {
    unstable_rethrow(error);
    // Nothing was ended: the device keeps the token, to send again.
    logDesktopStop("[desktop session] sign-out stopped", error);
    return sessionRefusal(503);
  }
  return reply(200, { ok: true });
}
