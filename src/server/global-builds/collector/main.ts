import { redactIdentifiers } from "@/server/jobs/answer-redact";
import { normaliseRiotKey } from "@/server/riot/api/client";
import { staticReader } from "../static";
import { appClient } from "./app";
import { collectorRiot } from "./riot";
import { collectorFailure, RUN_MINUTES, runCollector, type CollectorDeps } from "./run";

/*
  The collector's entry (scripts/global-builds/run.ts calls it; docs/GLOBAL_BUILDS.md): the real Riot
  client, the app over HTTPS, Riot's static files, and a log of counts only. Exit code 0 when the
  collection is off or the run did its work; 1 when it is on and the run could not (run.ts
  collectorFailure: the app's state unreadable, the storage cap, another Riot key, a refused key, a
  window the app refused, no window counted), with one ::error:: line in words, and 1 for an
  unexpected error, stated by its kind with every identifier taken out. GitHub emails the owner
  about a failed run.
*/

/** The run's minutes: GLOBAL_BUILDS_MINUTES when set (1 to RUN_MINUTES), else RUN_MINUTES. */
export function runMinutes(env: NodeJS.ProcessEnv): number {
  const n = Number(env.GLOBAL_BUILDS_MINUTES);
  return Number.isFinite(n) && n >= 1 ? Math.min(RUN_MINUTES, Math.floor(n)) : RUN_MINUTES;
}

export async function main(env: NodeJS.ProcessEnv = process.env, log: (line: string) => void = (l) => console.log(l), overrides: Partial<CollectorDeps> = {}): Promise<number> {
  try {
    const summary = await runCollector({
      env,
      riot: (deadline) => collectorRiot(normaliseRiotKey(env.RIOT_API_KEY) ?? "", deadline),
      app: (e) => appClient(e),
      statics: () => staticReader(),
      log,
      runMs: runMinutes(env) * 60_000,
      ...overrides,
    });
    const failure = collectorFailure(summary);
    if (failure) {
      log(`::error::global-builds: ${failure}`);
      return 1;
    }
    return 0;
  } catch (err) {
    const name = err instanceof Error ? err.name : "Error";
    const message = err instanceof Error ? err.message : String(err);
    log(`::error::global-builds: failed unexpectedly: ${name}: ${redactIdentifiers(message).replace(/\/lol\/[^\s]*/g, "<route>").slice(0, 160)}`);
    return 1;
  }
}
