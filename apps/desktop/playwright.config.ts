import { defineConfig } from "@playwright/test";

/*
  The desktop client's browser tests, on its two production builds (vite.config.ts), each served by
  vite preview, in Chromium at a desktop window size:
    - desktop-client: the test flavor (dist-test/, pnpm build:test), on the demo database image
      (scripts/ensure-demo-image.mjs), with the address parameters and the test hooks the specs
      use. Every spec but release.spec.ts, whose checks hold for the release flavor only. These test
      the client itself: the router, the local database, the platform adapters;
    - release: the release flavor (dist/, pnpm build), the folder the shell embeds. Every test with
      @release in its title, in any spec: release.spec.ts, and the parts of other specs that must
      pass on both flavors.
  The native shell has its own checks (docs/2.0/TESTING.md).

    pnpm --dir apps/desktop test:e2e        (builds both flavors, then runs the specs)

  Each test gets a fresh browser context, so a fresh origin-private file system: the local database
  is created at the start of every test (from the image, in the test flavor). A test that opens a
  context of its own takes its address from the project's baseURL, never from a fixed port.

  The test flavor is served on DESKTOP_E2E_PORT (4318 unless set) and the release flavor on the
  next port, so lanes that run side by side each set one port.
*/
const port = Number(process.env.DESKTOP_E2E_PORT ?? 4318);
const releasePort = port + 1;
const host = "127.0.0.1";
/** The address a flavor is served on: the one its tests ask, and the one its server is waited for at. */
const origin = (on: number) => `http://${host}:${on}`;

/**
 * vite preview of one flavor's folder, on its own port, served on the address the tests ask and
 * waited for there. vite preview's own default, localhost, is ::1 alone where Node resolves localhost
 * to IPv6 first (Node 24 on GitHub's ubuntu-latest, 9 Dec 2026), while a port probe accepts either
 * address: every spec then failed with ERR_CONNECTION_REFUSED at 127.0.0.1 (Desktop run 48432989116).
 */
const preview = (mode: string, on: number) => ({
  command: `pnpm exec vite preview ${mode}--host ${host} --port ${on} --strictPort`,
  url: origin(on),
  reuseExistingServer: !process.env.CI,
  timeout: 60_000,
});

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: {
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    // What the Desktop workflow uploads of a failure, with the page snapshot: its traces stay on the
    // runner, about 20 MB each with the pages' resources.
    screenshot: "only-on-failure",
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  projects: [
    { name: "desktop-client", testIgnore: /release\.spec\.ts$/, use: { browserName: "chromium", baseURL: origin(port) } },
    { name: "release", grep: /@release/, use: { browserName: "chromium", baseURL: origin(releasePort) } },
  ],
  webServer: [preview("--mode desktop-test ", port), preview("", releasePort)],
});
