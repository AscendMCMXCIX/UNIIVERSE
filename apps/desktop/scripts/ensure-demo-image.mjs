/*
  The desktop's demo database image for development and the browser tests: public/demo-db.tar.gz,
  built once by scripts/make-demo-db.ts (the web app's own demo bootstrap in a throw-away PGlite
  directory; synthetic data only) and reused while it exists. Vite copies public/ into the build.
  Never committed (.gitignore): it is generated, and databases stay out of the repository.

  Data Dragon is read at the browser tests' pinned version (e2e/ddragon-version.ts at the
  repository root), so the demo's champions do not change as Riot ships patches.
*/
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const image = join(root, "public", "demo-db.tar.gz");
if (existsSync(image) && !process.argv.includes("--force")) {
  console.log("demo image: present (public/demo-db.tar.gz; --force to rebuild)");
  process.exit(0);
}
const pin = readFileSync(join(root, "..", "..", "e2e", "ddragon-version.ts"), "utf8").match(/E2E_DDRAGON_VERSION = "([^"]+)"/)?.[1];
if (!pin) throw new Error("e2e/ddragon-version.ts: no E2E_DDRAGON_VERSION");
const result = spawnSync("pnpm", ["exec", "tsx", "scripts/make-demo-db.ts", image], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, DDRAGON_VERSION: pin },
  shell: process.platform === "win32",
});
process.exit(result.status ?? 1);
