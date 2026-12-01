/*
  THE SWITCHES FOR THE GLOBAL BUILDS' COLLECTION (docs/GLOBAL_BUILDS.md, "Switches"; the owner's
  request of 30 Nov 2026). Three, all required, none on:

  1. In code, GLOBAL_BUILDS_REGISTERED: false until Riot's registration describes this collector
     and the owner has said "go". While false the Riot client's LEAGUE-EXP-V4 entries method refuses
     to run (src/server/riot/api/endpoints.test.ts lists it as pending registration), and the
     ingestion route writes nothing. It becomes true only in the enabling pull request.
  2. In the repository: the Actions variable GLOBAL_BUILDS_COLLECTION=on (exactly). Without it the
     workflow's job is skipped; the collector reads it from its environment.
  3. Secrets: RIOT_API_KEY as a secret of the Actions environment "global-builds", which only main
     may use (the workflow's job runs only from main, inside that environment), with the existing
     APP_URL and CRON_SECRET.
  The collector (on GitHub's runner) checks all three on every run and exits at once without a
  client if any is missing (collectorGate). The app can see only the first: the ingestion route
  writes only while it is on, never on the in-memory demo (ingestionGate), and /api/health says
  "on" or "off" from it (globalBuildsCollection).
  Phase 1 of the work (30 Nov 2026) holds the switch and its gates; phase 2 adds the collector, the
  ingestion route and the workflow that read them.
*/

/** Switch 1, in code: the collection is registered with Riot and the owner said "go". */
export const GLOBAL_BUILDS_REGISTERED = false;

/** Why the collection is off (words only, never a value). */
export type GlobalBuildsOff = "not-registered" | "switch-off" | "no-key" | "no-app-url" | "no-cron-secret";

/** Switch 2, the repository's variable as the collector's environment carries it: exactly "on". */
export function collectionVariableOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.GLOBAL_BUILDS_COLLECTION === "on";
}

/** The collector's gate, on the runner: every switch, and every reason it is off. */
export function collectorGate(env: NodeJS.ProcessEnv = process.env, registered: boolean = GLOBAL_BUILDS_REGISTERED): { on: boolean; off: GlobalBuildsOff[] } {
  const off: GlobalBuildsOff[] = [];
  if (!registered) off.push("not-registered");
  if (!collectionVariableOn(env)) off.push("switch-off");
  if (!env.RIOT_API_KEY) off.push("no-key");
  if (!env.APP_URL) off.push("no-app-url");
  if (!env.CRON_SECRET) off.push("no-cron-secret");
  return { on: off.length === 0, off };
}

/** The app's gate for the ingestion route: the code switch, and never on the in-memory demo (whose counts are seeded, server/demo/global-builds.ts). */
export function ingestionGate(env: NodeJS.ProcessEnv = process.env, registered: boolean = GLOBAL_BUILDS_REGISTERED): { open: boolean; off: Array<"not-registered" | "demo"> } {
  const off: Array<"not-registered" | "demo"> = [];
  if (!registered) off.push("not-registered");
  if (env.UNIIVERSE_DB_MODE === "memory") off.push("demo");
  return { open: off.length === 0, off };
}

/** /api/health's flag (and nothing more): "on" once the code switch is on and the deployment can be written to. */
export function globalBuildsCollection(env: NodeJS.ProcessEnv = process.env, registered: boolean = GLOBAL_BUILDS_REGISTERED): "on" | "off" {
  return ingestionGate(env, registered).open ? "on" : "off";
}
