# ADR 0026: the desktop's builds leave out the statements of the two owner-only account migrations

- **Status:** Accepted, 11 Dec 2026 (phase 7, the fix stage after its exit review). It amends [ADR 0015](0015-release-build.md), which says so at the top.
- **Risk:** high under [ADR 0020](0020-risk-scaled-review-and-merge-approval.md): privacy, and the embedded migrations. Only the desktop's built copy of the list changes: never `drizzle/`, the generated module (`src/server/db/migrations.generated.ts`) or a server's ledger.
- **Settles** M1-BLD-2 of phase 7's exit review: the installed build carried two migrations whose statements pick the production deployment's own accounts by names written into the SQL.

## Context

**The desktop embeds the web's migrations, statements and all.** Its local copy gets its schema from the web's embedded list ([ADR 0017](0017-local-copy-lifecycle.md)), and its builds strip the statements' leading comments (ADR 0015, `apps/desktop/build/migration-comments.ts`). Two of the 76 migrations change no schema: 0009 makes a separate administrator account, and 0055 restores the owner's account. They are data migrations for the production deployment's own accounts. Their three statements pick those accounts by names written into the SQL, six comparisons in all, and 0055's comments inside its statement name them too. So the release build gave every device that installs it the names of two accounts. The release scan looks for secret values and server variable names, not for names.

**On a copy they change nothing.** Each picks its accounts first, and inserts or updates nothing when they are missing. Every desktop build has both migrations, so a copy runs them only when it is made, and a copy is made empty: a new copy, the control check's database, and the test flavor's older copies (`?migrations=upto:`). Migrations run before any sync. The test flavor's copy made from the web's demo image already records them as run.

**The ledger holds each migration's tag and hash.** The copy's precheck (`apps/desktop/src/platform/db-check.ts`) compares a copy's ledger with the build's list whenever the ledger exists, sealed or not. It refuses a tag the build does not have ("newer-version") and a changed hash ("changed-migration"). The demo image's ledger is written by the web's migrator, so it holds the server's tags.

## Decision

**1. A no-op in place of each statement of migrations 9 and 55, in both flavors.** The build's migration rewrite (`desktopMigrations`) replaces each statement of the two with `SELECT 1;`. Each keeps its idx, its tag, its hash and its number of statements, so the migrator records them as before. Every ledger agrees with the build's list, the demo image's included. The two are known by idx and by the hash of their file: if either file's hash changes, the build stops. Every other migration is as the comment rewrite leaves it.

**2. 0055's tag stays, and is tracked.** The tag names an account: the owner's public handle, which the app's own pages also show. A neutral tag would make the test flavor refuse its own copy. That copy comes from the web's demo image, whose ledger holds the server's tags, and the precheck holds every ledger to the build's tags. Measured on the demo image: its 76 ledger rows agree with the build's list, and with 0055's tag changed, 1 is pending and 1 unknown, which the precheck refuses as "newer-version". Rewriting the image's ledger would change what the web's migrator wrote, which this fix leaves alone. Renaming the tag is tracked for phase 14 (`PLAN.md` §8), with the audit of the built package.

## What it amends

- **ADR 0015.** "The SQL and the hashes are unchanged" is read with Decision 1: the hashes are unchanged, and so is the SQL, except that each statement of migrations 9 and 55 is a no-op in the desktop's builds.
- **ADR 0017** is not changed. A new copy's schema is still the web's (Evidence). No applied migration is edited either: `drizzle/`, the generated module and the server's ledger stay as they are, and a copy whose ledger records 9 and 55 never runs them again.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Leaving them, since the repository is public anyway | The package has its own readers: the Store's private audience, Microsoft's certification testers, and anyone a package is passed to. It should hold no more than the app needs |
| Taking entries 9 and 55 out of the desktop's list | Every ledger records them, the demo image's included, so the precheck would refuse every copy as "newer-version" |
| A neutral tag for 0055 in the release flavor only | The two flavors would differ in their list, which the test flavor exists to share, and the path a release copy takes would go untested |
| A new migration, or an edit to the applied files | It changes the server's ledger and production's database, which a desktop build's fix never does; and an applied migration is never edited |

## Consequences

- No statement in either build picks an account by name, and the second account's name is in neither build. The first account's name stays in 0055's tag, in the database worker's chunk (and, in the test flavor, in the page's chunk for its in-memory copy). The app's own pages already show that name as the owner's handle.
- The rule names two migrations. A later migration that picks accounts by name would ship as written unless it joins the list. The general check is phase 14's audit of the built package for personal data (`PLAN.md` §8).
- Changing migration 0009's or 0055's file stops the desktop's build until its hash is reviewed here. Applied migrations are never edited, so this should not happen.

## Evidence

In `docs/2.0/PLAN.md` §1's levels: all of it tested locally (Linux).

- `apps/desktop/build/migration-comments.test.ts`, 32 tests (27 before). The module the build ships has no statement that matches the review's pattern for an account picked by name (the module itself holds 6). Each statement of 9 and 55 is the no-op, with idx, tag, hash and count kept. Every other entry is the comment rewrite's. A changed hash for 9 or 55 stops the build. A new copy prepared by the copy's own preparation (`prepareLocalDatabase`) with the shipped list has the same ledger, columns, indexes, constraints and rows per table as one prepared with the web's list. Three tests failed first on the code as it was (`362820a`): the 6 comparisons were still there, 9's statements were not the no-op, and a changed hash did not stop the build. The tests' assertions print no statement or tag, so a failure's log names no account.
- Both flavors built, and the release scan passed, with parity (3,156 release and 3,164 test modules).
- `tests/db` on PostgreSQL 16, unchanged code that the fix must not touch: `migrate`, `desktop-local-copy`, `restore-owner` and `auth-phase1`, 4 files, 115 tests passed.
- By hand, with a throwaway script on the demo image: 76 ledger rows, none pending, unknown or changed against the build's list; with 0055's tag changed, 1 pending and 1 unknown.

## Review

M1-BLD-2 came from phase 7's exit review and was confirmed by its verifier, which asked for this fix, and for the tag to change only if nothing compares a copy's ledger tags with the server's. The demo image's ledger is compared (Decision 2), so the tag is tracked instead. One fix round.
