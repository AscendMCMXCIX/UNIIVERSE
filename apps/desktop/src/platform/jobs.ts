/*
  The desktop's answer to src/server/jobs/index.ts, which the desktop build swaps for this module
  (vite.config.ts, SWAPS). The jobs run only on the server. The index registers every job by
  importing its module (22 of them, with their Riot calls and database probes, and through db-tls.ts
  src/server/db/tls-probe.ts), so none of those is in the desktop's bundle.

  What the index also exports stays: the registry's and the scheduler's own exports (the jobs'
  shapes, defineJob, the schedule's intervals, which the local copy holds). The four that would
  need the registered jobs refuse with ServerOnlyError: listing or finding a job, running one, and
  running a tick. Admin → Data, the one page that lists the jobs, shows the server's snapshot of
  them in phase 10; until then an administrator gets this refusal there, and anyone else is turned
  away first, as from every page of Admin Mode.
*/
import type { Db } from "@/server/db/types";
import type { JobKey } from "@/server/ops/refresh-status";
import type * as Web from "../../../../src/server/jobs/index";
import type * as Self from "./jobs";
import { ServerOnlyError } from "./server-only";

export * from "../../../../src/server/jobs/registry";
export * from "../../../../src/server/jobs/scheduler";

/** What the device never does, and the phase that brings the server's word on it (docs/2.0/PLAN.md). */
const JOBS = "the jobs run only on the server; Admin → Data shows them from the server's snapshot";
const SNAPSHOT_PHASE = 10;

// These shadow the registry's and the scheduler's exports of the same names (a module's own export
// always wins over `export *`).
export function listJobs(): never {
  throw new ServerOnlyError(JOBS, SNAPSHOT_PHASE);
}

export function getJob(_key: string): never {
  throw new ServerOnlyError(JOBS, SNAPSHOT_PHASE);
}

export async function runJob(_db: Db, _key: JobKey, _trigger: string, _options?: { budgetMs?: number }): Promise<never> {
  throw new ServerOnlyError(JOBS, SNAPSHOT_PHASE);
}

export async function runTick(_db: Db, _trigger: string, _options?: { budgetMs?: number; force?: JobKey[]; leaseClaimed?: boolean }): Promise<never> {
  throw new ServerOnlyError(JOBS, SNAPSHOT_PHASE);
}

/** The same exports as the web module, checked when the desktop is type-checked. */
type Provides<T extends typeof Web> = T;
export type ProvidesWebExports = Provides<typeof Self>;
