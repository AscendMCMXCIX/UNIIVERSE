import { expect, test } from "@playwright/test";
import { start } from "./helpers";

/*
  The local database (src/platform/db-worker-body.ts, in the test flavor's worker, and
  src/platform/local-db.ts): PGlite in a worker, in the origin-private file system. Created from the
  image on the first start, opened on the next, and what is written survives a restart. Its session
  is read-only once it is ready (src/platform/db-prepare.ts): a write has to ask for it, as the
  sync's apply will.
*/

test("the database is created on the first start and opened, with its data, on the next", async ({ page }) => {
  // index.html's first frame (docs/2.0/decisions/0016-window-and-shell.md) shows while the database
  // opens, and the app's first render replaces it.
  const framed = page.waitForEvent("domcontentloaded").then(() => page.getByTestId("first-frame").isVisible());
  await start(page, "/team", "Team Hub");
  expect(await framed).toBe(true);
  await expect(page.getByTestId("first-frame")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __desktopBoot: { existing: number } }).__desktopBoot.existing)).toBe(0);
  await page.evaluate(async () => {
    const db = (window as unknown as { __desktopDb: { exec(sql: string): Promise<unknown> } }).__desktopDb;
    await db.exec("begin read write; create table e2e_probe (x int); insert into e2e_probe values (42); commit;");
  });

  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible({ timeout: 60_000 });
  expect(await page.evaluate(() => (window as unknown as { __desktopBoot: { existing: number } }).__desktopBoot.existing)).toBe(1);
  const rows = await page.evaluate(async () => {
    const db = (window as unknown as { __desktopDb: { query(sql: string): Promise<{ rows: unknown[] }> } }).__desktopDb;
    return (await db.query("select x from e2e_probe")).rows;
  });
  expect(rows).toEqual([{ x: 42 }]);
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

test("a copy that cannot be prepared stops the start with its reason, rather than leaving the window empty", async ({ page }) => {
  await start(page, "/team", "Team Hub");
  // A damaged copy: the ledger of applied migrations is lost. The next start opens the copy that is
  // on disk, and the check before its migrations finds no ledger (db-check.ts), rather than running
  // every migration again over the tables already there. The worker checks the copy as it starts
  // (db-worker-body.ts), and PGlite's worker tells no window that its start failed (db-connect.ts).
  await page.evaluate(async () => {
    const db = (window as unknown as { __desktopDb: { exec(sql: string): Promise<unknown> } }).__desktopDb;
    await db.exec("begin read write; drop table uniiverse_migrations; commit;");
  });
  await page.reload();
  await expect(page.locator("body")).toHaveText(/^UNIIVERSE could not start: The local database could not be opened: the local copy has lost its migration ledger$/, { timeout: 60_000 });
});
