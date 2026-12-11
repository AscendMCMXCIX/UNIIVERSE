import { expect, test, type Page } from "@playwright/test";

/*
  Links in the desktop's one window (docs/2.0/decisions/0016-window-and-shell.md).
    - A link to one of the app's own pages that asks for a new window (target=_blank, Ctrl, Meta or
      Shift, the middle button) opens its page in this window, through the router
      (src/router/link-target.ts and app.tsx's listeners), as Admin Mode's three such links do. The
      router opens the very address the listeners judged to be the app's, whole: an address whose
      path begins with "//" stays on the app's origin.
    - Nothing takes the window itself anywhere else. The router asks for a new window for any other
      address (window.open, which the shell refuses or hands to the system browser:
      src-tauri/src/links.rs), and the listeners leave every other link to the browser's default,
      where the same shell decides. Here, in Chromium, a new window is a new page (a popup, or for
      Ctrl, Shift and the middle button a tab with no opener), which the test closes, and every
      request outside the app is refused.
  This matters beyond tidiness: the shell's runtime lets the window go, without asking the shell, to
  an address its URL parser cannot read (ADR 0016's recorded limits). The router and the listeners
  must never be a way there: whatever they are given that is not one of the app's pages becomes a
  new-window request, which the shell always decides. So these tests fail on any trace of the window
  itself leaving the app: a document requested for it, an address outside the app in it (one that
  requests nothing included), or a script address run in it.
  A plain click on a link elsewhere, with no target, is not the router's: the browser starts that
  navigation and the shell's navigation handler decides (links.rs and its tests).
*/

type Hooks = {
  __desktopRouter: { push(to: string): void; replace(to: string): void };
  __desktopNavTimings: Array<{ generation: number; path: string; shownAt?: number }>;
};

/**
 * From the moment it is called: new windows the browser opened (any new page of the context: a
 * popup, or a tab with no opener, which the page's popup event does not report), documents
 * requested for the window, every address the window itself went to outside the app (a navigation
 * that requests nothing, such as about:blank, included), and dialogs (a javascript: address run in
 * the window).
 */
async function guard(page: Page, baseURL: string) {
  const app = new URL(baseURL).origin;
  const seen = { windows: [] as string[], documents: [] as string[], left: [] as string[], dialogs: [] as string[] };
  page.context().on("page", (opened) => {
    seen.windows.push(opened.url());
    void opened.close();
  });
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) seen.documents.push(request.url());
  });
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame() && !frame.url().startsWith(`${app}/`)) seen.left.push(frame.url());
  });
  page.on("dialog", (dialog) => {
    seen.dialogs.push(dialog.type());
    void dialog.dismiss();
  });
  await page.context().route(
    (url) => url.origin !== app,
    (route) => route.abort(),
  );
  return seen;
}

/** The window never left the app: no document requested for it, no address outside the app, no script address run in it. */
function expectStayed(seen: Awaited<ReturnType<typeof guard>>): void {
  expect(seen.documents, "documents requested for the window").toEqual([]);
  expect(seen.left, "addresses the window went to outside the app").toEqual([]);
  expect(seen.dialogs, "dialogs opened").toEqual([]);
}

async function open(page: Page, path: string, as: string, ready: (page: Page) => Promise<void>): Promise<void> {
  await page.goto(`${path}${path.includes("?") ? "&" : "?"}as=${as}`);
  await ready(page);
}

async function generation(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as Hooks).__desktopNavTimings.at(-1)?.generation ?? -1);
}

/** A render for this address committed after `after` (the router's probe), and the window shows it. */
async function expectShown(page: Page, address: string, after: number): Promise<void> {
  await page.waitForFunction(
    ({ address, after }) => (window as unknown as Hooks).__desktopNavTimings.some((t) => t.generation > after && t.path === address && t.shownAt !== undefined),
    { address, after },
    { timeout: 30_000 },
  );
  expect(await page.evaluate(() => `${location.pathname}${location.search}`)).toBe(address);
}

test("Admin Mode's links that ask for a new window open their page in this window", async ({ page, baseURL }) => {
  await open(page, "/admin/branding?section=public", "local-owner", (p) => expect(p.getByRole("link", { name: "Open the public team page" })).toBeVisible({ timeout: 60_000 }));
  const seen = await guard(page, baseURL!);

  // Branding's public page link: target=_blank.
  let before = await generation(page);
  await page.getByRole("link", { name: "Open the public team page" }).click();
  await expectShown(page, "/public", before);

  // The person view's link to the player's own profile: target=_blank.
  const person = await page.evaluate(async () => {
    const db = (window as unknown as { __desktopDb: { query(sql: string): Promise<{ rows: Array<{ player: string; account: string | null }> }> } }).__desktopDb;
    const { rows } = await db.query(
      "select p.id as player, (select u.id from users u where u.player_id = p.id order by u.id limit 1) as account from players p where p.primary_role is not null and p.team_member and p.archived_at is null order by p.id limit 1",
    );
    return rows[0];
  });
  expect(person, "the demo copy has a team member with a role").toBeTruthy();
  await page.evaluate((to) => (window as unknown as Hooks).__desktopRouter.push(to), `/admin/people?person=${person!.account ?? person!.player}`);
  const playerMode = page.getByRole("link", { name: "Open their profile in Player Mode" });
  await expect(playerMode).toBeVisible();
  before = await generation(page);
  await playerMode.click();
  await expectShown(page, `/players/${person!.player}`, before);

  // Previews' raw anchor to the page it previews: target=_blank, no Link.
  await page.evaluate(() => (window as unknown as Hooks).__desktopRouter.push("/admin/previews"));
  const fullSize = page.getByRole("link", { name: "Open full size" });
  await expect(fullSize).toBeVisible();
  const href = await fullSize.getAttribute("href");
  expect(href).toMatch(/^\/preview\//);
  before = await generation(page);
  await fullSize.click();
  await expectShown(page, href!, before);

  expect(seen.windows, "new windows opened").toEqual([]);
  expectStayed(seen);
});

test("Ctrl, Meta, Shift and middle clicks on a link to the app's own page open it in this window", async ({ page, baseURL }) => {
  await open(page, "/team", "member", (p) => expect(p.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible({ timeout: 60_000 }));
  const seen = await guard(page, baseURL!);
  // Team's section tabs (src/components/ui/tab-bar.tsx): a Link, which leaves these clicks to the browser.
  const players = page.getByRole("navigation", { name: "Team sections" }).getByRole("link", { name: "Players", exact: true });
  const clicks: Array<Parameters<Page["click"]>[1]> = [{ modifiers: ["Control"] }, { modifiers: ["Meta"] }, { modifiers: ["Shift"] }, { button: "middle" }];
  for (const click of clicks) {
    let before = await generation(page);
    await players.click(click);
    await expectShown(page, "/players", before);
    await expect(page.getByRole("heading", { level: 1, name: "Players" })).toBeVisible();
    before = await generation(page);
    await page.evaluate(() => (window as unknown as Hooks).__desktopRouter.push("/team"));
    await expectShown(page, "/team", before);
  }
  expect(seen.windows, "new windows opened").toEqual([]);
  expectStayed(seen);
});

test("the router never takes the window away from the app: any other address asks for a new window, or fails", async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    const opened: string[][] = [];
    (window as unknown as { __opened: string[][] }).__opened = opened;
    window.open = (...args: unknown[]) => (opened.push(args.map(String)), null);
  });
  await open(page, "/team", "member", (p) => expect(p.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible({ timeout: 60_000 }));
  const seen = await guard(page, baseURL!);
  const app = new URL(baseURL!);

  const elsewhere = [
    "https://example.invalid/team",
    "http://example.invalid/team",
    "//example.invalid/team",
    "\\\\example.invalid\\team",
    "/\\example.invalid/team",
    `https://${app.host}/team`,
    `http://${app.hostname}:${Number(app.port) + 1}/team`,
    `http://someone:secret@${app.host}/team`,
    `blob:${app.origin}/0b6d1c7e-6a5e-4f0e-9a51-2f6f2c1d3e4f`,
    "data:text/html,<p>elsewhere</p>",
    "javascript:alert(1)",
    "mailto:someone@example.invalid",
    "about:blank",
    "file:///C:/Windows/notepad.exe",
  ];
  // Addresses no URL parser accepts: the call throws, before anything happens.
  const malformed = ["http://[::1", "http://", "https://example.invalid:99999/team"];

  for (const href of [...elsewhere, ...malformed]) {
    for (const method of ["push", "replace"] as const) {
      const outcome = await page.evaluate(
        async ({ href, method }) => {
          const w = window as unknown as Hooks & { __opened: string[][] };
          const from = { address: location.href, length: history.length, generation: w.__desktopNavTimings.at(-1)?.generation ?? -1, opened: w.__opened.length };
          let thrown: string | null = null;
          try {
            w.__desktopRouter[method](href);
          } catch (error) {
            thrown = error instanceof Error ? error.name : String(error);
          }
          // Anything the call starts later.
          await new Promise((resolve) => setTimeout(resolve, 200));
          let resolved: string | null = null;
          try {
            resolved = new URL(href, from.address).href;
          } catch {
            resolved = null;
          }
          return {
            thrown,
            resolved,
            opened: w.__opened.slice(from.opened),
            moved: location.href !== from.address || history.length !== from.length,
            rendered: (w.__desktopNavTimings.at(-1)?.generation ?? -1) !== from.generation,
          };
        },
        { href, method },
      );
      const what = `${method} ${href}`;
      expect(outcome.moved, what).toBe(false);
      expect(outcome.rendered, what).toBe(false);
      expect(outcome.resolved === null, what).toBe(malformed.includes(href));
      if (outcome.resolved === null) {
        expect(outcome.thrown, what).toBe("TypeError");
        expect(outcome.opened, what).toEqual([]);
      } else {
        expect(outcome.thrown, what).toBeNull();
        expect(outcome.opened, what).toEqual([[outcome.resolved, "_blank", "noopener,noreferrer"]]);
      }
    }
  }
  expectStayed(seen);
  expect(seen.windows, "new windows opened").toEqual([]);

  // The same calls do move the window to the app's own pages: what was checked above can be seen.
  const before = await generation(page);
  await page.evaluate(() => (window as unknown as Hooks).__desktopRouter.push("/players"));
  await expectShown(page, "/players", before);
});

test("a link to the app's own page whose path begins with // opens that very address in this window, never another host", async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    const opened: string[][] = [];
    (window as unknown as { __opened: string[][] }).__opened = opened;
    window.open = (...args: unknown[]) => (opened.push(args.map(String)), null);
  });
  await open(page, "/team", "member", (p) => expect(p.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible({ timeout: 60_000 }));
  const seen = await guard(page, baseURL!);
  const app = new URL(baseURL!);
  // Dot segments resolve these to the app's own addresses, whose paths begin with "//". The path
  // alone, read again against the page, would name another host ("//players" is http://players/):
  // the listener opens the address it decided on, whole.
  const links: Array<{ href: string; target?: string; click: Parameters<Page["click"]>[1]; address: string; heading: string }> = [
    { href: "/.//players", target: "_blank", click: {}, address: "//players", heading: "Players" },
    { href: "/team/..//example.invalid/team", target: "_blank", click: {}, address: "//example.invalid/team", heading: "This page does not exist" },
    { href: "/.//example.invalid/team", click: { modifiers: ["Control"] }, address: "//example.invalid/team", heading: "This page does not exist" },
    { href: "/.//example.invalid/team", click: { button: "middle" }, address: "//example.invalid/team", heading: "This page does not exist" },
  ];
  for (const [index, link] of links.entries()) {
    const id = `probe-slashes-${index}`;
    await page.evaluate(({ id, href, target }) => {
      const a = document.createElement("a");
      a.id = id;
      a.href = href;
      if (target) a.target = target;
      a.textContent = `slashes ${id}`;
      a.style.cssText = "position:fixed;left:8px;top:8px;z-index:2147483647;padding:8px;background:white";
      document.body.append(a);
    }, { id, href: link.href, target: link.target });
    const before = await generation(page);
    await page.click(`#${id}`, link.click);
    const what = `${link.href} ${JSON.stringify(link.click)}${link.target ? ` target=${link.target}` : ""}`;
    // Where the window is, and what was asked of window.open, until the click has had its effect.
    await expect
      .poll(() => page.evaluate(() => ({ origin: location.origin, address: `${location.pathname}${location.search}`, opened: (window as unknown as { __opened: string[][] }).__opened })), { message: what })
      .toEqual({ origin: app.origin, address: link.address, opened: [] });
    await expect(page.getByRole("heading", { level: 1, name: link.heading }), what).toBeVisible();
    // A page that answers the address is rendered there, by the router.
    if (link.heading === "Players") await expectShown(page, link.address, before);
    await page.evaluate((id) => document.getElementById(id)?.remove(), id);
    const back = await generation(page);
    await page.evaluate(() => (window as unknown as Hooks).__desktopRouter.push("/team"));
    await expectShown(page, "/team", back);
  }
  expect(seen.windows, "new windows opened").toEqual([]);
  expectStayed(seen);
});

test("the link listeners leave every link outside the app to the browser, whatever the click asks", async ({ page, baseURL }) => {
  await open(page, "/team", "member", (p) => expect(p.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible({ timeout: 60_000 }));
  const seen = await guard(page, baseURL!);
  const app = new URL(baseURL!);
  // What each click's default was left as, seen after the document's listeners have run.
  await page.evaluate(() => {
    const clicks: Array<{ id: string; prevented: boolean }> = [];
    (window as unknown as { __clicks: typeof clicks }).__clicks = clicks;
    for (const type of ["click", "auxclick"]) {
      window.addEventListener(type, (event) => {
        const link = (event.target as Element).closest?.("a");
        if (link?.id.startsWith("probe-")) clicks.push({ id: link.id, prevented: event.defaultPrevented });
      });
    }
  });
  const links: Array<{ href: string; target?: string; click: Parameters<Page["click"]>[1] }> = [
    { href: "https://example.invalid/team", target: "_blank", click: {} },
    { href: "https://example.invalid/team", target: "_blank", click: { modifiers: ["Control"] } },
    { href: "https://example.invalid/team", click: { modifiers: ["Control"] } },
    { href: "https://example.invalid/team", click: { modifiers: ["Shift"] } },
    { href: "https://example.invalid/team", click: { button: "middle" } },
    { href: "//example.invalid/team", target: "_blank", click: {} },
    { href: `http://${app.hostname}:${Number(app.port) + 1}/team`, target: "_blank", click: {} },
    { href: `blob:${app.origin}/0b6d1c7e-6a5e-4f0e-9a51-2f6f2c1d3e4f`, target: "_blank", click: {} },
    { href: `blob:${app.origin}/0b6d1c7e-6a5e-4f0e-9a51-2f6f2c1d3e4f`, click: { button: "middle" } },
  ];
  const home = await page.evaluate(() => `${location.pathname}${location.search}`);
  for (const [index, link] of links.entries()) {
    const id = `probe-${index}`;
    await page.evaluate(({ id, href, target }) => {
      const a = document.createElement("a");
      a.id = id;
      a.href = href;
      if (target) a.target = target;
      a.textContent = `elsewhere ${id}`;
      a.style.cssText = "position:fixed;left:8px;top:8px;z-index:2147483647;padding:8px;background:white";
      document.body.append(a);
    }, { id, href: link.href, target: link.target });
    const before = await generation(page);
    const windows = seen.windows.length;
    await page.click(`#${id}`, link.click);
    await expect.poll(() => page.evaluate((id) => (window as unknown as { __clicks: Array<{ id: string }> }).__clicks.filter((c) => c.id === id).length, id)).toBe(1);
    const outcome = await page.evaluate((id) => {
      document.getElementById(id)!.remove();
      return { prevented: (window as unknown as { __clicks: Array<{ id: string; prevented: boolean }> }).__clicks.find((c) => c.id === id)!.prevented, address: `${location.pathname}${location.search}` };
    }, id);
    const what = `${link.href} ${JSON.stringify(link.click)}${link.target ? ` target=${link.target}` : ""}`;
    expect(outcome.prevented, what).toBe(false);
    expect(outcome.address, what).toBe(home);
    expect(await generation(page), what).toBe(before);
    // The browser's default ran: in Chromium each of these clicks opens one new window (a popup for
    // a target, a tab with no opener for Ctrl, Shift and the middle button), which the guard closes;
    // in the app, the shell's new-window handler decides.
    await expect.poll(() => seen.windows.length, `${what}: new windows`).toBe(windows + 1);
  }
  expectStayed(seen);
  expect(seen.windows).toHaveLength(links.length);
  await expect(page.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible();

  // The same probe sees a link to the app's own page taken: what was checked above can be seen.
  await page.evaluate(() => {
    const a = document.createElement("a");
    a.id = "probe-app";
    a.href = "/players";
    a.target = "_blank";
    a.textContent = "players";
    a.style.cssText = "position:fixed;left:8px;top:8px;z-index:2147483647;padding:8px;background:white";
    document.body.append(a);
  });
  const before = await generation(page);
  await page.click("#probe-app");
  await expectShown(page, "/players", before);
  expect(await page.evaluate(() => (window as unknown as { __clicks: Array<{ id: string; prevented: boolean }> }).__clicks.find((c) => c.id === "probe-app")?.prevented)).toBe(true);
  expectStayed(seen);
  expect(seen.windows, "new windows opened").toHaveLength(links.length);
});
