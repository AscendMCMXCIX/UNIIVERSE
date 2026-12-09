import { expect, test } from "@playwright/test";
import { start } from "./helpers";

/*
  The local database (src/platform/db.worker.ts, src/platform/local-db.ts): PGlite in a worker, in the
  origin-private file system. Created from the image on the first start, opened on the next, and what
  is written survives a restart.
*/

test("the database is created on the first start and opened, with its data, on the next", async ({ page }) => {
  await start(page, "/team", "Team Hub");
  expect(await page.evaluate(() => (window as unknown as { __desktopBoot: { existing: number } }).__desktopBoot.existing)).toBe(0);
  await page.evaluate(async () => {
    const db = (window as unknown as { __desktopDb: { exec(sql: string): Promise<unknown> } }).__desktopDb;
    await db.exec("create table e2e_probe (x int); insert into e2e_probe values (42);");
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
