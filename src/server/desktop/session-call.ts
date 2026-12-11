import { unstable_rethrow } from "next/navigation";
import { getAppDb } from "@/server/bootstrap";
import { bearerToken, runAsDesktopRequest } from "@/server/auth/desktop-request";
import { missingProductionSetup } from "@/server/auth/mode";
import { getAuthState, type Session } from "@/server/auth/session";
import type { Db } from "@/server/db/types";

/*
  Who is asking, for every desktop endpoint that acts for the device's member: the action call
  (src/server/desktop/action-call.ts) and the members' pictures (src/app/api/desktop/images/).
  One prelude, so each answers the same way before its own work (docs/2.0/decisions/0012-desktop-action-call.md):
    - no bearer token, or a malformed one: 401, before anything else;
    - a deployment missing its production setup: 503, before it opens any database (auth/mode.ts);
    - then, inside a desktop request (auth/desktop-request.ts), where the bearer token alone decides
      who is asking and nothing reads or sets a cookie: the server in locked mode, 503; no live
      session for the token (none, expired, revoked, or a deactivated account's), 401;
    - the database or the session's lookup failing: 503.
  A 401 says the session is over; a 503 says the server cannot answer now, so a device keeps its
  token. Then the endpoint's work, with the database and the session, still inside the desktop
  request. Each endpoint words its own refusals: the action call's JSON, the pictures' empty answers.
  Work that fails is answered 503 too: a picture's read with the database failing under it, say.
  So work that may change something answers its own failures, as the action call does before its
  action and after it, whatever the action threw, since a 503 tells the device that nothing ran.
  Next's own control flow thrown in the work (notFound(), redirect()) is no failure, and goes on
  to Next.

  A failure, before the work or in it, is logged as one line: `stopped`, the error's digest and
  its code (failureCode), nothing else of it. Never its message, query, parameters or stack: a
  failed query's error (drizzle's DrizzleQueryError, "Failed query: … params: …", with the
  driver's error as its cause) carries the values the query was given: the token's hash or the
  member's account id when the session's lookup fails, the picture's id when its read does. The
  host's logs are out of any erasure's reach. The token and the request are never logged.
*/

/** The prelude's refusals: no session asks (401), or the server cannot answer (503). */
export type DesktopRefusal = 401 | 503;

/**
 * As Next digests an error in production: a hash of its message and stack, never the text itself. Any value thrown
 * gets one, even one no text can be made of (an object with no prototype, a revoked proxy): it never throws.
 */
export function errorDigest(error: unknown): string {
  let text: string;
  try {
    text = error instanceof Error ? error.message + (error.stack ?? "") : String(error);
  } catch {
    text = "unreadable";
  }
  let hash = 5381;
  for (let i = text.length; i > 0; ) hash = (hash * 33) ^ text.charCodeAt(--i);
  return String(hash >>> 0);
}

/** A database's SQLSTATE (42P01) or a system's or driver's code (ECONNRESET, CONNECTION_CLOSED). */
const CODE = /^[A-Z0-9_]{2,40}$/;
/** An error's kind, as a class names it (TypeError, DrizzleQueryError). */
const KIND = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

/**
 * What a failure was, in words that name nobody: the first code found on the error or on what
 * caused it (a SQLSTATE such as 42P01, a code such as ECONNRESET), or else the kind of the deepest
 * error in that chain ("TypeError"; a plain error's own, "Error"). Never its message, query,
 * parameters or stack, which can name a member. Anything else thrown is named by its type alone
 * ("string").
 */
export function failureCode(error: unknown): string {
  try {
    if (typeof error !== "object" || error === null) return error === null ? "null" : typeof error;
    let kind = "unknown";
    let at: unknown = error;
    for (let depth = 0; depth < 5 && typeof at === "object" && at !== null; depth++) {
      const { code, name } = at as { code?: unknown; name?: unknown };
      if (typeof code === "string" && CODE.test(code)) return code;
      if (typeof name === "string" && KIND.test(name)) kind = name;
      at = (at as { cause?: unknown }).cause;
    }
    return kind;
  } catch {
    // An error whose fields cannot be read is still answered and logged.
    return "unknown";
  }
}

/** The one line a stopped request logs: `stopped`, the error's digest and its code, nothing else of it. */
function logStopped(stopped: string, error: unknown): void {
  console.error(`${stopped} (digest ${errorDigest(error)}): ${failureCode(error)}`);
}

/**
 * Runs `work` for the member the request's bearer token names, or answers `refusal(status)` before
 * it, or `refusal(503)` when `work` fails. `stopped` begins the line logged when the database, the
 * session's lookup or `work` fails, e.g. "[desktop action] the call stopped before its action".
 */
export async function runDesktopSessionCall(request: Request, work: (db: Db, session: Session) => Promise<Response>, refusal: (status: DesktopRefusal) => Response, stopped: string): Promise<Response> {
  const token = bearerToken(request.headers.get("authorization"));
  if (!token) return refusal(401);
  // A deployment missing its production setup answers before it opens any database (auth/mode.ts).
  if (missingProductionSetup().length > 0) return refusal(503);
  return runAsDesktopRequest(token, async () => {
    let db: Db;
    let session: Session;
    try {
      db = await getAppDb();
      const auth = await getAuthState(db);
      if (auth.mode === "locked") return refusal(503);
      if (!auth.session) return refusal(401);
      session = auth.session;
    } catch (error) {
      // The database or the session's lookup failed: nothing ran, and the device keeps its token.
      logStopped(stopped, error);
      return refusal(503);
    }
    try {
      return await work(db, session);
    } catch (error) {
      // Next's own control flow (notFound(), redirect()) is not a failure: Next answers it, as before.
      unstable_rethrow(error);
      // The endpoint's own work failed, a picture's read say: answered as the server's, not Next's 500.
      logStopped(stopped, error);
      return refusal(503);
    }
  });
}
