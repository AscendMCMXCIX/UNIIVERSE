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
