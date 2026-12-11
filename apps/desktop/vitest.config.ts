import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/*
  The desktop client's unit tests: the build's server-action step (build/), the native wrapper and
  the action call (src/platform/), the router's preparation, caught errors and link rule
  (src/router/), and the native check's build on Windows (scripts/). The round trip through the
  action call into the server's real endpoint is in the web's database suite
  (tests/db/desktop-action-client.test.ts), which CI runs.

    pnpm --dir apps/desktop test:unit
*/
const here = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: here,
  resolve: { alias: [{ find: /^@\//, replacement: `${resolve(here, "../../src")}/` }] },
  test: {
    environment: "node",
    include: ["build/**/*.test.ts", "src/**/*.test.ts", "scripts/**/*.test.ts"],
  },
});
