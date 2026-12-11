# UNIIVERSE desktop client

The Windows client of UNIIVERSE 2.0 (Tauri 2). It runs the web app's own pages and logic from `src/` on a local database, inside a native shell (`src-tauri/`). The plan, the decision records and the test layers are in `docs/2.0/`: `PLAN.md`, `decisions/` and `TESTING.md`.

## Setup

- Node 24 and pnpm (the root's `packageManager`); from the repository's root, `pnpm install`. The commands below run in this folder, or from the root as `pnpm --dir apps/desktop <command>`.
- The shell needs Rust 1.92 or later, with clippy and rustfmt. On Windows, also MSVC's build tools and the WebView2 runtime; on Linux, WebKitGTK 4.1 (`libwebkit2gtk-4.1-dev`).
- The browser specs run on Playwright's Chromium: `pnpm exec playwright install chromium`.

## Builds

Two flavors come from one Vite config (`vite.config.ts`, [ADR 0015](../../docs/2.0/decisions/0015-release-build.md)):

| Command | What it makes |
| --- | --- |
| `pnpm build` | The release flavor in `dist/`, the only folder the shell embeds, then the release scan. No demo database, source maps, test hooks or address parameters: it starts on an empty local copy with nobody signed in |
| `pnpm build:test` | The test flavor in `dist-test/`: the release build plus the declared test inputs, among them the synthetic demo database that `pnpm demo-image` makes in `test-data/` (never committed) |
| `pnpm dev` | The development server, in the test flavor |
| `pnpm preview`, `pnpm preview:test` | Each flavor's folder, served with the security policy the shell serves |
| `pnpm exec tauri build --no-bundle` | The release shell, which embeds `dist/` (its `beforeBuildCommand` is `pnpm build`) |
| `pnpm shells` | Both shells for the native check: the release shell and the test shell (`app.uniiverse.desktop.test`, `src-tauri/tauri.test.conf.json`), which is never bundled. `node scripts/build-shells.mjs --webdriver` makes the WebDriver builds that Windows' native check needs, with WebView2's DevTools port open: build again without it before running either as the app |

Every build writes `build-report/` beside its folder: the modules each file holds, and the server variable names each module still holds.

**The release scan** (`pnpm scan:release`; `build/release-scan.mjs` lists its checks) reads `dist/` and the report, and prints counts, file names, module paths and variable names, never a value. `--parity` also compares the two flavors' module graphs, `--binary <file>` scans a built shell, and `--strict` allows no exception. The exceptions are in `build/release-exceptions.json`: each DEFERRED entry names its module, its names, and the phase (no later than 14) or the owner's question that removes it; a stale entry fails. Phase 14's security review and every release candidate run `--strict`.

## Checks

As `CLAUDE.md` §9 and `docs/2.0/TESTING.md` set them:

- `pnpm typecheck` and `pnpm test:unit` (the root's `pnpm verify` lints this folder but leaves these out);
- `pnpm test:e2e`: both builds, the scan with `--parity`, then the browser specs in `e2e/`;
- in `src-tauri/`: `cargo test`, `cargo clippy --all-targets -- -D warnings` and `cargo fmt --check`;
- for changes to the shell, the native check (`scripts/native-check.mjs`, whose header says what it checks), after `pnpm shells`, with `tauri-driver` (`cargo install tauri-driver --locked`). On Linux it also needs WebKitWebDriver (`webkit2gtk-driver`), and `xwininfo` and `xprop` (`x11-utils`) for the window checks:

  ```sh
  xvfb-run -a -s "-screen 0 1920x1080x24" dbus-run-session -- keyctl session - node scripts/native-check.mjs --build release
  ```

  `--build test` checks the test shell. On Windows it runs on the WebDriver builds, with msedgedriver of the WebView2 runtime's own version: `node scripts/native-check.mjs --build test --native-driver C:\path\to\msedgedriver.exe`.

## Build settings

The build holds no value from the website's environment. Its one setting is `UNIIVERSE_SERVER_ORIGIN`, the website's public origin, which the shell compiles in and the page build reads (`build/server-origin.ts`). It must be https with a host, or http on this machine's own address, and an origin only; anything else stops the build. Unset, both use `http://127.0.0.1:3000`. What the server's own settings decide, such as the time zone, reaches the app as the server's word ([ADR 0018](../../docs/2.0/decisions/0018-build-settings-and-version-gate.md)).

## Where the app keeps its files

Each shell keeps its own, under its identifier (`app.uniiverse.desktop`, or the test shell's):

- `window-state.json`, the window's size and position, and `instance.lock`, which keeps the app to one instance, in the app's local data folder: `%LOCALAPPDATA%\app.uniiverse.desktop` on Windows ([ADR 0016](../../docs/2.0/decisions/0016-window-and-shell.md));
- the images, in `image-cache/` under the app's cache folder, the same folder on Windows ([ADR 0014](../../docs/2.0/decisions/0014-desktop-images.md));
- the session's token, in the platform's credential store, Windows Credential Manager on Windows (`src-tauri/src/secure.rs`);
- in the web view's storage, the local copy: the directory `uniiverse-copy` in its origin-private file system with its seal, `uniiverse-copy.json`, beside it, and the copy's recovery log, `uniiverse.copy.recovery`, in local storage ([ADR 0017](../../docs/2.0/decisions/0017-local-copy-lifecycle.md)). On the development server, clearing the site's data in the browser removes all three. In the test flavor, `?store=memory` keeps the copy in memory instead, and `?migrations=upto:<n>` makes the copy an older release would have made (`src/testing/start-inputs.ts` lists the test flavor's address parameters).

## Version

The app's version has one source: `version` in this folder's `package.json`.

- `src-tauri/tauri.conf.json` sets `"version": "../package.json"`, so Tauri reads the version from that file. It reaches:
  - the app's package info, which the update check sends as the current version (in the update endpoint's path);
  - the User-Agent of every request the shell itself sends (sign-in, sign-out, the web view's server calls and the image cache's fetches): `UNIIVERSE-Desktop/<version>`, which the server's minimum version gate reads ([ADR 0018](../../docs/2.0/decisions/0018-build-settings-and-version-gate.md)). The update check goes through the updater plugin's client, which names the plugin instead;
  - the Windows version resource. FILEVERSION and PRODUCTVERSION drop the pre-release part, so 2.0.0-alpha.0 gives 2.0.0.0; the FileVersion and ProductVersion strings keep it.
- `src-tauri/Cargo.toml` keeps the same version as a mirror, and `src-tauri/tests/config.rs` fails when the two differ. To change the version, change both (Cargo.lock follows on the next build).
- `src-tauri/build.rs` reruns when `package.json` changes, so a new version reaches the next build.

## Icons

The icons in `src-tauri/icons/` are generated from the web app's `public/icons/icon-512.png`. From the repository's root:

```sh
pnpm --dir apps/desktop exec tauri icon ../../public/icons/icon-512.png --output src-tauri/icons
```

The command writes many more files than the build uses (macOS, iOS, Android, Windows Store and other sizes). Keep only the four that `src-tauri/tauri.conf.json` references, and delete the rest:

- `32x32.png`, `128x128.png` and `128x128@2x.png`: the PNGs in `bundle.icon`. Linux takes its window icon from the first.
- `icon.ico`, with 16, 24, 32, 48, 64 and 256 px layers. On Windows it is the icon of the exe and of the window (the first `.ico` in `bundle.icon`), and of the installer (`installerIcon`).

`src-tauri/tests/config.rs` checks that:

- each referenced file exists;
- each PNG is RGBA at the size its name gives;
- `icon.ico` is the only `.ico` and holds those six sizes;
- no other file is left in the folder.

With `@tauri-apps/cli` 2.13.0 the command reproduces the committed files byte for byte (checked on 9 Dec 2026). Whether 20, 30 and 40 px layers are needed for 125–150 % display scaling is decided once the icons have been looked at on Windows.
