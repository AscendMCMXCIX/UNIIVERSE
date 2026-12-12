import { createServer, request as forward, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "./test";

/*
  A page's request can fail for a moment while the phone is online, and the installed app then
  showed "You're offline" for good (12 Dec 2026, docs/MOBILE.md, "The offline page"). The service
  worker (public/sw.js) now asks the network again for about 5 seconds, and the offline page
  (public/offline.html) reloads by itself once the server answers, without an `online` event.

  Playwright's routes cannot reach a service worker's navigation preload or its own fetch, so the
  pages are opened through a small proxy in front of the test server, which resets the connection
  of the requests it is told to fail. The browser resends a reset request several times within a
  few milliseconds, so a failure here lasts for a stretch of time, not one request.
*/

test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "the same worker on every screen size"));

type Proxy = {
  url: string;
  /** Resets every request that `which` matches for the next `ms` milliseconds. */
  fail: (which: (req: IncomingMessage) => boolean, ms: number) => void;
  /** When each reset happened (Date.now()), with the request's method. */
  resets: Array<{ at: number; method: string }>;
  failingUntil: () => number;
  close: () => Promise<void>;
};

async function startProxy(target: string): Promise<Proxy> {
  const to = new URL(target);
  let which: (req: IncomingMessage) => boolean = () => false;
  let until = 0;
  const resets: Proxy["resets"] = [];
  const server: Server = createServer((req, res) => {
    if (Date.now() < until && which(req)) {
      resets.push({ at: Date.now(), method: req.method ?? "" });
      req.socket.resetAndDestroy();
      return;
    }
    // One connection per request: a failure never lands on a connection another request is using.
    const up = forward({ host: to.hostname, port: to.port, method: req.method, path: req.url, headers: req.headers, agent: false }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    });
    up.on("error", () => res.destroy());
    req.pipe(up);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    fail: (w, ms) => {
      which = w;
      until = Date.now() + ms;
    },
    resets,
    failingUntil: () => until,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

const navigationTo = (path: string) => (req: IncomingMessage) => req.headers["sec-fetch-mode"] === "navigate" && new URL(req.url ?? "/", "http://x").pathname === path;
const realPage = "main:not([data-testid='offline-page'])";
const seen: string[] = [];

let proxy: Proxy;
test.beforeEach(async ({ baseURL }) => {
  proxy = await startProxy(baseURL!);
});
test.afterEach(async () => {
  await proxy?.close();
});

// The worker controls the page, and every page records whether it was the offline page and any
// `online` event, so a test sees an offline page that was shown and replaced before it looked.
test.beforeEach(async ({ context, page }) => {
  await context.addCookies([{ name: "uniiverse_view", value: "player", url: proxy.url }]);
  await context.exposeBinding("__offlineSeen", ({ frame }, kind: string) => seen.push(`${kind} ${new URL(frame.url()).pathname}`));
  await context.addInitScript(() => {
    const report = (kind: string) => (window as unknown as { __offlineSeen?: (k: string) => void }).__offlineSeen?.(kind);
    addEventListener("online", () => report("online"));
    document.addEventListener("DOMContentLoaded", () => report(document.querySelector("[data-testid='offline-page']") ? "offline-page" : "page"));
  });
  seen.length = 0;
  await page.goto(`${proxy.url}/team`);
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller, undefined, { timeout: 15_000 });
});

test("a page that fails for a moment while online loads, and the offline page never shows", async ({ page }) => {
  // The preload and the worker's first request fail; the request after its first pause (0.5 s) answers.
  proxy.fail(navigationTo("/players"), 400);
  await page.goto(`${proxy.url}/players`);
  await expect(page.locator(realPage)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/players");
  expect(proxy.resets.length, "the proxy failed the page's requests").toBeGreaterThan(0);
  expect(seen.filter((s) => s.startsWith("offline-page"))).toEqual([]);
});

test("a longer failure shows the offline page, which loads the page by itself once the server answers", async ({ page }) => {
  // Everything fails for 10 s, the offline page's own checks too: the worker gives up after about
  // 5 s, and the page can come back only after the proxy answers again.
  proxy.fail(() => true, 10_000);
  await page.goto(`${proxy.url}/players`);
  await expect(page.getByTestId("offline-page")).toBeVisible();
  // The device is online, so the page must not say it is offline.
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
  await expect(page.getByTestId("offline-page")).toContainText("didn't load");
  await expect(page.getByTestId("offline-page")).not.toContainText("offline");
  // No click and no `online` event: its check after 2 s, then 4 s, reloads it.
  await expect(page.locator(realPage)).toBeVisible({ timeout: 20_000 });
  expect(Date.now()).toBeGreaterThanOrEqual(proxy.failingUntil());
  expect(new URL(page.url()).pathname).toBe("/players");
  expect(seen).toContain("offline-page /players");
  expect(seen.filter((s) => s.startsWith("online"))).toEqual([]);
});

test("a form's POST that fails is not sent again by the worker", async ({ page }) => {
  // A form sent before the page's scripts run is a POST navigation; sending it twice could act twice.
  proxy.fail((req) => req.method === "POST", 3_000);
  await page.evaluate(() => {
    const form = document.createElement("form");
    form.method = "post";
    form.action = "/players";
    document.body.append(form);
    form.submit();
  });
  await expect(page.getByTestId("offline-page")).toBeVisible();
  const posts = proxy.resets.filter((r) => r.method === "POST").map((r) => r.at);
  expect(posts.length, "the proxy failed the form's request").toBeGreaterThan(0);
  // The browser's own resends come within milliseconds; the worker's would come after its 0.5 s pause.
  expect(Math.max(...posts) - Math.min(...posts)).toBeLessThan(300);
});
