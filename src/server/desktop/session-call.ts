import { unstable_rethrow } from "next/navigation";
import { getAppDb } from "@/server/bootstrap";
import { runAsDesktopRequest } from "@/server/auth/desktop-request";
import { missingProductionSetup } from "@/server/auth/mode";
import { getAuthState, type Session } from "@/server/auth/session";
import { accountEnded } from "@/server/auth/sessions";
import { desktopBearer } from "@/server/auth/token-shape";
import type { Db } from "@/server/db/types";
import { fromBrowser } from "./browser";

/*
  Who is asking, for every desktop endpoint that acts for the device's member: the action call
  (src/server/desktop/action-call.ts), the members' pictures (src/app/api/desktop/images/) and the
  session's refresh (src/server/desktop/session-endpoints.ts).
  One prelude, so each answers the same way before its own work (docs/2.0/decisions/0012-desktop-action-call.md):
    - a request from a browser (an Origin or Sec-Fetch-Site header: ./browser.ts): 403, before
      anything else, so no web page can make its visitors' browsers call it;
    - no desktop bearer token ("Bearer d1.<43 characters>": auth/token-shape.ts), a website
      session's included: 401;
    - a deployment missing its production setup: 503, before it opens any database (auth/mode.ts);
    - then, inside a desktop request (auth/desktop-request.ts), where the bearer token alone decides
      who is asking and nothing reads or sets a cookie: the server in locked mode, 503; no live
      desktop session for the token (none, expired, revoked, or a deactivated account's), 401, and
      401 "account-ended" when the token's account has ended since (deactivated, deleted or erased,
      or reactivated with a new temporary password: auth/sessions.ts's accountEnded, docs/2.0/PLAN.md,
      phase 8, K3), which tells the device to remove the member's data;
    - the database or the session's lookup failing: 503;
    - the certification account's session (auth/certification-account.ts; PLAN-phase8 8z): 403
      "certification" before the endpoint's work, unless the endpoint lets it through with the last
      argument, { certification: "allow" }, and answers it itself: the action call (which refuses it
      for every action) and the session's refresh do; the pictures do not
      (src/app/desktop-routes.test.ts holds the list).
  A 401 says the session is over; a 503 says the server cannot answer now, so a device keeps its
  token. Then the endpoint's work, with the database and the session, still inside the desktop
  request. Each endpoint words its own refusals: the action call's JSON, the pictures' empty answers.
  Work that fails is answered 503 too: a picture's read with the database failing under it, say.
  So work that may change something answers its own failures, as the action call does before its
  action and after it, whatever the action threw, since a 503 tells the device that nothing ran.
  Next's own control flow thrown in the work (notFound(), redirect()) is no failure, and goes on
  to Next.

  A failure, before the work or in it, is logged as one line (logDesktopStop): the stage, the
  error's digest and its code (failureCode), nothing else of it (ADR 0025). Never its message, query,
  parameters or stack: a failed query's error (drizzle's DrizzleQueryError, "Failed query: … params:
  …", with the driver's error as its cause) carries the values the query was given: the token's hash
  or the member's account id when the session's lookup fails, the picture's id when its read does.
  The host's logs are out of any erasure's reach. The token and the request are never logged.
*/

/** The prelude's refusals: a browser asks (403), no session asks (401), or the server cannot answer (503). */
export type DesktopRefusal = 401 | 403 | 503;

/**
 * Why a refusal, when it says more than its status: a 401's "account-ended", the token's account has
 * ended since (K3); a 403's "certification", the certification account's session at an endpoint that
 * does not let it through (PLAN-phase8 8z).
 */
export type DesktopRefusalReason = "account-ended" | "certification";

/**
 * What an endpoint lets through beyond the prelude's default: `certification: "allow"`, the
 * certification account's session, which the endpoint's work then answers itself (PLAN-phase8 8z).
 */
export interface DesktopSessionCallOptions {
  certification?: "allow";
}

/** An endpoint's refusals, worded its own way: the action call's and the session's JSON, the pictures' empty answers. */
export type DesktopRefuser = (status: DesktopRefusal, reason?: DesktopRefusalReason) => Response;

/** A desktop endpoint's JSON answer, never kept by a cache: `headers` adds to the two every answer carries. */
export function answer(status: number, body: Record<string, unknown>, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
}

/** readBody's answer for a body over its limit. */
export const TOO_LARGE = Symbol("too large");

/**
 * A request's body as text, read no further than `limit` bytes: TOO_LARGE past it (refused before a
 * byte is read when its declared length says so), null when it is not UTF-8, strictly. A body that
 * cannot be read (its sender gone) throws.
 */
export async function readBody(request: Request, limit: number): Promise<string | null | typeof TOO_LARGE> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) return TOO_LARGE;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      return TOO_LARGE;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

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

/**
 * The one line a desktop request that stopped logs (ADR 0025): `stage`, the error's digest and its
 * code (failureCode), nothing else of it: never a message, a statement, parameters, detail, a stack, a
 * body, a header or a token. Returns the digest, which an answer may carry so the device can quote it.
 */
export function logDesktopStop(stage: string, error: unknown): string {
  const digest = errorDigest(error);
  console.error(`${stage} (digest ${digest}): ${failureCode(error)}`);
  return digest;
}

/**
 * The 401 for a desktop token with no live session: "account-ended" when its account has ended since
 * (accountEnded: a note of the token whose account was deleted, or is inactive; PLAN-phase8 K3), a
 * plain 401 otherwise. The prelude's, and the refresh's when the session the prelude found is gone by
 * its own lookup (session-endpoints.ts), so both answer a vanished session the same way.
 */
export async function noLiveSession(db: Db, token: string, refusal: DesktopRefuser): Promise<Response> {
  return (await accountEnded(db, token)) ? refusal(401, "account-ended") : refusal(401);
}

/**
 * Runs `work` for the member the request's bearer token names, or answers `refusal(status)` before
 * it (`refusal(401, "account-ended")` for a token whose account has ended since;
 * `refusal(403, "certification")` for the certification account's session, unless `options` lets it
 * through), or `refusal(503)` when `work` fails. `stopped` is the stage logged when the database, the
 * session's lookup or `work` fails, e.g. "[desktop action] the call stopped before its action".
 */
export async function runDesktopSessionCall(request: Request, work: (db: Db, session: Session) => Promise<Response>, refusal: DesktopRefuser, stopped: string, options?: DesktopSessionCallOptions): Promise<Response> {
  // A browser never reaches the desktop's endpoints, whatever it carries.
  if (fromBrowser(request.headers)) return refusal(403);
  const token = desktopBearer(request.headers.get("authorization"));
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
      // Awaited here, so a failure of its lookup is this catch's.
      if (!auth.session) return await noLiveSession(db, token, refusal);
      session = auth.session;
    } catch (error) {
      // The database or the session's lookup failed: nothing ran, and the device keeps its token.
      logDesktopStop(stopped, error);
      return refusal(503);
    }
    // The certification account's session reaches only the endpoints that let it through.
    if (session.certification === true && options?.certification !== "allow") return refusal(403, "certification");
    try {
      return await work(db, session);
    } catch (error) {
      // Next's own control flow (notFound(), redirect()) is not a failure: Next answers it, as before.
      unstable_rethrow(error);
      // The endpoint's own work failed, a picture's read say: answered as the server's, not Next's 500.
      logDesktopStop(stopped, error);
      return refusal(503);
    }
  });
}
