/*
  Background work in the desktop: none. The scheduler's ticks, Riot syncs and leases are the server's;
  the desktop receives their results through the sync service. The lease helpers are kept for modules
  that import them, unchanged (they only ever run on the server's database). Replaces
  src/server/jobs/background.ts in the desktop build.
*/
import type { Db } from "@/server/db/types";
import type * as Web from "../../../../src/server/jobs/background";
import type * as Self from "./background";

export {
  VIEW_REFRESH_LEASE_MS,
  viewRefreshLeaseKey,
  accountSyncLeaseKey,
  figuresCatchUpLeaseKey,
  visitTickIntervalMinutes,
  claimLease,
  releaseLease,
  claimTickLease,
  renewTickLease,
  lastTickStartedAt,
} from "../../../../src/server/jobs/background";

export function backgroundRefreshEnabled(): boolean {
  return false;
}

export async function runTickIfDue(_db: Db, _options: { budgetMs?: number } = {}): Promise<boolean> {
  return false;
}

/** The same exports as the web module, checked when the desktop is type-checked. */
type Provides<T extends typeof Web> = T;
export type ProvidesWebExports = Provides<typeof Self>;
