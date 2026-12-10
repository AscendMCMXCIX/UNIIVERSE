import { mkdtemp, open as openFile, rm, truncate, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { EMBEDDED_MIGRATIONS, type EmbeddedMigration } from "@/server/db/migrations.generated";
import { COPY_PG_MAJOR } from "../../apps/desktop/src/platform/copy-files";
import { StageError } from "../../apps/desktop/src/platform/db-check";
import { prepareLocalDatabase } from "../../apps/desktop/src/platform/db-prepare";
import { TEST_FIXTURES } from "../../apps/desktop/src/testing/test-migrations";

/*
  The desktop's local copy (apps/desktop/src/platform), on real PGlite over real files: each copy is
  a temporary folder that PGlite reads and writes through Node's file system, as the desktop's worker
  does through the private file system. Part 1: the check on every opening and the preparation
  (db-check.ts, db-prepare.ts). Damage is made the way a disk makes it: bytes changed in a closed
  copy's files, a file gone, a file cut short.

  It never reads TEST_DATABASE_URL: the copy is PGlite wherever the suite runs.
*/

const last = EMBEDDED_MIGRATIONS[EMBEDDED_MIGRATIONS.length - 1] as EmbeddedMigration;

/** The test flavor's own test migrations (apps/desktop/src/testing/test-migrations.ts), and one more of this file's. */
const E2E_TABLE = TEST_FIXTURES["e2e-table"] as EmbeddedMigration;
const E2E_NOT_NULL = TEST_FIXTURES["e2e-not-null"] as EmbeddedMigration;
const E2E_SIDE: EmbeddedMigration = { idx: 9100, tag: "e2e_side", hash: "e2e_side-hash", statements: ["CREATE TABLE e2e_side (y int)"] };

const folders: string[] = [];
const clients: PGlite[] = [];

async function folder(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "uniiverse-copy-"));
  folders.push(dir);
  return dir;
}

/** A copy in its own folder: made from an image, or a fresh cluster (PGlite runs initdb) without one. */
async function newCopy(image?: Blob): Promise<{ dir: string; pg: PGlite }> {
  const dir = await folder();
  const pg = await started(new PGlite(dir, image ? { loadDataDir: image } : {}));
  return { dir, pg };
}

/** The copy in this folder, opened again. */
const reopen = (dir: string) => started(new PGlite(dir));

async function started(pg: PGlite): Promise<PGlite> {
  clients.push(pg);
  await pg.waitReady;
  return pg;
}

/** Closes a copy as the app does when it quits: everything written, then a clean shutdown. */
async function closeCopy(pg: PGlite): Promise<void> {
  await pg.exec("CHECKPOINT");
  await pg.close();
}

/** A relation's main file in a copy's folder (pg_relation_filepath is relative to the data directory). */
async function fileOf(pg: PGlite, dir: string, relation: string): Promise<string> {
  const { rows } = await pg.query<{ path: string }>("SELECT pg_relation_filepath($1::regclass) AS path", [relation]);
  return join(dir, ...(rows[0] as { path: string }).path.split("/"));
}

/** The innermost cause: the database's own error under Drizzle's "Failed query" and the StageError. */
function innermost(error: unknown): unknown {
  let current = error;
  while (current instanceof Error && current.cause instanceof Error) current = current.cause;
  return current;
}

async function failure(run: Promise<unknown>): Promise<StageError> {
  const error = await run.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(StageError);
  return error as StageError;
}

/** Counts the transactions a client opens: each BEGIN (or START TRANSACTION) it sends Postgres. */
function countBegins(pg: PGlite): () => number {
  let begins = 0;
  const send = pg.execProtocolStream.bind(pg);
  pg.execProtocolStream = ((message, options) => {
    for (const statement of statementsIn(message)) if (/^\s*(begin|start\s+transaction)\b/i.test(statement)) begins++;
    return send(message, options);
  }) as PGlite["execProtocolStream"];
  return () => begins;
}

/** The SQL of each simple query (Q) and each statement parsed (P) in a buffer of frontend messages. */
function statementsIn(message: Uint8Array): string[] {
  const view = new DataView(message.buffer, message.byteOffset, message.byteLength);
  const text = (from: number): [string, number] => {
    let end = from;
    while (end < message.length && message[end] !== 0) end++;
    return [new TextDecoder().decode(message.subarray(from, end)), end + 1];
  };
  const statements: string[] = [];
  for (let at = 0; at + 5 <= message.length; at += 1 + view.getInt32(at + 1)) {
    if (message[at] === 0x51) statements.push(text(at + 5)[0]);
    else if (message[at] === 0x50) statements.push(text(text(at + 5)[1])[0]);
  }
  return statements;
}

const ledgerTags = async (pg: PGlite, like: string) => (await pg.query<{ tag: string }>("SELECT tag FROM uniiverse_migrations WHERE tag LIKE $1 ORDER BY tag", [like])).rows.map((row) => row.tag);

const SYNTHETIC_PATCHES = "INSERT INTO patches (id, ddragon_version, sort_key) VALUES ('99.1', '99.1.1', 990001), ('99.2', '99.2.1', 990002), ('99.3', '99.3.1', 990003)";

/** This build's copy, as a new device gets it: every migration, checked. */
let current: Blob;
/** A copy the previous release made: every migration but the last, with rows. */
let previous: Blob;

beforeAll(async () => {
  const pg = new PGlite();
  await prepareLocalDatabase(pg);
  current = await pg.dumpDataDir("none");
  await pg.close();

  const older = new PGlite();
  await prepareLocalDatabase(older, { migrations: EMBEDDED_MIGRATIONS.slice(0, -1) });
  await older.exec(`BEGIN READ WRITE; ${SYNTHETIC_PATCHES}; COMMIT`);
  previous = await older.dumpDataDir("none");
  await older.close();
});

afterEach(async () => {
  for (const pg of clients.splice(0)) if (!pg.closed) await pg.close().catch(() => undefined);
});

afterAll(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe("the check on every opening, and the preparation (part 1)", () => {
  it("passes a fresh copy without a transaction, records the check's time, and leaves the session refusing writes", async () => {
    const { pg } = await newCopy(current);
    const begins = countBegins(pg);
    const prepared = await prepareLocalDatabase(pg);
    expect(prepared.applied).toEqual([]);
    expect(prepared.checkMs).toBeGreaterThan(0);
    expect(begins()).toBe(0);
    await expect(pg.query("INSERT INTO patches (id, ddragon_version, sort_key) VALUES ('99.9', '99.9.1', 1)")).rejects.toMatchObject({ code: "25006" });
  });

  it("upgrades a sealed copy of the previous release: the last migration alone, its rows kept, in one transaction", async () => {
    const { pg } = await newCopy(previous);
    const begins = countBegins(pg);
    const stages: string[] = [];
    const prepared = await prepareLocalDatabase(pg, { sealed: true, onStage: (stage) => stages.push(stage) });
    expect(prepared.applied).toEqual([last.tag]);
    expect(stages).toEqual(["updating"]);
    expect(begins()).toBe(1);
    expect((await pg.query<{ id: string }>("SELECT id FROM patches WHERE id LIKE '99.%' ORDER BY id")).rows).toEqual([{ id: "99.1" }, { id: "99.2" }, { id: "99.3" }]);
  });

  it("applies nothing when the data blocks an upgrade: 23502, the migration named, the whole batch undone", async () => {
    const { dir, pg } = await newCopy(current);
    expect((await prepareLocalDatabase(pg, { migrations: [...EMBEDDED_MIGRATIONS, E2E_TABLE] })).applied).toEqual(["e2e_table"]);
    await pg.exec("BEGIN READ WRITE; INSERT INTO e2e_t VALUES (NULL); COMMIT");
    await closeCopy(pg);

    const copy = await reopen(dir);
    const begins = countBegins(copy);
    const error = await failure(prepareLocalDatabase(copy, { sealed: true, migrations: [...EMBEDDED_MIGRATIONS, E2E_TABLE, E2E_SIDE, E2E_NOT_NULL] }));
    expect(error).toMatchObject({ stage: "migrate", tag: "e2e_not_null" });
    expect(error.verdict).toBeUndefined();
    expect(innermost(error)).toMatchObject({ code: "23502" });
    expect(begins()).toBe(1);
    expect(await ledgerTags(copy, "e2e%")).toEqual(["e2e_table"]);
    expect((await copy.query("SELECT to_regclass('public.e2e_side') AS side")).rows).toEqual([{ side: null }]);
    expect((await copy.query("SELECT is_nullable FROM information_schema.columns WHERE table_name = 'e2e_t' AND column_name = 'x'")).rows).toEqual([{ is_nullable: "YES" }]);
  });

  it("finds a sealed copy with no ledger damaged before migrating it; the same cluster unsealed is made a copy", async () => {
    // A fresh cluster: what a copy whose state file or PG_VERSION was lost turns into as PGlite opens it.
    const { pg } = await newCopy();
    const error = await failure(prepareLocalDatabase(pg, { sealed: true }));
    expect(error).toMatchObject({ stage: "precheck", verdict: { kind: "damaged", reason: "no-ledger" } });
    expect((await pg.query("SELECT to_regclass('public.uniiverse_migrations') AS ledger")).rows).toEqual([{ ledger: null }]);

    const stages: string[] = [];
    const prepared = await prepareLocalDatabase(pg, { sealed: false, onStage: (stage) => stages.push(stage) });
    expect(prepared.applied).toEqual(EMBEDDED_MIGRATIONS.map((migration) => migration.tag));
    // Being made, not updated: the window keeps saying so.
    expect(stages).toEqual([]);
  });

  it("finds a copy that a newer build made incompatible, and a downgrade the same, before migrating", async () => {
    const { pg } = await newCopy(current);
    await pg.exec("INSERT INTO uniiverse_migrations (tag, hash) VALUES ('9999_from_a_newer_build', 'unknown-hash')");
    const begins = countBegins(pg);
    const error = await failure(prepareLocalDatabase(pg, { sealed: true }));
    expect(error).toMatchObject({ stage: "precheck", verdict: { kind: "incompatible", reason: "newer-version" } });
    expect(error.message).toContain("9999_from_a_newer_build");
    expect(begins()).toBe(0);

    const { pg: full } = await newCopy(current);
    const downgrade = await failure(prepareLocalDatabase(full, { sealed: true, migrations: EMBEDDED_MIGRATIONS.slice(0, -1) }));
    expect(downgrade).toMatchObject({ stage: "precheck", verdict: { kind: "incompatible", reason: "newer-version" } });
  });

  it("compares the ledger of a database being made too: an image another build made is refused before it is sealed", async () => {
    const { pg } = await newCopy(current);
    await pg.exec("INSERT INTO uniiverse_migrations (tag, hash) VALUES ('9999_from_a_newer_build', 'unknown-hash')");
    const error = await failure(prepareLocalDatabase(pg, { sealed: false }));
    expect(error).toMatchObject({ stage: "precheck", verdict: { kind: "incompatible", reason: "newer-version" } });
  });

  it("finds a copy whose applied migration was edited since incompatible", async () => {
    const { pg } = await newCopy(current);
    const edited = EMBEDDED_MIGRATIONS[10] as EmbeddedMigration;
    await pg.query("UPDATE uniiverse_migrations SET hash = 'edited-since' WHERE tag = $1", [edited.tag]);
    const error = await failure(prepareLocalDatabase(pg, { sealed: true }));
    expect(error).toMatchObject({ stage: "precheck", verdict: { kind: "incompatible", reason: "changed-migration" } });
    expect(error.message).toContain(edited.tag);
  });

  it("finds a copy missing a catalogued table damaged", async () => {
    const { pg } = await newCopy(current);
    await pg.exec("DROP TABLE lineup_substitutes");
    const error = await failure(prepareLocalDatabase(pg, { sealed: true }));
    expect(error).toMatchObject({ stage: "postcheck", verdict: { kind: "damaged", reason: "missing-table" } });
    expect(error.message).toContain("lineup_substitutes");
  });

  describe("damage in the copy's files", () => {
    /** A closed copy whose patches table holds rows, with its heap's and its primary key's files. */
    async function closedCopy() {
      const { dir, pg } = await newCopy(current);
      await pg.exec(SYNTHETIC_PATCHES);
      const heap = await fileOf(pg, dir, "public.patches");
      const index = await fileOf(pg, dir, "public.patches_pkey");
      const ledger = await fileOf(pg, dir, "public.uniiverse_migrations");
      await closeCopy(pg);
      return { dir, heap, index, ledger };
    }

    /** Overwrites bytes inside a file's first page, as a bad sector or a torn write leaves it. */
    async function garble(file: string): Promise<void> {
      const handle = await openFile(file, "r+");
      try {
        await handle.write(Buffer.alloc(100, 0xab), 0, 100, 100);
      } finally {
        await handle.close();
      }
    }

    it("a garbled first page of a table fails the postcheck with XX001", async () => {
      const { dir, heap } = await closedCopy();
      await garble(heap);
      const error = await failure(prepareLocalDatabase(await reopen(dir), { sealed: true }));
      expect(error.stage).toBe("postcheck");
      expect(error.verdict).toBeUndefined();
      expect(innermost(error)).toMatchObject({ code: "XX001" });
    });

    it("a garbled ledger fails the precheck, with the database's own error", async () => {
      const { dir, ledger } = await closedCopy();
      await garble(ledger);
      const error = await failure(prepareLocalDatabase(await reopen(dir), { sealed: true }));
      expect(error.stage).toBe("precheck");
      expect(innermost(error)).toMatchObject({ code: "XX001" });
    });

    it("a missing table file fails the postcheck with 58P01", async () => {
      const { dir, heap } = await closedCopy();
      await unlink(heap);
      const error = await failure(prepareLocalDatabase(await reopen(dir), { sealed: true }));
      expect(error.stage).toBe("postcheck");
      expect(innermost(error)).toMatchObject({ code: "58P01" });
    });

    it("a missing index file fails the postcheck with 58P01", async () => {
      const { dir, index } = await closedCopy();
      await unlink(index);
      const error = await failure(prepareLocalDatabase(await reopen(dir), { sealed: true }));
      expect(error.stage).toBe("postcheck");
      expect(innermost(error)).toMatchObject({ code: "58P01" });
    });

    it("a table file cut short passes: the recorded limit (it reads as fewer rows, with no error)", async () => {
      const { dir, heap } = await closedCopy();
      await truncate(heap, 0);
      const pg = await reopen(dir);
      await expect(prepareLocalDatabase(pg, { sealed: true })).resolves.toMatchObject({ applied: [] });
      expect((await pg.query("SELECT count(*)::int AS n FROM patches WHERE id LIKE '99.%'")).rows).toEqual([{ n: 0 }]);
    });
  });

  it("COPY_PG_MAJOR is the running PGlite's PostgreSQL major", async () => {
    const pg = await started(new PGlite());
    const { rows } = await pg.query<{ server_version_num: string }>("SHOW server_version_num");
    expect(Math.trunc(Number((rows[0] as { server_version_num: string }).server_version_num) / 10_000)).toBe(COPY_PG_MAJOR);
  });
});
