import { expect, type Page } from "@playwright/test";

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
