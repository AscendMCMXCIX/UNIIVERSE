# ADR 0002: Tauri 2 as the desktop shell, with a narrow native surface

- **Status:** Accepted, 9 Dec 2026, on the evidence of prototype P4 (`docs/2.0/FEASIBILITY.md`).
- **Deciders:** the owner's directive names Tauri, React and TypeScript, to be verified before committing; P4 verified it.
- **Amended by [ADR 0016](0016-window-and-shell.md)**, 9 Dec 2026: opening a link in the system browser is a native handler on the window, not a named command. Page content gains no power it lacked (it could already navigate), every path to an external page passes through the handler, and what it opens is bounded by an https rule and a throttle.
- **Amended by [ADR 0014](0014-desktop-images.md)**, 11 Dec 2026: the page loads no image from another host. Images come through one URI scheme the shell answers, in front of a disk cache, so "Images also from Riot's Data Dragon" (Decision) ends. The scheme is a native handler with a recorded permission-equivalent and tests, not a named command.
- **Amended by [ADR 0018](0018-build-settings-and-version-gate.md)**, 11 Dec 2026: the server address fixed at build time also reaches the page build, under one rule for both. Saving an export needs no named command (Consequences): it is WebView2's own download.
- **Amended by [ADR 0022](0022-connectivity-required.md)**, 11 Dec 2026: the desktop requires the internet. The image cache (phase 7) is there for speed, not for offline use, so "until the offline image cache lands" (Decision) reads "until the image cache lands".
- **Amended by [ADR 0030](0030-desktop-sign-in-and-sessions.md)**, 19 Dec 2026 (phase 8): no new command. Sign-in takes an attempt id; new error kinds (`invalid`, `dataFolder`, `sessionChanged`, `storage`, `restarting`); `server_request` allows one request, `POST /api/desktop/actions/run`; identity changes run under the instance lock.

## Context

UNIIVERSE 2.0 is Windows-first. Its desktop application must:

- not be the production website in a web view;
- keep its credential in the operating system's store;
- grant the web content no more native power than it needs;
- install without administrator rights, and update with verified signatures;
- stay small and quick to start.

## Decision

**Tauri 2** (2.13) hosts the desktop client in WebView2 on Windows. Its native side is deliberately narrow:

- **Six commands, each granted by name** to the main window (`capabilities/main.json`): `session_status`, `sign_in`, `sign_out`, `server_request`, `update_check` and `update_install`.
  - An app manifest (`build.rs`) gives each command its own permission; the generated files are committed.
  - No core permission is granted (window, web view, path, event, app).
  - No plugin is present but the updater, and that only in a build with a safe update configuration (ADR 0008).
- **The session token never enters the web view** (ADR 0006). Rust reads it from the credential store and attaches it only to requests for the build's own server.
- **The server address is fixed when the app is built** (`UNIIVERSE_SERVER_ORIGIN`). It is https, or http on the loopback address for development.
- **A strict content security policy.**
  - Requests: the app's own origin and the commands only.
  - Scripts: the app's own only, plus `'wasm-unsafe-eval'` for the database's WebAssembly.
  - No frames and no objects.
  - Images also from Riot's Data Dragon, until the offline image cache lands.
- **The origin is fixed for good** (`useHttpsScheme: true`, so `https://tauri.localhost`). WebView2 keeps the local database under the origin; a later change would lose every device's copy.
- **Installer:** NSIS, per user, with no administrator rights. The WebView2 runtime is downloaded by its bootstrapper only where it is missing.
- **Release builds use the MSVC toolchain on Windows** (a Windows CI runner or the owner's PC; `docs/2.0/TESTING.md`). Cross-builds on Linux are development checks only.
- **Platforms:** Windows on x64 first. Windows 11 is the reference. Windows 10 is supported wherever the WebView2 runtime still installs and updates; that is to be confirmed on the Windows test machine. ARM64 and other operating systems are out of scope until the owner asks.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Electron | It ships its own Chromium and Node.js in every install, a far larger download. Node in the main process widens what a flaw in the web content could reach. Tauri's per-command capabilities express "only these six commands" directly. Electron would also have hosted the renderer of ADR 0003, so the choice rests on size, attack surface and the directive's preference. |
| Native Windows UI (WinUI, WPF) | The interface would be rewritten, and one-to-one parity with the website would become a second product to keep in step. |
| The installable web app (PWA) that the website already offers | No OS credential store, no signed installer or updater, no native surface for the desktop's own concerns. It is the website, which stays as it is. |
| Flutter or other cross-platform toolkits | They would also rewrite the interface. |
| The production website in a web view | The directive rules it out. |

## Consequences

- **WebView2 is evergreen**: Microsoft updates it on each machine. The suites must keep passing against the current runtime, so the native checks run on Windows regularly, in CI once the owner approves the workflow.
- **The build needs Rust and, for releases, a Windows machine.** `cargo test`, `clippy` and `fmt` gate the shell's code. `apps/desktop/scripts/native-check.mjs` checks the built shell from inside its web view.
- **New native powers need a new record.** A future need (opening a link in the system browser, saving an export) is added as one more named command with its own permission and test, never as a broad plugin grant.

## Evidence

- **P4** (`docs/2.0/FEASIBILITY.md`):
  - 20 `cargo test` tests;
  - 17 of 17 native checks inside the real shell (Linux, WebKitGTK);
  - an unsigned 24.1 MiB per-user installer cross-built for Windows.
- **Not yet verified on Windows**: WebView2, Credential Manager, installation, updates. These are tracked in `docs/2.0/PLAN.md`.
