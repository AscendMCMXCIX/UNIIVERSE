# Phase 8: protecting the local copy across identity changes, and D4's five additions (final design)

- **Date:** 11 Dec 2026.
- **Read at:** foundation 74a4a02, release-build 2c9aa8f, window-shell 34ed17c, images f0cc092, settings 6bfbba5, local-copy df644db, windows-ci 054077f, decision-register add31ae (which merges plan-consolidation ad2dc92, with ADR 0020). Sibling designs: `server.md` and `desktop-session.md` in this folder (11 Dec, 00:54).
- **Verification level of everything below:** designed. Nothing here is implemented. Code claims come from reading the code (file:line). Tauri, wry and WebView2 claims come from the crates in `~/.cargo/registry` (file:line) and from Microsoft's pages, read on 11 Dec 2026.
- **As built (20 Dec 2026):** phase 8 built this design; it is merged at `7badcb6` on `2.0/phase-8-desktop-sessions` (#411). ADR 0031 records the build, and where it and the text below differ, ADR 0031 holds. The differences:
  - a start that cannot read `web-folder.json` acts on nothing: row 11 writes, ends, takes out and sweeps nothing, and the start falls back with the folder check unknown (RV-F2-2). So **Damaged** (§3.1) means only a file that does not parse or is not a regular file;
  - the first status keeps a member's pictures only in a folder that member owns; where the start settled no folder, only on a Disk start (RV-F2-R1);
  - §3.5's claim row is pinned by `crash_points_claim` (RV-F2-3);
  - F4 and LP3's LM15 count where each interrupted sign-out stopped, and cut one sign-out after each of its steps with a cut switch compiled into the native check's WebDriver builds alone (RV-F2-1);
  - §3.7's `empty_trash_now` is gone: the restarted process's start empties the trash (K2).

---

## 1. Scope

**In this design:**
- **Where each member's web data lives on a PC, and how it is removed** when the identity changes: sign-out, a different member's sign-in, D4 #4's age limit, and a missing or damaged record of it.
- **The native start decision.** It runs before the window exists, because WebView2's data folder is fixed when the window is built.
- **The order of the local steps of sign-in and sign-out,** and what each interrupted step leaves (skeptic findings P8-SIGNOUT-NATIVE-LAST and P8-RECORD-WRITE-RACE).
- **D4's five additions** (ADR 0019:44-51):
  - #1: the advice text, and the install instructions that carry it;
  - #2: autofill off. `desktop-session.md` builds it; this design tests it;
  - #3: `players.notes` leaves the copy;
  - #4: what the age limit does to local data;
  - #5: the Windows test of what sign-out leaves.
- **The Windows checks** for all of these, and the one harness change they need: attaching to the app instead of letting msedgedriver launch it.
- **Refused sign-ins:** why the choice needs the owner, and what is built until they answer.

**Elsewhere:**
- **`server.md`:** the endpoints; `d1.` tokens; `sessions.client`; the refusals; `facts.changeLogRetentionDays`; the server side of the pending end.
- **`desktop-session.md`:**
  - the credential record and its thread (`Sessions`);
  - the session commands and the clock rules;
  - the page's start, gate, sign-in seam, refresh and expiry;
  - the native check's local mode.
  - Section 3.14 lists what this design changes in it.
- **Phase 9:** the sync; the capture migration; the catalogue's other scope questions (`docs/2.0/SYNC.md` §14).
- **Phase 12:** the outbox, and what happens to a queue whose folder is removed (section 3.8).
- **Phase 16:** what uninstalling leaves. Microsoft expects the uninstaller to remove the app's user data folders ("Manage user data folders", updated 2 Sep 2026).

**Decisions applied:**
- ADR 0004 (the copy at rest).
- ADR 0006, with D1 = option A (ADR 0019:18-25).
- D4 (ADR 0019:27-59).
- ADR 0002: no new command, no new permission.
- ADR 0020: this phase is high risk (authentication, privacy). It gets comprehensive review, and documents are updated when the phase ends.
- PLAN §1's verification levels.

---

## 2. What exists today

### 2.1 The native shell

**The window and its data folder.**
- One window, built once in `window.rs` setup (window-shell 34ed17c, `window.rs:36-105`):
  - the instance lock comes first (`:41-54`). `Launch::Continue(None)`, at `:51`, means the process runs without the lock; `Launch::Exit` is at `:53`;
  - then `WebviewWindowBuilder::from_config` (`:70`) and `.build()` (`:89`).
- **No data directory is set.** So Tauri uses the app's local data folder (tauri-2.13.0 `manager/webview.rs:579-602`):
  - that is `%LOCALAPPDATA%\app.uniiverse.desktop` (`tauri.conf.json:5`);
  - WebView2 creates `EBWebView\` inside it;
  - wry passes the folder to `CreateCoreWebView2EnvironmentWithOptions` (wry-0.58.2 `webview2/mod.rs:336-340, 392-394`).

**Other files in that folder:**
- `instance.lock` (`instance.rs:21`);
- `window-state.json` and its `.tmp` (`window_state.rs:40, 42`), written atomically: sync, then rename (`:164-187`);
- `image-cache\` (images f0cc092, `images/store.rs:33`).
- On Windows, `app_cache_dir()` is the same folder, because `dirs` takes the cache folder to be the local data folder (dirs-7.0.0 `win.rs:7, 11`).

**Closing the window ends the process.**
- `CloseRequested` only saves the window state (`window_state.rs:773-778`).
- When the last window is destroyed, tauri-runtime-wry asks to exit, and exits unless that is prevented (tauri-runtime-wry-2.13.0 `lib.rs:4449-4463`).
- The app has no `RunEvent` handler (images `lib.rs:95`).
- So a sign-out still running when the window closes dies with the process.

**Restart.**
- `update_install` saves the window state, then calls `app.restart()` (window-shell `commands.rs:93, 99`).
- `AppHandle::request_restart` (tauri `app.rs:723-732`) restarts at `RuntimeRunEvent::Exit` (`:1539-1545`). That comes after `cleanup_before_exit`, which hides the windows on Windows (`:1218-1229`).
- `process::restart` spawns the binary, then exits (`process.rs:74-89`).
- A second process waits for the lock in 100 ms steps, for up to 5 s (`instance.rs:86-89`, `Wait::SHELL`). A hidden first window answers `NotYet` to `bring_to_front`.

**The session (images f0cc092).**
- `sign_in` is at `commands.rs:60-75` and `sign_out` at `:79-91`.
- `ServerClient::request` (`server.rs:285`) deletes the stored token on any 401 (`:303-305`).
- `session_key` (`:65-67`) derives the private picture folder's name from the token.
- `Shell` and `Images` are managed before setup runs (`lib.rs:75, 79, 85`).

**Pictures.**
- `signed_in` is at `images/mod.rs:371-386` and `signed_out` at `:391-400`. Each moves the old partition to the trash, and the trash is emptied in the background (`:416-420`).
- The layout is `v1/private/<32-character session key>` (`store.rs:9, 48`).
- `prepare`, at first use, keeps 32-hex session folders (`store.rs:551, 574-575`).

**Autofill.** `tauri.conf.json` has no `generalAutofillEnabled` (`:15-30`), so WebView2's general autofill is on: tauri-utils-2.11.0 defaults it to true (`config.rs:2868`).

**Dependencies.**
- Direct: `ring` 0.17 (`Cargo.toml:35`) and `windows-sys` 0.61 (`:44`).
- Through Tauri only: `webview2-com` 0.39.1 and `windows-core` 0.62.2 (`Cargo.lock:4298, 4400`).

### 2.2 The page and the copy

- `start.ts` opens the database before it reads the session (release 2c9aa8f, `start.ts:23-28`, then `:31`).
- **The copy's files (local-copy df644db):**
  - `COPY_FORMAT = 1` (`copy-files.ts:18`);
  - the `Seal` has no account (`:47-60`);
  - `deleteCopy` (`:230`) leaves IndexedDB and localStorage. Its comment names "phase 8's sign-out and change of member" (`:212`).
- **7n's record:**
  - phase 8 adds `account` to the seal (`local-db-lifecycle.md:46`);
  - "Phase 8 deletes the copy only through deleteCopy" (`:319`);
  - the outbox will be the IndexedDB database `uniiverse-outbox`, in the same web profile (§8).

### 2.3 Web and server code (settings 6bfbba5 unless noted)

**Player notes.**
- The players page shows a member their own profile only for administrators (`src/app/(app)/players/page.tsx:54`), and blanks `notes` (`:68-69`).
- No page or component renders player notes. `repositories/team.ts:29, 122` reads them, and `actions/privacy.ts:75` counts them.

**The catalogue (`src/sync/catalogue.ts`).**
- `players` omits only `public_profile` and `public_name` (`:85-92`, omit at `:90`). So `notes` is replicated to every member who may see the profile.
- The comment on `omit` says "The copy holds NULL" (`:46`). That is inaccurate: `apply.ts` writes only the columns it receives, so a new row gets the schema default (`""` for notes, `schema/team.ts:38`), and an existing row keeps its value (`src/sync/apply.ts:67-90`).
- `syncedColumns` drops omitted columns from pulls (`:210-213`; `src/server/sync/pull.ts:90, 190`).
- Capture compares rows without the omitted columns (`src/server/sync/capture.ts:41-43`). The capture triggers are installed only by tests today. Phase 9 turns them into a migration (`capture.ts:85-88`).

**Sign-in and accounts.**
- An inactive or unknown account is refused before its password is checked, against a stand-in hash, so the answer and its timing say nothing (`src/server/repositories/users.ts:176-183`).
- Reactivating an account restores it "with the same password" (`src/server/auth/account-admin.ts:186`).

### 2.4 Windows workflow and native check (windows-ci 054077f, not merged)

**When `desktop.yml` runs.**
- On a ready pull request whose paths match (`:50-57`), or by hand with `workflow_dispatch` (`:70`). Its header says "Never on a push or a schedule" (`:29`).
- So the brief's "push to `2.0/windows-check/<name>`" is out of date. A lane reaches Windows by dispatch, or through a ready pull request.

**What it runs.** The Windows job (`:170-174`, `windows-2025`) runs `cargo test --locked` against the real Credential Manager (`:249-252`), the desktop unit tests, the demo database image (`:255`) and the native check.

**Launch mode moves WebView2's data folder.**
- The native check starts sessions with `tauri:options` (`native-check.mjs:593`). tauri-driver maps them to msedgedriver's launch mode (tauri-driver-2.2.0 `server.rs:51-71`).
- msedgedriver sets `WEBVIEW2_USER_DATA_FOLDER` on the app it launches. The browser ran in a scoped folder under `C:\Windows\SystemTemp` (commit b40d157; `native-check.mjs:56-60, 548-551`).
- Capabilities without `tauri:options` pass through tauri-driver unchanged (`server.rs:139-167`).

### 2.5 Vendor facts (read 11 Dec 2026)

**Microsoft Learn, WebView2 "Globals" (updated 22 Nov 2026).**
- Two things replace the folder the app chooses: the `WEBVIEW2_USER_DATA_FOLDER` variable, and the `UserDataFolder` policy under `Software\Policies\Microsoft\Edge\WebView2`.
- "The app is responsible to clean up the associated user data folder when it is done."

**"Manage user data folders" (updated 2 Sep 2026).**
- To keep users apart, "create a new user data folder (UDF) for each user, and delete the previous UDF".
- Before deleting, end the WebView2 session and wait for the browser processes to exit.
- Win32 apps' folders are not removed automatically.

**"Automate and test WebView2 apps with Microsoft Edge WebDriver" (updated 11 Sep 2026).**
- There are two modes: launch, and attach.
- Attach uses `debuggerAddress` against an app started with `--remote-debugging-port`.

**`ICoreWebView2Environment7::UserDataFolder`** returns the folder actually used (webview2-com-sys-0.39.1 `bindings.rs:16048`). **`ICoreWebView2Environment11::FailureReportFolderPath`** returns the minidump folder (`bindings.rs:14913`; Microsoft Learn, updated 22 Nov 2026).

**Tauri cannot guarantee clearing in place.**
- `clear_all_browsing_data` exists (tauri `webview_window.rs:2750`), but wry ignores its result (`webview2/mod.rs:1939-1951`).
- Tauri's own documentation says the data "is not necessarily gone" (`webview/mod.rs:2540`).
- `desktop-session.md`'s R3 lists what an in-place wipe leaves: LevelDB logs, `Web Data`, History, crash reports.

**Microsoft Support, "Device encryption in Windows" (no date shown).**
- The setting is at **Privacy & security > Device encryption**.
- If it does not appear, the device may not support it, or the account may be a standard user.
- It is turned on automatically when a device is set up with a Microsoft account or a work or school account, and not with a local account.

**Microsoft Support, "BitLocker Drive Encryption" (no date shown).** BitLocker is only on Pro, Enterprise and Education. To turn it on: search "BitLocker", choose **Manage BitLocker**, then **Turn on BitLocker**, as an administrator.

---

## 3. The design, by component

### 3.1 Web folders (`src-tauri/src/web_folder.rs`, new)

**The idea.** Each member's session on a PC gets its own WebView2 user data folder. When the identity changes, the app moves to a new, empty folder at a restart, and deletes the old one whole. Deleting the whole folder is the only way to remove everything WebView2 keeps: the copy in OPFS, IndexedDB (the future outbox), localStorage, sessionStorage, Cache Storage, cookies, History, `Web Data`, and LevelDB logs not yet compacted. It is Microsoft's own advice (2.5).

**Layout.**

```
%LOCALAPPDATA%\app.uniiverse.desktop\
  instance.lock             7h
  window-state.json(.tmp)   7h
  web-folder.json(.tmp)     this design: which folder is current, and whose it is
  webview\<16 hex>\         this design: the only WebView2 user data folder (WebView2 adds EBWebView\)
  image-cache\              7q
```

**`web-folder.json`.**

```json
{"format":1,"origin":"https://<server host>","folder":"<16 lowercase hex>","owner":null}
{"format":1,"origin":"https://<server host>","folder":"<16 lowercase hex>","owner":"<32 lowercase hex>"}
```

- **`owner`** is `owner_tag(session.userId)`: the first 16 bytes of `SHA-256("uniiverse-device-owner" ‖ 0x00 ‖ userId)`, in hex, using `ring::digest`. The derivation is the same as `desktop-session.md`'s `ownerTag` (§3.7).
  - Only the tag is stored, never the id.
  - It holds no token and no name.
- **`folder`** is 8 random bytes from `ring::rand::SystemRandom`. A new id is drawn again if that folder already exists.
- **Strict parsing.** `deny_unknown_fields`; at most 1 KiB.
  - `format` above 1 reads as **Newer**.
  - Anything else that does not parse reads as **Damaged**.
  - **Any change to this file, or to the allowed list below, raises `format`.** So an older build never takes a newer build's entries for strays.
- **The write** follows `window_state.rs:164-187`: write `.tmp`, `sync_all`, rename.

**Invariants.**
- **F1.** A folder has at most one owner in its whole life. The owner is set once, by claiming a fresh folder. Any other change of owner, to null included, makes a new folder.
  - So `owner: null` means the folder has never held a member's session.
- **F2.** The window only ever uses the current folder. A sweep removes every other folder.
- **F3.** `web-folder.json` is written in only two places, each re-reading the file first:
  - by the start, before the window exists;
  - under the identity lock (3.4), by `sign_in`'s commit or by `sign_out`.

**API.**

```rust
pub const STATE_FILE: &str = "web-folder.json";
pub const WEB_ROOT: &str = "webview";
pub const FORMAT: u32 = 1;
/// Every top-level entry the app writes in its local data folder. Adding one raises FORMAT.
pub const ALLOWED: [&str; 7] = ["instance.lock", "window-state.json", "window-state.json.tmp",
    "web-folder.json", "web-folder.json.tmp", "webview", "image-cache"];

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
#[serde(deny_unknown_fields)]
pub struct State { pub format: u32, pub origin: String, pub folder: FolderId, pub owner: Option<OwnerTag> }
pub struct FolderId(String);   // ^[0-9a-f]{16}$, checked on parse
pub struct OwnerTag(String);   // ^[0-9a-f]{32}$, checked on parse

pub enum Read { Missing, Damaged, Newer { folder: Option<FolderId> }, Ok(State) }
pub fn read(app_folder: &Path) -> Read;
pub fn write(app_folder: &Path, state: &State) -> std::io::Result<()>;
pub fn owner_tag(user_id: &str) -> OwnerTag;
pub fn new_folder_id(app_folder: &Path) -> FolderId;
pub fn folder_path(app_folder: &Path, id: &FolderId) -> PathBuf;   // <app>\webview\<id>

/// What the credential record says, after desktop-session's Sessions::load(now) has applied expiry,
/// the clock rules and D4 #4's deletion.
pub enum Holder { StoreError, Newer, None, Member { tag: OwnerTag, live: bool } }
pub struct Plan { pub state: State, pub write: bool, pub end_record: bool, pub sweep: bool,
                  pub pictures_out: bool, pub outcome: Outcome }
pub enum Outcome { Kept, Fresh, SignOutFinished, Condemned(Why), Reset(Why), Newer }
pub enum Why { OtherMember, NoRecord, Missing, Damaged, OtherOrigin }
pub fn plan_start(read: Read, origin: &str, holder: Holder, fresh: impl FnOnce() -> FolderId) -> Plan; // pure
```

### 3.2 The start (`window.rs` setup, between the instance lock and the builder)

**The decision.** The first matching row wins. The record is read through `desktop-session.md`'s `Sessions::load(now)`, with `tauri::async_runtime::block_on`: setup is synchronous, and the credential thread is not the main thread.

| # | `web-folder.json` | Record after `load` | Plan |
|---|---|---|---|
| 1 | (no instance lock) | – | No write, no sweep. The window uses the state's folder if it reads Ok, otherwise Tauri's default. Sign-in is refused, as `desktop-session.md` §3.2 refuses every credential job without the lock |
| 2 | Newer | any | No write, no sweep, nothing deleted. The window uses the folder named in the file. The status answers `newer`, and the page shows `updateNeeded` |
| 3 | Missing, Damaged, or another origin | StoreError or Newer | **Reset:** new folder, owner null; the record is not touched; sweep |
| 4 | Ok | StoreError or Newer | **Keep** the folder (whose record cannot be read). Sweep the other folders. The page shows `credentialStore` or `updateNeeded` |
| 5 | Missing, Damaged, or another origin | None, Member | **Reset:** new folder, owner null; end the record; sweep; pictures out |
| 6 | owner null | None | **Fresh:** keep the folder; signed out |
| 7 | owner null | Member | **Finish an interrupted sign-out:** end the record; keep the folder, which is fresh by F1; pictures out |
| 8 | owner T | Member with tag T | **Keep** (live, or ended and hidden) |
| 9 | owner T | Member with another tag | **Condemn:** new folder, owner null; end the record; sweep; pictures out |
| 10 | owner T | None | **Condemn:** new folder, owner null; sweep; pictures out |

**What each row covers.**
- **Row 10** covers D4 #4: `load` deleted an ended record hidden for at least its retention (3.12). It also covers a credential removed outside the app, a garbage record, and a claim interrupted before its record was written.
- **Row 9** arises only from a member switch interrupted between its two writes (3.4).
- **Row 7** arises only from a sign-out interrupted between its two writes, or from a credential that survived the loss of `web-folder.json`.
- **"End the record"** is `Sessions::take_to_pending()` (3.14). It moves a live token to the pending-end entry (`server.md` §3.16.3), then deletes the record. An ended record, which has no token, is just deleted.

**Order.** The order is fixed, so that every prefix of it is safe (3.5):
1. write `web-folder.json` when the plan changes it;
2. end the record;
3. when `pictures_out` is set, call `Images::signed_out()`. It renames the private partition into the trash;
4. start the sweep on its own thread (3.6);
5. build the window with `.data_directory(folder_path(...))` (tauri `webview_window.rs:1089`);
6. after the window: the folder check (3.3), then the pending-end retry in the background (`server.md` §3.16.3).

The start never touches the network. A condemned folder is unreachable from the moment the window is built on another folder. So D4 #4's "deleted at the next start, before anything is shown" holds even while the old folder's files are still being removed.

**Code at the insertion point** (after `window.rs:54`, before `:70`):

```rust
let start = web_folder::start(app, folder.as_deref(), app.try_state::<instance::InstanceLock>().is_some());
let mut builder = WebviewWindowBuilder::from_config(app.handle(), window_config)?;
if let Some(dir) = start.data_dir.clone() { builder = builder.data_directory(dir); }
// ... the existing builder calls (:71-88) ...
let window = builder.build()?;
web_folder::check_data_folder(&window, start.data_dir.clone(), app.state::<commands::Shell>().data_folder.clone());
web_folder::spawn_sweep(start.sweep);
commands::spawn_pending_end(app.handle().clone());
```

**Log lines.** Kinds and counts only, never a path, because paths name the Windows account. For example: `web folder: kept`, `web folder: condemned (no record)`, `sweep: 2 removed, 0 left`.

### 3.3 Windows: checking the folder WebView2 actually uses

**Why.** An environment variable or a policy can silently replace the folder (2.5). Then sign-out would delete the wrong folder and leave the member's data in place.

**How.**
- After `build()`, `window.with_webview` (tauri `webview_window.rs:2553`) gets `environment()` (tauri `webview/mod.rs:195-201`).
- It casts that to `ICoreWebView2Environment7` (`windows-core` `Interface::cast`) and reads `UserDataFolder`. The string is freed with `webview2_com::take_pwstr` (`pwstr.rs:136`).
- It compares `std::fs::canonicalize` of both paths.
- The result goes into `Shell.data_folder: Arc<FolderCheck>` (a `OnceLock<FolderState>` and a `tokio::sync::Notify`):

```rust
pub enum FolderState { Own, Elsewhere, Unknown }   // Unknown: the interface or the call failed
```

**What follows.**
- **`Own`:** nothing.
- **`Elsewhere` or `Unknown`:**
  - `sign_in` answers kind `dataFolder` and sends nothing;
  - `session_status` answers `{state: "blocked", reason: "dataFolder", server, updates}` for a live or ended record, so no copy is opened in the foreign folder;
  - with no record, the status stays `none`, so the sign-in page renders and the refusal shows when the form is sent;
  - `sign_out` still works.
- `sign_in` and `session_status` wait up to 5 s for the result. With none by then, the state is `Unknown`.
- **Not on Windows:** `Own`. WebKitGTK uses the data directory it is given (wry `webkitgtk/web_context.rs:32-43`).

**Also logged:** whether `FailureReportFolderPath` lies inside the web folder, as a boolean. Q1a already states that crash reports may keep earlier states (ADR 0019:51). This tells phase 14's privacy draft whether removing the folder also removes them.

**Dependencies.**
- `[target.'cfg(windows)'.dependencies]` gains `webview2-com = "0.39"` and `windows-core = "0.62"`. Both are already in `Cargo.lock` (`:4298, :4400`), at the versions Tauri uses, so the types are the same.
- A different version would not compile: the type check is the guard.
- No command or permission changes (ADR 0002).

**Launch mode.**
- msedgedriver's launch mode always reads `Elsewhere`. So a check that only renders pages still works, and a check that signs in must attach (3.13).
- One code path ships and is tested. No build carries an exception.

### 3.4 Identity changes while the app runs

**Additions to `Shell`** (`desktop-session.md` §3.4):

```rust
pub identity: tauri::async_runtime::Mutex<()>,   // held only around local writes, never across the network
pub identity_epoch: std::sync::atomic::AtomicU64, // +1 at every sign_out and every sign-in commit
pub restarting: std::sync::atomic::AtomicBool,     // set once a restart is due
pub data_folder: Arc<FolderCheck>,
```

While `restarting` is true, `session_status`, `server_request` and `update_check` answer kind `restarting` and send nothing. The page shows `signingOut` or "Opening…".

**`sign_in`.** This is the commit inside `desktop-session.md` §3.4 step 4, after its strict checks of the 200. The epoch is read in step 3, before the request is sent.
1. Take `identity`. If `identity_epoch` changed while the request was out, the answer is discarded:
   - the new token goes straight to the pending end;
   - the reply is kind `sessionChanged`;
   - nothing is written.
2. Re-read `web-folder.json`. Let `tag = owner_tag(session.userId)`.
3. **Same owner** (`owner == tag`): `replace(live)`. The folder is kept: the same member back after an expiry, with the hidden copy and, from phase 12, its queue (ADR 0019:22-23).
4. **Claim** (`owner == null`): write the state with `owner = tag`, then `replace(live)`. No restart, because the folder is fresh (F1).
5. **Switch** (another owner):
   - write the state with a new folder and `owner = tag`, then `replace(live)`;
   - set `restarting`;
   - reply `{status: 200, body: {ok: true}, restarting: true}`;
   - then `window_state::save_now`, hide the window, and after 100 ms `request_restart()`.
   - The old folder, the other member's hidden copy (ADR 0006:33's first clause), is removed by the next process's sweep.
6. **If the state cannot be written,** no record is written. The new token goes to the pending end, and the reply is kind `storage`.
7. Add one to `identity_epoch`.

**`sign_out`.** Native first. It replaces `desktop-session.md` §3.4's sign-out steps 2-5.
1. Take `identity`, and add one to `identity_epoch`.
2. Write the state with a new folder and `owner: null`. If this fails, it is logged and the steps go on: the next start's row 10 reaches the same end.
3. `Sessions::take_to_pending()`. If this fails, the steps go on: the next start's row 7 finishes it.
4. `Images::signed_out()`.
5. Set `restarting`, `window_state::save_now`, hide the window.
6. Reply `{restarting: true}`, then call `request_restart()` after 100 ms.

`sign_out` never waits on the network. The next process sends `/session/end` with the pending entry (`server.md` §3.16.3), and `sign_in` waits for that attempt first. A repeated `sign_out` is harmless: it makes another fresh folder.

**The page (`platform/sign-out.ts`).** This replaces `desktop-session.md` §3.13's `desktopSignOut`.

```ts
export async function desktopSignOut(): Promise<never> {
  await offerPendingChanges();            // phase 12 fills this; in phase 8 it resolves at once
  showStartScreen("signingOut");          // no actions; nothing local is deleted by the page
  try { await native.signOut(); }         // native writes, hides the window and restarts the process
  catch (error) { return showStartScreen("signOutUnfinished", error); }   // Retry calls desktopSignOut
  await delay(15_000);                    // only reached if the restart did not happen
  return showStartScreen("signOutUnfinished", new Error("restart"));
}
```

`installSignOutForms` stays as `desktop-session.md` designed it. There is no `unsealCopy` and no `loadDocument("/login")`.

**Unchanged from `desktop-session.md`.** A 401, expiry and a refresh never touch `web-folder.json`. A 401 hides (`forget_if`), and a late refresh cannot write after a sign-out or a switch, because `update_if` compares the token. An update's restart (7h) keeps the folder: start row 8.

### 3.5 What an interrupted step leaves

Every write order above has the same shape: the state first, then the record. So a cut after any step lands on a start row that finishes the change, or one that sees no change.

| Change | Cut after | Next start sees | Row | Result |
|---|---|---|---|---|
| Sign-out | nothing | owner T, record T | 8 | Still signed in, same folder. The sign-out never began |
| Sign-out | the state | owner null (new folder), record T | 7 | Record ended, pending end kept; signed out; old folder swept |
| Sign-out | the record | owner null, no record | 6 | Signed out; old folder swept |
| Switch | the state | owner B (new folder), record A (ended) | 9 | Record A deleted; new folder, owner null; B signs in again (B's unused server session ends at its 24 h limit) |
| Switch | the record | owner B, record B | 8 | B, in the new folder |
| Claim | the state | owner T, no record | 10 | Condemned: a fresh folder replaced by another, which costs nothing |
| Start rows 5, 7, 9 | the state | as row 7 or 6 | 7 or 6 | Finished at the following start |

### 3.6 The sweep

- **When it runs:** on a thread named `web-folder-sweep`, after the state is settled (rows 3-10). Never in rows 1 and 2.
- **What it removes:** every top-level entry whose name is not in `ALLOWED`, and every entry of `webview\` except the current folder. Phase 7's top-level `EBWebView\` is among them.
- **Links are never followed.**
  - Each entry is read with `symlink_metadata`. A symbolic link or a junction is removed itself (`remove_file` or `remove_dir`).
  - Real directories go through `std::fs::remove_dir_all`, which removes links without following them (Rust standard library documentation).
  - Names come only from `read_dir` of the app folder, and nothing outside it is touched.
- **Retries.** The previous process's browser processes may still be exiting, and Microsoft says to wait for them (2.5).
  - It retries after 0.5, 1, 2, 4 and 8 s, then every 15 s for 2 minutes.
  - Whatever remains is retried at the next start.
  - A partial removal is harmless: the folder is no longer reachable.
- **Output:** counts only.

### 3.7 Pictures

- 7q's session-keyed folders stay as they are.
- Rows 5, 7, 9 and 10, and `sign_out`, call `Images::signed_out()` before the window. `desktop-session.md`'s first-status reconcile and its `empty_trash_now` stay.
- D4 #5's "folders of members' pictures are empty" is checked by F6.

### 3.8 The copy, the page's wipe and phase 12

- **The seal keeps `account`** (`desktop-session.md`; `local-db-lifecycle.md:46`): within a folder, it is defence in depth. `deleteCopy` stays the way to repair damage.
- **Session deletions become folder removals,** not `deleteCopy`. This changes 7n's recorded contract (section 6).
- **The page's wipe is no longer the mechanism.** That covers `desktop-session.md`'s `wipe.ts`, the owner mark, the wipe in `decideStart` rows 3, 5 and 9, and `storageNotCleared`.
  - **Recommendation:** drop them from the merged plan.
  - If they stay, they still compose: every wipe row then acts on a folder that is already fresh, and none can touch another member's folder.
- **Phase 12:**
  - a queue lives in its member's folder;
  - it survives an expiry and a 401, because the folder is kept, as ADR 0019:23 needs;
  - it is removed with the folder at sign-out (after `offerPendingChanges`), at a member switch and by D4 #4;
  - if phase 12 wants to keep a queue across a switch, it adds a step before the switch's commit (3.4, step 5).

### 3.9 D4 #1: the advice (`apps/desktop/src/platform/device-advice.ts`, new; `docs/2.0/INSTALL.md`, new)

**The text.** No product name (Q4).

> **Protect the data on this PC**
>
> This app keeps a copy of your team's data on this PC, so that its pages open quickly. It shows the copy only after the server has answered, and hides it 10 minutes after it was last brought up to date. The app does not encrypt the copy. Anyone who uses your Windows account, the PC's administrators and programs you run can read it.
>
> If the PC is lost or stolen, only device encryption keeps the copy from being read. Check it now:
>
> 1. Open **Settings**, then **Privacy & security**, then **Device encryption**. If it is off, turn it on.
> 2. If you do not see **Device encryption** on Windows Pro, Enterprise or Education, search the Start menu for **Manage BitLocker**, and choose **Turn on BitLocker** for the drive Windows is on. If Windows asks how much of the drive to encrypt, choose the entire drive. Both need an administrator account.
> 3. Windows turns device encryption on by itself only when the PC is set up with a Microsoft account or a work or school account. With a local account it stays off until you turn it on.
>
> If neither setting is there, this PC cannot encrypt its drive. Then keep your Windows account locked with a password or PIN, and sign out of the app when you are done.
>
> Use your own Windows account, with a password or PIN. On a PC that other people use, sign out of the app when you finish.

- **Sources.** Steps 1 and 3 and the BitLocker steps are Microsoft's (2.5). "The entire drive" is ADR 0019:45's wording. Microsoft's page, read today, does not name the wizard's choice, so phase 8's review confirms it against Microsoft's BitLocker documentation.
- **The module.** `DEVICE_ADVICE = { title, paragraphs, steps, closing }`.
- **The notice screen.** The `encryptionNotice` start screen (`desktop-session.md` §3.11, row 13) renders it, with **Continue** and **Sign out on this PC**.
- **The install instructions.** `docs/2.0/INSTALL.md` is created with this section between `<!-- device-advice:start -->` and `<!-- device-advice:end -->`. Phase 16 writes the rest of the file around it (the register: `INSTALL.md` is written in phase 16).
- **How often it shows.** The marker stays in the folder's localStorage, so the notice shows once per web folder. That is before the first sync on each PC, as ADR 0019:45 asks, and again after each sign-out or member change.
  - That repeats the advice on shared PCs, where it matters most.
  - If acceptance finds it tiresome, the flag can move into `web-folder.json` through `sign_in`'s reply, with no new command.

### 3.10 D4 #2: autofill

- `desktop-session.md` adds `"generalAutofillEnabled": false` to the main window. The key exists (tauri-utils `config.rs:2789`), and the config rejects unknown keys (`:2306`), so a misspelt key fails the build.
- wry applies it with `SetIsGeneralAutofillEnabled` (`webview2/mod.rs:700-702`), through tauri-runtime-wry (`lib.rs:5042`).
- This design tests it on Windows: F6's `Web Data` part, and its calibration run with the key on.

### 3.11 D4 #3: `players.notes` leaves the copy

- **`src/sync/catalogue.ts:90`:** `omit: ["public_profile", "public_name", "notes"]`, with a comment: the website shows notes to no member (`players/page.tsx:68-69`); D4 #3 (ADR 0019:47).
- **`catalogue.ts:46`:** the comment becomes "The copy's column keeps its schema default on new rows; apply.ts never writes it."
- **`src/sync/apply.ts`, `writeRows`:** `usable` also drops `table.omit`, so the copy never stores an omitted column, even from a server built with an older catalogue.
- **What follows on the server.**
  - Capture then ignores notes-only updates (`capture.ts:41-43`), and pulls leave `notes` out (`pull.ts:90, 190`).
  - No migration: the capture triggers are installed only by tests until phase 9 (`capture.ts:85-88`).
  - No copy-format bump: no copy exists outside tests before phase 18.
- **Phase 9's catalogue design keeps the omission.** It owns the other scope questions (SYNC.md §14).

### 3.12 D4 #4: the age limit

- **Hidden time** is `desktop-session.md`'s `endedAt`, in the credential record, with its clock rules (§3.3). Moving the clock back keeps the time already observed hidden (P8D-10). `load` deletes the record when `now − endedAt ≥ retentionDays`.
- **Then start row 10 condemns the folder,** before the window is built.
- **`retentionDays`:**
  - comes from `facts.changeLogRetentionDays` in the latest 200 or refresh, an integer from 1 to 365 (`server.md` §3.12);
  - otherwise it is `DEFAULT_RETENTION_DAYS = 30`, which mirrors `CHANGE_LOG_RETENTION_DAYS` in `src/sync/protocol.ts`. A Rust test reads that file and requires the two to be equal.
  - It is a native value, not one of the page's `FACT_FIELDS`.
- **Why not `desktop-session.md`'s 7.** It would delete a member's hidden copy, and from phase 12 their unsent changes, while the server could still bring them up to date. ADR 0019:48 puts the limit at the server's own retention.

### 3.13 D4 #5 and the Windows checks (attach mode)

**Why attach.**
- Launch mode moves the data folder (2.4), so it cannot exercise web folders.
- After a restart, msedgedriver's session points at a process that has gone.

**How.**
- The native check starts the WebDriver build itself, with no `WEBVIEW2_*` variables.
- The build already carries `--remote-debugging-port=0` (`webdriver-build.mjs:45-54`).
- The check reads the current folder from `web-folder.json`, then the port from `webview\<id>\EBWebView\DevToolsActivePort`.
- It creates a session through tauri-driver's port with `{"browserName": "webview2", "ms:edgeOptions": {"debuggerAddress": "127.0.0.1:<port>"}}`. tauri-driver passes it through (2.4).
- After a restart it waits for a new process and attaches again.
- **Fallback:** if msedgedriver will not attach, the check drives the page over the DevTools protocol's WebSocket (`/json/list`, then `Runtime.evaluate`), using Node 24's own `WebSocket`.

**Rules for every check.**
- Output is counts and booleans only.
- Every scan runs after all the app's processes have exited. Processes are matched on the app folder in their command line, and only the count is printed.
- Markers are random for each run. They are searched for in UTF-8, UTF-16LE, percent-encoding and base64url, as `desktop-session.md` §3.19 does.

**The checks.** They run in local mode (`desktop-session.md` §3.19: its own Windows job, a local server on `127.0.0.1:3299`, seeded synthetic accounts).

| Check | What it verifies |
|---|---|
| F0 | **Step 1's probe, on phase 7's build:** attach works; `DevToolsActivePort` is under the folder in use; one WebDriver command answers; the same after a relaunch |
| F1 | An attached launch logs `data folder: own`, and `webview\<id>\EBWebView` exists. A launch-mode launch logs `elsewhere`; `sign_in` answers `dataFolder`; the local server logs no POST |
| F2 | Sign in on a fresh PC: the folder is claimed (the tag equals `owner_tag` of the seeded id: a boolean) and the id is unchanged. Close and relaunch: same folder, same `copyId` |
| F3 | Sign out from the account menu: <ul><li>a new process within 15 s, on `/login`;</li><li>`owner` is null and the id is new;</li><li>the old folder is gone within 60 s;</li><li>the main credential is absent (CredReadW, a boolean);</li><li>once the server's log shows `/session/end` with a bearer, the pending entry is absent</li></ul> |
| F4 | **The skeptic's case.** 10 runs. Each signs in, clicks sign-out, then sends `WM_CLOSE` (even runs) or `TerminateProcess` (odd runs) after a random 0-400 ms. After a relaunch, one of two states holds: <ul><li>signed in, same folder, credential present;</li><li>signed out, owner null, credential absent, old folder gone within 60 s.</li></ul> Never a mix |
| F5 | **A member switch:** <ol><li>A signs in and visits pages that show A's markers;</li><li>after an exit, a scan of A's folder must find them: the control;</li><li>A's session row is deleted by SQL, and a refresh hides the session;</li><li>B signs in, and the app restarts;</li><li>B is live in a new folder, and A's folder is gone;</li><li>after an exit, A's markers are found nowhere</li></ol> |
| F6 | **D4 #5.** <ol><li>Before sign-out, after an exit, the scan must find the markers in the current folder: the control;</li><li>after sign-out and the exit of every app process, nothing remains: no marker and no token in `%LOCALAPPDATA%\<identifier>`, `%APPDATA%\<identifier>` or files in `%TEMP%` newer than the run;</li><li>`image-cache\v1\private` and its trash are empty;</li><li>`Web Data` has no autofill row with the username marker, and `Login Data` no `logins` row. Both are read with `node:sqlite` from copies taken after the exit.</li></ol> **Calibration:** once, on a throwaway branch, the same run with autofill on must fail the `Web Data` part |

**The markers.**
- Until 7j's test shell carries the demo copy, they are in the username, the display name and the visited paths.
- With 7j, the demo copy's markers join, so the copy's own folder is covered.
- **D4 #3 on Windows** (a notes marker that must never appear, even in the control scan) lands with phase 9, which first sends server rows to a Windows copy.

### 3.14 What this design changes in the sibling designs

**`desktop-session.md`:**
1. **Sign-out** (§3.4, §3.13): native first, as in 3.4.
   - `SignedOut` becomes `{restarting}`.
   - `/session/end` goes through the pending end, sent by the next process.
   - `empty_trash_now` runs at the next start.
2. **`Sessions` gains `take_to_pending()`:** one job that writes the pending entry with a live token, then deletes the record. The pending entry's name carries the identifier, like the main record, so the test shell and the release build never share one: `desktop-session-end:<identifier>@<host>[:<port>]`. That replaces `server.md`'s `desktop-session-end@<host>`.
3. **`sign_in` step 4:** the commit of 3.4 (identity lock, epoch; same owner, claim, switch).
   - `SignInReply.restarting`.
   - New kinds: `dataFolder`, `sessionChanged`, `storage`, `restarting`.
4. **`sign_in` step 5** (`accountRefused`, `take_if_user`), S10, L9's deletion and P4's third clause wait for the owner (section 7). Until then, a refusal changes nothing.
5. **`SessionStatus`** gains `{state: "blocked", reason: "dataFolder"}`.
   - New start-screen kinds: `dataFolder` ("This PC's settings keep the app's web data in another folder, which signing out could not remove, so your session is not opened here", with **Sign out on this PC**) and `signingOut`, which has no actions.
   - *As built: the start's stop for `dataFolder` reads "The app's folder on this PC could not be prepared" (8s), since RV-F2-2 and RV-F1-1 widened the block beyond a settings redirect; the sign-in's refusal opens the same way and gives the steps: close and reopen the app, then an administrator's check for a policy, an environment variable or a link that moves WebView2's data folder (RV-E-B5, `acb6eb8`).*
6. **The page's wipe** (`wipe.ts`, the owner mark, the wipe rows, `storageNotCleared`): recommended to drop (3.8). R3 is settled by removing the folder. R12 becomes 3.8's phase 12 bullet.
7. **The notice marker** is kept per web folder (3.9).
8. **Retention:** `facts.changeLogRetentionDays`, with a default of 30 and its parity test (3.12). This replaces the top-level field and the default of 7.
9. **The native check:** checks that sign in, or that cross a restart, attach (3.13). The D4 #5 scans read the app's own folder, not msedgedriver's profile. N7, N10, L3, L6, L11 and L12 follow the restart and attach again.

**`server.md`:**
1. **§3.17's three deletions stand,** but "through `deleteCopy`" becomes "by removing the member's web folder".
2. **§3.17's amending record takes the next free number when it is written** (PLAN-phase8.md K14: the folders record, 0024 at the time of writing). ADR 0020 is now the risk-scaled review (add31ae); 0021 is the owner's record of 11 Dec, which reserves 0022 for connectivity. Its refusal clause is "proposed, awaiting the owner" (section 7).
3. **§3.16.3:** the pending entry's name as in item 2 above.

---

## 4. Security properties

| # | Property | How it is enforced | Test | On Windows? |
|---|---|---|---|---|
| LP1 | A member's web data is reachable only by that member's sessions | F1: one owner per folder for life, and a new folder for any change of owner. The start's table. The seal's account inside a folder | `plan_start_table` (every row and every store outcome); F2, F5 | cargo: Linux and Windows. F2, F5: yes |
| LP2 | Sign-out leaves none of the member's text in the app folder (D4 #5) | The whole folder is removed after the restart; the sweep; pictures out; the token moved to the pending end and cleared | F3, F6 with its control and its calibration; `sweep_*` tests | Yes |
| LP3 | An interrupted sign-out never leaves the member signed in after the next start, and never leaves the old folder reachable | State first, then record; start rows 6, 7, 10; the page deletes nothing | `crash_points_sign_out` (every prefix); F4 | Yes (F4; cargo in the Windows job) |
| LP4 | A late answer never brings an identity back, and the state file is never written concurrently | Writes only at start or under `identity`; the epoch; `update_if` and `forget_if` compare the token | `late_sign_in_after_sign_out`; `late_refresh_after_switch`; `commit_stress` (32 tasks, random delays, then the invariant below) | cargo in the Windows job |
| LP5 | A copy hidden for at least the server's retention is deleted at the next start, before anything is shown (D4 #4) | `load`'s deletion; start row 10, before the window is built; the clock rules | `stale_record_condemns_folder` (31 days condemns, 29 keeps; the real store on Windows); `retention_default_matches_protocol`; `clock_fast_at_sign_in_then_corrected` | cargo in the Windows job (real Credential Manager) |
| LP6 | A wrong password, a refusal or a 401 deletes nothing (until the owner answers section 7) | No deleting branch for refusals; a 401 only hides | `desktop-session.md`'s S-tests; L2, and L9 as the interim expects | L-checks: yes |
| LP7 | WebView2's data stays in the app's own folder, or no session data is made | `data_directory`, `UserDataFolder` compared, the `dataFolder` block | `data_folder_compare` (case, `\\?\`, a trailing separator, another folder); F1 | Yes |
| LP8 | The sweep never deletes outside the app folder and never follows a link | `symlink_metadata`, links removed themselves, `remove_dir_all`, names only from `read_dir` | `sweep_links_not_followed`: a symbolic link and a junction (`mklink /J`) to a sentinel folder outside; the sentinel survives | Yes (cargo, as administrator on the runner) |
| LP9 | A newer build's state is never deleted by an older build | `format` gating; Newer means no write and no sweep | `newer_state_untouched` | cargo, both |
| LP10 | Every app writer in the local data folder is on the allowed list | Pinned list | `app_folder_writers_pinned`: scans `src/**/*.rs` for `app_local_data_dir()` and `app_cache_dir()` and checks each joined name against `ALLOWED` | cargo, both |
| LP11 | `players.notes` never reaches the copy (D4 #3) | `omit`; `apply.ts` drops omitted columns | `tests/db/sync-catalogue.test.ts` (PostgreSQL 16): no `notes` in snapshots or pulls, and no log row for a notes-only update. `src/sync/apply.test.ts` (PGlite): a server row carrying `notes` is stored without it | No, Linux CI. Windows with phase 9 |
| LP12 | WebView2 general autofill is off (D4 #2) | The configuration key | `tests/config.rs` (`desktop-session.md`); F6's `Web Data` part and its calibration | Yes |
| LP13 | The advice is shown before the first copy in each web folder, and the install instructions carry the same text (D4 #1) | Row 13 of `decideStart`; a shared module | `device-advice.test.ts` (the INSTALL.md section equals the module; no product name); e2e spec; L3 | L3: yes |
| LP14 | No token or personal data in `web-folder.json`, the logs or the restart | Tag only; kinds and counts in logs; no arguments added to the restart | `state_holds_tag_only`; the log test (no path, id or token in any web-folder line); F6 searches the folder for the token | F6: yes |

**`commit_stress`'s invariant.** After quiescence, exactly one of these holds:
- `owner == tag(record.userId)`;
- `owner` is null and there is no record;
- `owner` is set and there is no record, which the next start condemns.

`owner == null` with a live record (row 7) is allowed only right after an injected cut.

---

## 5. Steps, in order (Windows first)

Each step is one pull request into the phase branch. Each runs `desktop.yml` by dispatch while in draft, then on the ready pull request (`desktop.yml:50, 70`). Levels are PLAN §1's.

| Step | Files | Tests | Level at the end | On the Windows runner |
|---|---|---|---|---|
| **1. Attach-mode probe**, before any phase 8 code | `apps/desktop/scripts/native-check.mjs` (an `--attach` start, the CDP fallback) | F0 | Tested on Windows (the probe) | F0 against phase 7's build: its folder is the top-level `EBWebView` |
| **2. Web-folder core** (after `desktop-session.md` 8.1, for `Sessions`) | `src-tauri/src/web_folder.rs`; `lib.rs` (`mod`) | `state_*`, `owner_tag_vector`, `plan_start_table`, `sweep_*` (links, junction, a held file released after 1 s), `newer_state_untouched`, `app_folder_writers_pinned`, `state_holds_tag_only` | Tested in CI; tested on Windows (cargo) | `cargo test` with the real file system, links and junctions |
| **3. Start wiring and the folder check** | `window.rs` (3.2); `web_folder.rs` (`start`, `check_data_folder`, `spawn_sweep`); `commands.rs` (`Shell.data_folder`, the `blocked` status); `Cargo.toml` (two Windows dependencies); `error.rs` and `native.ts` `KINDS` (`dataFolder`) | `data_folder_compare`; F1; F2's relaunch half | Tested on Windows | F1, F2 (partly) |
| **4. Identity commits, sign-out and D4 #5** (after `desktop-session.md` 8.2 and 8.4) | `commands.rs` (`identity`, the epoch, `restarting`, the `sign_in` commit, `sign_out`); `session.rs` (`take_to_pending`); `platform/sign-out.ts`; the start-screen kinds `signingOut` and `dataFolder` | `crash_points_*`, `late_*`, `commit_stress`; `sign-out.test.ts` (native is called first, and no storage call comes before it); F2, F3, F4, F5, F6 and F6's calibration | Tested on Windows | F2-F6, and the calibration once on a throwaway branch |
| **5. D4 #4** | `session.rs` (`retentionDays` from `facts`, `DEFAULT_RETENTION_DAYS = 30`) | `retention_default_matches_protocol`, `stale_record_condemns_folder`, `clock_fast_at_sign_in_then_corrected` | Tested on Windows (cargo, real store) | `cargo test` |
| **6. D4 #3** (independent: may run beside steps 2-5) | `src/sync/catalogue.ts`; `src/sync/apply.ts` | `tests/db/sync-catalogue.test.ts` (PostgreSQL 16 at `TEST_DATABASE_URL`); `src/sync/apply.test.ts` | Tested in CI (the web's CI) | Nothing yet (phase 9) |
| **7. D4 #1** (with `desktop-session.md` 8.5) | `platform/device-advice.ts`; the `encryptionNotice` screen; `docs/2.0/INSTALL.md` | `device-advice.test.ts`; e2e spec; L3 | Tested on Windows (L3) | L3 |
| **8. Review and records** | the record (the next free number, PLAN-phase8.md K14); `PLAN.md` phase 8 rows; `TESTING.md` categories | The high-risk review of ADR 0020: several reviewers of the start table, the commit order and the sweep; the full native check | – | The whole local-mode job |

**Real hardware.**
- The runner runs as an administrator, with UAC and Defender's real-time protection off (the register's A7).
- Defender scanning can hold files briefly; the sweep's retries cover that.
- Phase 18's checks on the owner's PC include one sign-out and one member switch (PLAN §1: tested on real hardware).

---

## 6. What phase 7 must deliver first, and the changes phase 8 needs

| Sub-step | State | What this design uses | Change it needs |
|---|---|---|---|
| 7h, window shell | Built, 34ed17c | `window::setup`; `window_state::save_now` (`commands.rs:93`); `instance::launch` and its 5 s wait | `setup` takes the data directory from `web_folder::start` (3.2). F3 shows on Windows whether the restarted process gets the lock while the old window is hidden; no change is expected |
| 7n, the copy's files | Built, df644db | The seal; `deleteCopy` for damage | `local-db-lifecycle.md:319` becomes "phase 8 deletes a copy through `deleteCopy`, or by removing the web folder that holds it (local-protection.md)". `Seal.account` as `desktop-session.md` says |
| 7o, start screen | Unbuilt | The start-screen kinds | Adds `signingOut` (no actions) and `dataFolder` (**Sign out on this PC**), beside `desktop-session.md`'s kinds. The start reads the status before it opens the copy |
| 7q, images | Built, f0cc092 | `Images::signed_out()`, managed before setup (`lib.rs:85`) | `empty_trash_now`, as `desktop-session.md` says. Nothing else |
| 7j, test shell | Unbuilt | The demo copy, for F6's copy markers | None. Until it lands, F6 runs without the copy's markers (3.13) |
| 7u/7v, Windows workflow and native check | Built, 054077f, not merged | `desktop.yml`; `native-check.mjs`; `native-check-win32.cs` | Attach mode (step 1); `CredReadW` (`desktop-session.md`); the process-exit wait, counts only |
| 7s, native check additions | Unbuilt | – | The F-checks rebase on them |
| 7t, ADR numbering | Unbuilt | – | The record takes the next free number when it is written (PLAN-phase8.md K14) |
| 7k part 2 | Built, 6bfbba5 | `readServerFacts` | None: retention is native (3.12) |

---

## 7. Questions that need the owner

**One question.** It is the same as `server.md` §7's; the two become one register entry.

**P8-R: when the server refuses a sign-in on a PC that holds a member's hidden copy, should the copy be deleted then?**
- **ADR 0006:33 says yes,** "if the server refuses the account".
  - The server can only do that by answering "right password, account refused".
  - That answer would let anyone on the internet confirm a deactivated account's password, and reactivating an account keeps it (`account-admin.ts:186`).
  - The website gives no such answer today (`users.ts:176-183`).
- **Deleting on every refusal** would let a typo delete a member's copy, and from phase 12 their unsent changes.
- **Recommendation: a refused sign-in deletes nothing.**
  - A deactivated member's hidden copy is deleted once it has been hidden for 30 days (D4, addition 4), or at once when another member signs in on that PC.
  - Until then it stays readable to that Windows account, its administrators and its programs, like any hidden copy (ADR 0019:51).
- **Why it is yours:** either choice lowers agreed security. One drops ADR 0006:33's clause; the other weakens sign-in against password guessing (ADR 0019:12, "lowers agreed security").
- **Reply** "P8-R: recommended", or "P8-R: as ADR 0006:33".
- **When:** needed before members install (phase 18).
- **Until then:** phase 8 builds the recommendation, and the record marks it as awaiting your answer. ADR 0006:33's version can be added later without undoing anything: one server answer, and a condemn at sign-in.

---

## 8. Alternatives rejected

| Alternative | Why not |
|---|---|
| Clear storage in place at sign-out, the page's `wipeLocal` (`desktop-session.md` §3.7) | It leaves LevelDB logs, `Web Data`, History and crash reports (`desktop-session.md` R3), so D4 #5's "none of the member's text remains" would fail. Microsoft's advice is a new folder per user (2.5) |
| `clear_all_browsing_data` | wry ignores its result (`webview2/mod.rs:1939-1951`), and Tauri says the data "is not necessarily gone" (`webview/mod.rs:2540`) |
| A second window on a new folder, in the same process, instead of a restart | Tauri exposes no event for the old browser process's exit, so the old folder may still be held. The single `main` label is assumed by the capabilities (`windows: ["main"]`), by the instance class and by the window state. A restart is simpler and proven by F3 |
| Deleting the old folder before the restart | Its browser process holds the files; Microsoft says to end the session and wait first (2.5) |
| The page's destructive steps before the native call (the judged design; `desktop-session.md` §3.13) | Closing the window mid-way leaves a live credential with half-deleted data (P8-SIGNOUT-NATIVE-LAST) |
| A `lastContactAt` written outside the lock (the judged design) | A write race with sign-out (P8-RECORD-WRITE-RACE). D4 #4 uses `endedAt` in the record, on its one thread |
| Deleting on a 401 that comes before the expected expiry (the judged design) | A password change on the website would delete the copy, and a clock correction could too (P8-CLOCK-CORRECTION-WIPE). A 401 hides |
| A distinct `accountRefused` answer | It confirms a deactivated account's password (section 7) |
| Deleting on any refusal | A typo would delete a copy, and from phase 12 a queue |
| Clearing `WEBVIEW2_USER_DATA_FOLDER` at start | It breaks msedgedriver's launch mode, which phase 7's checks use, and it does not cover the policy. Checking the folder covers both |
| A native notice marker that survives folder changes | It needs a new reply field or command, for a notice that repeating does no harm to (3.9) |
| Keeping each member's folder on a shared PC for a quicker return | It keeps another member's data, against ADR 0006:33's first clause |
| `desktop-session.md`'s default retention of 7 days | It deletes changes the server could still accept (3.12) |
| Encryption inside the app, EFS, or no copy on unencrypted PCs | Not chosen by D4 (ADR 0019:53-57) |

---

## 9. The skeptic's findings and their resolution

| Finding | Verdict | Evidence checked | Resolution |
|---|---|---|---|
| **P8-SIGNOUT-NATIVE-LAST.** Sign-out ran the page's deletions before the native call, so closing the window mid-way left a live credential | **Holds** | The last window's destruction exits the process (tauri-runtime-wry `lib.rs:4449-4463`); `CloseRequested` only saves (`window_state.rs:773-778`); no `RunEvent` handler (`lib.rs:95`). `desktop-session.md` §3.13 still unseals before `native.signOut()`: a cut there leaves the record live, and the next start rebuilds the copy for the same member | Native first (3.4): state, then record, then pictures, hide, restart. The page deletes nothing. Every cut lands on a finishing start row (3.5). Tests: `crash_points_sign_out`, `sign-out.test.ts`, F4 on Windows |
| **P8-REFUSED-SIGNIN-NEEDS-OWNER.** No option for refused sign-ins is free to choose | **Holds** | ADR 0006:33; `users.ts:176-183` (the web refuses inactive accounts without checking the password); `account-admin.ts:186`; ADR 0019:12. The sibling designs disagree: `server.md` §3.17 amends ADR 0006:33, while `desktop-session.md` §3.4 step 5 adds `accountRefused` | Section 7: one owner question, recommending that a refused sign-in deletes nothing. That is built in the meantime and recorded as awaiting the owner. The other answer is an addition, not a rework |
| **P8-RECORD-WRITE-RACE.** A writer outside the lock could resurrect a record after a sign-out | **Holds** against the judged design | Its `lastContactAt` was written by the request path, outside the sign-out's mutex | By construction: no `lastContactAt` (D4 #4 uses `endedAt` on the credential thread). `web-folder.json` is written only at start or under `identity`, re-read first, with the epoch for late sign-in answers (3.4). Tests: `late_sign_in_after_sign_out`, `late_refresh_after_switch`, `commit_stress` |
| **P8-CLOCK-CORRECTION-WIPE.** A clock fast at sign-in, then corrected, made an early 401 look like a revocation, which deleted the copy | **Holds in part** | It holds against the judged design's early-401 deletion. It does not hold for the hidden-time rule: `desktop-session.md` §3.3 already keeps the time observed hidden when the clock moves back (P8D-10), and takes the earlier expiry at a refresh | The early-401 deletion is dropped: a 401 only hides, as both sibling designs say. Nothing is deleted on a time comparison except hidden time against retention. Test: `clock_fast_at_sign_in_then_corrected`. A clock 60 minutes fast at sign-in and corrected while the app is closed must give a hidden copy at the next start, deleted only after 30 days of hidden time |
