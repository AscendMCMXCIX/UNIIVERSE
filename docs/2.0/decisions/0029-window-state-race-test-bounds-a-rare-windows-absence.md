# ADR 0029: the window state's race test allows a rare absence on Windows

- **Status:** Accepted, 19 Dec 2026 (phase 8, from the Windows runner). It corrects one sentence of [ADR 0028](0028-window-state-read-retries-a-missing-file.md)'s Consequences and one of its Evidence, which ADR 0028 notes at the top. ADR 0028's decision does not change: the read still tries every error again within 37 ms.
- **Risk:** low under [ADR 0020](0020-risk-scaled-review-and-merge-approval.md). It changes one test's bound and no product code.

## Context

ADR 0028's Consequences said: "The race test can still fail if one absence of the file outlasts the 37 ms." That has now happened on GitHub's Windows runner:
- Desktop run 50486773444 missed 1 read of 176,168.
- Desktop run 50508150298 missed 1 read of 218,430.
- At `f6d7917`, Desktop run 50540972661 (the pull request's) missed 1 read of 152,926. Its 9 errors were all NotFound (OS error 2), and 8 of them cleared on retry. The run at the same head by hand, 50540969986, failed the same step.

Every save succeeded, no read found half a save, and the file held the latest window after each round. The only failure was the count of reads that found no file. Lane P's run at the same time, with the same Rust code, passed. `cargo test` then stops at the library, so the shell's integration tests do not run on Windows in such a run.

In production, a read never meets a save (ADR 0028's Consequences; RV-F1's statement on the instance lock in phase 8):
- the start reads before any save of its own process;
- a restart's new process waits until the old one has exited.

## Decision

The race test (`saves_from_several_threads_never_interleave_and_the_last_holds_the_latest`) keeps these checks strict on every platform:
- every save succeeds;
- no read finds the file with no save in it (half a save, or a damaged file);
- after each round, the file holds what was recorded last.

A read whose every attempt fails, over the 37 ms, is counted apart:
- on Linux, where a rename replaces the file in one step, none is allowed;
- on Windows, at most one read in 10,000 may fail this way.

## Alternatives

- **A longer retry in the product.** A first start would wait longer for a file that is not there. Nothing documents how long Windows can leave the name empty, so a longer wait would only make the failure rarer, for a race that production does not have.
- **Leave the test as it was.** The Windows job would fail at random: 3 of about 45 runs since ADR 0028's retry landed (`b03eff6`), about one in fifteen. Merges need a green run.
- **A rename by handle with POSIX semantics, written by the app.** std 1.100.1 already renames that way after an access-denied refusal. Neither path is documented as atomic for an open made during the rename (ADR 0028's Context). It would add native code for a test's sake, with no assurance that it ends the absences.

## Consequences

- On Windows, a single absence that outlasts the retries no longer fails the suite. A real loss of the file is still caught:
  - a save that wrote the file in place fails at once (Evidence);
  - so does a rate like run 50456332747's, where NotFound was not tried again and 5,015 of 202,251 reads missed, against a bound of 20.
- The retry itself stays pinned by ADR 0028's three tests with a stand-in reader, which do not depend on the platform.
- ADR 0028's sentence "The race test can still fail if one absence of the file outlasts the 37 ms" now reads: "On Windows, the race test allows such a miss in one read in 10,000 (ADR 0029)". Its Evidence line "The race test is unchanged" held until this record.

## Evidence

- **Mutant, tested locally on Linux.** A save written in place: the file truncated, then written in two halves, with no temporary file. The test fails with "half a save found in 206493 of 298096 reads". With the save restored, the test passes.
- **The three Windows failures against the new bound:** 1 of 176,168 reads (17 allowed), 1 of 218,430 (21 allowed) and 1 of 152,926 (15 allowed). All three would pass.
- **Checks:** `cargo fmt --check` and `cargo clippy --all-targets -- -D warnings` pass. The Windows run of the pull request that carries this record shows the race test on Windows.
