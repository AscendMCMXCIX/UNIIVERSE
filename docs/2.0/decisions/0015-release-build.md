# ADR 0015: the desktop's release build

- **Status:** Accepted, 11 Dec 2026 (phase 7). It amends [ADR 0003](0003-renderer.md) (the test hooks), [ADR 0012](0012-desktop-action-call.md) (source maps) and [ADR 0013](0013-platform-differences.md) (the seams), which say so at the top.
- **Amended by [ADR 0026](0026-owner-only-account-migrations-left-out.md)**, 11 Dec 2026, after phase 7's exit review (M1-BLD-2 and M1-BLD-3). The migration rewrite also replaces each statement of migrations 9 and 55, which change the production deployment's own accounts, with a no-op, in both flavors, keeping each one's idx, tag, hash and number of statements. So the SQL is unchanged except for those two, and a copy's ledger is the same. 0055's tag, which names an account, stays (`PLAN.md` §8). The release scan also refuses a data: URL in the page, a script or a style sheet that is not an image or a font: a file a `new URL()` asks for with `?inline`, a TypeScript source among them, would be one.
- **Risk:** medium under [ADR 0020](0020-risk-scaled-review-and-merge-approval.md): it removes the test hooks and the address parameters, whose default signed any local user in as the owner, and it decides what the installed build holds. One independent review (R1), with a fix round.

## Context

At phase 6's exit the desktop had one build, the development build, and it was what the shell embedded:

- it held the demo database (12.6 MB) and its source maps;
- its test hooks (`__desktopDb`, `__desktopRouter`, `__desktopNavTimings`) were always present, and so were the prototype's address parameters: `?as=` (who is signed in), `?store=` and `?riot=on`, which set the server's facts;
- it carried the Riot client's code and the server's jobs, with server variable names in several chunks;
- its security policy header was about 17 KB: Tauri adds a hash for every script file, and there were 312.

ADR 0003 required the hooks to be behind a build flag before any release build. The tests still need them.

## Decision

**Two flavors from one Vite config** (`apps/desktop/vite.config.ts`).

- **Release** (`dist/`, the only folder the shell embeds: `frontendDist`): no source maps, no demo image, no test hooks and no address parameters. Its start reads no address, and its inputs sign nobody in: it opens an empty local copy ([ADR 0017](0017-local-copy-lifecycle.md)), and only the server's answer will sign a member in (phase 8). Only `src/platform/start.ts` sets the session and the server's facts.
- **Test** (`dist-test/`, `vite build --mode desktop-test`): the same build plus the test inputs, and nothing else: one more swap (the start's inputs become the prototype's, `src/testing/start-inputs.ts`), the test worker entry (`src/testing/db.worker.ts`, with the migration fixtures and `?migrations=`), the demo image and source maps. A module-level parity check (`--parity`, on the two flavors' module graphs) and a configuration test hold that difference to exactly these.
- **The test shell.** A second shell, `app.uniiverse.desktop.test` (`src-tauri/tauri.test.conf.json`: identifier, product name, the test folder, its build command, and no bundle), carries the native checks that need the hooks. It is never bundled. Its identifier gives it a data folder, an instance lock, a window class and a stored session of its own, so neither shell meets the other's state (`scripts/build-shells.mjs` builds both).

**What leaves the release build.**

- **The Riot client and the server's jobs**, through two seams: the Riot client (`src/server/riot/api/client.ts`, after a pure split of that file) and the jobs' index (`src/server/jobs/index.ts`). Their stand-ins (`apps/desktop/src/platform/riot-client.ts`, `jobs.ts`) throw `ServerOnlyError`, which names the phase that brings each caller a server snapshot. The jobs take the database's TLS probe with them.
- **The server's environment.** At build time `process.env` is an empty object, and every server variable name reads as undefined (each name of `.env.example` and each direct read in `src/`), so the branches they guard fold away, the test hooks' gates among them. Four values are fixed: `NODE_ENV` "production", `NEXT_PHASE` "", `UNIIVERSE_FIELD_METRICS` "off" and `VERCEL` unset (`build/env.ts`). A desktop input, such as the website's address ([ADR 0018](0018-build-settings-and-version-gate.md)), is defined beside `process.env`, never under it.
- **The embedded migrations' leading comments**, in the desktop's builds only (`build/migration-comments.ts`). The SQL and the hashes are unchanged. The rewrite relies on the generator's export line (`: EmbeddedMigration[]`), and any other shape stops the build.

**The policy.** Scripts are grouped into a few files (`build/chunks.ts`: app, admin, pages and the lazily loaded vendors), run in the source's order (`strictExecutionOrder`); the database worker is one file. The served policy is held to at most 24 script files and 2,048 bytes. The previews serve the same policy, worked out per HTML response from the served folder, and refuse the page (500, `default-src 'none'`) when it cannot be worked out.

**The release scan.** `pnpm build` runs it after `vite build`, so `tauri build` (whose `beforeBuildCommand` is `pnpm build`) refuses a failing `dist/`. It reads `dist/` and the build's report, which traces every hit to its module, and refuses: source maps; the demo image; any file type the app does not serve; the test hooks and fixtures, the worker's chunk included; a `<style>` element or a remote script in the HTML; secret values; the Riot client's markers, never an exception; a server variable name outside a DEFERRED entry; and a policy over budget. Each DEFERRED entry (`build/release-exceptions.json`) names its module, its names and the phase no later than 14, or the owner's question, that removes it, and a stale entry fails. `--strict` allows no entry: phase 14's security review and every release candidate run it. `--binary` scans the shell's executable. The scan prints counts, files, modules and names, never a value.

**One version, one icon source.** The version lives in `apps/desktop/package.json`; `tauri.conf.json` points to it, `Cargo.toml` mirrors it under a test, and the shell's User-Agent reads it from the package info. The icons are generated from the website's `public/icons/icon-512.png` (`apps/desktop/README.md`).

**How the exit criterion is read.** "The release build passes the desktop suite and the native check" means: the release flavor itself passes `release.spec.ts` under its served policy, the scan, and the release-mode native check; the behavioural suite and the test-mode native check run on the test flavor and the test shell, which parity shows are the release build plus the test inputs.

**Native surface.** No command, permission, capability or plugin is added. The User-Agent and the test shell are Rust and configuration the web view cannot reach.

## What it amends

- **ADR 0003.** Its test hooks are now in the test flavor only, swapped in by the build, with no build flag to leave on.
- **ADR 0012.** The release build has no source maps at all. The action stubs' empty maps, and the end-of-build check that no map names a replaced module, now matter for the test flavor alone.
- **ADR 0013.** Two more seams swapped by file: the Riot client and the jobs' index. `src/server/db/create.ts` stays a standing swap: no module the release build bundles asks for it once the jobs are swapped, and the build records why it may match nothing.

## Alternatives considered

| Alternative | Why not |
|---|---|
| One build, with the hooks behind a run-time flag | The hooks' code and the demo image would still ship, and a flag can be turned on |
| A build flag (`--mode`) inside every module | The difference would be spread through the code; one swapped module and parity keep it in one place |
| Turning off Tauri's script hashes (`dangerousDisableAssetCspModification`) | Measured unneeded: grouped chunks keep the policy at about 1.2 KB. Adopting it would need its own record |
| The tests on the release build only | Most behaviour needs a signed-in member and data, which only the hooks give before phase 8 |
| Leaving the Riot client in, with its key absent | Its code and markers would ship, and the scan would need a standing exception for them |

## Consequences

- Every member page's code loads with the first page: the price of fewer script files. Measured navigation times improved (`docs/2.0/PERFORMANCE.md`).
- A signed-out release start at `/` goes to `/public`, which shows the router's alert on an empty copy until the first sync (phase 8; `PLAN.md` §8).
- Admin pages whose data is the server's own (Admin → Data, Admin → System) show Admin Mode's error page on the desktop until their server snapshots (phase 10), and their DEFERRED entries go with them.
- Eleven DEFERRED entries remain: phase 8 one, phase 10 six, the owner's question Q3 four.

## Evidence

In `docs/2.0/PLAN.md` §1's levels.

- **Tested locally (Linux).** The build's unit tests (`build/*.test.ts`: the scan's checks, the define, the migration rewrite and its 14 refused shapes, the chunk groups, the policy and the previews, `tauri build`'s wiring); `src/platform/start-address.test.ts`, the real release start on a copy holding three accounts, given addresses that name them: nobody is signed in and the facts stay unset, while the test inputs, as the control, sign them in; `start-inputs.test.ts`'s address rule; `release.spec.ts` on the release flavor under its served policy; the native check in both modes on WebKitGTK. Last at `7bf171c`, the phase branch's head, in the fix stage's validation, with the same counts as in phase 7's exit check at `eb0693c`: the release project's 11 tests, the scan with parity, `--binary` on the Linux release shell, and the native check's release mode (46 passed, 3 skipped, of 49) and test mode (24 passed, 1 skipped, of 25).
- **Tested on Windows**, on GitHub's windows-2025 runner with WebView2 158, in Desktop runs started by hand:
  - **run 48864002641** (`7bf171c`), the fix stage's validation at the phase branch's head, with the package checks: the scan passed in the browser specs' step with parity (3,156 release and 3,164 test modules), inside `tauri build` with MSVC and in the WebDriver builds; the release project's 11 tests passed in Playwright's Chromium. The test shell passed its 25 native checks. The release shell passed 45 of 49, with the same 4 skipped by design, `imageNavigation` among those passed (ADR 0023), and the release build's own checks passed again: the served policy (1,191 bytes, 15 script files), no test hooks, the address parameters changing nothing, no demo image or source map, its own empty copy, and the User-Agent on every request. The package checks passed again (D2: 12, with D2.7 skipped by design; A7: 12 of 12);
  - **run 48780772937** (`eb0693c`), phase 7's exit check, with the package checks: the scan passed in the browser specs' step with parity (3,156 release and 3,164 test modules), inside `tauri build` with MSVC and in the WebDriver builds; the release project's 11 tests passed in Playwright's Chromium. The test shell passed its 25 native checks. The release shell passed 44 of 49, with the same 4 skipped by design, and failed `imageNavigation`, a defect of the image handler (ADR 0014, "Evidence"), which ADR 0023 fixed; the release build's own checks passed again: the served policy (1,191 bytes, 15 script files), no test hooks, the address parameters changing nothing, no demo image or source map, its own empty copy, and the User-Agent on every request. The package checks passed again (D2: 12, with D2.7 skipped by design; A7: 12 of 12);
  - **run 48732944342** (`8f6d9c7`): the scan passed inside `tauri build` with MSVC and in both WebDriver builds; parity held (3,149 release and 3,157 test modules). The release shell passed 33 of 37 native checks, with 4 skipped by design: the served policy for `dist/` was 1,191 bytes with 15 script files; the release build had none of the test hooks, at launch or at an address asking for them; `/team?as=member&store=memory&riot=on` ended where `/team` did; it held no demo image and asked for none, nor for a source map; its start opened its own empty `uniiverse-copy`; every request the server received carried `UNIIVERSE-Desktop/2.0.0-alpha.0`. The test shell passed 24 of 24, rendering the member's Team Hub in WebView2 with its four hooks. Each build kept its own Credential Manager entry (`cargo test`, `tests/windows_store.rs`);
  - **run 48730525376** (`eaa5809`): the scan with parity, its 11 DEFERRED entries, and the release subset of the browser specs in Playwright's Chromium;
  - **run 48732136431** (`9771cde`): the release build, packed as MSIX and signed with a certificate trusted on that runner only, installed and started from its package, and opened its copy there (package check D2.13).
- **Not yet:** `--binary` on the Windows executable; `--strict`, which waits for the entries' phases; the executable's version resource and the icons looked at on Windows (phase 16); WebView2's timings with grouped chunks (phase 13).

## Review

One independent review (R1) of the release lane, then of the diff to the test shell. R1 found two gaps, both fixed with tests that failed first (`2c9aa8f`): nothing could see a release start that honoured an address naming an account, because a new copy holds none (now `start-address.test.ts`); and what `tauri build` embeds was untested (now `build/config.test.ts`). The test shell's round fixed three (`8b9ab69`, `8f6d9c7`): the two shells shared one stored session; `build-shells.mjs` assumed cargo's target folder; and it could leave a stale file under the release shell's name.
