import { decodeWire, encodeWire, type Wire } from "@/lib/action-wire";
import { DESKTOP_ACTIONS, desktopAction, mayWrite, type DesktopAction } from "@/lib/desktop-actions";
import { desktopRequest } from "@/server/auth/desktop-request";
import { cursorAfterWrites } from "@/server/sync/pull";
import { errorDigest, logDesktopStop, runDesktopSessionCall, type DesktopRefusal, type DesktopRefusalReason } from "./session-call";

/*
  The desktop's action call: POST /api/desktop/actions/run (docs/2.0/decisions/0012-desktop-action-call.md).

  The desktop's build turns every server action into a call here. This runs the same action, as
  the web's server would, with the desktop's session:
    - who: the bearer token alone, a desktop session's, inside a desktop request
      (auth/desktop-request.ts), through the prelude every desktop session endpoint shares
      (src/server/desktop/session-call.ts): no cookie decides who is asking, and nothing run here
      reads or sets one (session-state.ts refuses to start or end a browser session inside one). A
      browser (Origin or Sec-Fetch-Site): 403. No session: 401, and the device forgets its token;
      "account-ended" when the token's account has ended since, and the device removes the member's
      data. A server missing its production setup, or failing before the action runs: 503, and the
      device keeps it.
    - what: only an action in the allowlist (src/lib/desktop-actions.ts), named by its exported
      name; anything else is 404 before its arguments are read. At most Next's own number of
      arguments (ACTION_ARGS_LIMIT): 400 beyond it, before they are decoded.
    - how: the action itself, with the arguments decoded from the wire (src/lib/action-wire.ts).
      Its own guard decides who may, its own checks what is accepted, its revalidatePath refreshes
      the web's cached pages, and its after() work runs after the answer, as on the web. Nothing
      here grants anything.

  The answer, as JSON:
    200 { ok: true, result, refresh, cursor? }   the action returned
    200 { ok: true, redirect: { url, type }, refresh, cursor? }   the action called redirect()
    200 { ok: true, notFound: true, refresh, cursor? }   the action called notFound()
    400 bad-request · 401 signed-out · 401 account-ended · 403 browser · 404 unknown-action ·
    413 too-large · 503 unavailable
        all before the action runs
    500 { ok: false, error: "failed", digest, refresh, cursor? }   the action threw: the device shows
        what the web shows in production, a generic message with the digest, and the server logs one
        line with that digest and the error's code (logDesktopStop), never its message, query,
        parameters or stack, nor the arguments, which may hold passwords.
    500 { ok: false, error: "unanswerable", digest, refresh, cursor? }   the action returned, but
        its result cannot cross the wire: whatever it changed stands, so the device says that it
        may or may not have been saved, never that it failed.
  `refresh`: the action revalidated, so the device refreshes its page as Next refreshes the web's,
  whether the action returned or threw.
  `cursor`: after any action that may write (mayWrite), the sync cursor that holds every write it
  committed: everything it awaited. What it leaves to after() (an account's first sync) comes in a
  later pull.
*/

/** Next's own limit for an action's arguments (SERVER_ACTION_ARGS_LIMIT, next/dist/server/app-render/action-handler.js). */
export const ACTION_ARGS_LIMIT = 1000;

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
  let digest: unknown;
  try {
    digest = typeof error === "object" && error !== null ? (error as { digest?: unknown }).digest : undefined;
  } catch {
    // A value whose digest cannot be read (a revoked proxy) is no control flow: the action failed. Never a throw
    // here: a failure that left the call's work would be answered by the prelude as one before the action.
    return null;
  }
  if (typeof digest !== "string") return null;
  const parts = digest.split(";");
  if (parts[0] === "NEXT_REDIRECT" && parts.length >= 5) {
    const url = parts.slice(2, -2).join(";");
    if (url) return { redirect: { url, type: "push" } };
  }
  if (digest === "NEXT_HTTP_ERROR_FALLBACK;404") return { notFound: true };
  return null;
}

// The digest moved with the prelude, which logs one too; still exported from here, where the call's own tests read it.
export { errorDigest };

interface Prepared {
  name: string;
  entry: DesktopAction;
  action: (...args: unknown[]) => Promise<unknown>;
  args: unknown[];
}

/** Everything before the action runs, once the prelude has the session: the body, the allowlist and the arguments. An answer when the call stops here. */
async function prepare(request: Request): Promise<Prepared | Response> {
  const text = await readBody(request, ACTION_BODY_LIMIT);
  if (text === TOO_LARGE) return answer(413, { ok: false, error: "too-large" });
  const call = text === null ? null : readCall(text);
  if (!call || call.args.length > ACTION_ARGS_LIMIT) return answer(400, { ok: false, error: "bad-request" });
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
  return { name: call.action, entry, action: action as Prepared["action"], args };
}

/** The line logged when the call stops before its action, by the prelude (the database, the session's lookup) or here (the body, the action's module). */
const STOPPED = "[desktop action] the call stopped before its action";

/** The prelude's refusals, as the call words them. */
function refusal(status: DesktopRefusal, reason?: DesktopRefusalReason): Response {
  if (status === 403) return answer(403, { ok: false, error: "browser" });
  if (status === 401) return answer(401, { ok: false, error: reason === "account-ended" ? "account-ended" : "signed-out" });
  return answer(503, { ok: false, error: "unavailable" });
}

export async function runDesktopActionCall(request: Request): Promise<Response> {
  return runDesktopSessionCall(request, async (db) => {
    let prepared: Prepared | Response;
    try {
      prepared = await prepare(request);
    } catch (error) {
      // The body or the action's module failed: nothing ran, and the device keeps its token.
      logDesktopStop(STOPPED, error);
      return answer(503, { ok: false, error: "unavailable" });
    }
    if (prepared instanceof Response) return prepared;
    const { name, entry, action, args } = prepared;

    let returned: { value: unknown } | null = null;
    let control: Exclude<Outcome, { result: Wire }> | null = null;
    let thrown: unknown = null;
    try {
      returned = { value: await action(...args) };
    } catch (error) {
      control = controlFlow(error);
      if (!control) thrown = error ?? new Error("The action threw without a value.");
    }
    // The action is over, however it ended: what it revalidated and what it wrote go with every answer.
    const refresh = desktopRequest()?.revalidated === true;
    // A cursor that cannot be read is left out (the device pulls as usual), never turned into a failure it might repeat.
    const cursor = mayWrite(entry) ? await cursorAfterWrites(db).catch(() => undefined) : undefined;
    const after = { refresh, ...(cursor ? { cursor } : {}) };

    if (thrown !== null) {
      // `name` is an allowlisted export's (prepare): the line names the action, never its arguments.
      const digest = logDesktopStop(`[desktop action] ${name} failed`, thrown);
      return answer(500, { ok: false, error: "failed", digest, ...after });
    }
    let outcome: Outcome;
    if (control) outcome = control;
    else {
      try {
        outcome = { result: encodeWire(returned!.value) };
      } catch (error) {
        const digest = logDesktopStop(`[desktop action] ${name} returned what the wire cannot carry`, error);
        return answer(500, { ok: false, error: "unanswerable", digest, ...after });
      }
    }
    return answer(200, { ok: true, ...outcome, ...after });
  }, refusal, STOPPED);
}
