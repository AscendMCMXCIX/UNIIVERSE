# ADR 0027: two sentences of ADR 0023 and ADR 0025 restated as the runs and the code bear them out

- **Status:** Accepted, 11 Dec 2026 (phase 7, the validation of the fix stage after its exit review). It corrects [ADR 0023](0023-image-loads-only-and-sign-out-clean-up.md) and [ADR 0025](0025-desktop-endpoint-failures-and-the-minimum-version.md), which say so at the top. Neither decision changes: one sentence of each said more than the runs or the code show, and is restated here.
- **Risk:** low under [ADR 0020](0020-risk-scaled-review-and-merge-approval.md): records only, no code.
- **Settles** two nits of the review of phase 7's exit fixes (`docs/2.0/PLAN.md` §10): M1-EXIT-1-R1 and M1-SRV-1-R2.

## Context

**ADR 0023 said more of WebView2 than its runs show.** Its Consequences say that in WebView2 a navigation's request to an image address "is now answered 403 by the handler, which fetches nothing", and that ADR 0016's "nothing of it reaches the network" holds for the scheme's addresses again "once Windows confirms it". The Windows runs show outcomes: `imageNavigation` passed, with no request to the check's server and none to the network (runs 48809570850 at `68d5a1d` and 48829656594 at `14ebb81`, on check refs, and 48864002641 at `7bf171c`, the phase branch's head). They do not show whether WebView2 gave the handler the navigation's request, which the image-load rule refused, or did not ask the handler at all (ADR 0023, Evidence). The confirmation the sentence waited for is the outcome those runs show.

**ADR 0025 said more of `failureCode` than it does.** Its Decision 1 says: "A code or a kind not of its shape is never used, so no other value can pass as one." `failureCode` (`src/server/desktop/session-call.ts`) reads only the `code` and the `name` of the error and of its causes, five errors at most. It keeps a `code` of a code's shape (capitals, digits and `_`, 2 to 40 characters) or a `name` of a kind's (a letter, then letters, digits or `_`, 40 characters at most). So a value of neither shape is never logged, but a value of that shape is, whoever set it: the shape keeps every other value out, and does not make each value it lets in a code or a kind. On today's paths those values are SQLSTATEs, driver and system codes and class names. The ids the endpoints are given are UUIDs, whose hyphens neither shape allows, and the token's hash has 64 characters, more than either allows (the fixes' review).

## Decision

1. **ADR 0023, Consequences, second bullet,** reads: in WebView2, a navigation to an image address leaves the page where it was, through the navigation policy. If WebView2 gives the image handler the navigation's request, the handler refuses it with an empty 403 and fetches nothing. In runs 48809570850, 48829656594 and 48864002641 neither the check's server nor the network was asked, so ADR 0016's "nothing of it reaches the network" held for the scheme's addresses on Windows, as far as the native check sees; which of the two happened is not shown.
2. **ADR 0025, Decision 1, second bullet,** reads, in place of its third sentence: only the `code` and the `name` of the error and of its causes are read, and only a string of a code's or a kind's shape is logged, whoever set it. A message, a query and a parameter list are never read for it, and the ids the endpoints are given (UUIDs) and the token's hash never have either shape.

## Evidence

In `docs/2.0/PLAN.md` §1's levels.

- Decision 1: ADR 0023's Evidence and `docs/2.0/TESTING.md` §4, from the native check's `imageNavigation` on the Windows runner, by hand: runs 48809570850 (`68d5a1d`, on the check ref `2.0/windows-check/m1-native`), 48829656594 (`14ebb81`, on the check ref `2.0/windows-check/m1-window-state`) and 48864002641 (`7bf171c`, the phase branch's head, with the package checks), in each of which the page stayed for both forms of the address, the server saw no request and the network was not asked. The headers WebView2 gives the handler are recorded in none of them.
- Decision 2: `src/server/desktop/session-call.ts` at `7bf171c`, the phase branch's head: `CODE` (`/^[A-Z0-9_]{2,40}$/`), `KIND` (`/^[A-Za-z][A-Za-z0-9_]{0,39}$/`), and `failureCode`'s walk of the error and its causes, five errors at most. `users.id` and `players.id` are UUIDs (`src/server/db/schema`), and `hashSessionToken` (`src/server/auth/sessions.ts`) gives SHA-256 in hex, 64 characters. The fixes' review read the same code at `7bf171c`.

## Review

Records only, at low risk (ADR 0020): checked with the table and link checks and the tests that read documents, tested locally on Linux. No review of its own.
