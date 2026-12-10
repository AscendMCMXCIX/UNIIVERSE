import { describe, expect, it, vi } from "vitest";
import { connectLocalDatabase } from "./db-connect";
import { dbFailure } from "./db-messages";

/*
  Waiting for the local database (db-connect.ts) with a stand-in worker and client: the window gets
  the client once the database is ready, and the worker's reason when it could not start, never an
  endless wait. The real worker, with a migration that fails, is in e2e/local-database.spec.ts.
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

describe("waiting for the local database", () => {
  it("returns the client once its database is ready, and stops listening to the worker", async () => {
    const worker = new StandInWorker();
    const { client, ready } = standInClient();
    const opened = connectLocalDatabase(worker, async () => client);
    // PGlite's own messages are not failures.
    worker.post({ type: "here" });
    worker.post({ type: "leader-now" });
    await tick();
    ready();
    await expect(opened).resolves.toBe(client);
    // A report after the start changes nothing: no unhandled rejection, no close.
    worker.post(dbFailure(new Error("late"), "migrate"));
    worker.fail("late");
    await tick();
    expect(client.close).not.toHaveBeenCalled();
    expect(worker.terminated).toBe(false);
  });

  it("fails with the worker's reason when the database cannot be prepared, and closes the client", async () => {
    const worker = new StandInWorker();
    const { client } = standInClient();
    const opened = connectLocalDatabase(worker, async () => client);
    await tick();
    worker.post(dbFailure(new Error('relation "players" already exists'), "migrate"));
    await expect(opened).rejects.toThrow('The local database could not be opened: relation "players" already exists');
    expect(client.close).toHaveBeenCalledTimes(1);
  });

  it("fails when the worker cannot load, before the client has started, and stops the worker", async () => {
    const worker = new StandInWorker();
    const opened = connectLocalDatabase(worker, () => new Promise<never>(() => {}));
    worker.fail();
    await expect(opened).rejects.toThrow("The local database could not be opened: its worker failed to load");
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
});
