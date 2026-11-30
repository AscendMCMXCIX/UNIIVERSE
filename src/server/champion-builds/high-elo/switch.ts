/*
  SUPERSEDED (30 Nov 2026) by Champion Intel's global builds (docs/GLOBAL_BUILDS.md): the Master+
  sampling job, its slice and its Admin card are retired, and nothing collects for this source any
  more. What stays is the page's Master+ option and its in-memory demo, until the page moves to the
  global builds (that work removes this module).

  THE SWITCHES FOR THE HIGH-ELO COLLECTION (docs/HIGH_ELO_EVIDENCE.md, "Switching on"; the owner's
  D2 of 26 Nov 2026: develop it, keep collection DISABLED until every Riot registration, privacy, API
  and hosting requirement is satisfied). Two keys, both required, and a hard guard:

  1. In code, HIGH_ELO_LADDER_REGISTERED: false until Riot's registration describes this collection
     and the owner has said so. While false, the Riot client has no apex-ladder request at all
     (server/riot/api/client.ts; src/server/riot/api/endpoints.test.ts refuses one), so no ladder
     can be read whatever else is set. It becomes true only in the enabling pull request, with the
     ladder requests, the privacy notice's row and the registered description.
  2. The deployment's: UNIIVERSE_HIGH_ELO_COLLECTION=on (exactly), set by the owner in Vercel
     (Production). Never on the in-memory demo.
  (The job and the slice that checked them are retired; neither key can collect anything now.)
*/

/** Key 1, in code: the apex-ladder requests are in the Riot client only once Riot's registration describes this collection. */
export const HIGH_ELO_LADDER_REGISTERED = false;

/** Key 2, the deployment's: on only where the server's environment says exactly "on", never on the in-memory demo. */
export function highEloSwitchOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.UNIIVERSE_HIGH_ELO_COLLECTION === "on" && env.UNIIVERSE_DB_MODE !== "memory";
}

/**
 * Browser tests only: "on" shows the Master+ source over the in-memory demo's synthetic counts
 * (server/demo/high-elo.ts) while collection is off. Read only on the in-memory demo, never on a
 * deployment (the bounds of server/riot/browser-test.ts).
 */
export const HIGH_ELO_TEST_COOKIE = "uniiverse-test-high-elo";

/** Whether Champion Intel offers the Master+ source: collection on (both keys), or a browser test's cookie on the in-memory demo. */
export function highEloShown(testCookie?: string | null, env: NodeJS.ProcessEnv = process.env, registered: boolean = HIGH_ELO_LADDER_REGISTERED): boolean {
  const demo = env.UNIIVERSE_DB_MODE === "memory" && !env.VERCEL;
  if (demo) return testCookie === "on";
  return registered && highEloSwitchOn(env);
}
