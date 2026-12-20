# ADR 0017: the local copy's lifecycle

- **Status:** Accepted, 11 Dec 2026 (phase 7). It amends [ADR 0004](0004-local-database.md), which says so at the top. It builds on ADR 0013's start report, and follows [ADR 0022](0022-connectivity-required.md): the copy is a cache for speed, and the desktop requires the internet.
- **Amended by [ADR 0024](0024-control-check-on-disk-and-repairs-counted.md)**, 11 Dec 2026, after phase 7's exit check. The control check makes its database on disk, in a directory of its own, opens it again and checks it, then removes it: a database made in memory passed where the copy could not be made or opened, and the good copy was deleted. A control check that fails stops the start for what it met, a full disk included, always with the copy kept. The daily limit counts every replacement, the member's Repairs included, and the limit's screen says so without blaming damage.
- **Amended by [ADR 0031](0031-one-web-folder-per-member-session.md)**, 19 Dec 2026 (phase 8): a session's end removes the member's whole web folder, the copy with it, and `deleteCopy` is left to repairing damage. The seal names the account its copy holds data for, and a copy sealed for another account, or for none, is refused and never deleted.
- **Risk:** medium under [ADR 0020](0020-risk-scaled-review-and-merge-approval.md): it deletes and recreates the copy and changes the shared migrator, but the copy holds nothing the server lacks. One independent review of each half, with a fix round.
- **Native surface:** unchanged. No command, permission, plugin or Rust behaviour is added (ADR 0002).

## Context

At phase 6's exit a copy that could not be opened or migrated stopped the start with its reason (`db-connect.ts`, ADR 0013), and nothing could recover it. Phase 7 asks for the copy's schema to come from the web's own migrations, for an update to apply the new ones, for an integrity check at every opening, and for a damaged copy to be replaced. The copy lives in WebView2's origin-private file system (OPFS), in PGlite's access-handle pool (ADR 0004), where a crash, a full disk, another process holding a file, or an update cut short can each leave it unusable. Because no change waits on the device (ADR 0022), deleting a copy loses nothing the server does not hold: the next pull fills a new one.

## Decision

**One copy, sealed.** The device keeps one copy: the directory `uniiverse-copy` in OPFS, and beside it, never inside it, a seal, `uniiverse-copy.json` (its format, the copy's id, when and from what it was made, PostgreSQL's major version and the app's version; `apps/desktop/src/platform/copy-files.ts`). The seal is written last, once the worker has made the copy and checked it, and deleted first. A directory without a valid seal is unfinished: it is removed and made again.

**Its schema is the web's embedded migrations.** The shared migrator (`src/server/db/migrator.ts`) applies every pending migration with its ledger rows in one transaction (a savepoint inside a caller's), wherever production's lock is not taken: the copy and the website's PGlite modes. The ledger is read through `to_regclass`, nothing pending opens no transaction, and production's locked path is unchanged. A failed or interrupted upgrade leaves the copy as it was. An applied migration is never edited.

**The ledger against the build's list.** A sealed copy without a ledger is damaged. An unknown tag or a changed hash makes it incompatible: another version's copy, or a downgrade.

**Checks.**
- **At every opening**, about 25 ms: the seal, the ledger, the catalogued tables, and the first page of every table, TOAST table and sequence (PGlite's data checksums are on).
- **The handle watch**: the worker turns the pool's file failures into named ones: a file gone, a file another worker or process holds, a write refused for want of space.
- **The runtime watch**: once the database is ready, every query is watched for storage errors.
- **A 60 s watchdog** while the copy opens, and only then.

**Replacement.** A damaged, incompatible or un-upgradable copy is deleted and made again: empty in the release build, for the first sync to fill; from the demo image in the test flavor.
- Only after a control database at this build's schema has been made in the same start, so a broken build never deletes a good copy.
- At most once per start, and twice a day automatically, counted in a recovery log in local storage (`uniiverse.copy.recovery`).
- Never when the copy is busy (three retries, then "in use"), the disk is full, memory is short, storage cannot be read, the opening hangs, or the control fails.
- A full disk is named, never read as damage.

**The member is told.** The window is already shown ([ADR 0016](0016-window-and-shell.md)). A start screen says what the start is doing after 1.5 s, with a notice at 15 s. Its stop screens offer Try again, Repair (only where there is a copy to repair) and Copy details, and say that the copy "has not been changed" only when the start kept it. A toast follows a replacement or a full disk, and a dialog asks to restart after damage found during use. Repair is the member's own replacement, within the same rules.

**Where the copy is kept.** The start chooses the store once (`copy-store.ts`): the private file system, or memory. In memory nothing on disk or in the recovery log is read, written or deleted. ADR 0021's D4 check comes in there in phase 8: where the PC's encryption cannot be confirmed, the copy is kept in memory for the session.

**Other rules.**
- Each window's database worker has its own election id.
- PGlite is pinned at 0.6.1: the handle watch and the specs rely on its pool's files, so an upgrade runs `copy-lifecycle.spec.ts` again.
- The migration fixtures and `?migrations=` exist only in the test flavor's worker entry ([ADR 0015](0015-release-build.md)).

**Contracts for later phases** (also in `SYNC.md` §14):
- Phase 8: the seal records the account; sign-out and a different member delete the copy through `deleteCopy` after the worker has ended, and fail rather than leave a previous member's copy; an expired session leaves the copy sealed and unopened (hidden, at most 30 days, ADR 0022).
- Phase 9: the sync state stays inside the copy, written in each pull's own transaction, so a replaced or regressed copy never pairs with another copy's cursor; a new copy gets its snapshot behind the first sync's progress; per-table counts are recorded with each sync and compared at idle.
- Phase 13: the check's cost on a 300 MB copy, and whether to add a deep check.
- Phase 16: an update keeps the web view's profile; uninstalling removes the copy with the app's data; a rollback release replaces every copy, so the release checklist estimates that egress.

## What it amends in ADR 0004

ADR 0004 said the copy "keeps PGlite's default durability, so the outbox of pending changes survives a crash". PGlite's default is fsync off (`-F`), and its pool flushes only the WAL, truncations and its own state file. The copy keeps that default: it holds nothing the server lacks, and ADR 0022 retired the outbox, so no change waits on the device. What a crash leaves is found by the opening check where it can be, and replaced.

## Alternatives considered

| Alternative | Why not |
|---|---|
| A second PGlite database as the control, kept beside the copy | The same failure modes (a state checkpoint that truncates and rewrites, fsync off), another WebAssembly heap and about 3,000 more pool files |
| Replacing a copy whenever the opening fails | A busy copy, a full disk or a broken build would delete a good copy, perhaps at every start |
| A deep check (amcheck) at every opening | Seconds on a large copy; an option for phase 13 to measure |
| Migrations applied one by one, each in its own transaction | A failure part-way leaves a copy no build's list describes |
| A build flag for the test migrations | The fixtures would reach the release worker; the test flavor's own worker entry keeps them out, and the scan refuses their marks |

## Consequences

- The start is a little longer: the check, and on a first start making the copy, which is all an empty copy costs. The stage line covers a slow one.
- **Recorded limits:** pages left stale by a power loss, and a truncated heap, are not detected by the opening check (phase 9's counts; phase 13); a pool that grows on a full disk can leave a query waiting (phase 13); a copy held by another worker reads as busy only after about 10 s an attempt, so about 43 s pass before "in use"; Repair needs a copy id, which a stop before any seal was read lacks.
- Automatic replacements, and an update day's resyncs, count against the egress budget (ADR 0009; phase 16's checklist).

## Evidence

In `docs/2.0/PLAN.md` §1's levels.

- **Tested locally (Linux).**
  - The migrator's transactions on PGlite and PostgreSQL 16 (`tests/db/migrate.test.ts`), with 14 mutations caught; the embedded list held equal to `drizzle/`.
  - `tests/db/desktop-local-copy.test.ts`, 59 tests at `eb0693c`, phase 7's exit check (66 since ADR 0024), on real PGlite over real files through the worker's own body: the opening check, the classifier's table, and `openCopy` (the busy retries, nothing deleted for eight kinds of failure, the control before any deletion, the limits, Repair, the seal written last, what each stop says of the copy). `tests/db/sync-protocol.test.ts`: a replaced copy is refilled by the sync.
  - The desktop's unit tests of the lifecycle, the recovery log, the handle and runtime watches and the start screen; 19 of 19 mutations killed on the window's side.
  - `apps/desktop/e2e/copy-lifecycle.spec.ts`: the design's 16 cases on persistent Chromium profiles, with the start screen's screenshots at 768×520 and 1440×900, at scales 1 and 2, and its release subset on the release flavor.
- **Tested on Windows**, on GitHub's windows-2025 runner, in Desktop runs started by hand:
  - the desktop's unit tests (54 files, 750 passed) and its browser specs, `copy-lifecycle.spec.ts`'s 26 tests among them, in Playwright's Chromium on the runner (run 48730525376), not in WebView2; again in phase 7's exit check (run 48780772937 at `eb0693c`): the unit tests, 59 files, 885 passed and 9 skipped, and the specs, `copy-lifecycle.spec.ts`'s 24 passed and 2 skipped by design (cases 6 and 13 run on the release build alone);
  - in WebView2, the release start made and opened `uniiverse-copy` in OPFS (runs 48730525376, 48732944342 and 48780772937), and did so inside the MSIX package (runs 48732136431 and 48780772937); the test shell started on its own disk store (runs 48732944342 and 48780772937).
- **Not yet in WebView2:** damage, replacement and Repair; which error names a file held by Defender, the indexer or another process gives; a real full disk; removing about 4,000 pool files on NTFS; the timings (the check, the watchdog's margin on a slow disk); whether `persist()` is granted; the start screen at 125–200% scaling. A power loss can be tested on real hardware only.

## Review

One independent review of steps 1–4 found two gaps in the lane's own tests (a failed seal's close, and one of the watch's two paths), fixed with tests in `8695755`; the production code was right. The review of the window's side found that the stop screens said the copy "has not been changed" after a start that had deleted it, or on a first start; fixed in `3359c7b`, with tests that failed first.
