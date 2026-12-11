# ADR 0025: the desktop's endpoints answer a failure 503 and log it by its code alone, and where the minimum version lives

- **Status:** Accepted, 11 Dec 2026 (phase 7, the fix stage after its exit review). It amends [ADR 0014](0014-desktop-images.md) and corrects [ADR 0018](0018-build-settings-and-version-gate.md), which say so at the top.
- **Corrected by [ADR 0027](0027-two-sentences-restated-after-the-fixes-review.md)**, 11 Dec 2026, after the review of phase 7's exit fixes (M1-SRV-1-R2): the third sentence of Decision 1's second bullet is read as ADR 0027's Decision 2 restates it. The shapes keep out every value that is not of a code's or a kind's shape; a value of that shape in an error's `code` or `name`, or in a cause's, is logged whoever set it.
- **Risk:** high under [ADR 0020](0020-risk-scaled-review-and-merge-approval.md): privacy. A failed query's error carries the values the query was given, a member's account id among them, and the host's logs are out of any erasure's reach.
- **Settles** two findings of phase 7's exit review: M1-SRV-1, a database failure in the picture routes' own read left to Next, which answered 500 and logged the picture's id, while the prelude's own log named the member's account id when the session's lookup failed; and M1-SRV-2, three records that put the minimum version's constant in `src/proxy.ts`.

## Context

**The prelude left the work's failures to Next, and logged its own in full.** Every desktop endpoint that acts for the device's member runs on one prelude, `runDesktopSessionCall` (`src/server/desktop/session-call.ts`): the action call ([ADR 0012](0012-desktop-action-call.md)) and the two members' picture routes (ADR 0014). It answered a failure of the database or of the session's lookup 503, and logged the error in full. The endpoint's work ran outside that catch. The action call answers its own failures; the picture routes did not, so a database failing as the picture was read reached Next, which answers an empty 500, not one of the routes' refusals, and logs the error in full. A failed query's error is drizzle's `DrizzleQueryError` (drizzle-orm 0.45.4): its message is `Failed query: <sql>` followed by `params: <values>`, and the driver's error is its cause. So the host's logs got the member's account id when the session's lookup failed at the account's row, and the picture's id, an account id or a player id, when its read failed. The tests could not see it: they failed the database with made-up errors, which name nobody.

**The minimum version is not in the proxy.** ADR 0018's Decision, `FEATURE_PARITY.md` and `SYNC.md` §14 say that `MIN_DESKTOP_VERSION` is a constant in `src/proxy.ts`. It is in `src/server/desktop/client-version.ts`, where it was created, beside the rule for changing it; the proxy calls `desktopVersionRefused` from there. Nothing goes wrong at run time, but a raise of the minimum (AW3), or its review, would start from the wrong file.

## Decision

**1. The prelude answers every failure 503 and logs it by its code alone.**

- A failure of the endpoint's work is answered as a failure of the database or of the session's lookup is: `refusal(503)`, the endpoint's own way of saying that the server cannot answer now, so the device keeps its token. Next's own control flow thrown in the work (`notFound()`, `redirect()`) is no failure, and goes on to Next (`unstable_rethrow`).
- Each failure is logged as one line: the endpoint's line, the error's digest (Next's hash of its message and stack) and its code (`failureCode`). The code is the first SQLSTATE or system code on the error or on what caused it (`42P01`, `ECONNRESET`), or else the kind of the deepest error in that chain (`TypeError`). A code or a kind not of its shape is never used, so no other value can pass as one. Nothing else of the error is logged: never its message, query, parameters or stack.
- A 503 tells the device that nothing ran, so work that may change something answers its own failures. The action call does, before its action and after it, whatever the action threw. A later endpoint on the prelude that writes must do the same.
- The website's own routes are unchanged: they still leave a database failure to Next (Consequences).

**2. The minimum version lives in `src/server/desktop/client-version.ts`.** `MIN_DESKTOP_VERSION` (2.0.0-alpha.0) is a reviewed constant there, beside the rule for changing it. The proxy (`src/proxy.ts`) asks that module's `desktopVersionRefused` about every request it does not pass on as public, before the accounts check, and answers a desktop below the minimum 426. Nothing else of ADR 0018 changes: the paths it gates, the 426's contract and the rule for raising it stay as they are.

## What it amends and corrects

- **ADR 0014.** The picture routes answer 503 when the database fails as the picture is read, where Next answered 500, and nothing they log names a member. So the 36-character id that is not a UUID, in its Consequences, gets the desktop's routes' 503, logged as `22P02` without the id; the banner route still answers 404 to a viewer who is not an administrator, before any query. Its Evidence is corrected in place.
- **ADR 0018** (a correction). Its first bullet under "The minimum version" is read with Decision 2: the constant is in `src/server/desktop/client-version.ts`, and the proxy checks it there.

## Alternatives considered

| Alternative | Why not |
|---|---|
| A catch in each picture route | Two copies of one rule, and each later endpoint on the prelude would need its own |
| Logging the error's text without its parameters (`src/server/errors.ts`'s labels) | The driver's own messages quote values too: 22P02's "invalid input syntax for type uuid" quotes the text it was given, and a unique violation's detail names the key |
| Leaving the picture's read to Next and narrowing the records to "a failure before the picture is read", the review's other way | The member's id would stay in the host's logs, which no erasure reaches |

## Consequences

- A failure's line says what failed (its code) and when, not which query or whose row. Finding the query takes the endpoint's line, the code and the time.
- A loose id gets the desktop's picture routes' 503, and the web's routes' 500 with the id logged.
- Tracked (`PLAN.md` §8): the website's routes answer a database failure with Next's 500 and log the error in full, ids included, which the canonical id check covers only for a loose id (1.0 maintenance on `main`); the action call's own failure line (`<name> failed`) logs the action's error in full, so a failed query inside an action logs the values it was given (phase 14).

## Evidence

In `docs/2.0/PLAN.md` §1's levels: all of it tested locally (Linux). None of it runs on a deployed server before D8 (phase 18).

- `tests/db/desktop-images.test.ts`, 12 tests (9 before), on PGlite and PostgreSQL 16. The driver fails for real: a column the session's lookup reads is renamed (`42703`), and so are the pictures' and the banners' tables (`42P01`), each restored afterwards. Every such request is answered 503 with an empty body, and one line is logged: the endpoint's line, its digest and the code, in which no token, token's hash, account id or player id appears (`util.format` of every call). Three tests failed first on the unchanged code (`dc44f6a`): the made-up errors' case, whose error was logged beside the line; the session's lookup, whose log named the member's account id; and the picture's read, answered with Next's 500 and the account id logged. A copy that tried the banner first failed with the account id in the lookup's log, and with Next's 500 and the player id in the banner's read. `notFound()` and `redirect()` thrown in the work reach Next with nothing logged; a copy of the prelude without `unstable_rethrow` failed that test. Fixed in `49bb53d`.
- `tests/db/desktop-actions.test.ts`, 20 tests: an action that throws an object with no prototype, or a revoked proxy, is answered 500 `failed` with its digest, never 503 `unavailable`. It failed first on `49bb53d`: those values made the digest, or the read of Next's control flow, throw out of the call's work, so the prelude answered that nothing ran. Fixed in `bc62e6f`.
- `src/server/desktop/session-call.test.ts`, 6 unit tests: `failureCode` on drizzle's own `DrizzleQueryError` and on the shapes a failure rarely takes, and `errorDigest` for any value thrown.
- The whole `tests/db` folder on PostgreSQL 16: 147 files, 1,161 tests passed at `49bb53d`, and 1,162 at `bc62e6f`. `pnpm verify`: 254 files, 2,340 tests passed and 1 skipped at `49bb53d`, and 2,341 passed and 1 skipped at `1d0c44f`, with these records.
- By hand, with a throwaway test on PostgreSQL 16, a 36-character id that is not a UUID. The desktop's avatar route answered 503, logged as `22P02` without the id, for a member and for an administrator; its banner route answered 404 for the member and 503 (`22P02`) for the administrator. The web's routes threw for the same requests, the member's banner aside (404), with the id in the error's message.
- Decision 2: `src/server/desktop/client-version.ts` holds the constant; `src/proxy.ts` imports `desktopVersionRefused` and holds no constant.

## Review

M1-SRV-1 and M1-SRV-2 came from phase 7's exit review and were confirmed by its verifier; each had one fix round. The fix of M1-SRV-1 found a gap of its own, closed with tests that failed first: an action that threw a value no text can be made of was answered 503 (`bc62e6f`).
