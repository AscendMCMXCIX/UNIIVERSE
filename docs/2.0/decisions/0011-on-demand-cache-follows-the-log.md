# ADR 0011: cached on-demand data follows the change log

- **Status:** Accepted, 9 Dec 2026. It amends ADR 0005 (erasure reaches every device) and corrects one premise of ADR 0009 (egress); both say so at the top. The design is `docs/2.0/SYNC.md` §10.
- **Amended by [ADR 0022](0022-connectivity-required.md)**, 11 Dec 2026: the desktop requires the internet. "Offline" below means the 10 minutes after the last applied pull, after which no page shows. A kept answer is still shown with its time, never as current.

## Context

Tier C, the on-demand data, is too large to copy to every device: game records, timelines, multikills, the last known ranks and the global builds (`docs/2.0/SYNC.md` §2). A device reads it through the server when a page needs it and keeps it once read.

ADR 0009 justified that cache with "a stored game never changes", and `SYNC.md` §10 said a cached record therefore "stays valid". The feature inventory found that this is false (`docs/2.0/FEATURE_PARITY.md`, "Erasure"). The server changes stored games:

- **An erasure** (`src/server/privacy/erasure.ts`), a member's or one for a Riot deletion request:
  - rewrites the record of every game the person shared with others, marking their entries as removed (`match_details.participants`);
  - removes them from those games' timelines (`match_timelines`);
  - deletes the games only they played.
- **The backfills** later complete a record's figures (`src/server/accounts/figures-backfill.ts`) and a timeline's events (`match-timeline.ts`, `timeline-backfill.ts`).

A device that kept such a game would go on showing it as it was. After an erasure it would still hold the person's data, against ADR 0005's rule that an erasure reaches every device, and against Riot's terms on deletion requests (ADR 0007).

## Decision

- **The on-demand tables get the same change capture as the replicated ones** (`src/server/sync/capture.ts`): statement-level triggers that log each changed row's key, never its content. The triggers see every insert, update and delete, whichever code path makes it, so neither a future backfill nor a new admin tool can bypass them.
- **A pull carries those keys as invalidations**, scoped like the reads they invalidate:
  - a device is told about a game only when its member's scope includes an account that played it;
  - a game deleted outright loses its `account_matches` rows in the same transaction. Those deletes already reach the device, which drops any cached game that nothing in its copy refers to any longer.
- **The device drops what it is told about** on that pull, and fetches it again only when a page next needs it. No change waits for a cache to expire, and an erasure leaves no device holding the person's game data beyond its next pull.
- **A game's rows are cached as rows**, redacted as `SYNC.md` §4 says, in the local tables of the same name. The web's own loaders read them together with the rest of the copy (ADR 0003). The rest of what a game page shows (names, ranks, the roster) comes from the copy, which the pull keeps current.
- **Cross-game answers** (Encounters and the like) read many games and players, so the server computes them:
  - the device keeps the last answer of each, with the time it was fetched;
  - online, a page asks again; offline, it shows the kept answer with its time and never as current (`SYNC.md` §11);
  - a pull that names any game rewritten or deleted drops every kept answer, since any of them may have read it.
- **A fresh snapshot empties the cache.**

## Alternatives considered

| Alternative | Why not |
|---|---|
| Keep the cache for good ("a stored game never changes") | False: the erasure and the backfills change stored games |
| Expire cached games after a fixed time | An erasure would stay on devices until the time ran out; a short time would cost the egress the cache exists to save |
| Ask the server whether each cached game changed, on every view | A request and a function invocation per view: the cost of not caching, without its simplicity, and nothing for a device that is offline |
| Log invalidations from the erasure code alone | A future write path could forget to; the triggers cannot |
| Cache the server's rendered answers for single games too | An answer embeds names and ranks of the moment, which would go stale with no key to invalidate them by |

## Consequences

- **More triggers, on the largest tables.** The on-demand tables are written in bulk by the Riot sync. Each statement logs its keys in one insert (`SYNC.md` §5), so the cost is one small row per changed game. It is measured in phase 9 with the rest of the sync's cost.
- **More log entries.** About 280 B an entry (`SYNC.md` §12). New games enter the log as they are collected; pruning keeps it bounded.
- **Redacted rows need a column review for the on-demand tables**, as the replicated ones have (`SYNC.md` §14): which participant fields a member may hold, as the web's own pages show them.
- **A test proves the erasure rule end to end:** after an erasure on the server, a device's next pull leaves it holding none of the person's game data, cached or copied (`SYNC.md` §14).

## Evidence

- The erasure's rewrites and deletions: `src/server/privacy/erasure.ts`, the shared and exclusive games (read on 9 Dec 2026).
- The backfills' updates: `src/server/accounts/figures-backfill.ts` (the record's teams, participants and version), `src/server/accounts/match-timeline.ts` (a kept timeline completed, or marked missing).
- The capture this reuses, and its tests on PostgreSQL 16: prototype P3 (`docs/2.0/FEASIBILITY.md`; `tests/db/sync-protocol.test.ts`).
