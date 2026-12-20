# Phase 9 kickoff notes: what supersedes PLAN-phase9.md at M8

Read-only notes for phase 9's lanes and the main session, written 20 Dec 2026.

`/home/user/p89-designs-branch/docs/2.0/design/phase-9/PLAN-phase9.md` stays binding (`/home/user/p9-designs/PLAN-phase9.md` is an identical copy). It was written on 11 Dec 2026 against `f1c91e2`, before most of phase 8 was built. These notes record where phase 8 as built changes what the plan says.

**Where the evidence comes from.** Everything is cited at the phase 8 worktree `/home/user/uniiverse-p8` (branch `p8/wave1-merge`) at `e292092`. That commit is `7ce7848` plus one records commit, which changed only docs and renamed `src/server/desktop/session-record.test.ts` to `adr-0030-shell.test.ts`. Code lines are the same at both commits. M8 may still add commits, so re-read every line at your own base. Where these notes and the code disagree, the code wins.

**What these notes do not do.** They settle nothing:
- §5 names the contradictions with phase 8's decisions.
- §6 names the work nobody is assigned to.

The main session answers both, in the workflow's `args.notes`.

Status words in §2:
- **made**: phase 8 did it.
- **part**: phase 8 did part of it.
- **changed**: phase 8 built a different interface from the one the plan names.
- **left**: phase 9 makes it.

---

## 1. Waves 0 and 1 run together, after M8

Wave 0 did not run before M8. The phase branch `2.0/phase-9-sync` is created off `uniiverse-2.0` after M8. So every lane starts with all of phases 7 and 8 in place, and waves 0 and 1 run as one wave, "01".

**§2's "small, known conflicts" (PLAN :442–451) no longer arise.** Each one becomes an ordinary edit on top of phase 8's lines:
- **`src/sync/protocol.ts` (9h).**
  - Phase 8's `CHANGE_LOG_RETENTION_DAYS = 30` (:18) and `HIDDEN_COPY_MAX_DAYS = 30` (:25) stay.
  - Each must stay written exactly `export const NAME = <integer>;`, once. The shell's cargo tests parse the file that way: `src-tauri/src/session.rs:2342–2372`, `retention_default_matches_protocol` and `hidden_max_matches_protocol`.
  - They are imported by `src/server/auth/sessions.ts:5`, `src/server/desktop/server-facts.ts:4` and `tests/db/ended-desktop-sessions.test.ts:49`.
- **`src/sync/catalogue.ts` (9b).** These are already there:
  - 8d's `NOT_REPLICATED` entries `ended_desktop_sessions: "secret"` and `certification_windows: "secret"` (:176–177);
  - `users.omit` with `certification` (:107), and its unique entry (:108);
  - 8i's `players.omit` with `notes` (:96, reason at :93–95).

  The undecided tables are now at :206–211 (the plan says :197–202).
- **`src/sync/apply.ts` (9s).** 8i's `writeRows` writes only the catalogue's columns (:69–70).
- **`src/server/sync/scope.ts` (9c).** 8z's null return for the certification session is at :51.
- **`desktop.yml` and `desktop-workflow.test.ts` (9a).** Phase 8's steps and cases are in place (§4).

**0078 is generated from 0077 as merged (K10).**
- 0077's files: `drizzle/0077_desktop_sessions.sql`, journal idx 77 (`drizzle/meta/_journal.json:537–543`) and `drizzle/meta/0077_snapshot.json`.
- 9j now waits only for 9i, not for M8.
- Risk 2 (PLAN :508) is settled.

**Nothing waits for M8 any more.**
- 9a's PostgreSQL 17 step, 9f, 9j, 9l, 9y, 9aa and 9ab's wiring wait only for the sub-steps they depend on (PLAN :470–476).
- §2's lane table still says "M8" in its "Waits for" column. Read it as satisfied.

**One baseline run, not two.** M8's budget run (PLAN :482) and 9a's baseline run become one dispatched run of 9a's, with phase 8's steps in place.

**Rules about M8 that are void:**
- §0 :83, "Before M8, phase 9's lanes run only their own suites… whole-folder `tests/db` runs wait for M8". The whole folder runs whenever the migration or shared server code changed.
- §0 :143, "Phase 9 shares both with phase 8's lanes". Phase 8's lanes have finished. The port lock is still `/home/user/p7-locks/desktop-ports.lock`.
- §2 :440–456, "Which lanes start before M8" and "If M8 is late".
- §0 :55, the pull request "stays a draft until M8 and wave 1 are merged". Read it as: until wave "01" has merged.

**X7 no longer waits for 9f.** 8i's tests are on the base from the start (§2, row 8i).

**Windows first still holds inside wave "01"** (§0 :96).
- 9a and its baseline run come first. 9ab's core gets its cargo test dispatch early.
- Most wave "01" sub-steps (9b, 9c, 9d, 9f, 9h, 9j, 9l, 9s) name "the PGlite step" as their Windows run. That step exists only once 9a is on the lane's branch. §7 says how the script handles a run that has to wait for it.

**The critical path moves.**
- The plan's path (PLAN :491–503) assumed wave 0 was finished before M8.
- Now 9a, then 9b, then 9i's projection commit, then 9j all come before 9m. So the server chain starts later than the plan's "day 0 = M8".
- §7's split of 9i and 9s at their 9b merge points keeps that delay small.

---

## 2. Phase 8's rows of PLAN §2, and X1–X13

The plan's table is at :407–425, and "Where each change is made" at :427–436.

### 8d: 0077 (needs nothing; 0078 chains from it). Status: made, with one table more

0077 adds:
- `sessions.client`;
- `users.certification`, with the check `users_certification_plain` and the partial unique index `users_one_certification_idx`;
- `certification_windows`, with a 21-day check;
- `ended_desktop_sessions`, which the plan's row does not name.

Its changes run in a DO block with `lock_timeout` 2 s (0077 :38–63), then Row Level Security (:64, :78).

`scripts/backup-db.sh:67`'s `CHURN` does not list 0077's tables.

For 9j:
- `certification_frozen` references `certification_windows`;
- `desktop_sync_usage` references `sessions`;
- 0077's DO block is the pattern for 0078's capture block.

### 8e: the prelude, with X4. Status: X4 made; the reason's name changed

- **The prelude.** `runDesktopSessionCall(request, work, refusal, stopped, options?)` is at `src/server/desktop/session-call.ts:188–225`. It checks in this order:
  1. a browser: 403;
  2. no bearer: 401;
  3. missing production setup: 503;
  4. locked mode: 503;
  5. no live session: `noLiveSession` (:177), which answers 401, either `account-ended` or plain;
  6. a certification session: 403, unless `options.certification === "allow"` (:211);
  7. a failure of the work itself: 503.
- **The helpers** are all exported: `answer()` (:72), `readBody()` (:84), `errorDigest()` (:118), `failureCode()` (:142) and `logDesktopStop()` (:165).
- **The reason's name.** It is the string `"account-ended"` (`DesktopRefusalReason`, :58), not the plan's `accountEnded`. See §5.1.
- **X4 is made.** Every 401 body is only `{ok: false, error}`: `session-endpoints.ts:60–64`, and the action call at `action-call.ts:160–161`.
- **The routes' test is `src/app/desktop-routes.test.ts`** (250 lines).
  - Every handler under `src/app/api/desktop/` must run in the prelude.
  - Every caller that passes `{ certification: "allow" }` must be named in `CERTIFICATION_ALLOWED` (:53), with the reason. 9m's sync routes go there.
  - What a route answers the certification session is tested in `tests/db/desktop-certification-routes.test.ts`.

### 8g: the snapshot builder and the facts, with X1 and X2. Status: part

**X1, the builder: made.**
- `sessionFromUser` is exported (`src/server/auth/session-record.ts:10`). Its certification branch is at :14–16.
- The facts carry `changeLogRetentionDays` (`server-facts.ts:35`).
- The refresh's 200 is `{ok, session, facts, serverTime, expiresAt}` (`session-endpoints.ts:163`). The sign-in's 200 also carries the token (:143).

**X1, the fixture: left.**
- `tests/db/helpers.ts` exports only `testDb` (:17), `makeSeason2026Current` (:45) and `recording` (:55).
- Each desktop suite builds its own bearer sessions, for example `tests/db/desktop-revocation.test.ts`.
- 9l adds the shared fixture.

**X2: part.** `Session` (`src/server/auth/permissions.ts:6–40`) has:
- `capabilities` (:18). They are the effective set: the custom set, else the preset's, else the default preset's, plus access groups (`src/server/repositories/users.ts:24`, :78–79, :91–97);
- `playerId` (:10);
- `admin?: boolean` (:33). Note: `admin`, not the plan's `isAdmin`;
- `certification?: true` (:39).

What X2 still lacks:
- **The open window's id is not on `Session`.** It is on `UserRecord.certificationWindow` (`users.ts:46`, with the type at :49–53: `windowId`, `endsAt`, `open`).
- **The page's `readSession` drops `certification`** (`apps/desktop/src/platform/session-snapshot.ts:24–50`).

### 8h: the revocation suite (needs nothing). Status: made

`tests/db/desktop-revocation.test.ts` is on the base.

### 8i: `players.notes` leaves the copy, with X7. Status: made in effect

The commits are `3473f71` and `2d7da1c`, merged in `c81c85e`.

**Why X7 is made in effect.** The notes tests assert by behaviour: no `notes` among the sent columns, and no random marker in what is sent or stored. They do not assert through `omit`, so they hold under `omit` or `never`. The tests are:
- `tests/db/sync-catalogue.test.ts:200–279`, "a profile's notes";
- `src/sync/apply.test.ts:73–86`, plus :88–96 for the other omitted columns.

**What still breaks them.** They call the prototype's functions: `installCapture`, `syncScope`, `pull`, `applySnapshotPage` and `applyChanges`. Whichever sub-step renames or replaces one of those ports these tests in the same commit.

**What 9b must change.** The generic catalogue cases read `table.omit` directly: `sync-catalogue.test.ts:118` and :159–163. 9b's rule model changes those.

### 8k and K6: the commands, `PAGE_REQUESTS`, the refresh, with X13. Status: changed interface; X13 left, with a shell half

**The allowlist (changed).**
- `PAGE_REQUESTS` (`src-tauri/src/server.rs:59`) holds method and path only, with one entry: `POST /api/desktop/actions/run`. It has no kinds.
- Copy-only routes are a separate, empty list, `COPY_ONLY_ROUTES` (`commands.rs:86–89`), read by `route_of` (:284–292).
- `page_request` (:1845–1880):
  - refuses a copy-only route once `changed` is set (:1861);
  - acts on a 401 through `on_unauthorized` (:1871);
  - marks the answer `disk` (:1873).
- `server.rs`'s test `page_script_may_send_the_action_call_alone` (:736) lists `/api/desktop/sync/pull` as refused. It changes together with the three entries.

**The signed-out rule.** It is `server-actions.ts:224`.

**Who calls the refresh** (`sessionStatus({refresh: true})`):
- `start.ts:178`;
- `session-watch.ts`;
- `server-actions.ts:249–253`, for `SESSION_ACTIONS` (:149).

**X13: left, with a shell half.**
- On the page side, `native.ts`'s `sessionStatus` (:310) is where every status arrives (its comment at :307 names X13).
- But the shell's refresh maps a network failure, a 5xx and a 200 that changed nothing all to `Refreshed::NotUpdated` (`commands.rs:1314–1385`).
- The status exposes only `refreshed` (Updated) and `outdated` (:1468–1471).
- So the page cannot tell an answer from a network failure without a new field from the shell. That is lane N's work under K9 (9aa).

### 8l: the timeouts (needs nothing). Status: made

From `server.rs`:
- page requests other than the action: 60 s (`REQUEST_TIMEOUT`, :62; `Timeouts::page`, :110–116);
- the action: 310 s (`ACTION_TIMEOUT`, :66);
- images: 30 s.

ADR 0030 records them. The three sync routes get 60 s unless 9aa changes `Timeouts::page`.

### K1, 8o and 8s: the start, with X10 and X6

**X10: left, with a shell half.**
- `start.ts` writes the session at :232 and :265.
- `session-state.ts`'s swapped `signOut` clears it (:72–74). 9u's test "only start.ts writes the session" has to allow that clear.
- The check's `serverTime` is not in the shell's status: `SessionState::Live` (`commands.rs:990–1003`) has no such field.
- So "the check's answer exposes its `serverTime`" is a `src-tauri` change, which is lane N's under K9. The plan puts X10 in 9u (lane D). See §6.

**X6: changed.**
- No empty-schema image ships. The release build's Memory copy is made by `initdb` (`apps/desktop/src/platform/db-worker-body.ts:47`, :96).
- PLAN.md §8 :558 leaves "how the release build makes the copy" to phase 9. 8ac measured the image start 1.37 s faster than `initdb` (run 50466646710).
- The only image builder is the test-data script `apps/desktop/scripts/make-scale-data.ts`. It prepares its image through `prepareLocalDatabase(empty, {sealed: false})` (:264).
- So 9j's flag, set in `db-prepare.ts` before `runMigrations` (:64), reaches every copy made through `prepareLocalDatabase`. There is no separate image script to change.
- **A gap the plan does not cover (phase 7's, not phase 8's).** The demo image (`scripts/make-demo-db.ts`) is migrated by the web's own bootstrap, not by `prepareLocalDatabase`. After 0078, it may hold capture triggers. The test flavor's copies and `make-scale-data.ts:63` start from it. 9j checks this.

### 8q: the hidden bound (needs nothing; K1). Status: made

`HIDDEN_COPY_MAX_DAYS = 30` is at `protocol.ts:25`, and in Rust at `session.rs:76`. Keep the literal form (§1).

### 8t: `loadDocument` (needs nothing). Status: made

It is at `apps/desktop/src/router/document.ts:15`.

### 8u: the protection lines, with X12. Status: part

- **Built:** the lines after mount.
  - `ProtectionNotices` (`protection-line.tsx:117–126`) draws `ChangedLine` (`start-screen.tsx:339`) from the status's `changed`.
  - The texts are `CHANGED_LINES` in `session-screens.ts`.
- **9u's:** the start screen's line before mount, when the gate pull is refused for `protectionChanged`.
- **Phase 12's:** the lock's `protectionChanged` row (PLAN.md §8 :592).

### 8v: session-watch (needs nothing). Status: made

`CHECK_EVERY_MS = 60_000` (:29) and `REFRESH_AFTER_MS = 10 min` (:31).

New PLAN.md §8 row :581: a focus refresh reloads the page only when the snapshot changed, so facts that change alone wait for the next start (phase 9). The plan does not list it (§6).

### 8z: the certification session, with X3 and X5

**X3: made in effect.**
- The option is generic and set per call (`session-call.ts:64–66`, :211).
- The refresh passes it (`session-endpoints.ts:154–171`), and so does the action call, which then refuses every action itself (`action-call.ts:143`).
- 9m passes it for its routes, and names them in `CERTIFICATION_ALLOWED`.

**X5: left.**
- `syncScope` returns null for the certification session (`src/server/sync/scope.ts:51`).
- The switch-on action is `openCertificationWindowAction` (`src/server/actions/certification.ts:40–44`). It calls `openCertificationWindow` (`src/server/auth/certification-account.ts:169`).
- `freezeCertificationData` does not exist yet.

### 8ab: the write gate, with X8 and X9

**X8: left, with a shell half.**
- Built: `WriteGate` (`commands.rs:257–270`), `READING_FRESH_FOR` 60 s (:83), `RENEW_LIMIT` 5 s (:85) and `write_gate` (:787).
- Missing: `session_status` takes only `refresh` (:1976). There is no `write` option, no `write: {ok, ageMs}` and no 45 s permit.
- So X8 is a `src-tauri` change, plus `native.ts`. Both are lane N's under K9, but the plan puts X8 in 9y (lane D). See §6.
- 45 s is consistent with ADR 0032's 60 s: the permit checks at 45 s, and the confirm before COMMIT checks at 60 s.

**X9: made on the page side.**
- `ServerReply` (`native.ts:188–200`, comment at :197) passes on any field the shell adds (:354).
- Rust's `PageReply` (`commands.rs:1075–1085`: `status`, `body`, `ended`, `disk`) gains `stamp` in 9aa.

**The error kinds** `protectionChanged` and `protectionUnread` exist (`native.ts:20–86`).

### 8ac: the memory-only target (needs nothing). Status: made

- The target is 10 s median and 15 s p95 at 10 Mbit/s. ADR 0032 records it as met, as a composite.
- What phase 8 left to phase 9 (PLAN.md §8): P, the members' pictures' bytes (:560), and the hour in the built Memory mode (:561). See §6.

### 8b, 8c and 8w: the harness and the local modes (none numbered). Status: made

- `local-server.mjs` has:
  - `MEMBER_KINDS`, with six kinds: normal, temporary, unfinished, inactive, administrator and certification (:440–447);
  - `createSyntheticMember` (:510) and `CERTIFICATION_ACCOUNT` (:123);
  - the recording proxy on port 3000 (:107).
- The server check and local modes A and B are in `desktop.yml` (§4).
- The latest dispatch, 50611680324 at `328f87c`, passed every step: the server check 60 of 60, and both local modes, including the four B rows that failed at `d770acb` (TESTING.md :230 and its local-mode table; recorded by `e292092`).

### The session generation (8j, 8k, 8p), with X11. Status: left, and partly moot

- `connection.rs` does not exist yet.
- Sign-out, a member switch and `account-ended` restart the app (ADR 0031), so a new process starts with no connection state.
- A same-member sign-in and a claim of a folder with no owner do not restart.
- The single hook is `session_changed` (`commands.rs:1166`). The identity epoch is at :592, :1275 and :1824.
- 9ab's wiring needs `connection.reset()` only where there is no restart.

### Importers of the prototype's sync modules

9h, 9i, 9m and 9s rewrite these modules. Whichever sub-step renames or removes an export keeps every importer compiling, or ports it, in the same commit.

Phase 8 added:
- `apps/desktop/src/testing/memory-prototype.ts:24–25`: `applyChanges`, `applySnapshotPage`, `enforceScope` and the protocol types. It is compiled into the test flavor and runs in the `memory_prototype` dispatch;
- `apps/desktop/scripts/memory-levers.ts:53`;
- `apps/desktop/scripts/make-scale-data.ts:53–55`: `installCapture`, `syncScope`, `pullChanges`, `snapshotPage` and `startSync`;
- `src/server/privacy/desktop-notice-facts.test.ts:8`: `syncScope`.

Older ones:
- `scripts/sync-measure.ts:21–24`;
- `src/server/desktop/action-call.ts:5`, which imports `cursorAfterWrites` and calls it at :191;
- `tests/db/desktop-actions.test.ts:128–129`;
- `tests/db/desktop-action-client.test.ts:51`;
- `apps/desktop/src/platform/db-check.ts:19`.

---

## 3. Line references in the plan that have moved

| The plan cites (at f1c91e2) | At e292092 |
|---|---|
| `desktop.yml:26–30` (dispatch), :31 (a push starts nothing) | :28–32, :33 |
| `desktop.yml:80–118` triggers; `paths` :91–105; `workflow_dispatch` :109 | `on:` :121; `pull_request` :122; `paths` :132–146; `workflow_dispatch` :153, inputs :154–175 |
| `desktop.yml:120–122` (concurrency) | :176–178 |
| `desktop.yml:218–240` (the Windows job), :223–229 (its limit) | job :273–783; limit :298; its arithmetic :279–297 |
| `desktop.yml:178`, :311 (`cargo test`) | :231 (Linux), :380 (Windows) |
| `desktop-workflow.test.ts` :117, :137, :140–160, :162–173 | `INPUTS` :122, `DISPATCH_INPUTS` :138, `GATES` :180–185, `NOT_INPUTS` :199 |
| `desktop-workflow.test.ts:169` (each `INPUTS` file exists) | the filter case :235–246 (`existsSync` :242) |
| `desktop-workflow.test.ts:181`, :265 (the job's limit) | `JOB_LIMIT` :191, held at :255 (and :341, :379) |
| `native.ts:140–143` (`ServerReply`), :178–188 (`serverRequest`) | :188–200, :342–355 |
| `server-actions.ts:172–175`, :201–211 | the call :192; the JSON 500 branch :216–220; the 401 :224 |
| `server-actions.ts:58`, :66, :140, :163 (product strings, 9s) | :76, :88, :184, :208 (`start-screen-model.ts:37`, :58 unchanged) |
| `action-call.ts:205–207` (`cursorAfterWrites`) | import :5, call :191 |
| `copy-lifecycle.ts:203` (`MAX_AUTO_REBUILDS_24H`) | :243 |
| `db-prepare.ts:50–79`, `runMigrations` :64, postcheck :70, read-only :74 | unchanged (`prepareLocalDatabase` :55) |
| `db-check.ts:110` (`CATALOGUED`), :155–165 (`postcheck`) | unchanged (`postcheck` :155) |
| `erasure.ts:579` (`applyPlan`) | :591 |
| `integrity.ts:60–63` | `reconcileErasures` :68, `clearCachesAfterErasure` :71; phase 8's housekeeping comes first: `deleteEndedSessions` :41, `deleteOldEndedNotes` :42, `closeExpiredCertificationWindows` :46 |
| `scripts/backup-db.sh:67` (`CHURN`) | unchanged |
| `src/server/auth/mode.ts:42–48` | comment :42–46, `sessionSecretValue` :47 |
| `admin/system/page.tsx:37` (the secret's label) | unchanged |
| `lib.rs:96` (registration) | `invoke_handler` :120 |
| `build.rs:8–9` (the commands list) | :9–16 (six commands) |
| `window.rs:88` (page loads) | `on_page_load` :142 |
| `Cargo.toml:48` (`windows-sys` features) | :60; the `windows` crate's features from :76; `[features]` :19–25 |
| `webdriver-build.mjs:45–53` (`webdriverConfig`) | `CUT_FEATURE` :46, `webdriverArgs` :53, `webdriverConfig` :61–71, header :19–24 |
| `build-shells.mjs:22–24`, :86 | comment :22–24; `shellSteps` :85–87 (uses `webdriverArgs`) |
| `build/release-scan.mjs:26` (check d), :67 (`TEST_MARKERS`), :47 (check k) | check (d) :31, check (k) :52, `TEST_MARKERS` :74. No workflow step runs `--binary` yet |
| `native-check.mjs:4` (`--build release` the default) | unchanged (6,514 lines now; `native-check-local.mjs` 3,817) |
| `catalogue.ts:197–202` (the undecided tables) | :206–211 |
| `protocol.ts:11`, :19–26, :36 | `SYNC_PROTOCOL` :11, `CHANGE_LOG_RETENTION_DAYS` :18, `HIDDEN_COPY_MAX_DAYS` :25, the codec :33–41, `ScopeView` :50 |
| `DECISION_REGISTER.md:575` (AW1's WebDriver build) | :689 |

---

## 4. Plan text phase 8 made out of date

### The Windows job (fact 1, :20; risk 3, :509–513; 9a)

**The limit.** It is still 100 minutes on every run but one: a dispatch with `memory_prototype` ticked gets 180 (`desktop.yml:298`). `desktop-workflow.test.ts` holds the whole expression as `JOB_LIMIT` (:191).

**The dispatch inputs.** The plan says "`package_checks` and `bitlocker_probe` (:109–118)". Today there are five:
- `package_checks`;
- `bitlocker_probe`;
- `local_server`;
- `memory_prototype`;
- `windows_11_arm`, which starts a separate job, `windows-11-arm` (:784): dispatch-only, 30 minutes, owner-approved on 12 Dec 2026.

Each Windows-job input has a gate variable (`desktop.yml:304–307`). Only these lines may read inputs (test :317): the job's limit, the gates, and the Arm job's condition.

**The measured budgets.** The plan estimated "25–40 minutes" for phase 8's steps on top of a 64-minute run. They are now measured:
- A run with `local_server` took 82 of its 100 minutes (run 50562713133).
- In that run, the browser specs took 40.9 minutes (48.4 on slower runners, run 50559765381), local mode A 371 s and local mode B 460 s, and the server check 29 s.
- PLAN.md §8 :572 says a later phase that adds rows needs room, and suggests leaving the browser specs out of `local_server` dispatches.
- No pull request run at phase 8's head is recorded with its minutes. 9a's baseline run measures it.

**"After 8b's PostgreSQL start" means "only with `local_server`".** The runner's PostgreSQL 17 starts in the step `id: postgres` (:595). It is gated `env.LOCAL_SERVER == 'true'` only, and the test pins that exact condition (:365). The test also holds the local-server steps to these rules:
- one consecutive group right after the native checks (:363);
- each gated on `LOCAL_SERVER` first, with `&&` only and no `||` (:332–333);
- each limited to 15 minutes at most (:337, :374–377);
- the database URL in the server check and local modes only (:383–388);
- any step that names `postgresql-x64-17`, `CHECK_DATABASE_URL` or `LOCAL_SERVER` counts as one of the group (`LOCAL_SERVER_MARKS` :168).

So 9a's "Sync tests on PostgreSQL 17" can go one of two ways. 9a decides under K7, in the same commit as the test:
- **It joins that group.** It adds to the `local_server` run, already at 82 of 100 minutes before the PGlite step.
- **It gets an input of its own.** That needs a `GATES` entry, and its own PostgreSQL start, because the postgres step cannot take `||`. The marks rule has to change too.

### Local modes and the server check (§0 :95; :424; 9ac's rows, wave 5)

- **Local mode A** has 16 rows: LM0, diskOn, LM1–LM12, LM18 and LM19.
- **Local mode B** has 17 rows: diskOff, LM13–LM17, LM21, LM21b, LM21c, LM22, LM28, LM23, LM27, LM25, LM26, LM24, and LM20 last.
- **Their limits.** Each step has exactly 15 minutes (test :422), and its rows run under one 13-minute start limit (TESTING.md :272). A took 371 s and B 460 s.
- **9ac's room.** SY1–SY16 join these steps in 9ac, so 9ac will likely need K7's limit change or split. 9a's measurements are its input.
- **The server check** runs SC1–SC17: 60 checks, 60 of 60 on PostgreSQL 17.12, in about 28–29 s. Its step limit is exactly 15 minutes (test :378).

### 9ab's premises

- **"`Cargo.toml` has no `[features]`… the crate has no Rust test gate today, so this feature is it" (:1187).** Phase 8 added `[features]` with `native-check-cuts` (`Cargo.toml:19–25`).
- **The plan's route for the feature.** The plan adds `build.features` to `webdriverConfig()`. Phase 8 passes its feature on the command line instead: `webdriverArgs` gives `["--config", file, "--features", CUT_FEATURE]`, with the feature last, "tauri build's --features takes every value after it" (`webdriver-build.mjs:50–53`).
- **Who carries a WebDriver-only feature.** Both WebDriver builds carry it, and so does D2's check package, which the runner packs from the WebDriver release shell (ADR 0031:31). See §5.3.
- **§0's rule for clippy** (:79) names only 9ab's feature. `native-check-cuts` is in the same position: the WebDriver builds compile it, and nothing lints it. Lint locally with it too (§6).

### Decision record numbers (§5 :1335–1337)

- Phase 8's records are ADR 0030 (desktop sign-in and sessions), 0031 (one web folder per member session) and 0032 (the encryption gate and Memory mode). 0032 is still a Draft at e292092.
- P8-R's record is not written (P8-R, P8-C and P8-M are still open in `DECISION_REGISTER.md` :44–46).
- So phase 9's records take 0033 onwards, written in 9ad.
- "Phase 8's sessions record" is ADR 0030, and "phase 8's protection record" is ADR 0032.

### Smaller items

- **Phase 8's own text.** The plan's corrections of "75 minutes" (:20, :450) are done. Phase 8 builds against 100.
- **"Phase 8's lanes are told so before M8"** (:450) is moot.
- **Phase 7 fact 8 (:38).** "8s and 8ac add [the image builder]": only 8ac's test-data script exists (§2, X6).

---

## 5. Contradictions with phase 8's decisions (named, not settled)

### 5.1 The wire's error codes

**What phase 8 built.** Phase 8's desktop endpoints answer kebab-case codes on the wire:
- the session endpoints and the prelude: `"signed-out"`, `"account-ended"`, `"certification"`, `"browser"`, `"unavailable"` (`session-endpoints.ts:60–64`, `session-call.ts:58`, :178);
- the action call: `"too-large"`, `"bad-request"`, `"unknown-action"`, `"failed"`, `"unanswerable"` (`action-call.ts:137–206`).

**What ADR 0030 decides.**
- `account-ended` "is the one answer that means 'delete'" (ADR 0030:24; also :23, :31, :34, :74).
- The shell acts only when `body.error` is exactly `"account-ended"`: `account_ended` (`commands.rs:1088–1090`), used by `on_unauthorized` (:1301), which every page request runs on a 401 (:1871), and by the end check (:1941).
- The page's own camelCase `accountEnded` is a status notice from the shell, not a wire code (`start-decision.ts:93`, :124).

**What the plan's designs say.**
- server.md :225–228 defines the sync routes' `SyncRefusal.error` as camelCase `SyncErrorKind`: `"badRequest" | "tooLarge" | "signedOut" | "accountEnded" | …`.
- server.md :530, :553–554 and client.md :427–428, :570–571 expect "401 `accountEnded`" to trigger phase 8's K3 removal.
- 9o adds "500 `tooLarge`" to the action call (PLAN :887), beside phase 8's 413 `"too-large"`.

**The conflict.** Sent as written in the designs, a sync 401 `accountEnded` would end the session but not remove the member's data.

### 5.2 The request allowlist

**What ADR 0030 says.**
- "`server_request` allows only `POST /api/desktop/actions/run`" (ADR 0030:36).
- It amends ADR 0002 with "the one-entry request allowlist" (:53).
- `server.rs:56–58` says "Phase 9 adds its sync paths here, in its record."

**What the plan says.**
- 9aa adds three copy-only sync entries.
- §5 has the connection-state record amend only ADR 0002 and 0016, and the sync record amend "phase 8's sessions record" only for the refresh and the adoption by `serverTime` (:1356–1357).

**The conflict.** No phase 9 record is planned to amend ADR 0030's allowlist statement.

The plan's "an exact allowlist with copy-only kinds" (:414) also describes an interface that phase 8 built differently: method and path, plus a separate `COPY_ONLY_ROUTES` (§2).

### 5.3 The clock offset and ADR 0031's test-hook rule

**What ADR 0031 records** (:30–33) about phase 8's only WebDriver-only feature:
- It is "a test hook, not a native power: the page cannot reach it, through no command and no capability."
- It reaches the shell through `webdriverArgs`.
- It is also carried by D2's check package (RV-F2-R2).

**What 9ab plans** (:1181–1187):
- the opposite kind of hook: a command, with a capability that the WebDriver configuration grants, so page script in those builds can call it;
- through a different route: `build.features` in `webdriverConfig()`;
- on a premise that no longer holds: that `Cargo.toml` has no features.

**Its claim about who carries the feature.** 9ab says "a build made without that configuration never does". That is true of the release build. But D2's check package, packed from the WebDriver release shell on the runner, would carry the offset as well. The plan's §5 and register AW1 text mention only "the WebDriver builds".

### 5.4 The write permit, and ADR 0032 as a Draft

- **The thresholds agree.** X8's 45 s permit is consistent with ADR 0032:35 ("a full confirming reading no older than 60 s"). That part is not a contradiction.
- **But ADR 0032 is still a Draft at e292092** ("It is not accepted", :3). The plan's sync record "amends phase 8's protection record" (K16; :1356). Whether a Draft can be amended, or must first be accepted at M8, is open.

### 5.5 Checked and consistent

- **P8-M.** No field is withheld from Memory PCs (ADR 0032:52), as the plan's §6 (:1423) expects.
- **The certification map sends `enemy_champion_id`**, consistent with ADR 0030:49's "the lane opponent".
- **ADR 0031:53.** "A narrowing and an erasure still reach only the copy (phase 9)" matches §0's "Local retention never deletes server data" and W5 and W6.

---

## 6. Gaps the main session must assign

1. **X8's and X10's shell halves have no owner.**
   - K9 says lane N "alone edits `src-tauri`" and owns `native.ts`.
   - But the plan puts X8 in 9y (lane D) and X10 in 9u (lane D).
   - The pieces are: X8's `session_status({write: true})` with `write: {ok, ageMs}`, and X10's `serverTime` in the status.
   - 9y's own tests use "a stand-in shell for the permit", so D can build against one.
   - But the real permit, and X10's field, must be assigned to N (9aa is the natural place) or be explicitly allowed to D.
2. **The PostgreSQL 17 step's gate and the dispatched budget** (§4). This decides whether a new dispatch input appears in wave "01".
3. **The prototype's importers** (§2, last part), especially `memory-prototype.ts`, which the test flavor compiles. Each rewriting sub-step keeps them compiling. The `memory_prototype` dispatch (180-minute job) is not run for that.
4. **PLAN.md §8 rows that phase 8 added for phase 9, which the plan's §7 (:1450–1519, cited at 1584c7c) does not list:**
   - :557, a Disk start misses its targets: 5,285 ms median warm against 1.5 s, and "about 4.7 s came after [the check]". Phase 9 "finds where the time goes" (phases 9 and 13);
   - :558, how the release build makes a Memory copy: `initdb` or the image (phase 9);
   - :560, P, the members' pictures' bytes. N is computed with 2 MB until phase 9 measures it (phase 9);
   - :561, the hour in the built Memory mode, and with the copy on disk (phases 9 and 13);
   - :572, the Windows job's time with `local_server` (phase 9);
   - :581, the focus refresh and facts that change alone (phase 9).

   9r, 9z and 9u are the natural owners of the first four, and 9a of :572. 9ad closes or carries them.
5. **The demo image and 0078's triggers** (§2, X6). This is phase 7's builder, which the plan does not mention.
6. **Clippy with phase 8's feature.** Run `cargo clippy --all-targets --features native-check-cuts -- -D warnings`, on the host and for windows-gnu, beside §0's runs, so code under that feature is linted when a lane touches it (§4, 9ab).

---

## 7. Running the lanes script: `/tmp/claude-0/s/855806610513/scratchpad/p9-lanes.js`

### Before the first run

- **No phase 9 worktree or branch exists yet.** The main session creates `2.0/phase-9-sync` after M8, and the six lane worktrees and branches from it (§2 :460–468), before the first run.
- **One launch per wave**, with every lane that has steps in that wave.
- **This file's path is in the script** (`NOTES`). The scratchpad can be cleared by a reboot: if the file moves somewhere durable, change the constant.

### Argument conventions

- **`base`**: the phase branch commit the wave starts from. For wave "01", that is the branch's creation commit.
- **`notes`**: the main session's answers to §5 and §6, for example "The main session's answers: §5.1 …; §6 item 1 …". Every prompt already names this file (the script's `NOTES` constant) and tells the agent to read its sections for the sub-step. A sub-step that reaches an open question with no answer here stops at that point and reports.
- **`reviewBase`**: only where a review must start somewhere other than `base`.
- **Per-step keys** (`after`, `mergeFirst`, `resume`, `done`, `reviewDone`, `reviewBase`) name a step. A key may also name the lane, `"<lane>:<step>"`, which wins over the bare step.
  - Review ids repeat across lanes within a wave: RV-C1 in C and D (waves "01" and 2), RV-S2 in S and L (waves 2 and 3), RV-C2 in C and D (wave 3).
  - The script refuses a bare review id that two lanes of the run share. Write, for example, `"reviewDone": {"D:RV-C1": …}`.
- **`mergeFirst`** takes a list (or one name) of branches, written in full: `2.0/phase-9-sync` or a lane branch. The script refuses any other name.

### Split steps

The script splits five sub-steps where the plan itself splits them around another lane's work:
- `9i` / `9i-projection`: "merges 9b forward before its projection commit";
- `9s` / `9s-redact`: "merges 9b forward before its `redactRow` commit";
- `9k` / `9k-routes`: the module first; the identity and horizon tests after 9m, and after 9o;
- `9p` / `9p-wiring`: the module first; the wiring after 9n;
- `9ab-core` / `9ab-wiring`: the core, then 9aa, then the wiring.

### Wave "01"

```json
{"lanes": ["K", "S", "L", "C", "D", "N"], "wave": "01", "base": "<phase branch creation commit>", "notes": "…",
 "after": {"9c": "S:9h", "9i-projection": "K:9b", "9s": "S:9h", "9s-redact": "K:9b", "9f": "L:RV-S1", "9y": ["C:RV-C1", "L:RV-S1"]},
 "mergeFirst": {"9c": ["2.0/phase-9-server"], "9i-projection": ["2.0/phase-9-catalogue"], "9s": ["2.0/phase-9-server"], "9s-redact": ["2.0/phase-9-catalogue"], "9f": ["2.0/phase-9-log"], "9y": ["2.0/phase-9-client", "2.0/phase-9-log"]}}
```

**Why these waits:**
- 9c and 9s wait for S's 9h (the plan: "after 9h"). 9i's projection commit and 9s's `redactRow` commit wait for K's 9b (the plan: "merges 9b forward").
  - These take the other lane's work before its lane review, because that review comes at the end of its lane's wave-"01" list. Waiting for RV-K would hold L and C for days.
  - RV-K's and RV-S2's fixes reach L and C when they merge the phase branch forward in wave 2.
- 9f waits for L's reviewed wave-"01" work (`L:RV-S1`), not just 9j, because of K9's order on `catalogue.ts`: 9b, then 9j's four `NOT_REPLICATED` entries, then 9f.
  - K reaches 9f after about 7 agent-days (9a–9e; the effort table, PLAN §9 :1594–1606) and L's RV-S1 is due about day 5.5–6, so the wait should cost nothing.
  - Because K takes all of L's reviewed work, K can merge into the phase branch before L (below).
- 9y waits for C's and L's reviewed work (`C:RV-C1`, `L:RV-S1`): 9s (the plan: "with … 9s"), and K9's order on `db-prepare.ts` (9j's flag, then 9y).
  - D has slack. It ends wave "01" about when K does.
- K9 itself says the later sub-step "merges the phase branch forward". Within one run the phase branch does not move, apart from K's 9a, so these steps merge the lane branch instead. This is a judgement call; the alternative is to move 9f and 9y to wave 2.

**Windows first, during this run:**
1. As soon as RV-A has settled, the main session merges K's 9a into the phase branch. The commit to merge is the last one on K's first-parent line before 9b's first commit. Merge it with `git merge --no-ff <sha>`, and push the phase branch. The pull request is still a draft, so no CI runs.
2. A lane whose run needs the PGlite step merges the phase branch forward before dispatching.
3. Until the phase branch holds 9a, that run is deferred and recorded as deferred. The lane's next dispatched run covers it, or the main session dispatches the lane's head once 9a has merged.

**Merging into the phase branch.** Merge in dependency order. A lane that took another lane's work merges after that lane, once that lane's reviewed sub-steps are in. The order:
1. K's 9a;
2. S;
3. K, which already holds all of L's reviewed wave-"01" work (9f merged it);
4. L, which then adds nothing, or only what it committed after RV-S1;
5. C;
6. D and N.

K and L took work from each other (9i's projection took K's 9b; 9f took L's whole wave). The order works because what K took from L was already reviewed. Merge them back to back, and dispatch nothing on the phase head between them.

Then mark the pull request ready.

### Wave "2"

```json
{"lanes": ["S", "L", "C", "D"], "wave": "2", "base": "<phase head after wave 01>",
 "after": {"9o": "S:RV-S2", "9t": "S:RV-S2"},
 "mergeFirst": {"9m": ["2.0/phase-9-sync"], "9k": ["2.0/phase-9-sync"], "9o": ["2.0/phase-9-server"], "9t": ["2.0/phase-9-sync", "2.0/phase-9-server"], "9z": ["2.0/phase-9-sync"]}}
```

- L does 9o before 9k's rest, which is on the critical path (PLAN :493).
- 9t's runner tests run against 9m.

### Wave "3"

```json
{"lanes": ["K", "S", "L", "C", "D"], "wave": "3", "base": "<phase head after wave 2>",
 "after": {"9p-wiring": "S:RV-S2", "9q": "L:RV-S2"},
 "mergeFirst": {"9n": ["2.0/phase-9-sync"], "9p": ["2.0/phase-9-sync"], "9p-wiring": ["2.0/phase-9-server"], "9q": ["2.0/phase-9-log"], "9v": ["2.0/phase-9-sync"], "9u": ["2.0/phase-9-sync"], "9g": ["2.0/phase-9-sync"]}}
```

This keeps `sync-call.ts`'s order: 9n, then 9p's wiring, then 9q. Each comes after the review of the one before it.

### Wave "4"

```json
{"lanes": ["C", "L"], "wave": "4", "base": "<phase head after wave 3>",
 "after": {"9r": "C:RV-C1"},
 "mergeFirst": {"9w": ["2.0/phase-9-sync"], "9af": ["2.0/phase-9-sync"]}}
```

- 9r runs last. Its measured runs run alone: nothing else may run in the container meanwhile, including the main session's own builds.
- Wave 5 (9ac, the panels, 9ad, 9ae) is the phase branch's, and is not in the script.
