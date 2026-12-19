import { expect, test, type Page } from "@playwright/test";
import { start } from "./helpers";

/*
  The local database (src/platform/db-worker-body.ts, in the test flavor's worker, and
  src/platform/local-db.ts): PGlite in a worker, in the origin-private file system. Created from the
  image on the first start and sealed (src/platform/copy-files.ts), opened on the next, and what is
  written survives a restart. Its session is read-only once it is ready (src/platform/db-prepare.ts):
  a write has to ask for it, as the sync's apply will. A copy found damaged is replaced, and one this
  build cannot prepare stops the start with its reason (src/platform/copy-lifecycle.ts). The copy's
  whole lifecycle, across restarts of the browser, is e2e/copy-lifecycle.spec.ts's.
*/

interface Boot {
  existing?: number;
  store: string;
  created: boolean;
  copyId: string | null;
  repaired: string | null;
}

const boot = (page: Page) => page.evaluate(() => (window as unknown as { __desktopBoot: Boot }).__desktopBoot);

/** The seal beside the copy, as the start wrote it. */
const seal = (page: Page) =>
  page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    return JSON.parse(await (await (await root.getFileHandle("uniiverse-copy.json")).getFile()).text()) as Record<string, unknown>;
  });

/** The names at the root of the origin-private file system. */
const originPrivateRoot = (page: Page) =>
  page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const names: string[] = [];
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name);
    return names.sort();
  });

/** Counts every navigator.storage.persist() the page asks, from before its first script. */
const countPersist = (page: Page) =>
  page.addInitScript(() => {
    const calls: number[] = [];
    (window as unknown as { __e2ePersist: number[] }).__e2ePersist = calls;
    const storage = navigator.storage;
    const persist = storage.persist.bind(storage);
    storage.persist = async () => {
      calls.push(1);
      return persist();
    };
  });
const persisted = (page: Page) => page.evaluate(() => (window as unknown as { __e2ePersist: number[] }).__e2ePersist.length);

test("the database is created on the first start and opened, with its data, on the next", async ({ page }) => {
  await countPersist(page);
  // index.html's first frame (docs/2.0/decisions/0016-window-and-shell.md) shows while the database
  // opens, and the app's first render replaces it.
  const framed = page.waitForEvent("domcontentloaded").then(() => page.getByTestId("first-frame").isVisible());
  await start(page, "/team", "Team Hub");
  expect(await framed).toBe(true);
  await expect(page.getByTestId("first-frame")).toHaveCount(0);
  const made = await boot(page);
  expect(made.existing).toBe(0);
  // Sealed once it was ready and checked, as made from the image, by this build; persist() asked once, for it.
  expect(await seal(page)).toMatchObject({ format: 1, copyId: made.copyId, createdBy: "image", pgMajor: 19 });
  expect(await originPrivateRoot(page)).toEqual(["uniiverse-copy", "uniiverse-copy.json"]);
  expect(await persisted(page)).toBe(1);
  await page.evaluate(async () => {
    const db = (window as unknown as { __desktopDb: { exec(sql: string): Promise<unknown> } }).__desktopDb;
    await db.exec("begin read write; create table e2e_probe (x int); insert into e2e_probe values (42); commit;");
  });

  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible({ timeout: 60_000 });
  expect(await page.evaluate(() => (window as unknown as { __desktopBoot: { existing: number } }).__desktopBoot.existing)).toBe(1);
  expect(await boot(page)).toMatchObject({ copyId: made.copyId, repaired: null });
  expect(await seal(page)).toMatchObject({ copyId: made.copyId });
  expect(await persisted(page)).toBe(0);
  const rows = await page.evaluate(async () => {
    const db = (window as unknown as { __desktopDb: { query(sql: string): Promise<{ rows: unknown[] }> } }).__desktopDb;
    return (await db.query("select x from e2e_probe")).rows;
  });
  expect(rows).toEqual([{ x: 42 }]);
});

test("the next start's frame draws the outline of the page this start opened, kept as its pattern alone: no query (8s, ADR 0022 decision 1)", async ({ page }) => {
  await start(page, "/team", "Team Hub");
  expect(await page.evaluate(() => localStorage.getItem("uniiverse:route-pattern"))).toBe("/team");
  const outline = page.waitForEvent("domcontentloaded").then(() => page.locator("[data-frame-outline]:not([hidden])").getAttribute("data-frame-outline"));
  await page.reload();
  expect(await outline).toBe("app");
  await expect(page.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("first-frame")).toHaveCount(0);
});

test("the copy is read-only: a write that does not ask to write is refused, and changes nothing", async ({ page }) => {
  await start(page, "/team", "Team Hub");
  const outcome = await page.evaluate(async () => {
    const db = (window as unknown as { __desktopDb: { exec(sql: string): Promise<unknown>; query(sql: string): Promise<{ rows: Array<Record<string, unknown>> }> } }).__desktopDb;
    const refused = async (sql: string) => {
      try {
        await db.exec(sql);
        return "written";
      } catch (error) {
        return String(error instanceof Error ? error.message : error);
      }
    };
    const before = (await db.query("select name from teams")).rows;
    const update = await refused("update teams set name = 'Changed on the device'");
    const insert = await refused("insert into teams (name) values ('Second team')");
    const create = await refused("create table e2e_refused (x int)");
    const inTransaction = await refused("begin; update teams set name = 'Changed on the device'; commit;");
    // The failed statement leaves that transaction open and aborted: end it before reading again.
    await db.exec("rollback");
    return { update, insert, create, inTransaction, before, after: (await db.query("select name from teams")).rows, setting: (await db.query("show default_transaction_read_only")).rows };
  });
  expect(outcome.update).toMatch(/cannot execute UPDATE in a read-only transaction/);
  expect(outcome.insert).toMatch(/cannot execute INSERT in a read-only transaction/);
  expect(outcome.create).toMatch(/cannot execute CREATE TABLE in a read-only transaction/);
  // A plain BEGIN is read-only too: only BEGIN READ WRITE writes.
  expect(outcome.inTransaction).toMatch(/cannot execute UPDATE in a read-only transaction/);
  expect(outcome.after).toEqual(outcome.before);
  expect(outcome.setting).toEqual([{ default_transaction_read_only: "on" }]);
});

test("a sealed copy whose ledger was dropped is replaced: the toast, a new copy, its ledger back, the demo's rows from the image", async ({ page }) => {
  await start(page, "/team", "Team Hub");
  const first = await boot(page);
  // A damaged copy: the ledger of applied migrations is lost. The next start opens the copy that is
  // on disk, and the check before its migrations finds no ledger (db-check.ts), rather than running
  // every migration again over the tables already there: the copy is replaced from the image.
  await page.evaluate(async () => {
    const db = (window as unknown as { __desktopDb: { exec(sql: string): Promise<unknown> } }).__desktopDb;
    await db.exec("begin read write; drop table uniiverse_migrations; commit;");
  });
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("toast").filter({ hasText: "Your local copy was replaced" })).toContainText("It was damaged.");
  const replaced = await boot(page);
  expect(replaced).toMatchObject({ repaired: "damaged", existing: 0 });
  expect(replaced.copyId).not.toBe(first.copyId);
  expect(await seal(page)).toMatchObject({ copyId: replaced.copyId, createdBy: "image" });
  const counts = await page.evaluate(async () => {
    const db = (window as unknown as { __desktopDb: { query(sql: string): Promise<{ rows: Array<Record<string, number>> }> } }).__desktopDb;
    return (await db.query("select (select count(*)::int from uniiverse_migrations) as ledger, (select count(*)::int from players) as players")).rows[0];
  });
  expect(counts?.ledger).toBeGreaterThanOrEqual(76);
  expect(counts?.players).toBeGreaterThan(0);
});

test("a copy this build cannot prepare stops the start with its reason, and is kept: the next start opens it", async ({ page }) => {
  await start(page, "/team", "Team Hub");
  const first = await boot(page);
  // A migration that fails on any database: the copy cannot be upgraded, and the check that would
  // have to pass before it is replaced (a new copy made in memory) fails the same way, so the start
  // stops, in ADR 0013's words, with nothing deleted.
  await page.goto("/team?as=member&migrations=extra:e2e-broken");
  const stop = page.getByTestId("start-stop");
  await expect(stop).toHaveAttribute("data-reason", "app-broken", { timeout: 60_000 });
  await expect(stop.getByRole("heading", { level: 1 })).toHaveText("UNIIVERSE couldn't prepare your local copy");
  // Nothing was deleted: the copy is kept, and the screen says so (7O-UNCHANGED).
  await expect(stop.getByText("Your local copy has not been changed. Install the latest version of UNIIVERSE.", { exact: true })).toBeVisible();
  await stop.getByText("Details", { exact: true }).click();
  await expect(stop.getByTestId("start-reason")).toHaveText(/^The local database could not be opened: relation "e2e_missing" does not exist$/);
  expect(await seal(page)).toMatchObject({ copyId: first.copyId });

  await page.goto("/team?as=member");
  await expect(page.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible({ timeout: 60_000 });
  expect(await boot(page)).toMatchObject({ copyId: first.copyId, repaired: null, existing: 1 });
});

test("?store=memory keeps the copy in memory: nothing on disk, no seal, nothing in the web folder, the private file system out of reach, and persist() never asked (8s, K17)", async ({ page, context }) => {
  await countPersist(page);
  await start(page, "/team?store=memory", "Team Hub");
  const made = await boot(page);
  expect(made).toMatchObject({ store: "memory", created: true, copyId: null, repaired: null });
  expect(made.existing).toBeUndefined();
  expect(await persisted(page)).toBe(0);
  // A Memory start takes the private file system away from the window (src/platform/opfs-guard.ts).
  const reach = () =>
    page.evaluate(async () => {
      try {
        await navigator.storage.getDirectory();
        return "reachable";
      } catch (error) {
        return (error as Error).name;
      }
    });
  expect(await reach()).toBe("NotAllowedError");
  // Neither the notice's marker nor the route pattern is kept (src/platform/web-folder.ts).
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("uniiverse:")))).toEqual([]);
  // Read beside the app, from a blank page of its origin: nothing on disk.
  await context.route("**/e2e-blank", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>blank</title>" }));
  const blank = await context.newPage();
  await blank.goto("/e2e-blank");
  expect(await originPrivateRoot(blank)).toEqual([]);
});
