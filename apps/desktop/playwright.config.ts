import { defineConfig } from "@playwright/test";

/*
  The desktop client's browser tests: the production build (vite build) served by vite preview, on
  the demo database image (scripts/ensure-demo-image.mjs), in Chromium at a desktop window size.
  These test the client itself: the router, the local database, the platform adapters. The native
  shell has its own checks (docs/2.0/TESTING.md).

    pnpm --dir apps/desktop test:e2e        (builds, then runs the specs)

  Each test gets a fresh browser context, so a fresh origin-private file system: the local database
  is created from the image at the start of every test.
*/
const port = Number(process.env.DESKTOP_E2E_PORT ?? 4318);

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  projects: [{ name: "desktop-client", use: { browserName: "chromium" } }],
  webServer: {
    command: `pnpm exec vite preview --port ${port} --strictPort`,
    port,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    env: { VITE_CONFIG_NATIVE_IGNORE_WARNING: "true" },
  },
});
