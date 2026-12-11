import { afterEach, describe, expect, it, vi } from "vitest";
import { connectLocalDatabase, OPEN_WATCHDOG_MS } from "./db-connect";
import { CopyOpenError, CopyStuckError, dbFailure, dbReady, dbStage, WorkerLoadError, type DbRuntime } from "./db-messages";

/*
  Waiting for the local database (db-connect.ts) with a stand-in worker and client: the window hears
  each stage, gets the client with the worker's report once both the ready message and waitReady
  are in, and the worker's reason (or the watchdog's) when it could not start, never an endless
  wait; once ready, what the worker meets while the app runs reaches the subscriber. The real
  worker, with a migration that fails, is in e2e/local-database.spec.ts.
*/

class StandInWorker extends EventTarget {
  terminated = false;
  terminate() {
    this.terminated = true;
  }
  post(data: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
  fail(message?: string) {
    this.dispatchEvent(Object.assign(new Event("error"), { message }));
  }
}

function standInClient() {
  let ready!: () => void;
  const waitReady = new Promise<void>((resolve) => (ready = resolve));
  return { client: { waitReady, close: vi.fn(async () => {}) }, ready };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const READY = dbReady("open", { applied: [], checkMs: 12.5 });
const damaged: DbRuntime = { type: "uniiverse:db-runtime", kind: "damaged", code: "XX001" };

afterEach(() => {
  vi.useRealTimers();
});

describe("waiting for the local database", () => {
  it("returns the client and the worker's report once both are in, and tells each stage in order", async () => {
    const worker = new StandInWorker();
    const { client, ready } = standInClient();
    const stages: string[] = [];
    const opened = connectLocalDatabase(worker, async () => client, { onStage: (stage) => stages.push(stage) });
    // PGlite's own messages are neither stages nor failures.
    worker.post({ type: "here" });
    worker.post(dbStage("opening"));
    worker.post({ type: "leader-now" });
    worker.post(dbStage("updating"));
    await tick();
    ready();
    worker.post(READY);
    await expect(opened).resolves.toEqual({ client, report: READY });
    expect(stages).toEqual(["opening", "updating"]);
  });

  it("waits for both the ready message and waitReady, in either order", async () => {
    for (const order of ["message first", "waitReady first"] as const) {
      const worker = new StandInWorker();
      const { client, ready } = standInClient();
      let settled = false;
      const opened = connectLocalDatabase(worker, async () => client).then((result) => ((settled = true), result));
      await tick();
      if (order === "message first") worker.post(READY);
      else ready();
      await tick();
      expect(settled, order).toBe(false);
      if (order === "message first") ready();
      else worker.post(READY);
      await expect(opened, order).resolves.toEqual({ client, report: READY });
    }
  });

  it("after ready, changes nothing on a late failure, and passes what the worker meets to the runtime subscriber", async () => {
    const worker = new StandInWorker();
    const { client, ready } = standInClient();
    const runtime: DbRuntime[] = [];
    const opened = connectLocalDatabase(worker, async () => client, { onRuntime: (message) => runtime.push(message) });
    ready();
    worker.post(READY);
    await opened;
    // A report after the start changes nothing: no unhandled rejection, no close.
    worker.post(dbFailure(new Error("late"), "migrate"));
    worker.fail("late");
    worker.post(damaged);
    worker.post({ type: "uniiverse:db-runtime", kind: "disk-full", name: "QuotaExceededError" });
    await tick();
    expect(client.close).not.toHaveBeenCalled();
    expect(worker.terminated).toBe(false);
    expect(runtime).toEqual([damaged, { type: "uniiverse:db-runtime", kind: "disk-full", name: "QuotaExceededError" }]);
  });

  it("passes nothing on to the runtime subscriber before the worker's report: its watch is armed once its database is ready", async () => {
    const worker = new StandInWorker();
    const { client, ready } = standInClient();
    const runtime: DbRuntime[] = [];
    const opened = connectLocalDatabase(worker, async () => client, { onRuntime: (message) => runtime.push(message) });
    worker.post(dbStage("opening"));
    worker.post(damaged);
    ready();
    await tick();
    expect(runtime).toEqual([]);
    worker.post(READY);
    await expect(opened).resolves.toEqual({ client, report: READY });
    // The same message once the database is the window's goes through.
    worker.post(damaged);
    expect(runtime).toEqual([damaged]);
  });

  it("fails with the worker's report as a CopyOpenError, in ADR 0013's words, and closes the client", async () => {
    const worker = new StandInWorker();
    const { client } = standInClient();
    const opened = connectLocalDatabase(worker, async () => client);
    await tick();
    const failure = dbFailure(new Error('relation "players" already exists'), "migrate");
    worker.post(failure);
    const error = await opened.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CopyOpenError);
    expect((error as CopyOpenError).failure).toEqual(failure);
    expect((error as Error).message).toBe('The local database could not be opened: relation "players" already exists');
    expect(client.close).toHaveBeenCalledTimes(1);
    expect(worker.terminated).toBe(true);
  });

  it("fails with a WorkerLoadError when the worker cannot load, before the client has started, and stops the worker", async () => {
    const worker = new StandInWorker();
    const opened = connectLocalDatabase(worker, () => new Promise<never>(() => {}));
    worker.fail();
    const error = await opened.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WorkerLoadError);
    expect((error as Error).message).toBe("The local database could not be opened: its worker failed to load");
    expect(worker.terminated).toBe(true);
  });

  it("gives the database's own reason, not the query wrapper's", async () => {
    const worker = new StandInWorker();
    const { client } = standInClient();
    const opened = connectLocalDatabase(worker, async () => client);
    await tick();
    worker.post(dbFailure(new Error("Failed query: CREATE TYPE ...", { cause: new Error('type "player_group" already exists') }), "migrate"));
    await expect(opened).rejects.toThrow('The local database could not be opened: type "player_group" already exists');
  });

  it("fails when the worker reports before the client has started", async () => {
    const worker = new StandInWorker();
    const opened = connectLocalDatabase(worker, () => new Promise<never>(() => {}));
    worker.post(dbFailure("the disk is full", "open"));
    await expect(opened).rejects.toThrow("The local database could not be opened: the disk is full");
    expect(worker.terminated).toBe(true);
  });

  it("closes a client that finishes starting after the failure", async () => {
    const worker = new StandInWorker();
    const { client } = standInClient();
    let started!: (c: typeof client) => void;
    const opened = connectLocalDatabase(worker, () => new Promise<typeof client>((resolve) => (started = resolve)));
    worker.post(dbFailure("the disk is full", "open"));
    await expect(opened).rejects.toThrow("the disk is full");
    expect(client.close).not.toHaveBeenCalled();
    started(client);
    await tick();
    expect(client.close).toHaveBeenCalledTimes(1);
  });

  it("passes no runtime message on for a start that failed", async () => {
    const worker = new StandInWorker();
    const { client } = standInClient();
    const onRuntime = vi.fn();
    const opened = connectLocalDatabase(worker, async () => client, { onRuntime });
    await tick();
    worker.post(dbFailure("the disk is full", "open"));
    await expect(opened).rejects.toThrow("the disk is full");
    worker.post(damaged);
    expect(onRuntime).not.toHaveBeenCalled();
  });
});

describe("the watchdog", () => {
  it("watches the opening alone: 60 s of opening ends the wait with a CopyStuckError, and stops the worker", async () => {
    vi.useFakeTimers();
    const worker = new StandInWorker();
    const { client } = standInClient();
    const opened = connectLocalDatabase(worker, async () => client);
    const outcome = opened.catch((caught: unknown) => caught);
    worker.post(dbStage("opening"));
    await vi.advanceTimersByTimeAsync(OPEN_WATCHDOG_MS - 1);
    expect(worker.terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const error = await outcome;
    expect(OPEN_WATCHDOG_MS).toBe(60_000);
    expect(error).toBeInstanceOf(CopyStuckError);
    expect((error as Error).message).toBe("The local database could not be opened: it was still opening after 60 s");
    expect(client.close).toHaveBeenCalledTimes(1);
    expect(worker.terminated).toBe(true);
  });

  it("stops at the next stage: creating and updating take as long as they need", async () => {
    vi.useFakeTimers();
    for (const next of ["creating", "updating"] as const) {
      const worker = new StandInWorker();
      const { client, ready } = standInClient();
      let failed = false;
      const opened = connectLocalDatabase(worker, async () => client).catch(() => void (failed = true));
      worker.post(dbStage("opening"));
      await vi.advanceTimersByTimeAsync(OPEN_WATCHDOG_MS - 1000);
      worker.post(dbStage(next));
      await vi.advanceTimersByTimeAsync(10 * OPEN_WATCHDOG_MS);
      expect(failed, next).toBe(false);
      expect(worker.terminated, next).toBe(false);
      ready();
      worker.post(READY);
      await opened;
      expect(failed, next).toBe(false);
    }
  });

  it("never starts without the opening stage, and ends with the ready message", async () => {
    vi.useFakeTimers();
    const silent = new StandInWorker();
    let silentFailed = false;
    void connectLocalDatabase(silent, async () => standInClient().client).catch(() => void (silentFailed = true));
    await vi.advanceTimersByTimeAsync(10 * OPEN_WATCHDOG_MS);
    expect(silentFailed).toBe(false);

    const worker = new StandInWorker();
    const { client, ready } = standInClient();
    const opened = connectLocalDatabase(worker, async () => client);
    worker.post(dbStage("opening"));
    worker.post(READY);
    await vi.advanceTimersByTimeAsync(10 * OPEN_WATCHDOG_MS);
    ready();
    await expect(opened).resolves.toEqual({ client, report: READY });
    expect(worker.terminated).toBe(false);
  });

  it("takes another limit when a test gives one", async () => {
    vi.useFakeTimers();
    const worker = new StandInWorker();
    const opened = connectLocalDatabase(worker, () => new Promise<never>(() => {}), { watchdogMs: 5000 });
    const outcome = opened.catch((caught: unknown) => caught);
    worker.post(dbStage("opening"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(await outcome).toBeInstanceOf(CopyStuckError);
    expect(worker.terminated).toBe(true);
  });
});
