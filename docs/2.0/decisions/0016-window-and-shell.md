# ADR 0016: the desktop's window and shell

- **Status:** Accepted, 9 Dec 2026 (phase 7). It amends ADR 0002, which says so at the top. It is built in steps during phase 7; the evidence below says how far each part is built and verified.

## Context

Phase 7 of `docs/2.0/PLAN.md` asks the desktop's window to:

- remember its size and position natively, with a minimum size that suits the one-screen desktop pages (`docs/RESPONSIVE.md`);
- keep one instance: a second launch brings the first to the front;
- never leave the app's origin: https links open in the system browser from a native handler, every other scheme is refused, and new-window requests are handled the same way;
- have no developer tools in release builds;
- appear when the first page is ready, on the theme's background, with the native title bar kept (Windows' snap layouts, accessibility).

Until now Tauri built the window from `tauri.conf.json` as the app started, visible at once on the web view's default background, and allowed every navigation; new windows were denied. ADR 0002 expected that opening a link in the system browser would be one more named command.

## Decision

The window's behaviour is native, in the shell's Rust, and adds nothing the web view can call. The web view keeps exactly ADR 0002's six commands, granted by name: no core, window or web view permission, no plugin but the updater, `withGlobalTauri` false. The shell's new modules are `window.rs` (builds and shows the window), `links.rs` (the app's origins, the navigation policy and its throttle), `opener.rs` (the system browser), `instance.rs` (one instance) and `window_state.rs` (size and position).

### The window

`app.windows[0]` in `tauri.conf.json`:

- **`create: false`.** The shell builds the window in its setup, with `WebviewWindowBuilder::from_config`. Handlers can only be given when a window is built, and Tauri builds `create: true` windows before the setup hook runs.
- **Hidden, on the theme's background.** `visible: false`; `backgroundColor: "#0a0b12"`, the web's `--color-bg`, for the window and WebView2's default background; `theme: "Dark"`, for a dark native title bar and WebView2's preferred colour scheme.
- **The native title bar is kept** (decorations at their default): Windows' snap layouts and the system's accessibility stay. No transparency, no custom title bar.
- **1440×900, centred, `preventOverflow`**: an oversized default is clamped to the work area. This is the placement when no monitor is reported; otherwise the saved or computed placement below overrides it while the window is hidden. The minimum is 768×520 (see Sizes).
- **The window's class is the running build's identifier**, `app.uniiverse.desktop`, given by the shell as it builds the window (`window_classname`), with no `windowClassname` key in the configuration. A second launch finds the window by it. Tauri's default class, "Tauri Window", is shared by every Tauri app. A build with another identifier, such as the planned test shell (`app.uniiverse.desktop.test`), has a class of its own, as it has its own data folder and lock, so neither brings the other's window forward; a class in the configuration would carry the release build's into it.
- `useHttpsScheme: true` (ADR 0002) and `dragDropEnabled: false`, as before.

### Shown when the first page is ready

The window is shown once: when the first document from the app's own origin has finished loading (WebView2's NavigationCompleted, WebKitGTK's load-changed Finished), or after 5 s, whichever comes first.

- **"Ready" is read as that load.** By then the HTML, the stylesheet (which blocks rendering) and the module scripts are in.
- **The first frame.** Until the app's first render, `index.html`'s own status line shows, "Opening UNIIVERSE…", styled by the design tokens' classes alone. It covers the wait while the local database opens: 2.4–2.7 s to the first page on later starts and 5.3–5.8 s on the first (`docs/2.0/PERFORMANCE.md`). The app's first render replaces it.
- **No `<style>` element in `index.html`.** Tauri gives each one a nonce and adds the nonce to style-src, and a nonce makes the browser ignore 'unsafe-inline', which the pages' style attributes and branding styles need.
- **A failed load also finishes**, so an error is shown rather than a hidden window. A later load changes nothing: a window the member has minimised stays minimised.
- **Shown, never focused by the shell.** tao's focus call on Windows can inject a synthetic Alt key press; Windows' own foreground rules decide between the focus and a flashing taskbar button.

### Developer tools only in debug builds

Tauri's devtools feature stays off, so release builds compile the web view's developer tools out: tauri-runtime-wry enables them only under `debug_assertions` or that feature, and wry's default is off in release. The window builder also asks for them only in debug builds. There is no devtools key in the configuration, and nothing opens them. The release scan is to hold it: `cargo tree -e features -i tauri --target all` lists no devtools feature (none on 9 Dec 2026; its line joins `docs/2.0/TESTING.md` §6 with the phase's testing update).

### Navigation and new windows

The web view stays on the app's origin: `https://tauri.localhost` on Windows, `tauri://localhost` on Linux, and also `build.devUrl`'s origin in development builds. Origins are compared by scheme, host and port: the url crate gives custom schemes an opaque origin.

Each navigation and new-window request is one of three kinds:

- **App:** no credentials, and an app origin, with any path, query or fragment. Or a `blob:` URL of an app origin, as the erasure records' export creates. On Linux, also `about:srcdoc`, the document of a frame the app writes itself (Card Studio's previews): WebKitGTK asks the handler about frames as well as the window, with nothing to tell them apart, and refusing it left those frames empty. On Windows `about:srcdoc` stays refused: WebView2 asks only about the window's own navigations, and there it could only empty the window.
- **External:** the web's `checkResourceUrl` rule (`src/domain/resource-entry.ts`), applied to the parsed URL:
  - https, with no username or password and no port;
  - a domain name, not an IP literal, with a dot; once trailing dots are dropped, not `localhost`, `*.localhost`, `*.local` or `*.internal`. This is stricter than the web's rule, which accepts `localhost.`, `printer.local.` and `intranet.`;
  - at most 2048 bytes. The web's 300 is for stored resource entries; op.gg multi-search links are longer.
- **Refused:** everything else. That is `mailto:`, `tel:`, `file:` (which also covers a file dropped on the page), `data:`, `javascript:`, `about:blank` and every other `about:` address (`about:srcdoc` too, on Windows), another origin's `blob:`, `ws:`, `ftp:` and other schemes; every http address; https with credentials, a port or an IP literal; localhost names and single-label hosts. That covers Tauri's own addresses in both their forms, whose pages Tauri would count as the app's for IPC: the IPC itself (`ipc://localhost`, `https://ipc.localhost`) and the image scheme (`imagecache://localhost`, `https://imagecache.localhost`).

The shell's rows and the web's rule are held against each other by a shared fixture (`apps/desktop/src-tauri/tests/fixtures/external-links.json`): the shell's tests hold its verdict on each row, with the Windows build's origin and with Linux's, and the desktop's unit tests hold the web's verdict and the two differences (rows noted `long` and `trailing-dot`).

What happens:

- A navigation to the app proceeds. An external one opens in the system browser, and the page stays where it is. A refused one is cancelled.
- A new-window request to an external address opens it in the system browser. The new window itself is always denied.
- The production server's https address is external: it opens in the system browser as the website, and no desktop credential goes with it.
- Opening is throttled: the same URL within 1 s is ignored, and at most 5 opens are allowed in 10 s.
- The opener never runs on the UI thread. On Windows, a spawned thread initialises COM (apartment-threaded, OLE1 DDE off) and calls `ShellExecuteW` with "open" and the URL as the url crate serialised it: no shell command in between. On Linux, `xdg-open` with null stdio, its child reaped on a thread.
- No URL or host is ever logged. OP.GG URLs carry Riot IDs, and the repository's logs are public.

**Same-origin links that ask for a new window** stay in the one window. A document-level click and auxclick listener in the desktop's router (`apps/desktop/src/router/link-target.ts`, `app.tsx`) takes these clicks on links to the app's own pages and navigates in place: a target other than `_self`, or Ctrl, Meta or Shift held, or the middle button; never a download link, an Alt click, or a click another handler has already taken. The app's own pages are the page's own scheme, host and port, with no credentials, compared part by part as the shell compares origins; a `blob:` address is not one. Every other link keeps the browser's default, and so reaches the handlers above. The router itself never takes the window elsewhere: an address it is asked to open (`router.push`, `router.replace`) that is not one of the app's own pages becomes a new-window request, `window.open(url, "_blank", "noopener,noreferrer")`, which the new-window handler decides.

### The router's failure paths

The desktop's files are its own, so a module that fails to load is a damaged install or a defect. The router (`apps/desktop/src/router/prepare.ts`, `app.tsx` and `boundaries.tsx`) shows the failure where the App Router would show the page's error, at the new address, and never keeps it:

- **A page or a layout** that fails to load is replaced by a component that throws its failure: the nearest error page above it shows, or, with none, the App Router's last resort ("Something went wrong while opening this page."). A level's own error page sits inside its layout, as in Next, so a failed layout is for the error page of the level above.
- **A loading, error or not-found module** that fails takes only its own part away: the level's fallback, the level's error page (the next one up catches), or the not-found page, for which a built-in "This page does not exist." page shows. Each is logged once, as `[desktop] module failed to load: <file>`, by its file below `src/app`, never by the address, which can name a player. A loading or not-found module that loads but throws when rendered ahead is left out the same way, logged as `[desktop] module failed to render: <file>`.
- **Never cached:** the next navigation, or the error page's Try again, imports the module again. There is no automatic reload.
- **The address and the screen agree.** A navigation whose preparation fails renders the last resort at its address, and none leaves an unhandled rejection. The first page's failure shows in place and never stops the start; "UNIIVERSE could not start" stays for the start's own failures.
- **One line for each error a boundary catches,** from the root's `onCaughtError` (`reportCaught`): `[desktop] page error:` for an error page's, `[desktop] unhandled render error:` for the last resort's, React's own line for any other boundary's, and nothing for the redirect and not-found signals, which are control flow.

### One instance

A lock file, `instance.lock` in the app's local data folder, is held with `std::fs::File::try_lock` (LockFileEx on Windows, flock on Linux) for the life of the process. The operating system releases it when the process exits or crashes.

- **It is the first step of the shell's setup**, before the window or the web view is built, so a second launch exits having built nothing.
- **A second launch retries the lock** every 100 ms for up to 5 s, since the first may be exiting (a quick reopen, an update's relaunch). If it gets the lock, it becomes the first instance.
- **Meanwhile, on Windows,** it looks for the first window by the app's own class and nothing wider (`FindWindowW`, which finds hidden windows too). A hidden window (its first page still loading) is looked at again at the next poll. A visible one is restored when minimised (`ShowWindowAsync` with `SW_RESTORE`: asynchronous, so a frozen first instance cannot hang it) and brought forward (`SetForegroundWindow`), and the launch exits with 0. After 5 s it exits quietly with 0. Elsewhere there is no window to look for: the launch waits out the 5 s, retrying the lock, and exits with 0.
- **Any other lock error**, or no local data folder to put the lock in, lets the app start anyway. Two instances are then possible, and the second's database open fails with its reason.

### Size, position and maximised state

They live in `window-state.json` in the app's local data folder: a version, the outer position in physical pixels, the inner size in logical pixels, the scale factor and the maximised flag.

- **Read once at start**, bounded and validated: a regular file only, 4096 bytes at most, unknown fields refused, every number range-checked; a size below the minimum is raised to it. Anything else counts as absent, and the next save replaces it.
- **Placed while the window is hidden.**
  - A saved window whose title strip is reachable on some monitor's work area keeps its position, so a window placed partly off-screen on purpose stays. Its size is clamped to the work area of the monitor it overlaps most, and to the minimum.
  - Otherwise it is centred on the primary monitor, keeping its maximised flag.
  - With nothing saved: 1440×900 centred where it fits, otherwise maximised with normal bounds of 90% of the work area.
  - Along an axis where the window does not fit the work area, it goes to the work area's start rather than its centre, so that its title bar stays reachable.
  - The position is set first (physical), then the size (logical), then the maximised state.
- **Saved** only after the first show: after moves, resizes and scale changes (once 500 ms are quiet, written atomically), on close, and before an update's installer starts. On Windows the updater exits the process itself, so no window event would run.
  - What is saved is read on the main thread once the changes are quiet, not at the event. On Windows a maximise moves the window before tao marks it maximised, so a reading at that move would save the maximised rectangle as the normal bounds.
  - A minimised window changes nothing, and a maximised one keeps the last normal bounds. Nothing is written that the reading would refuse.

### Sizes

- **The default** is 1440×900, or maximised where that does not fit.
- **The minimum** is 768×520 logical pixels, not 1024×680. 768 is the tablet shell's floor: below it the phone's bottom tab bar would appear. 520 is above the short-window posture (480 px tall or less). By estimate, both fit a maximised window at 1366×768 and 125% and at 1920×1080 and 175%, where 1024×680 does not fit a 1920×1080 screen at 150% even maximised.
- **Which layout applies.** Below the one-screen gate (a fine pointer and at least 1280×656), the pages use their flow layouts, as the website does in a browser window of that size.

### The native title

It stays "UNIIVERSE" (question Q4, its default (a)). No handler follows the pages' titles; `document.title` still follows them, inside the page, for assistive technology.

## What it amends in ADR 0002

ADR 0002 expected that opening a link in the system browser would be one more named command, with its own permission. This record makes it a native handler on the window instead:

- the handler gives page content no power it lacked: it could already navigate;
- every path to an external page passes through it;
- what it opens is bounded by the https rule and the throttle.

The rest of ADR 0002 stands: the six commands, no core permission, no plugin but the updater.

## Alternatives considered

| Alternative | Why not |
|---|---|
| A command the page calls once its first render is ready (`app_ready`) | A seventh web-callable command, with its permission and capability line, where the native page-load signal is enough. It also misses a layout that leaves its page out, and a first start would stay hidden for its backstop's length. |
| The single-instance, window-state, opener and shell plugins | Each is a plugin wider than the need. The single-instance plugin passes messages between instances and focuses with tao's focus call; the window-state plugin restores what this record bounds and validates itself. |
| A `Local\` named mutex for one instance | It is per session, while the data folder it protects is per user, and Linux would test a different mechanism from Windows'. |
| Taking the focus after showing the window | tao's focus call can inject a synthetic Alt key press, which is intrusive over a full-screen game. |
| Restoring the size in physical pixels, from the target monitor's scale | Scaled twice when WM_DPICHANGED arrives after it, since tao keeps the logical size on that message. |
| Keeping the whole saved rectangle on screen | It moves a window the member placed partly off-screen on purpose; a reachable title strip is enough. |
| A frameless window with a custom title bar | It loses Windows' snap layouts and the system's accessibility. |
| Ports and non-loopback IP literals in the external rule | Looser than the web's own rule: devices on the local network could be opened. |
| One open per second as the throttle | It drops quick clicks on different links, yet still allows a steady stream. |

## Consequences

- Nothing new is web-callable: the capability, the generated permissions and the shell's command list are unchanged. The native check's list of refused commands grows: the window's show, size, position and focus, creating a web view window, and the opener and window-state plugins' commands.
- A test holds the window's background, `index.html`'s theme colour and the web's token and theme colour equal (`apps/desktop/src/platform/shell-config.test.ts`).
- The Windows-only code (the opener, bringing a window forward) uses windows-sys 0.61, already in `Cargo.lock` through the updater. On Linux it is type-checked by clippy for `x86_64-pc-windows-gnu`, never run.

**Recorded limits:**

- **Same-user automation.** A process running as the same user can still attach to the web view: tauri-runtime-wry honours `TAURI_WEBVIEW_AUTOMATION` in release builds (the native check drives the shell through it), and WebView2 reads `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`. Such a process could read the user's Credential Manager entry anyway.
- **Unparseable URLs.** A navigation to a URL the runtime cannot parse never reaches the handler and is allowed (tauri-runtime-wry). WebView2 and WebKitGTK hand over serialised URLs. A new window with an unparseable URL is denied. The router and its link listeners never start such a navigation: whatever they are given that is not one of the app's own pages becomes a new-window request, or keeps the browser's default (`apps/desktop/e2e/links.spec.ts` fails if either sends the window itself anywhere else).
- **Frames on Linux.** WebKitGTK routes frame navigations through the same handler, with no frame information. The content security policy's `frame-src 'none'` refuses an https frame before the handler is asked: the native check finds the policy's report, and the opener is not asked. Because the app's own srcdoc frames need `about:srcdoc` allowed there, the app's own code could also send the window itself to an empty `about:srcdoc` page on Linux (a native probe saw the window go blank); the page policy runs no injected script. WebView2 sends only the main frame's navigations, and Linux is not a target.
- **Two Windows sessions of one user.** The lock is per user and `FindWindowW` per session, so a launch in the second session exits after 5 s. A first instance that hangs without a window blocks new launches until it is ended.

## Evidence

The work lands in steps on the phase's branch. How far each part is verified, in `docs/2.0/PLAN.md` §1's levels:

- **The window's configuration, the window built in setup and shown by the first page load, the first frame, the developer tools: tested locally.**
  - `cargo test`: the configuration (`tests/config.rs`), the show-once rule under a race, the show rule, and the app's origins.
  - The desktop's unit tests (`shell-config.test.ts`) and its browser tests: the first frame shows while the database opens, and the app's first render replaces it.
  - The native check on WebKitGTK, under Xvfb. The window, hidden until then, is shown 0.48–0.98 s into the process's life over four runs, well before the fallback; the origin is exactly `tauri://localhost`; the native title stays "UNIIVERSE" while the page's title changes; 17 commands are refused.
  - Each new check fails against a build with its behaviour changed. Without the page-load show, the window appeared only at the fallback, after 5.2 s. With a handler that copies the page's title to the window, the native title followed the page's. With the window's show, size, position and focus and the web view's window creation granted, those five commands answered.
  - Not run on Windows: the hidden start under WebView2, the dark title bar and the absence of developer tools in the release build wait for decision D5.
- **The navigation policy and the opener: tested locally, except the Windows opener.**
  - `cargo test`: the three kinds over the Windows, Linux and development origin sets, each refusal by name (the IPC and the image scheme in both their forms among them), the 2048-byte limit, punycode, a new window always denied, the throttle with given instants, and the shared fixture's rows with both builds' origins. The desktop's unit tests hold the fixture's rows against the web's own `checkResourceUrl`. A source test holds that the shell's one print, a development build's note, carries no address.
  - The native check on WebKitGTK, through the release build's handlers: an https address the page goes to, and a link that asks for a new window (a real click), reach the stand-in opener exactly once, and the page stays, in one window; `file:`, `mailto:`, `data:`, `ms-settings:`, `about:blank`, Tauri's IPC and image addresses in both their forms, http addresses (the check's own server among them), an IP address and `localhost.` leave the page where it is, send nothing to the opener and no request to the server; six addresses 100 ms apart open five, and ten seconds later the same address twice opens once; an https frame is refused by the policy's `frame-src` before the shell is asked; a srcdoc frame loads.
  - Each check fails against a build with its behaviour changed. Without the policy (step 1's build), the page left for ten of the 13 refused addresses, all four of Tauri's own among them, the check's own server saw a request, and nothing reached the opener. With `about:srcdoc` refused, as first designed, the srcdoc frame stayed empty. With the throttle bypassed and new windows allowed, six of six addresses opened, the same address twice opened twice, and the link opened a second window. Each of 25 changes to the rules, the throttle, the opener and the window's wiring fails `cargo test`, and each of seven changes to the fixture fails the desktop's unit test.
  - Type-checked only: the Windows opener (COM initialised on its own thread, then `ShellExecuteW`), by clippy for `x86_64-pc-windows-gnu`. WebView2's NavigationStarting and NewWindowRequested, and the exact origin `https://tauri.localhost`, wait for decision D5.
- **One instance: tested locally, except bringing the window forward on Windows.**
  - `cargo test`: the lock (a second acquire finds the first instance running; the lock is free once its holder lets go, and its file stays; a file where the folder should be leaves it unavailable); the wait, on a simulated clock (the lock taken at the poll after the first instance exits, and before anything is brought forward; the exit once the window comes forward; the exit at the 5 s deadline after 51 polls, the first instance keeping its lock); the launch's decision in each case; the bring-forward rule (a hidden window is left for the next poll, a minimised one restored first); and the class, the running identifier, another for a `.test` identifier. The configuration's tests hold that the shell gives the window that class once `from_config` has applied the configuration, which names none; that the one-instance step comes before anything is built; and that only `src/instance.rs` finds or raises a window, through a function that looks for the app's own class alone, with no focus call anywhere.
  - The native check on WebKitGTK, through the release build: a second launch with the WebDriver session's data folder, while the session's app runs, exits with 0 after its 5 s wait (5.1 to 5.3 s over four runs), with one process of the app before and after, and the first instance still answers. A second launch made while the first instance exits has no window while the first runs; once the first is ended, 2.6 s into the second's life, the second takes the lock, shows its window at 3.1 s and still runs when its wait would have ended. All 26 checks passed.
  - Each check fails against a build with its behaviour changed. With a second launch that does not exit once its wait is over, the second-launch check found it still running at 8 s. With the lock not retried, the reopened app never showed a window and exited with 0 at its deadline; the check's later sessions, on the same data folder, still passed with that build, so they do not go through the retry and are no evidence for it. Each of 26 changes to the lock, the wait, the launch's decision, the bring-forward rule, the class, the window's wiring and the rule that nothing else raises a window fails `cargo test`.
  - Type-checked only: bringing the window forward on Windows (`FindWindowW`, `IsWindowVisible`, `IsIconic`, `ShowWindowAsync`, `SetForegroundWindow`) and its Windows unit tests, by clippy for `x86_64-pc-windows-gnu`. Those tests make hidden windows of classes of their own and never show, raise or focus one: `FindWindowW` finds a hidden window by its class and leaves it hidden, finds nothing for a class without a window, and finds the release and test classes' windows each by its own class alone. They and the native check's second launch, which on Windows is to exit before its 5 s wait ends (the first window found by its class), wait for decision D5's Windows job. The foreground itself (focus or a flashing taskbar button, a minimised window restored, over a full-screen game) needs real hardware.
- **The size and position: tested locally on Linux, except what only Windows can show.**
  - `cargo test`: reading the file (refused: garbage, over 4096 bytes, an unknown, missing or repeated field, another version, NaN and infinity, Windows' minimised position, numbers out of range; a size below the minimum raised; a valid file read; a regular file only, a pipe in its place never opened); the atomic write (read back with no temporary file left, a damaged file replaced whole, the folder made, a failed write leaving nothing behind, nothing written that the reading would refuse, the file replaced while another handle reads it); the placement in the design's twelve cases, with the title strip's reach at its limits on a 100% and a 150% monitor and the default fitting only with room for its frame; the snapshot rules (a minimised window ignored, a maximised one keeping the last normal bounds, a normal one giving its bounds); the recorder (nothing recorded before the first show, a show before the placement still recording from it, nothing without a data folder); and a burst of changes written once, with an injected quiet. The configuration's tests hold the wiring: the window placed once it is built and before the fallback's thread starts, recording started by both paths that show it, the main window's events, and the save before `download_and_install`.
  - The native check on WebKitGTK, under Xvfb without a window manager, through the release build: a seeded file opens the window at (100, 80), 1000×700; a damaged file at the default 1440×900, centred at (240, 90); a window saved at x −5000 centred at (460, 190). Moved and resized through WebDriver to (300, 200), 1100×760, the window is in the file 508–517 ms later over six runs, and the next launch opens there: the X server, WebDriver and the page agree. All 28 checks passed in each run. The save at close is held by the handler's source test and the recorder's tests alone: WebKitWebDriver ends the app without closing its window, and Xvfb has no window manager to close it.
  - Each new check fails against a build with its behaviour changed. With the placement not applied, the saved and off-screen windows opened at the default, centred, and so did the next launch after a move. With the writer never woken, the move was not in the file after 3 s. Each of 72 changes to the reading, the write, the placement, the snapshot rules, the recorder, the quiet and the wiring fails `cargo test`.
  - Type-checked only, by clippy for `x86_64-pc-windows-gnu`: the Windows unit tests, with hidden windows of their own that are never shown. A hidden window reports its frame (its outer rectangle less its client area, as `AdjustWindowRectEx` gives it), and it is placed left of the primary monitor, at a negative x, without being shown. They and the file replaced on NTFS while another handle reads it wait for decision D5's Windows job. The native check's two window-state checks are skipped on Windows: the data folder there is the member's own, and the expected placements are an X display's without a window manager. The save before an update's installer starts is held by a source test; that it lands before the process exits needs a real update on Windows. Real hardware only: several monitors and mixed scales (the hidden window moved to a monitor of another scale before its size is set), a maximised window restored on its own monitor, snapping, and a file held open by another program without delete sharing.
- **The router's failure paths and caught errors: tested locally, in Chromium against the desktop's test build; not yet in the shell.**
  - The desktop's unit tests. The preparation (`src/router/prepare.test.ts`, 14 tests): each failure recorded with its file and its cause, and the preparation never failing for it; a failed loading, error or not-found module logged once by its file, and one that throws while rendered ahead logged and left out; the built-in not-found page in place of a failed one; a failure never kept, the module imported again until it loads, and a loaded one never again; a preparation that throws becoming a render of its failure. The renders (`app.test.ts`, 8), on the trees the router builds: a failed page's stand-in inside its layouts and the error page nearest above it; a failed layout's in the layout's place, for the error page of the level above, and the layout itself at the next render; a level with no layout file told from a failed one; a failed loading or error module taking away only its own fallback or error page; the built-in not-found page inside the root layout; and the first page prepared with its failure, never failing the start. The caught errors (`boundaries.test.ts`, 6): the three lines, nothing for the signals, nothing logged by the boundaries themselves. The start (`src/platform/start.test.ts`): the root's `onCaughtError` is `reportCaught`.
  - The browser tests (`e2e/router-errors.spec.ts`), on the test build's real chunks. Which page fails is read from the build report, never assumed, and the test fails if no page can:
    - With every script refused after Team Hub, the first page on the list whose chunk Team Hub did not load (`/privacy` in today's build, with no error page above it) shows the last resort at its own address: one line, `[desktop] unhandled render error:` with its file, nothing unhandled, no document loaded. Back returns to Team Hub, and once scripts load again, Forward renders the page.
    - A first page whose chunk the start does not need (`/players`), with that chunk refused, shows the last resort in place: the app starts, and "UNIIVERSE could not start" never shows. The chunk also holds `(app)`'s layout, loading and error pages and the not-found page, so the layout's stand-in is what throws: its line, and one `[desktop] module failed to load:` line for each of the four other files. Once the chunk can be read, the next navigation to the address renders the page.
    - Redirects and pages that are not found (the member at `/admin`, an unknown address, `/`, an unknown player) log nothing.
    - In the read-only sweep (`e2e/read-paths.spec.ts`), Admin → Data's refusal for the administrator is one line, `[desktop] page error:`, from Admin Mode's error page.
    - These passed in Chromium's full browser and in its headless shell, which the CI jobs run.
  - In today's chunks every page below an error page shares a chunk with it (`(app)`'s 23 pages with `(app)/error.tsx`, `(admin)`'s 15 with `(admin)/error.tsx`), so in the browser a page that fails to load always lands on the last resort. Where one lands below an error page that still loads is held by `app.test.ts`; an error page catching a page that throws, by the sweep.
  - Each check fails against a build with its behaviour changed. With a failed import kept, three unit tests and both failure browser tests failed: the page never rendered once its file could be read. With a failed layout's stand-in kept with the layouts' renders, `app.test.ts` and the first-page browser test. With the first page's preparation rethrowing a module's failure, `app.test.ts` and the first-page browser test (the last resort never showed); with it rejecting when the preparation itself throws, `app.test.ts`. With the root's `onCaughtError` removed, `start.test.ts`, the three browser tests and the administrator's sweep; with `reportCaught` saying nothing, `boundaries.test.ts`. With the signals reported, `boundaries.test.ts` and the control-flow browser test (five lines); with the error pages' boundary logging as well, `boundaries.test.ts` and the administrator's sweep (two lines). With a failed page's stand-in placed outside its layouts and boundaries, a failed loading or error module not logged, or no built-in not-found page, two or three unit tests each; these were not run against the browser tests.
  - Not run in the shell: WebKitGTK's and WebView2's handling of a failed import and of its retry, and the native check's router check, which waits for the test shell (step 7j).
- **The router's in-app new-window links, and the addresses it is asked to open: tested locally, in Chromium against the desktop's test build; not yet in the shell.**
  - The desktop's unit tests (`src/router/link-target.test.ts`, 10): a link to one of the app's pages that asks for a new window, by its target, Ctrl, Meta, Shift or the middle button, opens in place on both shells' origins, with its query and fragment, resolved against the page's address; a plain click, `_self`, a click another handler took, Alt, a download link, other buttons, and no link or no address are left alone; 15 addresses elsewhere under five kinds of click, and on each shell's origin another host, port or scheme, credentials, the app's own `blob:` and `data:`, are never taken.
  - The browser tests (`e2e/links.spec.ts`):
    - Admin Mode's three links that ask for a new window (Branding's public page, People's Player Mode profile, and the previews' full size, a raw anchor) open their page in the window, and so does Team's Players tab under Ctrl, Meta, Shift and the middle button: no new window, nothing loaded in the window.
    - The router, asked by `push` and by `replace` to open 14 addresses elsewhere (another host by https, by http, protocol-relative and with backslashes; https on the app's host; another port; credentials; the app's own `blob:`; `data:`, `javascript:`, `mailto:`, `about:blank`, `file:`), calls `window.open(url, "_blank", "noopener,noreferrer")` once for each; three addresses no parser accepts throw a `TypeError` before anything opens. The window's address, history and render stay: no document is requested for it, it goes to no address outside the app, and no script address runs in it.
    - Nine links elsewhere (`target=_blank`, Ctrl, Shift, the middle button; another host or port; the app's own `blob:`) keep the browser's default: not prevented, the window's address and render unchanged, nothing loaded in it, and in Chromium one new window for each click (a popup for a target, a tab with no opener for Ctrl, Shift and the middle button), which the test closes.
    - These passed in Chromium's full browser and in its headless shell, which the CI jobs run.
  - Each check fails against a build with its behaviour changed. With the listeners taking a link to another origin, two unit tests and the listeners' browser test (its default prevented). With the app's own pages compared without the scheme, three unit tests and the router's browser test (`pushState` threw for https on the app's host); without the credentials, two unit tests. With the router sending another address to the window itself, the router's browser test (the window navigated away); with its check as it was before this step, the origin alone, the same test (an address with credentials on the app's origin went to `pushState`, which threw). Without the auxclick listener, the modifier browser test (the middle button's page never opened in the window). With the listeners opening the page in place but keeping the browser's default as well, three of the four browser tests: Admin Mode's links opened new windows, the modifier test found the router's test hook gone from the window, and the listeners' test saw a link to the app's own page left unprevented.
  - Not run in the shell: WebKitGTK's and WebView2's click and auxclick events on these links (whether the listener cancels the middle button's default there), and the native check's links check, which waits for the test shell (step 7j). The recorded limit on unparseable URLs stands.
