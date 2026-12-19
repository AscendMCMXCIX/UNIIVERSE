# UNIIVERSE 2.0: the desktop's local copy and its sync

The desktop renders the web app's own pages from a local database (`docs/2.0/FEASIBILITY.md`, P1 and P2). This file describes how that local copy is filled and kept current from the central database, what it may hold, and what the sync costs. The server stays the authority for everything: the copy is a cache the server fills, never a source the server trusts. The desktop requires an internet connection: the copy is there for speed, not for use without one (§1; ADR 0022).

**Status (9 Dec 2026).** The read path is a tested prototype (feasibility prototype P3): `src/sync/` (the part the device is to run too: the catalogue, the protocol, applying, the audience rules and the client; `src/app/client-imports.test.ts` holds it to what the device can run, and the desktop imports it in phase 9), `src/server/sync/` (the server's part: the scope, the change capture and the pull), `tests/db/sync-protocol.test.ts` and `tests/db/sync-catalogue.test.ts`. Nothing is wired yet: there is no migration, no endpoint and no desktop transport, so production is unchanged. The sections marked **Plan** are designed but not built; they belong to the sync implementation phase (`docs/2.0/PLAN.md`).

## 1. Rules

- **The server decides what a device may hold.** Each request computes the viewer's scope from the stored session, with the same permission functions the web pages use (`src/server/auth/permissions.ts`). The client never says what it may see.
- **A copy holds exactly what its viewer may see on the web, and no more.** The rules are the web's (`docs/PROFILE_VISIBILITY.md`). Rows, columns and parts of values the web filters on the server are filtered before they leave the server.
- **Every table has a decision.** `src/sync/catalogue.ts` lists each table either as replicated (who receives which rows and columns) or as not replicated (and why). A table in neither list fails `tests/db/sync-catalogue.test.ts`.
- **The copy never computes shared data.** It applies what the server sent. Writes go to the server (§9). The read paths that write on the web write nothing on the device (`docs/2.0/PLAN.md`, phase 6), and the copy's session is read-only once migrated (`apps/desktop/src/platform/db-prepare.ts`): as the copy opens, the web's own migrations bring its schema up to the build's, all in one transaction (ADR 0017), and after that a write that a read path attempts fails instead of changing the copy. Every writer asks to write (`BEGIN READ WRITE`): storing what the server sent (§7: applying, snapshot pages, the scope, retention, emptying the copy). Nothing else writes to it, and no change waits on the device (§9). A copy that cannot be used is deleted and made again, never mended in place (ADR 0017).
- **Nothing implies freshness it does not have.** The copy knows how far it is synced, and the interface says so (§11).
- **Nothing shows without the server.** A member's data shows only after the server has answered at start and a pull has been applied, and only while the last applied pull is less than 10 minutes old. Within those 10 minutes a member can move between pages. After them, every window is locked until a pull applies (ADR 0022). Only an applied pull resets that age: the refresh, the action call and the sync's refusals do not. The copy makes pages fast; it does not make the app work without a connection.
- **Server changes are additive.** One table, one index and triggers that never fail a write they observe. Changing local retention never deletes anything on the server.

## 2. What is copied

| Tier | Tables | How |
|---|---|---|
| A, shared reference | `teams`, `patches`, `champions`, `champion_skins` | Every signed-in account that finished first-time setup |
| B, roster and statistics | `players`, `users` (linked accounts only), the champion and role pools, `riot_accounts`, `account_matches`, `account_mastery`, `account_champion_history`, `rank_snapshots`, the lineup tables | By scope (§3), redacted (§4) |
| C, on demand | `match_details`, `match_timelines`, `match_multikills`, `last_known_ranks`, the global builds tables | Read through the server when a page needs them, kept locally once read, and dropped when the server changes them (§10, **Plan**) |
| Never | sessions, failed sign-ins, invites, activation codes, erasure records, the server's job and usage tables, images (served by their routes), retired tables | Not copied. Admin pages read server state through the server |

Tier C holds most of the database's live data. Production stored about 45 MB of match records and 40 MB of timelines (`docs/HOSTING_USAGE.md`), several times that as text. Copying them to every device would cost more database egress than the plan allows.

Six tables are still **undecided** and so not copied: `app_settings` (a key allowlist is needed: branding and switches that pages read), `audit_events`, `permission_presets`, `matchup_notes`, `player_tags` and `team_bookmarks`. They are decided in the implementation phase (§14).

## 3. Scope

`syncScope` (`src/server/sync/scope.ts`) computes, for one session:

- **profile**: the players whose profile the viewer may open (`canOpenProfile`), limited to their own unless they hold one of the team workspace's view rights or are an administrator. A personal-use profile (`players.team_member` false) is its own player's and the administrators' only.
- **stats**: of those, the players whose statistics the viewer may see (`canViewPlayerStats`): their own, or everyone's with "view teammates' statistics". The rank is a statistic.
- **accounts**: the linked Riot accounts of the stats players. Games, mastery, champion history and rank history follow the account.
- **rights**: the team permissions the viewer holds (the lineup tables need "view the team"), **admin**, and **self** (the viewer's own player).
- **digest**: a hash of all of it.

A session that may not sync (none, or one still in first-time setup or owed a password change) gets no scope, as `requirePageAccess` would refuse its pages.

**A scope change reaches the copy on the next pull.** Every pull returns the current scope. The client deletes the rows that left it and reads in full whatever it gained (§7). So revoked rights, a member who leaves the team, or an account that moves to another player all take effect without the log having to describe rows the viewer may no longer see. SQL leaves the deleted values in PGlite's files, so after a narrowing, and after a pull that carries an erasure (§10), the copy is compacted or rebuilt (phase 9; ADR 0019, D4). At start, and when the lock lifts, nothing shows until such a pull has been applied. So a narrowing or an erasure made while the copy was hidden or locked never shows (ADR 0022).

## 4. Redaction

Three kinds, each declared per table in the catalogue and applied on the server when rows are read:

- **omit**: columns no device receives. On `users`: the password hash, the forced password change and its expiry, the last sign-in, the onboarding answers, the permission preset, custom capabilities, access groups, the retired Draft Lead flag and the certification account's mark. On `players`: the two retired public-profile columns, and the notes, which the website shows no other member (ADR 0019's D4 #3). The copy's column keeps its default (NULL where it has none): `writeRows` (`src/sync/apply.ts`) never writes it, even when a server built with an older catalogue sends it.
- **statsOnly**: columns sent only with the owner's statistics: the rank on `riot_accounts` (tier, division, LP, ranked wins and losses, queue, rank time). NULL for other viewers.
- **ownerOnly**: columns whose whole value only the row's own player receives. `players.social_links` keeps the links a member has not switched on to "Show publicly". Everyone else, administrators included, receives only the public links, as the web filters them (`src/server/repositories/profile.ts`).

The client applies the same rules again whenever its scope changes (`enforceScope`), so a viewer who loses statistics loses the ranks it held.

**Known limit.** A viewer learns *that* a row it holds changed, from the row's `updated_at` and from the fact that it was sent again, never the hidden values. A teammate without statistics sees a teammate's account row change when their rank changes, but not the rank.

## 5. The change log

`captureStatements` (`src/server/sync/capture.ts`) creates `sync_log` and three statement-level triggers per replicated table:

- An **entry** is: an identity `id`; `xid`, the writing transaction's 64-bit id (`pg_current_xact_id()`); the table; the row's key as a JSON array; `op`, "u" (the row exists now) or "d" (gone); and `owner`, the player or account the row belongs to.
- **The triggers read the statement's transition tables.** A bulk write logs in one insert.
- **An update that changes nothing a copy holds logs nothing.** The comparison leaves out omitted columns, so a sign-in, which writes `last_login_at`, logs nothing.
- **An update that changes a row's owner logs a delete** under the old owner and an upsert under the new one.
- **The log holds keys, not rows.** A pull reads each changed row's current state, so a row written ten times between two pulls is sent once.

**The cursor and its horizon.** A client's cursor is (xid, id). A pull returns only entries of transactions older than every transaction still running: `xid < pg_snapshot_xmin(pg_current_snapshot())`. Transactions commit in any order, so a younger transaction can commit before an older one that is still running. Without the horizon, a pull could hand out a cursor past the younger one's entries, and the older one's entries would then land below a cursor already given out and be skipped for ever. With it, every entry below a returned cursor belongs to a finished transaction. The open-transaction test (§13) holds this on real Postgres, and fails when the horizon is removed.

**Pruning.** `pruneLog` deletes old entries and records the newest deleted position as a floor in `app_settings`. A cursor below the floor is told to start again from a snapshot (`resync: "floor"`).

**Restores.** A database restored from a backup has transaction ids from an earlier point. A cursor above the server's current `pg_snapshot_xmax` cannot be from this database, so the client starts again (`resync: "foreign"`). **Plan:** a database identity stored at migration time and returned with every response, compared by the client, catches the restore case this check cannot: a restore taken long enough after the cursor.

## 6. Protocol

Shared by the server and the client (`src/sync/protocol.ts`, version 1):

- **start**: the cursor to continue from after a snapshot (the horizon taken before the snapshot is read), the scope and the tables to read.
- **snapshot page**: one table's rows for the viewer, in key order after a given key, up to 1,000 at a time (5,000 at most). With an owner list, only those owners' rows, always within the scope. Each page carries the digest of the scope it was filtered by: the server computes the scope on every call, so a page read after the scope changed says so (§7).
- **pull**: from a cursor, up to 2,000 log entries (10,000 at most). The response carries the next cursor, whether there is more, the scope and, per table, the rows to write and the keys to delete. A row that changed but is now outside the viewer's rows (a filter or the retention window) is sent as a delete.

**Rows travel as arrays** in the order of the response's column list. The client ignores any table or column it does not know. A column the client has and the server did not send gets its default (or NULL) on a new row and keeps its last value on an existing one; where that default or NULL breaks one of its constraints, the write fails (§14). So a table or column that the server has and an older client does not is harmless only while that client stays behind: once it updates past that migration, rows synced before keep the new column empty until they change again, and the new table's earlier rows are never read. A re-keyed table, and a client whose schema or catalogue is ahead of the server's, can fail too (§14).

## 7. The client

`syncNow` (`src/sync/client.ts`) is to run in the desktop against its own PGlite database (phase 9; today the tests run it in Node):

1. **First start, or a resync:** empty the copy, read every table the viewer receives (a table the client does not know is skipped), and continue from the start cursor.
2. **Each pull:**
   - save the part of the saved scope that the returned scope still holds (`heldScope`), before anything is removed;
   - apply the returned scope (`enforceScope`);
   - apply the changes in one transaction;
   - read in full whatever the returned scope holds beyond the saved one (`scopeGrowth`);
   - save the cursor and the scope;
   - pull again while the server says there is more below its horizon, up to `maxPulls` pulls (50 by default). The report says whether the run caught up (`complete`) and which cursor it reached. A resync always gets at least one pull after its snapshot, which continues from the cursor taken before the snapshot was read.

**The saved scope never claims more than the copy holds in full.** Each pull reads in full whatever the server's scope holds beyond the saved scope. Each write commits on its own, so a run can stop between any two of them (the app closes, the connection drops), and the scope can change while a run reads. So:

- **Before the copy is narrowed** to a pull's scope, the saved scope is narrowed with it: the players, accounts and rights both scopes hold, the administrator flag only if both have it, and the viewer's own player only if it is unchanged. If the run stops after rows were removed, those rows are read again in full when they come back into scope. Rows that never change have no log entry to bring them back, so without this they would be lost for good while the sync reported success.
- **A read counts only if every page was filtered by the scope it was read for** (the page's digest). Otherwise the saved scope leaves out what the read was for, and the next pull reads it again. On a first start with such a page, the saved scope holds nothing that depends on the viewer, and the first pull reads all of it again.
- **One run at a time per copy** (the store's `exclusive`). Two runs at once could each save a scope whose rows the other removed. On the desktop the lock must hold across windows, which share one copy through the database worker (`navigator.locks`, as the worker's own election does).

**Applying** (`src/sync/apply.ts`):

- **Read-write.** The copy's session is read-only (§1), so each write to it asks to write: applying a pull, a snapshot page, the scope and emptying the copy run in `copyWrite`, retention in its own read-write transaction. `tests/db/sync-protocol.test.ts` syncs copies that are read-only, as on the device.
- **A transaction of its own.** Inside another transaction a write would be a savepoint: its request to write would be ignored, and replica mode would outlast it. So `copyWrite` and `pruneRetention` refuse to run inside one.
- **Replica mode.** Inside the apply transaction, `session_replication_role = replica` turns off the copy's triggers and foreign-key checks, because rows arrive in any order and a parent may be outside the viewer's scope.
- **Order.** Deletes go children first, writes parents first.
- **Unique keys.** These stay enforced. An incoming row whose unique value a local row with another key still holds means that local row is stale, so it is removed; its own change arrives in the same pull or a later one. The case is a Main label moving between two accounts, within one pull or between two snapshot pages.
- **Sign-out.** **Plan** (phase 8): signing out is to delete the copy's folder with phase 7's deletion, and clear WebView2's profile data (ADR 0004; ADR 0019, D4). Nothing deletes the copy at sign-out yet. `clearCopy` only empties the tables with SQL, which leaves old rows in PGlite's files until they are overwritten, so sign-out must not rely on it. **At rest**, the copy is protected by the Windows account and device encryption, with no encryption inside the app, and ADR 0019's additions (D4).

## 8. Retention

The copy keeps the current ranked season by default, and never less than the longest period any page aggregates over. Pages that read the current season must see all of it.

- **Snapshots and pulls take a window start.** Older rows are not sent; an old row that changes is sent as a delete.
- **Pruning is local.** `pruneRetention` removes older rows from the copy only, in one transaction, with the copy's own cascades on.
- **The server keeps everything.** Nothing the client does deletes server data; `tests/db/sync-protocol.test.ts` counts the server's rows before and after.

## 9. Writes (the action call is built; the rest is **Plan**)

The prototype's pages called server actions against the local database (P1). Since phase 6 the desktop calls them on the server (ADR 0012). In the product:

- **Every write is a server action run on the server** (built, ADR 0012): the build replaces each `"use server"` module with stubs, which post to `POST /api/desktop/actions/run`. The server runs the same action with the desktop session. The action guards (`src/server/actions/guards.test.ts`) and the permission checks apply unchanged.
- **The copy is updated by the pull that follows the write.** The action's answer carries the cursor it wrote at (built): every change-log entry of the write lies below it. The sync client pulls until it reaches that cursor before the page renders again (phase 9). Until then the page renders again from a copy that does not yet hold the write (`PLAN.md` §8).
  - The cursor comes with every action that may write, a failed one's included: every write, and the three reads marked `stores` in the catalogue, which store what they fetch from Riot (a game's record, its timeline and the ranks shown in it).
  - It is one past the newest completed transaction (`pg_snapshot_xmax`), so a pull reaches it only once every older transaction has ended, unrelated ones included. A long transaction elsewhere delays the page's refresh; phase 9 bounds the wait.
  - Work an action defers with `after()` runs once the answer is sent, so its writes lie above the cursor and come in a later pull. Three actions start an account's sync that way: `finishSetupAction`, `createPlayerAccountAction` and `completeProfileAction`. Nothing is lost.
- **A write that cannot reach the server is refused at once,** with a clear message. The form keeps its input and offers to try again. Nothing is queued, stored for later or replayed (ADR 0022). `offline` means nothing was sent, so trying again is safe. After `no-answer`, the change may or may not have been saved, and the member checks first, until phase 12's call id makes trying again safe (ADR 0012).
- **Nothing on the device has to survive a crash.** The copy keeps PGlite's default durability, fsync off: it holds nothing the server lacks, so a copy that a crash or a power loss leaves unusable is replaced and filled again from the server (ADR 0017).
- **Writes behave as the website's.** The server's current rows and the web's own checks decide. A desktop page is at most one pull behind, as a web page shows what it loaded. So a write made on a page that is behind can overwrite a teammate's newer value, as on the web, unless its action guards against that. Consequential writes (the lineup, the roster, permissions, accounts, admin and anything others rely on; † in the catalogue) therefore carry the value the page saw. The shared action refuses the write if the row has changed, for both clients (phase 10): no blind last-write-wins for consequential data.

## 10. On-demand data (**Plan**)

Tier C is too large to copy to every device (§2). The device fetches it when a page needs it, through a fetch that repeats the page's own permission check, built with this cache in phase 9 (ADR 0012), and keeps it in two forms:

- **A game's rows** (its record, its timeline and its multikills) go into the local tables of the same name, redacted as §4 says, so the web's own loaders read them together with the rest of the copy. The least recently used are evicted past a size limit.
- **Cross-game answers** (Encounters and the like) read many games and players, so the server computes them. The device keeps the last answer of each, with the time it was fetched.

**A stored game can change on the server**, so nothing cached is assumed valid for good:

- an erasure, a member's or one for a Riot deletion request, rewrites the record and the timeline of every game the person shared with others, and deletes the games only they played (`src/server/privacy/erasure.ts`);
- the backfills complete a record's figures and a timeline's events later (`src/server/accounts/figures-backfill.ts`, `match-timeline.ts`, `timeline-backfill.ts`).

So the cache follows the change log:

- **The on-demand tables get the change capture of §5**, logging keys and never content. The triggers see every insert, update and delete, whichever code path makes it. On its next pull a device drops the cached rows of each key it is sent, and fetches them again when a page next needs them, so no change waits for a cache to expire. SQL leaves the dropped values in PGlite's files, so the server marks an erasure's entries, and the device compacts or rebuilds its copy after the pull that carries them (§3).
- **The entries are scoped like the reads they invalidate.** A device is told about a game only when its member's scope includes an account that played it. A game deleted outright loses its `account_matches` rows in the same transaction; those deletes reach the device, which drops any cached game that nothing in its copy refers to any longer.
- **A pull that names a game rewritten or deleted also drops every kept cross-game answer**, since any of them may have read it. A new game drops none: a kept answer is labelled with its time anyway.
- **A cross-game answer is never shown as current from the cache.** The page asks the server again. While the answer is on its way, or for the 10 minutes §1 allows after the last applied pull, it shows the kept answer with its time, as §11 says.
- **A fresh snapshot empties the cache** (a device away longer than the log keeps entries, §5).

Without a connection, a page that needs a game the device does not hold says so ("Not kept on this device") rather than showing less as if it were everything.

The plan before 9 Dec 2026 said that a stored game never changes, so a cached one would stay valid. The feature inventory found the erasure's rewrites (`docs/2.0/FEATURE_PARITY.md`, "Erasure"), and this section replaced it.

## 11. Status and freshness (**Plan**)

A run reports whether it caught up with the server's horizon (`complete`) and the cursor it reached; one stopped by its pull limit says so. The status is to record when the copy last caught up, saved with the sync state, so that a restart does not show the copy as current.

The interface shows when the copy was last brought up to date, whether a sync is running, and, after a failed attempt, what failed and when the next attempt runs (§1). Pages that the web marks with a freshness state keep it, computed from the copy's own sync time, not the server's clock. A page never shows cached data as current when the last sync is older than its freshness rule allows.

## 12. Costs

**Measured** on 9 Dec 2026 with `scripts/sync-measure.ts`: local PostgreSQL 16 (production's engine), the demo roster (9 players, 277 stored games), and the server's CPU measured in its own process.

| | Sent | Server CPU (sync code) |
|---|---|---|
| First sync, a member who sees everyone | 195 KB in 17 requests, 34 KB gzipped | about 45 ms |
| Idle pull (nothing changed) | 1.2 KB | about 2 ms |
| Pull after one account refresh (10 games, 8 mastery rows, a rank reading) | 5.3 KB | about 9 ms |

**Size per row as sent:**

| Table | Size per row |
|---|---|
| `account_matches` | 388 B |
| `riot_accounts` | 443 B |
| `players` | 339 B |
| `champions` | 224 B |
| `rank_snapshots` | 175 B |
| `account_champion_history` | 117 B |
| `account_mastery` | 92 B |

A log entry stores in about 280 B with its index.

**What the triggers add to writes:**

| Write | Added |
|---|---|
| Inserting 100 games | about 1 ms |
| Rewriting 48 mastery rows that changed | about 1.5 ms |
| Rewriting 48 mastery rows that did not change | about 0.5 ms (and nothing logged) |

**At production's volume:**

- **Games.** Production stored 4,951 account games at the audit of 3 Nov 2026. At 388 B a row that table is about 1.9 MB, and a member's whole first sync is estimated at 2.5–4 MB of database egress, about a fifth of that over HTTPS. That is a few percent of the 120 MB daily egress budget per first sync, once per device; a restore that makes every device start again costs it once per device. A hidden copy is kept for its member's next sign-in, so a daily sign-in pulls only the changes. A PC whose encryption is not confirmed keeps its copy in memory, and pays a first sync each time it loses it, under a limit of its own (ADR 0021, ADR 0022).
- **Pulls.** Pulls cost little egress, and their CPU follows the cadence. An existing endpoint of the same shape, the freshness poll, costs 7–8 ms of CPU a call on a production-like build (`docs/HOSTING_USAGE.md`, "8–9 Nov 2026"). At about 10 ms a pull:

| Clients, interval, active hours | CPU-seconds a day | Share of the budget |
|---|---|---|
| 10 clients, every 60 s, 8 hours a day | about 48 | 10% |
| 10 clients, every 30 s, always on in the tray | about 290 | 60% |

The second line is not affordable.

**Cadence (decided for the implementation):**

- Pull on start (the start's first pull is part of its gate, ADR 0022), on focus, after the device's own writes, and when a page asks for fresher data.
- While a sync the member started is running (a new account's history), pull every 10–30 seconds, as the web's freshness polls do.
- Otherwise back off to every few minutes while a window is visible, never more than 8 minutes apart, whatever pace or `wait` the server sends. So a connected window never reaches §1's 10 minutes. Visible means not minimised, not hidden, and the Windows session not locked; focus does not matter.
- After a failed attempt, while a window is visible, try again after 5, 10, 20 and 40 seconds, then every 60 seconds until 10 minutes after the first failure, then every 5 minutes. Also try at once on Try again, on return to the window, and when the system reports the network back, at most once every 10 seconds.
- Never pull while the window is minimised or hidden. On return it pulls until it has caught up (§7: a run stops at its pull limit and says so).

**The idle fast path (decided).** A pull from a session whose rights are unchanged, with no log entry at all since its cursor, needs neither the scope queries nor the row reads. It answers with the new cursor alone, after the session check.

**Cold starts are the larger risk.** A cold instance costs about 0.6 s of CPU (`docs/HOSTING_USAGE.md`), sixty idle pulls. The sync endpoint gets a small bundle of its own. Its cold and warm costs are measured on the local production-build harness, whose figures only estimate Vercel's; Vercel's own figures come from production after D8 (ADR 0019, D7). A slower pace saves CPU only while pulls stay warm. Phase 9 measures the share of pulls that land cold at 180 s and at 480 s (ADR 0022).

## 13. Tests

`tests/db/sync-protocol.test.ts`:

- **The oracle.** Each check compares a copy with an oracle written in the test from the web's rules, not from the sync code. It covers the profile and statistics sets, the team rows, the rank, private links and omitted columns. The copy must match row for row and value for value.
- **The copies.** The server has the change log, the demo roster and its games, and a personal-use player with two accounts. Each copy is its own in-memory PGlite database. The transport recomputes the scope on every call and passes every payload through JSON, as the endpoint will.
- **What it covers:**
  - a first sync for a member, a member without statistics, a personal-use player and an administrator;
  - requests for tables, owners and columns outside the scope;
  - replaying the whole log equals a snapshot;
  - inserts, updates and deletes;
  - updates that change nothing log nothing;
  - a teammate who leaves the team and returns;
  - statistics granted and revoked;
  - an account that moves to another player;
  - a Main label that moves within one pull and between snapshot pages;
  - the retention window, with the server's rows untouched;
  - a pruned log, a cursor from another database and a malformed cursor;
  - a sync that stops after it narrowed the copy (the app closes), for a teammate who leaves and returns, a team right, teammates' statistics and the viewer's own player: each is read in full again when it returns;
  - a scope that changes while a pull's gain is read, and while a copy starts;
  - two syncs started at once on one copy;
  - a table that a newer server sends and the client does not know;
  - a sync stopped by its pull limit, which says it has not caught up, and a resync met on the last allowed pull, which still pulls after its snapshot;
  - on Postgres only, a transaction still open while a younger one commits, both while a copy pulls and while a new copy starts;
  - each sync write refusing to run inside another transaction.
- **Mutation checks (9 Dec 2026).** Each of these breaks fails the suite:
  - removing the horizon;
  - removing the rank's redaction;
  - removing the private links' filter;
  - skipping the client's scope enforcement;
  - starting a copy past a transaction still open: the start cursor at a fresh transaction id, or at the snapshot's xmax (phase 6's review);
  - removing the nested-write refusal (phase 6's review);
  - from phase 6's second review round, 12 mutants of the client's recovery: no save before the copy is narrowed; ignoring the pages' scope digest; trusting a first start or a growth read made under another scope; no pull after a resync's snapshot; reading tables the client does not know; never reporting `complete`; the held scope keeping the viewer's own player or the administrator flag; the held scope taken as the next one; no lock per copy; the server sending no digest. The last needed its own assertion, that a sync which caught up saves the server's scope: without it the client stayed correct but read every table again at every pull.

`tests/db/sync-catalogue.test.ts` holds the catalogue against the migrated schema:

- every table classified once;
- every named column real;
- keys equal to the primary keys;
- every other unique index declared;
- omitted columns writable without a value;
- no secret-looking column sent;
- owners following real foreign keys;
- parents listed before children.

Run them with `pnpm vitest run tests/db/sync-protocol.test.ts tests/db/sync-catalogue.test.ts`. Prefix `TEST_DATABASE_URL=postgres://uniiverse:uniiverse@127.0.0.1:5432/uniiverse` to run them on Postgres, which adds the two open-transaction checks. At phase 6's exit: 22 passed and 2 skipped on PGlite, 24 passed on Postgres 16. After its second review round: 29 passed and 2 skipped on PGlite, 31 passed on Postgres 16.

## 14. Before the sync ships

Each item is part of the sync implementation phase (`docs/2.0/PLAN.md`), with one independent security review of the whole diff:

- **Classify the six undecided tables**, and review every replicated column against what the web shows each viewer. Known questions:
  - `riot_accounts.history_backfill` and `sync_cursor` tell how many games an account has collected and when its newest was. For viewers without statistics they should reduce to the status the Riot Accounts tab shows.
  - Who sees `users.is_admin` and `users.is_active`. ADR 0019's D4 settles the rest: `players.notes` leaves the copy (phase 8), and `users.username` reaches only its own account and administrators (phase 9).
  - The lineup tables reach only members who may see the Team page, but the web shows the current lineup's roles on the Players directory, profile headers and Leaderboards to members who may see players or teammates' statistics. Their copies hold no lineup, so the device shows no roles there. Likely: the current lineup's slots also reach those members, without its substitutes and the saved lineups.
- **The migration** for `sync_log` and its triggers, with the grants block of `docs/DATABASE_PERMISSIONS.md`. Additive; applied to production only after a fresh verified backup and the owner's approval.
- **The endpoints** (start, snapshot, pull) with the desktop's bearer session, the idle fast path, request limits and the database identity check.
- **Version handling.** The protocol number, and the minimum client version, which the server already requires (ADR 0018, as corrected by ADR 0025: `MIN_DESKTOP_VERSION` in `src/server/desktop/client-version.ts`, which the proxy checks: a 426 `outdated` on every desktop endpoint but sign-in, sign-out and the update check). It turns older desktops away, so it is the lever for a key change (below); the sync pauses while a desktop is outdated, and `RELEASING.md` gives the rule for raising the minimum (phase 16, AW3). It says nothing of a desktop ahead of the server, or of one that updated past a migration. The review of phase 6 measured these cases (each reproduced on PGlite and PostgreSQL 16):
  - **A desktop ahead of production.** Its bundled migrations or catalogue are newer than production's, which waits for a verified backup and the owner's approval. A replicated column that allows no NULL and has no default fails every page of its table and every pull that carries one of its rows, even rows the copy already holds (Postgres checks the proposed row before `ON CONFLICT` makes it an update); a new CHECK fails the pages and pulls that carry a row it refuses; a new unique index over a defaulted column fails when two such rows meet. A pull's changes are one transaction, so a failed pull applies none of them, in any table (rows that left the scope are still removed), and the cursor does not move: the copy stops syncing until production migrates (each run fails; none reports success). A failed first start leaves the copy partly filled, with no saved state. A table the server does not list stays empty, and a scope that grows into it fails every pull. Rule: production applies every migration and catalogue change a desktop build carries before that build reaches anyone, for every candidate and update. Check: the server sends its schema level (its newest migration), and a client ahead of it writes nothing and says why.
  - **A desktop that updates past a server migration.** Columns it ignored stay empty on rows synced before, until each row changes again, and a newly replicated table's earlier rows are never read. After a local migration or a catalogue change, the client resyncs or reads the affected tables in full again: the copy's migrations report the tables they touched (`applied`, ADR 0017).
  - **A table whose key moves to other columns** (a surrogate id, say; a primary key over the columns already used changes nothing on the wire). Keys travel in the order of the catalogue's key, so an older desktop's deletes match nothing; an updated desktop's own migration gives the rows it holds local values for the new key, so its deletes miss too. Either way the copy keeps rows the server deleted, and the report still counts them as deleted. Such a key change is a protocol change: older desktops are turned away and every copy resyncs.
  - **A table the client does not know** is skipped (the first start reads only what the client knows; applying ignores the rest).
- **Columns the server's build knows (privacy).** The server sends every live column that its running catalogue does not omit. After a rollback below a release that omits a new column, that column would reach devices, and newer desktops would store it. The server sends only the columns its own build knows (its compiled schema or a per-table list), and the client leaves out its own catalogue's omitted columns (`writeRows` does since phase 8's D4 #3). Part of the sync's security review.
- **Tier C**: the change capture on the on-demand tables, the cache and its invalidation (§10), with a test that, after an erasure on the server and the device's next pull, none of the person's game data remains in the copy's files, not only in its tables.
- **The status interface** (§11: when the copy last caught up, saved with the sync state; and the connection state that §1's rule reads, with the age held by the shell), the desktop's lock per copy across its windows (§7, `exclusive`), and D4's parts that need the sync (ADR 0019): compacting or rebuilding the copy after a narrowing or an erasure, and deleting at the next start a copy hidden longer than 30 days, or longer than the log's retention if that is shorter (ADR 0022). Before its first pull the copy holds no team, and the member pages fail ("The team has not been synced to this device yet."): the first sync's progress shows instead of pages until it is done.
- **The local copy's contracts** (ADR 0017). Phase 8: the seal records the account; sign-out and a different member delete the copy through `deleteCopy` once the worker has ended, and fail rather than leave a previous member's copy; an expired session leaves the copy sealed and unopened. This phase: the sync state lives inside the copy, written in each pull's own transaction, so a replaced copy, or one a power loss set back, never pairs with another copy's cursor; a new copy gets its snapshot behind the first sync's progress; the opening's checks add the cursor's sanity (its form, the protocol, the digest and the server's origin); and per-table counts are recorded with each sync and compared at idle, for the truncated heap that the opening check misses. Phase 13: the check's cost on a 300 MB copy, and whether to add a deep check. Phase 16: an update keeps the web view's profile, uninstalling removes the copy with the app's data, and a release that replaces every copy is weighed against the egress budget.
- **Clearing the read path's caches** after each apply, after emptying the copy (a resync) and at sign-out: the in-memory caches (`cachedFor` in `src/server/observability/cache.ts`, and the modules registered with `registerLocalCache`), so no page shows rows older than its copy. A team cached before the copy was emptied would otherwise hide "not synced" (ADR 0013). (Applying already writes in read-write transactions, §7.)
- **Log pruning** in the daily maintenance job. The retention is a cache policy: a copy older than the log needs a fresh snapshot anyway, so the retention weighs the log's size against the egress of fresh snapshots (ADR 0022). It starts at 30 days (`CHANGE_LOG_RETENTION_DAYS`). A device away longer starts again from a snapshot. Nothing prunes the log today (`pruneLog` has no caller outside tests). A hidden copy is deleted at the next start once it has been hidden longer than 30 days (`HIDDEN_COPY_MAX_DAYS`, in the build), or longer than the retention if that is shorter (ADR 0019, D4; ADR 0022).
