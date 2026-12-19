import { expect, type BrowserContext, type Page } from "@playwright/test";

/**
 * Where the page asks for its images under vite preview, outside the shell: the image scheme's
 * Windows address, which the page's policy names (src/platform/native.ts, IMAGE_BASE_OUTSIDE_SHELL;
 * K9). Specs that show images answer it with page.route, as the shell would.
 */
export const IMAGE_BASE = "https://imagecache.localhost/";

/** Starts the desktop client at a path, signed in as the demo member, and waits for its first page. */
export async function start(page: Page, path: string, heading: string | RegExp): Promise<void> {
  const separator = path.includes("?") ? "&" : "?";
  await page.goto(`${path}${separator}as=member`);
  await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible({ timeout: 60_000 });
}

export interface NavTiming {
  generation: number;
  path: string;
  startedAt: number;
  preparedAt?: number;
  shownAt?: number;
}

/**
 * Navigates through the client's router, as a link or router.push() would, and waits until the router
 * has committed the new render (its probe ran and a frame was painted). Returns the timing.
 */
export async function routerPush(page: Page, path: string, method: "push" | "replace" | "refresh" = "push"): Promise<NavTiming> {
  return page.evaluate(
    async ({ path, method }) => {
      const w = window as unknown as {
        __desktopNavTimings: NavTiming[];
        __desktopRouter: { push(p: string): void; replace(p: string): void; refresh(): void };
      };
      const list = w.__desktopNavTimings;
      const before = list.length ? list[list.length - 1]!.generation : -1;
      if (method === "refresh") w.__desktopRouter.refresh();
      else w.__desktopRouter[method](path);
      const deadline = performance.now() + 20_000;
      return await new Promise<NavTiming>((resolve, reject) => {
        (function check() {
          const entry = list.find((e) => e.generation > before && e.shownAt !== undefined);
          if (entry) return resolve({ ...entry });
          if (performance.now() > deadline) return reject(new Error(`the router did not commit ${method} ${path}`));
          requestAnimationFrame(check);
        })();
      });
    },
    { path, method },
  );
}

/*
  A stand-in for the shell's internals (window.__TAURI_INTERNALS__), installed before the page's
  first script: it answers the action call (server_request) as the server's endpoint would, with the
  answer a test set for the action (answer()), and an unknown action's 404 otherwise; any other
  command is refused as the shell's permissions would refuse it. It records every call and every
  unhandled rejection (shellState()). The real endpoint is tested in tests/db/desktop-actions.test.ts
  and tests/db/desktop-action-client.test.ts.
*/

export interface ShellCall {
  command: string;
  args: { method?: string; path?: string; body?: { action?: string; args?: unknown[] } };
}
export interface Rejection {
  name?: string;
  failure?: string;
  message: string;
}
export interface Shell {
  calls: ShellCall[];
  answers: Record<string, { reply?: { status: number; body: unknown }; error?: unknown }>;
  rejections: Rejection[];
}

/** Installs the stand-in shell in the page, before its first script runs. */
export async function withShell(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const shell: Shell = { calls: [], answers: {}, rejections: [] };
    (window as unknown as { __shell: Shell }).__shell = shell;
    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
      invoke: async (command: string, args: ShellCall["args"]) => {
        shell.calls.push({ command, args: JSON.parse(JSON.stringify(args ?? {})) as ShellCall["args"] });
        if (command !== "server_request") throw `Command ${command} not allowed by ACL`;
        const answer = shell.answers[args.body?.action ?? ""];
        if (!answer) return { status: 404, body: { ok: false, error: "unknown-action" } };
        if (answer.error) throw answer.error;
        return answer.reply;
      },
    };
    window.addEventListener("unhandledrejection", (e) => {
      const reason = e.reason as { name?: string; failure?: string; message?: string } | undefined;
      shell.rejections.push({ name: reason?.name, failure: reason?.failure, message: String(reason?.message ?? reason) });
    });
  });
}

/** What the stand-in shell has recorded so far. */
export const shellState = (page: Page) => page.evaluate(() => (window as unknown as { __shell: Shell }).__shell);

/** Sets how the stand-in shell answers an action from now on. */
export const answer = (page: Page, action: string, value: Shell["answers"][string]) =>
  page.evaluate(([name, v]) => void ((window as unknown as { __shell: Shell }).__shell.answers[name] = v), [action, value] as const);

/*
  The release flavor's stand-in for native's session commands (8s): session_status, with the status
  a test sets, and sign_out, as the shell answers them (src-tauri/src/session.rs): restarting, as
  native's sign_out always answers once it has signed out (K2), unless a test sets another answer or
  an error; the stand-in restarts nothing, so the page waits for a restart that does not come; sign_in, once a
  test sets its answer (8t); server_request, once a test sets how the server answers (8v), with
  `ended` as the shell gives it (true only for a 401 for the token it still holds, which it then
  forgets: the test sets the status that follows); every other command is refused, as the shell's
  permissions refuse one.
  The release build's start reads nothing but this (src/platform/start-inputs.ts), so a test sets
  who is signed in, where the copy is kept and what the check answers. The answers come from the
  test's own process (exposeFunction), so a test changes them between starts, and every call is
  recorded there. The statuses are synthetic: no real account, name or token.
*/

/** The synthetic account a live stand-in status names. */
export const STAND_IN_ACCOUNT = "00000000-0000-4000-8000-00000000e2e8";

/** The session a live stand-in status carries: a member with no player profile, set up. */
export const STAND_IN_SESSION = {
  userId: STAND_IN_ACCOUNT,
  role: "player",
  label: "Check member",
  playerId: null,
  username: "check-member",
  hasPassword: true,
  mustChangePassword: false,
  setupComplete: true,
  capabilities: [],
  avatarVersion: null,
  teamMember: true,
  admin: false,
} as const;

const SERVER = { server: "https://server.invalid", updates: false };

/** Nobody signed in on this PC. */
export const SIGNED_OUT = { state: "none", ...SERVER } as const;

/**
 * A live record for the stand-in account, signed in a minute ago and ending in a day, as native gives
 * one (a record past its end is never live: native ends it, src-tauri/src/session.rs, settle); `copy`
 * says where the copy is kept ("disk" only on a confirmed drive).
 */
export const liveStatus = (fields: Record<string, unknown> = {}) => {
  const now = Date.now();
  return { state: "live", userId: STAND_IN_ACCOUNT, signedInAt: now - 60_000, expiresAt: now + 24 * 3_600_000, snapshot: STAND_IN_SESSION, copy: "disk", ...SERVER, ...fields };
};

/** The record native keeps once the server has ended the session (a 401 for its token): hidden, with no snapshot. */
export const endedStatus = () => ({ state: "ended", userId: STAND_IN_ACCOUNT, endedAt: Date.now(), ...SERVER });

/** A server_request the page asked of the stand-in: its method, its path and the action's name (never its arguments). */
export interface ServerCall {
  method: unknown;
  path: unknown;
  action: string | null;
}

/** What the stand-in's sign_in answers: the shell's reply, after which a 200 makes `status` the session's; or its error, as the shell sends one. */
export type SignInAnswer = { reply: { status: number; body: unknown; restarting: boolean }; signedIn?: Record<string, unknown> } | { error: { kind: string; message: string } };

export interface SessionShell {
  /** What session_status answers without the check. */
  status: Record<string, unknown>;
  /** What it answers with the check (refresh); by default the status, updated by the server. */
  checked?: Record<string, unknown>;
  /** What sign_in answers; without one, sign_in is refused as an ungranted command is. */
  signIn?: SignInAnswer;
  /** What sign_out answers: by default `{ restarting: true }`, as native answers (K2); or its error, as the shell sends one. */
  signOut?: { restarting: boolean } | { error: { kind: string; message: string } };
  /** Every command the page asked, in order: a status's `refresh`. */
  calls: Array<{ command: string; refresh?: boolean }>;
  /** Each sign_in the page asked: its attempt id and username, and how long its password was (never the password). */
  signIns: Array<{ attempt: unknown; username: unknown; passwordLength: number | null }>;
  /** How the server answers a server_request, as the shell passes it on; without it, server_request is refused as an ungranted command is. */
  server?: (call: ServerCall) => { status: number; body: unknown; ended: boolean };
  /** Each server_request the page asked. */
  requests: ServerCall[];
}

/** A stand-in shell whose status is `status`, for a page or a whole browser context, before any of its scripts run. */
export async function withSessionShell(target: Page | BrowserContext, status: Record<string, unknown>): Promise<SessionShell> {
  const shell: SessionShell = { status, calls: [], signIns: [], requests: [] };
  await target.exposeFunction("__e2eSessionShell", (command: string, args: { refresh?: unknown; attempt?: unknown; username?: unknown; password?: unknown; method?: unknown; path?: unknown; body?: { action?: unknown } } | null) => {
    const refresh = args?.refresh === true;
    shell.calls.push(command === "session_status" ? { command, refresh } : { command });
    if (command === "session_status") return { ok: true, value: refresh ? (shell.checked ?? { ...shell.status, ...(shell.status.state === "live" ? { refreshed: true } : {}) }) : shell.status };
    if (command === "sign_out") {
      const answer = shell.signOut ?? { restarting: true };
      return "error" in answer ? { ok: false, error: answer.error } : { ok: true, value: answer };
    }
    if (command === "server_request" && shell.server) {
      const call: ServerCall = { method: args?.method, path: args?.path, action: typeof args?.body?.action === "string" ? args.body.action : null };
      shell.requests.push(call);
      return { ok: true, value: shell.server(call) };
    }
    if (command === "sign_in" && shell.signIn) {
      shell.signIns.push({ attempt: args?.attempt, username: args?.username, passwordLength: typeof args?.password === "string" ? args.password.length : null });
      if ("error" in shell.signIn) return { ok: false, error: shell.signIn.error };
      if (shell.signIn.reply.status === 200 && shell.signIn.signedIn) shell.status = shell.signIn.signedIn;
      return { ok: true, value: shell.signIn.reply };
    }
    return { ok: false, error: `Command ${command} not allowed by ACL` };
  });
  await target.addInitScript(() => {
    type Answer = { ok: boolean; value?: unknown; error?: unknown };
    const w = window as unknown as { __e2eSessionShell: (command: string, args: unknown) => Promise<Answer>; __TAURI_INTERNALS__: unknown };
    w.__TAURI_INTERNALS__ = {
      invoke: async (command: string, args: unknown) => {
        const answer = await w.__e2eSessionShell(command, args ?? null);
        if (!answer.ok) throw answer.error;
        return answer.value;
      },
    };
  });
  return shell;
}
