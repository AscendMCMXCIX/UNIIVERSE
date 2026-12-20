# Phase 8 implementation plan (UNIIVERSE 2.0): desktop sign-in, sessions and local protection

**Basis.**
- The three final area designs in `/home/user/p8-designs`: `server.md` (the server side), `desktop-session.md` (the desktop's sign-in and session) and `local-protection.md` (the copy across identity changes, and D4's five additions). Each was read in full. Where they conflict, their claims were checked against the code (read with `git show <branch>:<path>` in `/home/user/uniiverse-p7`, cited file:line) and against vendor sources (cited, with the date read).
- ADR 0022 (the desktop requires the internet; accepted 11 Dec 2026) supersedes every passage of the three designs about offline use, the outbox or unsent changes: `desktop-session.md:62, 199, 649, 684, 698-702, 836, 889-894, 993, 1009, 1045, 1319, 1331, 1342, 1355`; `local-protection.md:33, 104, 170, 343, 368, 415-426, 434, 479, 531, 618, 641, 645`; `server.md:56, 844, 1184`. Of these, `desktop-session.md:889-894, 993, 1009` and `local-protection.md:434` now carry ADR 0022's text. `desktop-session.md:1044` (R11) stays: an offline sign-out leaves the server's row live for up to 24 h. This plan applies ADR 0022's adjustments for phase 8.
- The certification account's design, `certification-account.md` (ADR 0021's D2), revised after its two adversarial reviews of 11 Dec 2026. It decides how Microsoft's Store certification testers get a restricted account, and what of the team's data it may see. 8z carries it into this plan, with 0077's additions (8d); P8-C (§6) puts to the owner what labelled real data still allows, and Microsoft's checks after publication.
- The encryption gate's design, `encryption-gate.md` (D4 under ADR 0021), from the Windows probe runs 48715209807 and 48727364691 of 11 Dec 2026, revised after its security and product reviews. It decides what confirms a drive's protection, and how a PC whose protection is not confirmed keeps member data in memory only. K17 and K18 carry it into this plan; P8-M (§6) puts ADR 0022's two questions about it to the owner.
- Phase 8's text is `docs/2.0/PLAN.md` lines 216–236 at the register branch (edb894d). PLAN §8 rows, ADR 0019 lines and register lines are cited at edb894d.
- Lane heads read on 11 Dec 2026, about 02:00 UTC: foundation 74a4a02; release-build 2c9aa8f; window-shell 5ec22c9; images 03b1f2e (it contains windows-ci 054077f); settings 0ba162f; local-copy 8695755; windows-ci 8acfd90; register edb894d; `uniiverse-2.0` 4118bf5.
- The designs read older heads (window 34ed17c; images c2274a8 and f0cc092; settings 6bfbba5; local-copy df644db; windows-ci 054077f). Every sub-step re-reads the lines it edits, at its own base, before changing them.
- This plan was written read-only. Nothing was built, run or committed. Every level below is a target, not a result.

**Facts corrected while checking.** Each changes a design or the brief.
1. **Windows runs start by dispatch, not by push.** The Desktop workflow's push trigger on `2.0/windows-check/**` was removed on 10 Dec (ac4b58c). It now runs only on ready pull requests and by hand (`desktop.yml` header :19–30 at windows-ci; register D5 :286–302). Pushing to `2.0/windows-check/<name>` makes a commit reachable for a dispatch, nothing more. Running on pushes again would go back to the owner (criterion 9).
2. **reqwest's system proxy is already on.** tauri-plugin-updater 2.14.1 has `default = ["rustls-tls", "system-proxy", "zip"]` with `system-proxy = ["reqwest/system-proxy"]` (its Cargo.toml in `~/.cargo/registry`, read 11 Dec 2026). The shell takes the updater with default features (images 03b1f2e Cargo.toml), so feature unification turns the proxy on. "The shell reads proxies from environment variables only" is wrong.
3. **The players page** is `src/app/(app)/players/page.tsx:68-69` (settings 0ba162f), not `(member)`.
4. **Decision record numbers.** 0014–0018 are reserved for phase 7 (7t), and 0019 and 0020 exist (0020 is the risk-scaled review and D6). 0021 is the owner's record of 11 Dec, and 0022 is the connectivity record it names, accepted on 11 Dec (`0021-owner-decisions-11-december.md:4`, register branch ff9e7bc). With 0021 and 0022 taken, phase 8's records take the next free numbers when 8x writes them: 0023, 0024, 0025 and 0026 at the time of writing (K14), unless a phase 9 record lands first. The plan names them by role: the sessions record, the folders record, the protection record and the P8-R record.
5. **Line numbers.** The designs' PLAN §8 rows (411–417, 440) and some ADR 0019 lines come from older revisions. This plan uses edb894d's: PLAN §8 :434, :444–:450, :473, :481.
6. **`webview2-com = "0.39"` and `windows-core = "0.62"` are already Windows dependencies** (images 03b1f2e Cargo.toml, from windows-ci's document-request answering in `links.rs`). local-protection's step 3 adds no dependency entry.
7. **The shell has no date crate** (no chrono or time in images 03b1f2e Cargo.toml), and `Session` has no date fields (`src/server/auth/permissions.ts`, settings 0ba162f). This settles K5.
8. **The native check moves WebView2's data folder for every launch it makes.**
   - Its own launches set `WEBVIEW2_USER_DATA_FOLDER` (`native-check.mjs:165`, windows-ci 8acfd90), which WebView2 takes over the app's folder (its header, :67).
   - msedgedriver's launch mode gives the app a profile of its own (:602–604).
   - Under local-protection's folder check, every such launch reads `Elsewhere`, and a sign-in is refused. This is why K8 exists.
9. **Accounts end in four places, and one revokes nothing itself** (settings 0ba162f, unchanged at the phase 7 head 922e464):
   - `setAccountActive`: an UPDATE, then `revokeAllSessions`, with no transaction (`src/server/auth/account-admin.ts:197-198`);
   - `updateUser`'s deactivation branch (`src/server/repositories/users.ts:205-206`), which no caller reaches with `isActive: false`;
   - `deleteAccount` (`account-admin.ts:237-239`);
   - `eraseSubject`, which deletes the users row and lets the foreign key's cascade take the sessions (`src/server/privacy/erasure.ts:682`; `src/server/db/schema/auth.ts:97-99`). server.md §3.13 missed it, and now lists it.

   `deleteUser` (`repositories/users.ts:231-233`) has no caller. This shapes K3's note.

10. **The Windows runner is a memory-only PC.** Its C: and D: are not encrypted: fveapi read off on both (probe run 48727364691). Under the encryption gate (K17), every launch on the runner keeps member data in memory, unless a check mounts an encrypted volume at the app's folder (K18's disk pass). Local modes A and B test the copy on disk, so they run on that volume.
11. **Tauri accepts a WebView2 environment the app makes.** `WebviewWindowBuilder::with_environment` (tauri-2.13.0 `webview_window.rs:1476`, Windows with wry) hands wry an environment, and wry then skips its own `create_environment` (wry-0.58.2 `src/webview2/mod.rs:145`). So the window's `additionalBrowserArgs` and `data_directory` no longer reach WebView2 through wry. The shell's environment (8ab) copies both, and turns on WebView2's custom crash reporting, for which Tauri has no setting of its own (register D4, "Crash reports").

---

## 0. Rules for every sub-step

**Branches and lanes**
- The phase branch is `2.0/phase-8-desktop-sessions`, in `/home/user/uniiverse-p8`. It is created off `uniiverse-2.0` once phase 7's pull request has merged (M1).
- Each lane is a branch `2.0/phase-8-<lane>` in its own worktree `/home/user/uniiverse-p8<letter>` (§2).
- Before a step that depends on another lane, merge the phase branch into the lane.
  - Never rebase, amend or force-push.
  - A lane that started before M1 from a phase 7 lane head merges forward at M1 in the same way.
- After its review, a lane is merged into the phase branch locally, with a merge commit.
- There is one phase 8 pull request, from the phase branch into `uniiverse-2.0`.
  - It stays a draft until wave 1 is merged, then it is marked ready.
  - Push the phase branch once per wave: each push costs a CI run of about 30 minutes plus the Desktop jobs.
  - If `uniiverse-2.0` moves (phase 9, for example), merge it into the phase branch. Never rebase.
- **Merging (D6, ADR 0020).** It merges only once:
  - every required check on its latest commit has passed (CI and its gate, and Desktop on Linux and Windows);
  - its high-tier review is settled;
  - it is up to date with `uniiverse-2.0`.

  It merges with the merge method and the expected head SHA, and never into `main`.

**Commits**
- At least one commit per sub-step. The message says what is done and what is next. "Done" names the tests run and their counts, the level reached, and the id and result of the lane's last Windows run.
- A Windows run's result goes into the lane's next commit, because the run happens after the push.
- Each lane lists its PLAN.md §8 row changes in its last commit message. The hot documents (PLAN.md, TESTING.md, FEATURE_PARITY.md, the decisions README, apps/desktop/README.md) are edited once, in 8x.

**Every commit runs** (in the Linux development container):
- `pnpm verify`;
- the desktop typecheck and `test:unit`;
- the specs it touches;
- if `src/server`, `src/sync`, `drizzle` or `tests/db` changed: `tests/db` on PostgreSQL 16 at `TEST_DATABASE_URL` (a loopback server, one database per lane) and on PGlite;
- if `src-tauri` changed: `cargo test`, `cargo clippy --all-targets -- -D warnings` (on the host and with `--target x86_64-pc-windows-gnu`) and `cargo fmt --check`;
- if the bundle changed: `pnpm --dir apps/desktop build`, which runs the release scan;
- if `.github/workflows` changed: `actionlint` and `desktop-workflow.test.ts` (CLAUDE.md:67).

**Windows runs (D5)**
- **How to start a run.**
  1. Push the lane's commit to `2.0/windows-check/p8-<lane>`. Pushes there are fast-forward only. If a fast-forward is impossible, use a new name; never force.
  2. Start the workflow by hand on that ref: `gh api -X POST repos/<owner>/<repo>/actions/workflows/desktop.yml/dispatches -f ref=2.0/windows-check/p8-<lane>`, or `gh workflow run desktop.yml --ref <that ref>`.
- One ref per lane keeps the workflow's per-ref concurrency group (`cancel-in-progress`) from cancelling another lane's run.
- **When to run.** Each sub-step marked "Windows" gets one dispatched run after its commit.
  - A failure is fixed by a new commit and one new run.
  - Manual runs are not looped (CLAUDE.md:61). A re-run is allowed only for a failure clearly unrelated to the code, and at most once (CLAUDE.md:65).
- **Dispatch-only steps** (the server check and local modes A and B; 8b, 8c) run only on dispatches. The ready pull request's runs skip them, so their results count only from a dispatched run on the commit concerned.
- **Windows first** (the owner's request).
  - Wave 0 is Windows probes.
  - Each lane's first Windows-only behaviour is dispatched before the lane builds on it: Credential Manager, NTFS links and junctions, WebView2's data folder, attach mode.
  - Before M1, pre-M1 lanes keep local work light (unit tests, `cargo test` of the touched crate), so the development container's CPU stays with phase 7.

**Verification levels** (PLAN §1, :25–38)
- **Tested locally:** the Linux development container (PGlite and PostgreSQL 16, Chromium, WebKitGTK).
- **Tested in CI:** the ready pull request's CI (the web's CI with `postgres:16`; the Desktop workflow's Linux job).
- **Tested in an isolated environment:** the server check and local mode against `next start`, with their own database and synthetic data. This is D7's local production-build harness (register D7 :312–326).
- **Tested on Windows:** a named test that passed in a Desktop run's Windows job.
  - The Chromium specs that also run on the runner are not Windows results.
  - The runner's PostgreSQL is 17, so PostgreSQL 16 claims come from CI and the container.
- **Implemented:** `cfg(windows)` Rust that only clippy's windows-gnu check has compiled.
- Phase 8 reaches neither "Tested on real hardware" (phase 18, A7) nor "Verified against production" (D8).

**Hard rules**
- **No production database.** No 2.0 code, test or harness connects to it.
  - The harness refuses any database host but loopback or the CI service.
  - No production URL or secret appears in any file, variable or workflow.
- **One migration.** 0077 is the only database change: a nullable column and one small table (K3), and the certification account's nullable column, its constraint, its unique index and one small table (8d; ADR 0021's D2). It reaches production only under D8: after a fresh backup that passes, with none running at the merge, and with the owner's "go".
- **The desktop is never an authority.** The server checks every session and permission on every request.
- **Tokens stay out of sight.** They never appear in logs, URLs, the web view's storage, page script, command replies or errors.
- **No personal data in output** (the repository is public).
  - Outputs print counts and booleans only.
  - Accounts are synthetic, with passwords random per run and never printed. Markers are random per run.
  - No username, Riot ID, PUUID, email or token is ever printed.
- **No paid services.** Standard GitHub-hosted runners are free for this public repository.
- **No new workflow, job, trigger, schedule or matrix** (CLAUDE.md:66). Phase 8 adds steps to the existing Windows job only.

**Shared resources in the development container**
- One native check at a time (driver port 4444), and one local-mode run at a time (port 3000).
- Each lane sets its own `DESKTOP_E2E_PORT`, from 3281 to 3286.
- `local-server.mjs` creates and drops a database per run, so server checks can run in parallel. `tests/db` uses one database per lane.

**Reviews and fixes**
- Phase 8 is high risk under ADR 0020: authentication, permissions, privacy, data integrity and a migration. §4 lists the reviews.
- Every finding is first reproduced by a failing test (or a failing Windows check), then fixed. The test stays as its regression test.
- One fix round per finding. A later review reads only the diff since the last.

---

## 1. Conflicts between the area designs (K-items)

**K1. Removing a member's web data: wipe it in place, or give each member session its own WebView2 folder.**
- **The conflict.**
  - **desktop-session §3.7–3.9 and §3.13:**
    - the page wipes web storage in place (`wipe.ts`), guided by a device owner mark (`device-marks.ts`);
    - `decideStart` rows 3, 5 and 9 wipe;
    - sign-out unseals the copy (`unsealCopy`) before it calls native;
    - a failed wipe gives a `storageNotCleared` stop.
  - **local-protection §3.1–3.8:**
    - each member session gets its own WebView2 user data folder;
    - an identity change moves the app to a new, empty folder at a restart, and the old folder is deleted whole;
    - the page deletes nothing.
- **Resolution: one WebView2 folder per member session (local-protection).**
  - **Dropped from desktop-session:** `wipe.ts`, `device-marks.ts` with its owner mark and `DEVICE_KEYS`, the wipe rows, `storageNotCleared`, `unsealCopy` and the unseal-first sign-out.
  - **Kept, as defence in depth inside a folder:** `Seal.account` with `parseSeal`, and `openCopy` refusing a copy sealed for another account or for none. Such a copy stops the start with **Sign out on this PC**. The page never opens or deletes it.
  - **`deleteCopy`** stays 7n's repair of damage only; I2's control check is unchanged.
- **The merged `decideStart`.** It is pure; the first matching row wins. It runs in the page after the native start (8o) has settled the folder and the record.

  | # | Status (from native) | Condition | Then |
  |---|---|---|---|
  | 1 | storeError | – | stop `credentialStore`: nothing opened, nothing deleted |
  | 2 | newer | – | stop `updateNeeded`: nothing deleted |
  | 3 | blocked (`dataFolder`) | – | stop `dataFolder`, with **Sign out on this PC** |
  | 4 | restarting | – | `signingOut`, with no actions |
  | 5 | none | – | signed out: the refusing database. With the notice `accountEnded` (K3), the stop `accountEnded` comes first, with **Continue** |
  | 6 | ended | – | signed out; the copy stays, hidden (ADR 0006:33), as a cache for the same member's next sign-in, for at most 30 days (ADR 0022) |
  | 7 | live | the copy is unreadable | stop `storage` (I4) |
  | 8 | live | a stored snapshot does not parse | stop `updateNeeded` |
  | 9 | live | the copy is sealed for another account, or for none | stop, with **Sign out on this PC**; nothing opened or deleted |
  | 10 | live | no snapshot stored | the same wait for the check as rows 11–14 (below) |
  | 11 | live | `mustChangePassword` | `passwordOnly`: the refusing database; only `/welcome` and `/privacy` |
  | 12 | live | `needsSetup` | `setupOnWebsite`: no copy |
  | 13 | live | the notice not yet shown in this folder | `notice` (D4 #1): no copy yet |
  | 14 | live | otherwise | `open`: `openCopy` with the account; mounted only on the check's 200 (below) |

- **Rows 10–14 wait for the check (ADR 0022, decision 1).** The check is the refresh, sent natively at launch (K6).
  - Row 14 (`open`) mounts only on the check's 200 for the stored account, and from phase 9 also on an applied pull.
  - Rows 11–13 (`passwordOnly`, `setupOnWebsite`, the notice) decide from the fresh answer, not from the stored snapshot, because `/welcome` shows the username (`src/app/welcome/page.tsx:39`).
  - Row 10 (no snapshot stored) merges into the same wait.
  - **Phase 8's answers:**
    - 401: sign-in, with the copy hidden;
    - `account-ended`: K3's removal;
    - 426: the update screen;
    - a network failure, a 5xx, a non-server answer, or nothing within 15 s: `connectionNeeded`.
  - **`connectionNeeded` retries** after 5, 10, 20 and 40 s, then every 60 s until 10 minutes have passed, then every 5 minutes. It also retries at once on **Try again**, on restore, and on Windows' online event, at most once every 10 s.
  - **Phase 9 adds the pull's answers:** 409 `protocol` (the update screen), 409 `ahead` ("The server is being updated."), 429 (a wait within 15 s, otherwise as no answer), 403 `setup`, and 400 or 413 (a reported fault).
- **Why.**
  - D4 #5 requires that "none of the member's text remains in the app's folder" (ADR 0019:51).
  - Clearing in place leaves LevelDB logs not yet compacted, `Web Data`, History and crash reports. desktop-session's own R3 says so.
  - Tauri's `clear_all_browsing_data` returns before the data is gone (local-protection §2.5).
  - Microsoft's guidance for apps without repeat users is a new user data folder for each user, deleting the previous one after the WebView2 session has ended and its processes have exited ("Manage user data folders", Microsoft Learn, updated 2026-09-02, read 11 Dec 2026).
  - A folder removed whole is also something a Windows check can prove (LM17).

**K2. Sign-out: the order, the server call, and the pending end.**
- **The conflict.**
  - **desktop-session §3.4 and §3.13:** the page unseals first. `sign_out` then takes the record, empties the picture trash (5 s), POSTs `/session/end` (10 s) and answers `{serverTold}`.
  - **server.md §3.16.3:** the token moves to a second entry, `desktop-session-end@<host>`. The main entry is deleted and the end is sent. The second entry is kept until a 200 or a 401, and retried at each start and before any `sign_in`.
  - **local-protection §3.4:** native first: the state, then the record (`take_to_pending`), the pictures, hide, restart. The next process sends the end. The entry is named `desktop-session-end:<identifier>@<host[:port]>`.
- **Resolution: native first, with the end sent by the next process (local-protection), under server.md's retry rules.**
  - **`sign_out` never waits on the network.** In order:
    1. take the identity lock, and add one to the epoch;
    2. write `web-folder.json` with a new folder and no owner;
    3. `take_to_pending()`;
    4. `Images::signed_out()`;
    5. set `restarting`, save the window state and hide the window;
    6. reply `{restarting: true}`, then call `request_restart()` after 100 ms.
  - **The pending entry.**
    - Its name is `desktop-session-end:<identifier>@<host[:port]>`, so test, developer and release shells never share one.
    - It holds a list of at most four `{token, expiresAt}` items.
    - Items past `expiresAt` are dropped. When the list is full, the item that expires soonest goes.
  - **Sending it.**
    - The next process sends `/session/end` for each item in the background, after the window is built.
    - `sign_in` waits for that attempt first, for at most 10 s.
    - An item is deleted on a 200 or a 401, and kept otherwise.
  - **The reply.** `SignedOut` is `{restarting}`; `serverTold` goes. The restarted process empties the picture trash in the background, and LM17 waits for its log line.
- **Why.**
  - P8-SIGNOUT-NATIVE-LAST (local-protection §9): a page-first order leaves a live credential beside half-deleted data if the window closes mid-way.
  - Every cut of the native order lands on a start row that finishes the sign-out (local-protection §3.5).
  - **The list.** Three paths in the merged design put a token into the pending end: a sign-out, a sign-in while a session is stored, and a late or unwritable sign-in answer (K12). The first two move the stored record's token, a live one or one an ended record kept (K3), the latter whatever its age (RV-N2-R1, option A): an expiry or a clock rule on the device's clock alone may have ended a session the server still holds (RV-N2-4), after a clock stepped forward too, which the device cannot tell from time that really passed. Its item expires `MAX_LIFETIME_MS` after the later of its sign-in and the move, the bound the sign-in already gives the token of an answer it does not understand (K12). A token the server has already ended costs one request, whose 200 or 401 drops it. With a single slot, a second token would overwrite the first before it reached the server, and that server session would live on to its 24-hour end.

**K3. A removed member's hidden copy: a refused sign-in (`accountRefused`), or the PC's own session.**
- **The conflict.**
  - **desktop-session §3.18.3 and §3.4 step 5:**
    - for an inactive account, the server checks the real hash, and a correct password gets 403 `accountRefused` with the account id;
    - the shell deletes that member's record (`take_if_user`), and the page wipes;
    - the owner is asked only if the review rejects the disclosure.
  - **server.md §3.9 and §3.17:** no refusal signals deletion. A new record amends ADR 0006:33 so that a refused sign-in never deletes. The main session settles it, unless it "lowers agreed security".
  - **local-protection §7:** one owner question, P8-R, recommending that a refused sign-in deletes nothing.
  - **The register** (D4 item 5, accepted by the owner with D4's other additions on 11 Dec, ADR 0021:46) says a disabled or deleted account loses the copy at the PC's next contact, and that phase 8 adds an answer that says so. Neither design gives one.
- **Resolution: the server tells the PC itself, through the PC's own token, that the account has ended (`account-ended`). A refused sign-in deletes nothing, but makes the PC ask. P8-R (§6) asks the owner how far the answer reaches, and what a refused sign-in does where it cannot.**
  - **The note (8d, 8e).** Every desktop row the server deletes, other than by that PC's own `/session/end`, leaves a note in `ended_desktop_sessions` (0077), written in the same statement as the delete: the token's hash, the account's id, and the end of the session's 24 hours (`ended_at = least(expires_at, created_at + 24 h)`), even when the server ended it sooner. A PC's hidden time starts no later than that: it learns of an early end at its next contact, or ends the session by its own clock then. The table has no other column.
    - **Its writers:**
      - `endAccountSessions`, where accounts end (correction 9): `setAccountActive`, which becomes one transaction; `updateUser`'s deactivation branch; `deleteAccount`; `eraseSubject`. It locks the account's row `FOR NO KEY UPDATE` first, the order the locked opening uses (server.md §3.7), so a sign-in racing the end either commits first and is noted, or is refused. (Not `FOR UPDATE`: a revocation's notes take `FOR KEY SHARE` on that row, and the two would deadlock, RV-S3-C2.) `deleteUser` is deleted.
      - `revokeAllSessions` and `revokeOtherSessions`: password changes and resets, a temporary password withdrawn, "Sign out everywhere" and "Sign out of other devices", owner recovery and the verify job. A lost device's first step is often one of these (`person-view.tsx:251-264`), and without a note its PC would never hear of a later deactivation.
      - `deleteEndedSessions`, when the daily housekeeping deletes an ended desktop row (P8-R's recommended window only). An account can end weeks after a PC's last session, when that row is already gone.
    - **A reactivation made for security clears the account's id from its notes.** `reactivateWithTemporaryPassword` runs `UPDATE ended_desktop_sessions SET user_id = NULL WHERE user_id = $1` in its transaction (`account-admin.ts:209-223`). That is the documented route after a deactivation for security (`person-view.tsx:53`): the old password never works again, so every PC that holds a token from before keeps being cleared, the member's own included. A plain reactivation (`setAccountActive(true)`, the same password) leaves the notes as they are.
    - The foreign key sets `user_id` to NULL when the account's row is deleted, so a deleted or erased account leaves no id.
    - **How long:** a note goes once its `ended_at` is longer ago than the hidden bound (K4; ADR 0022, decision 5), the smaller of `HIDDEN_COPY_MAX_DAYS` and `CHANGE_LOG_RETENTION_DAYS` (both 30 days), so it lasts as long as the hidden copy it can reach (D4 #4); the daily housekeeping deletes it, in bounded batches. That is P8-R's recommendation, and phase 8 builds it until the owner answers. With "P8-R: a week", notes last `ENDED_SESSION_KEEP_MS` (`sessions.ts:79`), and the housekeeping writes none, because an ended row is kept that long anyway.
  - **The answer (8e, 8g).** Where the prelude finds no live session (`session-call.ts:51`, images 03b1f2e), a `d1.` token whose note has a NULL `user_id` or an inactive account gets 401 `account-ended` on the refresh and the action call.
    - A picture route keeps its empty 401, because the shell never acts on a picture's 401 (`server.rs:10-13, 219-222`, images 03b1f2e).
    - Every other token keeps today's answer. An active account's old tokens get `signed-out`, noted or not: the lookup joins `users`. So a revocation tells an active account's PCs nothing new, and a plain reactivation (`account-admin.ts:187-200`) withdraws the answer with no code.
    - `/session/end` and every sign-in answer are unchanged, so SP6's identical refusals hold.
  - **The PC (8j, 8k, 8p, 8s).**
    - **The token kept.** After an expiry, a clock end or any 401 but `account-ended`, the ended record keeps its last token for as long as the record lasts: until D4 #4 deletes it, or a sign-in, a sign-out or a removal. (With "P8-R: a week", for 7 days of hidden time.) Views carry no token, and the token goes to no other request but the server's end, once a sign-out or a sign-in lets the record go (K2). A refresh 200 for another account keeps none.
    - **The end check** sends that token to GET `/api/desktop/session`:
      - once at each start, after the window;
      - after any sign-in that did not succeed, at most once a minute;
      - when the window regains focus, at most hourly.

      One runs at a time. None runs in a process whose start failed to end the record.
    - **The removal.** On `account-ended` alone (on the refresh, the action call or the end check), and only while the record still holds the token sent, the shell runs `end_account`: K2's native sign-out with `take()` in place of `take_to_pending()`, because the server holds no session to end, and with `notice: "accountEnded"` in the new state. If `web-folder.json` already has no owner, the folder in use holds nothing of the member. `end_account` then retries `take()` and does nothing else: no folder is written, and no restart.
    - **The screen.** After the restart, the start screen `accountEnded` says that data from an earlier session was removed from this PC, with **Continue** to the sign-in page. It names no member and does not say the account ended, because a reactivation with a new temporary password gives the same answer. The notice lasts until a sign-in claims the folder. Start rows 7 and 6 finish an interrupted removal.
    - **What goes with the folder.** Nothing the server does not hold is lost, because there is no offline queue (ADR 0021:107). The folder's local-only items do go: what the web keeps in the browser's own storage, such as recently picked champions, favourites and Card Studio's preview (`privacy/page.tsx:278`). They go even when the deactivation is undone later, so 8e changes the texts that say deactivation deletes nothing.
    - Everything else deletes nothing and only hides, as now: `signed-out`, an unknown token, and any other or unknown code.
  - **With ADR 0022,** every start with a live record asks the server before anything shows, so a deactivated account's PC is told at its next start with a connection, and shows nothing without one; a running window is told at its next pull, or locks within 10 minutes.
  - **Limits** (Q1a fact 5 states them):
    - A PC that does not reach the server while its hidden copy lasts loses it by D4 #4, at its first start after 30 days hidden, with or without a connection. A PC whose app never starts again keeps what it had.
    - A plain reactivation before the PC's contact withdraws the answer (P8-R).
    - A desktop below the server's minimum version gets 426 on the end check, because the version gate exempts only sign-in, `/session/end` and the update check (`client-version.ts:119-122`, settings 0ba162f). It hears the answer after it updates, if its copy still lasts. AW3 raises the minimum only after a release at or above it is published.
    - Changes made outside the app's code write no note: deactivations and deletions in SQL, D8's `DELETE FROM sessions WHERE client = 'desktop'`, and 1.0's account changes during a rollback. A deactivation or a deletion in SQL is told `signed-out` until the PC's ended session is noted, by a revocation or by the housekeeping, which deletes the ended row about a week after its 24 hours end and notes it with the account's id; from then, while the note lasts, the PC's end check is told `account-ended` (RV-X-B6, as built). A deletion in SQL before any note (the sessions cascade unnoted), D8's statement and 1.0's changes during a rollback stay out of reach: those PCs fall back to D4 #4. 8e and LM12 test the SQL case within its first week (nothing is deleted); tests/db's ended-desktop-sessions tests the note that follows.
    - With "P8-R: a week", a PC whose next contact comes more than a week after its last desktop session also keeps its copy, hidden, until D4 #4.
  - **Not built:**
    - the `accountRefused` code;
    - the real-hash path for inactive accounts;
    - `take_if_user`;
    - the deletion half of L9 and of desktop-session's S10;
    - desktop-session P4's third clause.
  - `SignInReply` is `{status, body, restarting}`.
  - The sessions record (§5) records the answer and the refused sign-in as pending. ADR 0006 stays as written until the owner answers P8-R (the P8-R record, §5).
- **Why.**
  - **`account-ended` goes only to the PC's own tokens.** The token is a 256-bit secret held only in that PC's Credential Manager (ADR 0006:29). The answer tells that the account ended (or was reactivated for security) to whoever holds one of that PC's tokens from before, and the start screen tells whoever next starts the app on that Windows account that an earlier session's data was removed. A password guesser learns nothing, because no sign-in answer changes.
    - Someone who copied a dead token can follow the account's state for as long as its note lasts, because the answer follows `users.is_active`. Only the PC's Windows account, its administrators and the programs it runs can read the token, and a TLS-inspecting proxy the PC trusts, which sees a live token too (§7, the phase 16 and 18 row).
  - **One table, not kept rows.** Keeping deactivated rows in `sessions` would change what a row means to every reader (`findSession`, `countSessions`, and 1.0 during a rollback). Deletion would need a table anyway, because the rows cascade (`schema/auth.ts:97-99`).
  - **The reach is the owner's.** The owner accepted "at the PC's next contact". Any bound on it lowers that security (criterion 4), and a longer reach keeps more data (Q1a). So P8-R asks.
  - **A refused sign-in still cannot decide without lowering agreed security** (criterion 4):
    - `accountRefused` lets anyone who can reach the endpoint confirm a deactivated account's password, and a plain reactivation keeps that password (`account-admin.ts:186`). It also departs from ADR 0006:26's "the same checks as the web": the web uses a stand-in hash for inactive accounts (`users.ts:176-183`);
    - deleting nothing at sign-in drops ADR 0006:33's clause as written, for the PCs that `account-ended` cannot reach.

    So it is not the main session's to settle.
  - **"Deletes nothing" at sign-in is the safe interim.** It adds no attack surface, and the other answer can be added later without undoing anything: one refusal code, which the contract allows, and a condemn at sign-in.
  - **The exit does not depend on P8-R.** Phase 8's own text lists the different-member deletion (PLAN :227), not the refused-account one, and members install only at phase 18. Phase 8 builds P8-R's recommendation, and each other answer is a contained change.

**K4. The change log's retention (D4 #4): its carrier, default, range and reader.**
- **The conflict.**
  - **desktop-session §3.1 and §3.18:** an optional top-level `changeLogRetentionDays`, with a default of 7 until phase 9 sends one.
  - **server.md §3.12:** `facts.changeLogRetentionDays`, from `CHANGE_LOG_RETENTION_DAYS = 30` in `src/sync/protocol.ts`. The page's `readServerFacts` reads it (1–3650).
  - **local-protection §3.12:** `facts.changeLogRetentionDays` as a native value, with a default of 30 and a Rust parity test. It is not a page fact.
- **Resolution.**
  - `src/sync/protocol.ts` gains `CHANGE_LOG_RETENTION_DAYS = 30`. `desktopServerFacts()` returns it as `facts.changeLogRetentionDays`.
  - The retention is a cache policy (ADR 0022, decision 6): it weighs the change log's size against the cost of fresh snapshots. It stays at 30 days, in the range 1–365.
  - The shell reads it from each 200 and each refresh into the record. It must be an integer from 1 to 365; otherwise the stored value stays.
  - Without a value, the shell uses `DEFAULT_RETENTION_DAYS = 30`. A Rust test requires it to equal the protocol constant.
  - **The hidden bound (ADR 0022, decision 5).** `src/sync/protocol.ts` also gains `HIDDEN_COPY_MAX_DAYS = 30`. A hidden copy goes once its hidden time reaches the smaller of `HIDDEN_COPY_MAX_DAYS` and the stored retention (8q). The shell holds the same constant, and a twin of the parity test requires the two to be equal.
  - The page's `readServerFacts` and `FACT_FIELDS` do not change. server.md's page-side change is dropped.
- **Why.**
  - ADR 0019:50 ties the limit to "longer than the server keeps its change log".
  - Seven days would delete a member's hidden copy while the server could still bring it up to date.
  - The deletion runs natively at start, before the window exists (K1), so the page never needs the value.
  - `HIDDEN_COPY_MAX_DAYS` bounds the hidden time whatever the server sends; more than 30 days returns to the owner (ADR 0022).

**K5. The time fields: format and names.**
- **The conflict.** server.md §3.9 sends `serverTime` and `expiresAt` as ISO 8601 strings. desktop-session §3.18.2 sends `serverNow` and `expiresAt` in milliseconds.
- **Resolution:** integers, in milliseconds since the Unix epoch, under server.md's names `serverTime` and `expiresAt`.
- **Why.**
  - The shell parses the answer with serde and has no date crate (correction 7), and there is no existing date convention to follow.
  - Integers leave no parsing variants.
  - server.md owns the contract's names.

**K6. The snapshot's refresh, and the page's request allowlist.**
- **The conflict.**
  - **server.md §3.16.2 and its check R4:** `server_request` refuses the session's POSTs, but allows GET `/api/desktop/session`, the refresh.
  - **desktop-session §3.4 (P8D-05):** `server_request` allows exactly POST `/api/desktop/actions/run`, with no query. The refresh is native: `session_status({refresh: true})`.
- **Resolution: desktop-session's.** The allowlist has one entry. The native refresh writes the snapshot into the record itself.
- **The early check (ADR 0022, decision 1; 8o).**
  - As soon as `start` finds a live record after `Sessions::load(now)`, the shell sends the refresh natively, before the window exists.
  - The page's `session_status({refresh: true})` joins it (single flight). K3's end check for an ended record may use the same early send.
  - The shell sends no cursor and no pull. `server_request`'s one-entry allowlist is unchanged.
- **Why.**
  - PLAN §8:445 asks for the server's snapshot. With a native refresh the page never relays it, and so can never write identity or rights (desktop-session P8).
  - Page script reaches one server path (ADR 0002's narrow surface).
  - server.md's R4 becomes LM6's refusal check.

**K7. Where the encryption notice's marker is kept.**
- **The conflict.**
  - **desktop-session §3.11:** a device-level localStorage key that survives wipes (`DEVICE_KEYS`), so a second member on the same PC does not see the notice.
  - **local-protection §3.9:** the folder's own localStorage, so the notice shows once per web folder.
- **Resolution: per web folder,** with no `DEVICE_KEYS`. N12's second half changes: after a sign-out and another member's sign-in, the notice shows again (LM3, LM16).
- **Why.**
  - With folder removal (K1), nothing survives in web storage.
  - "Before the first sync on each PC" (ADR 0019:47) still holds, because a folder's first sync comes after its notice.
  - Repeating the advice on a shared PC is harmless, and that is where it matters most.
  - A native marker would need a new reply field. If acceptance finds the repetition tiresome, the flag can move into `web-folder.json` through `sign_in`'s reply, with no new command.

**K8. How the Windows native checks drive the app: launch mode or attach mode.**
- **The conflict.**
  - **desktop-session §3.19:** launch mode (msedgedriver starts the app), and the D4 #5 scans read msedgedriver's profile.
  - **local-protection §3.3 and §3.13:** under the folder check, launch mode always reads `Elsewhere`, and after a restart msedgedriver's session points at a dead process. So every check that signs in or crosses a restart attaches.
- **Resolution: attach mode (local-protection), proven first (8a).**
  - The check starts the WebDriver build itself, with no `WEBVIEW2_*` variable.
  - It reads the folder from `web-folder.json`, and the port from `<folder>\EBWebView\DevToolsActivePort`.
  - It creates a session through tauri-driver with `{"browserName": "webview2", "ms:edgeOptions": {"debuggerAddress": "127.0.0.1:<port>"}}`. After a restart it waits for the new process and attaches again.
  - **Fallback:** the DevTools protocol over Node 24's `WebSocket` (`/json/list`, then `Runtime.evaluate`).
  - Launch mode stays for checks that neither sign in nor restart. The scans read the app's own folder.
- **Gate.**
  - 8o (the folder check) cannot merge before 8c has moved every sign-in check to attach mode.
  - If neither attach mode nor the fallback works on the runner, phase 8 stops there and the main session decides. A test-only exception in any build would need its own record.
- **Why.**
  - Correction 8: the check's own launches and msedgedriver's launch mode both move the folder.
  - tauri-driver 2.2.0 passes the capabilities it does not map through unchanged (`server.rs:141-167`; its `tauri:options` mapping is :51–71).
  - Microsoft documents attaching to a WebView2 app with `DebuggerAddress`, against `--remote-debugging-port` ("Automate and test WebView2 apps with Microsoft Edge WebDriver", updated 2026-09-11, read 11 Dec 2026).
  - The WebDriver build already carries `--remote-debugging-port=0` (`webdriver-build.mjs`, windows-ci), and it never ships (register D5).

**K9. Where the local-server checks run.**
- **The conflict.**
  - **desktop-session §3.19:** a separate Windows job; a local server on `127.0.0.1:3299`; the WebDriver build compiled for that origin.
  - **server.md §3.18:** dispatch-only steps in the existing Windows job, with a recording proxy on the build's own origin (`127.0.0.1:3000`) in front of `next start`.
  - **local-protection** follows desktop-session.
- **Resolution: dispatch-only steps in the existing Windows job, on `127.0.0.1:3000` (server.md), with one harness.**
  - **The harness, `local-server.mjs` (8b):**
    - creates, migrates and drops its own database per run, on the runner's PostgreSQL 17 service or the container's PostgreSQL 16;
    - refuses any host but loopback or the CI service;
    - seeds four synthetic accounts: normal, temporary password, unfinished setup, inactive;
    - runs `next start` behind a recording pass-through proxy on 127.0.0.1:3000;
    - stops the server by process id and creation time.
  - **The steps:** start PostgreSQL; `pnpm build`; the server check; local mode A; local mode B. Each has a 15-minute limit and the condition `if: github.event_name == 'workflow_dispatch'`.
- **Why.**
  - `desktop-workflow.test.ts` pins the jobs to exactly `linux` and `windows`, and the dispatch to its two inputs, `package_checks` and `bitlocker_probe`, each a boolean off unless ticked (windows-ci).
  - CLAUDE.md:66 forbids new workflows, schedules or matrix jobs without the owner.
  - D7 runs the harness "as steps in the Windows job … on demand" (register D7). Its Next build is part of that approval, though CLAUDE.md:66 asks for "one build".
  - Port 3000 is the WebDriver build's default server (`native-check.mjs:29, :112`), so no second Windows build is needed.
- **Time.** Since M1 the Windows job takes about 65 to 68 minutes without the package checks (runs 48829656594 and 48846063970; the package checks add about 3, the BitLocker probe up to 25), of its 100. These steps add an estimated 25–40 minutes (not measured), so a dispatched run with them may not fit. They are measured at 8c and 8w.
  - If they do not fit, split the steps.
  - Raising the job limit is a workflow change within D5, with the test changed in the same commit. A new job is not allowed.
  - `package_checks` and `bitlocker_probe` have landed. 8b decides whether these steps get an input of their own: a boolean off unless ticked, added to `DISPATCH_INPUTS` in `desktop-workflow.test.ts` in the same commit, as phase 9 splits its dispatched rows (`PLAN-phase9.md`, the Windows job's budget).

**K10. Names that collide, and the merged check lists.**
- **The conflict.** server.md's S1–S14 (server check) and desktop-session's S1–S16 (Rust command tests) share names. So do server.md's R1–R11 (real mode) and the review names, and three sets of P# properties.
- **Resolution.**
  - **Renamed:** the server check's checks are SC1–SC17 (SC15–SC17: the certification account, written in 8w). desktop-session's Rust command tests are RC1–RC16; RC10 now asserts that a sign-in refusal changes nothing itself, and only starts the end check (K3).
  - **Kept:** desktop-session's C1–C10, W1–W7 (plus W8 and W9, 8j) and N1–N13 (plus N14, 8o, and N15, 8ab), and local-protection's F0 and Rust test names.
  - **Merged:** server.md's R1–R11, desktop-session's L1–L13 and local-protection's F1–F6 become one local-mode list, LM0–LM20 (8w, with sources), and K3 adds LM21, LM21b and LM21c; 8z adds LM22, and K18 adds LM23–LM28.
  - **Properties:** SP1–SP19 (server.md), DP1–DP23 (desktop-session), LP1–LP14 (local-protection). Reviews are RV-*.
- **Why.** One name per check keeps commit messages, reviews and the exit table unambiguous. The merged list removes duplicates: R1, L3 and N2; R9, L11 and F3; R6 and L10.

**K11. A command delivered twice: sign-in only, or the action call too.**
- **The conflict.** desktop-session §3.18.7 has the action call take a `callId` and run each call at most once (PLAN §8:448). server.md §3.16.5 makes `sign_in` single-flight and leaves the call id to phase 12.
- **Resolution.** Phase 8 closes the sign-in half: the attempt id, a mutex and the cached outcome (RC3, N3). The action call's call id stays with phase 12, and row :448 narrows.
- **Why.**
  - At-most-once for the action call needs stored outcomes on the server: a table, and a change to ADR 0012's envelope.
  - Phase 12, now connectivity and failure handling, owns the safe retry after `no-answer`, which the call id gives; members install only at phase 18, so the risk stays tracked meanwhile.
  - The risk is unchanged since phase 7, and tracked.

**K12. A sign-in while a session is stored, and a sign-in answer that arrives too late.**
- **The conflict.**
  - **server.md §3.16.4:** sign out before signing in.
  - **desktop-session §3.4 step 4:** after storing the new record, end the old token with a 10-second call.
  - **local-protection §3.4:** if the identity epoch moved while the request was out, the new token goes to the pending end and the reply is `sessionChanged`. A state that cannot be written also sends the token there, with `storage`.
- **Resolution: no network call inline.** Any token the shell drops while it is still live goes into the pending-end list (K2) and is sent in the background: the previous one at a commit, a late answer's, an unwritten one's.
- **Why.** It is one path. It never waits on the network inside the identity lock, and nothing waits on the device.

**K13. The base: rebase when 7u lands, or merge forward.**
- **The conflict.** desktop-session 8.0 branches after 7u, or earlier by merging five phase 7 lanes, and says "rebase when 7u lands".
- **Resolution: never rebase.**
  - The phase branch is created off `uniiverse-2.0` after M1.
  - Before M1, a lane may start from a phase 7 lane head that already holds every file it edits, and merge forward at M1. That covers H, F and G (from windows-ci) and N (from images).
  - S and P start at M1. Their files are spread over several phase 7 lanes (server.md step 0), and merging those lanes early would repeat phase 7's integration.
- **Why.** The task's rules, and CLAUDE.md §9: merge, never rebase. Forward merges also keep every Windows run's commit reachable.

**K14. Decision record numbers, and what each record amends.**
- **The conflict.** server.md §3.17 says "likely 0020". desktop-session 8.12 says the next free number after 7t's. local-protection says 0021.
- **Resolution.** Phase 8 writes four records, each with the next free number when 8x writes it:
  - the sessions record, sign-in and sessions (0023 at the time of writing);
  - the folders record, web folders and D4 (0024);
  - the protection record, the encryption gate and memory-only mode (0025; K17);
  - the P8-R record, only after the owner answers P8-R (0026).

  A record written first elsewhere (phase 9's, for example) moves these numbers on. 8x then updates the pointers it writes. P8-M's answer, if it differs from the recommendation, amends the protection record.

  The sessions record lists ADR 0022's start rule and the frame among what phase 8 builds, and amends nothing in ADR 0022. ADR 0016's amendment for the frame comes from ADR 0022 itself.
- **Why.** 0021 is the owner's record of 11 Dec, and 0022 is the connectivity record, accepted on 11 Dec (register branch ff9e7bc). With both taken, 0023–0026 are the numbers unless a phase 9 record lands first. See correction 4.

**K15. The owner questions: three designs, three different lists.**
- **The conflict.**
  - **desktop-session §7:** first-time setup on the desktop (members sent to the website), and dropping ADR 0006:33's clause only if the review rejects `accountRefused`.
  - **server.md §7:** nothing new. The ADR 0006:33 amendment is the main session's, unless it lowers agreed security.
  - **local-protection §7:** P8-R.
- **Resolution: one owner question, P8-R (§6).** The certification account (8z) and the encryption gate (K17) later add P8-C and P8-M (§6). For first-time setup, phase 8 ships `setupOnWebsite` as an interim and tracks it (a PLAN §8 row for phases 9 and 11). It becomes an owner question only if the finished desktop would leave setup out (criterion 5).
- **Why.**
  - P8-R meets criterion 4 either way (K3).
  - In phase 8 the copy cannot serve setup: `setup_progress` is omitted (`catalogue.ts:100`), and the signed-in audience excludes unfinished accounts. There is no sync yet either. So nothing is left out of a finished product today.

**K16. Shared test files: who changes the synthetic server, and where the budget test lives.**
- **The conflict.** server.md step 5 and desktop-session 8.2 both change the native check's synthetic sign-in answer. desktop-session §3.18.8 asks the server for a budget test that reads `session.rs`.
- **Resolution.**
  - 8k (N) owns the synthetic server's shapes.
  - 8c (H) owns the native check's structure: `--server`, attach mode, the scans, the Win32 helper.
  - Local-mode checks live in a new `native-check-local.mjs`, one exported function per check, added by the sub-step each one verifies.
  - The budget test, `src/server/auth/session-budget.test.ts`, is written in 8k. It holds the largest `Session` the schema allows at or under `SNAPSHOT_BUDGET_BYTES`, read from `session.rs`.
- **Why.** It means fewer conflicts in one large file, and the test sits where both sides already exist.

**K17. The encryption gate: what confirms a drive's protection, and memory-only mode (ADR 0021's D4).**
- **The question.**
  - ADR 0021 enforces D4's addition 1: member data reaches a PC's disk only where the drive's protection is confirmed. local-protection §3.9 only advised, and 8s left two questions open (`d4-encryption-verification.md` §6.4).
  - The Windows probe settled what a member's process can read (runs 48715209807 and 48727364691, windows-2025):
    - the shell property `System.Volume.BitLockerProtection` gives values only to an elevated process, and then reads exactly 1 only for the fully protected states. A standard user and an administrator's UAC-filtered process got `VT_EMPTY` in every state;
    - fveapi's undocumented `FveGetStatusW` gave both unelevated readers every one of the 13 states correctly;
    - WMI, `manage-bde` and `Get-BitLockerVolume` refuse unelevated readers.
- **Resolution: fveapi confirms; the shell property can only veto** (`encryption-gate.md` §1).
  - **A volume is confirmed** only if:
    - `FveGetStatusW`, from System32's `fveapi.dll` with its loaded path checked, gives a reading that passes the structure checks;
    - its flags hold 0x1109, none of 0x2CF4, and neither 0x2 nor 0x8000, the two low bits never seen;
    - the drive letter still names the volume read, before and after the reading;
    - the shell property, where it gives a value, reads `VT_I4` 1.
  - **The gate confirms** only if every gate volume is confirmed, as written and as resolved: the app's folder, `webview`, `image-cache`, `%TEMP%`, `LocalCache` when packaged, the web folder the start chooses, and, in Disk, WebView2's crash-report folder when it lies outside the web folder. When one of them lies off the system volume, the system volume must read on or off: a key in the clear there unlocks the rest (`encryption-gate.md` §2.1).
  - **Anything else is "not confirmed":** no reading, a refusal, a veto, a path that cannot be resolved, a share, an empty list, or 2 s without fveapi's answer at start.
  - `SetDefaultDllDirectories` runs first in `main`, and `fveapi.dll` loads from System32 only.
- **The two modes.** Every start reads before any member data is downloaded or written, and before the window is built. The mode waits for fveapi at most 2 s, and for the shell at most 250 ms more.
  - **Disk** (confirmed): as the rest of this plan describes, with two conditions:
    - every write of member data (the credential record's snapshot, a member's picture, an answer the page's copy may store) needs a full confirming reading no older than 60 s: fveapi's, and the shell's answer or its 5 s limit;
    - the credential record keeps its snapshot only if the profile's AppData volumes are confirmed too.
  - **Memory** (not confirmed), built by 8ab:
    - a fresh WebView2 folder in InPrivate mode at each start. A start is blocked if InPrivate, the crash-report folder or WebView2's overrides cannot be confirmed;
    - the copy in PGlite's memory file system, opened from an empty-schema image;
    - members' pictures in the shell's memory;
    - no snapshot in the credential record;
    - crash reports kept on the PC, and deleted every 60 s and within 2 minutes of a crash;
    - the route pattern in memory.

    `session_status` reports the mode, the reason and the drive, and the page explains it in one line that cannot be dismissed (8s, 8u).
  - **On every PC,** the shell makes WebView2's environment, with custom crash reporting (correction 11), and the web view's Save As and Print are off: they could write page content to any drive.
- **A change mid-session.** A reading that refuses sets `changed`: from then on no new member data from the server reaches the disk (every relayed answer is marked `disk: false`, and phase 9's copy-only routes are refused with `protectionChanged`), and the next start condemns the folder. A reading that fails holds only the write it guards. There is no timer: the next write reads first.
- **ADR 0022's two questions** (decision 6) are the owner's (ADR 0022:347-351). P8-M (§6) asks them with answers recommended, and this plan builds the recommendation meanwhile:
  - WebView2's storage stays off the disk through InPrivate mode, a fresh folder at each start, and the crash reports' deletion;
  - the most sensitive fields are downloaded like the rest, into memory only.
- **Cost.** A Memory start's target is ≤ 10 s median and ≤ 15 s p95 at 10 Mbit/s, with the check and the full sync (8ac may lower it). Memory is measured after an hour of use, against 400 MB. With members' pictures counted, ADR 0022's bound N is about 2–3, not about 4 (`encryption-gate.md` §6.5).
- **Why.**
  - A gate on the shell property alone, or on fveapi as a veto only, would never confirm for the app on the tested Windows. Every PC would run memory-only: more than ADR 0022's bound.
  - fveapi read all 13 states correctly for both unelevated readers, and the predicate refuses every state that is not fully on. A wrong "confirmed" would need Windows to change fveapi's structure or the meaning of its flags.
  - Against that: the structure checks, the shell's veto, the by-hand probe (re-run when the runner image changes, and before release) and each PC's report at install.
  - Every failure lands on "not confirmed", which costs speed, never protection. A failure across the fleet shows in phase 9's daily count as Memory starts with reason `unknown`, and goes to the owner at once.

**K18. The Windows runner is a memory-only PC; the copy on disk is tested on an encrypted volume (the disk pass).**
- **The conflict.** Local modes A and B, LM9, LM13–LM17, LM21 and LM22 test the copy and the folder on disk. On the runner the gate chooses Memory (correction 10), so they would test nothing of the disk.
- **Resolution.**
  - **Stub mode runs as the runner is,** in Memory. N15 (new) asserts it. N12's first half moves to LM3, because the notice shows only in Disk mode.
  - **The disk pass** (8c; dispatch-only steps):
    - a BitLocker-encrypted VHDX (used space only, with a password protector that is random per run and never printed) is mounted at the app's folder as a mounted folder, not a junction, and also given a drive letter;
    - the app's launches set `TEMP` and `TMP` to a folder on it;
    - local modes A and B (LM0–LM22) run there, in Disk mode.
  - **The profile stays on C:,** so in the disk pass the record keeps no snapshot, and the page's start rows 10–14 wait for the check, as ADR 0022 has them.
  - **LM23–LM28** test Memory mode, crash reports, the changes between modes and the gate's paths. Their checks are written in 8ab's lane, and 8w runs them. A calibration run with InPrivate off must make LM23 fail on each store's marker.
  - **If BitLocker cannot run on the runner,** the disk pass gives no results, and phase 8 stops there for the main session to decide, as K8's gate does. A test-only switch that forces Disk mode in any build is rejected.
- **Why.**
  - A test-only switch would be a way around a privacy gate.
  - A mounted folder is the only layout in which both the path as written and the path as resolved lie on the encrypted volume. A junction from C: reads "not confirmed", correctly.

---

## 2. Order of work

### What phase 8 needs from phase 7's remaining sub-steps

| Phase 7 sub-step | State on 11 Dec, 02:00 UTC | Needed by | What phase 8 takes from it, or changes in it |
|---|---|---|---|
| 7i, router | Built (window-shell 5ec22c9); the R2-7i-1 fix is running | 8s (the gate in `navigate` and `prepareInitial`); 8t (`loadDocument`) | Adds `router/session-gate.ts` and `router/document.ts` |
| 7j, test shell | Built on the phase branch (M1); the Windows job builds it and runs its native check | LM17's demo-copy markers (8p, 8w); 8ac's runner half (`?store=memory`) | Nothing: the Windows job runs the test shell's native check (`desktop.yml`, "Native check of the test shell"). Without the test shell there, LM17 would run without those markers (a §7 row), and 8ac's figures would be the container's only (Tested locally) |
| 7n, copy files | Built (local-copy 8695755) | 8s | `Seal.account`, `parseSeal`, and `openCopy` refusing another account. Session deletions become folder removals: the folders record amends 0017 and `local-db-lifecycle.md:46, :319` |
| 7o, start screen and orchestrator | Unbuilt (local-copy lane, after it merges windows-ci) | 8s, 8u, 8v; 8o's start-screen kinds | Adds the start-screen kinds. start.ts reads the status before `openCopy`. Keeps the start timeout for a held OPFS file (D5) |
| 7q, images | Built (images 03b1f2e) | 8k, 8o | `empty_trash_now`; members' pictures only through `live_token`; `signed_out` at the start rows |
| 7r, seam and icons | Running (uniiverse-p7i) | None | Merged with M1 |
| 7s, native check additions | Unbuilt (phase 7 branch) | 8c, and every later native-check edit | Merged forward at M1; nothing is rebased on it |
| 7t, 7u, 7v | Unbuilt | The phase branch (M1) | ADR numbers 0014–0018; the 7t rows phase 8 closes (§7) |

### Lanes

| Lane | Worktree | Branch | Sub-steps | Starts | Waits for |
|---|---|---|---|---|---|
| Harness (H) | `/home/user/uniiverse-p8h` | `2.0/phase-8-harness` | 8a, 8b, 8c | Now, off windows-ci (8acfd90 or later) | 8c: M1, merged forward (7s); its disk pass also 8aa (`gate_probe`) |
| Server (S) | `/home/user/uniiverse-p8s` | `2.0/phase-8-server` | 8d–8i, 8z | M1 | Inside the lane only. Its Windows runs need 8b |
| Native session (N) | `/home/user/uniiverse-p8n` | `2.0/phase-8-shell` | 8j–8m | 8j now, off images (03b1f2e or later) | 8k: M1 |
| Folders (F) | `/home/user/uniiverse-p8f` | `2.0/phase-8-folders` | 8n–8q | 8n now, off windows-ci | 8o: 8k, 8c and 8aa. 8p: 8o (8g and 8t for local mode). 8q: 8g and 8j |
| Page (P) | `/home/user/uniiverse-p8p` | `2.0/phase-8-page` | 8r–8v | M1 | 8s, 8t, 8v: 8k (8g for local mode). 8u: 8p |
| Protection (G) | `/home/user/uniiverse-p8g` | `2.0/phase-8-protection` | 8aa, 8ab, 8ac | 8aa now, off windows-ci (8acfd90 or later) | 8ab: 8o, and 8c's disk pass for its Windows rows. 8ac: M1 |
| Phase branch | `/home/user/uniiverse-p8` | `2.0/phase-8-desktop-sessions` | 8w, 8x, 8y | M1 | Waves 1–3 |

**Dependencies between sub-steps:**
- **H:** 8c needs 8a and 8b; its disk pass also needs 8aa's `gate_probe` (G).
- **S:** 8d → 8e → 8f → 8g → 8h → 8z. 8i needs only M1.
- **N:** 8j → 8k → 8l, 8m.
- **F:** 8n → 8o (with 8k, 8c and 8aa) → 8p. 8q needs 8j and 8g.
- **P:** 8r → 8s (with 8k and 7o) → 8t → 8u (with 8p). 8v needs 8s.
- **G:** 8aa before 8o. 8ab needs 8o. 8ac needs M1.
- **Phase branch:** 8w needs all of them, 8ab included; then 8x; then 8y.

### Merge waves

0. **Wave 0, before M1, on lane branches only.** 8a and 8b (H), 8j (N), 8n (F) and 8aa (G), each dispatched to Windows from its lane's windows-check ref.
1. **M1.** Phase 7's pull request merges into `uniiverse-2.0` (D6), and the phase branch is created. H, N, F and G merge it forward (bringing 7s, 7q and 7o) and dispatch once each.
2. **Wave 1:** 8a–8c, 8d–8e, 8j, 8n, 8r, 8aa and 8ac. Then mark the phase pull request ready.
3. **Wave 2:** 8f–8g, 8k–8m, 8s–8t.
4. **Wave 3:** 8h–8i, then 8z after 8h; 8o–8q, 8v, 8ab beside 8p, then 8u after 8p. 8o merges only after 8c (K8's gate), which is wave 1. 8z merges before RV-S3 starts.
5. **Wave 4, on the phase branch:** 8w; the panels RV-S3, RV-D, RV-G2, RV-X and RV-E and their fix rounds; 8x; 8y.

**The critical path.** Two chains meet at 8p's local-mode runs, and then at 8w:
- M1 → 8k (after 8j is merged forward) → 8o → 8p → 8u → 8w → RV-E and its fixes → 8y;
- M1 → 8d → 8e → 8f → 8g → 8h → 8z → 8w (LM22 needs 8z).
- 8ab runs beside 8p and 8u, after 8o, and 8w waits for it. It stays off the critical path while 8p and 8u together take at least as long as it does (about 4–4.5 agent-days). The gate still adds about 2–3 days to the first chain: 8o's reading before the check, 8u's protection line, 8w's new rows and the hour's measurement, and RV-G2's fixes beside RV-E's (`encryption-gate.md` §11).

The first Windows evidence (8a's attach probe, 8b's server on Windows) comes before M1.

### Risks the order is built around

1. **Attach mode might not work on the runner.** 8a probes it before any folder code. A failure stops the folder work at K8's gate.
2. **The restart and the instance lock.** The restarted process waits up to 5 s for the old one's lock (`instance.rs` `Wait::SHELL`, 100 ms steps). LM13 measures whether it ever loses that race. LM15 does not (as built, 20 Dec 2026): its cuts exit before the restart, and it judges its interruptions by the relaunch it makes itself.
3. **The job's time.** It is measured at 8c and 8w (K9).
4. **7o or 7j could land late.** P cannot start its start-up work without 7o. LM17's copy markers wait for 7j; so does 8ac's runner half; the rest of LM17 does not.
5. **The runner differs from members' PCs.** It runs as an administrator, with Defender's real-time protection off (register A7). The sweep's retries under Defender, and a standard user's rights, are not tested here (§7, §8).
6. **fveapi is undocumented.** A Windows update could change its structure or its flags. The structure checks turn a changed structure into "not confirmed", which costs speed, not protection; across the fleet it would make every PC memory-only, at ADR 0022's highest egress. Phase 9's daily count shows it as Memory starts with reason `unknown`: more than N such sessions in a day go to the owner at once. The by-hand probe is re-run when the runner image's Windows changes, and before release. A "confirmed" beside a state that is not fully on goes to the owner at once (K17).
7. **Memory-only PCs may be slow or heavy.** A Memory start downloads the copy and members' pictures at every launch, against a target of ≤ 10 s median. The in-memory copy holds PostgreSQL's own files and its WAL (the demo copy is 65.6 MB on disk for 277 games), against the 400 MB whole-app target after an hour. 8ac measures both in wave 1, before 8ab builds on it. The levers: PGlite's settings, then phase 9's smaller first snapshot.
8. **More PCs than N may be memory-only.** With members' pictures counted, N is about 2–3. A survey before phase 18 predicts the count, members install one at a time (an install that would pass N waits for the owner), and the smaller first snapshot is pulled before phase 18 if the prediction reaches N − 1 (`encryption-gate.md` §6.5).

---

## 3. Sub-steps

### Harness lane (H)

**8a. Attach mode, proven on Windows first (F0).** Wave 0. Applies K8.
- **Files:**
  - `apps/desktop/scripts/native-check-attach.mjs` (new). It:
    - finds the folder in use: from `web-folder.json`, or the top-level `EBWebView` on a phase 7 build;
    - reads `DevToolsActivePort` with a deadline;
    - builds the session's capabilities;
    - attaches again after a relaunch;
    - falls back to the DevTools protocol over Node 24's `WebSocket`.
  - `native-check-attach.test.ts`.
  - `native-check.mjs`: an `--attach` start that launches the WebDriver build with no `WEBVIEW2_*` variable, and the F0 check.
- **Tests:**
  - the unit test (Linux): the port file's parsing, the capabilities' shape, the deadlines;
  - F0 on Windows:
    - attach mode works;
    - `DevToolsActivePort` lies under the folder in use;
    - one WebDriver command answers;
    - the same after a relaunch;
    - the fallback, forced once.
- **Windows:** a dispatch on `2.0/windows-check/p8-harness`. F0 joins the existing native check step, so every pull request run exercises it.
- **Level:** Tested on Windows (the probe). K8's gate applies.
- **Review:** RV-H.

**8b. One portable harness for the local production server, and the server check on Windows.** Wave 0. Applies K9.
- **Files:**
  - **`apps/desktop/scripts/local-server.mjs` (new):**
    - `startLocalServer({databaseUrl, port, host, record})` returns `{origin, output(), stop(), restart()}`;
    - it starts `node <next>/dist/bin/next start -H 127.0.0.1 -p <port>` with no shell (`windowsHide`);
    - it stops the server with the native check's process-tree ending, by id and creation time (windows-ci 8acfd90);
    - it creates, migrates and drops its own database, refusing any host but loopback or the CI service;
    - it keeps the server's output for the leak search;
    - `record` puts a pass-through proxy on 127.0.0.1:3000. The proxy records only the method, the path without its query, the header names and the status, and adds no header (no `X-Forwarded-For`);
    - `hashPasswordLikeTheApp` hashes as `password.ts:8-16` does;
    - `createSyntheticMember(sql, {kind})` creates the four kinds, with passwords random per run, kept in memory and never printed.
  - **`apps/desktop/scripts/server-check.mjs`:** moved onto the harness. Each check sends its own `x-forwarded-for` from 198.51.100.0/24, and the throttle checks run last.
  - **`.github/workflows/desktop.yml`:** dispatch-only steps after the native check:
    1. start `postgresql-x64-17` (the image's service, per server.md §3.18; confirmed by the first run);
    2. `pnpm build`;
    3. "Server check", with a 15-minute limit.

    The header comment describes them.
  - **`apps/desktop/scripts/desktop-workflow.test.ts`:**
    - every step that runs `pnpm build`, `server-check` or `--server local` carries the dispatch condition;
    - the jobs, the triggers, the job's 100-minute limit and the 15-minute check limits stay as they are;
    - `next.config.ts` stays in `NOT_INPUTS`, with the reason "read only by the dispatch-only steps".
- **Tests:**
  - the workflow test and `actionlint`;
  - `local-server.test.ts`: a non-loopback host is refused, the hash format is right, and nothing starts through a shell;
  - the server check, by hand, in the container on PostgreSQL 16.
- **Windows:** SC1 (phase 7's server checks: the action call through the proxy, the images, the 426) against `next start` on PostgreSQL 17. A failure of `next build` or `next start` that happens only on Windows is fixed here: it is a harness problem.
- **Level:** Tested on Windows (the harness and SC1); Tested in an isolated environment (the container, PostgreSQL 16).
- **Review:** RV-H.

**8c. The local-mode runner, with every sign-in check attached.** After M1: it first merges the phase branch forward, with 7s's native-check changes. Applies K8, K9 and K16.
- **Files:**
  - **`native-check.mjs`:**
    - `--server synthetic|local`. Synthetic is today's mode. Local mode starts `local-server.mjs` with `record` and seeds the four accounts;
    - every existing check that signs in (phase 7's image and 426 checks) or crosses a restart runs attached;
    - a reset between checks: all of the app's processes have exited (matched on the app folder in their command lines, counted only); `%LOCALAPPDATA%\<identifier>` is removed; the identifier's credentials are deleted; `auth_failures` is cleared (except inside LM20);
    - outside CI, the reset refuses to run if the app's data folder already exists.
  - **`native-check-local.mjs` (new):** the local-mode checks, one function each. LM0 lands here.
  - **The scans:** markers random per run, searched in UTF-8, UTF-16LE, percent-encoding and base64url, after every app process has exited. Counts and booleans only.
  - **`native-check-win32.cs` and its test:** whether a credential is present, and how many exist for the identifier and host (CredReadW, CredEnumerateW; booleans and counts, never values), and CredDeleteW for N13.
  - **The disk pass (K18),** in `native-check-local.mjs` and `desktop.yml`'s dispatch-only steps; the job runs elevated. It reuses the BitLocker probe's code (`d4-encryption-verification.md` §7.6):
    - before local mode A:
      - create a 2 GB VHDX on D:, and format it NTFS;
      - turn BitLocker on, with used-space-only encryption and a password protector, random per run, held in memory, masked and never printed;
      - wait until `gate_probe` (8aa) reads it as on;
      - create a second VHDX of 1 GB, NTFS, without BitLocker and without a drive letter, for LM28;
    - mount the first at `%LOCALAPPDATA%\app.uniiverse.desktop` as a mounted folder (`Add-PartitionAccessPath`), and give it a drive letter too;
    - the app's launches set `TEMP` and `TMP` to `<letter>:\tmp`. The scans read that folder as well as the runner's own `%TEMP%`;
    - the reset empties the mounted folder instead of removing it, and never removes the mount point;
    - the rows that need Memory (LM23, and LM24's Memory half) remove the access path first, so that the app's folder is a plain folder on C:. LM27 removes that plain folder, and adds the access path back to an empty folder of the same name;
    - an `if: always()` step detaches both VHDX files and deletes them.
  - **The helper** also:
    - reports `hasSnapshot`: whether the credential record holds a snapshot, as a boolean;
    - sends Ctrl+S, Ctrl+P and Ctrl+Shift+S to the window, opens its context menu, and reports the menu's items by name (LM23);
    - starts a thread at address 0 in the shell, for LM24's recorded observation.
  - **`desktop.yml`:** the dispatch-only steps "Local mode A" and "Local mode B", 15 minutes each, with the workflow test.
- **Tests:**
  - on Linux: units for the encodings, the markers, the reset's refusals and the Win32 helper's arguments;
  - on Windows:
    - LM0: the app starts against the real local server, `/login` renders, and the reset and the recording work;
    - F0;
    - the disk pass: the status reads `copy: "disk"` with the mounted folder, and `copy: "memory"` with `reason: "off"` once the access path is removed;
    - every phase 7 sign-in check passes attached.
- **Windows:** one dispatch. The job's time is measured here (K9).
- **Level:** Tested on Windows.
- **Review:** RV-H.

### Server lane (S)

**8d. Migration 0077, and the schema.** Wave 1 (server.md §3.2, step 2).
- **Files:**
  - `drizzle/0077_desktop_sessions.sql` (the text is server.md §3.2's):
    - adds `sessions.client text`: nullable, with no default, index, constraint or trigger;
    - creates `ended_desktop_sessions` (K3) before the column: `token_hash text` primary key, `user_id uuid` referencing `users` with `ON DELETE SET NULL`, `ended_at timestamptz NOT NULL`. Its foreign key takes SHARE ROW EXCLUSIVE on `users`: writers wait, readers do not, and the wait never holds `sessions`;
    - adds `users.certification boolean`: nullable, no default (ADR 0021's D2; 8z builds the rest). It is true only for the certification account;
    - adds the constraint `users_certification_plain`: `certification IS NOT TRUE OR (role = 'player' AND is_admin = false AND draft_lead = false AND player_id IS NULL AND permission_preset_id IS NULL AND custom_capabilities IS NOT NULL AND custom_capabilities = '[]'::jsonb AND access_groups = '[]'::jsonb AND must_change_password = false AND temporary_password_expires_at IS NULL AND password_hash IS NULL AND lower(username) <> 'verify')`. Every existing row is NULL, so it holds at once; validating it reads the small `users` table inside the same lock wait;
    - creates the index `users_one_certification_idx ON users (certification) WHERE certification`: at most one such account;
    - creates `certification_windows`: `user_id uuid` primary key referencing `users` with `ON DELETE CASCADE`, `window_id uuid NOT NULL DEFAULT gen_random_uuid()`, `password_hash text NOT NULL`, `opened_at timestamptz NOT NULL DEFAULT now()`, `ends_at timestamptz NOT NULL`, and `CHECK (ends_at > opened_at AND ends_at <= opened_at + interval '21 days')`; then Row Level Security and the grants block, as for `ended_desktop_sessions`;
    - sets a 2-second `lock_timeout` locally, in a DO block, around all of them, and does not catch the error;
    - then Row Level Security and the grants block for each table (`docs/DATABASE_PERMISSIONS.md`, "How a new table gets its grants");
    - carries a comment that states only the structure, the lock behaviour, that 1.0 runs without a database change, and that neither the columns nor the tables are ever dropped by hand. The comment is frozen with the file's hash, so who is told, how long a note lasts and the rollback step are the sessions record's (§5), where P8-R's answer can still change them;
  - `drizzle/meta/0077_snapshot.json` and the journal;
  - the regenerated `src/server/db/migrations.generated.ts`;
  - `src/server/db/schema/auth.ts`;
  - `src/sync/catalogue.ts`: `ended_desktop_sessions: "secret"` in `NOT_REPLICATED` and `certification_windows: "secret"`; `certification` joins the `users` entry's `omit` list (`sync-catalogue.test.ts:96` classifies every table);
  - `docs/DATABASE_PERMISSIONS.md`: 53 tables, the two new ones under "Accounts and sign-in".
- **Tests:**
  - **`tests/db/desktop-sessions-migration.test.ts`** (server.md §4's list):
    - a session from 0076 reads NULL, and works only as a web session;
    - the table is not rewritten (PostgreSQL);
    - 1.0's statements still run, its account deletion included;
    - the column's shape; the new table's three columns, key and Row Level Security; deleting a user sets its notes' `user_id` to NULL;
    - the ledger records 0077 once;
    - every existing `users` row reads `certification` NULL; 1.0's INSERT and UPDATE statements on `users` still run;
    - for a marked row, each forbidden value fails with 23514, one statement each: `is_admin`, role `owner`, a `player_id`, a preset, `custom_capabilities` `["manage-players"]` and NULL, a group, a temporary password, a `password_hash`, the username `Verify`; a second marked row fails with 23505; `ends_at` more than 21 days after `opened_at` fails with 23514; deleting the user deletes its window;
    - on PostgreSQL only, with a lock held: a queued read waits under 3 s; the run rejects with 55P03 within about 4 s and records nothing; after ROLLBACK, it applies. The same with a lock held on `users`.
  - **`data-api-grants`:** the backup role can read `sessions.client` and `ended_desktop_sessions`, `users.certification` and `certification_windows`; `anon` and `authenticated` cannot. `migration-grants.test.ts` and `permissions-doc.test.ts` pass with the new tables.
  - **Every migration tag list:** retire-match-prep's ten assertions become `[TAG, ...AFTER]`.
  - **`restore-owner.test.ts`:** writes its sessions with SQL and 1.0's column list.
- **Windows:** SC2 (the server applied 0077, and the ledger records it once). The existing specs and native check also apply 0077 to the PGlite copy inside WebView2.
- **Level:** Tested locally (PostgreSQL 16, PGlite), then Tested in CI; SC2 Tested on Windows (PostgreSQL 17).
- **Note:** 0077's hash is frozen once shipped (7m refuses changed hashes). It reaches production only under D8.
- **Review:** RV-S2.

**8e. Token kinds, the session store, resolution, the proxy, browser refusal, the prelude and logs.** Wave 1 (server.md §3.1, §3.3–3.6 and §3.15, step 3).
- **Files:**
  - **`src/server/auth/token-shape.ts` (new):** `s1.` for the web and `d1.` for the desktop (`^d1\.[A-Za-z0-9_-]{43}$`), checked before any query.
  - **`sessions.ts`:**
    - `createSession(…, {client})`;
    - `findSession` by prefix and `client`;
    - the web's sign-out deletes web rows only;
    - `endDesktopSession`;
    - "sign out other devices" keeps the caller's row, of either kind;
    - the unused `sessionUser` is deleted;
    - the notes (K3): every delete of desktop rows below, but `endDesktopSession`'s, writes their notes in the same statement (`DELETE … RETURNING`, then `INSERT … ON CONFLICT DO NOTHING`), with the account's id and `ended_at = least(expires_at, created_at + 24 h)`, never the deletion's time (K3). Web rows are never noted;
    - `endAccountSessions(db, userId)` (K3): locks the account's row `FOR NO KEY UPDATE` (RV-S3-C2), then deletes all its rows, noting the desktop ones;
    - `revokeAllSessions` and `revokeOtherSessions` note the desktop rows they delete;
    - `accountEnded(db, token)`: true only for a `d1.` token with a note whose `user_id` is NULL or whose account is inactive;
    - `deleteEndedSessions`, which the daily housekeeping runs (`integrity.ts:38`): notes the ended desktop rows it deletes (P8-R's recommended window), and deletes notes whose `ended_at` is more than the hidden bound ago (K4: the smaller of `HIDDEN_COPY_MAX_DAYS` and `CHANGE_LOG_RETENTION_DAYS`), in bounded batches.
  - **Where accounts end** (correction 9):
    - `account-admin.ts`: `setAccountActive`'s UPDATE and `endAccountSessions` in one transaction (:197-198); `deleteAccount` calls it in place of `revokeAllSessions` (:238);
    - `repositories/users.ts`: `updateUser`'s deactivation branch likewise (:205-206); the unused `deleteUser` is deleted (:231-233);
    - `privacy/erasure.ts`: `endAccountSessions` before the users row goes (:682);
    - password changes, resets, withdrawals, `signOutEverywhere` (`member-admin.ts:69`), recovery and the verify job keep `revokeAllSessions`, which now notes their desktop rows.
  - **A reactivation made for security** (K3): `reactivateWithTemporaryPassword` also runs `UPDATE ended_desktop_sessions SET user_id = NULL WHERE user_id = $1` in its transaction (`account-admin.ts:216-222`), after `setTemporaryPassword` (whose revocation may note rows a deactivation by SQL left), through `detachEndedNotes(tx, userId)` in `sessions.ts` (server.md §3.3). `setAccountActive(true)` and owner recovery (`recovery.ts:73`) leave the notes alone.
  - **Texts that say deactivation deletes nothing** (K3): each adds, in a few words, that the desktop app removes its data for the member from their PCs at its next contact with the server:
    - `components/admin/account-actions.tsx`: the deactivation dialog (:325) and the status hint (:26). The plain Reactivate dialog (:334) adds that it stops that removal on the PCs not yet reached, and the temporary-password one (:343) that it does not;
    - `app/(admin)/admin/people/privacy/page.tsx:45` ("Deactivate, Delete and Archive keep data");
    - `privacy/erasure.ts`'s header comment (:18, :29): what deactivation and erasure now remove from members' PCs, and that an erasure leaves notes of the member's desktop sessions, with no account id, until they expire.

    The privacy notice's own sentences (`privacy/page.tsx:238, :245` on `uniiverse-2.0`; :239 and :246 after phase 8's change to that page) are the owner's wording: Q1a fact 6 carries them.
  - **`session-state.ts`:** the desktop branch runs outside React's `cache()`, behind a `headers()` probe; `desktopBearer`.
  - **`account-jar.ts`.**
  - **`src/server/desktop/browser.ts` (new):** `fromBrowser`. An `Origin` or `Sec-Fetch-Site` header gives 403.
  - **`src/proxy.ts`:**
    - the version gate first;
    - then POST to exactly `/api/desktop/session` passes without a bearer, and every other `/api/desktop/` path needs a desktop bearer;
    - browsers are refused in every mode;
    - a `d1.` cookie is sent to `/login`.
  - **`session-call.ts` and `action-call.ts`:**
    - the prelude's 403, and `logDesktopStop`, which logs class names and the first code, never values;
    - with no live session, `refusal(401, "account-ended")` when `accountEnded`, otherwise `refusal(401)` as today (`session-call.ts:51`). The action call words it `{ok:false, error:"account-ended"}`; the picture routes keep their empty 401.
  - **`src/server/observability/log.ts`:** `s1\.` becomes `[sd]1\.`.
- **Tests:**
  - **`tests/db/ended-desktop-sessions.test.ts`** (both engines):
    - deactivation (`setAccountActive`, `updateUser`) notes each of the account's desktop rows, live or ended, with its hash, the account's id and the end of its 24 hours, also for a live row (never the deletion's time). Web rows are never noted;
    - each caller of `revokeAllSessions` and `revokeOtherSessions` notes the desktop rows it deletes, keeping the account's id. While the account is active, `accountEnded` is false for them;
    - a password change, then a deactivation: `accountEnded` is true for the session the password change ended. The same with "Sign out everywhere" first;
    - a deactivation, then `reactivateWithTemporaryPassword`: true for every note from before, the member's own sessions included, and false for a token issued after it;
    - a deactivation, then `setAccountActive(true)`: false;
    - after `deleteAccount`, `eraseSubject`, and a deactivation then a deletion, the notes remain, with `user_id` NULL, and `accountEnded` is true;
    - `endDesktopSession` (`/session/end`) leaves no note; an unknown, malformed or web token is false;
    - the housekeeping notes the ended desktop rows it deletes and no web row; notes whose `ended_at` is more than the hidden bound ago (the smaller of `HIDDEN_COPY_MAX_DAYS` and the retention) go, and newer ones stay;
    - on PostgreSQL only, on two connections in both orders: a sign-in racing a deactivation and a deletion is refused, or its row is noted;
  - **`account-end-writers.test.ts`** (static):
    - the writes of `users.is_active` to false, and the deletes of a users row, under `src/server` are exactly correction 9's sites, each with `endAccountSessions` in its transaction;
    - every delete from `sessions` under `src/server` is in `sessions.ts`, the verify job's raced sessions included: its `endRacedSessions` calls `revokeSessionsBegunBefore`, which notes the desktop rows it deletes (RV-S2-1; `auth/account-end-writers.test.ts`);
    - `accountEnded` has one caller, the desktop prelude, so nothing changes on the web: an ended account's web token is refused as today;
    - `detachEndedNotes` has one caller, `reactivateWithTemporaryPassword`, inside its transaction, so a plain reactivation and owner recovery never clear a note;
  - `token-shape.test.ts` and `browser.test.ts`;
  - `proxy.test.ts`: both kinds, both modes, the 403s, a `d1.` cookie, and the 426 on the GET only;
  - `tests/db/desktop-session.test.ts`: one web and one desktop session per account, deep-equal; the keep-fix;
  - `desktop-actions`, `desktop-action-client` and `desktop-images`, with desktop rows. A token of an account ended through `setAccountActive` gets 401 `account-ended` (the picture route an empty 401); ended through SQL, it gets `signed-out`;
  - the admin texts' unit or e2e assertions, where a spec reads them (none did at 4e86880);
  - `session-cleanup`;
  - `tests/db/desktop-session-cache.test.ts`, with a memoising `cache` mock and a throwing `headers` mock (SP12);
  - `src/app/desktop-routes.test.ts`: every desktop route protects itself (SP13);
  - `log.test.ts`: `d1.` is redacted;
  - `logDesktopStop` on a real driver failure, PostgreSQL only (SP16).
- **Windows:** SC3–SC5. Desktop rows are seeded with SQL until 8g.
- **Level:** Tested locally, Tested in CI; SC3–SC5 Tested on Windows.
- **Closes:** PLAN §8:446 and :449.
- **Review:** RV-S2.

**8f. The shared sign-in core, the locked opening, and the password-change limit.** Wave 2, two commits (server.md §3.7 and §3.14, step 4).
- **First commit:**
  - **`src/server/auth/sign-in.ts` (new):**
    - `attemptSignIn`, moved unchanged from `loginAction`: the throttle claimed first, per `(username, ip)` and `("*", ip)`; the stand-in hash for unknown and inactive accounts; 400 ms and one message;
    - `createSessionForSignIn`: one transaction that reads the user `FOR SHARE`, checks the hash, `is_active` and a temporary password's expiry in code, inserts the row, and builds the snapshot.
  - **`src/server/actions/auth.ts`:** `loginAction` calls `attemptSignIn`; its behaviour does not change.
  - **`src/server/actions/users.ts`:** `changeOwnPasswordAction` claims an attempt on the sign-in's keys before it checks the current password.
    - Refused: `tooManyAttempts`.
    - Wrong: the claim stays, then 400 ms.
    - Right: the claim is withdrawn, and the failures cleared.
- **Second commit (server.md's 4b, separable):** the web's `loginAction` moves onto the locked opening (`signInChecked`), with the web's two-connection race test. It can be dropped without touching the desktop.
- **Tests:**
  - `auth-actions` and `throttle` pass unchanged;
  - SP7's races, on two connections in both orders (PostgreSQL only): a password change, a temporary password withdrawn, deactivation, deletion. Deterministic on both engines: verify, then change, then the opening returns null;
  - SP10: a failure injected after the INSERT gives 503 and no row;
  - SP15: the password-change limit, on the web and the desktop, sharing one budget.
- **Windows:** none. Nothing Windows-specific changes, and 8g's run covers this code.
- **Level:** Tested locally, then Tested in CI.
- **Closes:** :447.
- **Review:** RV-S1, with RV-S3 at wave 3.

**8g. The endpoints, and the retention fact.** Wave 2. Applies K3, K4, K5 and K6 (server.md §3.8–3.12, step 5).
- **Files:**
  - `src/server/desktop/session-endpoints.ts` (new): `desktopSignIn`, `desktopSessionSnapshot`, `desktopSignOut`, `storedDesktopAgent`;
  - `src/app/api/desktop/session/route.ts`: POST is the sign-in, GET the refresh; `force-dynamic`; `maxDuration` 15;
  - `src/app/api/desktop/session/end/route.ts`;
  - `src/sync/protocol.ts`: `CHANGE_LOG_RETENTION_DAYS = 30`;
  - `src/server/desktop/server-facts.ts`: `changeLogRetentionDays`;
  - `server-check.mjs`: it signs in through the endpoint.
- **The answers:**
  - **The 200:** `{ok, token, session, facts, serverTime, expiresAt}`, with times in milliseconds (K5), `no-store` and `Pragma: no-cache`, and never `Set-Cookie` or `Access-Control-*`.
  - **Refusals:** server.md §3.9's table: 400 `bad-request` or `incomplete`; 401 `credentials`; 403 `browser`; 413; 415; 429 `throttled` with `Retry-After`; 503. There is no `accountRefused` (K3).
  - **`/session/end`** is idempotent, and answers 200 for any desktop bearer, a noted one included.
  - **The GET** never extends `expiresAt`. Its refusals are the action call's, `account-ended` included; its own lookup (server.md §3.10, step 1) answers a vanished session the same way (K3).
- **Not changed:** `apps/desktop/src/platform/server-facts.ts` (K4).
- **Tests:**
  - **`tests/db/desktop-sign-in.test.ts`.** Each test sends its own `x-forwarded-for`, and cookie-jar reads are counted. It covers:
    - **success:** the keys; `session` deep-equal to the web's; five facts; 24 hours; the headers; the row's `client` and agent; no cookie read;
    - **every refusal**, before any `auth_failures` or session row where stated;
    - **the throttle;**
    - **identical refusals (SP6):** inactive, unknown, passwordless and expired-temporary accounts, and a password changed during the sign-in, give the same status, body and headers. So does an account whose desktop sessions are noted (K3);
    - **temporary passwords:** an unexpired one gives 200 with `mustChangePassword`, and ordinary actions then get the setup refusal;
    - **unfinished setup;**
    - **bearer refusal,** on the action call, an image route and the GET:
      - expired: by `created_at` alone and by `expires_at` alone, and accepted 1 s before;
      - revoked;
      - deactivated: through `setAccountActive`, `account-ended`; through SQL, `signed-out`;
      - deleted: `account-ended`;
      - malformed: none, `Bearer abc`, the scheme in another case, over 512 characters, a web token, mismatched rows;
    - **the refresh;** sign-out, and its repeat;
    - **no leaks:** no `d1.` string in any other answer, and `?token=` alone gives 401.
  - **`session-endpoints.test.ts`** (units): the body limits, strict UTF-8 and JSON, the media types.
- **Windows:** SC4 on the session paths; SC6–SC9; SC12; then SC13, last.
- **Level:** Tested in CI; the SC checks Tested on Windows.
- **Review:** RV-S1, with RV-S3.

**8h. The revocation suite.** Wave 3 (server.md §3.13, step 6).
- **Files:**
  - `tests/db/desktop-revocation.test.ts`: one test per row of server.md §3.13, on both engines, asserting by the row's hash. It includes "a web sign-out leaves desktop sessions alone", and "a password change on the desktop keeps that session and ends the others".
    - Each row also asserts the ended token's note and answer (K3):
      - a deactivation, a deletion and an erasure: noted, and `account-ended`;
      - a password change on either client, an admin reset, a withdrawn temporary password, an administrator's "sign out everywhere", "sign out other devices", owner recovery and the verify job: noted, `signed-out` while the account is active, and `account-ended` after a later deactivation;
      - sign-out on the desktop: no note, and `signed-out`, even after a later deactivation;
      - expiry: `signed-out`; noted when the housekeeping deletes the row (P8-R's recommended window), and `account-ended` after a later deactivation.
  - `server-check.mjs`: SC10, SC11 and SC14.
- **Windows:** SC10, SC11, then SC14, last.
- **Level:** Tested in CI; Tested on Windows.
- **Review:** RV-S2.

**8i. D4 #3: `players.notes` leaves the copy.** Wave 3; independent, for any idle time (local-protection §3.11, step 6).
- **Files:**
  - **`src/sync/catalogue.ts`:**
    - :90 becomes `omit: ["public_profile", "public_name", "notes"]`, with the reason: the website shows notes to no other member (`src/app/(app)/players/page.tsx:68-69`), and ADR 0019's D4 #3;
    - the comment at :46 becomes "The copy's column keeps its schema default on new rows; apply.ts never writes it".
  - **`src/sync/apply.ts`:** `writeRows`' `usable` (:73) also drops `table.omit`, so a copy never stores an omitted column, even from an older server.
- **Tests:**
  - `tests/db/sync-catalogue.test.ts` (PostgreSQL 16): no `notes` in snapshots or pulls, and no log row for an update that changes only notes;
  - `src/sync/apply.test.ts` (PGlite): a server row carrying `notes` is stored without it.
- **Windows:** none. Phase 9 is the first to send server rows to a Windows copy (a §7 row).
- **Level:** Tested in CI.
- **Note:** phase 9's lanes also touch `catalogue.ts` and `protocol.ts`. Whichever phase merges second merges the other forward.
- **Review:** RV-X.

**8z. The certification account (ADR 0021's D2).** Server lane, wave 3, after 8h; it merges before RV-S3 starts. Lettered z so that no existing letter moves. Everything of the account but 0077's schema (8d), the desktop's message (8v) and the harness's kind with SC15–SC17 and LM22 (8w) is here, so no earlier sub-step depends on it; where it changes 8e–8h's files and tests, it does so in its own commits. The design: `certification-account.md`, filed by 8x as `docs/2.0/CERTIFICATION.md`.
- **Files:**
  - **`src/lib/certification-notes.ts` (new):** `CERTIFICATION_NOTES`, the text for Partner Center's "Notes for certification", with places for the date, the username and the password. It is shared because the panel's dialog fills it in the browser; it holds no secret;
  - **`src/server/auth/certification-account.ts` (new):** `CERTIFICATION_USERNAME`, `CERTIFICATION_RIGHTS` (view-team, view-players, view-teammate-stats, view-matches), `WINDOW_DAYS = 7`, `WINDOW_MAX_DAYS = 21`, `isCertificationAccount`;
    - `createCertificationAccount`: inactive, no window, setup complete; audited;
    - `openCertificationWindow`, one transaction: lock the account's row; if a window row has ended, close it first (reason `expired`); refuse if one is open; a random password of four groups of five characters from a 32-character alphabet without look-alikes, joined by dashes (100 bits), hashed into the window row, never into `users.password_hash`; `detachEndedNotes`; `is_active` true; insert the window, with `opened_at` and `ends_at` from the database's clock (`now()` and `now() + interval '7 days'`); audit `certification.opened` without the password. It returns `{username, password, endsAt}` once;
    - `extendCertificationWindow`: only while open; `ends_at = least(ends_at + interval '7 days', opened_at + interval '21 days')`; the same password and window; refused at 21 days; audit `certification.extended`;
    - `closeCertificationWindow(reason)`, one transaction: lock the row; `is_active` false; `endAccountSessions`; delete the window row and its hash; audit `certification.closed` with the reason. Idempotent;
    - `closeExpiredCertificationWindows`, for the daily housekeeping.
  - **`src/server/actions/certification.ts` (new, `"use server"`):** create, switch on, extend, switch off, each through `requireOwner` (`src/server/auth/guards.ts:58`). Each is in `NOT_ON_DESKTOP` with the reason: "Owner only; it shows the certification password, which never crosses the action call."
  - **Admin → People:** the account's row shows a "Certification" badge, its state ("Off"; "On until <date and time>, <n> hours left"; or "Ended <date>: closing at the next housekeeping") and the number of live desktop sessions, with Delete only. The Owner also gets Create, "Switch on for certification", "Extend by 7 days" and "Switch off now". Switching on shows, once, in a dialog: the notes with the date, the username and the password filled in, a "Copy the notes" button that copies the whole block, and the sentence "Paste it into Partner Center's Notes for certification, and nowhere else. If this computer keeps a clipboard history, clear it after pasting."
  - **`repositories/users.ts`:** `UserRecord` gains `certification` and `certificationWindow` (`{windowId, endsAt, open} | null`, `open` computed by the database), read with one LEFT JOIN in `getUser`. The window's hash is never part of the record.
  - **`session-record.ts` and `permissions.ts`:** `sessionFromUser` builds the fixed certification session; `Session` gains `certification?: true`; `isAdmin`, `isOwner`, `capabilitiesOf` and `hasPermission` check it first.
  - **`account-admin.ts`, `src/server/auth/member-admin.ts`, `repositories/permissions.ts`:** `guardVerificationAccount` becomes `guardKeptAccount`, which also refuses this account ("This is the certification account: manage it in its own panel. Nothing was changed."); `setAccountActive` and `reactivateWithTemporaryPassword` refuse it; `deleteAccount` stays allowed; `listAccountViews` marks it.
  - **`actions/users.ts`** (`changeOwnPasswordAction`), **`actions/account.ts`** (`changeUsernameAction`, `changeDisplayNameAction`) and **`privacy/erasure.ts`** refuse it where they refuse the verification account. **`verification-account.ts`:** `isVerificationAccount` requires `certification` not true.
  - **`sign-in.ts` (8f):** on the web, `attemptSignIn` treats this account as inactive (the stand-in hash, the generic message), whatever the password; on the desktop, `createSessionForSignIn` reads the window row `FOR SHARE` after the user's and checks the password only against an open window's hash. With no open window, the inactive account's refusal.
  - **`sessions.ts` and `session-state.ts` (8e):** `createSession(…, {client: "web"})` throws for this account and inserts nothing; the cookie branch and `sessionForToken` resolve no session for it from a web token, and a desktop token of it only while its window is open; `accountEnded` is also true for a `d1.` token whose live row belongs to this account with no open window, so an ended window answers `account-ended` before the housekeeping closes it.
  - **`desktop/session-call.ts`:** `runDesktopSessionCall` takes a last, optional argument `{certification: "allow"}`. Without it, a certification session gets `refusal(403, "certification")` once the session resolves, before the route's work. The action call and the session refresh pass it; phase 9's sync routes will. The picture routes do not, so they answer an empty 403.
  - **`desktop/action-call.ts`:** in `prepare`, after the allowlist lookup and before the arguments are decoded or the module loads, a certification session gets 403 `{ok:false, error:"certification"}`, for every action. Phase 10 adds per-action marks.
  - **`member-image-response.ts`:** the empty 404 for a certification session, for every picture and banner (behind the prelude).
  - **`src/server/sync/scope.ts`:** `syncScope` returns null for a certification session; phase 9 gives the account its own scope.
  - **`jobs/integrity.ts`:** the housekeeping calls `closeExpiredCertificationWindows`. **`jobs/auth-audit.ts`:** two counts: certification accounts (0 or 1) and open windows (0 or 1).
- **Tests:**
  - `tests/db/certification-account.test.ts` (both engines): the constraint (also in 8d's migration test); each guard site; deletion; the panel's four actions and their Owner check; the window's bound, Extend to 21 days and its refusals; the generated password has the form `XXXXX-XXXXX-XXXXX-XXXXX` over the 32-character alphabet without look-alikes, and passes `validatePasswordStrength`; switching on over an ended window not yet closed (the old token gets `account-ended`, the old password fails); the housekeeping's close; setting `users.password_hash` on the marked row fails with 23514, and the users row's hash never signs in; the password kept out of logs, the audit rows and every table; no Riot request (a counter on Riot's fetch);
  - static `certification-guards.test.ts`: every former `guardVerificationAccount` site calls `guardKeptAccount`, and the two activation paths refuse the account;
  - `session-record.test.ts` and `permissions.test.ts`: the fixed session; every permission false but the four views; `isAdmin` and `isOwner` false with `admin: true` and role `owner` forged; `requireOwner` throws;
  - `auth-actions`: the website's generic refusal with the right password in an open window, and no session row or cookie;
  - `desktop-sign-in` (8g): in an open window, 200 with `session.certification` true, `admin` false, no `playerId` and the four views; SP6 gains a certification account with no window, an ended window and a closed window;
  - SP7 (8f): a certification window's close joins the races;
  - `ended-desktop-sessions` (8e): `ends_at` moved back gives `account-ended` on the refresh, the action call and a picture route (an empty 401) before the housekeeping runs; the Owner's close and the housekeeping's close each note every desktop row; a token from the previous window gets `account-ended` once the next window opens;
  - `desktop-revocation` (8h): a row for each close, by the Owner and by the housekeeping: noted, and `account-ended`;
  - `account-end-writers.test.ts` (8e), in the commit that adds `openCertificationWindow`: `detachEndedNotes` has two callers, each inside its transaction (`reactivateWithTemporaryPassword` and `openCertificationWindow`), so a plain reactivation and owner recovery never clear a note; `closeCertificationWindow` joins correction 9's account-end sites;
  - `src/app/desktop-routes.test.ts` (8e's SP13): every route that runs the prelude keeps the certification default or is on a named allowlist with its reason (the action call; the session refresh);
  - `tests/db/desktop-certification-routes.test.ts`: every route under `src/app/api/desktop/`, called with a certification token, answers 403 or its listed answer; a new route fails until it is listed;
  - `desktop-actions`: every entry of `DESKTOP_ACTIONS` gets 403 `certification`, its function is never called, and on PostgreSQL every table's checksum is unchanged;
  - `desktop-images`: a real member's picture and banner answer the empty 403; `member-image-response` alone answers the empty 404;
  - `scope.test.ts`: `syncScope` is null for a certification session;
  - the web panel's spec, with traces off and the password field masked: the Owner's controls and three states; an administrator sees the badge and Delete only.
- **Windows:** SC15–SC17 and LM22, written in 8w.
- **Level:** Tested locally, Tested in CI; SC15–SC17 and LM22 Tested on Windows (8w).
- **Review:** RV-S1 (the sign-in, the window and the panel); RV-S2 (the sessions, the prelude, the close and the guards); RV-S3's fourth brief; RV-X (the panel, the notes and the password's path).

### Native session lane (N)

**8j. The session record, the credential thread and the pending end.** Wave 0, off images; merged forward at M1. Applies K2, K3, K4 and K5 (desktop-session §3.1–3.3, step 8.1).
- **Files:**
  - **`src-tauri/src/session.rs` (new):**
    - the record's codec: `MAX_RECORD_BYTES` 2,400, `SNAPSHOT_BUDGET_BYTES` 1,300, `fit`;
    - the four page facts (`FACT_FIELDS`), and the retention field (K4), stored and limited to 1–365;
    - the clock rules: `CLOCK_TOLERANCE_MS` 5 min; `MAX_LIFETIME_MS` 24 h + 5 min; hidden time kept when the clock moves back;
    - the ended record's token (K3): an expiry, a clock rule, or any 401 but `account-ended`, keeps the last token in the ended record for as long as the record lasts (D4 #4 deletes it at the hidden bound, K4); a refresh 200 for another account keeps none. With "P8-R: a week", `load` drops it once `ENDED_CHECK_MS` (7 days, the server's `ENDED_SESSION_KEEP_MS`) of hidden time has passed. Views carry no token. `take_to_pending` and `replace` move the record's token to the pending end, a live one or one an ended record kept, the latter whatever its age, until `MAX_LIFETIME_MS` after the later of its sign-in and the move, because the device's clock alone may have ended a session the server still holds, a clock stepped forward included (RV-N2-4; RV-N2-R1, option A); `Moved::Nothing` means the record held no token to move;
    - `Sessions` on one credential thread: `load`, `live_token`, `ended_token`, `holds(sent)`, `replace`, `forget_if`, `update_if`, `take`, `take_to_pending`, and the pending list.
  - **`secure.rs`:** stores bytes, under the target names `desktop-session:<identifier>@<host[:port]>` and `desktop-session-end:<identifier>@<host[:port]>`, with Local persistence. Phase 7's `desktop-session@<host>` name (`secure.rs:33`) is not migrated: it never shipped.
  - **`lib.rs`:** builds the names from the identifier and the server's authority.
- **Tests:**
  - C1–C10, with C1 asserting the kept token;
  - codec, facts and budget units;
  - `ended_token_kept`: an expiry, a clock end and a `signed-out` 401 keep the token until the record goes (D4 #4's deletion takes it, and moving the clock back cannot extend that); `account-ended`, or a refresh for another account, keeps none;
  - `ended_notes_match_hidden_bound` (a server test, 8e): the notes' window equals the hidden bound, the smaller of `HIDDEN_COPY_MAX_DAYS` and `CHANGE_LOG_RETENTION_DAYS`, which `retention_default_matches_protocol` and `hidden_max_matches_protocol` (8q) tie to the device's constants;
  - `tests/windows_store.rs`: W1–W7 (desktop-session 8.1), plus:
    - **W8,** the pending list: four items survive a new handle, a fifth drops the soonest-expiring, and expired items are dropped;
    - **W9:** the record and the pending entry are separate credentials, and deleting one leaves the other.
- **Windows:** `cargo test --locked` runs W1–W9 against the real Credential Manager, and the clock units. The commands are unchanged, so the native check stays green.
- **Level:** Tested locally (keyutils and the mock store), Tested on Windows, then Tested in CI.
- **Review:** RV-N2.

**8k. The commands, wired.** Wave 2. Applies K2, K3, K6, K11, K12 and K16 (desktop-session §3.4, step 8.2; server.md §3.16).
- **Native files:**
  - **`commands.rs`:**
    - `Shell` holds `server`, `sessions`, `pending`, `sign_in_lock`, `last_attempt`, `refresh_lock` and `reconciled`;
    - `session_status(refresh?)`; its first call in a process reconciles members' pictures; a refresh's 401 is handled as `server_request`'s;
    - `sign_in(attempt, username, password)`:
      - the attempt must be a UUID; the username is limited to 256 bytes and the password to 1,024;
      - a repeated attempt gets the cached outcome, and one sign-in runs at a time;
      - the strict checks of the 200, then `replace`;
      - a previous live token goes to the pending list (K12);
      - no `accountRefused` (K3);
    - `sign_out`, interim until 8p: `take_to_pending`, `session_changed(None)`, `Images::empty_trash_now(5 s)`, then the reply `{restarting: false}`;
    - `server_request`: the one-entry allowlist (K6), `live_token`, and `ended`. A 401 `account-ended` calls `end_account(sent)`; any other 401 calls `forget_if`;
    - `end_account(sent)` (K3), interim until 8p: only while the record holds `sent`, the interim `sign_out` with `take()` in place of `take_to_pending()`;
    - `update_check`, bound to `generation`; `update_install`, with `rewrite_authorization`.
  - **`server.rs`:** network only. `new(origin, version, timeouts)` replaces phase 7's two forms. `sign_in` and `sign_out` stay the first functions of those names, so `client-version.test.ts` passes unchanged.
  - **The pending-end sender:** started after the window, and also run (10 s at most) before any `sign_in`.
  - **The end check (K3):** while `ended_token` gives a token, it sends GET `/api/desktop/session` with it (15 s). It runs once at each start, after the window (started with the pending-end sender); after any sign-in that did not succeed, at most once a minute; and when the window regains focus (Tauri's `WindowEvent::Focused(true)`), at most hourly. One runs at a time, and none runs in a process whose start failed to end the record. Only a 401 `account-ended` acts, through `end_account(sent)`; a 200 or any other answer changes nothing.
  - **`images/mod.rs`:** `empty_trash_now`; members' pictures only through `live_token`.
  - **`error.rs`** (`invalid`) and **`updates.rs`**.
- **Page files:** `apps/desktop/src/platform/native.ts` and `native.test.ts`.
  - The `SessionStatus`, `SignInReply` and `SignedOut` types, and `KINDS`. `none` carries an optional `notice: "accountEnded"`, sent from 8p.
  - `serverRequest` reports signed out only on `ended` or kind `signedOut`, never on a bare 401.
- **Check files:**
  - the synthetic server in `native-check.mjs`: the real 200, with times in milliseconds; `/session/end` answers 200; it answers the session check (GET `/api/desktop/session`, sent at launch: K6's early check); its echo, expire and redirect behaviours move to POST `/api/desktop/actions/run`;
  - `src/server/auth/session-budget.test.ts` (K16).
- **Tests:**
  - RC1–RC16. Three change meaning:
    - RC4: `sign_out` answers before any network;
    - RC10: a 403, or any sign-in refusal, changes nothing itself; with an ended token held, it starts one end check;
    - RC13: no reply, status or error carries a known token.
  - RC17 (new): image and branding fetches carry no web-view header (`Origin`, `Sec-Fetch-*`, `Cookie`; server.md §3.16.6).
  - RC18 (new, K3): a 401 `account-ended` on the refresh, the action call and the end check deletes the record, only while it holds the token sent. `signed-out`, a bare 401, an unknown code, 403, 426, 429, 5xx and no answer never delete. An ended record's token goes to no other request but the server's end, after a sign-out or a sign-in (K2).
  - RC19 (new, K3): the end check's triggers. One at start; one after a refused sign-in (not two within a minute); one on focus (not two within an hour); never two at once; none after a start that failed to end the record.
  - `native.test.ts`; `client-version.test.ts`, unchanged.
  - N3, N4, N9 and N13 in the stub check.
- **Windows:** `cargo test`, and the stub native check (N3, N4, N9, N13), green at this step.
- **Level:** Tested on Windows; Tested in CI.
- **Closes:** :448's sign-in half; 7t's "server.rs deletes a token on any 401" and "no private serving after expiry" (§7).
- **Review:** RV-N1 and RV-N2, with RV-D at wave 3.

**8l. The proxy and the timeouts.** Wave 2 (desktop-session §3.5, step 8.3).
- **Files:**
  - `Cargo.toml`: reqwest's `system-proxy`, declared explicitly (correction 2).
  - `server.rs`:
    - `.no_proxy()` for a loopback http origin;
    - `Timeouts`: connect 10 s, sign-in 30 s, end 10 s, refresh 15 s, action 310 s, images 30 s, branding 120 s.
  - `tests/proxy.rs`, in its own binary: an https origin goes through `HTTPS_PROXY` to a recorder that sees the CONNECT, and a loopback origin is never proxied, even with ALL, HTTP and HTTPS set.
  - `tests/proxy_windows.rs`, marked `#[ignore]`. It saves HKCU Internet Settings (`ProxyEnable`, `ProxyServer`, `ProxyOverride`), checks that a static proxy routes and that a per-protocol value goes direct, and restores them in Drop.
  - `desktop.yml`: a step that runs it with `UNIIVERSE_REGISTRY_PROXY_TEST=1`, plus an `if: always()` restore step. These are steps in the existing job, on every run.
  - The workflow test.
- **Tests:** RC11 (the User-Agent, and no bearer at sign-in); RC12 (timeouts); both proxy tests.
- **Windows:** both proxy tests.
- **Level:** Tested on Windows.
- **Review:** RV-N1. RV-H also reads the workflow change.

**8m. The navigation backstop, and autofill.** Wave 2 (desktop-session §3.6, step 8.4).
- **Files:**
  - `links.rs`: `classify` refuses an app-origin `/api` or `/api/…`; `/apix` stays allowed.
  - Windows' `answers_document_request` answers such a document request with 403.
  - `tauri.conf.json`: `"generalAutofillEnabled": false` on the main window (D4 #2).
  - `tests/config.rs`.
- **Tests:** `links.rs` units; the config key; N8's script half (stub check).
- **Windows:** `cargo test`; N8's script half.
- **Level:** Tested on Windows. D4 #2's Windows evidence is LM17's `Web Data` check and its calibration.
- **Review:** RV-N1.

### Folders lane (F)

**8n. The web-folder core.** Wave 0, off windows-ci; merged forward at M1 (local-protection §3.1 and §3.6, step 2).
- **Files:**
  - **`src-tauri/src/web_folder.rs` (new):**
    - `State`, parsed strictly: unknown fields refused; at most 1 KiB; a `format` above 1 reads Newer. It has an optional `notice`, whose only value is `"accountEnded"` (K3); format 1 has not shipped, so it stays 1;
    - the write: `.tmp`, `sync_all`, then rename;
    - `owner_tag`: the first 16 bytes of a SHA-256 over a fixed label, a zero byte and the account id, in hex, with `ring`;
    - `new_folder_id`: 8 random bytes;
    - `plan_start`, pure: rows 1–10, with a `Mode` input (K17). In Memory:
      - rows 3–10 always give a fresh folder, with the same owner tag in rows 4 and 8, and none otherwise;
      - every row 3–10 sweeps and takes the pictures out;
      - an `accountEnded` notice carries over.
    - `State` gains `disk`: true once a Disk start keeps or claims the folder. A Memory start that condemns an owned folder with `disk` set reports `removed`. Local-protection's invariant F1 reads: "The owner is set once: when a memory start creates the folder for the member it continues, or when a sign-in claims a fresh folder";
    - the sweep: `symlink_metadata`; links removed themselves, never followed; `remove_dir_all`; names only from `read_dir`; retries after 0.5, 1, 2, 4 and 8 s, then every 15 s for 2 minutes; counts only;
    - `ALLOWED`.
  - **`lib.rs`:** the `mod` line.
- **Tests:**
  - `state_*` and `owner_tag_vector`;
  - `plan_start_table`: every row, with every store outcome, in both modes;
  - `sweep_links_not_followed`: a symbolic link and a junction to a sentinel outside the folder; the sentinel survives;
  - a held file released after 1 s;
  - `newer_state_untouched`, `app_folder_writers_pinned`, `state_holds_tag_only` (the tag, and the notice's one value).
- **Windows:** `cargo test` with NTFS links and junctions. The runner runs as an administrator (register A7).
- **Level:** Tested on Windows (cargo); Tested in CI.
- **Review:** RV-F1.

**8o. The start, and the folder check.** Wave 3. Needs 8k, 8c and 8aa merged (K8's gate; K17) (local-protection §3.2–3.3, step 3).
- **Files:**
  - **`window.rs`:** `web_folder::start` runs between the instance lock and the builder, which gets `.data_directory(folder_path(...))` (tauri `webview_window.rs:1089`, read in `~/.cargo/registry`, 11 Dec 2026).
  - **`web_folder.rs`:**
    - `start`: the protection reading (8aa) starts first: `fveapi.dll` loaded and its path checked, then both readers' threads, beside `Sessions::load(now)` through `block_on`. The mode is decided (K17: fveapi at most 2 s, the shell at most 250 ms more) before the early check and before `plan_start`. Then the fixed order: the state; `take_to_pending`; `Images::signed_out()` when the pictures go out; the sweep thread; the window;
    - **the early check (K6; ADR 0022):** as soon as `start` finds a live record after `Sessions::load(now)` and the mode is decided, the shell sends the refresh natively, before the window exists. The answer arrives in a process whose mode is set, so its snapshot is written only where K17 allows. The page's `session_status({refresh: true})` joins it (single flight). K3's end check for an ended record may use the same early send. No cursor and no pull are sent, and `server_request`'s allowlist is unchanged;
    - `check_data_folder`: after `build()`, `with_webview` → `environment()` → `ICoreWebView2Environment7::UserDataFolder`, compared canonically, giving `Own`, `Elsewhere` or `Unknown`;
    - whether `FailureReportFolderPath` lies inside the folder, logged as a boolean.
  - **`commands.rs`:**
    - `Shell.data_folder`;
    - `Shell.protection`: the mode and the latest full reading, with its time. `session_status` reports `copy` (`"disk"` or `"memory"`), `reason` and `drive` (8ab adds the rest);
    - unless the check gave `Own`, `session_status` answers `{state: "blocked", reason: "dataFolder"}` for a live or ended record, and `sign_in` answers kind `dataFolder` and sends nothing;
    - both wait up to 5 s for the check.
  - **`error.rs` and `native.ts`:** `dataFolder` and `blocked`; the protection fields, with a missing or unknown `copy` read as `"memory"`.
  - No dependency entry is needed (correction 6). The build's type check guards the versions.
- **Tests:** `data_folder_compare` (letter case, `\\?\`, a trailing separator, another folder); units for the start's order; the whole stub native check, attached and green.
  - **N14 (new stub check, ADR 0022):** with the synthetic server absent, the start of a live record shows `connectionNeeded`, with no member text in the DOM.
- **Windows:** `data_folder_compare`; LM19 (F1) and the relaunch half of LM9 (F2) in local mode, in the disk pass (K18); the stub check, N14 included.
- **Level:** Tested on Windows.
- **Review:** RV-F1 and RV-F2.

**8p. Identity changes: the sign-in commit, native-first sign-out, the restart.** Wave 3. Needs 8o, plus 8g and 8t on the phase branch for local mode. Applies K2, K3 and K12 (local-protection §3.4–3.5, step 4).
- **Files:**
  - **`commands.rs`:**
    - the `identity` mutex, `identity_epoch` and `restarting`;
    - while restarting, `session_status`, `server_request` and `update_check` answer kind `restarting`;
    - **`sign_in`'s commit:**
      - if the epoch moved, the new token goes to the pending list, with `sessionChanged`;
      - the same owner keeps the folder;
      - a folder with no owner is claimed;
      - for another owner: write a new folder for the new member, store the record, reply `{restarting: true}`, save the window state, hide the window, and restart after 100 ms;
      - a state that cannot be written stores no record, and replies `storage`;
    - **`sign_out`:** as in K2.
    - **`end_account(sent)` (K3):** take the identity lock, and stop unless the record holds `sent`. If `web-folder.json` already has no owner, the folder in use holds nothing of the member (local-protection's invariant F1): retry `take()` and stop, writing nothing else and requesting no restart. Otherwise K2's steps, with `notice: "accountEnded"` in the new state and `take()` in place of `take_to_pending()`. It is a third writer of `web-folder.json` under the lock (local-protection F3). A sign-in's claim or switch writes no notice, so the notice lasts until then; `session_status` reports it with `none`.
    - **The start** records whether it failed to end the record (row 5, 7 or 9 with `take()` refused); the end check then stays off for that process (8k).
  - **The kinds** `sessionChanged`, `storage` and `restarting`, in `error.rs` and `native.ts`.
- **Tests:**
  - `crash_points_sign_out`, `crash_points_switch` and `crash_points_account_ended`: every prefix of each write order. A removal cut before its state is written changes nothing, and the next contact asks again; a later cut lands on start row 7 or 6, which finish it, with the notice;
  - `late_sign_in_after_sign_out`, `late_refresh_after_switch`, and `late_account_ended_after_switch`: an `account-ended` for a token the record no longer holds deletes nothing;
  - `account_ended_store_stuck`: a store that reads the record but refuses every `take()`. One `account-ended` gives at most one restart; the next start skips the end check, and a later `account-ended` with no owner writes nothing and requests no restart. At most one end check per process;
  - `commit_stress`: 32 tasks with random delays, then local-protection §4's invariant.
- **Windows** (local mode, in the disk pass (K18); sign-in through the page, and `sign_out` through the page's own `invoke` until 8u):
  - LM13 (F3), LM14, LM15 (F4), LM16 (F5), LM17 (F6), and LM21, LM21b and LM21c (K3);
  - **calibration, once:** LM17 on `2.0/windows-check/p8-calibration`, a throwaway commit with autofill on, must fail its `Web Data` part. It is never merged, and its run id is recorded.
- **Level:** Tested on Windows.
- **Review:** RV-F2, with RV-D.

**8q. D4 #4: the age limit for a hidden copy.** Wave 3. Needs 8g and 8j. Applies K4, with ADR 0022's hidden bound (local-protection §3.12, step 5).
- **Files:**
  - `src/sync/protocol.ts`: `HIDDEN_COPY_MAX_DAYS = 30` (K4).
  - `session.rs`. `load` deletes an ended record, with its folder, once its hidden time reaches the smaller of `HIDDEN_COPY_MAX_DAYS` and the stored retention (with `DEFAULT_RETENTION_DAYS = 30`), so start row 10 condemns the folder before the window exists.
- **Tests:**
  - `retention_default_matches_protocol`: reads `src/sync/protocol.ts`;
  - its twin, `hidden_max_matches_protocol`: the shell's `HIDDEN_COPY_MAX_DAYS` equals the protocol's;
  - `stale_record_condemns_folder`: 31 days condemns and 29 keeps, with the real store on Windows; with a stored retention of 365, 31 days still condemns;
  - `clock_fast_at_sign_in_then_corrected`: a clock 60 minutes fast at sign-in, corrected while the app is closed, leaves the copy hidden; it is deleted only after 30 days of hidden time.
- **Windows:** `cargo test`, with the real Credential Manager.
- **Level:** Tested on Windows (cargo).
- **Review:** RV-F2 and RV-X.

### Page lane (P)

**8r. The page's pure parts.** Wave 1. Applies K1, K7 and Q2.
- **Files:**
  - `apps/desktop/src/platform/start-decision.ts`: the merged `decideStart` (K1).
  - `router/session-gate.ts`, and `router/document.ts` (`loadDocument(path)` through `safeReturnPath`; `toSignIn()`).
  - `platform/device-advice.ts`, with no product name:
    - `DEVICE_ADVICE`: the Disk-mode notice of `encryption-gate.md` §5.5. Its first paragraph stays ADR 0022's (`local-protection.md:434`). It replaces local-protection §3.9's text, whose step 3 is wrong: with a local account, device encryption can be on with a clear key;
    - `PROTECTION_ADVICE`: the Memory line, the panel and the steps for each reason (§5.2); the `removed` text for each reason (§5.3); the mid-session text for each reason (§5.4); the residual line (§5.5); and the `protection` stop (§5.7).
  - `docs/2.0/INSTALL.md`: the same sections, between `<!-- device-advice:start -->` and `<!-- device-advice:end -->`. Phase 16 writes the rest of the file.
  - `__UNIIVERSE_INSTALLATION_NAME__`, in `build-constants.d.ts` and `vite.config.ts`, defaulting to "UNIIVERSE" (Q4). `fallbackProductName()` serves the two catch blocks (`brand-frame.tsx`, `privacy/page.tsx`); its `PLATFORM` branch is listed in `src/lib/platform.test.ts` (ADR 0013).
- **Tests:**
  - `start-decision.test.ts`: every row; no row opens a foreign seal; the page has no deleting branch.
  - `session-gate.test.ts`:
    - signed out: `/login` and `/privacy` stay in the app; `/public…`, `/recover` and `/setup` open the website in the system browser; `/` goes to `/login`; anything else goes to `/login?next=`;
    - `passwordOnly`: `/welcome` and `/privacy` only;
    - live: the web's own redirects.
  - `device-advice.test.ts`:
    - the INSTALL.md sections equal the module, but for the one firmware sentence the app does not show (`encryption-gate.md` §5.7), and name no product;
    - every reason has its steps, its `removed` text and its mid-session text;
    - no text tells the member to run the app as an administrator, turn the check off, keep a copy anyway, move or delete the paging or hibernation file, turn off the TPM, Secure Boot, Defender or SmartScreen, use a local account, or suspend or turn off BitLocker.
  - `platform.test.ts`.
  - An `AccountGuard` test: no reload without `uniiverse_who` (`account-guard.tsx:53-57`, settings 0ba162f).
- **Windows:** none. These are pure modules, and the Chromium specs on the runner are not Windows results.
- **Level:** Tested locally, then Tested in CI. RV-X confirms the BitLocker wording ("the entire drive") against Microsoft's BitLocker documentation (local-protection §3.9), the device-encryption wording (a Microsoft account, Entra ID or Active Directory backs the recovery key up; a standard user's Microsoft account is not enough), and the Windows Home commands (`manage-bde -resume`, `manage-bde -protectors -enable`).
- **Review:** RV-P.

**8s. The start.** Wave 2. Needs 7o (M1) and 8k. Applies K1, K3 and K7, and ADR 0022's start rule and frame.
- **Files:**
  - **`platform/start.ts`,** over 7o:
    1. the status;
    2. `currentCopy` (the seal only);
    3. the folder's notice marker;
    4. `decideStart`;
    5. the refresh, always awaited, within 15 s (the early check joined). The router may prepare the first page from the copy meanwhile, but mounts nothing before the gate (K1, rows 10–14), and discards the prepared page on a failure. `outdated` shows 7l's notice;
    6. `setDesktopSession` and `setServerFacts`;
    7. then the stop screen, the refusing database, or `openDatabase(userId)`.
  - **The frame (ADR 0022, decision 1).** Phase 8 builds it, and the stored route pattern moves into phase 8 from phase 13. Reopening on the last page itself stays in phase 13 (`/home/user/p7-designs/window-shell.md:463`).
    - `index.html`'s first frame (ADR 0016) holds a neutral outline and one outline per page layout, hidden, drawn with the design tokens' classes only (no `<style>` element).
    - A small classic script, from the app's origin and ahead of the bundle, unhides the outline that matches the stored pattern.
    - After 2 s the frame adds "Connecting to the server…".
    - The router stores the pattern of the page the start opens (`/players/[id]`, never an id or a query) in the local storage of the member's web folder, so sign-out deletes it.
    - On a memory-only PC the pattern is kept in memory only, so a start there shows the neutral outline. Rights-dependent routes (`/admin`) and a missing pattern also get the neutral outline.
  - **Memory-only PCs (ADR 0021's D4; K17).**
    - The start reads `copy` from the status. Anything but `"disk"`, a missing field included, means Memory.
    - **In Memory:**
      - `currentCopy` and `copyOnDisk` are not called;
      - `navigator.storage.getDirectory` is replaced, in the window and in the worker's scope, by a function that throws;
      - the worker opens the new mode `"memory"` (`DbMode` and `MODES`, `db-messages.ts:25` and `:137`): PGlite in memory, from the empty-schema image (`loadDataDir`), with `prepareLocalDatabase`, and no seal;
      - the empty schema may be made while the check runs; member data enters only after the check's 200.
    - Row 13's notice is Disk-only. In Memory, the start screen shows `encryption-gate.md` §5.1's line instead.
    - The stored route pattern stays in a module variable, never in web storage, so the frame shows the neutral outline.
    - The account menu's line and panel are 8u's. A `changed` status shows the mid-session line for its reason under the page header (§5.4).
    - Both outcomes of the encryption investigation pass the same start gate.
    - The two questions the D4 investigation left (`d4-encryption-verification.md` §6.4) are the owner's (ADR 0022, decision 6). P8-M (§6) asks them, with `encryption-gate.md` §3 and §4's answers recommended, and phases 8 and 9 build those meanwhile:
      - WebView2's storage stays off the disk through InPrivate mode, a fresh folder at each start and the crash reports' deletion (8ab);
      - the most sensitive fields are downloaded like the rest, into memory only.
  - **`start-inputs.ts`,** the test flavor's `src/testing/start-inputs.ts`, and `start-inputs.test.ts`: the keys change, and imports may now come from `./local-db` and `./native`, with the reasons written in the test.
  - **`platform/refusing-db.ts`.**
  - **7o's start-screen kinds:** `credentialStore`, `updateNeeded`, `dataFolder`, `storage`, `connectionNeeded`, `encryptionNotice`, `setupOnWebsite`, `signingOut`, `signOutUnfinished`, and `accountEnded` (K3): data from an earlier session was removed from this PC, with **Continue** to the sign-in page. It does not say that an account ended: a reactivation with a new temporary password gives the same answer, and on a shared Windows account the next person to start the app reads it. No wording names the product or the member.
    - They gain the frame state (ADR 0022). Phase 9 adds the kinds for 409 `ahead` and for a reported fault.
  - **`connectionNeeded`** (ADR 0022, decision 1; K1): the reason, in ADR 0022 decision 2's words for no connection, no answer in time, and an answer that is not the server's; **Try again**; and **Sign out on this PC**, which never waits on the network. Attempts run after 5, 10, 20 and 40 s, then every 60 s until 10 minutes have passed, then every 5 minutes. An attempt also runs at once on Try again, on restore and on Windows' online event, at most once every 10 s.
  - **`copy-files.ts`:** `Seal.account` and `parseSeal`. `openCopy` refuses another account, or none, and never deletes.
  - **`copy-lifecycle.ts`.**
  - **`router/app.tsx`:** the gate in `navigate` and `prepareInitial`.
- **Tests:**
  - the start's units, with row 5's notice: `accountEnded`, then `/login`;
  - `start.test.ts` with fake timers: `connectionNeeded`'s retry schedule; the 10 s floor for Try again, restore and the online event; each reason's message; and Sign out on this PC calls native `sign_out` with no network call before it;
  - the start in Memory:
    - a missing, `null` or unknown `copy` gives Memory;
    - no `currentCopy`, `copyOnDisk` or `getDirectory` call, no seal read, no notice;
    - PGlite opens from the empty-schema image, and the worker's `"memory"` mode never touches OPFS;
    - the route pattern is never written to local storage.

    Stand-in shells return `copy: "disk"` explicitly where they test the copy on disk;
  - the frame's:
    - no id or query is ever stored;
    - the stored value is one of the known patterns;
    - a memory-only session stores nothing on disk (LM23's marker method);
  - `copy-files` tests for the account;
  - e2e with a stand-in shell (the release flavor in Chromium, with `__TAURI_INTERNALS__.invoke` defined by `addInitScript`; test-only):
    - the signed-out redirects;
    - `/privacy` with the installation name;
    - no OPFS entry while signed out;
    - on `/login`, the only database call is the branding read, refused;
    - the notice before the first copy;
    - a foreign seal stops the start, with nothing opened or deleted.
- **Windows:**
  - stub check N1: signed out, `/` goes to `/login`, and no copy exists. It replaces the phase 7 check that expected the router's alert;
  - N15's page half (8w): a Memory start shows `encryption-gate.md` §5.1's line and no notice. N12's first half (the notice on a fresh folder, and no copy before Continue) moves to LM3, in the disk pass (K18).
- **Level:** Tested on Windows (N1, N15; LM3 in the disk pass); the e2e specs Tested locally and Tested in CI.
- **Closes:** 7t's "the signed-out release start shows the router's alert at /".
- **Review:** RV-P.

**8t. The sign-in seam.** Wave 2. Needs 8k. Applies K3.
- **Files:**
  - `src/lib/desktop-actions.ts`: `loginAction` moves from `NOT_ON_DESKTOP` to a third list, `NATIVE_ON_DESKTOP`, with its reason.
  - `apps/desktop/build/server-actions.ts`: the stub gains a third branch. An export in two lists, or in none, fails the build.
  - `platform/server-actions.ts`: `onDevice` over the map `{loginAction: desktopLoginAction}`.
  - `platform/sign-in.ts`: `desktopLoginAction`, checked with `satisfies typeof loginAction`.
    - One attempt id per submit.
    - `next` goes through `safeReturnPath`.
    - desktop-session §3.12's messages, plus `dataFolder`, `sessionChanged`, `storage` and `restarting`.
    - A 200 with `restarting` leaves the page as it is until the process restarts; any other 200 calls `loadDocument(next)`.
  - The web's form (`login-form.tsx`) does not change.
- **Tests:**
  - `desktop-actions.test.ts`: three disjoint lists;
  - `build/server-actions.test.ts`;
  - `sign-in.test.ts`: every outcome has a message; the password never appears in the returned state; no outcome deletes anything;
  - e2e: a wrong password shows the server's text; a temporary password lands on `/welcome`, with no copy.
- **Windows:** N2 (stub). LM2–LM5, LM12 and LM20 in local mode, once the lane holds 8g.
- **Level:** Tested on Windows.
- **Closes:** :450.
- **Review:** RV-P.

**8u. Sign-out on the page.** Wave 3, after 8p. Applies K2.
- **Files:**
  - **`platform/sign-out.ts`:**
    - `installSignOutForms(document)` adds a capture-phase submit listener:
      - it reads `event.submitter`'s `formAction` and `formMethod` first;
      - a POST to the app origin's `/api/auth/logout` gets `preventDefault()`, then `desktopSignOut()`;
      - any other POST under `/api/` gets `preventDefault()` only;
      - React's function-action forms are left alone, and propagation is not stopped.
    - `desktopSignOut()`:
      1. show `signingOut`;
      2. `native.signOut()`;
      3. wait for the restart.

      An error, or no restart within 15 s, shows `signOutUnfinished` with Retry.
  - **`platform/protection-line.tsx`:**
    - In Memory, the account menu shows one line: "Kept in memory only: this PC's drive is not confirmed encrypted." It opens the panel "Your team's data is kept in memory only", with the steps for the status's reason and drive (`encryption-gate.md` §5.2). The panel reads the protection again when it opens, for its text only.
    - With `removed`, the panel shows the reason's `removed` text, and opens once by itself only for `off` and `decrypting` (§5.3).
    - In Disk, the residual line shows when `residual` names a drive (§5.5).
    - A `changed` status shows the mid-session line for its reason, in the account menu and under the page header (§5.4).
    - Nothing in it can be dismissed, and nothing in it turns the protection off.
  - **`start.ts`:** installs the listener first.
- **Tests:**
  - jsdom `sign-out.test.ts`: native is called first, and no storage call comes before it; the submitter's and the form's attributes; methods and origins; React's forms untouched;
  - e2e: the account menu's sign-out calls native; a failing `sign_out` shows `signOutUnfinished`;
  - e2e: each reason's panel; the line in Memory only; no dismiss control; `removed` opens the panel by itself for `off` and `decrypting` only, each reason with its own text; `changed` shows the mid-session line for its reason, `suspended`'s included; `blocked` with reason `protection` shows the stop text.
- **Windows:** N8's form half (stub); LM13 through the account menu.
- **Level:** Tested on Windows.
- **Closes:** :444, together with 8r's guard test and 8p's folder removal.
- **Review:** RV-P.

**8v. Refresh and expiry while the app is open; temporary passwords and unfinished setup.** Wave 3. Needs 8s (and 8g for local mode).
- **Files:**
  - `platform/session-watch.ts`, `watchSession(expiresAt)`:
    - a timer re-armed in steps of at most 2^31−1 ms;
    - checks on `visibilitychange`, on `focus`, and every 60 s while visible; anything but live calls `toSignIn()`;
    - a focus refresh when the last one is more than 10 minutes old.
  - `platform/server-actions.ts`: `SESSION_ACTIONS`. After `setPermanentPasswordAction` or `finishSetupAction`, it awaits `sessionStatus({refresh: true})`, then calls `loadDocument`. A 401 means signed out only with `ended`. A reload through `loadDocument` passes the same start gate (K1; ADR 0022).
  - `platform/server-actions.ts` also maps 403 `{error: "certification"}` to a new failure kind, `certification` (ADR 0021's D2; the server side is 8z): "This account can only view. Nothing was changed." for a write, "This isn't available to this account." for a read. It names no product and no member. It is only the message: the server refuses either way.
  - The `setupOnWebsite` screen, with **Open the website** (at `/welcome`), **Continue** and **Sign out on this PC**.
  - `passwordOnly`.
- **Not in phase 8 (ADR 0022).** The banner, the lock, the shell's age and the 10-minute rule belong to phase 9's state and phase 12's screens. The watch keeps its 60 s session checks and its focus refresh.
- **Tests:**
  - `session-watch.test.ts`: fake timers, with steps of 2^31−1 ms;
  - `server-actions.test.ts`: a refresh, then `loadDocument`; a stale 401 can be retried; 403 `certification` maps to the new kind, with each message, and a 403 with another error stays `refused`;
  - an e2e spec (the release flavor, a stand-in shell answering 403 `certification`): a refused save shows the message, and the page keeps its input.
- **Windows:** N5 and N6 (stub). LM6, LM7, LM8, LM10, LM11 and LM18 in local mode.
- **Level:** Tested on Windows.
- **Closes:** the phase 8 parts of :445 and :434.
- **Review:** RV-P.

### Protection lane (G)

**8aa. The protection reader.** Wave 0, off windows-ci; merged forward at M1. Applies K17 (`encryption-gate.md` §1–§2).
- **Files:**
  - **`src-tauri/src/protection.rs` (new).**
    - **The platform-free core:**
      - `classify(flags)`: `REQUIRED` 0x1109, `REFUSED` 0x2CF4 and `UNSEEN_LOW` 0x8002, and the reasons `off`, `clearKey`, `converting`, `decrypting`, `suspended`, `locked` and `unknown` (§1.4, §1.6);
      - the structure checks (§1.5);
      - `fuse(fve, shell)` (§1.4);
      - `decide(volumes)`, with the system volume's condition (§2.1);
      - the gate list, items 1–7, each as written and as resolved, and the letter rule: only an exact `X:\` mount name is a drive letter (§2.1).
    - **On Windows:**
      - **the loading:** `SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32 | LOAD_LIBRARY_SEARCH_APPLICATION_DIR)` first in `main`, before any thread starts; `LoadLibraryExW` with `LOAD_LIBRARY_SEARCH_SYSTEM32`, before the shell reader's thread starts; the loaded module's path (`GetModuleFileNameW`) must be System32's;
      - **the fveapi reader:** a 4,096-byte buffer with sentinels; `S_OK` only; the GUID form for every reading if `fve_guid_path` shows that it reads, otherwise `\\.\X:`, with `GetVolumeNameForVolumeMountPointW("X:\")` naming the volume just before and just after the reading;
      - **the shell reader:** one STA thread; `PSGetPropertyKeyFromName`, which must give `{2d15a9a1-a556-4189-91ad-027458f11a07}` 1717; a new `SHCreateItemFromParsingName` for each reading;
      - **volume resolution:** as written and as resolved, deduplicated by volume GUID. A UNC path, a remote drive and a path that does not resolve are not confirmed;
      - **the residual places:** paging files, hibernation, crash dumps, and the per-program `LocalDumps` keys (§2.3);
      - **time limits:** at start, the mode waits for fveapi at most 2 s and for the shell at most 250 ms more, and the shell's answer within 5 s still completes the reading; later readings, 5 s for each reader. Each reader runs on a thread of its own;
      - `Protection::read(paths)` never panics, and never blocks past its limit.
    - **Logs:** classes, counts, drive letters and flags in hex only; never a path beyond a drive letter, or a volume GUID (§1.10).
  - **`Cargo.toml`:** a direct `windows = "0.62"` dependency for Windows (0.62.2 is already locked through webview2-com). Its features are `d4-encryption-verification.md` §6.7's, plus `Win32_System_LibraryLoader` and `Win32_System_Registry`.
  - **`examples/gate_probe.rs`:** runs the shipping reader. For each volume it prints the class, the flags in hex, the converted percentage, the header after the call, and the shell's VARTYPE and value. It prints no names, and no paths beyond drive letters.
  - **The by-hand probe** (the `bitlocker_probe` input, D5) gains a run of `gate_probe` as each of its readers, in each state.
- **Tests** (`encryption-gate.md` §7.2, §7.3):
  - `classify_every_observed_state`: the 13 states of runs 1 and 2, and windows_exporter's eight Windows 11 readings, each to its verdict;
  - `predicate_bits` and `reasons_cover_predicate`;
  - `structure_checks`, `module_path_rules`, `letter_rules`, `fuse_matrix`, `decide_volumes`, `gate_paths`, `start_limit`;
  - on Windows (`tests/protection_windows.rs`):
    - `fve_reads_runner_volumes`;
    - `fve_dll_from_system32_only`: an invalid `fveapi.dll` beside the test binary and in the working folder is not loaded, and the module's path check passes;
    - `resolved_volume_follows_junction`;
    - `fve_guid_path`;
    - `letter_names_volume`;
    - `shell_reader_values_elevated`;
    - `reading_time_limit`.
- **Windows:**
  - `cargo test` on `2.0/windows-check/p8-protection`, and the job's stub mode, which shows the app starts with `SetDefaultDllDirectories` in place;
  - then one by-hand probe run with `gate_probe`. Its verdicts must equal the probe's 13 rows, for all three readers. It also settles the structure checks that wait on it (`encryption-gate.md` §1.5).
- **Level:** Tested on Windows (the runner's volumes; the 13 states through `gate_probe`); the core Tested locally.
- **Review:** RV-G1.

**8ab. Memory-only mode in the shell.** Wave 3, after 8o, beside 8p. Applies K17 (`encryption-gate.md` §2–§3).
- **Files:**
  - **`main.rs`:** after 8aa's `SetDefaultDllDirectories`, and before any thread starts, `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`, `WEBVIEW2_BROWSER_EXECUTABLE_FOLDER`, `WEBVIEW2_RELEASE_CHANNELS` and `WEBVIEW2_CHANNEL_SEARCH_KIND` are removed from the process's environment, each logged as a boolean. `WEBVIEW2_USER_DATA_FOLDER` stays, for 8o's folder check (§3.2).
  - **`src-tauri/src/webview_env.rs` (new).** It makes the WebView2 environment for the window on every PC, on the main thread, as wry's `create_environment` does (wry-0.58.2 `src/webview2/mod.rs:332-410`):
    - the folder;
    - the window's `additionalBrowserArgs` if the configuration sets them, otherwise wry's defaults (`WRY_DEFAULT_ARGS`, `webdriver-build.mjs:33`). A proxy with no arguments is refused;
    - extensions off;
    - the user's language;
    - the default scroll bar style;
    - `set_is_custom_crash_reporting_enabled(true)` (webview2-com-0.39.1 `options.rs:217`).

    Before it, the WebView2 policies `AdditionalBrowserArguments` and `BrowserExecutableFolder` are read under `HKLM`, then `HKCU`, with the value names the executable's file name, the AUMID when packaged, and `*`. In Memory any value blocks the start. In Disk, a `BrowserExecutableFolder` value blocks it, and so do arguments other than the proxy switches. `ReleaseChannels` and `ChannelSearchKind` are logged only (§3.2). `Cargo.toml` adds the `windows` feature `Win32_Globalization`.
  - **`window.rs`:**
    - the builder gets `.with_environment(env)` and `.incognito(mode == Memory)`. `.data_directory` stays, as the web context's key;
    - after `build()`, in Memory, `ICoreWebView2_13::Profile().IsInPrivateModeEnabled()` must read true within 5 s. Otherwise the protection state is `blocked`. wry skips InPrivate silently when the environment lacks `ICoreWebView2Environment10` (`src/webview2/mod.rs:440`). `session_status` and `sign_in` wait for the result, up to 5 s, as they wait for 8o's folder check;
    - **Save As and Print off on every PC,** through `with_webview` (§3.2, §3.10): an `AcceleratorKeyPressed` handler takes the browser's action from Ctrl+P, Ctrl+Shift+P, Ctrl+S and Ctrl+Shift+S; a `ContextMenuRequested` handler keeps only cut, copy, paste, paste as plain text, select all, undo, redo and the spelling suggestions (without `ICoreWebView2_11`, default context menus are off); a `SaveAsUIShowing` handler cancels every time. Each stopped attempt is counted in the log.
  - **`web_folder.rs`:** in Disk, the chosen folder is resolved again before the builder. If it lies on a volume that is not confirmed, the start plans again in Memory.
  - **Crash reports** (§3.4):
    - the crash-report folder (`FailureReportFolderPath`, `ICoreWebView2Environment11`) is judged once the environment exists, before the window. Outside the web folder, in Disk, its volume joins the gate, and one that is not confirmed blocks the start; in Memory, outside blocks the start. Unreadable blocks in both modes;
    - in Memory, a `ProcessFailed` handler deletes what lies under that folder at +5 s, +30 s and +120 s; the same deletion runs every 60 s, and at exit. It follows no link, and logs counts only.
  - **`session.rs`:** `keep_snapshot` holds only in Disk, not blocked, with `changed` false, under a full reading no older than 60 s that confirms the profile's volumes (`%LOCALAPPDATA%`, `%APPDATA%`). It is evaluated in every `fit` and `update_if`. Otherwise `fit` stores `snapshot: null`, the snapshot stays in `Shell`'s memory, and a start strips a stored one.
  - **`images/mod.rs`:** in Memory, in Disk after `changed`, and when the reading before a write fails, `Limits::kept(Member)` is false. Members' pictures go to a memory partition (least recently used first out, 32 MiB), emptied at each generation. In Memory, avatars are asked for as the WebP copy of at most 288 px. Art stays on disk.
  - **`commands.rs`:**
    - `session_status` gains `changed`, `removed` and `residual` (§3.11);
    - `server_request` answers with `disk`: true only in a Disk process, with `changed` false, under a full confirming reading no older than 60 s when the answer arrives. Its errors gain the kinds `protectionChanged` and `protectionUnread`, which phase 9's copy-only routes use (§2.5);
    - `{state: "blocked", reason: "protection"}`, and the `protection` kind for `sign_in`, work as `dataFolder` does (8o);
    - before each write of member data in a Disk process, a full reading no older than 60 s; a staler one is renewed first, up to 5 s. There is no timer, resume detector or focus trigger (§2.4);
    - a reading that refuses sets `changed`, sends new pictures to memory, strips the record's snapshot, and marks every later answer `disk: false`. A reading that fails holds only the write it guards (§2.5).
  - **`error.rs` and `native.ts`:** the fields and the kinds. `native.ts` reads a missing or unknown `copy` as `"memory"`, and a missing `disk` as false.
  - **The checks of LM23–LM28 and the calibration,** in `native-check-local.mjs`, written in this lane against the disk pass. 8w runs them.
- **Tests** (`encryption-gate.md` §7.2):
  - `plan_start_memory_rows` (with 8n's table);
  - `replan_on_web_folder`: item 6's second resolution, just before the builder, lands on a volume that is not confirmed, so the start plans again in Memory;
  - `keep_snapshot_rules`, `write_freshness`, `relay_rules`, `changed_after_refusal`, `memory_partition_bound`, `no_member_file_in_memory`, `crash_folder_rules`, `crash_cleanup_bounds`, `inprivate_rules`, `environment_overrides`, `save_print_rules`, `status_shape`;
  - `environment_args`:
    - the release and WebDriver configurations' arguments hold `msSmartScreenProtection` (Q1a);
    - without `additionalBrowserArgs` they equal `WRY_DEFAULT_ARGS`;
    - a proxy with no arguments is refused;
    - the test fails if `Cargo.lock` holds a wry other than 0.58.2.
- **Windows:** `cargo test`; the stub check with N15; LM23–LM28 and the calibration by dispatch (8w).
- **Level:** Tested on Windows.
- **Review:** RV-F1 (the environment, the overrides and the deletion), and RV-G2.

**8ac. The memory-only prototype.** Wave 1, after M1. Applies ADR 0022's decision 6 (`encryption-gate.md` §6).
- **What:** PGlite in memory (`new PGlite()`), filled with synthetic data at production scale, never production data. The scale is the counts of the 3 Nov 2026 audit (`SYNC.md:194`: about 4,951 account games), with ranks, mastery and history to match. It measures:
  - the time to create the database, from the empty-schema image (`loadDataDir`) and by initdb with the embedded migrations, and the image's installer bytes;
  - the time to load the data;
  - after the load, and after an hour of scripted navigation with an incremental pull applied every 3 minutes: the worker's memory; the memory file system's size; PGlite's effective `shared_buffers`, `min_wal_size`, `max_wal_size` and `wal_segment_size`; and the whole app's memory (the shell and WebView2's processes, private working sets summed over the process tree), against PERFORMANCE.md's 400 MB.
- **Where:** in the container (Chromium) first, then on the runner through 7j's test shell (`?store=memory`).
- **Outcome:**
  - the memory-only start's target in PERFORMANCE.md: ≤ 10 s median and ≤ 15 s p95 at 10 Mbit/s, with the check and the full sync, cold functions counted. 8ac may set it lower from its measurement, never higher;
  - the empty-schema image stays the default, unless initdb alone meets that target.

  If the memory or the time misses, the levers, in order: PGlite's settings (the WAL sizes and buffers), then phase 9's smaller first snapshot (ADR 0022).
- **Level:** Tested locally; Tested on Windows. Every figure is labelled "local: synthetic data, no network".
- **Review:** routine; RV-G2 reads the figures.

### Phase branch

**8w. Local mode complete, and the isolated runs.** Wave 4. Applies K9 and K10.
- **Files:**
  - `native-check-local.mjs`: LM1–LM28 complete and in order (LM0–LM22 in the disk pass, K18; LM23–LM28's checks written in 8ab's lane), with the throttle last. LM21's accounts (and LM21b's and LM21c's) are a second normal account and an administrator (`is_admin`), made by `createSyntheticMember`, which gains an `administrator` kind and, for SC15–SC17 and LM22, a `certification` kind, which creates the certification account and opens a window by SQL in 8z's format, with a password random per run and never printed. Each of the three starts from a reset;
  - `desktop.yml`: step limits set from the measured times;
  - the TESTING.md rows, written in 8x.
- **The server check.** SC1–SC14 are server.md §3.18's S1–S14, renamed. SC15–SC17 are the certification account's (8z), written here: SC15, a sign-in in an open window answers 200 with `certification`; SC16, a write, a storing read and a plain read each answer 403 `certification`, a member's picture answers an empty 403, and the account's row and the row counts are unchanged; SC17, after the harness closes the window, the refresh answers `account-ended` and the old password gets the generic refusal. The run order is SC1–SC12, then SC15–SC17, then SC13 and SC14.
- **Stub mode** (the native check step, on every Desktop run): phase 7's checks, F0, N1–N6, N8, N9, N13, N14 (8o) and N15 (8ab), all in Memory (correction 10). N7, N10 and N11 became LM13, LM17 and LM16. N12's first half is now part of LM3, in the disk pass.
  - **N15:**
    - `copy` is `memory`, `reason` is `off` and `drive` is `C`;
    - the shell's log has InPrivate true, the module's path checked, and the crash-report folder inside the web folder;
    - after the start, the web folder has no `File System` folder;
    - the start screen shows the Memory line, and no notice.
- **Local mode** (dispatch-only; LM0–LM22 run in the disk pass, K18):

  | LM | What it checks | From | Lands with | Step |
  |---|---|---|---|---|
  | LM0 | The app starts against the local server; `/login` renders; the reset and the recording work | – | 8c | A |
  | LM1 | Signed out: `/login` renders with the installation name; `/` goes to `/login`; no copy | L1, N1 | 8s | A |
  | LM2 | A wrong password: the server's sentence; nothing stored (the credential count is unchanged) | R5, L2 | 8t | A |
  | LM3 | Sign-in through the form, with the normal account: one POST `/api/desktop/session`, with the User-Agent and no `Authorization` or `Cookie`; the page gets the 200 without the token; the notice comes first, with no copy before Continue; then the session is live, the copy is sealed with the account, the folder is claimed (the tag matches, as a boolean), and the row's `client` is `desktop` with the agent `UNIIVERSE-Desktop/…` | R1, L3, N2, N12, F2 | 8t, with 8o | A |
  | LM4 | The token is nowhere: no `d1.` token, in any of the four encodings, in the app folder, the WebView2 folder in use, web storage, cookies, the URL, the DOM or the server's output | R2, SC12 | 8t | A |
  | LM5 | The recording: no `Authorization` or `Cookie` at sign-in; `Authorization` only under `/api/desktop/`; no `Origin`, `Sec-Fetch-*` or `Cookie` on any request, image fetches included; no token in a path; no `Set-Cookie`; the User-Agent on every request | R3, L13 | 8t | A |
  | LM6 | A display name changed by SQL shows after a focus refresh and reload. `server_request` refuses GET and POST `/api/desktop/session`, `/session/end`, and their query and trailing-slash forms, without sending anything | L4, R4 (K6), N9 | 8v | A |
  | LM7 | A second desktop session (Node `fetch`, no `Origin`) changes the password through the action call. The app's next call gets 401: the session ends, the token is gone, the copy is kept hidden, and `/login` shows | R7, L5 | 8v | A |
  | LM8 | `created_at` moved back 24 hours by SQL: 401; the session ends; the token is gone; the copy is kept hidden | R8, N5 | 8v | A |
  | LM9 | The same member signs in again: the same folder, the same `copyId` | L6, F2 | 8o, 8p | A |
  | LM10 | A temporary password: `/welcome`, with no copy. Setting a permanent password refreshes and reloads, and the copy is created. The member's other sessions end; this one stays | L7 | 8v | A |
  | LM11 | Unfinished setup: `setupOnWebsite`, and no copy | L8 | 8v | A |
  | LM12 | An inactive member with a hidden copy of their own (deactivated by SQL, which writes no note): the generic sentence; nothing stored. The recording shows one end check after the refusal, answered `signed-out`; the hidden copy and its marker stay (K3's interim and its SQL limit) | L9, without its deletion half | 8t, with 8k | A |
  | LM18 | With the server stopped, a live session shows `connectionNeeded`, with no member marker in the DOM and the copy untouched. With the server back, Try again (or the automatic attempt) mounts the start's page without a new sign-in. A sign-in shows the connection message, and sign-out completes locally | L12 | 8v | A |
  | LM19 | A launch with `WEBVIEW2_USER_DATA_FOLDER` logs `elsewhere`, `sign_in` answers `dataFolder`, and no POST reaches the server; an attached launch logs `own` | F1 | 8o | A |
  | LM13 | Sign-out from the account menu: a new process within 15 s, on `/login`; no owner, and a new folder id; the old folder gone within 60 s; the main credential absent; once the server's log shows `/session/end` with a bearer, the pending entry is absent and the row gone; the picture folders and trash are empty | F3, R9, R10, N7, L11 | 8p (by `invoke`), 8u (the menu) | B |
  | LM14 | The server stopped at sign-out: the main entry gone, the pending entry present, the page signed out. After the server and the app restart: `/session/end` with a bearer, both entries gone, the row gone | R11 | 8p | B |
  | LM15 | Ten interrupted sign-outs (`WM_CLOSE` or `TerminateProcess` after 0–400 ms). After a relaunch, one of two states holds, never a mix: signed in, in the same folder, with the credential; or signed out, with no owner, no credential, and the old folder gone within 60 s. As built (RV-F2-1): each interruption counted by where it stopped, and one sign-out cut after each of its steps (the state, the record, the pictures) by the WebDriver builds' cut switch, each exit 86 and the relaunch's row as its step gives (TESTING.md §4) | F4 | 8p | B |
  | LM16 | A member switch: A's markers are found in A's folder (the control); A's row is deleted by SQL, and a refresh hides the session; B signs in and the app restarts; B is live in a new folder; A's folder is gone; A's markers are found nowhere; the notice shows again for B | F5, N11 | 8p | B |
  | LM17 | D4 #5. The control finds the markers before sign-out. After sign-out and the exit of every app process: no marker and no token in `%LOCALAPPDATA%\<identifier>`, `%APPDATA%\<identifier>` or `%TEMP%` files newer than the run; `image-cache\v1\private` and its trash empty; no autofill row with the username marker in `Web Data`, and no `logins` row in `Login Data` (copies read with `node:sqlite` after the exit). With 7j's test shell in the job, the demo copy's markers too. The calibration run, with autofill on, must fail the `Web Data` part. LM23 covers a Memory session | F6, N10, L11 | 8p | B |
  | LM21 | An ended account (K3): the second normal account signs in through the form, writes a marker into its copy, and the app closes. The administrator's desktop session (Node `fetch`, no `Origin`) deactivates it through the action call. At the relaunch the start's refresh gets 401 `account-ended`; a new process within 15 s shows `accountEnded`, then `/login` after Continue; no owner, a new folder id, and the old folder gone within 60 s; the main credential and the pending entry absent; the marker found nowhere | – | 8p, with 8s | B |
  | LM21b | The end check, after a revocation (K3), with no clock change: as LM21 to the marker, then the administrator's session signs the account out everywhere through the action call. At the relaunch the refresh gets 401 `signed-out`: the session ends, the copy is kept hidden, and the credential is still present (it now holds the ended record's token). The app closes; the administrator deactivates the account. At the next launch the recording shows the end check, a GET `/api/desktop/session` with a bearer, answered `account-ended`; then as LM21 from the new process | – | 8p, with 8s | B |
  | LM21c | Nothing may be deleted (K3): as LM21b to the deactivation, then the administrator reactivates the account with the same password before the launch. The end check is answered `signed-out`; the same folder and owner, the marker still in that folder, the credential present, no `accountEnded` | – | 8p, with 8s | B |
  | LM22 | The certification account (8z): its synthetic account signs in through the form; the session is live and the row's `client` is `desktop`. A save on Settings shows the read-only message, and the account's row is unchanged (a boolean). The harness closes the window. At the relaunch the refresh gets 401 `account-ended`; a new process within 15 s shows `accountEnded`; the old folder is gone within 60 s; the main credential and the pending entry are absent | – | 8z and 8v, with 8p and 8s | B |
  | LM23 | A Memory session (the mounted folder's access path removed, so the app's folder is a plain folder on C:; the launch sets `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--enable-logging --v=1`): `copy` is `memory` with `reason` `off`, and InPrivate is true. After a sign-in, markers go through the page into the copy, local storage, session storage, IndexedDB and Cache Storage; an OPFS write throws; a member's picture is shown; the helper sends Ctrl+S, Ctrl+P and Ctrl+Shift+S and opens the context menu. During the session and after every app process has exited: no marker in the app's folder (every web folder), `%APPDATA%\<identifier>`, the `%TEMP%` files newer than the run, Downloads, `%LOCALAPPDATA%\CrashDumps`, the WER queues, `%SystemRoot%\Temp` or the crash-report folder; no file under `image-cache\v1\private` or `tmp`; no snapshot in the credential record; the variable logged as removed, and no `debug.log` in the web folder; no dialog, no new file in Downloads or Documents, the stopped attempts counted, and no Save As or Print item in the menu | LM17's memory clause | 8ab | B |
  | LM24 | Crash reports. In Memory, a renderer crash (`Page.crash` over the DevTools protocol), with the crash-report folder polled every 250 ms: a dump appears, then is gone within 2 minutes; none remains after exit; no marker is found (if the calibration adopted a crash switch, no dump ever appears). In the disk pass, the same crash's report stays inside the web folder. Then, in Memory, the helper crashes the shell once: whether a new file, and a marker, appeared in `%LOCALAPPDATA%\CrashDumps` or the WER queues is recorded as booleans, and does not fail the row | – | 8ab | B |
  | LM25 | Disk to Memory at a start: a Disk session writes a marker into its copy, and the app closes; `Suspend-BitLocker` on the VHDX. At the next launch, `copy` is `memory` with `reason` `suspended`, and `removed` is true; the panel does not open by itself, and shows `suspended`'s `removed` text; the old folder is gone within 60 s; the record has no snapshot; `image-cache\v1\private` is empty; the marker is found nowhere on the VHDX's files | – | 8ab, 8u | B |
  | LM26 | A change mid-session: a Disk session; `Suspend-BitLocker` on the VHDX, then the page asks for a member's picture not yet kept. Within 10 s, `changed` is true with `reason` `suspended`, and the mid-session line shows `suspended`'s text; that picture leaves no new file, and neither does a later one; the record holds no snapshot. After `Resume-BitLocker` and a relaunch, `copy` is `disk` and the folder is kept | – | 8ab, 8u | B |
  | LM27 | Memory to Disk: after LM23, the plain folder is removed and the access path added back. At the next launch, `copy` is `disk`, the notice shows before the first copy, and the copy is made in the web folder on the VHDX | – | 8ab, 8s | B |
  | LM28 | The gate's paths, in the disk pass; each case expects `copy: memory` at its launch: `<app>\image-cache` a junction to `C:\gate-j` (reason `off`, drive `C`); `TEMP` and `TMP` on `C:\gate-t` (reason `off`, drive `C`); the second VHDX, unencrypted and without a letter, mounted at `<letter>:\tmp` with `TEMP` there (reason `off`, or `unknown` if `fve_guid_path` showed that the GUID form does not read; drive null) | – | 8aa, 8ab | B |
  | LM20 | Last, after clearing `auth_failures`: 8 wrong sign-ins, then the 9th shows the throttle sentence and the wait; nothing stored | R6, L10 | 8t | B, last |

- **Calibration of LM23 and LM24, once** (from 8ab's lane, on `2.0/windows-check/p8-calibration-memory`; a throwaway commit, never merged; every run id recorded):
  - the calibration build turns off `.incognito`, the InPrivate check's enforcement (keeping its log line), the crash deletion and any adopted crash switch. LM23 must fail on each store's marker (local storage, session storage, IndexedDB, Cache Storage), and the file that held each is recorded; a store whose marker never reaches the disk is recorded, and the protection record drops its claim for that store. LM24's dump must appear and stay. The run scans, once, every file on C: and D: written after it started, except the job's workspace and the page file. It measures `--disable-crash-reporter`, then `--disable-breakpad`, each with a renderer crash (`encryption-gate.md` §3.4);
  - a second launch, with InPrivate off and the enforcement on, must show `blocked` and write no marker;
  - a third, with everything on (a variable read only by that throwaway build), must pass.
- **Four measurements (ADR 0022),** added to the isolated runs:
  - the window's show time on Windows under ADR 0016's rule, against the frame's target of 1 s median. If the rule misses it, the window shows at the frame's first paint instead, an amendment of ADR 0016 that the sessions record states;
  - launch to first page with the check, warm and cold;
  - a Memory start, launch to first page with the check, warm and cold, with 8ac's synthetic data, against the target 8ac set. Within it: the gate's time inside the frame (K17's limits), the fresh folder's cost, and P, the bytes of members' pictures fetched;
  - the whole app's memory in Memory, after an hour of use (scripted navigation, a pull every 3 minutes), against 400 MB.

  A fresh folder at each Memory start stays only while the Memory start and the frame meet their targets; otherwise one kept Memory folder, whose crash-report folder is emptied at each start, using the path LM24 verified (`encryption-gate.md` §3.1). P replaces the 2 MB assumed in N (§6.5). The protection record states the figures.

  Every figure is labelled "local: no network, no cold start", and the third and fourth "local: synthetic data, no network, no cold start" (`docs/2.0/PERFORMANCE.md`; `encryption-gate.md` §7.4). No production request is made for these runs.
- **Tests:**
  - one dispatch on the phase branch's head runs the server check, then local modes A and B;
  - in the container: the server check against `next start` on PostgreSQL 16, and the LM checks that cross no restart (LM1–LM12 and LM20) on WebKitGTK in launch mode. LM18 is not among them: since 8p its sign-out restarts the app (K2), and 8u's LM18 follows that restart (8u's record, d7287aa).
- **Level:** Tested on Windows (LM0–LM28, SC1–SC17); Tested in an isolated environment (D7, on both systems); the Linux subset Tested locally.
- **Review:** RV-E reads the results.

**8x. Records and documents.** Wave 4.
- **Files:**
  - the sessions record, the folders record and the protection record, with the next free numbers (K14; 0023, 0024 and 0025 at the time of writing), and the pointers in the amended records (§5). The P8-R record waits for the owner's answer;
  - the sessions record gains a section on the certification account as built (8z), citing ADR 0021's D2, with its exception to SYNC.md:10's rule: a copy narrower than any web view, for an account the website refuses;
  - `docs/2.0/CERTIFICATION.md` (new): the account as built, the Owner's checklist for each release, and the text for Partner Center's "Notes for certification", marked as a draft to be checked against the built app in phase 16. A test checks that its notes equal `CERTIFICATION_NOTES`;
  - `PLAN.md`: the rows of §7, and the phase's progress line;
  - `TESTING.md`, with the disk pass, N15, LM23–LM28, the calibration and the by-hand probe's `gate_probe`;
  - `docs/2.0/PERFORMANCE.md`: in the row "Start on a PC whose encryption is not confirmed", "set after phase 9's prototype of PGlite in memory (ADR 0022)" becomes "set by phase 8's prototype (8ac): ≤ 10 s median, ≤ 15 s p95 on 10 Mbit/s, with the check and the full sync", or the lower figures 8ac set; and the memory measured after an hour (8ac, 8w);
  - `DECISION_REGISTER.md`: D8's lines, Q1a's ten facts, P8-R, P8-C and P8-M, as §6 words them; D4's "Needs you", addition 1, its "Crash reports" and "The cost" consequences and a new consequence, Q1a's bullets, and A7's "Your steps now", as `encryption-gate.md` §10 B words them. D4 item 5's sentence on disabled and deleted accounts, and addition 7's on the saved sign-in, keep the owner's words and gain only what §5 says. The sentence below the additions (`DECISION_REGISTER.md:240`) changes: an `account-ended` removal and D4 #4's age limit take the member's whole web folder, as sign-out does (`stale_record_condemns_folder`), which is more than "reach only the copy"; it protects more and needs no answer (criterion 4), and Q1a facts 3 and 4 state it;
  - `apps/desktop/README.md`: the native check's modes;
  - `FEATURE_PARITY.md`: sign-in and sign-out on the desktop.
- **Tests:** `pnpm verify`.
- **Review:** routine (ADR 0020's low tier). RV-E checks that the records match the code.

**8y. The exit run, and the merge.**
- §8's exit check.
- The ready pull request's CI and Desktop runs are green on the head, and a dispatched run on the same head has every dispatch-only step green.
- The review ledger is settled.
- Merge under D6, with the merge method and the expected head SHA.
- M2's full regression and comprehensive review follow, once phase 9 has merged (PLAN §3).

---

## 4. Reviews (CLAUDE.md §8, ADR 0020)

Phase 8 is high risk, so it gets several independent reviewers and adversarial skeptic panels (CLAUDE.md §8 :81–116; ADR 0020).
- **Lane reviews** read the lane's own changes only: a three-dot diff against the phase branch (`git diff 2.0/phase-8-desktop-sessions...<lane head> -- <paths>`). They run before the lane merges into the phase branch.
- **Panels** run once their whole attack surface exists (wave 3), so no panel reads partial code twice.
- **Fix diffs** are read only by the reviewer who raised the finding.

| Review | Class | Reads | Brief |
|---|---|---|---|
| RV-H | One independent review (medium: test tooling and the workflow) | H's diff (8a–8c), and every `desktop.yml` change from any lane (8l, 8w) | Dispatch-only conditions; no new job, trigger or schedule; `actionlint`; the database refused unless loopback; random passwords never printed; counts-only output; processes ended by id and creation time; the reset refuses outside CI; the recording proxy adds no header; the attach fallback is safe |
| RV-S1 | Independent reviewer 1: authentication | S's diff for 8f and 8g: `sign-in.ts`, `auth.ts`, `users.ts`, `session-endpoints.ts`, the routes, `protocol.ts`, `server-facts.ts`, and their tests; 8z's `certification-account.ts`, `actions/certification.ts`, the panel and its changes to `sign-in.ts` | The web's checks, unchanged; the throttle claimed first; refusals that cannot be told apart; the locked opening and its races; the token shown once; no cookies and no CORS; 503 fails closed, with no orphan row; the password-change budget; an additive contract; the certification account's sign-in: desktop only, only against an open window's hash, refusals that cannot be told apart, the password shown once and logged nowhere; Extend's bound |
| RV-S2 | Independent reviewer 2: sessions and the migration | S's diff for 8d, 8e and 8h: `drizzle/`, the schema, `sessions.ts`, `session-state.ts`, `account-jar.ts`, `proxy.ts`, `browser.ts`, the prelude, `log.ts`, and the account ends (`account-admin.ts`, `repositories/users.ts`, `erasure.ts`); 8z's changes to `sessions.ts`, `session-state.ts`, the prelude and the guards | 0077 is additive, its lock behaviour, its frozen hash; the two kinds never overlap; resolution only in request scope; the proxy's order (426 first, then the desktop rules); browsers refused everywhere; revocation is complete; every deletion of a desktop row but `/session/end` notes it, in the same statement, and nothing notes a web row; only a reactivation with a new temporary password clears a note's account id; a note keeps no account id after a deletion, and lasts no longer than the hidden bound; logs carry no values; 0077's certification additions (the constraint's NULL cases, `password_hash IS NULL`, the index, the window's 21-day bound); the resolution and `accountEnded` clauses; the prelude's default deny and its allowlist; the open's and the close's transactions |
| RV-S3 | Adversarial skeptic panel, 4 skeptics | All of S's diff, at wave 3 | One attacker brief each: learn passwords or an account's state (`account-ended` included); steal or replay a token (logs, URLs, headers, caches, `Origin`); confuse the kinds, cache scopes or races; as the certification account, or as an administrator acting on it, gain any right, a player profile, a web session, a write, a Riot request, a member's picture or name, or a desktop route that serves it by default |
| RV-N1 | Independent reviewer 3: the token's path | N's diff (8j–8m) | The token never reaches the page, a log or an error; the allowlist; `forget_if`, and what deletes on `account-ended` (RC18); the ended record's token; the pending list; the update's header rewrite; the proxy and loopback; timeouts; `/api/*` refused; the autofill key |
| RV-N2 | Independent reviewer 4: concurrency and the clock | N's diff for 8j and 8k | The credential thread's order; single flight and the attempt cache; the instance gate; the clock rules; W5's stress |
| RV-F1 | Independent reviewer 5: destructive operations | F's diff for 8n and 8o, and G's for 8ab's `webview_env.rs`, its overrides and its crash-report deletion | The sweep's bounds; links and junctions; names only from `read_dir`; the retries; Newer gating; the folder check's comparison and its failure modes; the deletion's bounds; the environment matching wry's |
| RV-F2 | Independent reviewer 6: crash safety | F's diff for 8o–8q | The start table; the write order; every cut, the `account-ended` removal's included, and a store that never lets the record go; the epoch; the restart; the retention's condemn; LM15's results |
| RV-P | Independent reviewer 7: the page's sign-in flow | P's diff (8r–8v) | The gate's rules; `decideStart` (no foreign open, no deletion); the sign-in seam (no password kept; one attempt id); the sign-out forms; refresh and expiry; the Q2 name; the advice text |
| RV-G1 | Independent reviewer 8: the protection reader (high: a privacy gate) | G's diff for 8aa | Every failure lands on "not confirmed"; the predicate against both runs and windows_exporter's readings, with the bits never seen refused; the structure checks; the DLL loaded from System32 only, its path checked, and `SetDefaultDllDirectories` first; the letter rule and the letter checked against the volume read; the volumes as written and as resolved, and the system volume's condition; time limits and abandoned threads; no personal data in output |
| RV-G2 | Adversarial skeptic panel, 3 skeptics: memory-only mode | 8o's gate wiring, 8ab, 8s's Memory start, 8u's line and 8ac's figures, at wave 4 | One attacker brief each: make the gate confirm a drive that is not protected (a stale reading, a junction, a mounted folder, a redefined drive letter, a moved folder, `LocalCache`, the system volume, the DLL, a changed structure); make a Memory session put member data on the disk (WebView2's storage, a variable or a policy that adds browser arguments, Save As and Print, crash reports and where they lie, `%TEMP%`, logs, the credential record, pictures); make a Disk process write new member data after its protection is lost (the relay's mark, a failed reading, the snapshot, pictures, phase 9's write paths) |
| RV-D | Adversarial skeptic panel, 3 skeptics: the desktop | N, F and P's diffs, at wave 3 | One attacker brief each: make member B see A's data; make sign-out, or an interrupted one, leave A's text; resurrect a session or identity (late answers, an older build deleting a newer build's state, a WebView2 folder redirected by a variable or a policy, the token reaching the page); make an `account-ended` removal hit an active member (a stale answer, a plain reactivation, another member's folder; only a reactivation with a new temporary password clears an active member's PCs, and only those holding a token from before it); make the removal loop or restart without end |
| RV-X | Privacy panel, 2 reviewers | The D4 diffs (`device-advice.ts`, `INSTALL.md`, the autofill key, `catalogue.ts` and `apply.ts`, the retention in `session.rs`, the condemn in `web_folder.rs`), LM17's and LM23–LM26's counts, and Q1a's facts (§6); 8z's panel, `CERTIFICATION_NOTES` and the password's path, and Q1a's fact 8 with P8-C | Each D4 addition against ADR 0019:47–51; the BitLocker wording against Microsoft's documentation; what remains after sign-out (restore points, crash reports) stated, not hidden; the protection texts (8r, 8u) against Microsoft's documentation, the Windows Home commands included, and none telling a member to weaken security; Windows' paging file, hibernation file and crash dumps, and deleted crash reports in free space, stated, not hidden |
| RV-E | End-to-end panel, 2 reviewers | The phase branch's merge commits (`git show --remerge-diff`), the seam files only, the SC and LM results, and the records | The server's answer against `session.rs`' parser; the native replies against `native.ts`; the start table against `decideStart`; the pending end against `/session/end`; the records against the code; the protection fields and `server_request`'s `disk` mark against `native.ts`, with a missing `copy` read as Memory and a missing `disk` as false |
| Fix rounds | The reviewer who raised the finding | The fix diff only | One round per finding. Each fix is proven by a regression test that failed first. A fix that touches Windows behaviour gets one new dispatch |
| Routine | None | 8x's documents | ADR 0020's low tier: automated checks only |

- **The ledger.** The phase pull request's description carries it: each finding, its regression test, its fix commit and the level reached.
- **Not settled means tracked.** A finding not fixed in phase 8 becomes a PLAN §8 row with its phase, or goes to the owner if it meets a criterion.
- **M2.** M2's comprehensive review (phases 8 and 9 together) is separate and later; phase 8's ledger is its input.

---

## 5. Decision records to write or amend

A decision changes only through a new record. Amended records get one pointer line in their header ("Amended by" the sessions record, the folders record or the protection record, with its number); their text is not rewritten. The numbers are the next free ones when 8x writes them (K14): 0023, 0024, 0025 and 0026 at the time of writing.

**The sessions record (0023 at the time of writing): Desktop sign-in and sessions (as built).** New; it amends 0002 (the commands' argument shapes, the new error kinds, the one-entry request allowlist, the instance-lock gate; no new command), 0006 (its implementation), 0012 (sign-in goes through native; the call id stays with phase 12), 0013 (`NATIVE_ON_DESKTOP`, the Q2 branch), 0014 (members' pictures only through the live token; the trash emptied by the next process) and 0016 (`/api/*` never loaded as a document; general autofill off). It lists ADR 0022's start rule and the frame among what phase 8 builds (the session check sent at launch, the frame and its stored route pattern, rows 10–14 behind the check, and `connectionNeeded` with its retries), and amends nothing in ADR 0022; ADR 0016's amendment for the frame comes from ADR 0022 itself. If ADR 0016's show rule misses the frame's target of 1 s median on Windows (8w), the window shows at the frame's first paint instead, and this record states that amendment of ADR 0016. On the server, desktop tokens are `d1.` and 43 base64url characters (256 bits); only their SHA-256 is stored, in `sessions` with the additive, nullable `client` column (0077: never dropped by hand, its hash frozen), and the user agent is rebuilt as `UNIIVERSE-Desktop/<version>`. `POST /api/desktop/session` runs the web's own sign-in core, moved unchanged (the throttle claimed first, the stand-in hash, 400 ms, one message), and opens the session in one locked transaction. `GET` refreshes the snapshot without extending it, and `POST /session/end` is idempotent. Answers carry `session` (exactly `sessionFromUser`), `facts` (7k's, plus `changeLogRetentionDays`), and `serverTime` and `expiresAt` in milliseconds. Refusal codes are only ever added to. One means "delete": `account-ended`, which the refresh and the action call give only to a desktop token whose own account was deactivated, deleted or erased since, or reactivated with a new temporary password. Every desktop row the server deletes, other than by that PC's own sign-out, leaves a note in `ended_desktop_sessions` (0077): its token's hash, the end of its 24 hours (the latest a PC's hidden time can start), and the account's id until the account is deleted or reactivated with a new temporary password. The daily housekeeping deletes each note once that end is longer ago than P8-R's window (as recommended, the hidden bound: the smaller of `HIDDEN_COPY_MAX_DAYS` and the change log's retention; or a week). The answer joins `users`, so an active account's tokens get `signed-out`, noted or not, and a plain reactivation withdraws the answer. No sign-in answer changes, and the migration's frozen comment states only the table's structure: who is told, the window and the rollback step are this record's. Deactivating no longer deletes nothing on the desktop, so the admin texts that said so change. Browsers are refused on every `/api/desktop/` path (`Origin` or `Sec-Fetch-Site` gives 403), and no cookie is read or set. Desktop sessions resolve only in request scope, outside React's `cache()`, and the two kinds never overlap. The password-change check shares the sign-in's attempt budget, on the web too, and logs redact `[sd]1.` and never carry values. On the desktop, the record lives in Credential Manager (Local) as `desktop-session:<identifier>@<host[:port]>`, beside a pending-end entry that holds at most four tokens still to end on the server. One credential thread compares before it deletes. The clock rules end a record at 24 hours plus 5 minutes by the device's clock without waiting for the server; no start shows member data before the server answers (ADR 0022). An ended record keeps its last token for as long as it lasts (P8-R's window), unless `account-ended` ended it, and the device sends it to the refresh (the end check): once at each start, after a refused sign-in, and on focus at most hourly. On `account-ended` the device removes that member's folder, copy and token at once, as at sign-out, and the next start says that an earlier session's data was removed; if the folder already has no owner, it writes nothing and does not restart. Sign-in has an attempt id and runs one at a time. `server_request` allows only POST `/api/desktop/actions/run`, and the update check is bound to the session's generation. The system proxy is declared, and never used for loopback; every request has a time limit. Sign-out never waits on the network: the next process sends the end (with the folders record's restart). The page's sign-in form submits through `sign_in`, a router gate applies, and when signed out `/` goes to `/login` and the installation name shows (Q2). ADR 0006:33's refused-account clause is built through the PC's own session, as `account-ended`; a refused sign-in deletes nothing, and only starts the end check, pending the owner's P8-R. The limits are stated (K3): a plain reactivation, a desktop below the minimum version until it updates, and changes made outside the app's code. Members' pictures stay per session (a new folder per token), which closes 7t's folder-reuse row. Rejected: ISO time strings; a refresh through `server_request`; a separate Windows job; `accountRefused` before the owner answers; a sign-out that waits on the network; deleting on any 401 but `account-ended`; keeping a deactivated account's rows in `sessions`; noting only at an account's end (a revocation first would hide the PC from it).

**The folders record (0024): One WebView2 data folder per member session, and D4's additions (as built).** New; it amends 0016 (the window's data directory, the start before the builder, and a restart at sign-out and at a member switch), 0017 (7n's contract: session deletions remove the member's web folder; `deleteCopy` repairs damage; the seal records the account; `local-db-lifecycle.md:46, :319`) and 0014 (pictures go out at start rows 5, 7, 9 and 10). It implements ADR 0019's D4 without changing it. Each member's session gets its own folder, `webview\<16 hex>`, named in `web-folder.json` together with an owner tag (a hash of the account id; never the id, a name or a token) and, after an `account-ended` removal (the sessions record), a notice until the next sign-in; a folder has one owner for life, set when a sign-in claims it or when a Memory start creates it for the member it continues (the protection record). The native start decides from that file and the credential record before the window exists (ten rows), condemns and sweeps every other folder without following links, and checks through `ICoreWebView2Environment7::UserDataFolder` that WebView2 really uses the folder; otherwise no session opens there. Every identity change writes the state before the record, so any cut lands on a start row that finishes it (LM15). D4 #1: in Disk mode the notice shows before the first copy in each folder; in Memory mode the app explains in one line why it keeps no copy, and what an administrator can do (the protection record). The same texts are in `INSTALL.md`. D4 #2: general autofill is off, and password autosave stays at WebView2's default, off ("ICoreWebView2Settings4", Microsoft Learn, updated 2026-11-22, read 11 Dec 2026). D4 #3: `players.notes` is omitted, and `apply.ts` never stores an omitted column. D4 #4: a copy hidden for at least the smaller of `HIDDEN_COPY_MAX_DAYS` (30, ADR 0022) and `changeLogRetentionDays` (default 30, equal to `CHANGE_LOG_RETENTION_DAYS`) is condemned at the next start, before the window. D4 #5: the Windows check LM17, with a control and a calibration run. Rejected: clearing storage in place (it leaves LevelDB logs, `Web Data` and History); Tauri's `clear_all_browsing_data` (it does not wait); a second window in the same process; deleting the folder before the restart; a 7-day default; a device-level notice marker.

**The protection record (0025 at the time of writing): The encryption gate and memory-only mode (D4 under ADR 0021, as built).**

New. It implements ADR 0021's D4 requirement, and records the answers to ADR 0022's two questions (decision 6) as built while the owner decides P8-M. It amends:
- 0016: the window's WebView2 environment is the shell's own, with custom crash reporting, the web view's Save As and Print off, and InPrivate in Memory;
- the folders record: a Memory start's fresh folder, `disk` in the state, and the notice in Disk mode only;
- the sessions record: no snapshot in the credential record unless the profile's volumes are confirmed, by a reading no older than 60 s.

**The verdict:** on the tested Windows, a standard user's process can read a drive's protection reliably, but only through fveapi's undocumented `FveGetStatusW` (probe runs 48715209807 and 48727364691).

**What confirms:** for every gate volume, as written and as resolved:
- `FveGetStatusW`, from System32's `fveapi.dll` with its path checked, gives a reading that passes the structure checks;
- its flags hold 0x1109, none of 0x2CF4, and neither 0x2 nor 0x8000;
- the drive letter still names the volume read, before and after the reading;
- the shell property `System.Volume.BitLockerProtection`, where it gives a value, reads `VT_I4` 1.

When a gate volume lies off the system volume, the system volume must read on or off. Everything else, every error and every timeout included, is "not confirmed".

**When it reads:** at every start, before any member data is downloaded or written; and in a Disk process before every write of member data, which needs a full confirming reading no older than 60 s. A reading that refuses sets `changed`: no new member data from the server reaches the disk (every relayed answer is marked, and phase 9's copy-only routes are refused), and the next start condemns the folder. A reading that fails holds only the write it guards.

**Memory mode:**
- a fresh WebView2 folder in InPrivate mode at each start. A start is blocked if InPrivate, the crash-report folder or WebView2's overrides cannot be confirmed;
- the copy in PGlite's memory file system;
- members' pictures in the shell's memory;
- no snapshot in the credential record;
- crash reports kept on the PC, and deleted every 60 s and within 2 minutes of a crash;
- the route pattern in memory.

On every PC, the web view's Save As and Print are off. The app says so in one line, with what an administrator can do, and never offers a way around it.

**P8-M, as built until the owner answers:**
- WebView2's storage: InPrivate, a fresh folder at each start, and the crash reports' deletion. The calibration's results are stated: which stores reached the disk with InPrivate off, and any store whose claim is dropped;
- the fields: none is withheld from a memory-only PC. Phase 9's catalogue already limits the copy to the website's view of the same member, and memory-only is the protection.

**Residual:**
- Windows' paging file, hibernation file and crash dumps, which the app reports but cannot prevent;
- a deleted crash report's contents in free space, on a drive that is not encrypted;
- a report of the shell's own crash, which Windows may keep and send as its diagnostic settings allow;
- until the next start, a Disk process whose protection was lost may still write what it already held: PGlite's checkpoints, and the web's own items in local and session storage.

**Rejected:**
- the shell property alone, or fveapi as a veto only: no PC would confirm;
- the shell confirming alone;
- an allowlist of exact flags;
- a helper process, or a privileged service;
- WMI and `manage-bde`: refused unelevated;
- a test-only switch;
- a placeholder file to block crash reports;
- excluding the app from Windows Error Reporting: its effect is unverified, and it would give up the app's crash data on every PC;
- a gate on downloads: the only download, the erasure-records export, names no one. A future export of member-visible data meets the gate in its own design;
- timers, resume and focus triggers: every write of member data reads first.

**Back to the owner if:**
- the high-risk review rejects fveapi as a confirming witness (ADR 0021's "not reliable" branch, before phase 8 closes);
- any Windows run or member's PC shows "confirmed" beside a state that is not fully on: at once;
- more than N desktop sessions start in Memory with reason `unknown` in one day: at once;
- more PCs than N run memory-only, or are predicted to (ADR 0022): the survey's count before phase 18, and any install that would pass N, which waits for the owner;
- a paid plan would be needed (ADR 0022:303);
- a start or memory target is missed after the levers (ADR 0022:137; `PLAN.md:366`);
- P8-M is answered otherwise than recommended;
- Store certification objects to the undocumented call (D2).

**The P8-R record (0026): A disabled or deleted account's copy, where the server's answer reaches and where it cannot.** Written only after the owner answers P8-R, and it closes the P8-R row. It records each part's answer:
- **The window.** As recommended: a note lasts as long as a hidden copy may, the smaller of `HIDDEN_COPY_MAX_DAYS` and the retention (`CHANGE_LOG_RETENTION_DAYS`), and the housekeeping notes the ended desktop rows it deletes. With "a week": notes last `ENDED_SESSION_KEEP_MS`, the housekeeping writes none, and the device drops its token after 7 days hidden.
- **A reactivation.** As recommended: a plain reactivation withdraws the answer, and a reactivation with a new temporary password does not. With "every reactivation": `setAccountActive(true)` also clears the notes' account id.
- **A refused sign-in.** As recommended, it amends ADR 0006:33 to read: the copy is deleted first if a different member signs in; a deactivated, deleted or erased member's copy is deleted when the server answers that PC's own session `account-ended` (the sessions record), otherwise by D4 #4 once hidden longer than the server keeps its change log, or by another member's sign-in; a refused sign-in never deletes the copy, because the server cannot tell a refused account from a mistyped password without telling a guesser which passwords are right. With "as ADR 0006:33", it records how the clause is built (one additive refusal code, given only after a deactivated account's correct password and costing the same work as any other refusal, and a condemn at sign-in for that member's folder) and the disclosure the owner accepted.

**Register and documents (not records).** In `DECISION_REGISTER.md`, D8 gains the lines of §6, Q1a gains the ten facts of §6, and P8-R, P8-C and P8-M are entered with §6's content, in the register's own numbering (this plan's D4 #4 is the register's D4 addition 6), with a summary row and a line under "Later"; D4, Q1a's bullets and A7's steps change as the protection record says (`encryption-gate.md` §10 B). D4 item 5's words stay as the owner accepted them until the owner answers P8-R: its sentence on disabled and deleted accounts gains only what is built and a pointer to P8-R (§6). D4 addition 7's "until D1's 24-hour expiry makes it useless" gains the same pointer: after 24 hours the saved sign-in no longer signs in, but it can still ask whether the account ended while its note lasts (P8-R part 1). Once the owner answers, both sentences follow the answer. TESTING.md records the native check's two modes and attach mode, the dispatch-only steps with PostgreSQL 17 on Windows, the server check as the isolated-environment test for authentication, and the registry proxy step. No other record changes. D1 and D4 are implemented as decided; D7(d) is implemented by its own adopted terms (register D7).

---

## 6. The owner's decisions

**The first new question, in three parts: P8-R. A disabled or deleted account's copy, on the PCs the server's answer cannot reach.**
- **What phase 8 builds without asking** (K3; register D4 item 5). When an account is deactivated, deleted or erased, the server tells each of its PCs so at that PC's next contact, through the PC's own saved sign-in (`account-ended`), and the PC deletes the copy and the rest of that member's app data at once.
  - It works even when the member's sessions were ended first: by a password change, or by "Sign out everywhere", a lost device's usual first step.
  - A reactivation with a new temporary password keeps it going, for every PC that held a session from before, the member's own included.
  - Only a PC holding one of those sign-ins can get the answer, and no sign-in answer changes, so a password guesser learns nothing. A refused sign-in on such a PC makes it ask at once.
- **Part 1: how long a PC can still be told.** You accepted "at the PC's next contact" (D4 item 5).
  - **Recommended: as long as its hidden copy may last.** That is 30 days today, after which D4 #4 (the register's D4 addition 6) deletes the copy at the next start anyway, so every PC that still holds a copy is told at its next contact. The cost: for each desktop session that ends without a sign-out, the server keeps its token's hash, its account and when its 24 hours end, for 30 days after that (a session's own record goes about a week after it ends); and the PC keeps its last saved sign-in as long as the hidden copy, only to ask. On the Store route an uninstall leaves that sign-in in Credential Manager, where it can still ask until its note goes. Q1a states both.
  - **"A week":** notes only where the server deletes a session's record early (a revocation, or the account's end), kept a week from the session's end, as a session's record is. A PC whose next contact comes later keeps the copy, hidden, until D4 #4's 30 days. It keeps less, and reaches fewer PCs.
- **Part 2: a reactivation before the PC's contact.**
  - **Recommended:** "Reactivate", with the same password, stops the deletion on the PCs not yet reached. It serves an account deactivated by mistake or for a while. The admin screens send a deactivation made for security to "Reactivate with a new temporary password" (`person-view.tsx:53`, `account-actions.tsx:334`), which does not stop it.
  - **"Every reactivation":** no reactivation stops it. Every deactivation then deletes the data on the member's PCs at their next contact, even one undone a minute later.
- **Part 3: a refused sign-in on a PC the answer cannot reach.** These are PCs whose next contact comes after part 1's window, desktops below the server's minimum version until they update, and accounts deactivated outside the app (directly in the database). ADR 0006:33 says such a copy is deleted "if the server refuses the account".
  - Building that needs a distinct sign-in answer, given only for the correct password of a deactivated account. That answer lets anyone who can reach the endpoint confirm a deactivated account's password, and a plain reactivation keeps the same password (`account-admin.ts:186`). The website gives no such answer (`users.ts:176-183`). A deleted account cannot be told from a mistyped username at all.
  - **Deleting on every refusal** would let a typo delete a member's copy.
  - **Recommended: a refused sign-in deletes nothing.** Such a copy goes once it has been hidden for 30 days (D4 #4), or as soon as another member signs in on that PC. Until then it stays readable to that Windows account, its administrators and the programs it runs, as any hidden copy is (ADR 0019's D4).
  - **"As ADR 0006:33":** a later step adds that answer, costing the same work as any other refusal, and the deletion at sign-in for that member's folder.
- **Why it is yours** (criteria 4 and 8): "a week", part 2's recommendation and part 3's recommendation each leave a copy on a PC that "at the PC's next contact" can be read to cover. Part 1's recommendation keeps more about sessions than the privacy notice says today. Part 3's other answer weakens sign-in against password guessing.
- **Reply:** "P8-R: recommended". Otherwise name each part you want differently, together if need be: "P8-R: a week", "P8-R: every reactivation", "P8-R: as ADR 0006:33".
- **When:** by phase 14, because Q1a's draft states the answer; at the latest before members install (phase 18). Until then phase 8 builds the recommendation (K3), and the sessions record records the three parts as pending. Each other answer is a contained change: a constant on each side and the housekeeping's noting (part 1), one statement (part 2), or one refusal code with a condemn at sign-in (part 3).

**A second new question, in two parts: P8-C. The certification account: what labelled real data still allows, and Microsoft's checks after publication.**
- **What phases 8–10 build without asking** (ADR 0021's D2): Microsoft's testers see the team's real games and tiers under labels that change with each certification, without LP, exact win and loss counts, mastery points or times of day; no names, Riot IDs, PUUIDs, match ids or pictures; nothing of other players but the lane opponent's champion. The account is on only when you switch it on for a submission.
- **Part 1: what remains.** Labels do not make real game data anonymous. A tester with a free Riot developer key could, with deliberate work (minutes to hours per account), page Riot's ranked ladder for a member's tier, shortlist by the win and loss counts the game records add up to, and find that member's Riot account, and from it the member's public games. A tester who also reads the public team page could match the lineup's labels to names by role.
  - **Recommended: as built (A).** Certification can test every main page, and Riot's ticket stays true.
  - **(B) Recent games only:** the testers see each account's 20 most recent games, and every season figure shows "Not shown to this account". It slows a search, but does not stop one. About 1–2 more days of work.
  - **(C) No member game data:** Team and Players show labels and roles only; Matches, Leaderboards and profiles show their empty states. Nothing to match, but most of the app cannot be tested (policy 10.3), and Riot's ticket item 3 would need a new sentence.
  - **(D) Made-up data:** a synthetic team on production. It conflicts with "Do not ... fabricate data" and with Riot's item 3 as sent (`certification-account.md` §10 says what it would take).
- **Part 2: checks after publication.** Microsoft can test a published app again. The account is switched off outside certification (ADR 0021:31), so such a check finds no working account, and Microsoft may report the app.
  - **Recommended: accept the risk,** with the checklist's step: when Microsoft writes about the published app, switch the account on (a new password) and answer as the notice directs.
  - **Ask Microsoft first:** you ask through Partner Center's support, before the first submission, how testers should reach an account that is switched off between submissions. Keeping it on would change ADR 0021:31 and Riot's texts.
- **Why it is yours:** part 1 is what "appropriate privacy safeguards" (ADR 0021:22) must weigh, and Q1a's fact 8 states it (criterion 8); its alternatives leave out functionality (criterion 5) or need made-up data, against your rule. Part 2's alternative needs your Partner Center account (criterion 2), and keeping the account on would change your decision at ADR 0021:31.
- **Reply:** "P8-C: recommended". Otherwise name each part you want differently: "P8-C: recent games only", "P8-C: no game data", "P8-C: made-up data", "P8-C: ask Microsoft".
- **When:** by phase 14, because Q1a's draft states the answer; at the latest before the first submission (phase 18). Until then phases 8–10 build the recommendation. (B) and (C) are contained changes to phase 9's map and phase 10's pages; (D) is a new design with a D8 item.

**A third new question, in two parts: P8-M. Memory-only PCs: ADR 0022's two questions (decision 6).**
- **What phases 8 and 9 build without waiting** (`encryption-gate.md` §3, §4): on a PC whose drive is not confirmed encrypted, WebView2 keeps the session in memory (InPrivate), with a new folder at each start, and its crash reports are kept on the PC and deleted within 2 minutes of a crash; every field is downloaded, into memory only, so the app shows what the website shows.
- **Part 1: WebView2's storage.** Recommended: as built. Otherwise such PCs would use the website instead of the app until a new design.
- **Part 2: the most sensitive fields.** Recommended: downloaded like the rest, into memory only. Otherwise "not downloaded" or "display only" becomes a phase 9 catalogue rule for memory-only PCs: profiles without Riot IDs, Leaderboards without history, games without names, and more egress for display-only reads, with no protection gained, since the fields would sit in the same memory.
- **Why it is yours:** ADR 0022, an accepted record, gives both questions to you (:347-351; also :500). The second is close to your own words, "before sensitive information is downloaded" (ADR 0021:13).
- **Reply:** "P8-M: recommended". Otherwise name the part you want differently.
- **When:** by phase 14, because Q1a's draft states both; at the latest before members install (phase 18). Until then phases 8 and 9 build the recommendation.

**Optional; nothing waits on it:** approve the free windows-11-arm by-hand job (`d4-encryption-verification.md` §8.3), so that client Windows 11 is read before phase 8 closes. It would be a new job, which needs your approval (CLAUDE.md:66; criterion 9).

**D8 (open; asked when phase 14 closes; "go" at phase 18) gains these lines.** These are not new decisions.
- **Endpoints:** the session refresh (GET `/api/desktop/session`), beside sign-in and sign-out; the `account-ended` answer on the refresh and the action call.
- **Shared server changes the web also runs:**
  - the web's sign-in moved into the shared core, and onto the locked opening;
  - the password-change attempt limit, which shares one budget with sign-in;
  - the session store's kind rules: lookups by prefix, the web's sign-out limited to web rows, and "sign out other devices" keeping the caller's row of either kind;
  - the proxy's desktop rules: browsers refused on `/api/desktop/`, and the desktop token's shape;
  - `[sd]1.` redaction in logs;
  - the `changeLogRetentionDays` fact;
  - every deletion of a desktop session but its own sign-out notes it: the revocations, the account ends, and the housekeeping (under P8-R's recommended window); `setAccountActive` becomes one transaction; a reactivation with a new temporary password clears its notes' account id; the daily housekeeping deletes the notes after P8-R's window;
  - the admin texts on deactivation, reactivation and the privacy requests page say what the desktop removes;
  - the certification account (8z): the web's sign-in treats it as an inactive account; the desktop's checks its password only against an open window, which the Owner opens for 7 days and may extend to 21; every desktop route refuses it unless allowlisted; the action call and the picture routes refuse it; the daily housekeeping closes an ended window; the Owner's panel under Admin → People.
- **Migration:** 0077's column, and its table `ended_desktop_sessions` (three columns; Row Level Security and the grants block; a foreign key to `users` that sets NULL on delete); `users.certification`, its constraint and its unique index; the table `certification_windows` (five columns, one a password hash; Row Level Security and the grants block; a foreign key to `users` that cascades on delete); their lock wait of 2 s.
- **Rollback:**
  - 1.0 needs no database step to run: it never reads the table, and its account deletions still clear the id through the foreign key;
  - 1.0's housekeeping never ages the notes, so a rollback also runs `DELETE FROM ended_desktop_sessions`, with the owner's approval; those PCs fall back to D4 #4. While 1.0 runs, its revocations and account changes write no notes;
  - ending every desktop session at once is `DELETE FROM sessions WHERE client = 'desktop'`, with the owner's approval;
  - the certification account needs no step: 1.0 can never sign it in, because its `users.password_hash` is always NULL (the constraint), which 1.0's sign-in refuses (`users.ts:176-190`), and 1.0 never accepts a desktop token. With the owner's approval, `DELETE FROM certification_windows` withdraws an open window's password;
  - neither the columns nor the tables are ever dropped by hand.
- **Production steps** after the "go" and the deploy: the Owner creates the certification account (it starts switched off), and switches it on only for a submission (the checklist in `docs/2.0/CERTIFICATION.md`).

**Q1a (open; the notice's wording is the owner's, criterion 8) gains ten facts to word:**
1. A desktop sign-in creates a session record like a browser's, marked as a desktop one, with the app's name and version. It ends 24 hours after sign-in, is deleted at sign-out, and is otherwise deleted about a week after it ends. A desktop session that ends without a sign-out also leaves a note for as long as a hidden copy may last (30 days after the session's 24 hours; with "P8-R: a week", a week, and only for a session whose record the server deletes early: a revocation, or the account's end): the token's hash, when its 24 hours end, and the account's id until the account is deleted or reactivated with a new temporary password. It serves only to tell that PC whether the account has since ended.
2. The saved sign-in (the session's token) is kept in Windows Credential Manager, and works for 24 hours from sign-in (D1). After the session ends, the app keeps it as long as the hidden copy (fact 4), only to ask the server whether the account has ended, which it does at each start. Sign-out, another member's sign-in, that answer and fact 4's deletion delete it. On the Store route, uninstalling leaves it in Credential Manager: it stops working 24 hours after sign-in, and the server forgets it once its note expires. This replaces the register's "lasts D1's lifetime" and "until D1's expiry makes it useless".
3. Sign-out removes the member's whole web data folder on that PC when the app restarts: the copy, WebView2's storage, and what the web keeps in the browser's own storage (recently picked champions, favourites, Card Studio's preview). If the PC cannot reach the server, the server session is ended the next time the app starts with a connection; it stops working 24 hours after sign-in in any case. The same removal happens at once when the server tells that PC that its member's account was deactivated, deleted or erased, or reactivated with a new temporary password. The app then says that an earlier session's data was removed, and not why.
4. A copy left hidden longer than the server keeps its change log (30 days) is deleted when the app next starts, with the rest of that member's web data folder.
5. A deactivated, deleted or erased member's copy is removed at that PC's next contact with the server while the copy lasts (fact 4; with "P8-R: a week", only within a week of the end of that PC's last desktop session), even if the member's sessions were ended first. A reactivation with a new temporary password does not stop that, and also removes the copy from every PC that held a session from before, the member's own included. A reactivation with the old password stops it on the PCs not yet reached (P8-R). It is not removed from a desktop older than the server's minimum version until that desktop updates, or after a change made outside the app (directly in the database). Otherwise the copy goes by fact 4, or when another member signs in on that PC. A refused sign-in deletes nothing itself (P8-R).
6. Two of the notice's sentences change with these: deactivating an account is no longer "nothing is deleted" (`privacy/page.tsx:245`), because the app's data for that member leaves their PCs even if the account is reactivated later; and an erasure leaves the notes of the member's desktop sessions, with no account named, until they expire (`privacy/page.tsx:238`, "The account and its sign-in sessions").
7. WebView2's crash reports stay on the PC. The app turns on WebView2's custom crash reporting, so none is sent to Microsoft ("ICoreWebView2EnvironmentOptions3", Microsoft Learn, updated 2026-11-22). They lie in the member's web folder (8o logs it, LM24 tests it), so sign-out removes them. On a PC whose drive is not confirmed encrypted, they are deleted every 60 s and within 2 minutes of a crash; on such a drive, a deleted report's contents can stay in its free space until overwritten. If the app itself crashes, Windows may keep a crash report on the PC and send it to Microsoft, as Windows' diagnostic settings allow.
8. Microsoft's certification testers sign in, during a release's certification only, with an account made for that alone (ADR 0021's D2). They see the team's Riot data (games, tiers, champion statistics, leaderboards, the lineup), with every member's name, username, Riot ID and picture replaced by a label that changes with each certification, and without League Points, exact win and loss counts, mastery points or the times of day of games. The other players in members' games, notes, social links and settings are not shown, and the testers can change nothing. Labels do not make the data anonymous: a tester who also reads the public team page could match the lineup's labels to the names shown there, by role, and a tester who searched Riot's public ranked ladders with the tiers and game records shown could, with deliberate work, find a member's Riot account (P8-C). The account is switched off outside certification, and its data leaves the testers' PCs at their next contact after that (as fact 5 describes).
9. On a PC whose drive is not confirmed encrypted (the protection record):
   - the copy, members' pictures and the session's details stay in the app's memory;
   - WebView2 keeps nothing of the session on the disk;
   - each start downloads the copy again;
   - the app says so in one line, with what an administrator can do.

   Windows itself may write parts of the app's memory to its paging file, hibernation file or crash dumps, which may not be encrypted there. On every PC, the app's web view offers no Save As or Print.
10. How the app decides: it reads the drive's state through a Windows interface that Microsoft does not document, and that works without administrator rights. When it cannot read the state, or the state is not fully protected, it keeps the data in memory.

**Not the owner's, and why:**
- **The dispatch-only steps and the registry proxy step:** steps in the existing job, with no new workflow, job, trigger, schedule or matrix (CLAUDE.md:66). D7 runs its harness "as steps in the Windows job … on demand", and D5 approved the workflow.
- **Raising the Windows job's 100-minute limit,** if ever needed: a timeout change inside D5's workflow, with its test changed in the same commit. Since M1 the job takes about 65 to 68 of its 100 minutes without the package checks (runs 48829656594 and 48846063970), so a phase 8 step that adds Windows time says how much.
- **The advice text (D4 #1):** D4 delegated it to phase 8. It is not the privacy notice. The review confirms it against Microsoft's documentation.
- **Retention at 30 days:** an engineering value tied to phase 9's pruning (a §7 row). Under P8-R's recommendation the notes follow the hidden bound, the smaller of it and `HIDDEN_COPY_MAX_DAYS`, and Q1a states the value.
- **The notice's frequency per folder:** acceptance may tune it, with no new command (K7).
- **Attach mode, the restart, the per-session picture folders:** engineering choices within ADR 0006 and ADR 0019's D4.
- **First-time setup on the website:** an interim. It is tracked, and reaches the owner only if the finished desktop would leave setup out (K15).
- **The start rule, the frame and the connection rule:** engineering within the owner's requirement (ADR 0022).
- **The hidden bound of 30 days:** it returns to the owner if raised (ADR 0022).
- **The certification account's engineering** (8z; phase 9's premise 13): the window's 7 days and its extension to 21, the password's format, the Owner-only panel, the labels and per-window pseudonyms, the precision cuts, refusing the website, and no game details for this account. These are within ADR 0021's D2. It comes back to the owner as P8-C states, or if certification or Riot asks for something else (ADR 0021:42; the Riot ticket's item 3).
- **The encryption gate's engineering** (K17, the protection record): fveapi as the confirming witness, the predicate, the gate volumes, the write-time readings, the relay's mark, Save As and Print off, WebView2's overrides and the crash-report rules. This is within the owner's option B and ADR 0021's requirement; fveapi as the witness is the investigation's answer, under ADR 0020's high-risk review. It returns to the owner only on the protection record's triggers. ADR 0022's two questions are the owner's, as P8-M.
- **Nothing else meets a criterion** (the windows-11-arm job above is optional)**:** phase 8 spends nothing, needs no account or secret of the owner's, touches no production system, and changes no standing rule.

---

## 7. PLAN.md §8 rows

**Closed in phase 8** (row numbers at edb894d):

| Row | Item | Closed by |
|---|---|---|
| :444 | The account guard without the identity cookie; whether sign-out clears the device's cookies and local storage | 8r (the guard stands aside without `uniiverse_who`: `account-guard.tsx:53-57`, tested), and 8p with 8u (sign-out removes the member's whole web folder: LM13, LM17) |
| :446 | The action call accepts any session's token until desktop sessions are marked | 8d and 8e (SC3; the kind tests) |
| :447 | `changeOwnPasswordAction` checks the current password with no attempt limit | 8f (SP15; SC14) |
| :449 | `unstable_cache` and React's `cache()` against a desktop session | 8e (SP12, SP13) |
| :450 | The sign-in form calls `loginAction` | 8t (N2, LM3) |

**Narrowed. The phase 8 part is done; the rest stays:**

| Row | Done in phase 8 | What stays, and its phase |
|---|---|---|
| :434 | The server's word on Riot arrives with the facts at sign-in and at each refresh (8g, 8v) | each sync (9) |
| :445 | The snapshot is the server's: sent at sign-in; refreshed at start, on focus and after the session actions; cleared at sign-out, at a 401 and at expiry (8g, 8k, 8v) | refreshed with each sync (9) |
| :448 | Sign-in's attempt id and single flight (8k; RC3, N3) | the action call's call id (12) |
| :473 | Sign-out, and an ended account's `account-ended`, leave no saved sync state: the whole folder goes (8p) | the PCs `account-ended` cannot reach: the P8-R row below. Phase 9 keeps any saved sync state inside the member's folder (9) |
| :481 | Credential Manager and the session commands Tested on Windows (8j W1–W9; 8k; LM13) | the installer, the updater and SmartScreen (16) |

**From 7t, once it lands** (PLAN-phase7.md:866):

| Row | Phase 8's answer |
|---|---|
| The signed-out release start shows the router's alert at "/" | Closed by 8s (N1, LM1) |
| Image folder reuse for the same member | Closed as decided: kept per session (desktop-session R7; the sessions record). Pictures are fetched again after each sign-in; the cost is a new phase 13 row |
| No private serving after expiry | Closed by 8k (RC9, N13) |
| A document reload at sign-out and at sign-in | Closed by 8t (`loadDocument`) and 8p (the restart) |
| The IPC origin hypothesis | Stays with task #25 and 7j. If it is still open, the attach runner's Windows evidence is recorded there |
| server.rs deletes a token on any 401 | Closed by 8k (`forget_if`; RC1, RC2, W5, N4; RC18: only `account-ended` deletes, and only the token sent) |

**New rows** (found while planning, each tracked to a phase):

| Phase | Row |
|---|---|
| 8, then the owner before 18 | P8-R (§6): how long a PC can still be told (built as recommended: as long as its hidden copy may last), whether a plain reactivation stops the removal (built: it does), and whether a refused sign-in deletes a copy the answer cannot reach (built: it does not). On such a PC a deactivated or deleted member's copy stays until it has been hidden for 30 days (D4 #4) or another member signs in |
| 8, then the owner before 18 | P8-M (§6): ADR 0022's two memory-only questions (built as recommended: InPrivate with a fresh folder and the crash reports' deletion; every field downloaded, into memory only) |
| 8, until 7j is in the Windows job | LM17 runs without the demo copy's markers |
| 8 | The session check sent at launch, the frame and its stored route pattern, rows 10–14 behind the check, and `connectionNeeded` with retries (ADR 0022). Closed by 8k, 8o and 8s |
| 8, 16, 18 | The by-hand probe with `gate_probe`, re-run when the runner image's Windows changes and before release (K17) |
| 9 | Prune the change log at `CHANGE_LOG_RETENTION_DAYS`, and test it (server.md §3.20, risk 13) |
| 9 | D4 #3 on Windows: a notes marker never appears in a Windows copy (local-protection §3.13) |
| 9 | Memory-only PCs (the brief's premise 8): the copy chosen from `copy`; W1–W4 write only answers the shell marks `disk`, and none after `protectionChanged`; copy-only routes refused with `protectionChanged` or `protectionUnread`; full syncs counted per day by cause, with their bytes, and Memory starts by reason class; members' pictures (P) in the limit row; the lever pulled before phase 18 if the predicted count reaches N − 1 |
| 9 | The certification account's scope and projection (the phase 9 brief's premise 13): current members under labels; their accounts' games and tiers, with LP, ranked wins and losses, mastery points and times of day cut and rank history not sent; the lineup; static data; no raw id, name, username, Riot ID, PUUID, match id, picture or administrators' free text on the device; its own line in the day model; SYNC.md:10's exception |
| 9, 11 | First-time setup on the desktop: `setupOnWebsite` sends members to the website, because the copy omits setup data (`catalogue.ts:100`). If the finished desktop would still leave it out, the owner decides (criterion 5) |
| 9, 12 | The pull gate at start and unlock, and the shell's age and its command (9); the banner, the lock, hiding on minimise, session lock and suspend, and the runner's simulations (12) (ADR 0022) |
| 10 | The per-action certification mark: only reads of static or anonymous data, naming no member, account or game, may be allowed; every other action stays refused (8z) |
| 10 | The certification account's pages: a refused read shows "This isn't available to this account." in place, never a skeleton or a retry (the game window, the quick view, the champion preview, the post-game panel); a figure that needs a cut value shows "Not shown to this account", and dates show without times (the snapshot's `certification` flag) |
| 10, and the website | The game window stays on its skeleton after a failed request: `match-detail.tsx:59` has no rejection branch (pre-existing on the website). The row above fixes it for both clients |
| 12 | The connection rule (ADR 0022): the banner, the lock, and their checks by simulation on the runner. Nothing waits on the device to be sent (no queue; ADR 0022, decision 3), so an `account-ended` removal or a member switch loses no unsent change; the folder's local-only items go with it (K3) |
| 12 | The lock's `protectionChanged` row: `encryption-gate.md` §5.4's text for the reason, with no Try again; the mid-session line (8u) beside the banner and the lock, one screen at a time, the lock first |
| 13 | Members' pictures are fetched again after each sign-in (per-session folders) |
| 14 | The web's uncaught action errors print their parameters through Next's error handler (1.0 behaviour; server.md §3.15) |
| 14 | Q1a facts 7, 9 and 10: WebView2's crash reports kept on the PC (8o's boolean, LM24), memory-only PCs, and how the app decides; P8-M's answer applied |
| 14 | Q1a's fact 8 (the certification account, with what labels do not prevent) in the owner's words, and P8-C's answer applied |
| 16 | Uninstalling leaves the Credential Manager entries (desktop-session R4), an ended record's token among them: it no longer works, and the server forgets it once its note expires (Q1a fact 2) |
| 16 | The update check and the proxy's desktop rules: an update request under `/api/desktop/` needs a bearer or an explicit exemption |
| 16 | The gate in a packaged build: `LocalCache` in the gate list, the WebView2 policies' AUMID value name, and where the crash-report folder lies, with D2's packaging check |
| 16 | The submission's "Notes for certification" (`docs/2.0/CERTIFICATION.md`, a draft until then) checked against the built app: each screen and message it names, and its length against the field's limit; no password in any file |
| 16, 18 | Proxies: no PAC or WPAD; a per-protocol `ProxyServer` value goes direct; a TLS-inspecting proxy the PC trusts sees the bearer. Documented in INSTALL.md (16), tried on real networks (18) |
| 18 | The throttle's address under Vercel: `X-Forwarded-For` can be set by the client under `next start`, so the harness's throttle results say nothing about production; verified after D8 |
| 18 (A7, #31) | Sign-out and a member switch on real hardware, with Defender on and as a standard user (the runner is an administrator with Defender off) |
| 18 | Before members install, the owner's survey (three questions, counts only) predicts the memory-only count against N; members then install one at a time; an install that would take memory-only PCs past N waits for the owner; and each PC reports its mode, its reason class and the shell reader's time at install, with no name. Device encryption on real hardware: a Microsoft account (expected to confirm) and a local account (expected `clearKey`). Windows 10, Home and ARM64, untested on the runner |
| 18 | D8: the certification account created on production after the deploy, and switched on for the first submission. If Riot has answered the ticket's item 3 by then, its answer is applied first; the submission does not wait for an answer (`RIOT_COMPLIANCE.md:85`) unless the owner added the waiting sentence |

---

## 8. Phase 8's exit check

**Preconditions:**
- waves 1–4 are merged into the phase branch, and the tree is clean;
- PostgreSQL 16 runs in the container;
- nothing else uses ports 3000 or 4444;
- xvfb, dbus, keyutils, WebKitGTK and tauri-driver are installed.

**Steps on Linux:**
1. `pnpm install --frozen-lockfile`.
2. `pnpm verify`.
3. `TEST_DATABASE_URL=<loopback PostgreSQL 16> pnpm vitest run tests/db`: the whole folder. Then the PGlite runs.
4. The desktop typecheck and unit tests.
5. In `apps/desktop/src-tauri`: `cargo test`; `cargo clippy --all-targets -- -D warnings`, on the host and with windows-gnu; `cargo fmt --check`.
6. `pnpm --dir apps/desktop build` (the release scan), then `test:e2e`.
7. `pnpm build`, then `node apps/desktop/scripts/server-check.mjs` against `next start`, on its own PostgreSQL 16 database: SC1–SC17.
8. `node scripts/native-check.mjs --server local` on WebKitGTK: LM1–LM12, LM18 and LM20. Then the stub mode.
9. Hygiene:
   - every output holds counts and booleans only;
   - no production URL or secret is in any file;
   - `git ls-files` shows no signing material;
   - no username, Riot ID, PUUID, email or token appears in any log or commit.

**Steps on Windows:**

10. Push the head to `2.0/windows-check/p8-exit` and dispatch. Every step of the Windows job must pass, including the server check and local modes A and B. Record the run id.
11. The ready pull request's runs on the same head must pass: CI (unit tests, `tests/db` on `postgres:16`, the browser shards, WebKit) and Desktop (Linux, Windows).

**What proves each exit item:**

| Exit item (PLAN :232–236 and the phase text) | Evidence | Level | On the Windows runner |
|---|---|---|---|
| Server tests on PostgreSQL 16: successful sign-ins | `desktop-sign-in.test.ts`, its success block | Tested locally; Tested in CI (`postgres:16`) | SC6 |
| Refused sign-ins | Its refusal table, each refusal before any row; SP6's identical answers | Tested in CI | SC7, LM2 |
| The throttle | Its throttle tests; the shared budget; a burst of 20 checks at most 8 passwords (PostgreSQL) | Tested in CI | SC13, LM20 |
| Inactive accounts | The generic 401, identical to the others; deactivation between two calls gives 401 (`account-ended` through `setAccountActive`) | Tested in CI | SC11, LM12 |
| Temporary passwords | Unexpired: 200 with `mustChangePassword`, then the setup refusal. Expired: the generic 401 | Tested in CI | LM10 |
| Unfinished setup | The 200 routes to setup; the server enforces the setup refusal | Tested in CI | LM11 |
| Bearer refusal: expired | The boundary tests (`created_at` alone, `expires_at` alone, accepted 1 s before), on three routes | Tested in CI | LM8 |
| Bearer refusal: revoked | `desktop-revocation.test.ts`; the end of a sign-out | Tested in CI | SC9, LM13 |
| Bearer refusal: deactivated | `isActive` read on every request; `account-ended` through `setAccountActive`, `signed-out` through SQL | Tested in CI | SC11, LM21, LM21b, LM12 |
| Bearer refusal: malformed | None, `Bearer abc`, the scheme in another case, over 512 characters, a web token, mismatched rows | Tested in CI | SC3 |
| Revocation on a password change | The revocation suite (web; desktop with the keep-fix; temporary to permanent) | Tested in CI | SC10, LM7 |
| The native check runs against the real endpoints on a local server | LM0–LM28, dispatched on the phase head (LM0–LM22 in the disk pass); the Linux subset in the container | Tested on Windows; Tested in an isolated environment (D7); the subset Tested locally | Yes |
| The reviewers' findings are fixed, each with a regression test | The ledger (§4): every finding with its test, its fix and its level | – | A new dispatch for each fix that touches Windows behaviour |
| D1: 24 hours, absolute; no devices list | SP3's tests; the refresh never extends; the clock units C1–C7 | Tested in CI; Tested on Windows (cargo) | LM8 |
| The sign-in screen is the web's page, submitting through the native command | N2, LM3 | Tested on Windows | Yes |
| The session snapshot | RC7, N6, LM6 | Tested on Windows | Yes |
| Sign-out deletes the copy | `sign-out.test.ts` (the order); LM13; LM17 | Tested on Windows | Yes |
| A different member signing in deletes the previous copy first | LM16 (F5) | Tested on Windows | Yes |
| A deactivated or deleted account's copy goes at the PC's next contact (register D4 item 5, as the owner's P8-R answer bounds it; until the owner answers, as P8-R recommends) | `ended-desktop-sessions.test.ts`; the revocation suite's notes and answers; RC18 and RC19; `crash_points_account_ended`; `account_ended_store_stuck` | Tested in CI; Tested on Windows | LM21 (the refresh), LM21b (the end check, after a revocation), LM21c and LM12 (nothing deleted) |
| After expiry the copy stays on disk, but is not shown | N5, LM8 | Tested on Windows | Yes |
| D4 #1 | `device-advice.test.ts`; the e2e spec; LM3 in the disk pass (the notice before the first copy); N15 and LM23 (Memory's line) | Tested on Windows (LM3) | Yes |
| D4 #2 | `tests/config.rs`; LM17's `Web Data` part and its calibration | Tested on Windows | Yes |
| D4 #3 | `sync-catalogue.test.ts` (PostgreSQL 16); `apply.test.ts` (PGlite) | Tested in CI | No (phase 9) |
| D4 #4 | `stale_record_condemns_folder` (the real store), the retention parity test, the clock test | Tested on Windows (cargo) | Yes |
| D4 #5 | LM17, with its control and its calibration | Tested on Windows | Yes |
| D4 under ADR 0021: protection confirmed before member data reaches the disk | 8aa's tests (every observed state; `fve_dll_from_system32_only`; `module_path_rules`; `letter_rules`); the by-hand probe with `gate_probe` (13 states × 3 readers); 8ab's `write_freshness` and `relay_rules` | Tested on Windows | N15; LM28; the disk pass |
| D4 under ADR 0021: memory-only mode leaves no member data on the disk | LM23–LM27, with the calibration | Tested on Windows | Yes |
| ADR 0022 decision 6: the memory-only start's cost | 8ac's prototype; 8w's third and fourth measurements | Tested locally; Tested on Windows | Yes |
| ADR 0022 decision 1: the session check sent at launch, the frame and its stored route pattern, rows 10–14 behind the check, `connectionNeeded` with its retries | 8o's early-check units; 8s's frame tests, start units and retry-schedule test; N14; LM18; 8w's show-time measurement against the frame's 1 s median | Tested on Windows | N14, LM18 |
| The certification account (ADR 0021's D2): no rights, no profile, never the verification account or the owner; desktop only; signs in only against an open window's password, in a window of at most 21 days; switched off with every session ended; every desktop route refuses it unless allowlisted; every action and picture refused; no Riot request | `certification-account.test.ts`, the migration test's constraint rows, `certification-guards.test.ts`, `permissions.test.ts`, `auth-actions`, `desktop-sign-in` (success and SP6), `ended-desktop-sessions`, `desktop-routes.test.ts` and `desktop-certification-routes.test.ts`, `desktop-actions`, `desktop-images`, the desktop's message test | Tested in CI; Tested on Windows | SC15–SC17, LM22 |
| Security review, with several reviewers | RV-S1–S3, RV-N1–N2, RV-F1–F2, RV-G1–G2, RV-P, RV-D, RV-X, RV-E (§4) | – | – |
| Production untouched | No production URL in any file; 0077 and the endpoints wait for D8 | – | – |

**What the check cannot prove:**
- **Production:** Vercel's headers, its TLS and the client address it sets, Supabase, and the real throttle address. All wait for D8 and phase 18.
- **PostgreSQL 16 on Windows:** the runner has 17. PostgreSQL 16 evidence comes from CI and the container.
- **Real hardware (A7):** a standard user, Defender's real-time protection holding files during the sweep, SmartScreen, sleep and real networks, including PAC files, WPAD and TLS-inspecting proxies.
- **The installer, the updater and uninstalling** (phase 16).
- **Sync** (phase 9) and **the connection rule's banner and lock** (phase 12), which inherit the folder rules.
- **LM17's copy markers,** unless 7j's test shell is in the Windows job.
- **The refused-sign-in deletion,** pending P8-R.
- **The end check after an expiry by the device's clock:** LM21b reaches the end check through a revocation's 401 instead, with no clock change. An expiry keeps the token by the same rule (`ended_token_kept`, under `cargo test` on Windows).
- **The end check on an outdated desktop:** the version gate answers 426 first (K3's limits); nothing on Windows tests that case beyond RC18's "426 never deletes".
- **The certification account's copy and pages:** its scope and projection are phase 9's; its per-action marks, the refused reads' messages and the silences for cut values are phase 10's; Microsoft's reading of policies 10.3.1, 10.5.2 and 10.5.3, and its testers' use of the notes, come only with the first certification (phase 18).
- **Members' Windows:** the gate is tested on Windows Server 2025 only. Windows 10 and 11 client, Home's device encryption, a TPM, Modern Standby and ARM64 are not; the survey predicts, and each member's PC reports its mode at install (phase 18).
- **The shell property's veto on client Windows,** where it may give values to an unelevated process: never fed on the runner.
- **Windows' own copies of memory** on a memory-only PC (the paging file, the hibernation file and crash dumps), and a deleted crash report's contents in free space.
- **P8-M's answer,** until the owner gives it: phases 8 and 9 build the recommendation.

---

## 9. Notes

**Memory.** One stored preference was used: depth of review scales with risk. High-risk work (authentication, permissions, privacy, migrations) gets comprehensive independent reviews and skeptic panels; medium-risk work gets one review and fixes verified by a test that fails first; redundant reviews and repeated full-suite runs are avoided. It shaped §4 (the classes, the panels at wave 3, diffs read once). Nothing else came from memory.

**Files read:**
- `/home/user/p8-designs/server.md`
- `/home/user/p8-designs/desktop-session.md`
- `/home/user/p8-designs/local-protection.md`
- `/home/user/p7-designs/PLAN-phase7.md`, for the format and phase 7's sub-steps
- `/home/user/p7-designs/ORCHESTRATION.md`, for lane state
- the register branch's `docs/2.0/PLAN.md`, `docs/2.0/DECISION_REGISTER.md`, `docs/2.0/decisions/0006-desktop-auth.md`, `0019-decisions-under-delegation.md`, `0020-risk-scaled-review-and-merge-approval.md` and `CLAUDE.md`, read with `git show edb894d:<path>` in `/home/user/uniiverse-p7`

**The adversarial review of the ended-account answer (11 Dec).** Ten findings, each checked against the phase 7 branch (842f01d) and the register branch (baefaf0). All ten held; the design was kept and changed, not withdrawn, because its core held: every answer needs one of the PC's own 256-bit tokens, no sign-in answer changes, and the note is written in the same statement as the delete, after the account's row is locked.
- F1 (a lost PC's usual path ends its sessions first): every deletion of a desktop row but its own sign-out now notes it; the ended record keeps its token after any 401 but `account-ended`; a reactivation with a new temporary password clears the notes' account id (K3, 8e, LM21b).
- F2 (the reach was decided without the owner): the register's "next contact" was in D4 item 5 before the owner accepted it, so any bound on it is the owner's. P8-R now asks the window and the reactivation as well; phase 8 builds the longer window (§6). That window also needs the housekeeping to note the expired desktop rows it deletes, because they go at 7 days, which the reviewer's fix left out; and a note's end is the session's 24-hour end, so it outlasts the PC's hidden copy.
- F3 (deactivation becomes destructive): the admin texts, the erasure module's header and two privacy-notice sentences change (8e; Q1a fact 6). There is no offline queue to lose (ADR 0021:107), but the folder's local-only items go.
- F4 (the disclosure was overstated): K3's Why states who can learn what; the screen names no member and no cause; Q1a facts 1 and 2 state what is kept.
- F5 (limits unstated): listed in K3 with Q1a fact 5; the end check also runs after a refused sign-in and on focus, and the token survives a server-first expiry.
- F6 (a store that never lets go could loop): no owner means no folder write and no restart; a start that failed to end the record turns the end check off (`account_ended_store_stuck`).
- F7 (no Windows evidence for the end check): LM21b reaches it through a revocation, with no clock change; LM21c and LM12 are the negatives.
- F8 (an erasure leaves token hashes): kept, with no account id, for the window; the erasure module's header and Q1a fact 6 say so.
- F9 (policy in a frozen comment): the comment states structure only, and the table is named for what it holds (`ended_desktop_sessions`).
- F10 (decision numbers): 0021 and 0022 are taken; phase 8's records are named by role and take the next free numbers (K14).

Considered and not taken: a signed end-check ticket keyed from `UNIIVERSE_AUTH_SECRET`, which would keep nothing on the server and survive SQL changes, but is a new design with its own review; and answering `account-ended` to a live row whose account was deactivated by SQL, which closes only part of the SQL limit.
