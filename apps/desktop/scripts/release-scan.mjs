// @ts-check
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../build/release-scan.mjs";

/*
  The release scan's command line; build/release-scan.mjs says what it checks and why.

    node scripts/release-scan.mjs                  the release build, dist/ (pnpm build runs it)
    node scripts/release-scan.mjs --parity         and the two flavors' parity (pnpm test:e2e runs it)
    node scripts/release-scan.mjs --binary <file>  and the shell binary, after tauri build
    node scripts/release-scan.mjs --strict         and no DEFERRED entry or budget allowance at all

  --dist <dir> scans another folder. Paths default to this package's own, wherever it runs from. It
  prints counts, file names, module paths and variable names, never a value, and exits 1 when a
  check fails.
*/

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), "..");
process.exitCode = run({ argv: process.argv.slice(2), desktop, env: process.env, print: (line) => console.log(line), windows: process.platform === "win32" });
