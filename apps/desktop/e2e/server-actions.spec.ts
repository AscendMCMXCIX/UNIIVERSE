import { expect, test, type Page } from "@playwright/test";
import { start } from "./helpers";

/*
  Server actions on the desktop (docs/2.0/decisions/0012-desktop-action-call.md): the build replaces
  every "use server" module with calls to the server (build/server-actions.ts), so the web's own
  components call the server's actions through the shell. Here a stand-in for the shell's internals
  answers as the server's endpoint would, and the web's real components are used: what they send,
  and what they do with a result, a redirect and a failure. The real endpoint is tested in
  tests/db/desktop-actions.test.ts and tests/db/desktop-action-client.test.ts.
*/

interface ShellCall {
  command: string;
  args: { method?: string; path?: string; body?: { action?: string; args?: unknown[] } };
}
interface Rejection {
  name?: string;
  failure?: string;
  message: string;
}
interface Shell {
  calls: ShellCall[];
  answers: Record<string, { reply?: { status: number; body: unknown }; error?: unknown }>;
  rejections: Rejection[];
}

async function withShell(page: Page): Promise<void> {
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

const shellState = (page: Page) => page.evaluate(() => (window as unknown as { __shell: Shell }).__shell);
const answer = (page: Page, action: string, value: Shell["answers"][string]) =>
  page.evaluate(([name, v]) => void ((window as unknown as { __shell: Shell }).__shell.answers[name] = v), [action, value] as const);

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

test("an action's redirect navigates, pushed, and the form that called it starts afresh", async ({ page }) => {
  await withShell(page);
  await start(page, "/welcome?as=demo-newcomer", "Choose your password");
  await answer(page, "setPermanentPasswordAction", { reply: { status: 200, body: { ok: true, redirect: { url: "/welcome?saved=1", type: "push" }, refresh: true, cursor: "906.0" } } });
  const fields = page.locator('form[data-testid="set-password-form"] input[type="password"]');
  await expect(fields).toHaveCount(2);
  for (const field of await fields.all()) await field.fill("A-new-password-7");
  const before = await page.evaluate(() => history.length);
  await page.getByRole("button", { name: "Save my password" }).click();
  await expect(page).toHaveURL(/\/welcome\?saved=1$/);
  expect(await page.evaluate(() => history.length)).toBe(before + 1);
  // The boundary remounted the form: what was typed is gone, and no error is shown.
  await expect(page.getByRole("heading", { level: 1, name: "Choose your password" })).toBeVisible();
  await expect(fields.first()).toHaveValue("");
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
  const { calls, rejections } = await shellState(page);
  expect(calls.filter((c) => c.args.body?.action === "setPermanentPasswordAction")).toHaveLength(1);
  expect(calls.find((c) => c.args.body?.action === "setPermanentPasswordAction")?.args.body?.args).toEqual([{ next: "A-new-password-7", confirm: "A-new-password-7" }]);
  expect(rejections).toEqual([]);
});
