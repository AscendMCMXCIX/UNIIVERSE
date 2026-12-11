import { describe, expect, it, vi } from "vitest";

/*
  Opening the local database (local-db.ts): the worker the start inputs give, and an election id of
  its own for every opening, so each window's worker leads only that window's database and a second
  window meets the copy's files held rather than following another document's worker. The waiting
  itself is db-connect.test.ts's.
*/

vi.mock("@electric-sql/pglite/worker", () => ({ PGliteWorker: { create: vi.fn(async (worker: unknown, options: unknown) => ({ worker, options })) } }));
vi.mock("./db-connect", () => ({ connectLocalDatabase: vi.fn((_worker: unknown, create: () => Promise<unknown>) => create()) }));

const { PGliteWorker } = await import("@electric-sql/pglite/worker");
const { connectLocalDatabase } = await import("./db-connect");
const { WorkerLoadError } = await import("./db-messages");
const { ELECTION_ID_PREFIX, openLocalDatabase } = await import("./local-db");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe("opening the local database", () => {
  it("starts the worker it is given, passes the meta through, and gives the wait the window's handlers", async () => {
    const worker = { kind: "a worker" } as unknown as Worker;
    const startWorker = vi.fn(() => worker);
    const handlers = { onStage: () => {}, onRuntime: () => {} };
    const opened = (await openLocalDatabase(startWorker, { mode: "open", name: "uniiverse-copy" }, handlers)) as unknown as { worker: unknown; options: { meta: unknown } };
    expect(startWorker).toHaveBeenCalledTimes(1);
    expect(opened.worker).toBe(worker);
    expect(opened.options.meta).toEqual({ mode: "open", name: "uniiverse-copy" });
    expect(vi.mocked(connectLocalDatabase).mock.lastCall?.[0]).toBe(worker);
    expect(vi.mocked(connectLocalDatabase).mock.lastCall?.[2]).toBe(handlers);
  });

  it("reads a worker that cannot even be constructed as one whose script does not load", async () => {
    const refused = new Error("the worker's script was refused");
    const error = await openLocalDatabase(
      () => {
        throw refused;
      },
      { mode: "open", name: "uniiverse-copy" },
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WorkerLoadError);
    expect((error as Error).message).toBe("The local database could not be opened: its worker could not start (the worker's script was refused)");
    expect((error as Error).cause).toBe(refused);
  });

  it("gives every opening an election id of its own", async () => {
    vi.mocked(PGliteWorker.create).mockClear();
    await openLocalDatabase(() => ({}) as Worker, { mode: "open", name: "uniiverse-copy" });
    await openLocalDatabase(() => ({}) as Worker, { mode: "open", name: "uniiverse-copy" });
    const ids = vi.mocked(PGliteWorker.create).mock.calls.map(([, options]) => (options as { id: string }).id);
    expect(ELECTION_ID_PREFIX).toBe("uniiverse-copy:");
    expect(ids).toHaveLength(2);
    for (const id of ids) {
      expect(id.startsWith(ELECTION_ID_PREFIX)).toBe(true);
      expect(id.slice(ELECTION_ID_PREFIX.length)).toMatch(UUID);
    }
    expect(ids[0]).not.toBe(ids[1]);
  });
});
