# Phase 8, desktop side: sign-in and the session (final design)

11 Dec 2026. This revises the judged design ("Scores and synthesis": Design 2 as the base, with grafts from Design 1 and corrections C1-C9). It folds in the skeptic's findings P8D-01 to P8D-11, each checked against the code (section 9).

**Basis.**
- Everything was read only. I edited, built and tested nothing in any `/home/user/uniiverse-*` worktree. I read with `git show` and `git grep` in `/home/user/uniiverse-p7`, and read crate sources under `~/.cargo/registry`.
- One command ran, outside the worktrees: `cargo tree --offline --locked -e features -i reqwest --target x86_64-pc-windows-msvc`, on a scratch copy of the images lane's `Cargo.toml` and `Cargo.lock`.
- Vendor page: Microsoft Learn, "WebView2 Win32 C++ ICoreWebView2Settings4" (page updated 2026-11-22), read 2026-12-11.
- Lane heads. Paths are at these heads unless another lane is named.

| Lane | Branch | Head |
|---|---|---|
| foundation | `2.0/phase-7-desktop-foundation` | 74a4a02 |
| release | `2.0/phase-7-release-build` | 2c9aa8f |
| window | `2.0/phase-7-window-shell` | 34ed17c |
| images | `2.0/phase-7-images` | c2274a8 |
| settings | `2.0/phase-7-settings` | 6bfbba5 |
| local copy | `2.0/phase-7-local-copy` | df644db |
| windows-ci | `2.0/phase-7-windows-ci` | 054077f |
| register | `2.0/phase-7-decision-register` | 6f31d0b |

- Nothing here is verified at any level of PLAN §1. Each level in section 5 is the level a step reaches once its tests pass where stated.
- Memory was not used, and nothing here comes from it.

---

## 1. Scope

**In this design:**
- **The native session:**
  - the credential record;
  - one credential thread;
  - the four session commands;
  - the HTTP client (proxy, timeouts, version);
  - the navigation backstop;
  - autofill off.
- **The page:**
  - the start decision;
  - the wipe;
  - the router gate;
  - the sign-in seam;
  - sign-out;
  - refresh and expiry while the app is open;
  - temporary passwords and unfinished setup;
  - the signed-out name (Q2).
- **D4 where it touches the session** (ADR 0019:45-51):
  - #1: the gate in the start, its marker and its tests. The text is local-protection.md's.
  - #2: autofill off.
  - #4: the age rule, decided natively.
  - #5: the Windows test of what sign-out leaves.
- **ADR 0006:33's refused-account deletion,** using one new server answer (3.18).
- **The native check:** its two modes, and the edits each step needs to keep it green.

**Elsewhere:**
- **server.md:** the endpoints, the bearer guard, the migration and the throttle.
- **local-protection.md:**
  - D4 #1's wording and the install instructions;
  - D4 #3, which takes `players.notes` out of the copy. That is a catalogue change: `src/sync/catalogue.ts:85-92` replicates `players` without omitting `notes`, and the catalogue already has the `ownerOnly` mechanism at `:56`.
- **PLAN-phase8.md:** the merged plan. `/home/user/p7-designs/ORCHESTRATION.md:155-156` names the four phase 8 files.
- **Later phases:**
  - the sync (phase 9);
  - the outbox (phase 12);
  - D3-a's redirect download (phase 16);
  - the name as a build setting (Q4, phase 16).

**Decisions applied:**
- ADR 0006, with D1 = option A: 24 hours from sign-in, absolute (ADR 0019:18-25).
- ADR 0002: no new command, no broad grant.
- D4 (ADR 0019:27-59).
- D3-a (:61-69).
- Q2 (:91-93), Q3 (:95-105), Q4 (:107-109).
- AW3 (:123-125).
- ADR 0012: the action call.
- ADR 0013: one platform flag, the server's facts, the seams.

---

## 2. What exists today

### 2.1 Native shell (images c2274a8 unless noted)

**Commands and state.**
- `capabilities/main.json` grants exactly six commands: session_status, sign_in, sign_out, server_request, update_check and update_install.
- `commands.rs:21-24` defines `Shell { server: Result<ServerClient, String>, pending_update: Mutex<Option<Update>> }`. `Shell::server()` maps every failure to `Error::Origin` (`:26-31`), so a credential-store failure at start reads as "origin".
- `session_status` (`:42-50`) is synchronous and answers `{signedIn, server, updates}`.
- `sign_in` (`:60-75`) calls `images.signed_in(server.image_session())` after a 200. `sign_out` (`:79-91`) always calls `images.signed_out`. These are the only two callers of the images hooks.
- `update_check` (`:103-114`) reads `token_for_updates()`, awaits the check, then stores the result in `pending_update`. `update_install` (`:116-133`) takes it, saves the window state, then calls `download_and_install`.

**Server client (`server.rs`).**
- Path prefixes: `/api/desktop/` (`:44`) and `/api/desktop/actions/` (`:46`).
- Timeouts:
  - `REQUEST_TIMEOUT` 60 s (`:48`);
  - `ACTION_TIMEOUT` 310 s (`:52`);
  - image 30 s and branding 120 s (`:55-58`).
- `session_key` is `SHA-256("uniiverse-image-session", NUL, token)`, shown as 32 hex characters (`:65-67`).
- `endpoint(origin, path)` (`:142-163`):
  - it splits off the query (`:144`);
  - it allows letters, digits and `-_.~%=&+,` in the query (`:152-154`);
  - it checks only the joined URL's origin and prefix (`:159`).
- `ServerClient::new(origin, tokens)` (`:179-194`). The release lane has `new(origin, tokens, version)` with `format!("UNIIVERSE-Desktop/{version}")`.
- `token_for_updates` (`:205-207`) and `image_session` (`:211-213`) read the store directly.
- `fetch_member_image` never deletes the token (`:219-237`).
- `sign_in` strips `token` from the body and stores it (`:248-272`). `sign_out` is at `:275-282`.
- `request()` (`:285-312`) **deletes the stored token on any 401** (`:303-306`), including a late 401 for a token that has since been replaced.

**Credential store and updates.**
- `secure.rs`:
  - service `UNIIVERSE` (`:12`);
  - user `desktop-session@{host}` (`:33`);
  - `get_password`/`set_password` (`:57-69`), which store UTF-16LE (windows-native-keyring-store 1.1.0 `cred.rs:82-89`);
  - delete (`:71-76`);
  - the Windows store with `persistence: Local` (`:80-92`); keyutils on Linux (`:93-99`).
- `updates.rs`:
  - the check needs the session token, "so only signed-in members see an update" (`:10-12`);
  - the endpoint is `/api/desktop/update/{{target}}/{{arch}}/{{current_version}}` (`:52-57`);
  - the bearer is added only when a token exists (`:73-77`).

**Images.**
- `images/mod.rs`:
  - `signed_in(Option<String>, cache_dir)` moves every other session's picture folder to trash (`:366-386`);
  - `signed_out` moves them all (`:388-400`);
  - both go through `change_partition`, which empties trash in the background (`:402-422`).
- `images/store.rs`:
  - `pub fn empty_trash` (`:353`);
  - the first-use scan empties tmp and trash (`:557-558`) but **keeps 32-hex session folders** (`:567-569`); its test is at `:1053-1065`.

**Build and configuration.**
- `Cargo.toml`:
  - reqwest with `default-features = false, features = ["rustls-no-provider","json"]` (`:27`);
  - tokio `rt`, `sync`, `time` (`:37`).
- `tauri.conf.json`:
  - identifier `app.uniiverse.desktop` (`:5`);
  - `useHttpsScheme: true` (`:28`), so the page's origin is a secure context.
- Release `lib.rs`:
  - `SERVER_ORIGIN` defaults to `http://127.0.0.1:3000` (`:16-19`);
  - `server_client(version)` builds the client (`:21-26`);
  - `run()` holds `context` before the builder (`:28-31`).
- The test files are `tests/config.rs`, `server_client.rs`, `updater_signature.rs` and `windows_store.rs` (one test today), plus `images.rs`.

**Window lane (34ed17c).**
- `instance.rs`:
  - `Acquired::Unavailable` means "no folder for it, or a file system without locks". The app then starts anyway, and "two instances are then possible" (`:48-51`, `:57-73`);
  - `launch` maps it to `Launch::Continue(None)` (`:151-165`).
- `window.rs:36-54` manages the lock only for `Continue(Some(lock))`.
- `links.rs`:
  - `Kind {App, External, Refuse}` (`:109-116`);
  - `classify` returns `App` for every app-origin path, `/api/*` included (`:136-145`);
  - `Policy::navigation` (`:224-229`) and `new_window` (`:234-239`).

**Windows-ci lane (054077f).**
- `links.rs:283-298` adds `answers_document_request`. On Windows, any document request whose `classify` is not `App` gets the shell's own empty 403, because WebView2 can send a navigation's GET before NavigationStarting is answered (Windows run 48666020174).

### 2.2 Page (release 2c9aa8f unless noted)

**`platform/native.ts` (unchanged since the foundation).**
- `KINDS` (`:40`): origin, path, method, signedOut, credentialStore, unreachable, noAnswer, badResponse, tooLarge, update, refused, unavailable.
- `sessionStatus()` (`:120-122`), `signIn(username, password)` (`:124-127`) and `signOut()` (`:129-133`).
- `serverRequest` (`:135-147`) reports signed out on kind `signedOut`, and also on **any** 401 (`:145`).

**The start.**
- `platform/start.ts` opens the database first (`:23-28`), then sets the session and facts (`:31-33`).
- `platform/start-inputs.ts` has `session: async () => null` and `serverFacts: () => null`. The test flavor swaps it for `src/testing/start-inputs.ts` (`:12-14`).

**Source-scan rules.**
- `start-inputs.test.ts`:
  - the keys are exactly openDatabase, serverFacts and session (`:42`);
  - start.ts and start-inputs.ts make no page reads (`:47-49`);
  - start-inputs value-imports only `./local-db` (`:51-54`);
  - only `router/` and `shims/next-link.tsx` read the address (`:110-123`);
  - only `platform/start.ts` calls `setDesktopSession` and `setServerFacts` (`:133-143`).
- `build/source-scan.ts` lists the page globals (`:45`), the document address (`:47`) and the address readers (`:80`, `:102-117`).

**Session state.** `platform/session-state.ts` has `setDesktopSession` (`:39-42`), and `currentSessionToken` returns null (`:83-85`).

**Server facts (settings).**
- `platform/server-facts.ts:16-19` gives the facts contract: "a new field is optional, and a field a desktop does not know is ignored".
- `readServerFacts` keeps riotConfigured and publicRiotData (booleans), a `timeZone` of the ZONE shape up to 64 characters, and a `defaultRiotPlatform` that passes `isRiotPlatform` (`:46-47`, `:55-67`).

**Action call and seams (settings).**
- `platform/server-actions.ts`:
  - a 401 maps to `fail("signed-out")` (`:177`);
  - a 426 with "outdated" maps to `fail("outdated")` (`:183`);
  - a redirect uses `router.push` (`:205-209`);
  - the action call is the only page caller of `serverRequest` (`:147`).
- `platform/website-address.ts:12` provides `websiteAddress()`.
- `build-constants.d.ts:10` declares only `__UNIIVERSE_SERVER_ORIGIN__`, and `vite.config.ts:200` defines it.

**Router (window 34ed17c, `router/app.tsx`).**
- `navigate` sends an address outside the app to `window.open(url, "_blank", "noopener,noreferrer")` (`:196-209`).
- `prepareInitial` is at `:268-271`.

**Local copy (df644db, 7n built).**
- `copy-files.ts`:
  - `Seal {format, copyId, createdAt, createdBy, pgMajor, app}`, with no account (`:47-60`);
  - the `incompatible` state carries only a reason and the copyId (`:92-96`);
  - `parseSeal` keeps known fields only (`:99-114`);
  - `currentCopy` throws `CopyStorageError` on any refusal other than NotFound (`:142-167`);
  - `BUSY_RETRY_DELAYS_MS` is `[500, 1000, 1500]` (`:191`);
  - `deleteCopy` removes the seal, then the directory, and leaves IndexedDB (phase 12's outbox) and localStorage (`:210-240`).
- `copy-lifecycle.ts`: `classify` (`:74-90`) and `openCopy(deps)` (`:214-331`).
- `db-connect.ts:26-58` terminates a worker only after a failed open.

### 2.3 Web code the desktop compiles (settings 6bfbba5)

**Proxy and version gate.**
- `src/proxy.ts`:
  - `desktopBearerShaped` requires the `s1.` prefix and at least 40 characters (`:27-30`);
  - the version gate answers 426 (`:59-61`);
  - `/api/desktop/*` without a bearer gets 401 when accounts are required (`:63-66`).
- `src/server/desktop/client-version.ts:119-123`: `DESKTOP_VERSION_EXEMPT` holds POST `/session`, POST `/session/end` and the update GET.
- `client-version.test.ts:205-234`:
  - in server.rs, the first `fn sign_in` and the first `fn sign_out` must use `.http.post(url)` and `endpoint(&self.origin, "…")`;
  - the User-Agent must match `.user_agent(concat!|format!("UNIIVERSE-Desktop/`;
  - the exempt list must be exactly those three requests.

**Sign-in.**
- `src/server/actions/auth.ts`, `loginAction`:
  - `claimAttempt` runs before the password check (`:72-73`);
  - empty fields are refused (`:75-78`);
  - a failure waits 400 ms, then calls `explainLoginFailure` (`:83-86`);
  - the target is `/welcome` for an unfinished account (`:90`).
- `src/server/repositories/users.ts`:
  - an inactive or missing user is checked against a stand-in hash and returns null (`:176-183`);
  - the real check is followed by the temporary-password expiry (`:185-187`).

**Sessions and guards.**
- `src/server/auth/permissions.ts`: the Session shape (`:6-34`) and 9 capabilities (`:57-67`).
- `src/server/auth/session-record.ts:18-20` defines `needsSetup`.
- `src/server/auth/guards.ts:30-35` refuses needs-setup sessions.

**Pages.**
- `src/app/login/page.tsx` (`:16-33`) and `login-form.tsx`:
  - `useActionState(loginAction)` (`:19`);
  - the hidden `next` field (`:49`);
  - the `/recover` link (`:92`).
- `src/components/auth/brand-frame.tsx:9-16` and `src/app/privacy/page.tsx:134-141` fall back to `NEUTRAL_NAME` "Team Hub" (`src/domain/branding.ts:64`) when the database refuses.
- `src/app/welcome/page.tsx`:
  - a sign-out form (`:29`);
  - the temporary-password step (`:36-43`);
  - the setup step reads the database (`:48`).
- The sign-out forms (`action="/api/auth/logout" method="post"`) are at:
  - `welcome/page.tsx:29`;
  - `account-menu.tsx:110`;
  - `mobile-nav.tsx:405`;
  - `settings/account-settings.tsx:69`.

**Desktop seams.**
- `src/lib/desktop-actions.ts`: `NOT_ON_DESKTOP` (`:170-186`), with loginAction at `:171`.
- `apps/desktop/build/server-actions.ts:154-167`: `stubModule`.

**Copy scope and storage.**
- `src/sync/catalogue.ts`:
  - the "signed-in" audience excludes unfinished accounts (`:24-26`);
  - `users.setup_progress` is omitted (`:100`).
- `src/components/device-storage.ts:4-8`: "On this device" lists, and Clear removes, exactly the web's own keys. 7n's recovery log is not among them.

### 2.4 Windows workflow and native check (windows-ci 054077f)

**The workflow (`.github/workflows/desktop.yml`).**
- It exists on no other branch: not on foundation, release, window, images, settings, local copy, register, `uniiverse-2.0` or `main`.
- Triggers: `pull_request` and `workflow_dispatch` only (`:49-70`); the header says "Never on a push or a schedule" (`:19-30`).
- A run by hand is a dispatch with the branch as ref. Through the API that is `POST repos/<owner>/<repo>/actions/workflows/desktop.yml/dispatches` with `ref=<branch>`, on a branch that contains the file.
- The Windows job:
  - runs on `windows-2025` (`:174`) with Node 24 (`:234`);
  - runs `cargo test --locked` (`:249-252`), the demo image (`:254-257`) and the e2e specs (`:263-267`);
  - builds with `tauri build --no-bundle` (`:268-271`) and makes the WebDriver build (`:274-278`);
  - runs the native check (`:347-352`).

**The native check (`apps/desktop/scripts/native-check.mjs`).**
- Its synthetic server is at `:496-521`:
  - token `synthetic-session-<uuid>`;
  - POST `/api/desktop/session` answers `{token, user:{username}}`;
  - it also answers `/session/end` and the echo, expire and redirect paths.
- On Windows, `launchEnvironment` sets `WEBVIEW2_USER_DATA_FOLDER` for each launch (`:154-158`). Under WebDriver, msedgedriver gives the web view its own profile (`:548-551`).
- Phase 7 assertions that phase 8 changes:

| Lines | What it asserts today |
|---|---|
| `:1172-1175` | `signedIn === false` |
| `:1210-1214` | the echo and the refusals |
| `:1225-1234` | sign_in with no attempt id, `signedIn`, `body.user.username` |
| `:1238-1244` | the GET and POST echo |
| `:1252` | a 401 forgets the token |
| `:1254-1260` | sign-out |
| `:1268-1290` | "/ goes to /public", with the empty copy opened while nobody is signed in |

### 2.5 Crates and vendor facts

**Credential store.**
- keyring-core 1.1.0: `set_secret` and `get_secret` (`lib.rs:434, 479`).
- windows-native-keyring-store 1.1.0:
  - a blob over 2,560 bytes is refused (`utils.rs:96-104`);
  - target names are built in `cred.rs:33-73`;
  - **thread warning** (`lib.rs:75-82`): operations on one entry from different threads are not reliably sequenced. The ten-thread test is ignored (`tests.rs:334`); the single hand-off test is not (`:318`).

**Updater.** tauri-plugin-updater 2.14.1:
- `pub struct Update` (`updater.rs:781-811`) has `pub download_url: Url` (`:794`) and `pub headers: HeaderMap` (`:806`);
- it is filled with `self.headers.clone()` (`:738`), and `download` clones those headers (`:837`).

**HTTP client and proxy.**
- reqwest 0.13.5:
  - `system-proxy = ["hyper-util/client-proxy-system"]` (`Cargo.toml:185`);
  - `rustls-no-provider` brings in rustls-platform-verifier (`:174-177`);
  - the system proxy is on by default (`async_impl/client.rs:310`, `:417-418`);
  - `proxy()` and `no_proxy()` turn it off (`:1423-1440`).
- hyper-util 0.1.21 (`client/proxy/matcher.rs`):
  - there is no loopback exemption (`:122-133`);
  - proxies are read from the environment first, then from the Windows registry (ProxyEnable, ProxyServer, ProxyOverride) only with the feature (`:228-249`, `:699-723`).
- **Measured** (the `cargo tree` above): reqwest's `system-proxy` is on for the Windows target only through tauri-plugin-updater's default `system-proxy` feature. So the "known item" is wrong for today's graph: the shell does use the system proxy, but only by an accident of feature unification. Phase 8 declares the feature and tests it.

**Tauri and wry.**
- `scripts/ipc-protocol.js:37-41, 59-68`: a failed custom-protocol fetch is sent again through postMessage, so a command can run twice.
- tauri 2.13.0 `webview/mod.rs:2540`: `clear_all_browsing_data` says "the data is not necessarily gone when this function returns".
- `generalAutofillEnabled` reaches WebView2 through:
  1. tauri-utils `config.rs:2788-2789` (default at `:2868`);
  2. tauri-runtime `webview.rs:483`;
  3. wry 0.58.2 `webview2/mod.rs:701`, `SetIsGeneralAutofillEnabled`. wry calls no password-autosave setter.

**WebView2** (Microsoft Learn, ICoreWebView2Settings4, updated 2026-11-22, read 2026-12-11):
- `IsGeneralAutofillEnabled` defaults to TRUE and "excludes password and credit card information".
- `IsPasswordAutosaveEnabled` defaults to FALSE. With it false, password data saved earlier is still offered.
- Both settings apply to the whole profile.

---

## 3. The design, by component

### 3.1 The session record (`src-tauri/src/session.rs`, new; `secure.rs` stores bytes)

**Credential name.**
- The service stays `UNIIVERSE`.
- The user is `desktop-session:<identifier>@<host>[:<port>]`:
  - the identifier is `context.config().identifier`, read in `lib.rs::run`;
  - the port appears only when explicit (`Url::port()`).
- So these never share a credential:
  - the release shell (`app.uniiverse.desktop`) and 7j's test shell (`app.uniiverse.desktop.test`);
  - a developer server on :3000 and the local-server check on :3299.
- The Windows target name is `<user>.UNIIVERSE`, with Local persistence as today.
- Phase 7's entries (`desktop-session@<host>`, UTF-16 tokens) exist only on development machines and are never read again.

**Bytes.**
- `set_secret` and `get_secret` replace `set_password` and `get_password`. The password functions store UTF-16LE and halve the room.
- The record is held to `MAX_RECORD_BYTES` = 2,400 before the store is called. Windows' own limit is 2,560.

**Two states.** Times are milliseconds on the device clock. The ended state holds no snapshot, no facts and no member text. It keeps the last token after an expiry, a clock rule or any 401 but `account-ended`, for as long as the ended record lasts: D4 #4 deletes the record at its retention, and a sign-in, a sign-out or a removal deletes it sooner (PLAN-phase8.md K3). A refresh 200 for another account keeps none. The token goes only to GET `/api/desktop/session`, the end check: once at each start, after a sign-in that did not succeed (at most once a minute, `END_CHECK_REFUSAL_GAP_MS`), and when the window regains focus (at most hourly, `END_CHECK_FOCUS_GAP_MS`); one at a time, and none in a process whose start failed to end the record. The shell acts only on `account-ended`. With the owner's "P8-R: a week", the token is dropped after `ENDED_CHECK_MS` (7 days) of hidden time.

```json
{"v":1,"state":"live","token":"<token>","userId":"<uuid>","signedInAt":0,"expiresAt":0,"lastSeen":0,
 "retentionDays":7,"snapshot":{"...":"the server's Session"},"facts":{"riotConfigured":true,"publicRiotData":false}}
{"v":1,"state":"ended","userId":"<uuid>","signedInAt":0,"endedAt":0,"lastSeen":0,"retentionDays":7,"token":"<the last token, for the end check>"}
```

**What a sign-in or refresh answer must satisfy.** Otherwise the answer is `badResponse`, nothing is stored, and a token that can be read is ended on the server, best effort.
- `ok === true`.
- The token (sign-in only) is 40 to 512 characters of `[A-Za-z0-9._~+/=-]`. The minimum is the proxy's (`proxy.ts:27-30`); the prefix stays the server's choice.
- `session` is a JSON object whose `userId` is a UUID. That becomes the record's `userId`.
- `expiresAt` and `serverNow` are integers with `0 < expiresAt − serverNow ≤ MAX_LIFETIME_MS`.

**What is never a reason to refuse (P8D-01).**
- Unknown fields anywhere in the answer.
- `facts`: kept only as `FACT_FIELDS`, in the shapes below. An unknown field is dropped, and so is a known field of the wrong shape. The page then reads it as "not said" (`server-facts.ts:9-14`).
- `changeLogRetentionDays`: an optional field at the top level, not inside `facts`. It is kept when it is an integer from 1 to 365; otherwise `DEFAULT_RETENTION_DAYS` (7) applies.
- The snapshot's size: it is stored when the encoded record fits in `MAX_RECORD_BYTES`. If it does not fit, it is stored as `null` and the sign-in still succeeds. A start with no stored snapshot refreshes online first (3.9).

| Fact | Kept when (the page applies its own stricter rule afterwards) |
|---|---|
| `riotConfigured` | a boolean |
| `publicRiotData` | a boolean |
| `timeZone` | a string of at most 64 characters from `[A-Za-z0-9_+/:-]` (the page applies ZONE) |
| `defaultRiotPlatform` | a string of at most 16 characters from `[A-Za-z0-9]` (the page applies `isRiotPlatform`) |

**Budget.**
- Without the snapshot, a record with a 512-character token and the largest facts is about 1,000 bytes. That leaves at least 1,400 bytes for the snapshot.
- `SNAPSHOT_BUDGET_BYTES` = 1,300 is the server's promise (3.18, item 8). The Rust test holds that a record with the largest token, the largest facts and a 1,300-byte snapshot fits.

```rust
pub const RECORD_VERSION: u64 = 1;
pub const MAX_RECORD_BYTES: usize = 2_400;          // Windows refuses above 2,560 (utils.rs:96-104)
pub const SNAPSHOT_BUDGET_BYTES: usize = 1_300;     // the server's test holds the largest Session under it
pub const CLOCK_TOLERANCE_MS: i64 = 300_000;
pub const MAX_LIFETIME_MS: i64 = 24 * 3_600_000 + CLOCK_TOLERANCE_MS; // D1: 24 h absolute
pub const LAST_SEEN_STEP_MS: i64 = 300_000;
pub const DEFAULT_RETENTION_DAYS: u32 = 7;
pub const END_CHECK_REFUSAL_GAP_MS: i64 = 60_000;     // at most one end check a minute after refused sign-ins (PLAN-phase8.md K3)
pub const END_CHECK_FOCUS_GAP_MS: i64 = 3_600_000;    // at most one end check an hour on focus
pub const ENDED_CHECK_MS: i64 = 7 * 24 * 3_600_000; // only with "P8-R: a week": the server's ENDED_SESSION_KEEP_MS
pub const FACT_FIELDS: [&str; 4] = ["riotConfigured", "publicRiotData", "timeZone", "defaultRiotPlatform"];

pub struct Token(String);   // no Serialize, no Display; Debug prints "Token(..)"
pub enum Record { Live(Live), Ended(Ended) }
pub struct Live  { pub token: Token, pub user_id: String, pub signed_in_at: i64, pub expires_at: i64, pub last_seen: i64,
                   pub retention_days: u32, pub snapshot: Option<serde_json::Value>, pub facts: Facts }
pub struct Ended { pub user_id: String, pub signed_in_at: i64, pub ended_at: i64, pub last_seen: i64, pub retention_days: u32,
                   pub token: Option<Token> }   // the end check's token (PLAN-phase8.md K3)
pub struct Facts { /* the four FACT_FIELDS, each optional; serialised with only those present */ }
pub enum Decoded { Record(Record), Newer, Garbage }
pub fn decode(bytes: &[u8]) -> Decoded;               // "v" above RECORD_VERSION: Newer; any other failure: Garbage
pub fn encode(record: &Record) -> Result<Vec<u8>>;    // above MAX_RECORD_BYTES: Error::TooLarge
pub fn fit(live: Live) -> Live;                       // drops the snapshot if the record would not fit
pub fn reduce_facts(raw: Option<&serde_json::Value>) -> Facts;
pub fn retention_days(raw: Option<&serde_json::Value>) -> u32;
pub fn device_expiry(device_now: i64, server_now: i64, server_expires: i64) -> Result<i64>;
pub fn on_status(record: Record, now: i64) -> (Option<Record>, Change); // the clock rules of 3.3; pure
```

There is no zeroize dependency. The property that matters is that the token is never serialised towards the page or logged, and the newtype provides it. reqwest, serde and the IPC keep their own copies anyway.

### 3.2 One credential thread, compare before delete (`Sessions`, in `session.rs`)

**The thread.**
- `Sessions` owns the `SessionStore` on one thread, `std::thread::Builder::new().name("credentials")`.
- Callers send jobs over `std::sync::mpsc` and await a `tokio::sync::oneshot` (tokio `sync` is a dependency, `Cargo.toml:37`).
- The reason is the store's thread warning (2.5).
- Each operation is one job, so read, compare and write are atomic. No lock is held across a network request.

```rust
impl Sessions {
    pub fn start(store: SessionStore) -> Sessions;
    pub async fn load(&self, now: i64) -> Result<Loaded>;                         // applies on_status; writes when it changed
    pub async fn live_token(&self, now: i64) -> Result<Option<(Token, String)>>;  // (token, userId) while live and unexpired
    pub async fn replace(&self, live: Live) -> Result<Option<Token>>;             // returns the previous live token
    pub async fn forget_if(&self, sent: &Token, now: i64) -> Result<bool>;        // live with that token: becomes Ended, keeping it
    pub async fn update_if(&self, sent: &Token, f: impl FnOnce(&mut Live) + Send + 'static) -> Result<bool>;
    pub async fn take(&self) -> Result<Option<Record>>;                           // deletes whatever is stored, Newer and Garbage too
    pub async fn ended_token(&self, now: i64) -> Result<Option<Token>>;          // an ended record's token, while it lasts (PLAN-phase8.md K3)
    pub async fn holds(&self, sent: &Token) -> Result<bool>;                      // live, or ended, with that token
}
pub enum Found { None, Live(LiveView), Ended(EndedView), Newer }  // views carry no token
pub struct Loaded { pub found: Found, pub left_live: bool }       // left_live: this call moved the record out of live
```

**What the store answers, and what follows.**

| Store answer | Outcome |
|---|---|
| `NoEntry` | `Found::None` |
| Any other store error | `Error::CredentialStore`. Nothing is deleted (7n's I4). |
| A record with a higher `v` | `Found::Newer`. Nothing is deleted (P8D-10). |
| Garbage, including a UTF-16 blob under the new name | The entry is deleted and `Found::None` is returned. This fails closed: the page then wipes. |

`take` reads, then deletes. If the deletion fails after a read, the error still carries the token it read, so `sign_out` can end the session on the server.

**One process per credential (P8D-08).**
- `Shell::sessions(&app)` returns `Error::CredentialStore` when `app.try_state::<instance::InstanceLock>()` is None. Every job checks this, the image session included.
- When does a process have no lock? A second launch while the lock is held exits, or waits for it (`instance.rs:151-165`). A process runs without the lock only after `Acquired::Unavailable`: no folder, or a file system without locks. On such a system the copy's second opener fails as well (`instance.rs:48-51`).
- Refusing in that case removes the cross-process race. Without it, one process's `update_if` could write back a record that another process's `take` had just deleted.

### 3.3 The device clock

**Expiry.**
- The device expiry is the device's time at the 200, plus (server `expiresAt` − `serverNow`).
  - A constant offset between the two clocks cannot move it.
  - The server cannot grant more than D1 allows.
- A refresh takes `min(stored, new)`, so it never extends a session.
- One tolerance of 5 minutes absorbs NTP steps.

**Transitions.** Each move out of live clears the pending update (3.4) and moves members' pictures to trash. Each move into live does the same clear and keeps only the new session's pictures.

| Event | Live record | Ended record | None or Newer |
|---|---|---|---|
| Status: `now ≥ expiresAt` | Ended: `endedAt = expiresAt`, `lastSeen = now`; the token is kept | – | – |
| Status: `now < signedInAt − 5 min`, or `now < lastSeen − 5 min` (clock moved back) | Ended: `endedAt = now`, `lastSeen = now` (fail closed; the copy stays, hidden); the token is kept | – | – |
| Status: `now < lastSeen − 5 min` (clock moved back) | – | `endedAt −= (lastSeen − now)`, `lastSeen = now`: the time observed hidden is kept, and nothing is deleted (P8D-10) | – |
| Status, after the line above: `now − endedAt ≥ retentionDays` | – | **Deleted** (D4 #4); the page then sees none and wipes | – |
| Status, after the line above, only with "P8-R: a week": `now − endedAt ≥ ENDED_CHECK_MS` | – | the token is dropped | – |
| Status, still live or ended, `now − lastSeen ≥ 5 min` | `lastSeen = now` (a failure is ignored; only its kind is logged) | `lastSeen = now` | – |
| 401 `account-ended` (refresh, action call or end check), and the record holds the token sent | **Deleted** with the member's folder, as at sign-out (PLAN-phase8.md K3) | **Deleted**, likewise | unchanged |
| Any other 401, stored token = the token sent | Ended, `endedAt = now`; the token is kept for the end check; the reply says `ended: true` | – | – |
| The end check's other answers: `signed-out`, a bare 401, an unknown code, 403, 426, 429, 5xx, no answer | – | unchanged; the token is kept | – |
| 401, stored token ≠ the token sent | unchanged | unchanged | unchanged |
| Sign-in 200 | Replaced; the old token is ended on the server, best effort | Replaced | Live |
| Any refused sign-in (no `accountRefused`: PLAN-phase8.md K3); unreachable; no answer | unchanged | unchanged; with a token held, one end check follows (at most once a minute) | unchanged |
| Sign-out | Deleted, before any network | Deleted | Newer: deleted |
| Refresh 200, same `userId`, stored token = the token sent | snapshot (if it fits), facts and retention updated; `expiresAt = min(old, new)` | – | – |
| Refresh 200 with another `userId` | Ended, no token kept | – | – |
| Refresh 426 | unchanged; `outdated` | – | – |
| Refresh 5xx or network failure | unchanged; `refreshed: false` | – | – |

**Limits.**
- These rules decide what the app shows. They do not protect the files: anyone using the member's Windows account can read them, and can also set the clock (ADR 0019 D4).
- D4 #4's age rule assumes an honest clock. Moving the clock back never extends the hidden time. Moving it forward ends sessions and hidden copies early.

### 3.4 Commands (`src/commands.rs`, all async; the six names and grants unchanged)

```rust
pub struct Shell {
    pub server: std::result::Result<ServerClient, Error>,      // Error::Origin: no usable server address
    pub sessions: std::result::Result<Sessions, Error>,        // Error::CredentialStore: the store cannot be opened
    pub pending: std::sync::Mutex<Pending>,
    pub sign_in_lock: tauri::async_runtime::Mutex<()>,
    pub last_attempt: std::sync::Mutex<Option<(String, Outcome)>>,  // token-free reply or error
    pub refresh_lock: tauri::async_runtime::Mutex<()>,
    pub reconciled: std::sync::atomic::AtomicBool,
}
pub struct Pending { pub generation: u64, pub update: Option<Update> }

#[tauri::command] pub async fn session_status(app: AppHandle, shell: State<'_, Shell>, images: State<'_, Images>, refresh: Option<bool>) -> Result<SessionStatus>;
#[tauri::command] pub async fn sign_in(app: AppHandle, shell: State<'_, Shell>, images: State<'_, Images>, attempt: String, username: String, password: String) -> Result<SignInReply>;
#[tauri::command] pub async fn sign_out(app: AppHandle, shell: State<'_, Shell>, images: State<'_, Images>) -> Result<SignedOut>;
#[tauri::command] pub async fn server_request(app: AppHandle, shell: State<'_, Shell>, images: State<'_, Images>, method: String, path: String, body: Option<Value>) -> Result<PageReply>;
#[tauri::command] pub async fn update_check(app: AppHandle, shell: State<'_, Shell>) -> Result<Option<UpdateInfo>>;
#[tauri::command] pub async fn update_install(app: AppHandle, shell: State<'_, Shell>) -> Result<()>;
async fn session_changed(app: &AppHandle, shell: &Shell, images: &Images, live_key: Option<String>);
pub struct PageReply   { pub status: u16, pub body: Value, pub ended: bool }
pub struct SignInReply { pub status: u16, pub body: Value, pub account_refused: bool }  // body: {ok:true} or {ok:false, error}
pub struct SignedOut   { pub server_told: bool }
```

**`session_changed(live_key)`.**
1. Under the `pending` lock, it adds one to `generation` and sets `update` to None.
2. It calls `images.signed_in(Some(key))` or `images.signed_out()`.

**`session_status({refresh?})`.** It never returns the token.
1. Gate (3.2), then `sessions.load(now)`.
2. **The first call in the process reconciles members' pictures (P8D-09).** When `reconciled` swaps from false to true:
   - a live record calls `images.signed_in(Some(key))`, which keeps that session's folder alone;
   - anything else calls `images.signed_out()`.

   This covers a kill between a record change and the images hook, a garbage record, and a credential removed outside the app. The first-use scan keeps session folders (`store.rs:567-569`); this call does not.
3. If `left_live`, it calls `session_changed(None)`.
4. With `refresh: true` and a live record, it takes `refresh_lock`, sends GET `/api/desktop/session` with the bearer and a 15 s limit, and applies 3.3.

```ts
type SessionStatus =
  | { state: "none"; server: string; updates: boolean }
  | { state: "newer"; server: string; updates: boolean }
  | { state: "ended"; server: string; updates: boolean; userId: string; endedAt: number }
  | { state: "live"; server: string; updates: boolean; userId: string; signedInAt: number; expiresAt: number;
      snapshot: unknown | null; facts: unknown; refreshed?: boolean; outdated?: boolean };
```

**`sign_in(attempt, username, password)`.**
1. **Gate and arguments.** `attempt` must be a UUID, else `invalid`. `username` is at most 256 bytes and `password` at most 1,024 bytes, else `tooLarge`. Nothing is sent if these fail.
2. **Duplicates.** It takes `sign_in_lock`. If `attempt` equals the cached id, it answers the cached outcome and sends **no request**. This covers Tauri's re-send (2.5), and with it one typed attempt counting twice against the throttle (`auth.ts:72-73`).
3. **The request.** `ServerClient::sign_in` POSTs `{username, password}` to `/api/desktop/session`, with no bearer, the User-Agent and a 30 s limit.
4. **On 200.** It applies the strict checks and the lenient parts of 3.1, then:
   - `device_expiry`, then `replace(fit(live))`;
   - a previous live token that comes back is ended with `ServerClient::sign_out(&old)` (10 s, best effort), as the web ends a browser's previous session;
   - `session_changed(Some(session_key))`;
   - it answers `{status: 200, body: {ok: true}, accountRefused: false}`.

   If the record cannot be written, the answer is `credentialStore`, and the new token is ended, best effort.
5. **Not built (PLAN-phase8.md K3): on 403 with `code: "accountRefused"` and a UUID `userId`** (sent only after a correct password, 3.18):
   - `take_if_user(userId)` deletes a stored record for that member, and then `session_changed(None)` runs;
   - `accountRefused` is true only if something was deleted;
   - the page gets `{ok: false, error}` only.
6. **Any other status.** Nothing changes. The page gets `{ok: false, error}`, where `error` is the server's text cut to 300 characters with control characters removed, or null.
7. **`unreachable` or `noAnswer`.** Nothing changes.

The outcome is cached with `attempt` and never holds the token.

**`sign_out()`.**
1. Gate, then clear the cached attempt. It does not take `sign_in_lock`, so it never waits on a sign-in's network call.
2. `sessions.take()` removes the credential **before anything touches the network**. A failure is remembered, and the steps go on.
3. `session_changed(None)`, then `Images::empty_trash_now(5 s)`, a new method that awaits `Store::empty_trash` (`store.rs:353`) on a blocking thread. So the picture folders are empty when the command answers (D4 #5).
4. If a live token was read, `ServerClient::sign_out(&token)` POSTs `/api/desktop/session/end` with it, with a 10 s limit. The result only sets `serverTold`.
5. It answers `{serverTold}`. If step 2 failed, it answers `credentialStore`, after still telling the server.

**`server_request(method, path, body)` (P8D-05).**
1. Gate.
2. **An allowlist replaces the prefix rule.**
   - `PAGE_REQUESTS: &[(&str, &str)] = &[("POST", "/api/desktop/actions/run")]`.
   - After `endpoint()` joins the path, the method, `url.path()` and `url.query()` must equal an entry, and the query must be None. Otherwise the answer is kind `method` or `path`, and nothing is sent.
   - The action call is the only page caller (`server-actions.ts:147`). Phase 9 adds its sync paths explicitly, in its record.
3. `live_token(now)`. With no live, unexpired record, the answer is `signedOut` and nothing is sent.
4. It sends with the bearer. On a 401 `account-ended` it calls `end_account(sent)` (PLAN-phase8.md K3); on any other 401, `forget_if(sent)`. `ended` is true only when this answer ended the stored session, and then `session_changed(None)` runs.

**`update_check` and `update_install` (P8D-06).**
- **`update_check`** reads `generation` under the lock **before** it calls `live_token`. It then runs the check. It stores the result only if `generation` has not changed; otherwise it answers `Error::Update("the session changed during the check; check again")`. `token_for_updates` goes away: the check takes the token from `live_token`.
- **`update_install`** takes the update, then calls `rewrite_authorization(&mut update.headers, &update.download_url, server_origin, live_token)`:
  - it removes `Authorization`;
  - it adds the current live token back only when `download_url`'s origin equals the server's origin.

  This is the first part of D3-a's rule, "the shell sends the token only to the UNIIVERSE server's exact https origin" (ADR 0019:61-69). Phase 16 adds the redirect endpoint, `https` only, the refusal of a streamed answer, and no caching.

**Server client.**
- `ServerClient` becomes network only: `new(origin, version, timeouts)`, with no store.
- `ServerClient::sign_in` and `ServerClient::sign_out` keep `endpoint(&self.origin, "/api/desktop/session")` or `"/session/end"` and `self.http.post(url)`, and remain the first functions in server.rs whose names start with `sign_in` and `sign_out`.
- The User-Agent stays `.user_agent(format!("UNIIVERSE-Desktop/{version}"))`.
- So `client-version.test.ts` passes unchanged.

**Errors.** `invalid` is added to `error.rs` and to `KINDS` (`native.ts:40`). `Shell.server` errors are `origin`; `Shell.sessions` errors are `credentialStore`.

**Member pictures.**
- `image_session()` and `fetch_member_image` take the token from `live_token`, so an ended session serves no private picture.
- An image 401 still never touches the record.

### 3.5 HTTP client

**Proxy.**
- Add `"system-proxy"` to reqwest's features (`Cargo.toml:27`). Today the shell gets it only through feature unification (2.5).
- For a loopback `http` origin, build the client with `.no_proxy()`. hyper-util has no loopback exemption.
- Neither PAC nor WPAD is supported. A per-protocol `ProxyServer` value does not parse, and the request goes direct.

**Timeouts.** A `Timeouts` struct holds them, so tests inject small values. Connect stays at 10 s.

| Request | Total time |
|---|---|
| Sign-in | 30 s |
| Session end | 10 s |
| Refresh | 15 s |
| Action call | 310 s |
| Images / branding | 30 s / 120 s (unchanged) |

**Version.**
- The User-Agent goes on every request, and the server stores it as the session's user agent.
- A 426 on a refresh gives `outdated`, and the record is kept.
- GET `/api/desktop/session` stays version-gated (AW3). `DESKTOP_VERSION_EXEMPT` is unchanged.

**TLS** is unchanged: rustls-platform-verifier trusts the Windows certificate store.

### 3.6 Navigation backstop, autofill, capabilities

- **`links.rs` (window lane).**
  - `classify` returns `Refuse` for an app-origin address whose path is `/api` or starts with `/api/`.
  - `Policy::navigation` then refuses it.
  - On Windows, `answers_document_request` answers such a document request with the shell's 403 before it is served (windows-ci `links.rs:283-298`).
  - Without this, Tauri serves `index.html` for any path, so a form post that escaped the page would load the app.
- **`tauri.conf.json`:** add `"generalAutofillEnabled": false` to the main window (D4 #2). The window is built with `WebviewWindowBuilder::from_config`, so the key applies.
  - Password autosave stays at WebView2's default, FALSE. Neither Tauri nor wry has a setter for it, and nothing in the app turns it on.
  - The desktop has not shipped to members, so no profile holds autofill data from earlier builds.
- **Capabilities** are unchanged: the six names and grants stay as they are. The new argument shapes are recorded in the ADR (step 8.12).

### 3.7 Page modules (`apps/desktop/src`)

**Changed:**
- **`platform/native.ts`:**
  - the `SessionStatus` type above;
  - `ServerReply.ended`, and a new `SignInReply`;
  - `sessionStatus(opts?)`, `signIn(attempt, username, password)` and `signOut(): Promise<{serverTold}>`;
  - `serverRequest` reports signed out only on `reply.ended` or kind `signedOut`, never on a bare 401 (today it does at `:145`).
- **`platform/server-facts.ts`:** exports `SERVER_FACT_FIELDS`, typed against `keyof ServerFacts`.
  - `server-facts.test.ts` reads `session.rs` and requires `FACT_FIELDS` to be equal to it, in the way `client-version.test.ts` reads server.rs.

**New in `platform/`:**
- **`start-decision.ts`** (pure): `decideStart` (3.9).
- **`device-marks.ts`:** two localStorage keys, outside the web's `DEVICE_ITEMS` registry, as 7n's recovery log is.
  - `uniiverse.device.owner` holds `ownerTag(userId)`:
    - that is the first 32 hex characters of `SHA-256("uniiverse-device-owner" ‖ 0x00 ‖ userId)`, computed with `crypto.subtle`;
    - it says whose data this web storage holds;
    - it is a hash, so the raw id never enters localStorage's LevelDB logs, which the D4 #5 scan searches.
  - `uniiverse.device.notice` holds `"1"` once the encryption notice has been shown on this Windows account (3.11).
  - Exports: `readDeviceMarks()`, `writeOwner(tag)`, `clearOwner()`, `markNoticeShown()`, `ownerTag(userId)`, and `DEVICE_KEYS = ["uniiverse.device.notice"]`.
  - A test holds that neither key is in `DEVICE_ITEMS`, so "Clear all on this device" never removes them.
- **`refusing-db.ts`:** a database handle that resolves, but whose every query throws `NotSignedInError`. It must resolve because `getAppDb` returns `(await getDbHandle()).db`.
- **`wipe.ts`: `wipeLocal({keep = []})`.** It runs in this order (P8D-07):
  1. `clearOwner()` first, so an interrupted wipe is run again at the next start;
  2. localStorage, except `DEVICE_KEYS`; then sessionStorage;
  3. every IndexedDB database (`indexedDB.databases()`), except those named in `keep`. Phase 8 passes none; phase 12 decides (R12);
  4. Cache Storage, then the document's cookies;
  5. **the copy last**, with 7n's `deleteCopy(root)`: the seal, then the directory;
  6. a check that no seal or directory remains, localStorage holds only `DEVICE_KEYS`, sessionStorage is empty and no IndexedDB database remains.

  Any failure throws: `CopyBusyError` or `CopyStorageError` from 7n, or `WipeError`.
- **`sign-in.ts`:** `desktopLoginAction` (3.12).
- **`sign-out.ts`:** `installSignOutForms` and `desktopSignOut` (3.13).
- **`session-watch.ts`:** `watchSession(expiresAt)` and the focus refresh (3.14).

**New in `router/`, which owns the address (`start-inputs.test.ts:110-123`):**
- **`router/document.ts`:**
  - `loadDocument(path): Promise<never>` calls `location.replace(safeReturnPath(path))`;
  - `toSignIn(): Promise<never>` loads `/login?next=<the current path>`.
- **`router/session-gate.ts`:** the gate (3.10).

**Unchanged.** `platform/session-state.ts`. `start.ts` stays the only caller of `setDesktopSession` and `setServerFacts` (C3).

**`start-inputs.ts` and its test.**
- `start-inputs.ts` (and the test flavor's `src/testing/start-inputs.ts`) becomes `{ sessionStatus(), openDatabase(account) }`, plus the optional hooks. `serverFacts` leaves it, because the facts arrive with the status.
- `start-inputs.test.ts` changes in the same commit, with the reason written in the test:
  - the key list at `:42`;
  - the import rule at `:51-54`, from "only `./local-db`" to "only `./local-db` and `./native`".
- Its no-page-read rule (`:47-49`), address rule and writers rule stay.

**7o's start screen (planned):** `platform/start-screen.tsx` and `start-screen-model.ts`.

| New kind | What it says | Actions |
|---|---|---|
| `credentialStore` | Windows could not read the sign-in, or another window of the app may be open; nothing was opened or deleted | Retry |
| `updateNeeded` | This PC holds a sign-in from a newer version, or the server's answer needs a newer version | Open the website; Sign out on this PC |
| `storageNotCleared` | The previous member's data could not be removed, so nothing was opened | Retry |
| `signOutUnfinished` | Signing out did not finish | Retry |
| `setupOnWebsite` | 3.15 | 3.15 |
| `encryptionNotice` | local-protection.md's text | Continue; Sign out on this PC |
| `connectionNeeded` | Opening the session on this PC needs the server this time | Retry; Sign out on this PC |

7n's "in use" and "storage unavailable" stops are reused for failures of `deleteCopy`. No wording names the product, because Q4 makes the name a build setting.

### 3.8 The start (`platform/start.ts`, over 7o's planned start)

1. `installSignOutForms(document)`.
2. `status = await startInputs.sessionStatus()`. A `credentialStore` error becomes `{state: "storeError"}`. The process's first status also reconciles pictures (3.4).
3. `copy = await currentCopy(root)` (7n). It reads only the seal. Any storage DOMException gives `unreadable`.
4. `marks = readDeviceMarks()`. For live and ended records, `tag = await ownerTag(status.userId)`.
5. For a live record, the snapshot is parsed as a Session. It is null when not stored, and "unreadable" when it does not parse.
6. `decision = decideStart({status, copy, marks, tag, snapshot})`.
7. If `decision.wipe`, run `await wipeLocal()`. A failure goes to a stop screen, and nothing is opened.
8. For a live record, once the wipe has finished or when none was due: `writeOwner(tag)`, before any copy is opened.
9. **The refresh.**
   - `refreshFirst`: `sessionStatus({refresh: true})` within its 15 s limit, then decide again. A failure gives the `connectionNeeded` stop.
   - Any other live outcome: the refresh is raced against 2 s.
     - An ended answer means deciding again. A changed snapshot is used.
     - After 2 s the refresh carries on in the background. A later ended answer calls `toSignIn()`. A later changed snapshot calls `loadDocument(current)`. `outdated` shows 7l's notice.
10. `setDesktopSession(snapshot or null)`, then `setServerFacts(readServerFacts(facts) or null)`.
11. **Then:**
    - a stop, `notice` or `setupOnWebsite`: the start screen, and nothing is opened;
    - `signedOut` or `passwordOnly`: `setDbHandle(refusingDb())`;
    - `open`: `openDatabase(userId)`, which is 7n's `openCopy` with the account. It seals new copies with the account and refuses a copy sealed for another.
12. `onSignedOut(() => toSignIn())`. For a live record, `watchSession(expiresAt)`. Then `prepareInitial` and render.

### 3.9 `decideStart` (pure; the first matching row wins)

The inputs:
- `status`: storeError, none, newer, ended or live;
- `copy`: none, incomplete, sealed (with its account), incompatible or unreadable;
- the owner mark;
- `tag`;
- `noticeShown`;
- the snapshot.

| # | Status | Condition | Wipe | Then |
|---|---|---|---|---|
| 1 | storeError | – | no | stop `credentialStore`: nothing deleted, nothing opened |
| 2 | newer | – | no | stop `updateNeeded`: nothing deleted (P8D-10) |
| 3 | none | – | yes | signed out |
| 4 | ended | copy unreadable | no | signed out (I4) |
| 5 | ended | mark ≠ tag (an absent mark counts); or sealed for another account or with no account; or incomplete | yes | signed out |
| 6 | ended | otherwise | no | signed out; the copy stays, hidden (ADR 0006:33) |
| 7 | live | copy unreadable | no | stop `storage` (I4) |
| 8 | live | snapshot stored but unreadable | no | stop `updateNeeded` |
| 9 | live | mark ≠ tag (an absent mark counts); or sealed for another account or with no account | yes | then rows 10-14, as with no copy |
| 10 | live | snapshot not stored | – | `refreshFirst` |
| 11 | live | `mustChangePassword` | – | `passwordOnly`: no copy; refusing database; the gate allows `/welcome` and `/privacy` |
| 12 | live | `needsSetup` | – | `setupOnWebsite`: no copy |
| 13 | live | notice not shown on this PC | – | `notice` (D4 #1): no copy yet |
| 14 | live | otherwise | – | `open`: `openCopy` with the account. 7n handles none, incomplete, incompatible (rebuilt) and sealed |

**Properties of the table:**
- No row opens a copy sealed for another member. No row deletes anything when the store or the copy is unreadable.
- **An absent mark always means a wipe** for a live or ended record. Since phase 8, every copy is created after its owner's mark is written. So an absent mark means a fresh profile, an interrupted wipe, a phase 7 build's empty copy, or a profile cleared outside the app.
- **An incompatible copy** is judged by the mark alone, because 7n's `incompatible` state carries no seal (`copy-files.ts:92-96`). With the member's own mark it is rebuilt, and nothing else is wiped.
- **Session deletions call `deleteCopy` directly**, not `openCopy`'s repair. I2's control check (`local-db-lifecycle.md:26`) therefore applies only to repairing damage; this is recorded with 7n (section 6).

### 3.10 Router gate (`router/session-gate.ts`, used by `navigate` and `prepareInitial` in `router/app.tsx`)

The gate reads the session that `start.ts` set, and never writes it.

- **Signed out (none or ended):**
  - in the app: `/login` and `/privacy`;
  - `/public…`, `/recover` and `/setup` open `websiteAddress() + path` through the external branch of `navigate` (`app.tsx:196-209`), which the window lane sends to the system browser (Q2, Q3);
  - `/` goes to `/login` (Q2);
  - anything else goes to `/login?next=<path>`.
- **`passwordOnly`:** `/welcome` and `/privacy`; anything else goes to `/welcome`.
- **Live:** the web's own redirects. A signed-in member on `/login` goes to `/`.

### 3.11 Encryption notice (D4 #1; P8D-02)

**When it shows.**
- `decideStart` row 13 shows `encryptionNotice` before the first copy on this Windows account's app data is created. That is before any sync can run (ADR 0019:45: "before the first sync on each PC").
- The wording is local-protection.md's, shared with the install instructions. If that design names an instructions page on the website, the screen links to `websiteAddress()` plus that path.

**Its actions.**
- **Continue** runs `markNoticeShown()`, then `loadDocument(current)`. The next start opens or creates the copy.
- **Sign out on this PC** runs `desktopSignOut()`.

**Its marker.**
- The marker is device-level, holds no personal data, and survives every wipe (`DEVICE_KEYS`). So a second member on the same Windows account does not see the notice again; ADR 0019:45 asks for it per PC.
- If the marker is lost, the notice simply shows again.
- A native marker was rejected (section 8).

### 3.12 Sign-in seam

**`src/lib/desktop-actions.ts`.** `loginAction` leaves `NOT_ON_DESKTOP` (`:171`) for a third list in the same record-with-reasons shape:

```ts
export const NATIVE_ON_DESKTOP: Readonly<Record<string, string>> = {
  loginAction: "Signs in through the shell's sign_in, which keeps the token in Credential Manager (ADR 0006); the web's form and messages are unchanged.",
};
```

**`apps/desktop/build/server-actions.ts`.**
- `stubModule` (`:154-167`) gains a third branch: `export async function loginAction(...args) { return __onDevice("loginAction", args); }`.
- An export found in two lists, or in none, fails the build, as today.

**`platform/server-actions.ts`.**
- `onDevice(name, args)` dispatches over the fixed map `{ loginAction: desktopLoginAction }`.
- A test holds the map's keys equal to `NATIVE_ON_DESKTOP`.

**No change to the web's form.** `login-form.tsx` keeps `useActionState(loginAction)`, its pending state, its error alert, `autoComplete`, the hidden `next` and the `/recover` link.

```ts
// platform/sign-in.ts; checked with `satisfies typeof loginAction`
export async function desktopLoginAction(_prev: LoginState, form: FormData): Promise<LoginState> {
  const username = String(form.get("username") ?? "");
  const password = String(form.get("password") ?? form.get("secret") ?? "");
  const next = safeReturnPath(String(form.get("next") ?? ""));
  let reply: SignInReply;
  try { reply = await native.signIn(crypto.randomUUID(), username, password); }
  catch (error) { return { error: signInFailure(error), values: { username } }; }
  if (reply.status !== 200) {
    // Only after a correct password, for this device's own member (3.4): the copy is not open while
    // signed out, so it is wiped here; if that fails, the next start wipes (the record is gone).
    if (reply.accountRefused) await wipeLocal().catch(note);
    return { error: serverMessage(reply), values: { username } };
  }
  return loadDocument(next); // the start adopts the record; the gate and decideStart route the rest
}
```

**Messages.** The server's refusals show its own text: the throttle, empty fields and the generic failure, which is also the text of an `accountRefused` answer. The rest:

| Outcome | Message |
|---|---|
| `unreachable` | "Signing in needs a connection to the server. Check this PC's internet connection and try again." |
| `noAnswer` | "The server did not answer. Try again in a few minutes." |
| 503 | "Sign-in is not available on the server right now. Try again later." |
| `badResponse`, `tooLarge` | "The server's answer could not be read. Try again later; if it keeps happening, update the app." |
| `credentialStore` | "Windows could not keep your sign-in (Credential Manager). Restart the app and try again." |
| `origin` | "This installation has no valid server address. Install it again from your team's website." |
| 426 (exempt today; kept for safety) | "This version is too old to sign in. Update it from your team's website." |
| `invalid`, anything else | "Signing in failed. Try again in a few minutes." |

**A wrong password deletes nothing.** Otherwise anyone at the PC could wipe a member's copy. Only `accountRefused`, which needs the hidden copy's own member's correct password, deletes it.

### 3.13 Sign-out

**`installSignOutForms(document)`** adds a capture-phase submit listener.
- It takes the target from `event.submitter`'s `formAction` and `formMethod` when they are set, and otherwise from the form's `action` and `method`.
- A POST to the app origin's `/api/auth/logout` gets `preventDefault()`, then `desktopSignOut()`.
- Any other POST under the app origin's `/api/` gets `preventDefault()` only.
- Everything else is left alone, including React's function-action forms. Their action is React's `javascript:` URL, and React prevents their default itself (react-dom 19.3.1 `react-dom-client.production.js:13643-13667, 14461`).
- Propagation is not stopped, so the forms' `onSubmit` handlers still run.

```ts
// platform/sign-out.ts
export async function desktopSignOut(): Promise<never> {
  await offerPendingChanges();          // phase 12 fills this; phase 8 has no outbox
  await unsealCopy(root).catch(note);   // 7n addition: deleteCopy's first step alone
  try { await native.signOut(); }
  catch (error) { return showStartScreen("signOutUnfinished", error); } // Retry runs desktopSignOut again
  return loadDocument("/login");        // the signed-out start wipes the copy and all web storage
}
```

**Why this order.**
- The copy's worker holds OPFS handles, and nothing can stop a running copy (`db-connect.ts:26-58`). So the deletion runs at the next start, after the reload has ended the worker and before any new worker starts.
- Unsealing first makes the intent durable. If native fails or the app dies, the next start finds an incomplete copy, which is deleted. If the record was taken, the start sees none and wipes.

**What it removes.**
- All web storage except `DEVICE_KEYS`: localStorage (7n's recovery log included), sessionStorage, IndexedDB, Cache Storage and cookies.
- On the desktop, `perAccountKey` falls back to the base key because `uniiverse_who` is never set (`account-storage.ts:10-30`), so per-account items are among those removed.
- Offline, the local deletion is complete. The server's row lives until its absolute end, at most 24 h.

### 3.14 Refresh and expiry while the app is open

**When the snapshot refreshes:**
- at start (3.8, step 9);
- after a successful action in `SESSION_ACTIONS` (`setPermanentPasswordAction`, `finishSetupAction`). `callServerAction` awaits `sessionStatus({refresh: true})`, then follows the action's redirect with `loadDocument`, not `router.push` (`server-actions.ts:205-209`);
- on focus or visibility, when the last refresh is more than 10 minutes old;
- with each sync, from phase 9.

A snapshot that changes after the first render reloads the document once. ADR 0012's answer envelope is unchanged.

**`watchSession(expiresAt)`.**
- A timer, re-armed in steps of at most 2^31−1 ms.
- Checks on `visibilitychange`, on `focus`, and every 60 s while the page is visible.
- Each check calls `sessionStatus()`. Anything but live calls `toSignIn()`.
- Native refuses to send an expired token in any case.

**`callServerAction`** maps a 401 to signed-out only when `reply.ended` is set. A stale 401 is a failure the member can retry.

### 3.15 Temporary passwords and unfinished setup

**Temporary password (`mustChangePassword`).**
- There is no copy, and the refusing database is used.
- The password step on `/welcome` needs only the snapshot (`welcome/page.tsx:36-43`).
- `setPermanentPasswordAction` goes through the action call. The server keeps this device's session and revokes the others (`auth.ts:157-177`).
- Then: a refresh, `loadDocument("/")`, and the start goes on to the notice or the copy.

**Unfinished setup, with a permanent password.**
- The copy cannot serve the setup step:
  - `welcome/page.tsx:48` reads the database;
  - the "signed-in" audience excludes unfinished accounts (`catalogue.ts:24-26`), and `setup_progress` is omitted (`:100`);
  - `requireSession` refuses them (`guards.ts:30-35`).
- **Recommended (owner question 1):** the start screen shows `setupOnWebsite`, "Finish your first-time setup on the website, then come back", with three actions:
  - **Open the website** opens `websiteAddress() + "/welcome"` in the system browser;
  - **Continue** calls `loadDocument("/")`, so the start's refresh picks up the finished setup;
  - **Sign out on this PC.**

### 3.16 Without a connection (ADR 0022)

ADR 0022 supersedes this section's offline rules. Without a connection:
- a live record shows `connectionNeeded`;
- signing in shows the unreachable message;
- sign-out completes locally (PLAN-phase8.md K2).

### 3.17 The signed-out name (Q2; C6; P8D-11)

- With the refusing database, `BrandFrame` and the privacy page fall back to "Team Hub".
- **Phase 8:**
  - adds `__UNIIVERSE_INSTALLATION_NAME__`, declared beside `__UNIIVERSE_SERVER_ORIGIN__` (`build-constants.d.ts:10`, `vite.config.ts:200`), defaulting to "UNIIVERSE" (Q4);
  - gives the two catch blocks (`brand-frame.tsx:11-14`, `privacy/page.tsx:137-139`) one helper, `fallbackProductName()`, with a `PLATFORM` branch listed in `src/lib/platform.test.ts` (ADR 0013).
- The web's output is unchanged. Phase 16 turns the constant into Q4's build setting.
- The branding read on `/login` and `/privacy` is the one database call allowed while signed out. It is refused, and the fallback is shown (8.5's test).

### 3.18 What the server design must provide (server.md)

1. **The proxy** lets POST `/api/desktop/session` through without a bearer. `proxy.ts:63-66` answers 401 today, and the version exemption does not reach that check.
2. **POST `/api/desktop/session`:**
   - the web's checks, in one function shared with `loginAction`: the throttle, the 400 ms delay and `explainLoginFailure`;
   - 200: `{ok:true, token, session: sessionFromUser(user), expiresAt, serverNow, facts, changeLogRetentionDays?}`, times in ms, with `no-store`;
   - refusals: `{ok:false, error}` with the web's text (400, 401 or 429);
   - 503 when the server is locked or in setup;
   - the User-Agent is stored as the session's user agent, and the desktop column is set.
3. **`accountRefused` (P8D-03).**
   - For an inactive account, the endpoint checks the **real** hash instead of the stand-in (`users.ts:176-183`), so the work stays equal. A missing account still uses the stand-in.
   - With a wrong password, the answer is the ordinary generic refusal.
   - With a correct password, it is 403 `{ok:false, error: <the same generic text>, code:"accountRefused", userId}`.
   - The throttle is claimed first, as for every attempt.
   - The web's `loginAction` is unchanged.
   - The disclosure goes to the security review: the account's status is told to someone who holds its correct password.
4. **GET `/api/desktop/session`** with the bearer: 200 `{ok:true, session, expiresAt, serverNow, facts, changeLogRetentionDays?}`, or 401. It never extends the session, and it stays version-gated.
5. **POST `/api/desktop/session/end`** is idempotent.
6. **`facts`** is `desktopServerFacts()`, with the contract unchanged. `changeLogRetentionDays` sits at the top level; phase 9 sets its value.
7. **The action call takes a `callId`** and runs each call at most once (PLAN §8 row 415).
8. **Budget test.** A server test holds the largest Session the schema allows (every capability, the longest label) at most `SNAPSHOT_BUDGET_BYTES`. The test reads that constant from `session.rs`.
9. **A seed of synthetic accounts:** normal, temporary password, unfinished setup and inactive, with the web's password hashing.
10. **Optional:** `loginAction`'s target written as `needsSetup(sessionFromUser(user))`.

### 3.19 The native check (`apps/desktop/scripts/native-check.mjs`)

**Options.**
- `--server synthetic|local`. Synthetic is today's behaviour: the check answers as the server.
- `--accounts <file>`, for local mode.
- These combine with 7j's planned `--build release|test`.
- Only one check runs at a time (driver port 4444).

**The synthetic server's changes.**
- It answers the new shapes (3.18).
- It issues tokens of at least 40 characters and can issue short sessions.
- Its echo, expire and redirect behaviours move to POST `/api/desktop/actions/run`, chosen by the body.

**Where the D4 #5 scans look.**
- The WebView2 profile actually used. Under WebDriver that is msedgedriver's, read from the `--user-data-dir` of `msedgewebview2.exe`'s command line. The check already lists command lines.
- `%LOCALAPPDATA%\<identifier>\**` and `%APPDATA%\<identifier>`.
- Files in `%TEMP%` newer than the run.

**What every scan searches for and prints.**
- Each marker and the known token, in UTF-8, UTF-16LE, percent-encoding and base64url.
- Output is counts and booleans only.

**Synthetic checks.** Each lands with the step it checks, so Windows sees it as early as possible.

| Check | What it verifies | Build | Lands with |
|---|---|---|---|
| N1 | Signed out, the release build shows the web's `/login`, and no copy exists | release WebDriver | 8.5 |
| N2 | Typing into the real form makes one POST `/api/desktop/session` with the User-Agent and no bearer. The token is absent from command replies, storage, cookies, the URL and the DOM | release WebDriver | 8.6 |
| N3 | Two `sign_in` calls with one attempt id make one request | release WebDriver | 8.2 |
| N4 | A request is held with token 1, the check signs in again (token 2), then the held request gets a 401: the state stays live with token 2 | release WebDriver | 8.2 |
| N5 | A 401 while live: ended; the copy folder stays and is not opened; `/login` shows. A 15 s session waited out while open: `/login`, and the copy is kept | release WebDriver | 8.8 |
| N6 | A changed label shows after a focus refresh and reload. A refresh answering another `userId` gives ended | release WebDriver | 8.8 |
| N7 | Sign-out from the account menu: `/session/end` was seen with the bearer; the credential is gone (CredReadW presence check in `native-check-win32.cs`, a boolean); the copy folder is gone; storage holds only `DEVICE_KEYS`; picture folders and trash are empty; the page is on `/login`. The time to release the OPFS handles after the reload is measured | release WebDriver | 8.7 |
| N8 | `location.href = "/api/auth/logout"`, and a form post that escaped the handler, leave the document where it is | release WebDriver | 8.4 (script), 8.7 (form) |
| N9 | `server_request` is refused, and nothing reaches the server, for: `/api/desktop/session`; `/session?x=1`; `/session/`; `/session/end?x`; `/actions/run?x=1`; `/actions/run/`; and GET on `/actions/run` | release WebDriver | 8.2 |
| N10 | D4 #5, in the test shell, with a copy made from the demo image's synthetic markers: (1) sign in, render pages, exit; (2) scan, and the markers must be found in the copy folder (the control); (3) relaunch, sign out, exit; (4) scan, and no marker or token may be found. Also: `v1/private` and trash are empty; `Web Data` has no autofill row with the synthetic username; `Login Data` has no `logins` row (read with `node:sqlite`, Node 24, from copies taken after exit); (5) once, on a throwaway branch, the run with autofill on must fail | test shell (7j) | 8.9 |
| N11 | A switch from A to B: the copy is recreated sealed with B, and A's private pictures are gone | test shell (7j) | 8.9 |
| N12 | On a fresh profile, the first sign-in shows the encryption notice, and no copy exists before Continue. After a sign-out and a second member's sign-in on the same profile, it does not show again | release WebDriver | 8.5 |
| N13 | The credential is deleted behind the app's back (CredDeleteW in the helper) while a private picture is cached. After the next start, `v1/private` is empty | release WebDriver | 8.2 |

**Local mode.**
- `apps/desktop/scripts/local-server.mjs` is factored out of `server-check.mjs`. It:
  - refuses any database host but loopback or the CI service;
  - creates, migrates and drops its own database on the `TEST_DATABASE_URL` server;
  - seeds the four accounts with passwords random for each run, kept in a temp file and never printed;
  - runs `next start` with accounts required and telemetry off, on `127.0.0.1:3299`.
- The release WebDriver build is compiled with `UNIIVERSE_SERVER_ORIGIN=http://127.0.0.1:3299`.
- On a developer PC the harness refuses to run if the app's data folder exists.
- **Linux:** a `postgres:16` service.
- **Windows:** a separate job, so the main job's results stay readable. It uses the image's PostgreSQL 17.12 (a fact carried from the earlier designs, read 10 Dec 2026; not re-read).

| Check | What it verifies |
|---|---|
| L1 | Signed out: `/login` renders with the installation name, and no copy exists |
| L2 | A wrong password shows the server's text, and nothing is stored |
| L3 | A normal member signs in. The notice shows first (fresh profile). After Continue the state is live; the copy is sealed with that account; `sessions.user_agent` starts with `UNIIVERSE-Desktop/`; the desktop column is set |
| L4 | The display name is changed by SQL; a focus refresh and reload show it |
| L5 | The session row is deleted by SQL: the next call gets 401; the state is ended; the copy is kept, hidden; the page is on `/login` |
| L6 | The same member signs in again: the copy is reused (same `copyId`) |
| L7 | A temporary-password member lands on `/welcome` with no copy. Setting a permanent password refreshes and reloads, and the copy is created. The other sessions are revoked; this one is kept |
| L8 | An unfinished-setup member sees `setupOnWebsite`, and no copy is made |
| L9 | An inactive member gets the generic text, and nothing is stored. With a hidden copy of that member on the PC: the wrong password deletes nothing; the correct password deletes the record and the copy, and the text is the same |
| L10 | After repeated failures the throttle text appears, and nothing is stored |
| L11 | Sign-out from the account menu: the row, the credential and the copy are gone. The D4 #5 scan searches for the username, label and password markers and the account id. The seal's account id, found before sign-out, is the control |
| L12 | With the server stopped, a live session shows `connectionNeeded`, with no member marker in the DOM and the copy untouched. With the server back, Try again (or the automatic attempt) opens the last page without a new sign-in. A sign-in shows the connection message, and sign-out completes locally |
| L13 | Every request in the server's log carries the User-Agent |

---

## 4. Security properties

"Linux" means a test in the Linux job or a development container. "Windows" means a test in the Windows job's `cargo test` or its native check (WebView2 and Credential Manager). The e2e specs on the Windows runner use Chromium and do not count as Windows.

| # | Property | How it is enforced | Test | Windows? |
|---|---|---|---|---|
| P1 | The token never reaches the web view: replies, storage, URLs, the DOM, logs | Replies built from parsed fields; `Token` without Serialize or Display; the bearer added only in Rust | S13 (every reply and status serialised, every error formatted, with a known token); N2; N10 | S13: Linux and Windows. N2 and N10: Windows |
| P2 | Page script reaches only the action call through `server_request` | `PAGE_REQUESTS` allowlist on the joined URL's path, with no query | S8; N9 | Yes |
| P3 | A 401 ends only the session that received it | `forget_if` on the credential thread | S1, S2 (mock); W5 (real store); N4 | W5 and N4: yes |
| P4 | A server end hides the copy; a sign-out deletes it; an `accountRefused` for the hidden copy's own member deletes it | Ended state; `decideStart`; unseal-first sign-out; `take_if_user` | Decision table; S10; N5, N7; L5, L6, L9, L11 | N and L: yes |
| P5 | An unreadable store or copy deletes nothing and opens nothing; a garbage record fails closed; a newer record deletes nothing | `load()` mapping; rows 1, 2, 4, 7, 8 | session.rs units C9, C10; W3; decision table | W3 and units: yes |
| P6 | A session record ends at 24 h + 5 min by the device clock, is never extended, and ends at once if the clock moves back; no member data shows without the server's answer in any case (ADR 0022) | `device_expiry`; `min`; the tolerance rules | C1, C2, C6, C7 | Yes (`cargo test`) |
| P7 | D4 #4: a copy hidden longer than the retention is deleted at the next start, before anything is shown | Native ended to none during status; none means wipe; the start runs before render | C3, C4, C5; decision table; e2e spec | Units: yes |
| P8 | Only the server writes identity and rights | No command accepts a snapshot; `userId` bound to `session.userId`; a refresh for another user ends the session | Capabilities config test; S7 | Yes |
| P9 | A different member never sees or inherits the previous member's data; a failed wipe never opens or creates a copy | Owner mark (removed first, written after a complete wipe); seal account; `openCopy` refusal; stop on failure | Decision table; `wipe.test.ts` interrupted at every step; switch specs with and without a copy; N11 | N11: yes |
| P10 | A re-sent `sign_in` signs in once and counts once against the throttle | Attempt id; sign-in mutex; outcome cache | S3; N3 | N3: yes |
| P11 | No late answer revives or overwrites a session | `update_if` and `forget_if` compare the token | S7 (a refresh answer after a sign-out, and after a newer sign-in) | Yes |
| P12 | Sign-out removes local access before any network | `take` first; a 10 s end call | S4 (a server that never answers); N7 | Yes |
| P13 | No pending update outlives its session; a check in flight cannot store one across a change; an install sends the token only to the server's origin, and only while live | `generation`; `rewrite_authorization` | S14 | Yes |
| P14 | Sign-out forms and stray navigations cannot load `/api/*` | Capture listener; `links.rs` refusal; on Windows the document-request 403 | jsdom tests; `links.rs` unit test; N8 | N8: yes |
| P15 | The system proxy is used for https and never for loopback | The declared feature; `.no_proxy()` | `tests/proxy.rs` (environment); `tests/proxy_windows.rs` (registry) | Environment: both. Registry: Windows only |
| P16 | WebView2 general autofill is off, and password autosave stays off | The config key; WebView2's default | `tests/config.rs`; N10 with its positive control | N10: yes |
| P17 | Test, release and developer shells never share a credential | Identifier and port in the name | W4, W7 | Yes |
| P18 | Every request has a bounded time | `Timeouts` | S12 | Yes |
| P19 | The version is on every request | Client-wide User-Agent | S11; L13; L3; `client-version.test.ts` | L: yes |
| P20 | Pictures are gone at sign-out; none is served while not live; a start that finds no live record removes them | `signed_out` + `empty_trash_now`; `image_session` through `live_token`; the first status reconciles | images tests; S16; N7, N10, N13 | Yes |
| P21 | D4 #1: the encryption notice shows before the first copy on each PC | Row 13; a marker kept through wipes | Decision table; `device-marks.test.ts`; e2e spec; N12; L3 | N12 and L3: yes |
| P22 | One writer per credential, across processes | The instance-lock gate | S15; every native check runs with the lock (no false refusal) | Yes |
| P23 | Same-member paths never delete for a clock moved back or a newer record | The shift rule; `Found::Newer` | C3, C9 | Yes |

**Limits and remaining risks.**
- **R1. Phase 7 dependencies** (section 6): 7o and 7j are unbuilt, and so is the 7u merge.
- **R2. The device clock.** A clock moved back ends a live session and keeps the hidden copy. A jump forward ends sessions early, and can bring D4 #4 forward. Either way, a sign-out or a sign-in still has the server end the session: the token the ended record kept goes to the pending end whatever its age (PLAN-phase8.md K2; RV-N2-R1, option A). A record that D4 #4 deletes takes its token with it, so after a jump forward past the retention the server's session, if it still holds it, runs on to its own end. Someone who controls the clock can read the files anyway.
- **R3. WebView2 remnants after the wipe:** LevelDB logs before compaction, `Web Data`, History, crash reports. N10 detects them.
  - Contingency: a native "clear browsing data and wait" command that calls `ICoreWebView2Profile2::ClearBrowsingData` with its completion handler. That is a new power, so it needs its own permission, a test and an ADR 0002 amendment.
  - Tauri's `clear_all_browsing_data` does not wait (2.5).
- **R4.** Uninstalling leaves the credential behind. Phase 16's uninstaller should remove it.
- **R5. Proxies and managed PCs.**
  - No PAC or WPAD, and a per-protocol `ProxyServer` value goes direct.
  - A TLS-inspecting proxy that Windows trusts sees the password and the bearer, as it would for a browser.
  - A policy that refuses stored credentials hits the `credentialStore` stop. This is not verified.
- **R6.** The server's part (3.18).
- **R7.** Per-session picture caches fetch members' pictures again after each sign-in.
- **R8.** The Windows runner has PostgreSQL 17, not 16. PostgreSQL 16 coverage stays on Linux.
- **R9.** A lost sign-in answer leaves an orphan server session, which lasts at most 24 h.
- **R10.** On a shared Windows account, a hidden copy stays until its retention ends or a different member signs in. The retention is 7 days until phase 9 sends a value.
- **R11.** An offline sign-out leaves the server's row live for up to 24 h. The token is gone from the device.
- **R12. Phase 12.** In phase 8 every "none" start wipes all of IndexedDB: after a sign-out, a member switch, D4 #4 or a garbage record. Phase 12 puts the outbox in IndexedDB. It decides, with `wipeLocal`'s `keep`, which of these paths may keep a queue. D1 leaves the different-member case to it (ADR 0019:23).
- **R13.** The Windows workflow runs only by hand until a pull request is ready. Running it on pushes would need the owner.
- **R14. OPFS handles after a reload on Windows.** D5 saw a reload race (`src/platform/opfs-handles.ts` retries for up to 10 s). The start's `deleteCopy` retries cover 3 s (`copy-files.ts:191`). N7 measures this on Windows; the `storageNotCleared` Retry is the fallback.
- **R15. `accountRefused`** tells the holder of a correct password that the account is deactivated. This goes to the security review, with the owner fallback in section 7.

---

## 5. Steps, in order (Windows first)

**How a step reaches Windows.**
- Start the Desktop workflow by hand on the lane's branch: `gh workflow run desktop.yml --ref <branch>`, or the REST dispatch (the workflow's header, `desktop.yml:19-30`). The branch must contain `desktop.yml`.
- Once the pull request is ready, the workflow runs on its own.
- Levels:
  - "Tested locally" when the Linux tests pass in a development container;
  - "Tested on Windows" once the named Windows tests have passed in such a run;
  - "Tested in CI" on the ready pull request.
- Phase 8 reaches neither "tested on real hardware" nor "verified against production". Production waits for D8.

**Test names used below:**
- **S1-S16:** `tests/server_client.rs` and command-level unit tests:
  - S1: a late 401;
  - S2: a 401 for the stored token;
  - S3: an attempt sent twice;
  - S4: sign-out against a server that never answers;
  - S5: malformed answers;
  - S6: unknown facts and a large snapshot (P8D-01);
  - S7: late refresh answers;
  - S8: the allowlist;
  - S9: no live record;
  - S10: `accountRefused`;
  - S11: the User-Agent and no bearer at sign-in;
  - S12: timeouts;
  - S13: the token in no reply or error;
  - S14: update generation and header rewrite;
  - S15: the instance gate;
  - S16: the start reconcile.
- **C1-C10:** `session.rs` clock and codec units:
  - C1: natural expiry;
  - C2: a live rollback;
  - C3: an ended rollback keeps the elapsed time;
  - C4: the D4 #4 boundary;
  - C5: 60 days closed after expiry;
  - C6: `device_expiry`'s offset, cap and minimum;
  - C7: the refresh `min`;
  - C8: the `lastSeen` step;
  - C9: Newer is not deleted;
  - C10: garbage is deleted.

### 8.0 Base

**The base.**
- Branch from the phase 7 branch after 7u.
- An earlier start merges windows-ci (which contains release), images, window, settings and local copy, with conflicts resolved as 7u resolves them. The main one is `ServerClient::new`'s two forms. Rebase when 7u lands.

**Before any phase 8 change,** one dispatch run must be green. That is the baseline.

### 8.1 Record and credential thread (Rust modules, not yet wired)

- **Files:**
  - `src-tauri/src/session.rs` (new: codec, facts, `fit`, clock rules, `Sessions`);
  - `secure.rs` (bytes, the new name);
  - `lib.rs` (the credential user from the identifier and the authority).
- **Tests:**
  - C1-C10;
  - codec, facts and budget units;
  - `tests/windows_store.rs`, with unique names and cleanup in Drop:
    - **W1:** a 2,400-byte record with non-ASCII text round-trips through a new handle, and its persistence reads Local;
    - **W2:** `encode` refuses 2,401 bytes, and the store itself refuses a raw 2,561-byte secret;
    - **W3:** a UTF-16 blob under the new name loads as garbage and is deleted;
    - **W4:** two identifiers and two ports on one host make four credentials, and deleting one leaves the rest;
    - **W5:** 32 tokio tasks run 200 rounds of `replace(Tn)` against stale `forget_if(Tm)`, and the last replacement survives;
    - **W6:** a double delete is Ok, and `take` on an empty store gives None;
    - **W7:** the target name is exactly `desktop-session:<identifier>@<host[:port]>.UNIIVERSE`.
- **Windows:** `cargo test --locked` (`desktop.yml:249-252`) runs W1-W7 against the real Credential Manager, and the clock units. The commands are unchanged, so the native check must stay green as it is.
- **Level:** tested locally (keyutils and mock), then tested on Windows, then CI.

### 8.2 Commands wired

- **Native files:**
  - `commands.rs`;
  - `server.rs` (network only, the allowlist);
  - `lib.rs` (`Shell`);
  - `images/mod.rs` (`empty_trash_now`);
  - `error.rs` (`invalid`);
  - `updates.rs` (the token from `live_token`).
- **Page files:** `platform/native.ts`, `native.test.ts`.
- **Native check:**
  - the synthetic server's new shapes;
  - the assertions at `:1172-1175`, `:1210-1214`, `:1225-1234`, `:1238-1244`, `:1252` and `:1254-1260`: the attempt id, `state`, the `{ok:true}` reply, `ended`, `serverTold`, the action path and GET refused;
  - `native-check-win32.cs` gains CredReadW and CredDeleteW, which answer booleans only.
- **Tests:**
  - S1-S16;
  - `native.test.ts`: `ended` and `signedOut` call `onSignedOut`, and a bare 401 does not;
  - `client-version.test.ts`, unchanged;
  - N3, N4, N9, N13.
- **Windows:** `cargo test` and the updated native check (P8D-04: green at every step).
- **Level:** as 8.1.

### 8.3 Proxy, timeouts, version

- **Files:**
  - `Cargo.toml` (reqwest `system-proxy`);
  - `server.rs` (`.no_proxy()` for loopback, `Timeouts`);
  - `tests/proxy.rs`, `tests/proxy_windows.rs`;
  - `desktop.yml` (a step).
- **Tests:**
  - `tests/proxy.rs` runs in its own binary, because the environment is process-wide. An https origin goes through `HTTPS_PROXY` to a recorder that sees the CONNECT. A loopback origin is never proxied, even with ALL, HTTP and HTTPS set.
  - `tests/proxy_windows.rs` is marked `#[ignore]` and run by a new Windows step with `UNIIVERSE_REGISTRY_PROXY_TEST=1`. It:
    - saves HKCU Internet Settings `ProxyEnable`, `ProxyServer` and `ProxyOverride`;
    - checks routing through a static proxy;
    - checks that a per-protocol value goes direct;
    - restores the values in Drop and in an `if: always()` step.
  - S11, S12.
- **Level:** tested locally (the environment case), then tested on Windows (both cases).

### 8.4 Navigation backstop and autofill

- **Files:** `links.rs` (`classify`), `tauri.conf.json`, `tests/config.rs`.
- **Tests:**
  - `links.rs` units for `/api`, `/api/x`, `/apix` (allowed) and other origins;
  - `answers_document_request` for `/api/*`;
  - the config key;
  - N8's script half.
- **Windows:** `cargo test`; N8 in the native check.
- **Level:** tested on Windows.

### 8.5 The page's start, the gate, the notice, the Q2 name

- **Needs:** 7o (start screen, and start.ts with `openCopy`).
- **7n additions made here:** `Seal.account` with `parseSeal`; `unsealCopy(root)`; `openCopy` refusing another account.
- **Files:**
  - `platform/start.ts`, `start-inputs.ts` (and the test flavor's);
  - `start-decision.ts`, `device-marks.ts`, `wipe.ts`, `refusing-db.ts`;
  - `router/document.ts`, `router/session-gate.ts`, `router/app.tsx`;
  - the start-screen kinds;
  - `copy-files.ts`, `copy-lifecycle.ts`;
  - `build-constants.d.ts`, `vite.config.ts`, `fallbackProductName()`, `brand-frame.tsx`, `privacy/page.tsx`, `src/lib/platform.test.ts`.
- **Native check:** `:1268-1290` becomes "signed out: `/` goes to `/login`; no copy exists".
- **Tests:**
  - `start-decision.test.ts`: every row, with no open of a mismatched seal and no deletion on storeError or unreadable;
  - `device-marks.test.ts`;
  - `wipe.test.ts`: interrupted after each of its six steps, the next start completes the wipe and opens nothing of the previous member;
  - `session-gate.test.ts`;
  - `start-inputs.test.ts`, with its changed rules;
  - `server-facts.test.ts` (`FACT_FIELDS`);
  - e2e specs with a fake shell (the release flavor in Chromium, with `__TAURI_INTERNALS__.invoke` defined by `addInitScript`; test-only). They cover:
    - the signed-out redirects;
    - `/privacy` with the installation name;
    - no OPFS entry while signed out;
    - on `/login`, the only database call is the branding read, refused, with the installation name shown (P8D-11);
    - the notice before the first copy;
    - a switch from A to B after A's session with a copy, and after A's session without one;
    - a wipe left interrupted, then resumed.
  - N1 and N12.
- **Windows:** the native check (N1, N12, the updated `:1268-1290`); the e2e specs (Chromium, not counted as Windows).
- **Level:** tested locally, then the signed-out start and the notice tested on Windows, then CI.

### 8.6 Sign-in seam

- **Files:**
  - `src/lib/desktop-actions.ts`;
  - `apps/desktop/build/server-actions.ts`;
  - `platform/server-actions.ts` (`onDevice`);
  - `platform/sign-in.ts`.
- **Tests:**
  - `desktop-actions.test.ts`: three disjoint lists;
  - `build/server-actions.test.ts`: the stub calls `__onDevice`, and the map's keys equal the list;
  - `sign-in.test.ts`:
    - every outcome gives a message;
    - `next` goes through `safeReturnPath`;
    - one attempt id per submit;
    - the password never appears in the returned state;
    - `accountRefused` wipes in place, and nothing else does;
  - e2e specs: a wrong password shows the server's text; a temporary password lands on `/welcome` with no copy;
  - N2.
- **Windows:** N2.
- **Level:** tested on Windows (N2).

### 8.7 Sign-out

- **Files:** `platform/sign-out.ts`, plus 7n's `unsealCopy` if it was not added in 8.5.
- **Tests:**
  - jsdom `sign-out.test.ts`: form action, submitter `formaction` and `formmethod`, method and origin; React function-action forms untouched;
  - e2e specs:
    - sign-out from the account menu;
    - a failing `sign_out` leaves an unsealed copy, which the next start deletes;
  - N7, and N8's form half.
- **Windows:** N7, N8.
- **Level:** tested on Windows.

### 8.8 Refresh and expiry while open; `SESSION_ACTIONS`; the setup notice

- **Files:** `platform/session-watch.ts`, `platform/server-actions.ts`, the `setupOnWebsite` kind.
- **Tests:**
  - `session-watch.test.ts`, with fake timers and steps of 2^31−1 ms;
  - `server-actions.test.ts`: `SESSION_ACTIONS` refresh, then `loadDocument`; a stale 401 can be retried;
  - N5, N6.
- **Windows:** N5, N6.
- **Level:** tested on Windows.

### 8.9 Test-shell checks

- **Needs:** 7j.
- **Covers:** N10 (D4 #5 with markers and the autofill control) and N11.
- **Level:** tested locally (WebKitGTK, test mode), then tested on Windows.

### 8.10 Local-server mode (L1-L13)

- **Needs:** server.md's endpoints, the seed, and `local-server.mjs`.
- **Windows:** a separate job with PostgreSQL 17.12.
- **Level:** tested locally (Linux, PostgreSQL 16), then tested on Windows. This is phase 8's exit item: "the native check runs against the real endpoints on a local server".

### 8.11 Security review

- Several reviewers (CLAUDE.md §8), covering at least:
  - P1 to P23;
  - the `accountRefused` disclosure (R15);
  - the 7-day default retention;
  - the Q2 name mechanism.
- Each finding is fixed with a regression test, at the level of the test that shows it.

### 8.12 Records

**One new ADR** (the next free number after 7t's) amends:
- **ADR 0002:** `sign_in(attempt, …)`; `session_status(refresh?)` and its answer; the `server_request` allowlist; the `invalid` kind; the instance-lock gate; no new command.
- **ADR 0006:**
  - the record and its name;
  - the ended state: a 401 or an expiry hides the copy;
  - sign-out deletes locally first;
  - refused sign-ins delete nothing, except `accountRefused`, which keeps line 33's deletion;
  - a refresh never extends a session;
  - the clock rules.
- **ADR 0012:** sign-in goes through native; the `callId`.
- **ADR 0013:** `NATIVE_ON_DESKTOP`; the Q2 branch.
- **ADR 0016 (window lane):** `links.rs` refuses `/api/*`.

**Also:**
- 7n's contract (section 6);
- TESTING.md rows: the native check's modes, the registry step, and PostgreSQL 17 on Windows;
- PLAN §8 rows: close 411, 412, 415 (the sign-in part) and 417, and update 440. `accountRefused` empties a refused member's copy at sign-in, and sign-out leaves no sync state.

---

## 6. What phase 7 must deliver first

| Sub-step | State | What phase 8 uses | Change phase 8 needs |
|---|---|---|---|
| 7u, with windows-ci (7v, D5) | Not merged. `desktop.yml` is only on windows-ci 054077f | The base branch with the workflow | Resolve `ServerClient::new` (release, three arguments; images, two). Phase 8 replaces it with `new(origin, version, timeouts)` anyway |
| 7n | Built, df644db | `currentCopy`, `deleteCopy`, `openCopy`, `classify`, the recovery log | Made in phase 8 and recorded with 7n's contract (ADR 0017): `Seal.account` (and `parseSeal`); `unsealCopy(root)`; `openCopy` refuses a copy sealed for another account; session deletions call `deleteCopy` directly and skip I2's control check; `deleteCopy` leaves IndexedDB and localStorage, which `wipe.ts` clears |
| 7o | Unbuilt | The start screen; start.ts with `openCopy`; db-connect stages | A start-screen kind union that phase 8 extends, with actions (Retry, Open the website, Sign out); a start.ts whose session step can come before `openCopy`; the start timeout for the PGlite hang noted in D5 |
| 7i | Built, 34ed17c (parts 1-2) | `navigate`, `prepareInitial` | The gate goes in (`router/session-gate.ts`), and `router/document.ts` is added |
| 7j | Unbuilt | The test shell (`app.uniiverse.desktop.test`); `--build release|test` | N10 and N11 need it, with the demo image's copy in the test shell |
| 7k part 2, 7l desktop part | Built, settings 6bfbba5 | `readServerFacts`; the 426 as `outdated`; `websiteAddress()` | `SERVER_FACT_FIELDS` exported; the installation-name constant beside `__UNIIVERSE_SERVER_ORIGIN__` |
| 7q | Built, images c2274a8 | `signed_in` and `signed_out` | `Images::empty_trash_now`; the image session through `live_token` |
| 7s | Unbuilt | Native check additions | Phase 8's native-check edits rebase on them |
| 7t | Unbuilt | ADR numbering, TESTING.md | Phase 8's ADR takes the next free number |
| 7r | Unbuilt | Nothing | – |

---

## 7. Questions that need the owner

1. **First-time setup on the desktop** (product-visible).
   - **Recommended:** a member who still needs setup (after any temporary-password step) is sent to the website to finish it, then returns (3.15).
   - **The alternative:** phase 9 carries setup data to the device, through a new endpoint or a wider copy. That widens what a new member's device holds, against D4's narrowing.
2. **Only if the security review rejects `accountRefused`'s disclosure:** may ADR 0006:33's "deleted first … if the server refuses the account" be dropped? Without it, a deactivated member's hidden copy lasts until D4 #4's limit or until a different member signs in. That lowers agreed security, which keeps it with the owner (ADR 0019:12). Until the owner answers, ADR 0006 stays as written.

---

## 8. Alternatives rejected

| Alternative | Why it was rejected |
|---|---|
| A seventh command, with a session id on every request (Design 1) | It widens ADR 0002's surface for no gain: every account change reloads the document, and one process holds the credential |
| Deleting the copy on an early 401 (Design 1) | It reverses ADR 0006:33 and D1's queue across an expiry (ADR 0019:22-23), and depends on the device clock |
| The snapshot in action answers (Design 2's S5) | It changes ADR 0012's envelope and breaks the rule that only start.ts writes the session (C3) |
| Design 2's `forget_local`/`end` split, and exempting GET `/session` from the version gate (Design 1) | Both break `client-version.test.ts`; the exemption also breaks AW3 |
| Refusing a sign-in over 256 bytes of facts or 1,024 bytes of snapshot (the judged design) | It strands every installed desktop after an additive server change (P8D-01) |
| A deny rule for the session paths in `server_request` (the judged design) | A query or a trailing slash gets past a string rule (P8D-05). The allowlist on the joined path also covers paths added later |
| Native `previousUserId` and `wipeOwed` (P8D-07's suggestion) | It needs a "wipe done" call from the page to native: a new command or argument. The page-side owner mark, removed first and written last, gives the same guarantee within ADR 0002 |
| A named mutex or lock file around each credential job (P8D-08's first suggestion) | It is Windows-specific code for a case the instance lock already excludes. Without the lock, the copy cannot open either, so refusing costs nothing |
| A native marker for the encryption notice (P8D-02's suggestion) | It needs a new command. The localStorage marker holds no personal data, and the wipe keeps it |
| The notice for each member | ADR 0019:45 says "each PC" |
| An owner question instead of `accountRefused` (P8D-03, option 2) | ADR 0006:33 is accepted; option 1 keeps it with a server answer that a correct password gates. The question stays as the fallback (section 7) |
| The raw `userId` as the owner mark | localStorage's LevelDB logs keep removed values until compaction, and the D4 #5 scan searches for the account id. The tag avoids a self-inflicted finding |
| Treating every incompatible copy as another member's (P8D-07's suggestion) | It would wipe a member's own web storage after a PGlite upgrade. The mark decides; 7n rebuilds the copy either way |
| Wiping IndexedDB only at sign-out and on a member switch, now (P8D-10's suggestion) | Phase 8 has no outbox. Phase 12 owns the queue rules (ADR 0019:23); `keep` and R12 record the contract |
| `set_password` (UTF-16) for the record | It halves the room under the 2,560-byte limit |
| `clear_all_browsing_data` for the wipe | It returns before the data is gone (tauri 2.13.0 `webview/mod.rs:2540`) |
| Opening a copy for unfinished setup (Design 1) | The copy cannot serve the setup step (`catalogue.ts:24-26, 100`; `guards.ts:30-35`) |
| zeroize | No property gained; other copies of the token exist anyway |
| Basing steps 8.1-8.4 on release + images (the judged design) | That branch has no `desktop.yml`, so nothing would run on Windows (P8D-04) |

---

## 9. The skeptic's findings and their resolution

All eleven were checked against the current heads. **None was rejected**; P8D-10 holds in part. Three take a different mechanism from the one the skeptic suggested, with reasons in section 8: P8D-02 (a localStorage marker kept by the wipe, not a native one), P8D-07 (a page-side owner mark, not native `previousUserId`), and P8D-10's IndexedDB part (deferred to phase 12, since phase 8 has no outbox). P8D-03, P8D-08 and P8D-11 take one of the skeptic's own options.

| Finding | Verdict | What I checked | Resolution |
|---|---|---|---|
| **P8D-01** Size caps on facts and the snapshot strand desktops | Holds | The contract allows new optional fields (settings `platform/server-facts.ts:16-19`; `src/server/desktop/server-facts.ts:13-16`). The update check needs a session (`updates.rs:10-12, 73-77`; `proxy.ts:63-66`) | 3.1: facts reduced to `FACT_FIELDS`, unknown fields dropped; no refusal for size or unknown fields; a snapshot that does not fit is stored as null, and a start refreshes online first (`refreshFirst`, `connectionNeeded`); retention at the top level; a cross-language `FACT_FIELDS` test; S6; the server budget test (3.18, item 8) |
| **P8D-02** D4 #1's notice is missing; D4 #3 is unplaced | Holds | ADR 0019:45, :47, :51, :59; the judged design has no screen, row or test | 3.11: row 13, `encryptionNotice`, a device marker kept through wipes, P21, N12, L3, e2e spec. D4 #3 goes to local-protection.md (the catalogue; `catalogue.ts:56, 85-92`) |
| **P8D-03** ADR 0006:33's refused-account deletion was dropped as a "refinement" | Holds | ADR 0006:33; ADR 0019:12, :24; `users.ts:176-183` (inactive and wrong password are indistinguishable today) | Option 1: the server's `accountRefused` after a correct password, with equal work (3.18, item 3); native `take_if_user`; an in-place wipe; S10, L9. ADR 0006 is kept. The disclosure goes to the review (R15), with owner question 2 as the fallback |
| **P8D-04** The Windows-first plan cannot run | Holds | `desktop.yml` exists only on windows-ci (checked across all lanes, `uniiverse-2.0` and `main`). The native-check lines that phase 8 breaks (2.4) | 8.0: base on 7u, or an early merge that includes windows-ci. Every step updates the native-check assertions it changes (8.2, 8.5), so each Windows run is green |
| **P8D-05** The refusal can be bypassed with a query | Holds | `server.rs:144, 152-154, 159` | An allowlist on `(method, url.path(), url.query() == None)`; S8; N9 with the query, trailing-slash and GET cases |
| **P8D-06** An update check in flight restores the old bearer | Holds | `commands.rs:103-133`; `Update.headers` and `download_url` are public (`updater.rs:794, 806`) | `generation`, read before the token; the result is stored only if unchanged; `rewrite_authorization` at install; `token_for_updates` replaced by `live_token`; S14 |
| **P8D-07** The member-switch wipe is keyed to the seal | Holds | `copy-files.ts:92-96, 99-114, 210-240` | The owner mark: removed first, written only after a complete wipe; an absent or different mark wipes, whether or not a copy exists; the copy deleted last; the seal's account as a cross-check; `wipe.test.ts` interrupted at every step. The suggested native `previousUserId` was not adopted (section 8) |
| **P8D-08** Two processes can race on the credential | Holds | `instance.rs:48-51, 57-73, 151-165`; `window.rs:36-54` | The skeptic's second option: session commands refuse without `InstanceLock` (3.2); S15. The named mutex was not adopted (section 8) |
| **P8D-09** Pictures are not reconciled at start | Holds | `commands.rs:60-91` are the only hook callers; `store.rs:567-569` keeps session folders | The first status reconciles (3.4); S16, N13 |
| **P8D-10** Same-member paths delete beyond the decisions | Holds in part | The judged design's rollback and garbage paths end in none, and none wipes IndexedDB. Phase 8 has no outbox yet | A clock moved back keeps the ended record and the hidden copy, with the shift rule (3.3); a newer record version stops with nothing deleted (row 2); garbage still fails closed. In phase 8 none still wipes everything; the queue rule is recorded for phase 12 (R12, `keep`) rather than built now |
| **P8D-11** "/login is never queried" contradicts the Q2 fallback | Holds | `brand-frame.tsx:9-16`; `login/page.tsx:16-33` | The assertion becomes: the only database call on `/login` and `/privacy` is the branding read, refused, with the installation name shown (3.17, 8.5) |
