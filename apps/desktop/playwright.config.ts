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
const host = "127.0.0.1";
const origin = `http://${host}:${port}`;

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: {
    baseURL: origin,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    // What the Desktop workflow uploads of a failure, with the page snapshot: its traces stay on the
    // runner, about 20 MB each with the pages' resources.
    screenshot: "only-on-failure",
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  projects: [{ name: "desktop-client", use: { browserName: "chromium" } }],
  webServer: {
    // Served on the address the tests ask, and waited for there. vite preview's own default,
    // localhost, is ::1 alone where Node resolves localhost to IPv6 first (Node 24 on GitHub's
    // ubuntu-latest, 9 Dec 2026), while a port probe accepts either address: every spec then failed
    // with ERR_CONNECTION_REFUSED at 127.0.0.1 (Desktop run 48432989116).
    command: `pnpm exec vite preview --host ${host} --port ${port} --strictPort`,
    url: origin,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    env: { VITE_CONFIG_NATIVE_IGNORE_WARNING: "true" },
  },
});
