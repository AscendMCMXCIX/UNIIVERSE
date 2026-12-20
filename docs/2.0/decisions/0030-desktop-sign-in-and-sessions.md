# ADR 0030: desktop sign-in and sessions

- **Status:** Accepted, 19 Dec 2026 (phase 8), as built at `55b5b82`, the phase branch's head when this was written. RV-E checks it against the code before phase 8 merges. It implements the owner's D1 (24 hours, [ADR 0019](0019-decisions-under-delegation.md)) and D4 item 5 under [ADR 0021](0021-owner-decisions-11-december.md), and builds [ADR 0022](0022-connectivity-required.md)'s start rule without amending it. It amends [ADR 0002](0002-desktop-shell.md), [ADR 0006](0006-desktop-auth.md), [ADR 0012](0012-desktop-action-call.md), [ADR 0013](0013-platform-differences.md), [ADR 0014](0014-desktop-images.md) and [ADR 0016](0016-window-and-shell.md), which say so at the top. How far an ended account's removal reaches is the owner's question P8-R (`DECISION_REGISTER.md`): its three parts are built as recommended, and a record written after the owner's answer states them.
- **Risk:** high under [ADR 0020](0020-risk-scaled-review-and-merge-approval.md): authentication, sessions and a migration. Its reviews, RV-S1, RV-S2, RV-S3 (four skeptics), RV-N1 and RV-N2, are settled, each fix with a test that failed first (pull request #411's ledger).

## Context

ADR 0006 chose device sessions whose token stays in the operating system's store. The owner chose 24 hours (D1) and D4's additions, among them item 5: a disabled or deleted account's copy is deleted at the PC's next contact. Phase 7 left the shell calling `/api/desktop/session` with nothing behind it, the action call accepting any session's token, and the sign-in form calling an action the desktop does not run (`PLAN.md` §8). ADR 0022 requires that no start shows member data before the server has answered.

## Decision

### The server

- **Tokens.** A desktop token is `d1.` and 43 base64url characters (256 bits); a web token stays `s1.`. Only a token's SHA-256 is stored, in `sessions`, whose new nullable `client` column marks a desktop row. A lookup reads only its own kind, so neither is ever accepted as the other. Desktop sessions resolve in request scope only, never inside React's `cache()` or `unstable_cache`. A desktop row's user agent is rebuilt as `UNIIVERSE-Desktop/<version>`.
- **Migration 0077** is additive, its hash frozen, with a lock wait of 2 s, and is never dropped by hand: `sessions.client`, the table `ended_desktop_sessions`, and the certification account's column, constraint, index and table (below), with Row Level Security and the grants block.
- **Three endpoints**, each answering JSON with `no-store` and `Pragma`, reading and setting no cookie, with no CORS header:
  - `POST /api/desktop/session` signs in through the web's own core, moved unchanged into one module the website also runs: the throttle claimed before the password is checked, the stand-in hash, the 400 ms floor, one sentence for every account that cannot sign in. It opens the session in one locked transaction, so a change of the account that races it refuses it or ends it. Its 200 carries the token (the only time it is sent), `session` (exactly `sessionFromUser`), `facts` (phase 7's four, and `changeLogRetentionDays`), and `serverTime` and `expiresAt` in milliseconds. It refuses with 400, 401 `credentials`, 403 `browser`, 413, 415, 429 `throttled` with `Retry-After`, or 503.
  - `GET` refreshes the snapshot and never extends the session.
  - `POST /api/desktop/session/end` answers 200 for any desktop bearer, whether or not a session matched, and reads no body.

  Refusal codes are only ever added to.
- **Browsers are refused** on every `/api/desktop/` path: a request with `Origin` or `Sec-Fetch-Site` gets 403, in the proxy and in the prelude.
- **The prelude** (`runDesktopSessionCall`) refuses by default: without a desktop bearer, 401; a server that cannot answer (no production setup, locked mode, a failing database), 503; a session that has ended, 401 `signed-out` or `account-ended`; the certification account, 403 `certification`, unless the endpoint allows it. The minimum version's 426 comes first (ADR 0018).
- **`account-ended` is the one answer that means "delete".** The refresh and the action call give it only to a desktop token whose own account was deactivated, deleted or erased since, or reactivated with a new temporary password, and to the certification account's token once its window has ended. Every desktop row the server deletes, except by that PC's own `/session/end`, leaves a note in `ended_desktop_sessions`, in the same statement: the token's hash, the end of its 24 hours (the latest a PC's hidden time can start), and the account's id until the account is deleted or reactivated with a new temporary password. The answer joins `users`, so an active account's tokens get `signed-out`, noted or not, and a plain reactivation withdraws the answer. No sign-in answer changes.
- **What is kept, and for how long.** A session's own row is deleted 7 days after it ends (`ENDED_SESSION_KEEP_MS`). The daily housekeeping notes the desktop rows it deletes, and deletes a note once its end is older than the hidden bound, the smaller of `HIDDEN_COPY_MAX_DAYS` and the change log's retention: 30 days (`ENDED_NOTE_KEEP_MS`; P8-R part 1, as recommended).
- **Shared with the website.** The password change takes the same attempt budget as sign-in. An account's end locks the account's row `FOR NO KEY UPDATE` before it deletes, so no revocation deadlocks with it (RV-S3-C2), and `setAccountActive` is one transaction. Logs redact `[sd]1.` tokens anywhere in a value, in linear time, and carry no values. The admin texts on deactivation, reactivation and the privacy requests page say what the desktop removes.

### The PC

- **Where the session lives.** In Windows Credential Manager, with Local persistence: the record, `desktop-session:<identifier>@<host[:port]>.UNIIVERSE`, and beside it the pending end, `desktop-session-end:<identifier>@<host[:port]>.UNIIVERSE`, which holds at most four tokens still to end on the server. Phase 7's name never shipped, so nothing is migrated. The token never reaches the page, a log or an error.
- **One credential thread** reads, compares and writes both entries, so an answer for an older token never ends a newer session. Only `account-ended` deletes a token, and only the token that was sent.
- **The clock.** A session ends at its expiry, the lifetime the server granted counted on the device's clock (at most 24 hours and 5 minutes), which a refresh never moves later; or as soon as the clock reads more than 5 minutes before what the record has seen. Neither waits for the server.
- **An ended record** keeps no snapshot, no facts and no member text. It keeps its last token, unless `account-ended` ended it, for as long as the record lasts (P8-R part 1, as recommended), and sends it to the refresh (the end check): at each start, after a refused sign-in (at most once a minute) and when the window gains focus (at most once an hour). Only an `account-ended` answer acts. The record is deleted at the start once it has been hidden for the hidden bound, the smaller of the server's retention and `HIDDEN_COPY_MAX_DAYS` (30 days, D4 #4: [ADR 0031](0031-one-web-folder-per-member-session.md)).
- **On `account-ended`** the PC removes that member's data as sign-out does (ADR 0031): a new folder with no owner, the token taken without an end sent (the server holds no session to end), the members' pictures out, and a restart, after which the old folder is removed. The next start says that an earlier session's data was removed, not why. If the folder in use has no owner, only the record is taken, and the app does not restart. A refused sign-in deletes nothing (P8-R part 3, as recommended): it starts the end check.
- **Sign-in** carries an attempt id and runs one at a time; a repeat of the same attempt makes no second request. A pending end is sent before it, within its own limit.
- **`server_request`** allows only `POST /api/desktop/actions/run`. The session's own routes, other methods, a query and a trailing slash are refused before anything is sent. The update check is bound to the session's generation.
- **The network.** reqwest's `system-proxy` feature is declared, never used for a loopback origin, with no PAC or WPAD. Every request has a time limit: 60 s, an action 310 s, a picture 30 s, the branding 120 s.
- **Sign-out never waits on the network.** The shell lets the session go first, moving its token to the pending end, and answers; the end reaches the server from the next process (with ADR 0031's restart).
- **The page.** The sign-in form's `loginAction` runs on the device (`NATIVE_ON_DESKTOP`), through `sign_in`, with one attempt id per submit. The router's gate lets a signed-out start open only `/login` and `/privacy`: `/` goes to `/login`, which shows the installation name, UNIIVERSE (Q2). Sign-out is reached from the start's screens ("Sign out on this PC"); the account menu's sign-out is phase 8's 8u, not built at `55b5b82`.
- **ADR 0022's start, built here.** The shell sends the session check as the app starts. The window shows the frame, its outline chosen from a stored route pattern with no ids. The start's rows 10 to 14 wait for the check's 200 and decide from the fresh answer. Without an answer the start shows `connectionNeeded`, with no member data, automatic retries and Sign out on this PC.
- **Members' pictures stay per session**, a new folder for each token, fetched only with the live token. Pictures are fetched again after each sign-in, a cost for phase 13.

### The certification account (ADR 0021's D2, as built)

- **One `users` row marked `certification`** (0077). A constraint keeps it a plain member with no rights of its own, no profile, preset, group or temporary password, and no `password_hash`; a unique index keeps it alone. Its rights and session are fixed in code: the four views, never an administrator.
- **Its password is a window's.** `certification_windows` holds one row at most: the hash of a password made for that window (20 characters from a 32-character alphabet without look-alikes, in four groups joined by dashes: 100 bits), opened for 7 days by the database's clock and extended 7 days at a time to 21 at most, which a check constraint holds. Between windows the account is inactive and has no password.
- **It signs in on the desktop alone**, only against an open window's hash; the website treats it as an inactive account. Every desktop route refuses its session (403 `certification`) unless it allows it: the refresh does; the action call refuses every action; the picture routes refuse it; nothing of it makes a Riot request. Once its window has ended, its tokens are told `account-ended`, before the housekeeping closes the window. Its sync scope is empty until phase 9 builds its projection.
- **The Owner alone** creates it, switches it on (the password shown once, inside the notes for Partner Center), extends the window and switches it off, from the website's panel in Admin → People; the actions are `NOT_ON_DESKTOP`. Switching on clears the account's id from its old notes, so a PC still holding an earlier window's session is told `account-ended`. The daily housekeeping closes an ended window. Each change is recorded in the activity log in its own transaction, never with the password. `docs/2.0/CERTIFICATION.md` holds the account as built, the Owner's checklist and the notes for certification.
- **The exception to SYNC.md:10's rule.** `SYNC.md`:10 says that a copy holds exactly what its viewer may see on the web, and no more. This account has no web view: the website refuses it. Its copy is narrower than any web view: labels in place of names, no pictures, no times of day, no League Points, exact win and loss counts or mastery points, and nothing of other players but the lane opponent's champion (phase 9 builds it). What labelled real data still allows is the owner's question P8-C.

### What it amends

- **ADR 0002:** the commands' argument shapes (an attempt id on sign-in), new error kinds (`invalid`, `dataFolder`, `sessionChanged`, `storage`, `restarting`), the one-entry request allowlist and the instance lock's gate on identity changes. No new command.
- **ADR 0006:** how it is built, above. Its refused-account clause (Decision, "After expiry": the copy is deleted first "if the server refuses the account") is built through the PC's own session, as `account-ended`. A refused sign-in deletes nothing, pending P8-R part 3.
- **ADR 0012:** sign-in goes through the native side, and its attempt id closes the sign-in's half of a command sent twice. The action call's call id stays with phase 12.
- **ADR 0013:** `NATIVE_ON_DESKTOP`, a third list beside the catalogue and `NOT_ON_DESKTOP`, for an action that runs on the device; and Q2's branch, signed-out `/` to `/login`.
- **ADR 0014:** members' pictures are fetched only with the live token; the trash is emptied by the next process (ADR 0031).
- **ADR 0016:** the website's server routes (`/api` and below) are never loaded as a document on the app's origin: the shell refuses the navigation, and on Windows answers such a request with 403. General autofill is off. ADR 0022's frame is built. Whether the window's show rule meets the frame's target of 1 s median on Windows is to be measured (8w); if it misses, the window shows at the frame's first paint, and this record will state that amendment.

### What it cannot reach (K3)

- a plain reactivation before the PC's next contact (P8-R part 2, as recommended);
- a desktop below the server's minimum version, until it updates;
- changes made outside the app's code, such as a deactivation or a deletion in SQL, until the PC's ended session is noted. Such a change deletes no row through the app, so it writes no note, and the PC is told `signed-out`. A revocation's note (a password change, say) or, about a week after the session's 24 hours end, the daily housekeeping's (`deleteEndedSessions` deletes the row and notes it with the account's id) ends that: from then, while the note lasts, the PC's end check is told `account-ended`. A deletion in SQL before any note takes the account's rows with it unnoted (the foreign key's cascade), as `DELETE FROM sessions WHERE client = 'desktop'` (D8) does: those PCs are never told. (Corrected on 20 Dec 2026, RV-X-B6: this item said such a change is never reached; tests/db's `ended-desktop-sessions` holds both parts.)
- a PC whose next contact comes after the note has gone (30 days): its copy goes by D4 #4 or at another member's sign-in.

## Alternatives rejected

- ISO time strings in the answers: milliseconds need no parsing on either side.
- A refresh through `server_request`: the page would hold a route that reads the session.
- A separate Windows job for these checks: they are steps of the existing one, run by hand.
- An `accountRefused` sign-in answer before the owner answers P8-R part 3: it lets anyone who can reach the endpoint confirm a deactivated account's password.
- A sign-out that waits on the network.
- Deleting on any 401 but `account-ended`: an expiry only hides the copy (D4).
- Keeping a deactivated account's rows in `sessions`, so that its tokens could be told: a deactivation must end every session.
- Noting only at an account's end: a revocation first (a lost device's usual first step) would hide the PC from it.

## Consequences

- Deactivating an account now removes the desktop's data from the member's PCs at their next contact, even if the account is reactivated later with a new temporary password. A plain reactivation stops it on the PCs not yet reached. The admin texts say so, and Q1a is to.
- For each desktop session that ends without a sign-out, the server keeps its token's hash, its account and when its 24 hours end, for 30 days after that, and the PC keeps its last token as long as the hidden copy, only to ask. On the Store route an uninstall leaves that token in Credential Manager, where it can ask until its note goes (a phase 16 row). Q1a states both.
- A desktop that was offline at its account's end learns it at its next start with a connection, before anything shows (ADR 0022).
- Members' pictures are fetched again after each sign-in.

## Evidence

At `55b5b82` unless said otherwise. The levels are `PLAN.md` §1's.

- **Tested locally** (the Linux development container): `pnpm verify` (270 files; 2,453 passed, 1 skipped, at `93ab153`); `tests/db` on PostgreSQL 16, 157 files and 1,333 tests at `93ab153`, among them one test for each row of the revocation table, which a fault check of 8 planted faults failed (`tests/db/desktop-revocation.test.ts`); RV-S3's fixes on PostgreSQL 16 and PGlite (`3fa312b`); the shell's `cargo test`, clippy and `cargo fmt --check`.
- **Tested in an isolated environment** (D7's local harness: `next start` of the production build on the Windows runner's PostgreSQL 17): the server check SC1 to SC17, the certification account's SC15 to SC17 among them, 60 of 60 (run 50546160029, at lane H's `6178360`).
- **Tested on Windows:** the credential thread and the pending end against the real Credential Manager, W1 to W9 (run 48900248620); RV-N2's fixes, 365 tests of `cargo test` (run 50499189810); the proxy's registry tests, 2 of 2, with Windows' settings put back (run 50478826253); the server routes' refusal (run 50485461289); the signed-out start, N1 (run 50474341855); the form's sign-in in the release shell, N2 (run 50484479324); the session ending and refreshed while the app is open, N5 and N6 (run 50496222566); local mode A's LM6, LM7, LM8, LM10, LM11 and LM18 as Disk starts, 9 of 9, before 8p (run 50523062484, at `334e5e1`), and with 8p all but LM18's sign-out (runs 50537823650 and 50546160029); local mode B's sign-out, member switch and ended account rows, LM13 to LM17 and LM21 to LM21c, 9 of 9 (run 50521518810); the certification account through the form, LM22, in local mode B's 10 of 10 (run 50546160029); D4 #4's hidden bound (run 50535264170).
- **Not yet:** LM1 to LM5, LM9, LM12 and LM20, written in 8w (lane H); the account menu's sign-out and LM18's last part, which wait for 8u; the window's show time (8w); the ready pull request's CI. Nothing of it is deployed: the endpoints and 0077 reach production with D8.
