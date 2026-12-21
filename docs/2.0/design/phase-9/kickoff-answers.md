# Phase 9: the main session's answers to the kickoff notes' §5 and §6

20 Dec 2026, written before M8 (phase 8's merge into `uniiverse-2.0`, #411, which merged the same day as `e8b8d6a`). They bind every sub-step, as the kickoff notes do. Each is a routine engineering choice within the approved scope (the owner's instruction of 9 Dec 2026 on routine, reversible matters), so none waits for the owner. A sub-step that meets a question these do not answer stops at that point and reports.

## §5.1 The wire's error codes

- On the wire every code is kebab-case, as phase 8 built and ADR 0030 records. The designs' camelCase names (`SyncErrorKind`: `badRequest`, `tooLarge`, `signedOut`, `accountEnded`, …) are TypeScript names only; what goes into `body.error` is their kebab-case form (`bad-request`, `too-large`, `signed-out`, `account-ended`, …).
- The sync routes share the prelude's codes and meanings: a sync 401 is `signed-out` or `account-ended`, and `account-ended` triggers the shell's K3 removal exactly as on the action call (`account_ended` in `commands.rs` reads the exact string). A test on each sync route asserts the string the shell matches.
- A code that would reuse an existing code with another meaning gets its own kebab-case name. 9o's "500 `tooLarge`" (an answer too large to send) is not the action call's 413 `too-large` (a request too large): it is sent as `answer-too-large`. Each new code is listed in the sync record with its status and meaning.

### §5.1, added after 9h (20 Dec 2026)

- **The digest field.** A 500's digest is `digest` on every desktop route, as phase 8's action call sends it and the page reads it (`fields.digest`, `apps/desktop/src/platform/server-actions.ts`). The designs' `errorDigest` (server.md §3.10, and the sync refusals) is not used on the wire. Lane S renames it in `protocol.ts` and its frozen shape in its next commit, before any route writes it. Nothing has shipped at protocol 2, so this is not a removal.
- **Enum values in requests and answers.** §5.1's kebab-case rule covers the `body.error` codes only. Other values keep the forms phase 8 built. So `MemoryReason` is phase 8's `ProtectionReason`, camelCase (`clearKey`) on the wire, with a desktop-side check that the two stay equal (9s or 9y).
- **The certification account's `tablesDigest`** (server.md §11.4: a window tag on the digest, which the client cannot derive from K3's state). This is settled when 9m builds the fast path, and stated in its report. Until then the client's `tablesDigestOf` stays as 9s built it.

## §5.2 The request allowlist

- Phase 9's sync record amends ADR 0030's allowlist statement ("`server_request` allows only `POST /api/desktop/actions/run`") and ADR 0002's "one-entry request allowlist", each with its own "Amended by" line, as built: method and path, with the copy-only kinds in `COPY_ONLY_ROUTES`.
- 9aa adds the entries in `server.rs` (whose comment already says "Phase 9 adds its sync paths here, in its record") with a test per entry, and the native check's refusal rows keep holding every path outside the list.

## §5.3 The clock offset and ADR 0031's test-hook rule

- No page-reachable command, and no capability for it. The offset is a test hook of the kind ADR 0031 records: the harness sets it from outside the page, through `webdriverArgs` (a launch argument) under the WebDriver-only Cargo feature (`native-check-cuts`, or a sibling feature with the same rule), as phase 8's hook does. A check that needs another offset relaunches.
- If the plan's checks cannot be met that way, 9ab stops and reports before building any command.
- D2's check package carries the feature, as it carries phase 8's hook (RV-F2-R2). That is accepted and recorded in the sync record: the check package is signed with a throwaway certificate trusted only on the runner and never ships. The release build never carries it, and the release scan and its tests hold that.

### §5.3, added after 9ab's wiring (20 Dec 2026)

9ab's wiring (lane N: 8d7a459, recorded in 1002fc8; Windows run 50671059631 passed) stopped before the clock offset, as §5.3 asked, and showed that an offset set once per launch cannot serve SY14:
- a constant offset moves both ends of every age by the same amount;
- the connection state lives in the process, so a relaunch starts at `never`;
- SY14's cases need time to pass after an applied pull in the same process (PLAN-phase9.md :1238, "advanced in steps"), and so does the plan's cargo test ("an advance moves both clocks and recomputes the grace timer").

The answer is 9ab's option (b): the offset changes while the app runs, through a channel the page cannot reach.
- **Still ADR 0031's kind of hook.** No command, no capability, nothing the page can reach. It is compiled only under `native-check-cuts`, phase 8's WebDriver-only feature, which both WebDriver builds and D2's check package carry and the release build never does. No new feature, so the builds, clippy's runs and the release scan's feature checks stay as they are.
- **The channel: a file only the harness writes,** named by a variable in the launch's environment, as phase 8's cut switch reads `UNIIVERSE_CUT_AFTER` from the process's environment. Without the variable nothing of the hook runs: no thread, and the offset is 0.
  - The file holds one line, `<step> <offset in ms>`: a step counter and the total offset since launch, never a difference, so reading the same line twice changes nothing. These change nothing either: a step not above the last one applied, a malformed line, an offset below the last one, a missing or unreadable file.
  - A thread, started only when the variable is set, reads the file at a short fixed interval (100 ms). On a new step it moves both connection clocks to the new total and recomputes the grace timer at once. Then it writes the step's number to an acknowledgement file beside it, by writing a temporary file and renaming it.
  - The harness writes each step the same way (temporary file, then rename). It waits, with a time limit, for that step's acknowledgement, and only then moves the page clock by the same amount. So one advance still moves both halves, in the plan's order. "A check that needs another offset relaunches" no longer applies.
- **Tests:**
  - the plan's cargo test stands: an advance moves both clocks and recomputes the grace timer;
  - the channel's cargo tests: a new step is applied once and acknowledged; each change-nothing case above is ignored; no thread starts without the variable;
  - `native-check-clock.mjs` and its Chromium test stay as planned, writing steps instead of calling a command;
  - `webdriver-build.test.ts` holds that the WebDriver configuration grants no new command or permission.
- **The release scan:** check (d) as planned (the page clock's global name joins `TEST_MARKERS`). Check (k)'s `--binary` finds none of the hook's names, the variable's at least, in a release shell built without the WebDriver configuration.
- **What this replaces in the plan:** PLAN-phase9.md :399's "the capability for its command", and :1183–1186's command, registration, permission and capability. 9ad's sync record describes the hook as built: ADR 0031's kind, carried by D2's check package, which is signed with a throwaway certificate trusted only on the runner and never ships.
- **Option (d), dropping SY14's clock cases in WebView2, is not taken.** The 10-minute read-only grace is the owner's requirement (ADR 0022, confirmed on 19 Dec 2026), and Windows comes first. The real-time timer itself stays covered by cargo tests with injected clocks, as the plan's residual records.
- **9ab's reading of §5.3 was right.** "Before building any command" meant the offset's command; `connection_state` is the plan's wiring and stays.
- **Who builds it, and when:** lane N, as the part `9ab-clock`, in a lane-N-only run after wave 01's RV-N has settled, and before 9ac needs it in wave 5. RV-N reviews its diff.

## §5.4 The write permit, and ADR 0032

ADR 0032 is accepted at phase 8's close (the closing records after #411, 20 Dec 2026), so the sync record amends an accepted record in the usual way. X8's 45 s permit stays within ADR 0032's 60 s.

## §6.1 X8's and X10's shell halves

- Lane N owns them, in 9aa: `session_status({write: true})` with `write: {ok, ageMs}` (X8), and `serverTime` in the status (X10), each with its Rust tests and its `native.ts` types. N alone edits `src-tauri` and `native.ts`.
- Lane D builds 9y and 9u against a stand-in shell with that interface, and wires the real one once N's 9aa is on the phase branch, merging it forward first.

## §6.2 PostgreSQL 17 and the dispatched budget

- No new dispatch input in wave "01". The local server's checks already run on the runner's PostgreSQL 17 in `local_server` dispatches; phase 9's sync checks join them there.
- 9a reads phase 8's exit dispatch (run 50624844559) for the Windows job's time. If a `local_server` dispatch's Windows job is within 15 minutes of its 100-minute limit, 9a raises that limit for dispatched runs only (an expression on the dispatch inputs; pull requests keep 100), within GitHub's maximum, with `actionlint`, and records both budgets in its commit message and report, for the pull request's ledger (K7). `TESTING.md` §5 and `PLAN.md` §8's row (:572) are hot documents, written once in 9ad (§0). It adds no job, matrix or schedule.

## §6.3 The prototype's importers

Each rewriting sub-step keeps every importer of the prototype's sync modules compiling, `memory-prototype.ts` among them (the test flavor compiles it), held by the desktop's typecheck and unit tests. The `memory_prototype` dispatch (a 180-minute job) is not run for that.

## §6.4 `PLAN.md` §8's rows that phase 8 added for phase 9

- :557, a Disk start's later start misses its targets (5,285 ms median warm against 1.5 s): 9r finds where the time goes, and measures the start again with its pull; 9u's start gate is measured with it.
- :558, how the release build makes a Memory start's copy (initdb or the image): 9z decides, measured on the runner, and records it.
- :560, P, the members' pictures' bytes (N computed with 2 MB until measured): 9r.
- :561, the hour in the built Memory mode, and with the copy on disk: 9z for Memory and 9r for the copy on disk.
- :572, the Windows job's time with `local_server`: 9a (above, §6.2).
- :581, a focus refresh reloads the page only when the snapshot changed, and facts that change alone wait for the next start: 9w (the session in answers), as the facts then come with each answer.
- 9ad closes each row it settles, or carries it, with its reason.

## §6.5 The demo image and 0078's triggers

9j checks phase 7's demo image builder against 0078: the image is built with the triggers in place and the copy flag set as the server sets it, with a test that fails if the builder's schema and `drizzle/`'s differ after 0078.

## §6.6 Clippy with phase 8's feature

Beside §0's runs, any lane that touches code under `native-check-cuts` also runs `cargo clippy --all-targets --features native-check-cuts -- -D warnings`, on the host and for `x86_64-pc-windows-gnu`.

## §6.7 Participant names in cached games (added after 9b, 21 Dec 2026)

9b's report (lane K, 196d53d) left one question open, which catalogue-privacy's P3 raises: a cached game's `participants[].name` (`match_details`, and `match_timelines`' participants) is sent as stored. Must a hidden member's name there be blanked?

**No. The device holds what the website shows for a game the viewer may open:**
- In `src/server/players/game-audience.ts`, "hidden" means a named member whose rank is left out for this viewer. Their name is shown; only the rank is not (`hidden`, :41–42).
- Everyone else is named by the Riot ID their own game recorded (`participants[].name`, "Name#TAG"), never by their linked account's (`src/server/players/riot-names.ts`, `knownRiotIds`, :30, and its rules at :7–19). For a linked account the viewer may not read, its rule 2 also skips the newer name that the account's other stored games recorded.
- A cached game reaches the device only through the page's own permission check (catalogue-privacy §3.6). Erasure has already redacted an erased player in the stored record (`erasure.ts`, `redactParticipants`, :620–628).

**What stays private, and what 9g's scan (P3) checks.**
- A linked account's own Riot ID (`riot_accounts`' `game_name` and `tag_line`, which the account sync keeps current) never reaches a viewer's copy outside D ∪ self ∪ CA.
- The scan's fixture gives such an account a current Riot ID that differs from the names its games recorded, as a renamed account's does. A leaked linked Riot ID is then told apart from a game's own record.
- A game-recorded name in a cached game the viewer may open is not a finding.

**For phase 10's page rows.** The cached games' pages run `knownRiotIds` over the copy. Two facts bear on rule 2's exclusion:
- the copy holds only games the viewer may open, each of whose recorded names the website shows in that game;
- the copy holds a linked account outside the viewer's rights only by its stand-in, never as a `riot_accounts` row.

So a newer name taken from another cached game was the viewer's to see in its own game. Phase 10 still states this when it builds those pages, and RV-P (the privacy panel) checks this answer against the code, because it is a privacy matter.

K's proposed PLAN.md §8 row ("whether a hidden member's name there must be blanked is open") is settled by this answer, and 9ad records it.

## Records

Phase 9's decision records start at ADR 0033.
