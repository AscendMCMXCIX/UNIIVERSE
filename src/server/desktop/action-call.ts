import { decodeWire, encodeWire, type Wire } from "@/lib/action-wire";
import { DESKTOP_ACTIONS, desktopAction } from "@/lib/desktop-actions";
import { getAppDb } from "@/server/bootstrap";
import { bearerToken, desktopRequest, runAsDesktopRequest } from "@/server/auth/desktop-request";
import { getAuthState } from "@/server/auth/session";
import { cursorAfterWrites } from "@/server/sync/pull";

/*
  The desktop's action call: POST /api/desktop/actions/run (docs/2.0/decisions/0012-desktop-action-call.md).

  The desktop's build turns every server action into a call here. This runs the same action, as
  the web's server would, with the desktop's session:
    - who: the bearer token alone, inside a desktop request (auth/desktop-request.ts), in which no
      cookie is ever read. No session: 401, and the device forgets its token. A server missing its
      production setup: 503, and the device keeps it.
    - what: only an action in the allowlist (src/lib/desktop-actions.ts), named by its exported
      name; anything else is 404 before its arguments are read.
    - how: the action itself, with the arguments decoded from the wire (src/lib/action-wire.ts).
      Its own guard decides who may, its own checks what is accepted, its revalidatePath refreshes
      the web's cached pages, and its after() work runs after the answer, as on the web. Nothing
      here grants anything.

  The answer, as JSON:
    200 { ok: true, result, refresh, cursor? }   the action returned
    200 { ok: true, redirect: { url, type }, refresh, cursor? }   the action called redirect()
    200 { ok: true, notFound: true, refresh, cursor? }   the action called notFound()
    400 bad-request · 401 signed-out · 404 unknown-action · 413 too-large · 503 unavailable
    500 { ok: false, error: "failed", digest }   the action threw: the device shows what the web
        shows in production, a generic message with the digest, and the server logs the error with
        that digest (never the arguments, which may hold passwords).
  `refresh`: the action revalidated, so the device refreshes its page as Next refreshes the web's.
  `cursor`: after any action but a read, the sync cursor that holds every write committed so far.
*/

/** The web's own limit for an action's request (next.config.ts, serverActions.bodySizeLimit "5mb"). */
export const ACTION_BODY_LIMIT = 5 * 1024 * 1024;

type ModuleWithActions = (typeof DESKTOP_ACTIONS)[keyof typeof DESKTOP_ACTIONS]["module"];

/** Each action module, loaded when one of its actions is first called. */
const MODULES: Record<ModuleWithActions, () => Promise<object>> = {
  account: () => import("@/server/actions/account"),
  accounts: () => import("@/server/actions/accounts"),
  audit: () => import("@/server/actions/audit"),
  auth: () => import("@/server/actions/auth"),
  branding: () => import("@/server/actions/branding"),
  "champion-preview": () => import("@/server/actions/champion-preview"),
  "match-history": () => import("@/server/actions/match-history"),
  matches: () => import("@/server/actions/matches"),
  "member-admin": () => import("@/server/actions/member-admin"),
  "player-peek": () => import("@/server/actions/player-peek"),
  players: () => import("@/server/actions/players"),
  privacy: () => import("@/server/actions/privacy"),
  resources: () => import("@/server/actions/resources"),
  settings: () => import("@/server/actions/settings"),
  users: () => import("@/server/actions/users"),
};

type Outcome = { result: Wire } | { redirect: { url: string; type: "push" } } | { notFound: true };

function answer(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

const TOO_LARGE = Symbol("too large");

/** The body as text, read no further than `limit` bytes; null when it is not UTF-8. */
async function readBody(request: Request, limit: number): Promise<string | null | typeof TOO_LARGE> {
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

/** The call a body names, or null when it is not one: { "action": "<exported name>", "args": [ ... ] }. */
function readCall(text: string): { action: string; args: unknown[] } | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const { action, args } = body as Record<string, unknown>;
  if (typeof action !== "string" || action.length === 0 || action.length > 100 || !Array.isArray(args)) return null;
  return { action, args };
}

/*
  redirect() and notFound() throw an error whose digest Next reads (next/dist/client/components:
  redirect-error and http-access-fallback). Next gives an action's redirect() without a type "push"
  and a route handler's "replace"; the actions name none (src/lib/desktop-actions.test.ts), so a
  redirect is pushed, as on the web.
*/
function controlFlow(error: unknown): { redirect: { url: string; type: "push" } } | { notFound: true } | null {
  const digest = typeof error === "object" && error !== null ? (error as { digest?: unknown }).digest : undefined;
  if (typeof digest !== "string") return null;
  const parts = digest.split(";");
  if (parts[0] === "NEXT_REDIRECT" && parts.length >= 5) {
    const url = parts.slice(2, -2).join(";");
    if (url) return { redirect: { url, type: "push" } };
  }
  if (digest === "NEXT_HTTP_ERROR_FALLBACK;404") return { notFound: true };
  return null;
}

/** As Next digests an error in production: a hash of its message and stack, never the text itself. */
export function errorDigest(error: unknown): string {
  const text = error instanceof Error ? error.message + (error.stack ?? "") : String(error);
  let hash = 5381;
  for (let i = text.length; i > 0; ) hash = (hash * 33) ^ text.charCodeAt(--i);
  return String(hash >>> 0);
}

export async function runDesktopActionCall(request: Request): Promise<Response> {
  const token = bearerToken(request.headers.get("authorization"));
  if (!token) return answer(401, { ok: false, error: "signed-out" });
  return runAsDesktopRequest(token, async () => {
    const db = await getAppDb();
    const auth = await getAuthState(db);
    if (auth.mode === "locked") return answer(503, { ok: false, error: "unavailable" });
    if (!auth.session) return answer(401, { ok: false, error: "signed-out" });

    const text = await readBody(request, ACTION_BODY_LIMIT);
    if (text === TOO_LARGE) return answer(413, { ok: false, error: "too-large" });
    const call = text === null ? null : readCall(text);
    if (!call) return answer(400, { ok: false, error: "bad-request" });
    const entry = desktopAction(call.action);
    if (!entry) return answer(404, { ok: false, error: "unknown-action" });
    let args: unknown[];
    try {
      args = decodeWire(call.args) as unknown[];
    } catch {
      return answer(400, { ok: false, error: "bad-request" });
    }
    const action = (await MODULES[entry.module as ModuleWithActions]())[call.action as keyof object] as unknown;
    if (typeof action !== "function") return answer(404, { ok: false, error: "unknown-action" });

    let outcome: Outcome;
    try {
      outcome = { result: encodeWire(await (action as (...a: unknown[]) => Promise<unknown>)(...args)) };
    } catch (error) {
      const control = controlFlow(error);
      if (!control) {
        const digest = errorDigest(error);
        console.error(`[desktop action] ${call.action} failed (digest ${digest}):`, error);
        return answer(500, { ok: false, error: "failed", digest });
      }
      outcome = control;
    }
    const refresh = desktopRequest()?.revalidated === true;
    // The action is done: a cursor that cannot be read is left out (the device pulls as usual), never turned into a failure it might repeat.
    const cursor = entry.offline === "R" ? undefined : await cursorAfterWrites(db).catch(() => undefined);
    return answer(200, { ok: true, ...outcome, refresh, ...(cursor ? { cursor } : {}) });
  });
}
