import { defineConfig } from "@playwright/test";

/*
  The desktop client's browser tests, on its two production builds (vite.config.ts), each served by
  vite preview, in Chromium at a desktop window size:
    - desktop-client: the test flavor (dist-test/, pnpm build:test), on the demo database image
      (scripts/ensure-demo-image.mjs), with the address parameters and the test hooks the specs
      use. Every spec but release.spec.ts. These test the client itself: the router, the local
      database, the platform adapters;
    - release: the release flavor (dist/, pnpm build), the folder the shell embeds. release.spec.ts.
  The native shell has its own checks (docs/2.0/TESTING.md).

    pnpm --dir apps/desktop test:e2e        (builds both flavors, then runs the specs)

  Each test gets a fresh browser context, so a fresh origin-private file system: the local database
  is created at the start of every test (from the image, in the test flavor).
*/
const port = Number(process.env.DESKTOP_E2E_PORT ?? 4318);
const releasePort = Number(process.env.DESKTOP_E2E_RELEASE_PORT ?? 4319);

/** vite preview of one flavor's folder, on its own port. */
const preview = (mode: string, on: number) => ({
  command: `pnpm exec vite preview ${mode}--port ${on} --strictPort`,
  port: on,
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
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  projects: [
    { name: "desktop-client", testIgnore: /release\.spec\.ts$/, use: { browserName: "chromium", baseURL: `http://127.0.0.1:${port}` } },
    { name: "release", testMatch: /release\.spec\.ts$/, use: { browserName: "chromium", baseURL: `http://127.0.0.1:${releasePort}` } },
  ],
  webServer: [preview("--mode desktop-test ", port), preview("", releasePort)],
});
