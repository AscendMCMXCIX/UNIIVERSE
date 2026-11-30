import { sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import type { GlobalBuildTotals } from "@/domain/global-builds";
import { globalBuildsBytes, globalBuildsDiskBytes, globalBuildsTotals, GLOBAL_BUILDS_MAX_BYTES } from "./store";
import { globalBuildsCollection, ingestionGate } from "./switch";

/*
  The global builds' state (docs/GLOBAL_BUILDS.md, "Switches", "Visible state"), counts only:
  /api/health's one flag, and Admin → Data & Integrations' card (on or off with each reason the app
  can see, the games per category and patch, the storage used and the cap, the platforms' cursors).
  Read-only: the last ingest is when a platform's cursor last moved (the ingestion route moves it with
  each window's counts).
*/

/** /api/health's flag, and nothing more. */
export function globalBuildsHealth(env: NodeJS.ProcessEnv = process.env): { collection: "on" | "off" } {
  return { collection: globalBuildsCollection(env) };
}

export interface GlobalBuildsState {
  collection: "on" | "off";
  /** Why it is off, as far as the app can see (the runner's own switches are the collector's to report). */
  off: Array<"not-registered" | "demo">;
  /** Stored rows (champion, role, category and patch). */
  rows: number;
  /** The live data the cap counts, the cap, and the files' size with free and dead space. */
  bytes: number;
  maxBytes: number;
  diskBytes: number;
  /** Each category's sample per patch, newest first. */
  samples: GlobalBuildTotals[];
  /** Platforms with a cursor, the latest window end among them (ISO), and when the last window was counted (ISO), or null. */
  cursors: { platforms: number; latest: string | null; lastIngestAt: string | null };
}

const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];

export async function globalBuildsState(db: Db, env: NodeJS.ProcessEnv = process.env): Promise<GlobalBuildsState> {
  const gate = ingestionGate(env);
  const [[count], bytes, diskBytes, samples, [cursor]] = await Promise.all([
    db.execute(sql`SELECT count(*)::int AS rows FROM global_builds`).then((r) => rowsOf<{ rows: number }>(r)),
    globalBuildsBytes(db),
    globalBuildsDiskBytes(db),
    globalBuildsTotals(db),
    db.execute(sql`SELECT count(*)::int AS platforms, max(window_end) AS latest, max(updated_at) AS ingested FROM global_build_cursors`).then((r) => rowsOf<{ platforms: number; latest: Date | string | null; ingested: Date | string | null }>(r)),
  ]);
  const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
  return { collection: globalBuildsCollection(env), off: gate.off, rows: Number(count?.rows ?? 0), bytes, maxBytes: GLOBAL_BUILDS_MAX_BYTES, diskBytes, samples, cursors: { platforms: Number(cursor?.platforms ?? 0), latest: iso(cursor?.latest), lastIngestAt: iso(cursor?.ingested) } };
}
