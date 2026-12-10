# UNIIVERSE desktop client

The Windows client of UNIIVERSE 2.0 (Tauri 2). It runs the web app's own pages and logic from `src/` on a local database, inside a native shell (`src-tauri/`). The plan, the decision records and the test layers are in `docs/2.0/`: `PLAN.md`, `decisions/` and `TESTING.md`.

## Version

The app's version has one source: `version` in this folder's `package.json`.

- `src-tauri/tauri.conf.json` sets `"version": "../package.json"`, so Tauri reads the version from that file. It reaches:
  - the app's package info, which the update check sends as the current version (in the update endpoint's path);
  - the User-Agent of the shell's own requests to the server (sign-in, sign-out and the web view's server requests): `UNIIVERSE-Desktop/<version>`. The update check goes through the updater plugin's client, which names the plugin instead;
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
