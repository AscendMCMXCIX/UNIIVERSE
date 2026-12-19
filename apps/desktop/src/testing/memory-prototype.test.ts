import { PGlite } from "@electric-sql/pglite";
import { afterAll, describe, expect, it } from "vitest";
import { applyPull, LEAN, measure, memfsUsage, openPrototype, PROTOTYPE_SETTINGS, type MemFs } from "./memory-prototype";
import { prototypeSettings, prototypeWay } from "./prototype-hook";

/*
  The memory-only prototype's page side (memory-prototype.ts; PLAN-phase8 8ac), on PGlite in Node:
  the database made both ways (by initdb with the embedded migrations, and from an empty-schema image
  made the same way), the member's first sync and a pull applied as the sync applies them, and the
  readings: the memory file system's files by part, PGlite's settings and the rows held. The figures
  themselves are read in a browser (scripts/memory-prototype.mjs).
*/

const NO_SCOPE = { self: null, admin: false, rights: [], profile: [], stats: [], accounts: [], digest: "test" };
const COLS = ["id", "ddragon_version", "is_current", "sort_key"];
const snapshot = (rows: unknown[][]) => JSON.stringify({ start: { scope: NO_SCOPE, tables: ["patches"] }, pages: [{ t: "patches", cols: COLS, rows, next: null, digest: "test" }] });
/**
 * Runs the real migration list. A failure says its stage alone: never a migration's tag, which an
 * error of the preparation carries and a test's report would print (ADR 0026; CI's logs are public).
 */
async function quietly<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw new Error(`the prototype's database failed at ${(error as { stage?: unknown }).stage ?? "an unknown stage"}`);
  }
}
const opened: PGlite[] = [];
afterAll(async () => {
  for (const client of opened) await client.close().catch(() => {});
});

describe("the memory-only prototype's database", () => {
  it("reads only the ways it has", () => {
    expect(prototypeWay("image")).toBe("image");
    expect(prototypeWay("initdb")).toBe("initdb");
    expect(prototypeWay(null)).toBeNull();
    expect(prototypeWay("opfs")).toBeNull();
  });

  it("reads only the settings it has: PGlite's defaults when none is named, or lever 1's", () => {
    expect(prototypeSettings(null)).toBe("defaults");
    expect(prototypeSettings("defaults")).toBe("defaults");
    expect(prototypeSettings("lean")).toBe("lean");
    // A name it does not have is refused, not measured as the defaults.
    expect(prototypeSettings("small")).toBeNull();
    expect(prototypeSettings("")).toBeNull();
  });

  it("reads PGlite's memory file system: its files, their bytes and the memory they take, with pg_wal's and base's parts", async () => {
    const client = new PGlite();
    opened.push(client);
    await client.waitReady;
    const usage = memfsUsage((client.Module as unknown as { FS: MemFs }).FS, "/pglite/data");
    expect(usage.files).toBeGreaterThan(100);
    // One WAL segment of wal_segment_size (16 MB) at least, and the databases' own files.
    expect(usage.walBytes).toBeGreaterThanOrEqual(16 * 1024 * 1024);
    expect(usage.baseBytes).toBeGreaterThan(1024 * 1024);
    expect(usage.bytes).toBeGreaterThanOrEqual(usage.walBytes + usage.baseBytes);
    expect(usage.allocated).toBeGreaterThanOrEqual(usage.bytes);
  }, 60_000);

  it("is made by initdb and from the empty-schema image, then filled with the first sync and a pull, and read", async () => {
    // By initdb: every embedded migration applied, the first sync's rows written.
    const byInitdb = await quietly(() => openPrototype("initdb", { image: null, snapshot: snapshot([]) }));
    opened.push(byInitdb.client);
    expect(byInitdb.applied.length).toBeGreaterThan(10);
    expect(byInitdb.times.rows).toBe(0);
    for (const time of [byInitdb.times.createMs, byInitdb.times.prepareMs, byInitdb.times.loadMs]) expect(time).toBeGreaterThan(0);
    const image = await byInitdb.client.dumpDataDir("gzip");

    // From that image: nothing left to apply, the rows written as the sync writes them.
    const fromImage = await quietly(() => openPrototype("image", { image, snapshot: snapshot([["16.20", "16.20.1", true, 1620]]) }));
    opened.push(fromImage.client);
    // Counts only: the list's tags are never printed.
    expect(fromImage.applied.length).toBe(0);
    expect(fromImage.times).toMatchObject({ applied: 0, rows: 1 });
    // The device's session stays read-only: the sync writes in its own transactions.
    await expect(fromImage.client.query("INSERT INTO patches (id, ddragon_version, sort_key) VALUES ('x', 'x', 1)")).rejects.toThrow(/read-only/);

    const pulled = await applyPull(fromImage.client, JSON.stringify({ changes: [{ t: "patches", cols: COLS, rows: [["16.21", "16.21.1", false, 1621]], del: [] }], scope: NO_SCOPE }));
    expect(pulled).toMatchObject({ upserted: 1, deleted: 0 });
    expect((await fromImage.client.query<{ n: number }>("SELECT count(*)::int AS n FROM patches")).rows[0]!.n).toBe(2);

    const read = await measure(fromImage.client);
    expect(Object.keys(read.settings)).toEqual([...PROTOTYPE_SETTINGS]);
    expect(read.settings.wal_segment_size).toBe("16MB");
    for (const value of Object.values(read.settings)) expect(value).toMatch(/^\d+[kMG]B$/);
    expect(read.rows).toEqual({ account_matches: 0, account_mastery: 0, account_champion_history: 0, rank_snapshots: 0 });
    expect(read.wasmBytes).toBeGreaterThan(0);
    expect(read.pgliteBytes).toBe(read.wasmBytes + read.fs.allocated);
    expect(read.fs.walBytes).toBeGreaterThan(0);
  }, 120_000);

  it("takes lever 1's settings by initdb and from an image made with them: smaller buffers, 1 MB WAL segments and the WAL's bounds", async () => {
    const lean = { shared_buffers: "16MB", min_wal_size: "2MB", max_wal_size: "16MB", wal_segment_size: "1MB" };
    expect(LEAN.settings).toEqual(["shared_buffers=16MB", "min_wal_size=2MB", "max_wal_size=16MB"]);
    const byInitdb = await quietly(() => openPrototype("initdb", { image: null, snapshot: snapshot([]) }, "lean"));
    opened.push(byInitdb.client);
    expect((await measure(byInitdb.client)).settings).toEqual(lean);
    const image = await byInitdb.client.dumpDataDir("gzip");

    const fromImage = await quietly(() => openPrototype("image", { image, snapshot: snapshot([["16.20", "16.20.1", true, 1620]]) }, "lean"));
    opened.push(fromImage.client);
    expect(fromImage.times).toMatchObject({ applied: 0, rows: 1 });
    const read = await measure(fromImage.client);
    expect(read.settings).toEqual(lean);
    // Below one segment of PGlite's default 16 MB.
    expect(read.fs.walBytes).toBeLessThan(16 * 1024 * 1024);
  }, 120_000);

  it("refuses lever 1's settings on an image made without them: its 16 MB WAL segments cannot meet min_wal_size 2MB", async () => {
    const byInitdb = await quietly(() => openPrototype("initdb", { image: null, snapshot: snapshot([]) }));
    opened.push(byInitdb.client);
    const image = await byInitdb.client.dumpDataDir("gzip");
    // A boolean, so that a failure prints no opened database (whose applied list holds migrations' tags).
    const refused = await openPrototype("image", { image, snapshot: snapshot([]) }, "lean").then(
      (wrong) => (opened.push(wrong.client), false),
      () => true,
    );
    expect(refused).toBe(true);
  }, 120_000);

  it("refuses to start from the image without one", async () => {
    await expect(openPrototype("image", { image: null, snapshot: snapshot([]) })).rejects.toThrow(/given none/);
  });
});
