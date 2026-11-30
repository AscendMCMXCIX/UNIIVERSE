/**
 * Champion Intel's global builds' collector (docs/GLOBAL_BUILDS.md), run once a day by
 * .github/workflows/global-builds.yml: `pnpm exec tsx scripts/global-builds/run.ts`. Reads its
 * switches and secrets from the environment (GLOBAL_BUILDS_COLLECTION, RIOT_API_KEY, APP_URL,
 * CRON_SECRET; GLOBAL_BUILDS_MINUTES optionally shortens the run) and exits 0 at once, with one line
 * of reasons and no request made, while any switch is off. Its output is counts only: the
 * repository's Actions logs are public.
 */
import { main } from "@/server/global-builds/collector/main";

main().then(
  (code) => process.exit(code),
  () => process.exit(1),
);
