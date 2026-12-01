import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";

/*
  The integrity job re-applies the erasure records to what was stored lately, every day. When it
  finds and removes someone again, this instance's caches (team, public page and pictures,
  proficiency, Matchups' lanes) must drop them too, as after an administrator's erasure: they use
  the same list (privacy/after-erasure). Before, the job removed the rows but left the caches,
  which kept the person until their cache times ran out, and the lanes, which have none, until the
  instance stopped. What the pass finds is stood in for here; privacy-erasure.test.ts covers the
  pass itself.

  The pass runs before the job's delete of pg_cron's old run log (server/ops/cron-history.ts),
  which a lock on pg_cron's table could keep waiting: the safety net never waits on it, and its
  failure never stops it. The delete is stood in for too (integrity-cron-history.test.ts covers it).
*/

const found = vi.hoisted(() => ({ people: 0, traces: 0, passes: 0 }));
const cleared = vi.hoisted(() => ({ times: 0 }));
vi.mock("@/server/privacy/reconcile", () => ({
  reconcileErasures: async (_db: unknown, options: { mode: string }) => {
    found.passes += 1;
    return { mode: options.mode, records: 1, unusable: 0, people: found.people, traces: found.traces };
  },
}));
/** The prune's stand-in: by default nothing to do; a test can make it wait on a gate or throw. */
const prune = vi.hoisted(() => ({ calls: 0, passesAtCall: [] as number[], clearedAtCall: [] as number[], gate: null as Promise<void> | null, fail: false }));
vi.mock("@/server/ops/cron-history", () => ({
  pruneCronRunHistory: async () => {
    prune.calls += 1;
    prune.passesAtCall.push(found.passes);
    prune.clearedAtCall.push(cleared.times);
    if (prune.gate) await prune.gate;
    if (prune.fail) throw Object.assign(new Error("permission denied for table job_run_details"), { name: "PostgresError" });
    return { deleted: 0 };
  },
}));
vi.mock("@/server/privacy/after-erasure", () => ({
  clearCachesAfterErasure: () => {
    cleared.times += 1;
  },
}));

const { runJob } = await import("@/server/jobs");

let handle: DbHandle;
beforeAll(async () => {
  handle = await testDb();
}, 60_000);
afterAll(async () => {
  await handle.close();
});
beforeEach(() => {
  cleared.times = 0;
  found.passes = 0;
  Object.assign(prune, { calls: 0, passesAtCall: [], clearedAtCall: [], gate: null, fail: false });
});

describe("the integrity job's erasure pass", () => {
  it("clears this instance's caches when it removed a person or traces again", async () => {
    found.people = 0;
    found.traces = 2;
    expect(await runJob(handle.db, "integrity", "cli")).toMatchObject({ ok: true });
    expect(cleared.times).toBe(1);
    found.people = 1;
    found.traces = 0;
    await runJob(handle.db, "integrity", "cli");
    expect(cleared.times).toBe(2);
  });

  it("leaves the caches alone when it found nothing", async () => {
    found.people = 0;
    found.traces = 0;
    expect(await runJob(handle.db, "integrity", "cli")).toMatchObject({ ok: true });
    expect(cleared.times).toBe(0);
  });

  it("has run, and cleared the caches, before pg_cron's run log prune starts, so a prune held by a lock never keeps it waiting", async () => {
    found.people = 1;
    found.traces = 0;
    let release!: () => void;
    prune.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const job = runJob(handle.db, "integrity", "cli");
    try {
      // The prune is waiting (a lock on pg_cron's table): the erasure pass and the cache clearing are done.
      await vi.waitFor(() => expect(prune.calls).toBe(1), { timeout: 10_000 });
      expect(found.passes).toBe(1);
      expect(cleared.times).toBe(1);
      expect(prune.passesAtCall).toEqual([1]);
      expect(prune.clearedAtCall).toEqual([1]);
    } finally {
      // Let the job finish either way, so it never runs on into the next test.
      release();
      await job;
    }
    expect(await job).toMatchObject({ ok: true, summary: { cronRunLogs: { deleted: 0 } } });
  });

  it("still runs, and the job succeeds, when the prune fails", async () => {
    found.people = 0;
    found.traces = 1;
    prune.fail = true;
    const result = await runJob(handle.db, "integrity", "cli");
    expect(result).toMatchObject({ ok: true, summary: { cronRunLogs: null, erasures: { traces: 1 } } });
    expect(found.passes).toBe(1);
    expect(cleared.times).toBe(1);
    expect(prune.calls).toBe(1);
  });
});
