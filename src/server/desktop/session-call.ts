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
    - the database or the session's lookup failing: 503, and the server logs the error with its
      digest. The token and the request are never logged.
  A 401 says the session is over; a 503 says the server cannot answer now, so a device keeps its
  token. Then the endpoint's work, with the database and the session, still inside the desktop
  request. Each endpoint words its own refusals: the action call's JSON, the pictures' empty answers.
*/

/** The prelude's refusals: no session asks (401), or the server cannot answer (503). */
export type DesktopRefusal = 401 | 503;

/** As Next digests an error in production: a hash of its message and stack, never the text itself. */
export function errorDigest(error: unknown): string {
  const text = error instanceof Error ? error.message + (error.stack ?? "") : String(error);
  let hash = 5381;
  for (let i = text.length; i > 0; ) hash = (hash * 33) ^ text.charCodeAt(--i);
  return String(hash >>> 0);
}

/**
 * Runs `work` for the member the request's bearer token names, or answers `refusal(status)` before
 * it. `stopped` begins the line logged when the database or the session's lookup fails, e.g.
 * "[desktop action] the call stopped before its action".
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
      const digest = errorDigest(error);
      console.error(`${stopped} (digest ${digest}):`, error);
      return refusal(503);
    }
    return work(db, session);
  });
}
