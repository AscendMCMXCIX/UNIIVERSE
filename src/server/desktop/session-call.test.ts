import { describe, expect, it } from "vitest";
import { DrizzleQueryError } from "drizzle-orm";
import { errorDigest, failureCode } from "./session-call";

/*
  failureCode, the only part of an error the desktop endpoints' prelude logs (session-call.ts): a
  code or a kind that names nobody. The real driver's failures, on PGlite and PostgreSQL, are in
  tests/db/desktop-images.test.ts; these are the shapes a real failure rarely takes. And
  errorDigest, which the prelude and the action call log and answer with, for any value thrown.
*/

const ID = "0b9f1c3e-7d2a-4e6b-9a51-3c8d2f4e6a10";

describe("failureCode", () => {
  it("takes a failed query's SQLSTATE from its cause, never the query or its parameters", () => {
    const cause = Object.assign(new Error(`relation "user_avatars" does not exist`), { name: "PostgresError", code: "42P01" });
    const error = new DrizzleQueryError(`select "updated_at" from "user_avatars" where "user_avatars"."user_id" = $1`, [ID], cause);
    expect(error.message).toContain(ID);
    expect(failureCode(error)).toBe("42P01");
  });

  it("takes a system's or a driver's code, on the error or on what caused it", () => {
    expect(failureCode(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), { code: "ECONNREFUSED" }))).toBe("ECONNREFUSED");
    expect(failureCode(new DrizzleQueryError("select 1", [], Object.assign(new Error("write CONNECTION_CLOSED"), { code: "CONNECTION_CLOSED" })))).toBe("CONNECTION_CLOSED");
  });

  it("names the error's kind when there is no code: the kind of what caused it", () => {
    expect(failureCode(new Error(`no row for ${ID}`))).toBe("Error");
    expect(failureCode(new DrizzleQueryError("select 1", [ID], new TypeError(`cannot read ${ID}`)))).toBe("TypeError");
  });

  it("never takes a code or a kind that is not of their shapes, which could be data", () => {
    expect(failureCode(Object.assign(new Error("x"), { code: ID }))).toBe("Error");
    expect(failureCode(Object.assign(new Error("x"), { code: "s1.abcdefghijklmnopqrstuvwxyz0123456789" }))).toBe("Error");
    expect(failureCode({ name: `Ace ${ID}`, message: "x" })).toBe("unknown");
    expect(failureCode({ name: "a".repeat(64) })).toBe("unknown");
  });

  it("names anything else thrown by its type alone, and ends on a cycle or a field it cannot read", () => {
    expect(failureCode(`the member ${ID}`)).toBe("string");
    expect(failureCode(undefined)).toBe("undefined");
    expect(failureCode(null)).toBe("null");
    const looped: { name: string; cause?: unknown } = { name: "LoopError" };
    looped.cause = looped;
    expect(failureCode(looped)).toBe("LoopError");
    const unreadable = Object.defineProperty({}, "code", {
      get() {
        throw new Error(ID);
      },
    });
    expect(failureCode(unreadable)).toBe("unknown");
  });
});

describe("errorDigest", () => {
  it("digests an error as Next does, and any other value thrown, even one no text can be made of", () => {
    expect(errorDigest(new Error("x"))).toMatch(/^\d+$/);
    expect(errorDigest("x")).toMatch(/^\d+$/);
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const message = Object.defineProperty(new Error("x"), "message", {
      get() {
        throw new Error(ID);
      },
    });
    const text = { toString: () => { throw new Error(ID); } };
    for (const thrown of [Object.create(null), proxy, message, text]) expect(errorDigest(thrown)).toMatch(/^\d+$/);
  });
});
