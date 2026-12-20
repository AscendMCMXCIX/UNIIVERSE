# ADR 0013: where the desktop differs inside shared code

- **Status:** Accepted, 9 Dec 2026 (phase 6). It amends ADR 0003, which says so at the top.
- **Amended by [ADR 0014](0014-desktop-images.md)**, 11 Dec 2026: one more seam swapped by file, `src/lib/image-src.ts`, which maps the images' addresses onto the image scheme.
- **Amended by [ADR 0015](0015-release-build.md)**, 11 Dec 2026: two more seams swapped by file, the Riot client and the jobs' index, so the release build carries neither; `src/server/db/create.ts` stays a standing swap.
- **Amended by [ADR 0018](0018-build-settings-and-version-gate.md)**, 11 Dec 2026: two more seams swapped by file, the time zone setting and the website's address, and two more facts from the server (`timeZone`, `defaultRiotPlatform`), read as the web's default until the server has said.
- **Amended by [ADR 0030](0030-desktop-sign-in-and-sessions.md)**, 19 Dec 2026 (phase 8): a third list beside the catalogue and `NOT_ON_DESKTOP`, `NATIVE_ON_DESKTOP`, for an action the device runs itself (sign-in); and Q2's branch: a signed-out `/` goes to `/login`.

## Context

ADR 0003 decided that the desktop compiles the web app's own `src/` with three kinds of adaptation: five platform seams swapped by file, stand-ins for the Next.js runtime modules, and the in-app renderer. It also said the web's source is not changed for the desktop's sake beyond shared seams: the guards module and the endpoints under `/api/desktop/`.

Phase 6 found differences that a seam swapped by file cannot express without copying web code:

- **Read paths that write on the web.** A first read creates a missing team or lineup; the Leaderboards load summarises games and works out and stores the multikill champion rates. On the device the copy never computes shared data (`docs/2.0/SYNC.md` §1).
- **The Install App entry**, which does not apply to an installed app.
- **What pages read from the server's environment**, which the device cannot know: whether the server holds a Riot API key, and the public Riot data switch.

The action call (ADR 0012) also replaces every `"use server"` module in the desktop's build.

## Decision

- **One platform flag**, `PLATFORM`: `"web"` in `src/lib/platform.ts`, swapped by file for the desktop's `"desktop"` (`apps/desktop/src/platform/platform.ts`). Shared code branches on it only where the device must behave differently and a seam would mean copying web code.
  - Each module that branches is listed with its reason in `src/lib/platform.test.ts`, which fails when a module not on the list imports the flag.
  - Each branch is tested with the flag at `"desktop"` (`tests/db/desktop-read-paths.test.ts`, `apps/desktop/e2e/platform.spec.ts`) as well as at `"web"` (the web's own suites).
- **One rule for each fact from the server's environment**, swapped for the server's word: `riotKeyConfigured()` (`src/server/riot/configured.ts`) and `publicRiotDataAllowed()` (`src/server/public/access.ts`). `src/server/riot/configured.test.ts` fails when another module reads the key or the switch. Until the server has said, both read as off (`apps/desktop/src/platform/server-facts.ts`).
- **Nine seams swapped by file** (`apps/desktop/vite.config.ts`, `SWAPS`), each held to the web module's exports by a type check (`ProvidesWebExports`: every export present, each assignable to the web's, so a changed return type fails; a desktop function may still take fewer parameters than the web's): the bootstrap, the database client, the database's creation, the session's source, the desktop request, the background jobs, the platform flag, and the two rules above.

With the action call's build step (ADR 0012), these are the desktop's adaptations of shared code. ADR 0003's stand-ins and renderer are unchanged.

## Alternatives considered

| Alternative | Why not |
|---|---|
| A swap for each difference | Each read path is a few lines inside a larger web module (`team.ts`, the multikill store). Swapping the module copies the rest of it, which then drifts from the web: ADR 0003's reason against a second interface. |
| Detecting the desktop at run time (a global the shell sets) | The desktop's own browser tests run without the shell and would take the web's branches. A constant fixed by the build is known in every environment and in each bundle. |
| The read paths read-only on the web too | It changes the website's behaviour (ADR 0010): the web creates the team on first read by design. |

## Consequences

- The web carries a few branches that never run there.
- A new difference is visible: an import of the flag fails the list until it is listed with its reason.
- The read paths are guarded twice on the device: by the branches, and by the copy's read-only session (`SYNC.md` §1), which turns a missed write into an error. The sweep renders every page but Admin → Data, whose module cannot load on the desktop, and finds the writes that the demo copy sets off (`apps/desktop/e2e/read-paths.spec.ts`). The demo copy holds a team and a lineup, so the two writes that run only when theirs is missing are held branch by branch (`tests/db/desktop-read-paths.test.ts`).

## Evidence

- Commits `3b580ed` and `6e51c0a`: the flag, the two rules and the read-path branches. `tests/db/desktop-read-paths.test.ts` passes on PGlite and PostgreSQL 16, and the sweep renders every page but Admin → Data from the demo copy, for two viewers, with no write refused.
- The review below, and its fixes.

## Review

One independent review of `8a6659d..6e51c0a` (shared architecture, `CLAUDE.md` §8). It found no security, privacy or production-data problem. The website's behaviour changes only through the Riot key rule: a key of spaces or quotes alone now reads as not configured, which is deliberate.

| Finding | Kind | Outcome |
|---|---|---|
| A migration that fails as the database worker starts left the window empty. PGlite's worker (0.6) reports a failed start to no window, and moving the migrations into the worker (6c) made a migration failure one | Defect the change introduced | Fixed. The worker reports the failure and the window shows its reason (`apps/desktop/src/platform/db-connect.ts`). Regression test: `apps/desktop/e2e/local-database.spec.ts`, failing without the fix; unit tests in `db-connect.test.ts` |
| The sweep saw a refusal that a read path swallows only because PGlite's worker logs every failed call | Minor | Fixed. Refusals are counted at the client; a mutation check passed with the worker's log ignored |
| Once a team is cached, emptying the copy on the same database handle does not bring back "not synced" | Minor | Tracked: clearing the read path's caches (`PLAN.md` §8) now names emptying the copy and sign-out |
| "No Riot linking" was wrong: the link form stays, and only the notice and Refresh change | Nit | Reworded; the tests renamed |
| "The one writer" was too narrow | Nit | Reworded (`SYNC.md` §1, `db-prepare.ts`; `src/sync/apply.ts` and the protocol test after phase 6's sync review). Every sync write asks to write since phase 6d |
| The key scan missed destructuring, and the public Riot data switch had no scan | Nit | Fixed: a syntax-tree scan of both, with a mutation check |
| ADR 0003 was out of date | Nit | This record |
| `?riot=on` sets the server's facts from the address | Nit | Tracked with the test hooks (phase 7) |
| CI runs no desktop suite | Minor, true before | Tracked (decision D5) |
| The device's multikill rates need an `app_settings` key whose replication is undecided | True before | Tracked (phase 9) |
