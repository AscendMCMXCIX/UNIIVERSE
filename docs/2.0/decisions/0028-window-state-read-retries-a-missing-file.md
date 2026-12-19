# ADR 0028: the window state's read tries a missing file again too

- **Status:** Accepted, 19 Dec 2026 (phase 8, a side fix from the Windows runner). It amends [ADR 0016](0016-window-and-shell.md), which says so at the top. One rule of ADR 0016's evidence changes: the read's retry (`14ebb81`), where "a read that fails with any error but a missing file is now tried again".
- **Corrected by [ADR 0029](0029-window-state-race-test-bounds-a-rare-windows-absence.md)** (19 Dec 2026): one sentence of the Consequences, on the race test failing when one absence of the file outlasts the 37 ms, and the Evidence line "The race test is unchanged". On Windows the race test now allows such a miss in one read in 10,000. The decision does not change.
- **Risk:** medium under [ADR 0020](0020-risk-scaled-review-and-merge-approval.md), as part of the app shell. Its one independent review, on pull request #409, settled it: two of its findings were fixed and one was left as a note (Evidence).

## Context

On GitHub's Windows runner, Desktop run 50456332747's race test (`saves_from_several_threads_never_interleave_and_the_last_holds_the_latest`) found no save in 5,015 of 202,251 reads.
- Every error was NotFound (OS error 2), met while saves renamed their temporary file over `window-state.json`.
- Every save succeeded.
- The read gave NotFound at once, by ADR 0016's rule, so the test failed, and `cargo test` stopped before the shell's integration tests.
- Other runs on the same image missed no read.

Which path of Windows' rename leaves the name with no file for a moment is not settled:
- std 1.100.1 renames with `MoveFileExW(MOVEFILE_REPLACE_EXISTING)`.
- After an access-denied refusal, it renames by handle with POSIX semantics instead.
- Neither path is documented as atomic for an open made during the rename.

## Decision

`window_state::read_with` tries every error again, NotFound included, after 2, 5, 10 and 20 ms: five attempts and 37 ms of waiting at most, then the last error, which counts as no save. A file that is no valid save is still never tried again.

## Alternatives

- **Try NotFound again only while the save's temporary file exists.** A first start would then wait for nothing. But a rename that leaves both names empty for a moment, which could not be ruled out, defeats the check.
- **Keep ADR 0016's rule.** The race test then fails on Windows, and so does every Windows run of `cargo test` that meets the race.

## Consequences

- A start that finds no file waits 37 ms before the defaults apply. That is the first start, or one after the file was removed. The wait is on the main thread, in Tauri's ready hook, while the window is hidden. A start that reads the file at once waits for nothing.
- In production a read meets a save only when the next instance runs before the closing one has let go of the instance lock (`instance.rs`): the operating system releases the lock when the process ends, after its saves. So the gain is mostly the Windows suite's.
- The race test can still fail if one absence of the file outlasts the 37 ms. In the failing run the misses came about 6 reads apart, at about 2.5% of reads, a gap that the 2 ms retry clears.

## Evidence

- **Tests that failed first.** Three tests failed against ADR 0016's rule, each with `(Err(NotFound), 1)`, and now pass:
  - a NotFound during a save, then the file, gives the save;
  - a missing file or folder gives no save after five attempts;
  - mixed errors share one bound.
- **The race test is unchanged.** An unbounded retry now fails the bound's tests at once, where it would have hung them (review finding WS2-2).
- **On the Windows runner,** in Desktop run 50466359104 at `22deecd`, the desktop unit tests and `cargo test` passed, the race test among them. A passing test prints nothing, so that run does not show whether a NotFound was met and retried there.
- **Review:** WS2-1 (a third test that can run the server actions' scan first had no limit of its own) and WS2-2 are fixed. WS2-3 (print the race test's tally so a green run shows the retry) is left: a print in the shell's sources needs an entry in `tests/config.rs`'s list of prints, which the phase 8 branch also changes.
