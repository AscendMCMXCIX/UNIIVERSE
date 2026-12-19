import { randomUUID } from "node:crypto";
import { cp, mkdtemp, open as openFile, readFile, rm, truncate, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { messages, PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { EMBEDDED_MIGRATIONS, type EmbeddedMigration } from "@/server/db/migrations.generated";
import { runMigrations } from "@/server/db/migrator";
import type { Db } from "@/server/db/types";
import { CONTROL_NAME, COPY_FORMAT, COPY_NAME, COPY_PG_MAJOR, SEAL_NAME, type Seal } from "../../apps/desktop/src/platform/copy-files";
import { classify, CopyStop, type Classification, type CopyFailure, type StopCopy, type StopReason } from "../../apps/desktop/src/platform/copy-lifecycle";
import { StageError } from "../../apps/desktop/src/platform/db-check";
import { CopyStuckError, WorkerLoadError } from "../../apps/desktop/src/platform/db-messages";
import { prepareLocalDatabase } from "../../apps/desktop/src/platform/db-prepare";
import { reasonFor, screenFor } from "../../apps/desktop/src/platform/start-screen-model";
import { TEST_FIXTURES, testMigrationList } from "../../apps/desktop/src/testing/test-migrations";
import { DEVICE_ACCOUNT, newDevice, removeFolders, type Device, type StartOptions } from "./desktop-copy-harness";

/*
  The desktop's local copy (apps/desktop/src/platform), on real PGlite over real files: each copy is
  a temporary folder that PGlite reads and writes through Node's file system, as the desktop's worker
  does through the private file system.
    - Part 1: the check on every opening and the preparation (db-check.ts, db-prepare.ts). Damage is
      made the way a disk makes it: bytes changed in a closed copy's files, a file gone, a file cut
      short.
    - Part 2: what a start does with the copy it finds (copy-lifecycle.ts, openCopy), on a stand-in
      for the private file system's root whose copy is a real folder, with the worker's own body
      (./desktop-copy-harness.ts): made and sealed, opened, upgraded, asked for again while busy,
      rebuilt within the limits and after the control check, or left alone.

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

/**
 * Closes a copy cleanly: everything written (CHECKPOINT), then a shutdown. The app does neither when
 * it quits: it ends its worker without a shutdown, and its next start replays the WAL (part 2 opens a
 * copy left that way).
 */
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

  // The previous release made its copy with its own migrations, this build's but the last, and checked
  // it against its own catalogue. This build's opening check holds a copy to this build's catalogue,
  // which lists the tables the last migration adds (0077 adds two), so it runs on this copy only when
  // this build opens it, once the copy is upgraded.
  const older = new PGlite();
  await runMigrations(drizzle(older as never) as unknown as Db, { useAdvisoryLock: false }, EMBEDDED_MIGRATIONS.slice(0, -1));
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

// Each start makes real copies and control databases: slower runners (Windows) get the room.
describe("what a start does with the copy it finds (part 2)", { timeout: 60_000 }, () => {
  const HOUR = 60 * 60 * 1000;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const REMOVED = [`removeEntry ${SEAL_NAME}`, `removeEntry ${COPY_NAME}`];
  /** The control check's directory, removed once the check is done, whatever it found (copy-lifecycle.ts, controlCheck). */
  const CONTROL_REMOVED = `removeEntry ${CONTROL_NAME}`;
  /** A rebuild's removals: the control check's directory, then the copy's two entries. */
  const REBUILT = [CONTROL_REMOVED, ...REMOVED];
  const devices: Device[] = [];

  async function device(): Promise<Device> {
    const created = await newDevice();
    devices.push(created);
    return created;
  }

  /** A device whose copy, made from this build's image by a test build, is sealed and closed. */
  async function sealedDevice(): Promise<{ device: Device; seal: Seal }> {
    const sealed = await device();
    const { seal } = await sealed.start({ image: current });
    await sealed.quit();
    return { device: sealed, seal };
  }

  /** A test build's start, with this build's image. */
  const testBuild = (options: StartOptions = {}): StartOptions => ({ image: current, ...options });
  /** The test flavor asking for a migration that fails on any database (42P01). */
  const brokenBuild = () => testBuild({ testList: testMigrationList, migrations: { extra: ["e2e-broken"] } });

  const held = () => new DOMException("Access Handles cannot be created if there is another open Access Handle", "NoModificationAllowedError");
  const databaseError = (code: string, message: string, fields: { hint?: string } = {}) => Object.assign(new messages.DatabaseError(message, 0, "error"), { code, ...fields });

  /** Damages a closed copy as a lost file does: one of its catalogued tables gone. */
  async function dropTable(dir: string, table: string): Promise<void> {
    const pg = new PGlite(dir);
    await pg.exec(`DROP TABLE ${table}`);
    await closeCopy(pg);
  }

  afterEach(async () => {
    for (const each of devices.splice(0)) await each.quit();
  });

  afterAll(removeFolders);

  // The classifier is pure: every row once, with the precedence the design names, here where CI runs
  // it (the desktop's own suite, apps/desktop/src/platform/copy-lifecycle.test.ts, runs in CI only
  // with the desktop workflow).
  describe("classify: every row, and its precedence", () => {
    const sealedCopy = { creating: false, estimateLow: false };
    const making = { creating: true, estimateLow: false };
    const nearlyFull = { creating: false, estimateLow: true };
    const at = (stage: CopyFailure["stage"], fields: Partial<CopyFailure> = {}): CopyFailure => ({ stage, message: "a failure", ...fields });
    const rows: Array<[string, CopyFailure, { creating: boolean; estimateLow: boolean }, Classification]> = [
      ["1. the features stage", at("features", { name: "NotSupportedError" }), sealedCopy, "unsupported"],
      ["1. WebAssembly that does not compile", at("open", { name: "CompileError" }), sealedCopy, "unsupported"],
      ["2. a held file, at any stage, before a full disk", at("postcheck", { name: "NoModificationAllowedError", hint: "Check free disk space." }), sealedCopy, "busy"],
      ["3. QuotaExceededError in the postcheck, not damaged", at("postcheck", { name: "QuotaExceededError" }), sealedCopy, "storage-full"],
      ["3. XX000 with the hint during the migrations, not damaged", at("migrate", { name: "DatabaseError", code: "XX000", hint: "Check free disk space." }), sealedCopy, "storage-full"],
      ["3. 'File too large' in an I/O error, not damaged", at("migrate", { name: "DatabaseError", code: "58030", message: 'could not extend file "base/5/16384": File too large' }), sealedCopy, "storage-full"],
      ["3. any failure to open on a nearly full disk", at("open", { name: "TypeError" }), nearlyFull, "storage-full"],
      ["3. an opening that hangs on a nearly full disk", at("watchdog"), nearlyFull, "storage-full"],
      ["3. a control check that fails on a nearly full disk: it makes a database on disk", at("control", { message: "PGlite failed to initialize properly" }), { creating: true, estimateLow: true }, "storage-full"],
      ["4. 53200 during the migrations, not cannot-upgrade", at("migrate", { name: "DatabaseError", code: "53200" }), sealedCopy, "resources"],
      ["5. the watchdog", at("watchdog"), sealedCopy, "stuck"],
      ["6. a seal that cannot be read", at("seal", { name: "NotReadableError" }), sealedCopy, "storage-unavailable"],
      ["6. class 58 while creating", at("create", { name: "DatabaseError", code: "58P01" }), making, "storage-unavailable"],
      ["7. the control check", at("control", { name: "DatabaseError", code: "42P01" }), sealedCopy, "app-broken"],
      ["7. the worker's script not loading", at("load"), sealedCopy, "app-broken"],
      ["7. anything else while creating, damage included", at("postcheck", { name: "DatabaseError", code: "XX001" }), making, "app-broken"],
      ["8. the precheck's verdict incompatible", at("precheck", { verdict: { kind: "incompatible", reason: "newer-version" } }), sealedCopy, "incompatible"],
      ["9. NotFoundError at the open of a sealed copy", at("open", { name: "NotFoundError" }), sealedCopy, "damaged"],
      ["9. the precheck's verdict damaged", at("precheck", { verdict: { kind: "damaged", reason: "no-ledger" } }), sealedCopy, "damaged"],
      ["9. any postcheck failure", at("postcheck", { name: "TypeError" }), sealedCopy, "damaged"],
      ["9. class XX in the migrations", at("migrate", { name: "DatabaseError", code: "XX002" }), sealedCopy, "damaged"],
      ["10. anything else in the migrations", at("migrate", { name: "DatabaseError", code: "23502" }), sealedCopy, "cannot-upgrade"],
      ["11. anything else", at("open", { name: "TypeError" }), sealedCopy, "unknown"],
    ];
    it.each(rows)("%s", (_label, failure, context, expected) => {
      expect(classify(failure, context)).toBe(expected);
    });
  });

  it("makes and seals a copy on the first start, from the image in a test build; the next start opens it, the seal kept", async () => {
    const d = await device();
    const first = await d.start(testBuild({ deps: { persist: async () => true } }));
    expect(d.workers).toEqual(["create"]);
    expect(d.stages).toEqual(["creating"]);
    expect(first.report).toMatchObject({ mode: "create", applied: [] });
    expect(first.seal).toEqual({ format: COPY_FORMAT, copyId: expect.stringMatching(UUID), createdAt: "2026-12-10T12:00:00.000Z", createdBy: "image", pgMajor: COPY_PG_MAJOR, app: "2.0.0-test", account: DEVICE_ACCOUNT });
    expect(first.persisted).toBe(true);
    expect(first.repaired).toBeUndefined();
    expect(d.root.seal()).toEqual(first.seal);
    // Nothing found, nothing removed; the seal written once, after the worker reported the copy ready.
    expect(d.root.calls).toEqual([`getDirectoryHandle ${COPY_NAME}`, `getFileHandle ${SEAL_NAME}`, `getFileHandle ${SEAL_NAME} create`, "setItem uniiverse.copy.recovery"]);
    await d.quit();

    const second = await d.start(testBuild());
    expect(d.workers).toEqual(["open"]);
    expect(d.stages).toEqual(["opening"]);
    expect(second.report).toMatchObject({ mode: "open", applied: [] });
    expect(second.seal).toEqual(first.seal);
    expect(second.persisted).toBeUndefined();
    expect(d.root.removals()).toEqual([]);
    expect(d.root.calls).not.toContain(`getFileHandle ${SEAL_NAME} create`);
    expect(d.stored()).toEqual({ rebuilds: [] });
  });

  it("a Memory start's worker: this build's schema in memory, from the image in a test build and from the migrations in a release one, with nothing on the private file system (8s, K17)", async () => {
    const d = await device();
    const fromImage = await d.memory(testBuild());
    expect(fromImage.report).toMatchObject({ mode: "memory", applied: [] });
    expect(d.stages).toEqual(["creating"]);
    expect(d.root.calls).toEqual(["hideDisk"]);
    const release = await d.memory();
    expect(release.report).toMatchObject({ mode: "memory", applied: EMBEDDED_MIGRATIONS.map((migration) => migration.tag) });
    expect(d.root.calls).toEqual(["hideDisk"]);
    // The same schema either way, and nothing of either on disk: no copy, no seal, no control check.
    const tables = async (pg: PGlite) => (await pg.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name")).rows;
    expect(await tables(release.client)).toEqual(await tables(fromImage.client));
    expect(d.root.entries()).toEqual([]);
    await d.quit();
  });

  it("refuses a copy sealed for another account, and one sealed before 8s for none: nothing opened, nothing deleted, the seal as it was (8s)", async () => {
    const { device: d, seal } = await sealedDevice();
    const sealText = d.root.files.get(SEAL_NAME);
    const stop = await d.stop(testBuild({ deps: { account: "00000000-0000-4000-8000-0000000000ff" } }));
    expect(stop).toMatchObject({ reason: "foreign", copy: "kept" });
    expect(d.workers).toEqual([]);
    expect(d.root.removals()).toEqual([]);
    expect(d.root.entries()).toEqual([COPY_NAME, SEAL_NAME]);
    expect(d.root.files.get(SEAL_NAME)).toBe(sealText);

    const { account: _account, ...before8s } = seal;
    d.root.files.set(SEAL_NAME, JSON.stringify(before8s));
    expect(await d.stop(testBuild())).toMatchObject({ reason: "foreign", copy: "kept" });
    expect(d.workers).toEqual([]);
    expect(d.root.removals()).toEqual([]);
    // The record's own account opens it as it was.
    d.root.files.set(SEAL_NAME, sealText as string);
    const opened = await d.start(testBuild());
    expect(d.workers).toEqual(["open"]);
    expect(opened.seal).toEqual(seal);
    await d.quit();
  });

  it("opens a copy as the app leaves it when it quits: its worker ended with no checkpoint and no shutdown, its committed rows found (M1-LC-3)", async () => {
    const d = await device();
    const made = await d.start(testBuild());
    // A row written as the app writes one: in a READ WRITE transaction (the session is read-only), committed.
    await made.client.exec("BEGIN READ WRITE; INSERT INTO patches (id, ddragon_version, sort_key) VALUES ('99.9', '99.9.1', 990009); COMMIT;");
    // The app ends its worker without a shutdown: the copy's files as the running database left them,
    // taken while it is still open, with no CHECKPOINT and no close, onto a second device with the same seal.
    const other = await device();
    await cp(d.root.copyDir, other.root.copyDir, { recursive: true });
    other.root.files.set(SEAL_NAME, d.root.files.get(SEAL_NAME) as string);
    // The files say so: the cluster's state in pg_control (PostgreSQL's DBState, a 32-bit value after the
    // system identifier and two version numbers) is 6, in production, not 1, shut down; the opening replays the WAL.
    expect((await readFile(join(other.root.copyDir, "global", "pg_control"))).readUInt32LE(16)).toBe(6);

    const opened = await other.start(testBuild());
    expect(other.workers).toEqual(["open"]);
    expect(opened.seal).toEqual(made.seal);
    expect(opened.repaired).toBeUndefined();
    // The opening check passed on the recovered copy, and nothing was replaced or removed.
    expect(opened.report).toMatchObject({ mode: "open", applied: [] });
    expect(other.root.removals()).toEqual([]);
    expect(other.stored()).toEqual({ rebuilds: [] });
    expect((await opened.client.query("SELECT ddragon_version FROM patches WHERE id = '99.9'")).rows).toEqual([{ ddragon_version: "99.9.1" }]);
  });

  it("upgrades a sealed copy in place: the pending migration applied, its rows and its seal kept, nothing rebuilt", async () => {
    // The previous release's copy, as its test build's start left it: made from its image, sealed and
    // closed. This build's start cannot make it, since its opening check holds every copy to this
    // build's catalogue (beforeAll), so its files and its seal are written here as that start wrote them.
    const d = await device();
    const made = new PGlite(d.root.copyDir, { loadDataDir: previous });
    await made.waitReady;
    await closeCopy(made);
    // Sealed for the device's account, as every build since 8s seals a copy (a seal for none is foreign).
    const older: Seal = { format: COPY_FORMAT, copyId: randomUUID(), createdAt: new Date(d.now).toISOString(), createdBy: "image", pgMajor: COPY_PG_MAJOR, app: "2.0.0-test", account: DEVICE_ACCOUNT };
    d.root.files.set(SEAL_NAME, JSON.stringify(older));
    const upgraded = await d.start(testBuild());
    expect(d.workers).toEqual(["open"]);
    expect(d.stages).toEqual(["opening", "updating"]);
    expect(upgraded.report.applied).toEqual([last.tag]);
    expect(upgraded.seal).toEqual(older);
    expect(upgraded.repaired).toBeUndefined();
    expect(d.root.removals()).toEqual([]);
    expect((await upgraded.client.query("SELECT count(*)::int AS n FROM patches WHERE id LIKE '99.%'")).rows).toEqual([{ n: 3 }]);
  });

  it("asks for a busy copy again with a fresh worker after 500, 1000 and 1500 ms, then stops as busy with nothing deleted", async () => {
    const { device: d, seal } = await sealedDevice();
    d.faults.push(held(), held());
    const opened = await d.start(testBuild());
    expect(d.workers).toEqual(["open", "open", "open"]);
    expect(d.waited).toEqual([500, 1000]);
    expect(opened.seal).toEqual(seal);
    await d.quit();

    d.faults.push(held(), held(), held(), held());
    const stop = await d.stop(testBuild());
    expect(stop).toMatchObject({ reason: "busy", copyId: seal.copyId, copy: "kept", failure: { stage: "open", name: "NoModificationAllowedError" } });
    expect(d.workers).toEqual(["open", "open", "open", "open"]);
    expect(d.waited).toEqual([500, 1000, 1500]);
    expect(d.root.removals()).toEqual([]);
    expect(d.root.seal()).toEqual(seal);
    expect(d.stored()).toEqual({ rebuilds: [] });
  });

  it("never deletes for a full disk, a lack of memory, a hang, storage that cannot be read, an unsupported web view, a broken build or an unknown failure", async () => {
    const { device: d, seal } = await sealedDevice();
    // What the start did with the copy (CopyStop.copy, 7O-UNCHANGED): it kept the copy it opened; it
    // found none where it could not read the root or the web view has no private file system.
    const cases: Array<{ what: string; reason: StopReason; copy?: StopCopy; workers: string[]; fault?: unknown; refuse?: [string, () => Error]; start?: StartOptions }> = [
      { what: "QuotaExceededError in the postcheck", reason: "storage-full", workers: ["open"], fault: new StageError("postcheck", new DOMException("The quota has been exceeded.", "QuotaExceededError")) },
      { what: "the database asking to check free disk space, in the migrations", reason: "storage-full", workers: ["open"], fault: new StageError("migrate", databaseError("XX000", 'could not extend file "base/5/16384": wrote only 4096 of 8192 bytes', { hint: "Check free disk space." })) },
      { what: "a failure at open with less than 64 MiB free", reason: "storage-full", workers: ["open"], fault: new TypeError("Cannot read properties of undefined"), start: { deps: { estimate: async () => ({ quota: 1024 ** 3, usage: 1024 ** 3 - 1024 ** 2 }) } } },
      { what: "53200 in the migrations", reason: "resources", workers: ["open"], fault: new StageError("migrate", databaseError("53200", "out of memory")) },
      { what: "an opening that hangs (the window's watchdog)", reason: "stuck", workers: ["open"], fault: new CopyStuckError("The local copy was still opening after 60 seconds") },
      { what: "a file the private file system cannot read", reason: "storage-unavailable", workers: ["open"], fault: new DOMException("The requested file could not be read", "NotReadableError") },
      { what: "a seal that cannot be read", reason: "storage-unavailable", copy: "none", workers: [], refuse: [`getFileHandle ${SEAL_NAME}`, () => new DOMException("The requested file could not be read", "NotReadableError")] },
      { what: "a directory that cannot be read", reason: "storage-unavailable", copy: "none", workers: [], refuse: [`getDirectoryHandle ${COPY_NAME}`, () => new DOMException("The operation is insecure", "SecurityError")] },
      { what: "a web view without what the window needs", reason: "unsupported", copy: "none", workers: [], start: { deps: { supported: false } } },
      { what: "WebAssembly that does not compile", reason: "unsupported", workers: ["open"], fault: new WebAssembly.CompileError("WebAssembly.Module(): expected magic word") },
      { what: "the worker's script not loading", reason: "app-broken", workers: ["open"], fault: new WorkerLoadError("The database worker failed to load") },
      { what: "anything else", reason: "unknown", workers: ["open"], fault: new TypeError("Cannot read properties of undefined") },
    ];
    for (const { what, reason, copy = "kept", workers, fault, refuse, start } of cases) {
      if (fault !== undefined) d.faults.push(fault);
      if (refuse) d.root.refuse.set(...refuse);
      const stop = await d.stop(testBuild(start));
      expect(stop.reason, what).toBe(reason);
      expect(stop.copy, what).toBe(copy);
      expect(d.workers, what).toEqual(workers);
      expect(d.root.removals(), what).toEqual([]);
      expect(d.root.seal(), what).toEqual(seal);
      expect(d.stored(), what).toEqual({ rebuilds: [] });
      d.root.refuse.clear();
    }
    // A web view without what the window needs never reaches the private file system.
    await d.stop(testBuild({ deps: { supported: false } }));
    expect(d.root.calls).toEqual([]);

    const opened = await d.start(testBuild());
    expect(d.workers).toEqual(["open"]);
    expect(opened.seal).toEqual(seal);
  });

  it("rebuilds a damaged copy after a passing control check: its directory removed, the log written, then exactly the seal and the directory removed, then a new copy sealed", async () => {
    const { device: d, seal } = await sealedDevice();
    d.root.files.set("notes.txt", "kept");
    d.root.directories.add("other-dir");
    await dropTable(d.root.copyDir, "lineup_substitutes");
    let atDeletion: unknown;
    d.root.refuse.set(`removeEntry ${SEAL_NAME}`, () => {
      atDeletion = { workers: [...d.workers], log: d.stored() };
      return null;
    });

    const rebuilt = await d.start(testBuild());
    expect(d.workers).toEqual(["open", "control", "create"]);
    // The window is told the copy is being replaced, and why, as the rebuild begins.
    expect(d.stages).toEqual(["opening", { replacing: "damaged" }, "creating"]);
    expect(rebuilt.repaired).toBe("damaged");
    expect(rebuilt.seal).toMatchObject({ format: COPY_FORMAT, createdBy: "image", pgMajor: COPY_PG_MAJOR });
    expect(rebuilt.seal.copyId).not.toBe(seal.copyId);
    expect(d.root.seal()).toEqual(rebuilt.seal);
    // The control check passed and the rebuild was counted before the copy's first removal.
    expect(atDeletion).toEqual({ workers: ["open", "control"], log: { rebuilds: [d.now] } });
    expect(d.root.removals()).toEqual(REBUILT);
    expect(d.root.entries()).toEqual([COPY_NAME, SEAL_NAME, "notes.txt", "other-dir"].sort());
    expect(d.root.files.get("notes.txt")).toBe("kept");
    expect(d.root.calls.filter((call) => /notes|other-dir/.test(call))).toEqual([]);
    expect((await rebuilt.client.query("SELECT to_regclass('public.lineup_substitutes') IS NOT NULL AS present")).rows).toEqual([{ present: true }]);
  });

  it("rebuilds a sealed copy one of whose files is gone as it opens (NotFoundError, from the handle watch): damaged", async () => {
    const { device: d, seal } = await sealedDevice();
    d.faults.push(new DOMException("A requested file or directory could not be found at the time an operation was processed", "NotFoundError"));
    const rebuilt = await d.start(testBuild());
    expect(d.workers).toEqual(["open", "control", "create"]);
    expect(d.stages).toEqual(["opening", { replacing: "damaged" }, "creating"]);
    expect(rebuilt.repaired).toBe("damaged");
    expect(rebuilt.seal.copyId).not.toBe(seal.copyId);
    expect(d.root.removals()).toEqual(REBUILT);
  });

  it("rebuilds a copy a newer build made (a ledger tag this build lacks), found before migrating: incompatible", async () => {
    const { device: d, seal } = await sealedDevice();
    const files = new PGlite(d.root.copyDir);
    await files.exec("INSERT INTO uniiverse_migrations (tag, hash) VALUES ('9999_from_a_newer_build', 'unknown-hash')");
    await closeCopy(files);

    const rebuilt = await d.start(testBuild());
    expect(d.workers).toEqual(["open", "control", "create"]);
    expect(d.stages).toEqual(["opening", { replacing: "incompatible" }, "creating"]);
    expect(rebuilt.repaired).toBe("incompatible");
    expect(rebuilt.seal.copyId).not.toBe(seal.copyId);
    expect(d.root.removals()).toEqual(REBUILT);
    expect(await ledgerTags(rebuilt.client, "9999%")).toEqual([]);
  });

  it("rebuilds a copy whose data keeps it from upgrading (a NULL where a migration sets NOT NULL): cannot-upgrade, and the new copy takes the upgrade", async () => {
    const d = await device();
    const { seal } = await d.start(testBuild({ testList: testMigrationList, migrations: { extra: ["e2e-table"] } }));
    await d.quit();
    const files = new PGlite(d.root.copyDir);
    await files.exec("INSERT INTO e2e_t VALUES (NULL)");
    await closeCopy(files);

    const rebuilt = await d.start(testBuild({ testList: testMigrationList, migrations: { extra: ["e2e-table", "e2e-not-null"] } }));
    expect(d.workers).toEqual(["open", "control", "create"]);
    expect(d.stages).toEqual(["opening", "updating", { replacing: "cannot-upgrade" }, "creating"]);
    expect(rebuilt.repaired).toBe("cannot-upgrade");
    expect(rebuilt.seal.copyId).not.toBe(seal.copyId);
    expect(d.root.removals()).toEqual(REBUILT);
    // Made again from the image, then both test migrations applied to it.
    expect(rebuilt.report.applied).toEqual(["e2e_table", "e2e_not_null"]);
    expect(await ledgerTags(rebuilt.client, "e2e%")).toEqual(["e2e_not_null", "e2e_table"]);
  });

  it("stops as app-broken when the control check fails, and keeps the copy, which opens again with this build's list", async () => {
    const { device: d, seal } = await sealedDevice();
    const stop = await d.stop(brokenBuild());
    // The copy could not be upgraded, and this build could not make one either.
    expect(stop).toMatchObject({ reason: "app-broken", copyId: seal.copyId, copy: "kept", failure: { stage: "control", code: "42P01", tag: "e2e_broken" } });
    expect(d.workers).toEqual(["open", "control"]);
    // The control check's directory alone was removed, after the check: the copy's entries are as they were.
    expect(d.root.removals()).toEqual([CONTROL_REMOVED]);
    expect(d.root.entries()).toEqual([COPY_NAME, SEAL_NAME]);
    expect(d.root.seal()).toEqual(seal);
    expect(d.stored()).toEqual({ rebuilds: [] });

    const opened = await d.start(testBuild());
    expect(d.workers).toEqual(["open"]);
    expect(opened.seal).toEqual(seal);
    expect(opened.report.applied).toEqual([]);
    expect(await ledgerTags(opened.client, "e2e%")).toEqual([]);
  });

  it("keeps a good copy when this build cannot start a database on disk: the control check meets the same failure, and nothing is deleted (M1-LC-1)", async () => {
    const { device: d, seal } = await sealedDevice();
    // A build, or a web view, in which every start of PGlite on the private file system fails as
    // PostgreSQL's start gives up, while PGlite in memory still works: the copy's opening meets it,
    // then the next database this build starts on disk.
    const failedStart = () => new Error("PGlite failed to initialize properly");
    d.faults.push(failedStart(), failedStart());
    const outcome = await d.start(testBuild()).then(
      (opened) => opened,
      (caught: unknown) => caught,
    );
    expect(d.root.removals()).toEqual([]);
    expect(d.root.seal()).toEqual(seal);
    expect(outcome).toBeInstanceOf(CopyStop);
    expect(outcome).toMatchObject({ reason: "app-broken", copyId: seal.copyId, copy: "kept", failure: { stage: "control", message: "PGlite failed to initialize properly" } });
    expect(d.workers).toEqual(["open", "control"]);
    expect(d.stored()).toEqual({ rebuilds: [] });

    // Once this build starts databases on disk again, the copy opens as it was: it was never damaged.
    const opened = await d.start(testBuild());
    expect(d.workers).toEqual(["open"]);
    expect(opened.seal).toEqual(seal);
    expect(opened.repaired).toBeUndefined();
  });

  it("keeps a good copy when this build can make a database on disk but cannot open one again: the control check opens its own, and nothing of the copy is deleted (M1-LC-1)", async () => {
    const { device: d, seal } = await sealedDevice();
    // Every opening of a database already on disk fails, while new ones are made: the copy's opening
    // meets it, then the control check's, once its database is made and closed.
    d.startFault = (meta) => (meta.mode === "open" ? new Error("PGlite failed to initialize properly") : undefined);
    const stop = await d.stop(testBuild());
    expect(stop).toMatchObject({ reason: "app-broken", copyId: seal.copyId, copy: "kept", failure: { stage: "control", message: "PGlite failed to initialize properly" } });
    expect(d.workers).toEqual(["open", "control"]);
    // The control check's directory alone was removed, after the check: the copy's entries are as they were.
    expect(d.root.removals()).toEqual([`removeEntry ${CONTROL_NAME}`]);
    expect(d.root.entries()).toEqual([COPY_NAME, SEAL_NAME]);
    expect(d.root.seal()).toEqual(seal);
    expect(d.stored()).toEqual({ rebuilds: [] });

    d.startFault = undefined;
    const opened = await d.start(testBuild());
    expect(d.workers).toEqual(["open"]);
    expect(opened.seal).toEqual(seal);
    expect(opened.repaired).toBeUndefined();
  });

  it("stops for a full disk the control check meets, never as a broken build, and keeps the copy (M1-LC-1)", async () => {
    const { device: d, seal } = await sealedDevice();
    // The copy's opening fails as damage does; the control check's database then meets the full disk.
    d.faults.push(new Error("PGlite failed to initialize properly"), new DOMException("The quota has been exceeded.", "QuotaExceededError"));
    const full = await d.stop(testBuild());
    expect(full).toMatchObject({ reason: "storage-full", copyId: seal.copyId, copy: "kept", failure: { stage: "control", name: "QuotaExceededError" } });
    expect(d.workers).toEqual(["open", "control"]);
    expect(d.root.removals()).toEqual([]);
    expect(d.root.seal()).toEqual(seal);
    expect(d.stored()).toEqual({ rebuilds: [] });
    expect(screenFor(full.reason, full.copy).body).toBe("Free up some space, then try again. Your local copy has not been changed.");

    // A copy the log marks damaged, on a nearly full disk: the control check's failure, whatever it says, is the disk's.
    d.log.markDamaged(seal.copyId, "XX001");
    d.faults.push(new Error("PGlite failed to initialize properly"));
    const low = await d.stop(testBuild({ deps: { estimate: async () => ({ quota: 1024 ** 3, usage: 1024 ** 3 - 1024 ** 2 }) } }));
    expect(low).toMatchObject({ reason: "storage-full", copyId: seal.copyId, copy: "kept", failure: { stage: "control" } });
    expect(d.workers).toEqual(["control"]);
    expect(d.root.removals()).toEqual([]);
    expect(d.root.seal()).toEqual(seal);
    expect(d.stored()).toEqual({ rebuilds: [], damaged: { copyId: seal.copyId, code: "XX001" } });
  });

  it("clears the control check's directory an earlier start left before making its own, and stops with the copy kept while that directory is held (M1-LC-1)", async () => {
    const { device: d, seal } = await sealedDevice();
    // As a start cut short during its control check leaves it: a database in the control check's directory.
    const left = new PGlite(d.root.controlDir);
    await left.exec("CREATE TABLE left_behind (x int)");
    await left.close();
    d.log.markDamaged(seal.copyId, "XX001");
    d.root.refuse.set(CONTROL_REMOVED, held);
    const stop = await d.stop(testBuild());
    expect(stop).toMatchObject({ reason: "busy", copyId: seal.copyId, copy: "kept", failure: { stage: "delete", name: "NoModificationAllowedError" } });
    expect(d.workers).toEqual([]);
    expect(d.waited).toEqual([500, 1000, 1500]);
    expect(d.root.removals()).toEqual([CONTROL_REMOVED, CONTROL_REMOVED, CONTROL_REMOVED, CONTROL_REMOVED]);
    expect(d.root.entries()).toEqual([CONTROL_NAME, COPY_NAME, SEAL_NAME].sort());
    expect(d.root.seal()).toEqual(seal);
    expect(d.stored()).toEqual({ rebuilds: [], damaged: { copyId: seal.copyId, code: "XX001" } });

    // Once it is free, the next start removes it before the check, and the check's own after it.
    d.root.refuse.clear();
    const rebuilt = await d.start(testBuild());
    expect(d.workers).toEqual(["control", "create"]);
    expect(rebuilt.repaired).toBe("damaged");
    expect(d.root.removals()).toEqual([CONTROL_REMOVED, ...REBUILT]);
    expect(d.root.entries()).toEqual([COPY_NAME, SEAL_NAME]);
  });

  it("rebuilds at most once a start: a new copy that fails stops the start, and the next start makes one outside the limits", async () => {
    const { device: d, seal } = await sealedDevice();
    d.log.markDamaged(seal.copyId, "XX001");
    // The control check passes; the new copy fails.
    d.faults.push(undefined, new TypeError("Cannot read properties of undefined"));
    const stop = await d.stop(testBuild());
    // The copy was deleted before the new one failed: the start screen must not say it is unchanged (7O-UNCHANGED).
    expect(stop).toMatchObject({ reason: "app-broken", copyId: null, copy: "removed", failure: { stage: "create", name: "TypeError" } });
    expect(d.workers).toEqual(["control", "create"]);
    expect(d.stored().rebuilds).toEqual([d.now]);
    expect(d.root.entries()).toEqual([]);

    const made = await d.start(testBuild());
    expect(d.workers).toEqual(["create"]);
    expect(made.repaired).toBeUndefined();
    expect(d.stored()).toEqual({ rebuilds: [d.now] });
  });

  it("a full disk met while making the new copy, once the rebuild deleted the old one: storage-full, the copy removed, never kept (7O-UNCHANGED)", async () => {
    const { device: d, seal } = await sealedDevice();
    d.log.markDamaged(seal.copyId, "XX001");
    // The control check passes; the new copy meets the full disk.
    d.faults.push(undefined, new DOMException("The quota has been exceeded.", "QuotaExceededError"));
    const stop = await d.stop(testBuild());
    expect(stop).toMatchObject({ reason: "storage-full", copyId: null, copy: "removed", failure: { stage: "create", name: "QuotaExceededError" } });
    expect(d.workers).toEqual(["control", "create"]);
    expect(d.root.removals()).toEqual(REBUILT);
    expect(d.root.entries()).toEqual([]);
    expect(screenFor(stop.reason, stop.copy).body).toBe("Free up some space, then try again. UNIIVERSE will set up your local copy again.");
  });

  it("still says the copy was removed when the rebuild's new copy is made once more after a held file, and then meets a full disk or the file held again (7O-UNCHANGED)", async () => {
    // A worker that had not let go of the new copy's files: its unsealed directory is removed, and the
    // copy made once more (create's busy retry), still after the rebuild deleted the old one.
    const { device: d, seal } = await sealedDevice();
    d.log.markDamaged(seal.copyId, "XX001");
    // The control check passes; then the new copy's two tries.
    d.faults.push(undefined, held(), new DOMException("The quota has been exceeded.", "QuotaExceededError"));
    const full = await d.stop(testBuild());
    expect(full).toMatchObject({ reason: "storage-full", copyId: null, copy: "removed", failure: { stage: "create", name: "QuotaExceededError" } });
    expect(d.workers).toEqual(["control", "create", "create"]);
    expect(d.root.removals()).toEqual([...REBUILT, ...REMOVED]);
    expect(d.root.entries()).toEqual([]);
    expect(screenFor(full.reason, full.copy).body).toBe("Free up some space, then try again. UNIIVERSE will set up your local copy again.");

    // The same rebuild on another device, its new copy held on the try after too: a busy stop, after
    // the deletion all the same.
    const { device: again, seal: againSeal } = await sealedDevice();
    again.log.markDamaged(againSeal.copyId, "XX001");
    again.faults.push(undefined, held(), held());
    const busy = await again.stop(testBuild());
    expect(busy).toMatchObject({ reason: "busy", copyId: null, copy: "removed", failure: { stage: "create", name: "NoModificationAllowedError" } });
    expect(again.workers).toEqual(["control", "create", "create"]);
    expect(again.root.removals()).toEqual([...REBUILT, ...REMOVED]);
    expect(again.root.entries()).toEqual([]);
    expect(again.stored().rebuilds).toEqual([again.now]);
  });

  it("names what the start did with the copy wherever a new one fails: none on a first start, removed after an unfinished one, kept when the control check fails on a seal with no id (7O-UNCHANGED)", async () => {
    // A first start: there was no copy.
    const first = await device();
    first.faults.push(new DOMException("The quota has been exceeded.", "QuotaExceededError"));
    expect(await first.stop(testBuild())).toMatchObject({ reason: "storage-full", copyId: null, copy: "none", failure: { stage: "create" } });
    expect(first.root.removals()).toEqual([]);

    // An unfinished directory, removed before the new copy failed.
    const { device: unfinished } = await sealedDevice();
    unfinished.root.files.delete(SEAL_NAME);
    unfinished.faults.push(new TypeError("Cannot read properties of undefined"));
    expect(await unfinished.stop(testBuild())).toMatchObject({ reason: "app-broken", copyId: null, copy: "removed", failure: { stage: "create" } });
    expect(unfinished.root.removals()).toEqual(REMOVED);
    expect(unfinished.root.entries()).toEqual([]);

    // A seal of another format with no id: the control check fails, nothing of the copy is deleted
    // (the check's own directory alone is removed). The stop has no copy id (no Repair), yet the copy
    // is there as it was.
    const { device: other } = await sealedDevice();
    const otherSeal = JSON.stringify({ format: COPY_FORMAT + 1 });
    other.root.files.set(SEAL_NAME, otherSeal);
    const stop = await other.stop(brokenBuild());
    expect(stop).toMatchObject({ reason: "app-broken", copyId: null, copy: "kept", failure: { stage: "control" } });
    expect(other.root.removals()).toEqual([CONTROL_REMOVED]);
    expect(other.root.entries()).toEqual([COPY_NAME, SEAL_NAME]);
    expect(other.root.files.get(SEAL_NAME)).toBe(otherSeal);
    expect(screenFor(stop.reason, stop.copy).body).toBe("Your local copy has not been changed. Install the latest version of UNIIVERSE.");
  });

  it("stops at the limit on the third rebuild within 24 hours, with nothing deleted and no control check; a day later the copy is rebuilt", async () => {
    const { device: d, seal } = await sealedDevice();
    const t0 = d.now;
    let copyId = seal.copyId;
    for (const hours of [0, 1]) {
      d.now = t0 + hours * HOUR;
      d.log.markDamaged(copyId);
      const rebuilt = await d.start(testBuild());
      expect(rebuilt.repaired).toBe("damaged");
      copyId = rebuilt.seal.copyId;
      await d.quit();
    }
    d.now = t0 + 2 * HOUR;
    d.log.markDamaged(copyId);
    const stop = await d.stop(testBuild());
    expect(stop).toMatchObject({ reason: "limit", copyId, copy: "kept" });
    expect(d.workers).toEqual([]);
    expect(d.stages).toEqual([]);
    expect(d.root.removals()).toEqual([]);
    expect(d.root.seal()?.copyId).toBe(copyId);
    expect(d.stored()).toEqual({ rebuilds: [t0, t0 + HOUR], damaged: { copyId } });

    // A day after the first rebuild, it no longer counts.
    d.now = t0 + 24 * HOUR;
    const rebuilt = await d.start(testBuild());
    expect(rebuilt.repaired).toBe("damaged");
    expect(d.workers).toEqual(["control", "create"]);
    expect(d.stored()).toEqual({ rebuilds: [t0 + HOUR, t0 + 24 * HOUR] });
  });

  it("counts the member's Repairs toward the limit: after two Repairs in 24 hours, damage stops at the limit with the copy kept, and the screen says what holds (M1-LC-2)", async () => {
    const { device: d, seal } = await sealedDevice();
    let copyId = seal.copyId;
    for (const repair of [1, 2]) {
      d.log.requestRepair(copyId);
      const repaired = await d.start(testBuild());
      expect(repaired.repaired, `Repair ${repair}`).toBe("member");
      copyId = repaired.seal.copyId;
      await d.quit();
    }
    expect(d.stored()).toEqual({ rebuilds: [d.now, d.now] });

    // Damage met while the app runs, after the two Repairs: the start would replace the copy by itself.
    d.log.markDamaged(copyId, "XX001");
    const stop = await d.stop(testBuild());
    expect(stop).toMatchObject({ reason: "limit", failure: null, copyId, copy: "kept" });
    expect(d.workers).toEqual([]);
    expect(d.root.removals()).toEqual([]);
    expect(d.root.seal()?.copyId).toBe(copyId);
    expect(screenFor(stop.reason, stop.copy)).toEqual({ title: "Your local copy needs to be replaced again", body: "It has been replaced more than once in the last 24 hours, so UNIIVERSE won't replace it on its own yet. Try again later, or choose Repair to replace it now.", actions: ["retry", "repair"] });
    expect(reasonFor(stop)).toBe("The local database could not be opened: it has already been replaced more than once in the last 24 hours");
  });

  it("repairs past the limit when the member asks, never past the control check, and takes the request either way", async () => {
    const { device: d, seal } = await sealedDevice();
    d.log.recordRebuild();
    d.log.recordRebuild();
    d.log.requestRepair(seal.copyId);
    const stop = await d.stop(brokenBuild());
    expect(stop).toMatchObject({ reason: "app-broken", copyId: seal.copyId, copy: "kept", failure: { stage: "control" } });
    expect(d.workers).toEqual(["control"]);
    expect(d.stages).toEqual([{ replacing: "member" }]);
    expect(d.root.removals()).toEqual([CONTROL_REMOVED]);
    expect(d.root.entries()).toEqual([COPY_NAME, SEAL_NAME]);
    expect(d.root.seal()).toEqual(seal);
    expect(d.stored()).toEqual({ rebuilds: [d.now, d.now] });

    d.log.requestRepair(seal.copyId);
    const repaired = await d.start(testBuild());
    expect(repaired.repaired).toBe("member");
    expect(d.workers).toEqual(["control", "create"]);
    expect(repaired.seal.copyId).not.toBe(seal.copyId);
    expect(d.root.removals()).toEqual(REBUILT);
    expect(d.stored()).toEqual({ rebuilds: [d.now, d.now, d.now] });
  });

  it("rebuilds the copy the damaged mark names without opening it, and drops marks that name another copy", async () => {
    const { device: d, seal } = await sealedDevice();
    d.log.markDamaged("another-copy", "XX001");
    d.log.requestRepair("another-copy");
    const opened = await d.start(testBuild());
    expect(d.workers).toEqual(["open"]);
    expect(opened.repaired).toBeUndefined();
    expect(d.stored()).toEqual({ rebuilds: [] });
    await d.quit();

    d.log.markDamaged(seal.copyId, "XX001");
    const rebuilt = await d.start(testBuild());
    expect(d.workers).toEqual(["control", "create"]);
    expect(d.stages).toEqual([{ replacing: "damaged" }, "creating"]);
    expect(rebuilt.repaired).toBe("damaged");
    expect(d.stored()).toEqual({ rebuilds: [d.now] });
  });

  it("removes an unfinished directory and makes the copy again silently: no control check, not counted", async () => {
    const { device: d } = await sealedDevice();
    // As a deletion cut short after its first step leaves it.
    d.root.files.delete(SEAL_NAME);
    const made = await d.start(testBuild());
    expect(d.workers).toEqual(["create"]);
    // Finished without a word: no "replacing", and no repaired for the window's notice.
    expect(d.stages).toEqual(["creating"]);
    expect(made.repaired).toBeUndefined();
    expect(d.root.removals()).toEqual(REMOVED);
    expect(d.root.seal()).toEqual(made.seal);
    expect(d.stored()).toEqual({ rebuilds: [] });
    await d.quit();

    // A seal cut short.
    d.root.files.set(SEAL_NAME, '{"format":1,"copyId":');
    const again = await d.start(testBuild());
    expect(d.workers).toEqual(["create"]);
    expect(again.seal.copyId).not.toBe(made.seal.copyId);
    expect(d.stored()).toEqual({ rebuilds: [] });
  });

  it("stops as busy when the deletion meets a held directory, the seal already gone; the next start finishes it as an unfinished copy", async () => {
    const { device: d, seal } = await sealedDevice();
    d.log.markDamaged(seal.copyId);
    d.root.refuse.set(`removeEntry ${COPY_NAME}`, held);
    const stop = await d.stop(testBuild());
    expect(stop).toMatchObject({ reason: "busy", copyId: seal.copyId, copy: "removed", failure: { stage: "delete", name: "NoModificationAllowedError" } });
    expect(d.workers).toEqual(["control"]);
    expect(d.waited).toEqual([500, 1000, 1500]);
    expect(d.root.entries()).toEqual([COPY_NAME]);
    expect(d.stored().rebuilds).toEqual([d.now]);

    d.root.refuse.clear();
    const made = await d.start(testBuild());
    expect(d.workers).toEqual(["create"]);
    expect(made.repaired).toBeUndefined();
    expect(d.root.removals()).toEqual(REMOVED);
    expect(d.stored()).toEqual({ rebuilds: [d.now] });
  });

  it("stops as storage-unavailable when the directory is still there after its deletion, and makes nothing on it", async () => {
    const { device: d, seal } = await sealedDevice();
    d.log.markDamaged(seal.copyId);
    d.root.stubborn.add(COPY_NAME);
    const stop = await d.stop(testBuild());
    expect(stop).toMatchObject({ reason: "storage-unavailable", copyId: seal.copyId, copy: "removed", failure: { stage: "delete" } });
    expect(d.workers).toEqual(["control"]);
    expect(d.root.entries()).toEqual([COPY_NAME]);
  });

  it("never loops on a failure while making a copy, and never seals one the worker did not report ready", async () => {
    const d = await device();
    // Held: the unfinished directory removed, and one more try.
    d.faults.push(held(), held(), held(), held(), held());
    const busy = await d.stop(testBuild());
    expect(busy).toMatchObject({ reason: "busy", copyId: null, copy: "none", failure: { stage: "create", name: "NoModificationAllowedError" } });
    expect(d.workers).toEqual(["create", "create"]);
    expect(d.root.removals()).toEqual(REMOVED);
    expect(d.faults).toHaveLength(3);
    expect(d.root.seal()).toBeNull();
    d.faults.length = 0;

    d.faults.push(new TypeError("Cannot read properties of undefined"));
    const broken = await d.stop(testBuild());
    expect(broken).toMatchObject({ reason: "app-broken", copyId: null, copy: "none", failure: { stage: "create", name: "TypeError" } });
    expect(d.workers).toEqual(["create"]);
    expect(d.root.seal()).toBeNull();
    expect(d.stored()).toEqual({ rebuilds: [] });

    // Made and checked, but its seal cannot be written: closed, and left unfinished.
    d.root.refuse.set(`getFileHandle ${SEAL_NAME} create`, () => new DOMException("The requested file could not be read", "NotReadableError"));
    const unsealed = await d.stop(testBuild());
    expect(unsealed).toMatchObject({ reason: "storage-unavailable", copyId: null, copy: "none", failure: { stage: "seal", name: "NotReadableError" } });
    expect(d.workers).toEqual(["create"]);
    expect(d.databases.map((client) => client.closed)).toEqual([true]);
    expect(d.root.entries()).toEqual([COPY_NAME]);
    d.root.refuse.clear();

    const made = await d.start(testBuild());
    expect(d.workers).toEqual(["create"]);
    expect(d.root.removals()).toEqual(REMOVED);
    expect(d.root.seal()).toEqual(made.seal);
    expect(d.stored()).toEqual({ rebuilds: [] });
  });

  it("makes the copy once more when its seal is refused as busy, the first database closed before its unfinished directory is removed", async () => {
    const d = await device();
    // The seal refused once as busy (NoModificationAllowedError), then written.
    let refusals = 1;
    d.root.refuse.set(`getFileHandle ${SEAL_NAME} create`, () => (refusals-- > 0 ? held() : null));
    // In the web view a database holds its files until it closes, and a directory with held files cannot be removed.
    let atRemoval: boolean[] | undefined;
    d.root.refuse.set(`removeEntry ${COPY_NAME}`, () => {
      atRemoval = d.databases.map((client) => client.closed);
      return null;
    });
    const made = await d.start(testBuild());
    expect(d.workers).toEqual(["create", "create"]);
    expect(atRemoval).toEqual([true]);
    expect(d.root.removals()).toEqual(REMOVED);
    expect(d.root.seal()).toEqual(made.seal);
    // The first closed by the start, the second handed to the app as the copy.
    expect(d.databases.map((client) => client.closed)).toEqual([true, false]);
    expect(made.client).toBe(d.databases[1]);
    expect(made.repaired).toBeUndefined();
    expect(d.stored()).toEqual({ rebuilds: [] });
  });

  it("finds a seal of another PostgreSQL major, or of another format, incompatible: rebuilt", async () => {
    const { device: d, seal } = await sealedDevice();
    d.root.files.set(SEAL_NAME, JSON.stringify({ ...seal, pgMajor: COPY_PG_MAJOR - 1 }));
    const rebuilt = await d.start(testBuild());
    expect(d.workers).toEqual(["control", "create"]);
    expect(rebuilt.repaired).toBe("incompatible");
    await d.quit();

    d.root.files.set(SEAL_NAME, JSON.stringify({ format: COPY_FORMAT + 1, copyId: rebuilt.seal.copyId }));
    const again = await d.start(testBuild());
    expect(d.workers).toEqual(["control", "create"]);
    expect(again.repaired).toBe("incompatible");
    expect(again.seal.copyId).not.toBe(rebuilt.seal.copyId);
  });

  it("in a release build, finds a copy made from an image incompatible, and rebuilds it empty at this build's schema", async () => {
    const { device: d, seal } = await sealedDevice();
    const rebuilt = await d.start();
    expect(d.workers).toEqual(["control", "create"]);
    expect(rebuilt.repaired).toBe("incompatible");
    expect(rebuilt.seal).toMatchObject({ createdBy: "empty", format: COPY_FORMAT, pgMajor: COPY_PG_MAJOR });
    expect(rebuilt.seal.copyId).not.toBe(seal.copyId);
    // Made by initdb and every migration, not from an image.
    expect(rebuilt.report.applied).toEqual(EMBEDDED_MIGRATIONS.map((migration) => migration.tag));
    expect(d.root.removals()).toEqual(REBUILT);
    await d.quit();

    // The empty copy is the release build's own: opened as it is.
    const opened = await d.start();
    expect(d.workers).toEqual(["open"]);
    expect(opened.seal).toEqual(rebuilt.seal);
  });
});
