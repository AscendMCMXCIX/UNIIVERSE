import { defineConfig, devices } from "@playwright/test";
import { E2E_DDRAGON_VERSION } from "./e2e/ddragon-version";
import { notOnTouchProjects } from "./e2e/desktop-only";

/*
  Responsive smoke tests against a production build of the app running on an in-memory PGlite
  database with the demo roster (no external services, no Riot key). Three viewports: phone,
  tablet and desktop. Run with `pnpm test:e2e` after `pnpm build`.

  The server reads Riot's Data Dragon at one version (DDRAGON_VERSION, e2e/ddragon-version.ts), so
  the pages the specs read, Champion Intel's numbers among them, stay the same as Riot ships patches. A server started by hand for the specs (E2E_PORT) needs it as well.

  Safari's engine only when asked: E2E_WEBKIT=1 adds the "webkit" project, which runs
  e2e/webkit.spec.ts on an iPhone-sized WebKit (`pnpm exec playwright install webkit` once; the
  WebKit workflow does this on GitHub). The other projects never run that spec.

  The phone and tablet projects leave out the desktop-only specs (e2e/desktop-only.ts): their tests
  skip there, and CI's shards are split by the number of tests.
*/
const port = Number(process.env.E2E_PORT ?? 3199);

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "retain-on-failure",
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  projects: [
    { name: "phone", testIgnore: notOnTouchProjects, use: { browserName: "chromium", viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
    { name: "tablet", testIgnore: notOnTouchProjects, use: { browserName: "chromium", viewport: { width: 768, height: 1024 }, hasTouch: true } },
    { name: "desktop", testIgnore: /webkit\.spec\.ts/, use: { browserName: "chromium", viewport: { width: 1440, height: 900 } } },
    ...(process.env.E2E_WEBKIT ? [{ name: "webkit", testMatch: /webkit\.spec\.ts/, use: { ...devices["iPhone 15"], browserName: "webkit" as const } }] : []),
  ],
  webServer: {
    command: `pnpm start -p ${port}`,
    port,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      UNIIVERSE_DB_MODE: "memory",
      UNIIVERSE_SEED_DEMO: "true",
      UNIIVERSE_REQUIRE_AUTH: "false",
      UNIIVERSE_JOB_LOGS: "silent",
      NEXT_TELEMETRY_DISABLED: "1",
      DATABASE_URL: "",
      RIOT_API_KEY: "",
      // Account creation in browser tests: Riot IDs are accepted without Riot (in-memory demo only).
      UNIIVERSE_FAKE_RIOT_IDS: "1",
      // Data Dragon at one version, never the newest (e2e/ddragon-version.ts).
      DDRAGON_VERSION: E2E_DDRAGON_VERSION,
    },
  },
});
