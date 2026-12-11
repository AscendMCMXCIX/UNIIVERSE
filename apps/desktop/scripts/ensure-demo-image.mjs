/*
  The desktop's demo database image, for the test flavor (vite.config.ts) and the browser tests:
  test-data/demo-db.tar.gz, built once by scripts/make-demo-db.ts (the web app's own demo bootstrap
  in a throw-away PGlite directory; synthetic data only) and reused while it exists. The test
  flavor's build serves and ships it at /demo-db.tar.gz (build/demo-image.ts); the release build
  never holds it. Never committed (.gitignore): it is generated, and databases stay out of the
  repository.

    pnpm --dir apps/desktop demo-image            (pnpm build:test runs it; --force rebuilds)

  Data Dragon is read at the browser tests' pinned version (e2e/ddragon-version.ts at the
  repository root), so the demo's champions do not change as Riot ships patches.
*/
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const image = join(root, "test-data", "demo-db.tar.gz");

// The image used to be made in public/. No build reads that folder now (vite.config.ts: publicDir:
// false), so one left there by an older checkout could not ship; it is moved here, or removed when
// test-data/ has one, rather than left as a stray copy of a database.
const old = join(root, "public", "demo-db.tar.gz");
if (existsSync(old)) {
  if (existsSync(image)) {
    rmSync(old);
    console.log("demo image: removed an older copy from public/ (test-data/ has one)");
  } else {
    mkdirSync(dirname(image), { recursive: true });
    renameSync(old, image);
    console.log("demo image: moved from public/ to test-data/");
  }
}

if (existsSync(image) && !process.argv.includes("--force")) {
  console.log("demo image: present (test-data/demo-db.tar.gz; --force to rebuild)");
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
