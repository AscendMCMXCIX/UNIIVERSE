import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { users } from "@/server/db/schema";
import { NotSignedInError, REFUSED_LINE, refusingDb } from "./refusing-db";

/* The refusing database (refusing-db.ts): a handle whose every query rejects, logged as a class alone. */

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
    for (const line of logged.mock.calls) expect(line).toEqual([REFUSED_LINE]);
    await expect(close()).resolves.toBeUndefined();
  });
});
