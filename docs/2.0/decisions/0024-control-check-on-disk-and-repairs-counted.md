# ADR 0024: the control check makes a copy on disk and opens it again, and a Repair counts toward the daily limit

- **Status:** Accepted, 11 Dec 2026 (phase 7, the fix stage after its exit check). It amends [ADR 0017](0017-local-copy-lifecycle.md), which says so at the top.
- **Risk:** high under [ADR 0020](0020-risk-scaled-review-and-merge-approval.md): data integrity. A good copy must never be deleted because this build cannot open it.
- **Settles** two findings of phase 7's exit review: M1-LC-1, a control check that could pass where the copy could not be made or opened, and M1-LC-2, a limit that counts the member's Repairs while ADR 0017, the recovery log and the limit's screen said otherwise.

## Context

**The control check proved too little.** ADR 0017 deletes a copy "only after a control database at this build's schema has been made in the same start, so a broken build never deletes a good copy". The control database was made in memory (`new PGlite()`), while the copy lives on the private file system, through PGlite's access-handle pool and the handle watch. A build or a web view in which PGlite starts in memory but not on disk passed the check. The copy's opening then failed with "PGlite failed to initialize properly", which the classifier reads at the open stage as damage, so the start deleted the good copy, and the new copy failed the same way. The review's test showed it: with that failure at the copy's opening and at the next start of PGlite on disk, the start removed the seal and the directory, where it should have removed nothing (`tests/db/desktop-local-copy.test.ts`, M1-LC-1).

**A Repair counts, and nothing said so.** Every rebuild is written to the recovery log before its deletion starts, the member's Repairs included, and the limit counts every entry of the last 24 hours. After two Repairs in a day, the next damage stops at the limit. ADR 0017 says "twice a day automatically", the recovery log's comment said "each automatic rebuild", and the limit's screen said "Your local copy keeps getting damaged. UNIIVERSE has replaced it twice today. Your disk may have a problem.": after two Repairs that blames damage that did not happen, and after a third replacement the count is wrong (M1-LC-2). Counting Repairs is kept: a member pressing Repair again and again would otherwise replace the copy without limit while the start's own replacements stay capped.

## Decision

**1. The control check makes a copy on disk and opens it again.** Before a rebuild deletes anything, the worker's control mode (`apps/desktop/src/platform/db-worker-body.ts`):

- makes a database at this build's schema, never from an image, in a directory of its own beside the copy, `uniiverse-copy-control` (`CONTROL_NAME`, `copy-files.ts`), through the copy's own path: the same factory, the access-handle pool and the handle watch;
- closes it, opens it again in the same way, and checks it as a sealed copy is checked as it opens;
- does all of it under one handle watch, as the copy's start is: a file that cannot be opened ends it at once, and a write the disk refused is named a full disk.

The window clears the directory before the check, so the check always makes its database from nothing, and removes it after the check, whatever the check found (`copy-lifecycle.ts`, `controlCheck`; `copy-files.ts`, `removeControl`). The directory holds a database at the build's schema and nothing else: no image, no member data.

A control check that fails stops the start with the copy kept, for what it met (`classify`): a full disk (a refused write, 53100, or any failure while the storage estimate is low: row 3 now names the control check) as `storage-full`; a lack of memory as `resources`; a held file as `busy`; storage that cannot be read as `storage-unavailable`; WebAssembly that does not compile as `unsupported`; anything else as `app-broken`. A directory left by an earlier start that cannot be cleared stops the start too, the copy kept: `busy` while it is held after the three retries, `storage-unavailable` otherwise.

So a build or a web view that cannot make a copy on disk, or cannot open one again, never deletes a good copy, and ADR 0017's claim holds for both.

**2. A Repair counts toward the daily limit.** Every replacement, the member's Repairs included, is written to the recovery log before its deletion starts. Once two began in the last 24 hours, a start no longer replaces the copy by itself: it stops at the limit, with the copy kept. A Repair still goes past the limit, never past the control check, and counts in its turn. The limit's screen says what holds however the count was reached, and names no cause: "Your local copy needs to be replaced again. It has been replaced more than once in the last 24 hours, so UNIIVERSE won't replace it on its own yet. Try again later, or choose Repair to replace it now." (`start-screen-model.ts`).

## What it amends in ADR 0017

- **"Replacement", first bullet:** the control database is made on disk, in its own directory, opened again and checked, and removed in the same start.
- **"Replacement", second bullet:** "twice a day automatically" counts every replacement, the member's Repairs included: once two began in the last 24 hours, the start stops at the limit instead of replacing the copy by itself.
- **"Replacement", third bullet:** "or the control fails" stops the start with the reason the control's failure gives (a full disk, a lack of memory, a held file, unreadable storage, an unsupported web view, or a broken build), always with the copy kept.
- **"The member is told":** Repair goes past the limits, never past the control check, and counts toward the daily limit like any other replacement.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Make before break: the new copy made in a second directory, the seal switched to it once it opens and its check passes, then the old copy deleted | The review's first choice. The new copy could not take the name `uniiverse-copy`: this design has no tested way to rename a directory in OPFS (moving one with `FileSystemHandle.move()` has not been tried in WebView2, and a move cut short could leave the fixed name with no copy or half of one). The seal would then have to name one of two directories, which changes ADR 0017's one sealed copy at a fixed name, `deleteCopy`'s two entries that phase 8's sign-out builds on (`SYNC.md` §14), and every check that finds the copy by its name (the release spec's root listing, the native check, the package check, the lifecycle spec). Both ways need room for a second database before the old one goes, and both prove before a deletion that this build can make a copy on disk and open it again |
| A control database kept beside the copy, as ADR 0017 weighed it | Its failure modes, a second WebAssembly heap and about 3,000 more pool files kept for good. This check's database lives only for the rebuild that makes it |
| Making the control's database on disk without opening it again | A build or a web view that can make a database on disk but not open one again would still delete a good copy, at every start, within the limits |
| The control kept in memory, and ADR 0017's claim narrowed to what it proves | It proves only that this build's migrations run. A good copy would still be deleted by a build that cannot start PGlite on disk, which is the data-integrity defect itself |
| Clearing a leftover control directory at every start | Work at every start, for a directory that costs only disk space and holds no member data, and that the next control check clears before it makes its database |
| Not counting Repairs | A member pressing Repair again and again would replace the copy without limit, each replacement a full download (ADR 0009's egress) |

## Consequences

- A rebuild takes longer: the control check now makes a database on disk, opens it again and removes it, where it made one in memory. Measured on Linux, against the unchanged code on the same machine: in Playwright's Chromium a rebuild takes about 4 s more. The lifecycle spec's eight cases with one or two rebuilds each took 3.9 to 10.2 s longer (case 7, with two, 30.3 s against 22.0 s), the cases without one moved by -3.0 to +6.9 s, and the whole spec took 12.2 min against 10.8 min. In Node a rebuild takes about 1 s more: the 58 tests both versions of `tests/db/desktop-local-copy.test.ts` share took 103.5 s against 80.4 s, and the slowest, the limit's test with three rebuilds, 12.2 s against 8.0 s, within the 60 s each test is allowed. The bound the lifecycle spec holds each rebuild to, 30 s from the start to the notice in case 7, is still met on Linux; on Windows it is for the next Desktop run to show (`docs/2.0/PLAN.md` §8).
- A rebuild needs room for one more database while its check runs: the control's, at this build's schema with no data (in Node, about 43 MB in 1,224 files; on the private file system, in a pool of 3,000 files), made and removed before the old copy is deleted. On a disk without that room, the start now stops as a full disk with the copy kept, where before it deleted the copy first and made the new one in the room it freed. Freeing space and trying again replaces it.
- A start cut short during its control check (the app closed, a crash) leaves the check's directory, a database at the build's schema with no member data, until the next control check removes it. A directory still held after the check's three retries stays the same way. Neither is read as the copy, and `deleteCopy`'s contract is unchanged: it removes the copy's two entries and nothing else.
- A Repair spends one of the 24 hours' two replacements: after two Repairs, damage stops at the limit, where Repair still replaces the copy.

## Evidence

In `docs/2.0/PLAN.md` §1's levels. Nothing of it has run on Windows or in WebView2.

- **Tested locally (Linux).**
  - `tests/db/desktop-local-copy.test.ts`, 66 tests (59 before), on real PGlite over real folders through the worker's own body. The review's case and four more failed first on the unchanged code and pass now: the classifier's row 3 for the control check; the review's case (PGlite failing to start on disk twice: nothing removed, the seal kept, `app-broken` with the copy kept); a build that can make a database on disk but not open one again (`app-broken`, the copy kept, only the control's directory removed); a full disk at the control check, by a refused write and by a low estimate with the copy marked damaged (`storage-full`, the copy kept, the mark kept); and a control directory an earlier start left and something still holds (`busy` after the three retries, then cleared by the next rebuild). Eleven of the existing cases now follow the control check's directory and its worker. M1-LC-2's case (two Repairs, then damage: the limit, the copy kept, nothing removed, and the screen's words) failed on the old words only, and passes. `tests/db/sync-protocol.test.ts`, 24 tests on the same harness, passes.
  - The desktop's unit tests, 879 passed and 32 skipped in 59 files: the worker's control mode (made, prepared unsealed, closed, opened, prepared sealed, then ready; PGlite failing to start while making or reopening; a file refused and a write refused under the handle watch; no access handles), `removeControl` (five cases), the classifier's row 3, the window's control directory, and the limit's words. Thirteen failed first on the unchanged code (the nine new ones, two whose expectations now name the control's directory and its row, and two that reach the control mode through the worker's new stand-in), and M1-LC-2's three on the old words. The typecheck and `pnpm verify` pass.
  - `apps/desktop/e2e/copy-lifecycle.spec.ts` in Playwright's Chromium, both projects: 24 passed and 2 skipped, as on the unchanged code. Cases 6 and 7 now check that the root holds only the copy and its seal after a rebuild, so the control's directory is gone; case 14 and case 16's screenshots show the limit's new words (3 passed). The release build and its scan, the test build and the parity scan pass.
- **Not yet on Windows:** the control check on the private file system in WebView2, its time on NTFS with Defender (the lifecycle spec's 30 s bound in case 7, and the Node tests' 60 s per test), and the removal of its directory while Windows lets go of a terminated worker's files.

## Review

The review's settlement asked for make before break, or a control on disk before anything is deleted; this record takes the second, for the reasons in Alternatives, and the review settled M1-LC-2 as wording: Repairs count by design.
