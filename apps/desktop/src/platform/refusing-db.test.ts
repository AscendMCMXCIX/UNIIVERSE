import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { users } from "@/server/db/schema";
import { NotSignedInError, REFUSED_LINE, refusingDb } from "./refusing-db";

/* The refusing database (refusing-db.ts): a handle whose every query rejects, logged with the table it was for alone. */

afterEach(() => vi.restoreAllMocks());

describe("the refusing database", () => {
  it("rejects every query, read or write, raw or in a transaction, with NotSignedInError, logging a class and never the query", async () => {
    const logged = vi.spyOn(console, "info").mockImplementation(() => {});
    const { db, close } = await refusingDb();
    const calls: Array<() => Promise<unknown>> = [
      () => db.select().from(users),
      () => db.execute(sql`select 1`),
      () => db.insert(users).values({ username: "x" } as never),
      () => db.transaction(async (tx) => tx.select().from(users)),
    ];
    for (const call of calls) {
      const error = await call().then(
        () => null,
        (caught: unknown) => caught,
      );
      // Drizzle wraps a client's refusal (DrizzleQueryError), with the refusal as its cause.
      expect(error instanceof NotSignedInError || (error as { cause?: unknown } | null)?.cause instanceof NotSignedInError, String(error)).toBe(true);
    }
    expect(logged.mock.calls.length).toBeGreaterThanOrEqual(calls.length);
    for (const [line] of logged.mock.calls) expect(String(line).startsWith(REFUSED_LINE)).toBe(true);
    await expect(close()).resolves.toBeUndefined();
  });

  it("names the table a refused call was for, so a browser test can see what a signed-out page read; never the query or its values", async () => {
    const logged = vi.spyOn(console, "info").mockImplementation(() => {});
    const { db } = await refusingDb();
    const refused = (call: () => Promise<unknown>) => call().then(() => null, () => null);
    await refused(() => db.select({ id: users.id }).from(users).where(eq(users.username, "a-name-never-logged")));
    await refused(() => db.update(users).set({ username: "another-value" } as never).where(eq(users.id, "x")));
    await refused(() => db.execute(sql`select 1`));
    expect(logged.mock.calls).toEqual([[`${REFUSED_LINE} (users)`], [`${REFUSED_LINE} (users)`], [REFUSED_LINE]]);
  });
});
