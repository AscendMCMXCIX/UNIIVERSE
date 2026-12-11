import { messages } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { reportOnce, type DbRuntime } from "./db-messages";
import { runtimeKind, watched, WatchedPGlite } from "./watched-pglite";

/*
  The runtime watch (watched-pglite.ts) on a stand-in for PGlite: silent until armed; then damage, a
  full disk and a crash reported once each through the worker's reporter, every other database error
  left to its caller; and the original error always rethrown. Then on a real PGlite, in memory, with
  the errors raised by SQL: its queries, execs and transactions all pass through the watch. Damage in
  the copy's files at its opening is tests/db/desktop-local-copy.test.ts's.
*/

function databaseError(message: string, fields: { code?: string; hint?: string } = {}) {
  return Object.assign(new messages.DatabaseError(message, 0, "error"), fields);
}

/** PGlite's two throwing paths, failing with whatever the test sets. */
class StandIn {
  failure: unknown = null;
  async execProtocol(message: Uint8Array): Promise<{ answered: number }> {
    if (this.failure) throw this.failure;
    return { answered: message.length };
  }
  async execProtocolStream(message: Uint8Array): Promise<string[]> {
    if (this.failure) throw this.failure;
    return [`answered ${message.length}`];
  }
}

class Watched extends watched(StandIn) {}

/** A watched stand-in, armed with the worker's reporter, and what it reported. */
function armed() {
  const db = new Watched();
  const reported: DbRuntime[] = [];
  db.armRuntimeWatch(reportOnce((message) => reported.push(message)));
  return { db, reported };
}

async function failWith(db: Watched, error: unknown, path: "execProtocol" | "execProtocolStream" = "execProtocolStream") {
  db.failure = error;
  const caught = await (path === "execProtocol" ? db.execProtocol(new Uint8Array(1) as never) : db.execProtocolStream(new Uint8Array(1) as never)).then(
    () => null,
    (thrown: unknown) => thrown,
  );
  // Always the original error, rethrown.
  expect(caught).toBe(error);
}

describe("the runtime watch", () => {
  it("answers as its base does", async () => {
    const { db, reported } = armed();
    await expect(db.execProtocol(new Uint8Array(3) as never)).resolves.toEqual({ answered: 3 });
    await expect(db.execProtocolStream(new Uint8Array(2) as never)).resolves.toEqual(["answered 2"]);
    expect(reported).toEqual([]);
  });

  it("is silent before it is armed", async () => {
    const db = new Watched();
    await failWith(db, databaseError("invalid page in block 0", { code: "XX001" }));
    await failWith(db, new TypeError("Cannot read properties of undefined (reading 'sh')"));
  });

  // Each path's own report: the first failure goes through it, and the rest, through both paths, are not said again.
  it.each(["execProtocol", "execProtocolStream"] as const)("reports damage once, first met on %s: XX001, XX002, 58P01 and 58030", async (path) => {
    const { db, reported } = armed();
    const other = path === "execProtocol" ? "execProtocolStream" : "execProtocol";
    await failWith(db, databaseError("invalid page in block 0", { code: "XX001" }), path);
    await failWith(db, databaseError("index is corrupted", { code: "XX002" }), other);
    await failWith(db, databaseError('could not open file "base/5/16384"', { code: "58P01" }), path);
    await failWith(db, databaseError("could not read block", { code: "58030" }), other);
    expect(reported).toEqual([{ type: "uniiverse:db-runtime", kind: "damaged", code: "XX001", name: "DatabaseError" }]);
    for (const code of ["XX002", "58P01", "58030"]) expect(runtimeKind(databaseError("x", { code }))).toBe("damaged");
  });

  it("reports a full disk: 53100, the hint, or 'File too large', and never as damage", async () => {
    const { db, reported } = armed();
    await failWith(db, databaseError('could not extend file "base/5/16384": File too large', { code: "XX000", hint: "Check free disk space." }));
    expect(reported).toEqual([{ type: "uniiverse:db-runtime", kind: "disk-full", code: "XX000", name: "DatabaseError" }]);
    expect(runtimeKind(databaseError("could not write", { code: "53100" }))).toBe("disk-full");
    expect(runtimeKind(databaseError("could not extend file: File too large", { code: "XX000" }))).toBe("disk-full");
    // An I/O error that says to check free disk space is a full disk: a full disk never rebuilds the copy.
    expect(runtimeKind(databaseError("could not extend file", { code: "58030", hint: "Check free disk space." }))).toBe("disk-full");
  });

  it("reports a crash for what is not the database's error", async () => {
    const { db, reported } = armed();
    await failWith(db, new WebAssembly.RuntimeError("unreachable"));
    expect(reported).toEqual([{ type: "uniiverse:db-runtime", kind: "crashed", name: "RuntimeError" }]);
  });

  it("leaves every other database error to its caller", async () => {
    const { db, reported } = armed();
    await failWith(db, databaseError("duplicate key value violates unique constraint", { code: "23505" }));
    await failWith(db, databaseError('relation "e2e_missing" does not exist', { code: "42P01" }));
    await failWith(db, databaseError("cannot execute INSERT in a read-only transaction", { code: "25006" }));
    expect(reported).toEqual([]);
  });
});

// A real PGlite takes 2 to 4 seconds to start here, more on a busy or slower runner: beyond the 5 s default.
describe("the runtime watch on a real PGlite", { timeout: 30_000 }, () => {
  const raise = (code: string, hint?: string) => `DO $$ BEGIN RAISE EXCEPTION 'synthetic %', '${code}' USING ERRCODE = '${code}'${hint ? `, HINT = '${hint}'` : ""}; END $$`;

  it("sees the errors of queries, execs and transactions, reports each kind once, and rethrows them", async () => {
    const db = new WatchedPGlite();
    try {
      const reported: DbRuntime[] = [];
      const caught = async (call: Promise<unknown>) => call.then(() => null, (error: unknown) => error);
      // Silent before it is armed.
      expect(await caught(db.query(raise("XX001")))).toBeInstanceOf(messages.DatabaseError);
      db.armRuntimeWatch(reportOnce((message) => reported.push(message)));

      const damage = await caught(db.query(raise("XX001")));
      expect(damage).toBeInstanceOf(messages.DatabaseError);
      expect(damage).toMatchObject({ code: "XX001", message: "synthetic XX001" });
      expect(await caught(db.exec(raise("58P01")))).toMatchObject({ code: "58P01" });
      expect(await caught(db.transaction((tx) => tx.query(raise("53100"))))).toMatchObject({ code: "53100" });
      expect(await caught(db.query(raise("23505")))).toMatchObject({ code: "23505" });
      expect(await caught(db.exec("SELECT * FROM e2e_missing"))).toMatchObject({ code: "42P01" });
      expect(reported).toEqual([
        { type: "uniiverse:db-runtime", kind: "damaged", code: "XX001", name: "DatabaseError" },
        { type: "uniiverse:db-runtime", kind: "disk-full", code: "53100", name: "DatabaseError" },
      ]);
      // The database goes on answering.
      expect((await db.query<{ one: number }>("SELECT 1 AS one")).rows).toEqual([{ one: 1 }]);
    } finally {
      await db.close();
    }
  });
});
