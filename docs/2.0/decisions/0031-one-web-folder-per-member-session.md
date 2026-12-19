# ADR 0031: one WebView2 data folder per member session, and D4's additions as built

- **Status:** Accepted, 19 Dec 2026 (phase 8), as built at `55b5b82`, the phase branch's head when this was written. It builds [ADR 0019](0019-decisions-under-delegation.md)'s D4 additions, which the owner accepted with protection before download ([ADR 0021](0021-owner-decisions-11-december.md)), and keeps every one of them. It amends [ADR 0016](0016-window-and-shell.md), [ADR 0017](0017-local-copy-lifecycle.md), [ADR 0014](0014-desktop-images.md) and one sentence of ADR 0019's D4, which say so at the top.
- **Not settled at `55b5b82`:** its two high-risk reviews. RV-F1 (destructive operations) found that a start which misreads the credential record can leave a live session beside a folder its member does not own, where the session then runs (RV-F1-1). Lane F's fix blocks such a session at its status and passed on Windows (run 50548264430), but is not merged. RV-F2 (crash safety) is in review. RV-E checks this record against both outcomes before phase 8 merges.
- **Risk:** high under [ADR 0020](0020-risk-scaled-review-and-merge-approval.md): it deletes members' data on their PCs.

## Context

D4 requires that sign-out leave nothing of the member on the PC: the copy, WebView2's storage and the members' pictures. WebView2 keeps a profile's data in files that only deleting the whole folder removes: IndexedDB, local and session storage, cookies, History, `Web Data`, and LevelDB logs not yet compacted. A running WebView2 holds those files open, so a process cannot delete its own folder. ADR 0006 adds that another member's sign-in deletes the copy first.

## Decision

- **One folder per member session.** Each session's web view runs in its own folder, `webview\<16 hexadecimal characters>` under the app's local data folder. `web-folder.json` names the folder in use, for which server, and its owner tag: a hash of the account's id, never the id, a name or a token. After an `account-ended` removal ([ADR 0030](0030-desktop-sign-in-and-sessions.md)) it also holds a notice, until the next sign-in.
- **One owner for life (F1).** The owner is set once: when a sign-in claims a fresh folder, or when a Memory start makes a new folder for the member it continues ([ADR 0032](0032-encryption-gate-and-memory-only-mode.md)). Any other change of owner, to none included, makes a new folder. So a folder with no owner has never held a member's session; RV-F1-1 is the one case found where that failed.
- **The start decides before the window exists** (`plan_start`, `src-tauri/src/web_folder.rs`). Without the instance lock, or with a newer build's state, it writes and deletes nothing. Otherwise it reads the state file and the credential record and takes one of ten rows:
  - in Disk mode it keeps the folder when the record is its owner's, when neither has one, and when the record cannot be read;
  - it makes a new folder with no owner when the record is another member's, when an owned folder has no record, and when the state is missing, damaged or another server's;
  - it ends a record that cannot continue there;
  - it takes the members' pictures out wherever a member's data must go;
  - in Memory mode it always makes a new folder, for the same owner when the record continues.

  Every other folder in `webview`, and every top-level entry the app does not write, is then swept in the background: by names read from the folder, never following a link or a junction, and tried again for about two minutes. What is left goes at the next start.
- **The folder is checked.** Through `ICoreWebView2Environment7::UserDataFolder`, the shell checks that WebView2 really uses the chosen folder, waiting at most 5 s for the answer. Otherwise sign-in answers `dataFolder` and sends nothing, and a start with a stored session stops, offering Sign out on this PC.
- **Identity changes restart the app.** Sign-out, another member's sign-in and an `account-ended` removal write the new state (a new folder) before they change the record, so a cut at any point lands on a start row that finishes the change. The app restarts 100 ms after the reply, and the next process's sweep deletes the old folder, which no process holds any more. The same member signing in again keeps the folder, and a sign-in into a folder with no owner claims it without a restart.

### D4's additions as built

The code and its tests number phase 8's items D4 #1 to #5: #1 to #3 are additions 1 to 3, #4 is addition 6 and #5 is addition 8.

- **1, encryption first.** In Disk mode the advice on device encryption shows before the first copy in each folder. Its marker lives in that folder, so it goes with the member. In Memory mode the start shows one line instead (ADR 0032). The texts are one module of the app, and `docs/2.0/INSTALL.md` carries the same, which a test holds equal.
- **2, autofill.** General autofill is off on the window. Password autosave stays at WebView2's default, off ("ICoreWebView2Settings4", Microsoft Learn, updated 2026-11-22, read 11 Dec 2026), and nothing in the app turns it on.
- **3, scope.** `players.notes` is left out of the copy, and the copy's writer never stores a column the catalogue leaves out. The usernames stay phase 9's.
- **4, sign-out.** It never waits on the network, and it removes the member's whole folder instead of clearing WebView2's data inside it. In order: a new folder with no owner; the token to the pending end, which the next process sends (ADR 0030); the members' pictures out; the restart, after which the sweep deletes the old folder. Pending changes are phase 12's.
- **5, a disabled or deleted account.** Built as `account-ended` (ADR 0030): it takes the member's whole folder, as sign-out does.
- **6, long-hidden copies.** An ended record is deleted at the start once it has been hidden for the smaller of the server's retention (`changeLogRetentionDays`, 30 by default, equal to `CHANGE_LOG_RETENTION_DAYS`) and `HIDDEN_COPY_MAX_DAYS` (30, [ADR 0022](0022-connectivity-required.md), decision 5). Moving the clock back never lengthens that time. The same start then condemns the member's folder before the window exists.
- **7, uninstall.** Phase 16's, unchanged.
- **8, the Windows test.** LM17, with a control that finds the markers before the sign-out, and a calibration run that must fail its `Web Data` part.

### What it amends

- **ADR 0016:** the window's data directory is the folder the start chose before the window's builder ran. The app restarts at sign-out, at a member switch and at an `account-ended` removal.
- **ADR 0017:** a session's end removes the member's whole web folder, the copy with it, and the page's own deletion (`deleteCopy`) is left to repairing damage. The seal names the account its copy holds data for. A copy sealed for another account, or for none, is refused and never deleted: the start stops with Sign out on this PC.
- **ADR 0014:** members' pictures go out at start rows 5, 7, 9 and 10, and at Memory starts in rows 3, 4, 6 and 8. A sign-out or a switch moves them into the image cache's trash before the restart. If the restart cuts short the emptying of the trash, the next process empties it when its image store first opens.
- **ADR 0019, D4:** "A narrowing, a disabled account and a long-hidden copy reach only the copy" no longer holds for the last two. As built, they take the member's whole folder and the pictures, as sign-out does. A narrowing and an erasure still reach only the copy (phase 9).

## Alternatives rejected

- Clearing storage in place: it leaves LevelDB logs, `Web Data` and History.
- Tauri's `clear_all_browsing_data`: it returns before the clearing is done.
- A second window in the same process: the browser process holds the old folder.
- Deleting the folder before the restart: the running WebView2 holds its files.
- A 7-day default for the hidden bound: the change log's retention bounds it.
- A notice marker for the whole PC: a folder's own marker goes with its member.

## Consequences

- Sign-out and a member switch restart the app, and members' pictures are fetched again after each sign-in.
- A sign-out also removes what the website's pages keep in the browser's own storage, such as recently picked champions and favourites (Q1a).
- Windows may hold a file of the old folder for a moment (Defender, the indexer), so a folder can outlive its sweep until the next start.

## Evidence

At `55b5b82` unless said otherwise; the levels are `PLAN.md` §1's.

- **Tested locally:** the start's table, the state file, the owner tags and the sweep in `cargo test` (`src/web_folder.rs`, `tests/commands.rs`); the page's start decision and the seal in the desktop's unit tests.
- **Tested on Windows**, on the runner with Defender's real-time protection off:
  - the folder core (8n): run 48915711750;
  - the folder check, N14, and LM19 in local mode A: run 50491256595;
  - the identity changes in local mode B, 9 of 9: run 50521518810. They are LM13 to LM17 and LM21 to LM21c. LM15 cut ten sign-outs at random points. LM17 read `Web Data` and `Login Data` and found no autofill row with the username and no login, and no marker after the sign-out;
  - LM17's calibration, with general autofill on, failed its `Web Data` part as it must: run 50513833555, a throwaway commit never merged;
  - addition 6's bound, `tests/commands.rs` on Credential Manager: run 50535264170;
  - the notice before the first copy of a Disk start, LM27: run 50546667108.
- **Not yet:**
  - LM9, the same member's sign-in keeping the folder, which 8w writes (lane H);
  - the account menu's sign-out (8u);
  - the picture parts of LM13 and LM17: local mode keeps no member's picture yet, so they check nothing (`PLAN.md` §8);
  - real hardware, Defender on, a standard user: phase 18.
