import { expect, test } from "@playwright/test";
import { answer, shellState, start, withShell } from "./helpers";

/*
  Server actions on the desktop (docs/2.0/decisions/0012-desktop-action-call.md): the build replaces
  every "use server" module with calls to the server (build/server-actions.ts), so the web's own
  components call the server's actions through the shell. Here a stand-in for the shell's internals
  answers as the server's endpoint would, and the web's real components are used: what they send,
  and what they do with a result and a failure; after the session's own actions (the only ones that
  redirect on the desktop, each from a form's transition) the redirect refreshes the session, then
  loads the address as a new document (8v). The redirect pushed for any other action is tested in
  src/platform/server-actions.test.ts. The real endpoint is tested in
  tests/db/desktop-actions.test.ts and tests/db/desktop-action-client.test.ts.
*/

test("a component's action runs on the server, through the shell, and the component uses its result", async ({ page }) => {
  await withShell(page);
  await start(page, "/matches", "Matches");
  const bookmark = page.getByTestId("bookmark-game").first();
  await expect(bookmark).toBeVisible();
  await answer(page, "setTeamBookmarkAction", { reply: { status: 200, body: { ok: true, result: { ok: true, data: { bookmarked: true } }, refresh: true, cursor: "905.0" } } });
  await bookmark.click();
  await expect(page.getByText("Bookmarked for the team.")).toBeVisible();
  const { calls } = await shellState(page);
  const call = calls.find((c) => c.args.body?.action === "setTeamBookmarkAction");
  expect(call?.command).toBe("server_request");
  expect(call?.args.method).toBe("POST");
  expect(call?.args.path).toBe("/api/desktop/actions/run");
  // The arguments the component passed, on the wire: the game, the new state, the options.
  expect(call?.args.body?.args).toEqual([expect.stringMatching(/^[A-Z0-9]+_\d+$/), true, { share: false }]);
});

test("nothing is sent but through the shell, and with no connection the call fails as offline", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/")) outside.push(r.url());
  });
  await withShell(page);
  await start(page, "/matches", "Matches");
  await answer(page, "setTeamBookmarkAction", { error: { kind: "unreachable", message: "the server could not be reached" } });
  await page.getByTestId("bookmark-game").first().click();
  await expect.poll(async () => (await shellState(page)).rejections.length).toBeGreaterThan(0);
  const { rejections } = await shellState(page);
  expect(rejections[0]).toMatchObject({ name: "DesktopActionError", failure: "offline" });
  expect(rejections[0]!.message).toMatch(/nothing was sent/);
  expect(outside).toEqual([]);
});

test("after the session's own action, its redirect refreshes the session, then loads the address as a new document (8v)", async ({ page }) => {
  // What the page asks of the shell, kept across documents: each document's start, each command, and
  // what each server_request carried.
  const log: string[] = [];
  const sent: unknown[] = [];
  await page.exposeFunction("__e2eLog", (entry: string, body?: unknown) => {
    log.push(entry);
    if (body !== undefined) sent.push(body);
  });
  await withShell(page);
  await page.addInitScript(() => {
    type Internals = { invoke: (command: string, args?: { refresh?: unknown; body?: { action?: unknown } }) => Promise<unknown> };
    const w = window as unknown as { __e2eLog: (entry: string, body?: unknown) => Promise<void>; __TAURI_INTERNALS__: Internals };
    void w.__e2eLog(`document ${location.pathname}${location.search}`);
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === "server_request") void w.__e2eLog(`server_request ${String(args?.body?.action)}`, JSON.parse(JSON.stringify(args?.body ?? null)));
      else void w.__e2eLog(command === "session_status" ? `session_status refresh=${args?.refresh === true}` : command);
      // The shell's check: the session is live (what it holds is not read here).
      if (command === "session_status") return { state: "live" };
      return invoke(command, args);
    };
  });
  await start(page, "/welcome?as=demo-newcomer", "Choose your password");
  // The server's redirect for a member whose setup is still to do (src/server/actions/auth.ts): back to the welcome steps.
  await answer(page, "setPermanentPasswordAction", { reply: { status: 200, body: { ok: true, redirect: { url: "/welcome?as=demo-newcomer", type: "push" }, refresh: true, cursor: "906.0" } } });
  const fields = page.locator('form[data-testid="set-password-form"] input[type="password"]');
  await expect(fields).toHaveCount(2);
  for (const field of await fields.all()) await field.fill("A-new-password-7");
  const before = await page.evaluate(() => history.length);
  await page.evaluate(() => void ((window as unknown as { __e2eEarlier: boolean }).__e2eEarlier = true));
  const asked = log.length;
  await page.getByRole("button", { name: "Save my password" }).click();

  await expect.poll(() => log.slice(asked, asked + 3)).toEqual(["server_request setPermanentPasswordAction", "session_status refresh=true", "document /welcome?as=demo-newcomer"]);
  await expect(page.getByRole("heading", { level: 1, name: "Choose your password" })).toBeVisible({ timeout: 60_000 });
  // A new document, put in the place of the old one: nothing of the old one's window, no new history entry, the form empty.
  expect(await page.evaluate(() => "__e2eEarlier" in window)).toBe(false);
  expect(await page.evaluate(() => history.length)).toBe(before);
  await expect(fields.first()).toHaveValue("");
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
  // The one call, with what the form passed.
  expect(sent).toEqual([{ action: "setPermanentPasswordAction", args: [{ next: "A-new-password-7", confirm: "A-new-password-7" }] }]);
});
