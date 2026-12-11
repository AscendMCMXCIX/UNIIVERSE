# Phase 9, what the copy holds: the catalogue, scopes and the column review (final design)

**Status.** Final design for phase 9's first area, revised after the skeptic's challenge (F1 to F9, section 10). ADR 0020 rates synchronisation, permissions, privacy and data integrity as high risk, so this area gets full review depth. Everything else in it is kept as small as the rules allow.

**Sources.**
- Code was read only, never edited, built or run: /home/user/uniiverse-p7, branch 2.0/phase-7-desktop-foundation, commit 74a4a02. Code paths below are relative to that folder.
- Phase 7's unmerged lanes, read with `git show`:
  - 2.0/phase-7-local-copy at 8695755;
  - 2.0/phase-7-windows-ci at 8acfd90.
- Docs from 2.0/phase-7-decision-register at 2192df0.
- Phase 7's designs in /home/user/p7-designs, and phase 8's in /home/user/p8-designs: server.md, desktop-session.md, local-protection.md.
- The windows-2025 runner readme, read on 11 Dec 2026.

No personal data appears below.

**Memory.** One stored note shaped this design (it came from memory, not from the repository): scale review depth to risk, and avoid engineering ceremony. Hence full depth for privacy and integrity, and no extra machinery anywhere else.

---

## 1. Scope

For every table and column the copy could hold, this design decides:
- whether it reaches a device;
- for which viewers, and with which value;
- how the server and the client each enforce that;
- how changes to the rules reach copies already made;
- what the copy keeps over time;
- the test that shows each property.

**PLAN.md §8 rows (phase 9) closed here:**
- the six undecided tables and the column review, the on-demand tables included;
- the server must send only the columns its build knows, and the client must drop what its own catalogue forbids;
- narrowing the catalogue does not reach copies already made;
- retention keyed on `captured_at`;
- widening not recorded, and `pruneRetention` firing the copy's triggers;
- the lineup tables' audience;
- `matchup_notes` and `player_tags`;
- the multikill rates row;
- `data_refresh_status`.

**Contracts phase 7 handed to phase 9, met here** (/home/user/p7-designs/local-db-lifecycle.md:418-423; PLAN-phase7.md:867):
- the client digest is built from the copy's own migrated columns;
- tables touched by a local migration are resynced before they are shown as current;
- per-table counts are compared when idle.

**Phase 8 handoffs, met here:**
- `players.notes` stays out of the copy;
- the scope over-share fix is made here.

**Not in this area** (the other two phase 9 lanes):
- the capture triggers;
- the endpoints, request limits and the internals of the idle fast path;
- the database identity;
- log pruning;
- the client's status model, cadence and backoff.

Where my rules need something from those lanes, section 3.12 states it as a requirement.

---

## 2. What exists today (file:line)

**The sync module** (phase 6, merged into the phase 7 branch)

`src/sync/catalogue.ts`:
- Audience kinds (:24-32). `ReplicatedTable` has `omit`, `statsOnly`, `ownerOnly`, `rows`, `unique` and `retention` (:41-63).
- REPLICATED (:80-150):
  - players omit `public_profile` and `public_name`; `social_links` is ownerOnly (:85-92);
  - users require `player_id` not null, with an omit list (:100);
  - riot_accounts rows are `owner_type = 'player'`, with rank columns statsOnly (:114-122);
  - retention runs on `account_matches.game_creation` (:123-128) and `rank_snapshots.captured_at` (:135-141);
  - the lineup tables need view-team (:142-149).
- NOT_REPLICATED (:167-203):
  - `uniiverse_migrations: "server"` (:178);
  - the on-demand entries (:181-188);
  - six "undecided" (:197-202): app_settings, audit_events, permission_presets, matchup_notes, player_tags, team_bookmarks.
- `syncedColumns` drops `omit` only (:210-213).

`src/sync/protocol.ts`:
- `SYNC_PROTOCOL = 1` (:11).
- ScopeView (:36-44).
- Each page carries the digest of the scope it was filtered by (:78-81).

`src/sync/apply.ts`:
- `copyWrite` runs under replica, read-write, and refuses nesting (:43-60).
- `writeRows` writes only the columns both sides know, deletes rows on unique conflicts, then upserts (:67-90).
- `enforceScope` loops over REPLICATED only (:130-164).
- `heldScope` and `scopeGrowth` (:175-212).
- `pruneRetention` runs with triggers on, and nothing calls it (:219-235).

`src/sync/client.ts`:
- `clearCopy` deletes the REPLICATED tables only (:81-85).
- The first sync enforces scope after the snapshot (:106).
- A pull enforces before applying (:127-128), and not again after the growth reads (:133-142).

**The server side of the sync**

`src/server/sync/scope.ts`:
- `TEAM_VIEW_RIGHTS` includes view-matches (:24).
- `syncScope` (:46-61).
- The digest is sha256 of [userId, self, admin, rights, profile, stats, accounts] (:59).

`src/server/sync/capture.ts`: sync_log (xid8, tbl, k jsonb, op, owner, at), with RLS. The held projection drops `omit` columns only (:101-105).

`src/server/sync/pull.ts`:
- `rowConditions` (:20-31), `rowJson` (:38-52).
- Snapshot and pull columns are `syncedColumns(live columns)` (:90, :190).
- `logFilter` (:122-137); the floor (:150-151); the horizon (:161-165).
- A changed row now outside the viewer's rows is sent as a delete (:209-210).
- `pruneLog` (:233-247).

`tests/db/sync-protocol.test.ts`: the oracle repeats scope.ts, view-matches included (:63-77), and repeats retention by `captured_at` (:96).

`tests/db/helpers.ts:10-17`: the default database is in-memory PGlite; `TEST_DATABASE_URL` selects a real PostgreSQL.

**Gates and audiences**

`src/server/auth/permissions.ts`:
- "view-players: … linked Riot accounts" (:59).
- STANDARD_PLAYER holds all four view rights (:87).
- `isAdmin` (:154), `canViewPlayerStats` (:201), `canOpenProfile` (:213).

Pages:
- `src/app/(app)/players/[id]/layout.tsx:20-23`: your own profile always opens; a teammate's needs view-players.
- `matches/page.tsx:41-53`: view-matches, and an empty state without statistics.
- `players/page.tsx:32`: view-players. `leaderboards/page.tsx:29`: view-teammate-stats. `team/page.tsx`: view-team.

Match windows:
- `src/server/actions/match-history.ts:51-58`: a teammate's match window needs view-teammate-stats and `mayOpenProfile`.
- `src/server/auth/profile-access.ts:18-24`: `mayOpenProfile` checks team membership, not view-players.
- Windows are opened from Leaderboards record games (`src/components/leaderboards/record-game.tsx:14`) and from Team Matches (`src/components/matches/together-details.tsx:207-208, 496`).

`src/server/players/game-audience.ts`:
- The rule (:6-25): members are named by their linked Riot ID; a member's rank is one of their statistics (owner decision, 4 Nov 2026).
- `namesMembers` (:46), `gameAudience` (:52-72).

`src/server/matches/compositions.ts:105-115`: `teamMembersByPuuid` joins riot_accounts to current members.

`src/server/players/riot-names.ts:29-63`: the linked Riot ID is used only when name and tag are non-empty (:44). Otherwise, for readable PUUIDs, the newest stored game's recorded name is used.

`src/server/players/match-history.ts`:
- Refine options are filtered by `with + against > 0` (:347-360).
- `storedRankReadings(others minus hidden)` (:394-411); the match window does the same (:815-819, :888-890).

`src/server/players/participant-ranks.ts`:
- `last_known_ranks` is read for every id passed (:72-85).
- `RANK_LOOKUPS_PER_DAY = 1_000` (:48); the rank-checks job (:339).

`src/server/players/history-members.ts:30-89`: Refine counts come from members' account_matches.

`src/server/accounts/refresh.ts:105-131`: `newestGameAt` comes from account_matches. `src/components/ui/data-status.tsx:75` shows it only when present.

`src/server/matches/played-together.ts:80-110`: the together games (two or more current members). `matches/page.tsx:134-142`: marks on together games, and shares of current members only.

**Privacy**
- `src/server/privacy/tokens.ts:9-11`: "no key material is ever sent to the database". `:20-36`: erasureKey, tokenOf, keyCheckOf.
- `src/server/privacy/erasure.ts`:
  - participants are redacted in shared games (:609-623);
  - exclusive games are deleted (:636-641);
  - the multikill rates are cleared (:648);
  - `last_known_ranks` rows are deleted by raw PUUID, and opponent accounts too (:651-654).
- `src/server/accounts/sync.ts`: `sync_error` quotes another account's Riot ID (:255-260). `sync_cursor` is the time of the last successful read (:354).

**Schema**
- `src/server/db/schema/accounts.ts`:
  - `game_name` and `tag_line` are NOT NULL (:22-23);
  - `puuid` is unique, and (platform, game_name, tag_line) is unique (:57-58);
  - `last_known_ranks.puuid` is the primary key (:193);
  - a GIN index covers the participants' PUUIDs (:233);
  - `match_multikills.puuid` (:256);
  - `frames.p` is keyed by PUUID (:333).
- `src/server/db/schema/team.ts`: players; `notes` is NOT NULL with default `''`.
- `src/server/db/schema/ops.ts:38-46`: brand_assets has `data bytea NOT NULL`, with no default.

**Ranks and retention**
- `src/domain/ranked-year.ts`: `RANKED_YEAR_START` is a fixed floor, 8 Jan 2026 (:86). `YEAR_RESET_LEAD_DAYS = 21` (:93).
- `src/domain/season.ts:50-60`: Season 2026 is the floor, and earlier supported seasons stay while games of them exist.
- `src/server/accounts/match-lp.ts:18, 31-57`.
- `src/server/accounts/rank-history.ts:58-63`: each unchanged reading moves `confirmed_at`. The rank watch runs 288 times a day (docs/HOSTING_USAGE.md:434).

**Leaderboards**
- `src/server/leaderboards/multikill-rates-store.ts:222`: on the desktop, a stored row that cannot be used gives "not-stored".
- `src/server/leaderboards/recent-view.ts:578, 597-605`: the board then falls back to the role basis.
- docs/TEAM_LEADERBOARDS.md:73 (the fallback, said on the page) and :79 (98 against 118).

**Phase 7, unmerged** (2.0/phase-7-local-copy)
- `apps/desktop/src/platform/db-check.ts`:
  - a present but empty ledger means every migration is pending (:83-99);
  - CATALOGUED includes NOT_REPLICATED (:110);
  - only first pages are checked (:115-120).
- `src/server/db/migrator.ts:22-26, 56-64, 84-96`.
- `drizzle/0000_init.sql:1`: `CREATE TYPE` with no IF NOT EXISTS.
- `apps/desktop/src/platform/db-prepare.ts:56-67`.
- `apps/desktop/src/platform/copy-lifecycle.ts`: classify (:87-88); `MAX_AUTO_REBUILDS_24H = 2` (:175); `CopyStop("limit")` (:273); rebuild (:301).
- `apps/desktop/e2e/local-database.spec.ts`.
- /home/user/p7-designs/local-db-lifecycle.md:88-91, 130-134, 418-423, 470-476. PLAN-phase7.md:515-532 (7o) and :867.

**Phase 8 designs**
- server.md: §3.10, `GET /api/desktop/session`; §3.12, `CHANGE_LOG_RETENTION_DAYS = 30` in src/sync/protocol.ts.
- local-protection.md: §3.11, `notes` is omitted and writeRows drops omitted columns; §3.12, retentionDays from the server's facts.
- desktop-session.md:
  - deleteCopy at sign-out and when another member signs in;
  - the snapshot is refreshed with each sync "from phase 9" (:852);
  - phase 9 adds its sync paths (:557).
- No phase 8 design makes the view-matches over-share fix.

**The Windows CI**

`.github/workflows/desktop.yml` (2.0/phase-7-windows-ci):
- Triggers: `pull_request` (:50), with a paths filter (:57) that has no `tests/`, and `workflow_dispatch` (:70).
- The Windows job (:170-176, 75 minutes) runs typecheck, `pnpm --dir apps/desktop test:unit` (:239-241), clippy, `cargo test`, the demo image, the Chromium headless shell specs (`test:e2e`, :263-265), `tauri build --no-bundle`, the WebDriver build and the native check on WebView2.
- `apps/desktop/scripts/desktop-workflow.test.ts` holds the triggers and the paths list.

docs/2.0/DECISION_REGISTER.md:305-306: the push trigger on `2.0/windows-check/**` was removed on 10 Dec, and restoring it needs the owner (criterion 9). Until the file is on main, a run by hand goes through GitHub's API.

**The windows-2025 runner image** (https://raw.githubusercontent.com/actions/runner-images/main/images/windows/Windows2025-Readme.md, read on 11 Dec 2026):
- Image version 20261129.346.1.
- PostgreSQL 17.12 only: service `postgresql-x64-17`, Stopped and Disabled; PGBIN `C:\Program Files\PostgreSQL\17\bin`; PGDATA `C:\PostgreSQL\17\data`.
- No PostgreSQL 16.
- Node 22 is the image default; the workflow installs Node 24.

---

## 3. The design

### 3.1 Invariants

1. **Allowlist.** Every column of every table the device stores (replicated or cached on demand) has a rule. A column without a rule is never sent, and CI fails until it is classified.
2. **The server decides.** Rows and columns come from the session the server re-reads on each request. The client applies the same rules again:
   - to every row it writes;
   - to everything it already holds, after any scope or rule change.

   The client can only delete or blank, never add.
3. **Build-known columns.** The server sends only columns its compiled schema lists. The client stores only columns its own catalogue allows.
4. **No raw PUUID on the device**, in rows or in keys. Stand-ins are made in the server process, and the key never enters the database.
5. **Narrowing is immediate and in place.** Rows outside the rules are deleted and forbidden columns blanked, in one transaction, before any page renders. Nothing still allowed is emptied to make room for a refill.
6. **Parity or silence.** A desktop page shows the web's figure, or leaves it out and says why. It never shows a different one.
7. **Local only.** No sync path deletes or changes server data.
8. **Emptying touches only what the sync writes.** It works from an explicit list and never touches the migration ledger. Sign-out deletes the copy (phase 8).

### 3.2 Audience sets

`syncScope` (src/server/sync/scope.ts) computes these on every start and every pull, the idle fast path included.

| Set | Who | Holds | Gate (evidence) |
|---|---|---|---|
| S | every session that may sync | team-wide rows | signed in, setup done (scope.ts:46-47) |
| self | everyone | own player, own user, own accounts | own profile always opens (layout.tsx:20-22) |
| R roster | view-team, view-players or view-teammate-stats; admins | current members (`team_member`, `archived_at` null; listPlayers, team.ts:144-153) | team/page.tsx, players/page.tsx:32, leaderboards/page.tsx:29 |
| K kept lineup players | as R | players in the current lineup's slots who are not current members (archived or personal-use). The lineup's readers keep them visible (team/overview.ts:50; getActiveLineupProfiles, team.ts:476-480). Their profile rows only: no accounts, no statistics | as R |
| D directory | view-players; admins | profiles that open: team members, archived included; personal-use profiles for admins | layout.tsx:23; permissions.ts:59, 213 |
| St stats | view-teammate-stats holders: R ∪ D; admins: all; self always | whose statistics are held | permissions.ts:201 |
| L linked | derived | accounts (`owner_type` player) of D ∪ St ∪ self | — |
| SA stats accounts | derived | accounts of St | — |
| **CA co-accounts (new)** | non-admins without view-players | accounts of current members whose PUUID appears in a held game of an SA account | game-audience.ts:6-25, 46; actions/match-history.ts:51-58; profile-access.ts:18-24 |
| **C co-players (new)** | as CA | players of CA accounts outside R ∪ K ∪ D ∪ self | as CA |
| LU lineup slots | as R | every slot of the current lineup (its players are in R ∪ K); others only their own slot | players/page.tsx:38; service.ts:93,119; profile-header.ts:27-33 |
| T substitutes | view-team; admins | the current lineup's substitutes | roster.ts; team/page.tsx |
| M bookmarks | view-matches **and** view-teammate-stats; admins | bookmarks the web shows (3.4) | matches/page.tsx:41-53, 134-142 |

**Why CA exists (F3).** The web names a current member in any game on a profile the viewer may open, and uses that member's linked Riot ID for the OP.GG link (game-audience.ts:9-15; riot-names.ts:44). Two groups of viewers hold no directory but see such games:

- **Without statistics.** These viewers open only their own games, so CA is the members who played with them.
- **With statistics but without view-players.** These viewers open teammates' match windows from Leaderboards record games and Team Matches (actions/match-history.ts:51-58 needs view-teammate-stats and `mayOpenProfile`, which checks team membership only). So CA is the members who appear in any held game of a current member. That is every member account with a held game.

Without CA, the first group sees teammates as strangers. Both groups get a stored game's older Riot ID where the web shows the linked one. That is a different value, which breaks invariant 6. The judged design missed the second group.

**When CA is computed.** Only for non-admins without view-players. A viewer without statistics also needs their own player to be a team member (`namesMembers`, game-audience.ts:46).

```sql
-- CA for one viewer: $team, $oa = SA account ids, $from = heldFrom - 2 days (ms)
SELECT ra.id AS account_id, ra.player_id
FROM riot_accounts ra
JOIN players p ON p.id = ra.player_id
WHERE ra.owner_type = 'player' AND ra.puuid IS NOT NULL
  AND p.team_id = $team AND p.archived_at IS NULL AND p.team_member
  AND EXISTS (
    SELECT 1 FROM match_details d
    WHERE jsonb_path_query_array(d.participants, '$[*].puuid') @> jsonb_build_array(ra.puuid)  -- GIN, accounts.ts:233
      AND d.game_creation >= $from
      AND EXISTS (SELECT 1 FROM account_matches am WHERE am.match_id = d.match_id AND am.account_id = ANY($oa::uuid[])));
```

It uses existing indexes only. It costs database time only, not Active CPU, and only for restricted viewers (STANDARD_PLAYER holds all four rights).

**The over-share fix.** `TEAM_VIEW_RIGHTS` becomes view-team, view-players and view-teammate-stats. view-matches alone opens nothing: without statistics, Matches shows an empty state (matches/page.tsx:41-53). The fix is made here only; task #33 must not repeat it.

**ScopeView, protocol 2.** `SYNC_PROTOCOL = 2`; no desktop has shipped.

```ts
export interface ScopeView {
  userId: string;
  self: string | null;   // own player id
  admin: boolean;
  rights: Permission[];  // SCOPE_RIGHTS held
  roster: string[];      // R, player ids
  kept: string[];        // K
  directory: string[];   // D
  stats: string[];       // St
  coPlayers: string[];   // C
  linked: string[];      // L, account ids
  accounts: string[];    // SA
  coAccounts: string[];  // CA
  digest: string;        // sha256 over every field above, base64url, 22 characters
}
```

The client sends its held digest. The server returns the ScopeView only when the digests differ, so the idle answer stays the cursor alone (ADR 0009).

### 3.3 The rule model, redaction, stand-ins and build-known columns

**Rule kinds** (src/sync/catalogue.ts; every column must be listed):

```ts
type SetName = "S" | "self" | "R" | "K" | "D" | "St" | "L" | "SA" | "C" | "CA" | "LU" | "T" | "M" | "statsHolder";
type Fallback = { null: true } | { default: true } | { literal: string | number | boolean | null }
  | { uniqueText: "@" | "~" } | { epochIfSet: true };
type ColumnRule =
  | { kind: "send" }                                   // every holder of the row
  | { kind: "never"; fallback?: Fallback }             // never selected; the copy stores the default or fallback
  | { kind: "to"; sets: SetName[]; by: "player" | "account" | "user"; else: Fallback }
  | { kind: "standIn"; path?: string }                  // a PUUID column, or a JSON path holding PUUIDs
  | { kind: "reduce"; fn: "historyBackfill" | "setupDone" | "demoMark" | "publicLinks" };
interface TableRule {
  table: string;
  key: string[];
  rows: RowRule;                  // set membership of the row's owner, plus static filters
  columns: Record<string, ColumnRule>;
  retention?: "games" | "readings";
}
```

**Row rules are SQL, built once in src/sync/rules.ts.** They are bound to the sets as array parameters. The same builder produces:
- the server's snapshot and pull filters (pull.ts `rowConditions`);
- the client's `DELETE … WHERE NOT (rule)` on PGlite.

So one implementation serves both databases.

**Column rules are applied by `redactRow`** (new src/sync/redact.ts) to each row:
- the server applies it after reading;
- the client applies it again in `writeRows` before storing.

For rows the client already holds, the generalised enforce turns each column rule into one guarded UPDATE.

```sql
-- the client, under replica, after a scope change: Riot IDs outside D ∪ self ∪ CA
UPDATE riot_accounts SET game_name = '~' || id::text, tag_line = ''
 WHERE NOT (id = ANY($d_self_ca::uuid[])) AND tag_line <> '';
-- the stand-in check on stored values
UPDATE riot_accounts SET puuid = NULL WHERE puuid IS NOT NULL AND puuid !~ '^~1\.[A-Za-z0-9_-]{22}$';
```

**Fallbacks** must satisfy the copy's NOT NULL, unique and CHECK constraints. The catalogue test inserts two fallback rows per table into a migrated PGlite copy. The forms used:
- NULL;
- the column default;
- `''`;
- `'@' || id` and `'~' || id`, both unique;
- the epoch when a value is set.

**Stand-ins** (new src/server/sync/stand-in.ts, server only) mirror tokens.ts:20-36:
- `key = HMAC-SHA256(sessionSecretValue(), "uniiverse:sync-stand-in:v1")`.
- `standIn(puuid) = "~1." + base64url(HMAC(key, "puuid:" + puuid)).slice(0, 22)`. `""`, which marks an erased participant, and NULL are kept as they are.
- `keyId = hex(HMAC(key, "key-check")).slice(0, 16)`.
- They are applied to:
  - riot_accounts.puuid;
  - `last_known_ranks.puuid`, in rows and in delete and invalidation keys;
  - `match_details.participants[*].puuid`;
  - `match_timelines.participants[*].puuid` and the keys of `frames.p`.
- The client stores a PUUID-bearing value only if it matches `^~1\.[A-Za-z0-9_-]{22}$`, is `""`, or is NULL. Otherwise it stores NULL and counts a refusal; a cached game holding such a value is refused whole.
- A secret rotation changes `keyId`. That changes the stand-in tables' digests, which refills riot_accounts and drops the on-demand cache.

**Build-known columns** (new src/server/sync/schema-columns.ts):
- `schemaColumns(table)` is the database names of `getTableColumns` over src/server/db/schema, intersected with the live columns (src/sync/columns.ts), minus `never`.
- This replaces `syncedColumns(table, live)` at pull.ts:90 and :190.
- The client writes only columns that both its catalogue allows and its copy has.

### 3.4 Decisions, table by table

S, self, R, K, D, St, L, SA, C, CA, LU, T and M are the sets of 3.2. "Others" is what every other holder of the row receives.

**teams, patches, champions, champion_skins.** Rows: S. Every column is sent. Evidence: getOrCreateTeam runs on every page; the shell's patch (src/server/ops/shell.ts:28-31); the champion lists.

**players.** Rows: R ∪ K ∪ D ∪ self ∪ C.

| Columns | To | Others | Evidence |
|---|---|---|---|
| id, team_id, display_name, team_member, archived_at | all holders | — | listPlayers (team.ts:144-153); teamMembersByPuuid reads id, name, team, membership (compositions.ts:105-115) |
| primary_role, secondary_role, additional_roles, group, sort_order, created_at, featured_champion_id, featured_skin_num, card_accent, card_style, card_banner_version | R ∪ K ∪ D ∪ self | NULL; `'[]'`; `'main'`; 0; the epoch | directory, Team, Leaderboards and profile cards; C rows only need a name in a game |
| updated_at | R ∪ K ∪ D ∪ self | the epoch | the autosave version (team.ts:563-576) |
| riot_id | self | NULL | read only by the owner's /welcome (welcome/page.tsx:53) and by Admin → People (admin/people/page.tsx:40, online only) |
| social_links | self | public links for R ∪ K ∪ D (catalogue.ts:73); NULL for C | profile header; roster.ts filters links |
| notes | never | default `''` | ADR 0019 D4 item 3 (phase 8, local-protection.md §3.11) |
| public_profile, public_name | never | defaults | retired (catalogue.ts:89-90) |

**users.** Rows: `player_id` not null, with the player in R ∪ K ∪ D ∪ self. C gets no users rows: the game card reads none.

| Columns | To | Others | Evidence |
|---|---|---|---|
| id, player_id, avatar_version, is_active | all holders | — | avatar URLs (profile.ts:107-109); roster.ts:174; players/page.tsx:49 |
| setup_completed_at | self | NULL if NULL, else the epoch | setupPendingPlayerIds reads only IS NULL (team.ts:132-133) |
| username | self | `'@' || id` (unique; '@' cannot occur, users.ts:49) | headerIdentity drops it (profile-sections.tsx:69-89); others' only on admin pages |
| display_name | self | `''` | no member-side reader of another user's |
| role, is_admin | self | `'player'`, false | others' only in admin components; the shell uses the session |
| password_hash, must_change_password, temporary_password_expires_at, last_login_at, setup_progress, permission_preset_id, custom_capabilities, access_groups, draft_lead, created_at, updated_at | never | defaults | the existing omit list (catalogue.ts:100) |

Capabilities reach the desktop in phase 8's session snapshot, never from these columns.

**player_champion_pools, player_role_pools.** Rows: R ∪ K ∪ D ∪ self. Every column is sent. Evidence: "roles, champion pools" (permissions.ts:59); Team fit (roster.ts:121-196).

**riot_accounts.** Rows: (L ∪ CA) with `owner_type = 'player'`.

| Columns | To | Others | Evidence |
|---|---|---|---|
| id, owner_type, player_id, platform, platform_source | all holders | — | knownRiotIds reads platform and its source for OP.GG (riot-names.ts:35, 44) |
| puuid | stand-in for all | NULL stays NULL | equality with participants (game-audience.ts, match-history.ts:394-411) |
| game_name, tag_line | D ∪ self ∪ CA | `'~' || id`, `''` | linked Riot IDs on profiles (view-players) and in games the viewer may open (3.2); unique (platform, game_name, tag_line), accounts.ts:58 |
| label, sync_status | L | `demo` kept, otherwise the default (`'main'`, `'never'`) | demo filter (riot-names.ts:37); account panels and Leaderboards' sync state for L |
| sort_order, role, created_at, resolve_attempts, last_sync_at, sync_cursor | L | defaults, NULL, the epoch | describeAccountSync (account-status.ts:61-81); getMatchSyncStatus (refresh.ts:105-131); orderAccounts (rank-history.ts:99, 160) |
| sync_error | D ∪ self | NULL | quotes other Riot IDs (sync.ts:255-260); Leaderboards read only the state |
| history_backfill | L, reduced | NULL | `{season, startedAt, completedAt, queues: {all: {offset: Σ, done: all}}, previous: previous && {season, completedAt, queues: {}}}`; the readers (account-status.ts:61-81, overview.ts:207-214) |
| tier, division, league_points, ranked_wins, ranked_losses, rank_updated_at, rank_queue | SA | NULL | withoutRank (repository.ts:62-64) |
| puuid_resolved_at, riot_id_checked_at, updated_at | never | NULL, the epoch | admin diagnostics and server jobs only |

**account_matches, account_mastery, account_champion_history, rank_snapshots.** Rows: SA, with retention (3.7) on account_matches and rank_snapshots. Every column is sent, including `summarised_at`, `extra_stats` and `confirmed_at`.

**Lineup tables.**
- **lineups:** only the row with `is_current`, to S. getCurrentLineup (team.ts:328-334); `is_current` is set only at insert.
- **lineup_slots:** current lineup only. LU gets every slot; everyone else gets only the slot where `player_id = self`.
- **lineup_substitutes:** current lineup only, with the player in R, to T. The Team page shows a substitute only while they are a bench member (roster.ts:125-130), so the extra condition changes nothing the web shows, and it leaves no row pointing at a player the copy lacks.

**app_settings.** Rows are allowlisted keys only. Every other key is filtered at capture, so lease writes never reach the log. Columns sent: key, value, updated_at.

| Key | To | Evidence |
|---|---|---|
| branding, resources | S | branding.ts:22-31; resources/page.tsx:17 |
| riot_assets, riot_build_data, riot_shard_names, champion_abilities | S | static Riot data (assets.ts:16,24; shard-names.ts:65; abilities.ts:60) |
| multikill-champion-rates | statsHolder (view-teammate-stats; admins), reduced (below) | the Multikills board (src/server/leaderboards/recent-view.ts:459-476). Not anonymous as stored: pool counts, with raw player ids and the last erasure's mark (below) |
| every other key | never | ability_range_review (admin only); riot-credential; leases and job marks; privacy:erasures; sync_log_floor |

**multikill-champion-rates on the member path** (revised after step 4a, 11 Dec 2026; the rule before is in catalogue-privacy.before-4a.md:437). The stored value is more than anonymous counts:
- `seasons.*.rows` are anonymous counts of the comparison pool, per champion and position;
- `seasons.*.own` and `seasons.*.matches` are keyed by raw player ids (src/domain/multikill-champion-rates.ts:86, :93). They hold every member of the team when the season was worked out (src/server/leaderboards/multikill-rates-store.ts:194), with each member's share of the pool (`own`) and, for each member with a game, their match count (`matches`);
- the top level holds `clearedAt`, the ISO time an erasure last cleared the rates, and `generation`, how many erasures have cleared them (src/server/leaderboards/multikill-rates-row.ts:27-30). `clearMultikillRates` also sets the row's `updated_at` to that time (:51-59).

Sent as stored, every stats holder would receive the exact time of an erasure, which members otherwise never receive (`privacy:erasures` is never sent). A stats holder without view-players would also receive the ids of members archived since the computation, who are outside their St (3.2). So this key's `value` and `updated_at` get one reduction, `multikillRates`, which `redactRow` applies on the server and again on the client (3.3):
- `clearedAt` and `generation` are dropped, and `updated_at` is sent as the epoch;
- every `seasons.*.matches` is dropped;
- every `seasons.*.own` keeps only the keys in the viewer's St;
- the rest is sent as stored, and nothing is added.

What pages show does not change. The board reads `rows` and the `own` entries of the members it scores: `forMember` (multikill-champion-rates.ts:311-321) is called with each current member's id (recent-view.ts:336, :459-476), and current members are in every stats holder's St. `matches`, `clearedAt`, `generation` and the row's `updated_at` are read only by the server's store and daily refresh (multikill-rates-store.ts:152-154, :205-229, :324-330). The desktop never stores or works out the rates (:270).
- **Narrowing.** When St shrinks (an archive, a lost right), W5 applies the reduction to the held row in place: one row, read, reduced and written back in the same transaction (3.8).
- **Widening.** When St grows (a restore, a right granted), the growth reads (3.8) read this row again, so a returning member's `own` entry is back at the next pull, before the rates change. The row has no owner, so `scopeGrowth` reads it by key.
- **Digest.** The reduction is part of app_settings' rules, so its digest changes and devices refill that table once (3.8).
- **Residuals.** `computedAt` stays: it is when a season was worked out. After an erasure, the next one is the next web load or daily refresh, never the erasure's time. The cleared row (`seasons: {}`) still reaches an open app at its next pull, as the erasure's other effects do (3.9). So the app can tell that some erasure happened within a pull, but not its exact time or how many there have been.
- **Elsewhere,** when plan:phase9 is written: 3.3's `reduce` list gains `multikillRates`; 3.8's growth reads gain this row's read by key; the code comments that call the stored value anonymous (multikill-champion-rates.ts:26-28, :60-61; multikill-rates-row.ts:23; multikill-rates-store.ts:17-20) are corrected with the code.

**Tests**, each failing on the rule as it stood:
- `tests/db/sync-privacy-scan.test.ts`, "No erasure mark in the multikill rates". Rates are stored for two seasons, and a fixture subject with stored games is erased with the test's clock at a fixed time T (the erasure clears the rates only when it removes games: src/server/privacy/erasure.ts:648). A statistics-only viewer (view-teammate-stats without view-players) pulls; the daily refresh works the rates out again (`refreshMultikillRates`); the viewer pulls again. After each pull, the held value has no `clearedAt`, `generation` or `matches` key, its `updated_at` is the epoch, and T's ISO text is in no text or jsonb value of the copy. Before: the first pull stores `clearedAt` T, `generation` 1 and `updated_at` T.
- `tests/db/sync-audience.test.ts`, "Multikill own keys follow St". The rates are worked out with members A, B and X, then X is archived with no new computation. After the next pull, the statistics-only viewer's `own` has no key for X and none outside its St, and the standard viewer (X in D, so in St) keeps X's entry. Then X is restored, with the stored row unchanged: the statistics-only viewer's next pull brings X's entry back. Before: X's entry and `matches` reach both viewers. The P2 oracle states this row per viewer.
- `src/sync/redact.test.ts`, "multikillRates": it drops `clearedAt`, `generation` and every `matches`; keeps the `own` keys in St and drops the others; adds no key for a member of St who has no entry; applied twice, it equals applied once; it sets `updated_at` to the epoch for this key only.
- `apps/desktop/e2e/read-paths.spec.ts` (P9): with X archived and its entry dropped, the statistics-only member's Multikills figures equal the web's.

**brand_assets.** Rows: S, where `kind NOT LIKE '%@web'`.
- kind, animated, updated_at: sent. loadAssetMeta builds the image URLs (branding.ts:10-19).
- content_type: `''`.
- data: never selected; the copy stores `'\x'`.
- width, height: NULL.

The desktop image source never reads `data` from the copy (phase 7's image lane).

**team_bookmarks (F7).** The row rule matches what the web shows: marks on together games, plus shares of current members (matches/page.tsx:134-142; played-together.ts:80-110). Viewers: M.

```sql
-- $members: current members only (listPlayers' rule, without the lineup's kept players)
t.player_id = ANY($members::uuid[])
OR EXISTS (SELECT 1 FROM account_matches am JOIN riot_accounts ra ON ra.id = am.account_id
           WHERE am.match_id = t.riot_match_id AND am.champion_id IS NOT NULL
             AND ra.owner_type = 'player' AND ra.player_id = ANY($members::uuid[])
           GROUP BY am.match_id HAVING count(DISTINCT ra.player_id) >= 2)
```

- id, team_id, riot_match_id, player_id, created_at: sent.
- created_by_user_id: kept only when it is the viewer's own id, otherwise NULL. canRemove compares it with the session (matches/page.tsx:136).
- note: never. Nothing reads it.

The copy holds M viewers' account_matches for every current member, so the client evaluates the same rule.

### 3.5 Never on the device (NOT_REPLICATED, with reasons)

- **secret:** sessions, auth_failures, activation_codes, invites, privacy_erasures.
- **server:**
  - brand_upload_chunks, job_runs, db_egress_daily, web_vitals_daily, static_digests, global_build_cursors;
  - data_refresh_status. app-shell.tsx:29 and :31 declare its fields, which are shown in Admin Mode only; the status line comes from §11's sync status.
  - uniiverse_migrations. It is the copy's own ledger, so emptying never touches it (F1).
  - **sync_log** (new). It exists in the copy once capture is a migration; copy writes run under replica, so it stays empty.
  - **audit_events.** Read only by admin/audit/page.tsx:4 and admin/page.tsx:6.
  - **permission_presets.** Read only by admin/people pages. Capabilities come in the session snapshot.
  - **match_multikills** (was on-demand). A PUUID per row; read only by multikill-rates-store.ts, multikill-audit.ts and perf-probe.ts.
- **answer:** global_build_names, global_build_population, global_build_totals, global_builds. Kept only inside cross-game answers (ADR 0011), never as rows.
- **image:** user_avatars, player_card_banners. brand_assets moves to replicated, metadata only.
- **retired:** development_objectives, development_plans, ranked_blocks, ranked_games, ranked_profiles, **matchup_notes** (nothing reads or writes it since 1 Dec 2026) and **player_tags** (no reader in src).

### 3.6 On-demand rows: match_details, match_timelines, last_known_ranks (F2)

**Fetching.**
- These rows are fetched through the page's own permission check (SYNC.md §10; the page rows are phase 10's).
- The answer holds:
  - the game's match_details and match_timelines, with every PUUID turned into its stand-in and `""` kept;
  - the `last_known_ranks` rows of the game's participants, less the audience's hidden members (`gameAudience(profile, viewer).hidden`, the call the web page makes), with their stand-ins;
  - the scope digest the answer was computed under.
- Strangers' ranks are included. Hidden members' ranks are never sent. This is the loader's own set (match-history.ts:410, 815, 888), not `seen.ranks`.

**Storing.** The client stores an answer only if:
- its scope digest equals the held one;
- every PUUID-bearing value passes the stand-in check.

It is stored in one write transaction (W4, 3.8).

**Dropping** happens in the transaction that learns each of these:
1. An ADR 0011 game invalidation drops that game's rows.
2. A `last_known_ranks` key, as a stand-in s, drops the rank row s and every cached game whose participants include s. Those games are found through the copy's own GIN index. The page then fetches them again with fresh ranks, so an insert of a rank the device never held also takes effect.
3. **Any change of the scope digest**, narrowing or widening, drops every on-demand row and every kept cross-game answer. A stranger who joins the team, or a lost statistics right, can turn a cached rank into a hidden member's.
4. A change of `keyId` drops everything, and so does emptyCopy.
5. After any drop, garbage collection runs. A rank row survives only while a cached game's participants hold its stand-in:

```sql
DELETE FROM last_known_ranks r WHERE NOT EXISTS (
  SELECT 1 FROM match_details d WHERE jsonb_path_query_array(d.participants, '$[*].puuid') @> jsonb_build_array(r.puuid));
```

**Delivery of `last_known_ranks` changes** is a requirement on the capture and endpoint lanes:
- A key is turned into its stand-in in the server process.
- It reaches every device that may hold that row, and no other:
  - when the PUUID is a current member's linked account, the entry's owner is that account, so the existing owner filter sends it only to viewers whose SA holds it;
  - otherwise (a stranger, or an archived or personal-use account) the owner is NULL, in a "ranks" group sent to every syncing device of the team.
- A stand-in tells a device that holds no row for it nothing.
- Volume: at most `RANK_LOOKUPS_PER_DAY = 1,000` writes a day (participant-ranks.ts:48).

**The erasure.**
- Shared games are redacted to `""`, which invalidates the cached games through ADR 0011.
- `last_known_ranks` rows are deleted by raw PUUID; the device receives only the stand-in key.
- The end-to-end test asserts that the erased person's stand-in is absent from every table of every viewer's copy after one pull.

### 3.7 Retention

The window is set by the server: `heldFrom = RANKED_YEAR_START`, a fixed floor (8 Jan 2026, ranked-year.ts:86). It is sent in start and pull. Pages offer every season from Season 2026 on (season.ts:50-60), so the held data grows each year, as SYNC.md §8's own rule requires. SYNC.md §8's "current season by default" must change.

**Games.** Held when `game_creation >= heldFrom - 2 days`. Patch 16.1 games in UTC+ time zones start just before the date.

**Readings.** Held when in effect at or after `M = heldFrom - 21 days` (`YEAR_RESET_LEAD_DAYS`):
- every reading captured at or after M;
- the newest reading before M, per account and queue;
- the run of same-valued readings just before that one, which `mergeReadings` (lp-attribution.ts:150) merges.

On the server this is a window-function row filter. On the client it is the same SQL in enforce.

**LP needs no seam.** Every input the readers use is held:
- `lpForGames` clamps its games at RANKED_YEAR_START and anchors at the reading in effect 7 days before (match-lp.ts:18, 31-57), which is after M;
- `ladderChange` and `windowChange` need the reading in effect 30 days back (rank-history.ts:143-192);
- the ranked timeline keeps readings with `to >= RANKED_YEAR_START`.

**The oracle is written from the readers.** It replaces tests/db/sync-protocol.test.ts:96 with `heldReadings(all, M)`. A property test runs rankTimeline, rankChangesFor, ladderChange and lpForGames on the full readings and on the held ones, and expects the same answers. The generated sequences include:
- resets near the year start;
- gaps;
- confirmations;
- same-valued neighbours.

**Widening and narrowing.** heldFrom and M enter the digests of account_matches and rank_snapshots (3.8), so a move refills both tables. `pruneRetention` (apply.ts:219-235) is removed: retention is a row rule, and enforce applies it under replica.

### 3.8 Copies already made: digests, sync state, write paths, refill, emptying, counts

**Digests.**
- A table's digest is sha256 over canonical JSON (sorted keys, built from rule objects, never from file text, so CRLF checkouts cannot change it). It covers:
  - the key;
  - the row rule;
  - the rules for the build-known columns;
  - the retention bounds;
  - keyId, for stand-in tables.
- The server sends `tables: {name: digest}` from its own build.
- The client computes its own digest from its catalogue and the copy's migrated columns (phase 7's contract).
- The two sides are tracked separately, so differing builds do not loop.

**Sync state.** It lives inside the copy, in a desktop-created schema outside `public`:

```sql
CREATE SCHEMA IF NOT EXISTS desktop;
CREATE TABLE IF NOT EXISTS desktop.sync_state (id int PRIMARY KEY CHECK (id = 1), state jsonb NOT NULL);
```

- Web migrations do not create it.
- The catalogue tests and phase 7's CATALOGUED check skip it.
- Each write transaction writes it.

```ts
interface SyncStateV2 {
  protocol: 2; schemaLevel: string; serverOrigin: string; dbIdentity: string;
  cursor: string | null;             // xid8 as text
  scope: ScopeView | null;           // the held scope, saved before the copy is narrowed
  keyId: string | null; heldFrom: number | null;
  tables: Record<string, { server: string | null; client: string }>;
  refillPending: string[];
  counts: Record<string, number>;    // per replicated table, after each write transaction (F8)
  caughtUpAt: string | null;
}
```

**Write paths.** Every write runs under `copyWrite` (replica, read-write, one transaction).

| Path | Writes | Ends with |
|---|---|---|
| W1 apply (pull) | `writeRows` with `redactRow` | enforce over the written tables and their catalogue descendants; counts; state |
| W2 snapshot page (first sync) | same | same |
| W3 refill swap | `DELETE FROM t` (no cascade), then `writeRows` of every fetched page | enforce over t and its descendants; counts; digests; state |
| W4 on-demand answer | stand-in check (refuse the game otherwise), then `writeRows` | enforce over the on-demand tables |
| W5 narrow in place | enforce over every table; on-demand drop if the scope digest changed | counts; state (held scope saved first, as today) |
| W6 emptyCopy | `TRUNCATE <SYNC_WRITTEN> CASCADE` | state reset |

The enforce that ends every path is the client's own rules, with the held scope (F9).

**Refill: fetch first, then swap (F4).**
1. **Trigger.** The server digest or the client digest of t differs from the recorded one, or t's count differs (F8).
2. **At once, before any page renders, without waiting for the network:**
   - W5 narrows t in place by the client's rules;
   - t joins `refillPending`;
   - `caughtUpAt` is cleared, so the status says "not current".

   Pages stay available.
3. **Online:** fetch all of t's snapshot pages at a fresh horizon, without moving the pull cursor (the endpoint lane's table snapshot). They are held in memory: the largest table, account_matches, is about 1.9 MB raw at production's 4,951 games. If a page's scope digest differs, the fetch starts again (protocol.ts:78-81).
4. **W3 swaps the table in one commit.** Descendants are refilled only if their own digests changed. Their orphans are removed by the enforce that ends W3: every child row rule is expressed through the same sets as its parent's, so a child of an excluded parent is excluded.
5. When `refillPending` is empty and a pull has caught up, `caughtUpAt` is set.

Notes:
- A table the client lists but the server's answer omits is emptied in place and treated as complete.
- A table unknown to the client is ignored.
- The first-sync progress view is shown only for a copy that has never completed a first sync.

**emptyCopy (F1).**
- It replaces `clearCopy`.
- `SYNC_WRITTEN` = REPLICATED ∪ {match_details, match_timelines, last_known_ranks}. One `TRUNCATE … CASCADE` under replica, plus the state reset, in one transaction.
- CASCADE reaches only tables that reference SYNC_WRITTEN. In the copy those are never written, so they are empty. The catalogue test asserts that after a full first sync every `public` table outside SYNC_WRITTEN holds no rows, except the ledger.
- The ledger references nothing and nothing references it. The test asserts its rows are unchanged and that a reopen runs no migration.
- A foreign database or origin gets phase 7's deleteCopy. Sign-out and a member switch get phase 8's.

**Counts (F8).**
- `counts[t] = count(*)` for each replicated table, written at the end of W1-W3 and W5.
- Compared in phase 7's postcheck after opening, and after any pull that applied nothing.
- A mismatch refills t and clears `caughtUpAt`.
- Limit, inherited from phase 7 (local-db-lifecycle.md:470-476): an older file with equal counts is not detected.

**Growth reads.** When a set grows, `scopeGrowth` reads again every row whose owner joined a set that any row or column rule of its table depends on. For example, CA growing makes a stats viewer's account rows gain their Riot IDs.

### 3.9 Permission changes while signed in

| Change | What happens | When |
|---|---|---|
| A right granted or revoked; admin flag | Scope recomputed. W5 deletes rows and blanks columns that left; growth reads fetch what joined. The on-demand cache and kept answers are dropped. | next pull |
| Membership, archive, account moved or linked, a new co-played game | Captured changes or a new scope digest. Scope recomputed; C and CA follow; on-demand dropped on any digest change. | next pull |
| Erasure | Redacted games invalidated (ADR 0011); `last_known_ranks` stand-in keys delivered. | next pull |
| Deactivation, 24-hour expiry, sign-out | The bearer check refuses the session; the copy is hidden or deleted (phase 8). | next request |
| Capabilities that pages use | Phase 8's snapshot, refreshed with each pull. Rows commit first, then the snapshot, then pages re-render. | same pull |

### 3.10 The multikill rates on the desktop (F6)

When the stored row cannot be used (`reason: "not-stored"`, multikill-rates-store.ts:222):
- The desktop's Multikills board shows a notice in place of its scored table: the scores are worked out on the server and are not on this device yet.
- It does not switch to the role basis (recent-view.ts:578, 597-605).
- The rest of the page is unchanged.
- "failed" keeps the web's own labelled fallback, which is identical on both platforms.

The change: `service.ts` passes the reason, and `recent-view.ts` and the board component render the notice. Phase 10 may add an on-demand request that runs the web's own `loadMultikillRates` with store; the next pull then brings the row.

### 3.11 Messages

- **Start and pull answers** gain:
  - `tables` (server digests);
  - `keyId`;
  - `heldFrom`;
  - `scope` (only when the client's digest differs);
  - phase 8's session snapshot.
- **Pull requests** carry:
  - `cursor`;
  - `scopeDigest`;
  - `tablesDigest` (sha256 of the sorted recorded server digests);
  - `keyId`;
  - `heldFrom`.
- **The table snapshot request:** `{tables: string[], fresh: true}`. Its pages carry the scope digest and the table digest.
- **On-demand answers** carry their scope digest.

### 3.12 Requirements on the other phase 9 lanes

**Capture lane.**
- The held projection uses `schemaColumns − never`, so a change to an unsent column logs nothing, and the 20 MB `brand_assets.data` is never serialised.
- Static filters apply at capture, on both old and new rows:
  - the app_settings allowlist;
  - `@web` brand rows;
  - slots of non-current lineups.
- Owners match the row rules:
  - player for players, users, pools and bookmarks;
  - account for the account tables;
  - NULL for team-wide rows;
  - the `last_known_ranks` rule of 3.6.
- **Compaction (F5)** runs in the daily prune, before the capture migration goes to D8. It keeps the newest entry per (tbl, k, owner) among entries below the prune's own horizon:

```sql
DELETE FROM sync_log l USING (
  SELECT id, row_number() OVER (PARTITION BY tbl, k, owner ORDER BY xid DESC, id DESC) AS n
  FROM sync_log WHERE xid < pg_snapshot_xmin(pg_current_snapshot())) o
WHERE l.id = o.id AND o.n > 1;
```

  This is safe without raising the floor:
  - a pull's horizon never falls below an earlier xmin;
  - a pull that started before the delete still sees the old rows;
  - so any cursor at or above the floor still reaches the newest entry, and the pull sends current rows.

  No data is coalesced: `confirmed_at` keeps its exact values for LP (lp-attribution.ts:139, 232, 313).
- The end-to-end erasure test (ADR 0011).

**Endpoint lane.**
- `syncScope` runs on every request.
- The fast path answers with the cursor alone only when all of these hold:
  - the scope digest, `tablesDigest`, keyId and heldFrom are equal;
  - no visible log entry exists.
- A table snapshot does not move the cursor.
- Keys of on-demand tables become stand-ins in the server process.
- `pruneLog(db, now − CHANGE_LOG_RETENTION_DAYS)` with compaction.

**Client lane.**
- W1-W6 and the sync state v2.
- `registerLocalCache` is cleared after every write path and after emptyCopy (PLAN §8).
- The status is "not current" while `refillPending` is not empty or after a count mismatch.

### 3.13 Memory-only PCs (premise 8)

*Added in the rerun's delta revision, 11 Dec 2026.*

No field is withheld from a memory-only PC while the owner decides P8-M: the catalogue's rules apply as on any PC, and memory-only is the protection (encryption-gate.md §4.2, :759-785; PLAN-phase8.md:1475, :1553). If the owner answers otherwise, "not downloaded" or "display only" becomes a catalogue rule for memory-only PCs, for the fields encryption-gate.md §4.1 names (:725-758), with the costs its §4.2 states.

### 3.14 The certification account: sets, column map and id mapping (premise 13; high risk)

*Added in the rerun's delta revision, 11 Dec 2026. Code cited at f1c91e2, on the branch of the Sources line, later than 74a4a02. The design followed: certification-account.md §3.1–§3.4 (/home/user/p8-designs; filed as docs/2.0/CERTIFICATION.md).*

**High risk** (ADR 0021:30: a permissions and privacy change, so ADR 0020's high-risk review).

**This is the revision after step 4a** (11 Dec 2026), made with server.md §11 as revised after the same attack. "Step 4a's findings", at the end of this section, gives each finding, how it was checked, what changed and the test that fails first. The section as it stood before is kept in `/home/user/p9-designs/catalogue-privacy.before-4a.md`.

**What this section owns** (reconciled with server.md §11 before step 4a, and again after it, 11 Dec 2026). This section is the authority for the column map, the sets, the allowed paths of every sent JSON value, the value forms of sent values, the forms of mapped values (uuid pseudonyms, labels, match ids, PUUID stand-ins, day starts) with the window key W they are made under, and the pages' handoff to phase 10. server.md §11 is the authority for the protocol: the frozen data and its removals, keys and `del` keys, which tables send nothing, the order of what is sent, the digests and keyId with their window tag, the sealed `next` and pull cursor, the floor, the 400s, `asOf`, and the day model's certification line. Each refers to the other and restates nothing.

**Who decides.** The server decides this account's scope and projection. The copy holds only them, and nothing in the client decides either. The member path refuses it: `syncScope` is null for a certification session (8z). A separate `certificationScope` serves it only while its window is open; with none, the request gets the ended account's answer.

**The sets** (3.2's names). They are computed once, when the window's data is frozen (server.md §11.3), and afterwards only shrink. A member who leaves R, or an account that leaves L, is removed at the next start or pull, and stays removed for the rest of the window even if restored:

| Set | For this account |
|---|---|
| S | as members (3.4): teams, patches, champions, champion_skins, brand_assets metadata, and app_settings by key (below) |
| R | current members only: `team_member` true and `archived_at` NULL |
| D, St | R |
| K, C, CA, M | empty, whatever the rights |
| L, SA | R's accounts with `owner_type = 'player'` |
| LU, T | the current lineup's slots and substitutes whose player is in R |
| self | none: the account has no player |
| admin | false |
| rights | the four views: view-team, view-players, view-teammate-stats, view-matches (src/server/sync/scope.ts:24) |
| statsHolder | yes: view-teammate-stats is among the rights |

**Rule kinds.** Each column has exactly one:
- **send:** as a member holding these sets receives it (3.4), in its value form ("The value forms of sent values", below). A JSON value is sent only at its allowed paths, each leaf in its form (below).
- **never:** not selected, so it is in no row, key or pull. The copy stores the fallback in brackets.
- **fixed:** the value named, in every row. The client writes the same value whatever arrives.
- **pseudonym:** a form of the id mapping below. A uuid's kind is in brackets; a key column's kind is its own table.
- **day:** the first instant of its local date in the team's time zone, so dates read as members see them. The zone is `displayTimeZone()` (src/lib/format.ts:49), which the desktop also gets as the server fact `timeZone` (apps/desktop/src/platform/server-facts.ts:30-34). It applies to a timestamp, to epoch milliseconds (`game_creation`) and to an ISO string at a JSON path marked `day` (below). NULL stays NULL. The cut is made in the server process with the platform's time-zone data, and a test covers both DST transition days. When freezing, a value later than `asOf`, the start of the freeze's day (server.md §11.3), is frozen as `asOf`: only a clock's skew around midnight can make one.

The projection is never wider than the member rule for the same sets. This was checked column by column against 3.4. Where premise 13's general time rule meets a column members never receive (`users.created_at`), the column stays `never`. A `never` column whose default is `now()` stores the epoch, so the copy holds no time finer than a day.

**Nothing is fabricated.** A label visibly stands for a name. A cut value is NULL, or a default the pages never show. Pages show "Not shown to this account" for every figure that needs a cut value or the order of games within a day, and "As of" the freeze's date wherever they would say how fresh the data is (phase 10, from the session's `certification` flag and the answers' `asOf`: "What phase 10 must handle", below).

**The map: every column of every table.** It covers the 16 replicated tables at f1c91e2 (184 columns), the 3 tables this design adds to REPLICATED (17) and the 3 on-demand tables (24): 22 tables and 225 columns. The columns come from drizzle/meta/0076_snapshot.json, which agrees with the migrations' ALTER TABLE statements. Phase 8's `users.certification` makes 226. server.md §11.3's `certification_frozen` is server-only (`NOT_REPLICATED`: `"server"`), so it falls under "every other table" and adds no column.

| Table (columns) | Rows | send | pseudonym | day | fixed | never (the copy stores) |
|---|---|---|---|---|---|---|
| teams (6) | all | primary_pool_limit, secondary_pool_limit | id | created_at | name: `''` (no page shows it: below); updated_at: the epoch | — |
| patches (5) | all | id, ddragon_version, is_current, sort_key | — | first_seen_at | — | — |
| champions (16) | all | id, key, name, title, attack_range, partype, image_full, first_seen_version, last_seen_version, fingerprint, source, is_active; tags and info at their paths (below) | — | created_at | updated_at: the epoch | — |
| champion_skins (13) | all | champion_id, num, skin_id, name, first_seen_version, last_seen_version, is_active, kind, parent_num, splash_status, splash_signature | — | splash_checked_at | updated_at: the epoch | — |
| players (22) | R | primary_role, secondary_role, group, team_member, sort_order; additional_roles at its paths (below) | id; team_id (teams); display_name: the label | archived_at (NULL in R), created_at | featured_champion_id, featured_skin_num, card_accent, card_style, card_banner_version: NULL; updated_at: the epoch | riot_id (NULL), social_links (NULL), public_name (NULL), notes (`''`), public_profile (false) |
| users (20) | `player_id` in R | is_active | id; player_id (players); username: `'@'` + the id's pseudonym | — | display_name: `''`; role: `'player'`; is_admin: false; avatar_version: NULL; setup_completed_at: the epoch if set, else NULL; updated_at: the epoch | password_hash (NULL), draft_lead (false), must_change_password (false), temporary_password_expires_at (NULL), setup_progress (NULL), last_login_at (NULL), permission_preset_id (NULL), custom_capabilities (NULL), access_groups (`'[]'`), created_at (the epoch); phase 8's `certification` once 0077 adds it (its default; PLAN-phase8.md:656) |
| player_champion_pools (6) | player in R | slot, champion_id, position | id; player_id (players) | created_at | — | — |
| player_role_pools (5) | player in R | role, champion_id, position | player_id (players) | created_at | — | — |
| riot_accounts (28) | L | owner_type, platform, platform_source, resolve_attempts, label, sort_order, role, tier, division, rank_queue, sync_status | id; player_id (players); puuid: the stand-in; game_name: `'~'` + the id's pseudonym | rank_updated_at, last_sync_at, created_at; history_backfill: 3.4's reduction at its paths (below), three of them as the day | tag_line: `''`; league_points, ranked_wins, ranked_losses, sync_cursor: NULL; updated_at: the epoch | sync_error (NULL), puuid_resolved_at (NULL), riot_id_checked_at (NULL) |
| account_matches (23) | SA's games from the games bound (below) and before `asOf`: none of the freeze's day (server.md §11.3) | queue_id, champion_id, role, win, enemy_champion_id, patch, game_duration, kills, deaths, assists, cs, damage, vision_score, team_id, gold, wards_placed, team_kills, team_damage; extra_stats at its paths (below) | account_id (riot_accounts); match_id: the `CERT_` form | game_creation (ms), summarised_at | — | — |
| account_mastery (5) | SA | champion_id, level | account_id (riot_accounts) | last_played_at | points: 0, its default, never shown | — |
| account_champion_history (11) | SA | champion_id, role, queue_group, patch, games, wins, kills, deaths, assists | account_id (riot_accounts) | last_played_at | — | — |
| rank_snapshots (10) | none: hidden | — | — | — | — | all 10 |
| lineups (8) | the current lineup | is_current, is_saved | id; team_id (teams) | last_used_at, created_at | name: `'Active lineup'` (the column default, src/server/db/schema/team.ts:117); updated_at: the epoch | — |
| lineup_slots (3) | LU | role | lineup_id (lineups); player_id (players) | — | — | — |
| lineup_substitutes (3) | T | role | lineup_id (lineups); player_id (players) | — | — | — |
| app_settings (3) | the keys below | key; value: per key, at its paths (below) | — | — | updated_at: the epoch | — |
| brand_assets (7) | as members: `kind NOT LIKE '%@web'` | kind, animated | — | — | content_type: `''`; width, height: NULL; updated_at: the epoch | data (`'\x'`) |
| team_bookmarks (7) | none: hidden (M is empty) | — | — | — | — | all 7 |
| match_details (9), match_timelines (6), last_known_ranks (9) | none: the action call refuses their reads (8z) | — | — | — | — | all 24 |
| every other table, and any new one | none: hidden | — | — | — | — | — |

A table whose rows are none for this account, and any table the map does not list, sends no row, no key and no `del` (server.md §11.5).

**teams.name** is fixed because no page shows it. Only `getOrCreateTeam` reads it (src/server/repositories/team.ts:53-56), and the website's public pages use that only for the team's id (src/app/public/page.tsx:13-14; src/app/public/leaderboards/page.tsx:23-24; src/server/public/image-response.ts:13-14). Every team name a page shows is branding's `teamName` (src/server/public/team.ts:162; src/app/(app)/team/page.tsx:32; src/components/app-shell.tsx:174).

**app_settings key by key, and the allowed paths of every sent JSON value** (3.4's allowlist less `resources`). Each JSON value this account receives, under an app_settings key or in a column, is written as the skeleton of what is sent, as 3.4 writes history_backfill's reduction:
- `{a, b: …}` is an object with only these keys, and `{}` an empty one; `{*: …}` is a map, any key; `[…]` is an array, every element.
- A bare name, `{*}` and `[*]` hold leaves: a string, a number, a boolean or null. `day` is a leaf cut to the day, and `''` a fixed value. `| null` marks an object that may be null. Any listed key may be absent. Every leaf has a form ("Leaf forms", below).

Nothing outside the skeleton is sent: a key not listed is dropped, and so is a value of another type at a listed path, or a leaf that fails its form (an array element that fails is dropped whole), counted as `refused` (server.md §11.4). So a stored value with an extra path reaches this account without it (CI check 8).

| Value | What is sent | Notes |
|---|---|---|
| `branding` | `{productName, teamName, shortName, tagline: '', backdropLevel, accent, accent2, background, surface, highlight}` | The stored document (`brandingSettings`, src/domain/branding.ts:152-155). **A stated exception:** an administrator writes `productName`, `teamName` and `shortName`, and they are sent because the website's public pages show them to anyone (src/app/public/layout.tsx:23, :46, :49, :65, :94). `tagline` is sent as `''`: "Empty = no tagline anywhere" (branding.ts:35). The colours and the backdrop level are sent. No time and no id |
| `riot_assets` | `{version, format, items: {*}, spells: {*: {id, name}}, runes: {*: {name, icon}}, itemKinds: {done: [*], minor: [*]}}` | Data Dragon's names (src/server/riot/static/assets.ts:26-44; src/domain/build-path.ts:77-82). `shardNames` is never stored under this key (assets.ts:38-43) |
| `riot_build_data` | `{version, format, itemInfo: {*: {gold: {base, total, sell, purchasable}, tags: [*], from: [*], into: [*], depth, haste}}, spellCooldowns: {*: [*]}, spellCharges: {*}, runeSlots: {*: [[*]]}}` | assets.ts:47-76 |
| `riot_shard_names` | `{format, names: {*: {name, patch, source}}, read: {patch, source, at: day} \| null, last: {patch, at: day, ok}}` | shard-names.ts:71-79. Only the server's job reads the two times (`shardNamesDue`, :213-218) |
| `champion_abilities` | `{format, version, updatedAt: day, source, champions: {*: {championId, version, format, abilities: [{slot, id, name, icon, maxRank, cooldown: [*], charges, description, textHash, cost: [*], resource, range: [*], changed: {since, text, cooldown, cost, range} \| null}], tips: {ally: [*], enemy: [*]}, facts: {partype, tags: [*], stats: {*}, statsChangedSince} \| null}}}` | abilities.ts:83, :86-96; src/domain/champion-lookup/types.ts:11-105. `since` and `statsChangedSince` are game versions, not times |
| `multikill-champion-rates` | `{format, seasons: {*: {format, season, pull, rule, computedAt: day, current, poolGames, rows: [[*]], own: {<pseudonym of a served player>: [[*]]}}}}` | src/server/leaderboards/multikill-rates-row.ts:24-31; src/domain/multikill-champion-rates.ts:50, :57, :63-94. `own` is keyed by the players pseudonym, in pseudonym order (server.md §11.5), and kept only for served players: a removal re-sends the row without the removed player's entry (server.md §11.3). So leaveOneOutRates (:221-226) finds each member by the id the copy holds. Left out, as on the member path (3.4): `seasons.*.matches`, which only the server's refresh reads (multikill-rates-store.ts:330); `clearedAt` and `generation`, the time of the last erasure and the number of erasures, which only the server's store reads (multikill-rates-store.ts:153, :214, :325) |
| `resources` | never | The Resources page shows its defaults, as with no stored document (certification-account.md §3.2) |
| every other key | never | as for members |
| champions.tags | `[*]` | Data Dragon's classes (src/server/db/schema/riot-static.ts:31) |
| champions.info | `{attack, defense, magic, difficulty}` | riot-static.ts:34 |
| players.additional_roles | `[*]` | roles (src/server/db/schema/team.ts:27) |
| riot_accounts.history_backfill | `{season, startedAt: day, completedAt: day, queues: {all: {offset, done}}, previous: {season, completedAt: day, queues: {}} \| null}` | 3.4's reduction of src/server/db/schema/accounts.ts:71-87 |
| account_matches.extra_stats | `{doubleKills, tripleKills, quadraKills, pentaKills, largestMultiKill, largestKillingSpree, firstBloodKill, firstBloodAssist, wardsKilled, controlWardsBought, objectiveDamage, buildingDamage, turretTakedowns, ccSeconds, soloKills, deadSeconds, platesTaken, teamHealing, teamShielding, damageMitigated}` | `ParticipantExtraStats` (accounts.ts:456-486): numbers and booleans |

**The value forms of sent values** (C4A-6). A sent text or enum column carries only values of its form, and a sent number only what `NOT_A_TIME` says it is (CI check 3). The server applies the forms when freezing: a value that fails is frozen as the fallback below, never as itself, and counted (`full-cert`, class `refused`: server.md §11.4). The client applies the forms it can check (below).

| Sent text or enum column | Form | When a value fails |
|---|---|---|
| players.primary_role, secondary_role, group; player_champion_pools.slot; player_role_pools.role; riot_accounts.owner_type, role; lineup_slots.role; lineup_substitutes.role | the column's enum type, with any CHECK on it (`players_group_retired_other`, drizzle/0031_p11_retire_other_coach.sql:8), both read from the migrated database | cannot happen: the database holds no other value |
| player_champion_pools.champion_id, player_role_pools.champion_id, account_mastery.champion_id, account_champion_history.champion_id | an id of the same freeze's champions rows | the row is left out: the column is in its table's key or a unique index (`pool_player_slot_champion_idx`, `role_pool_player_role_champion_idx`: src/server/db/schema/team.ts:83, :96) |
| account_matches.champion_id, enemy_champion_id | the same | NULL |
| riot_accounts.platform | a platform id (src/domain/riot-platforms.ts:30-46; `isRiotPlatform`, :57) | `''` |
| riot_accounts.platform_source | `user` or `riot` (src/server/db/schema/accounts.ts:25-26) | `''` |
| riot_accounts.label | `main`, `alt` or `demo` (accounts.ts:33-34) | `''`, never `main` (`riot_accounts_one_main_idx`, :61) |
| riot_accounts.sync_status | `never`, `ok`, `failed`, `unresolved`, `pending` or `demo`, the states describeAccountSync reads (src/domain/account-status.ts:70-93) | `''` |
| riot_accounts.tier | `TIERS` (src/domain/rank-progress.ts:31) | NULL |
| riot_accounts.division | `IV`, `III`, `II` or `I` (rank-progress.ts:32) | NULL |
| riot_accounts.rank_queue | `solo` or `flex` (src/server/accounts/repository.ts:91) | NULL |
| account_matches.role, account_champion_history.role | `TOP`, `JUNGLE`, `MID`, `ADC`, `SUPPORT` or `UNKNOWN` (src/domain/roles.ts:26; src/server/accounts/sync.ts:785) | NULL in account_matches; the history row is left out (key) |
| account_matches.patch, account_champion_history.patch | `^\d+\.\d+$` or `unknown` (`patchFromVersion`, src/domain/patch.ts:6-10; sync.ts:784) | NULL in account_matches; the history row is left out (key) |
| account_champion_history.queue_group | `solo`, `flex`, `normal` or `other` (`queueGroupFor`, sync.ts:30) | the row is left out (key) |
| app_settings.key | a key this account is sent (above) | the row rule: no other key is sent |
| brand_assets.kind | `logo`, `background` or `appBackground`, each also with `-static` (src/server/repositories/branding.ts:8; src/domain/branding.ts:76) | the row is left out (key) |

Every fallback is one the copy accepts (CI check 5). A pool's champion id needs its form today: the pool save path accepts any 1 to 40 characters (`poolSchema`, src/server/actions/players.ts:110), while the app's own champion check is `^[A-Za-z0-9]+$` (:234).

**`NOT_A_TIME`** (CI check 3) lists every sent integer, bigint or numeric column and every number leaf, each with its meaning:
- counts: riot_accounts.resolve_attempts; account_matches.kills, deaths, assists, cs, wards_placed, team_kills; account_champion_history.games, wins, kills, deaths, assists;
- amounts: account_matches.damage, vision_score, gold, team_damage;
- a duration in seconds: account_matches.game_duration;
- limits and order indexes: teams.primary_pool_limit, secondary_pool_limit; players.sort_order; the pools' position; riot_accounts.sort_order;
- codes: account_matches.queue_id (Riot's queue) and team_id (100 or 200);
- a level: account_mastery.level;
- number leaves: history_backfill's `season` and `offset`; extra_stats' counts, durations in seconds (`ccSeconds`, `deadSeconds`) and amounts (accounts.ts:456-486); branding's `backdropLevel`, 0 to 100 (src/domain/branding.ts:133); the multikill rates' `format`, `season`, `pull` and `poolGames`, and the counts and rates in thousandths in `rows` and `own`.

`account_matches.game_creation` and `riot_accounts.sync_cursor` hold times, so they are `day` and `fixed`.

**Leaf forms** of the JSON strings sent:
- players.additional_roles: the role enum's values;
- branding: the colours `^#[0-9a-f]{6}$` in any case (branding.ts:120); `tagline` fixed `''`; the three names, the stated exception above;
- the multikill rates: `rule` is `nested` or `separate` (src/domain/multikill-score.ts:96); a rate key in `rows` is a role or `ALL` (:62, :94); a role in `own` is a role or null; a champion id is as in the forms table;
- every `day` leaf: the start of a local day, as the day kind.

Other leaves are numbers in `NOT_A_TIME` or booleans. The static keys, and champions' `tags` and `info`, are static Riot data, exempt as in CI check 4.

**The id mapping: the forms of mapped values.** They are made in the server process, never in SQL, and the key never enters the database or a log (as src/server/privacy/tokens.ts:21-35 and 3.3's stand-ins).
- **The window key W:** HMAC-SHA256 of `"window:" + window_id`, under HMAC-SHA256(`sessionSecretValue()`, `"uniiverse:certification:v1"`) (src/server/auth/mode.ts:47). A new window, or a rotated secret, changes every form below.
- **Uuid pseudonyms:** RFC 9562 version 8, variant 10. They are the first 16 bytes of HMAC(W, kind + ":" + id), with the version field set to 8 and the variant bits to binary 10, in the usual hex form: the 13th hex digit is 8 and the 17th is 8, 9, a or b (RFC 9562 §5.8, §4.1, §4.2, read 11 Dec 2026). The kind is the table the id names: its own table for a key, the referenced table for a foreign key (the 0076 snapshot's foreign keys). So joins hold in every table. They cover the 19 uuid columns sent above, and no raw row id reaches the device. Every uuid validator on the certification path accepts them (a test, below).
- **Usernames and hidden Riot IDs:** `'@'` + the users pseudonym; `'~'` + the riot_accounts pseudonym, with `tag_line` `''` (3.4's hidden form). Both stay unique, as the copy's indexes need (`users_username_lower_idx`, `riot_accounts_riot_id_idx`).
- **Labels:** `"Player "` + 4 characters of the password alphabet (32 characters; certification-account.md:169), from the first 20 bits of HMAC(W, "label:" + player id). There is never a fifth character. Two labels can collide: about 1 in 10,000 per window for 15 members (105 pairs among 32⁴ = 1,048,576 labels). A collision keeps two equal labels. No constraint depends on them (players has no unique index on `display_name`: its only index is `players_team_idx`, in the 0076 snapshot), so a collision only shows two equal labels.
- **Match ids:** `CERT_` + the first 8 bytes of HMAC(W, "match:" + match id), read as an unsigned integer, in 20 zero-padded decimal digits. A game has the same pseudonym in every member's rows, so games played together still join. The prefix is no platform, so no external link can be built.
- **PUUIDs:** `"~1."` + base64url(HMAC(W, "puuid:" + puuid)).slice(0, 22), which is 3.3's stand-in under W. NULL stays NULL.
- **Separation.** Every message under W is distinct. A uuid's message is its table's name, `:` and the id. No table is named `label`, `match` or `puuid`. The messages server.md §11 makes under W (for the window tag, keyId and the seal key) have no table's name before a `:`.

**Keys, scope answers and the ids the client sends** are server.md §11.3–§11.8's: the frozen data and its removals, every key and `del` key and the order they are sent in, the ScopeView and its digest, the window tag and keyId, `owners`, the sealed `next`, `after` and pull cursor, the floor and the 400s, `asOf`, and the rule, by rows, that leaves a table with no rows for this account out of the freeze, the start answer's table list and the snapshot. They use this section's sets and forms.

**Retention.** For this account the games bound is the start of the first local day that begins at or after `heldFrom − 2 days` (3.7), in the team's time zone. The server's row rule compares raw times and the client's enforce compares cut ones. With a bound that starts a day, both keep the same rows, because a time is at or after a day's first instant exactly when its day is. The bound never holds a game that members' copies leave out. In a team time zone other than UTC, 3.7's bound itself (midnight UTC, src/domain/ranked-year.ts:68) does not start a local day. A game played later on the bound's local date would then be sent, cut to before the bound and deleted by the client's enforce, so it would vanish from the copy at every pull that sends it. The answers carry this bound, and it enters account_matches's digest. The freeze also leaves out every game at or after `asOf`, the start of the freeze's day (server.md §11.3), so this account holds the games from the bound to the end of the day before the freeze.

**What the client does.** With the session snapshot's `certification` flag (8g, 8z), `redactRow` (3.3) applies this map, not the member rules. `never` columns get their fallback and `fixed` columns their value, and JSON values keep only their allowed paths. Sent values pass the value forms the client can check without the server's data: the code sets and patterns above, with a champion id checked against the app's own pattern `^[A-Za-z0-9]{1,40}$` (src/server/actions/players.ts:234) instead of the frozen champions. A value that fails gets its fallback; where the fallback is to leave the row out, the row is refused. Pseudonym and day columns are stored as sent. Without the key, the client can still check their forms. It refuses a row that fails, as 3.3's stand-in check does:
- uuids of version 8, variant 10: `^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`;
- `^CERT_\d{20}$`;
- `"Player "` and exactly 4 characters of the alphabet;
- `'@'` or `'~'` followed by such a uuid;
- `^~1\.[A-Za-z0-9_-]{22}$`;
- every time the start of a local day in the fact `timeZone`, at or before `asOf`; `account_matches.game_creation` before `asOf` (C4A-1).

Every refusal and fallback is counted. The client keeps `asOf` with the rows it came with, and passes it with the flag to pages (client.md 11.2). Its per-table digests are computed from this map (3.8), with keyId for riot_accounts and the games bound for account_matches. The client decides nothing: the server is the authority, and the checks only catch a server fault.

**What CI checks** (tests/db/sync-catalogue.test.ts, beside "classifies every table of the schema exactly once" and "names columns that exist…", :96-119):
1. Every live column (src/sync/columns.ts:17-31) of every replicated and on-demand table has exactly one certification rule, and no rule names a missing column. A new column or table fails until it is classified. Until then, at run time, a column without a rule is not selected for this account and a table without a map is hidden (default deny).
2. Every uuid column is `pseudonym`, with the kind its foreign key names (read from the database), or `never`.
3. **Types decide, not names** (C4A-6). Each column's type is read from the migrated database. In every table except the static Riot tables (patches, champions and champion_skins, listed in the test with that reason):
   - every timestamp column is `day`, `fixed` or `never`;
   - every integer, bigint or numeric column is either ruled `send` and listed in `NOT_A_TIME` with its meaning, or is `day`, `fixed` or `never`;
   - every text or enum column ruled `send` has its row in the value forms table: its enum type, a CHECK constraint read from `pg_constraint`, or a set or pattern the server applies when freezing;
   - every leaf of a sent JSON skeleton has a leaf form, or is a number in `NOT_A_TIME`.
4. A column, or an allowed JSON path, named like an identifier, free text, a picture or an address (name, username, riot_id, puuid, match_id, tag_line, note, social_links, sync_error, `*_version`, url, image, avatar, banner, picture, photo, email, phone, address, link, comment, description, message, reason, title, text, body; in snake or camel case) is never `send`. The exceptions are listed in the test, each with its reason:
   - the columns of patches, champions and champion_skins, and the paths of riot_assets, riot_build_data, riot_shard_names and champion_abilities: static Riot data;
   - branding's `productName`, `teamName` and `shortName`: the website's public pages show them to anyone (src/app/public/layout.tsx:23, :46, :49, :65, :94).
5. Every NOT NULL `never` or `fixed` column, and every fallback of the value forms table, is one the copy accepts: two certification rows per table go into a migrated PGlite copy (3.3's fallback test), with every time fallback the epoch and every `''` of the forms table.
6. Every sent JSON value has its allowed paths, each leaf with its form: the value of every app_settings key sent to this account, and every json or jsonb column it receives (champions.tags and info, players.additional_roles, riot_accounts.history_backfill, account_matches.extra_stats). A new allowlisted key, a new JSON column or a new path fails until it has them.
7. A mutation check proves the test fires:
   - with one rule removed from a copy of the map, and with a column added to the migrated test database, the test fails and names the column;
   - (C4A-6) with `account_matches.game_end_timestamp` (bigint), `riot_accounts.shard` (text) and `players.comment` (text) added to the migrated test database and ruled `send` in a copy of the map, and a number leaf `endedAt` added to history_backfill's skeleton, none of them with an entry, the test fails and names all four. On the checks as they stood, all four pass: check 3 knew two columns by name, check 4 had no `comment`, and no check looked at a text column's values or a leaf's type.
8. **An extra path never arrives** (in tests/db/sync-certification.test.ts, on PostgreSQL 16 and PGlite). For every sent JSON value, a stored value with a key added at the top and inside each object of its skeleton reaches this account without those keys, in a snapshot page and in a pull.

The behaviour is tested in tests/db/sync-certification.test.ts, on PostgreSQL 16 and PGlite: premise 11's list and step 4a's server tests, which server.md §11.10 states in full. This section's forms and paths add four tests there:
- **The uuid validators.** Pseudonyms from the server's generator pass every uuid validator on the certification path:
  - the action call's, which each action applies to its own arguments (src/server/desktop/action-call.ts:21-23): the `/^[0-9a-f-]{36}$/i` checks in src/server/actions/match-history.ts:56, :73, :88, :108, :129, :145, :169, champion-preview.ts:20 and player-peek.ts:21, and zod's `z.string().uuid()` in players.ts:99 (zod 4.6.7 accepts versions 1 to 8 with variant 10: node_modules/zod/v4/core/regexes.js:25-27);
  - the pages': `PLAYER_ID` in src/server/auth/profile-access.ts:9, :21, which `mayOpenProfile` applies for the page guards (`requireOpenableProfile`, src/server/auth/guards.ts:95-97) and for those actions;
  - PostgreSQL's `uuid` type, which the pages' queries apply to the ids they are given (for example `profileHeader`, src/components/players/profile-sections.tsx:137): `SELECT $1::uuid` on PostgreSQL 16 and PGlite.

  The test finds the validators by scanning src/ for uuid patterns and `uuid()` calls, so a new one joins it.
- **The DST days.** The day cut on both DST transition days of the team's time zone.
- **The extra path** (CI check 8).
- **Value forms (C4A-6).**
  - Setup: a member's pool holds an entry whose champion id is a free-text marker, saved through the pool save path (players.ts:110); by SQL, one account's `label` and `tier`, and one game's `patch`, hold markers. Then the window is frozen.
  - Assert: the pool row is in no answer; the label arrives as `''`, and the tier and the patch as NULL; `sync_counts` holds four `refused` under `full-cert`; no marker is in any answer, or in `certification_frozen`'s `mk` and `r`.
  - Before: all four markers arrive as stored.

The client's src/sync/apply.test.ts stores a certification row without its hidden columns. It adds step 4a's two cases (client.md 11.2): "certification value forms (C4A-6)" and "certification asOf (C4A-1)".

**What phase 10 must handle** (rewritten for C4A-3). These are the pages' part, not defects of the map. certification-account.md §3.5 states the rule; this is how it applies to the readers at f1c91e2. Under the session's `certification` flag, with `asOf` from the sync (server.md §11.8; client.md 11.2):
- **As of.** The copy is as of `asOf`, the start of the freeze's local day. A line that says how fresh data is says "As of <asOf's date>", never "Up to date", "Delayed", "Updating", "Synced" or an age. A window of N days is counted back from `asOf`, not from the clock, and starts at the start of a local day (the first at or after `asOf` − N days), so a day-cut time falls on the same side of it as the real time.
- **Dates only.** No time of day, no "… ago", and no time in a hover title.
- **Not shown.** A figure that needs a cut or fixed value (LP and its changes, ranked wins and losses and the win rates built from them, mastery points and what is computed from them, Ranked progress), or the order of games within a day (streaks, the form strip), shows "Not shown to this account". It never shows 0, "0 LP", "—", "none" or "no mastery". A sort by such a figure is not offered.
- **Exact or silent.** A figure over the last N games is shown only when the Nth and the next older game fall on different local days, so it does not depend on the order within a day; otherwise it is "Not shown to this account". A record tied between games of one local day, which the website gives to the earlier game, shows its value, with its holder and game "Not shown to this account".
- **Not offered.** Grouping games by sittings, which are built from the gaps between games.

| Reader at f1c91e2 | What it reads for this account | Rule |
|---|---|---|
| `timeAgo`, `formatTimeOfDay`, `formatDateTime`, `formatDateTimeAfter` (src/lib/format.ts:165, :137, :155, :148); `RelativeTime` and its title (src/components/ui/relative-time.tsx:52-54) | day starts | Dates only |
| Match History's cards (src/components/match-history/match-history-view.tsx:150) | game_creation | Dates only |
| Group by sessions (match-history-view.tsx:944-948, :1132-1149; src/domain/history-refine.ts:174-235) | game_creation | Not offered |
| The data status chip and its details (src/components/ui/data-status.tsx:71-75, :132) | last_sync_at; the newest game | As of |
| The Accounts tab's "Updated" (src/components/team/riot-accounts-panel.tsx:269, through src/components/players/profile-accounts-tab.tsx:11, :59) and the sync state (`describeAccountSync`, src/domain/account-status.ts:70-93) | last_sync_at, sync_status | As of. A season history still being collected at the freeze stays marked partial (from history_backfill), as of that date |
| The Leaderboards' "Updated" (src/components/leaderboards/leaderboards-dashboard.tsx:85) | sync_cursor (NULL) | As of |
| Who the Leaderboards list (src/domain/leaderboards.ts:92-93, :116-119), with each member's sync read from sync_cursor (src/server/leaderboards/service.ts:133-140) and membersDataStatus (:336-341) | sync_cursor (NULL), game_creation | As of, with the sync read from the day-cut last_sync_at. Read from sync_cursor, the boards list nobody |
| The recent boards (src/domain/leaderboard-recent.ts:16, :18, :100-105, :138, :141: the newest 20 games of the last 60 days) | game_creation | As of; Exact or silent |
| Streaks (src/domain/leaderboards.ts:123; src/domain/leaderboard-records.ts:70, :164-180; src/domain/history-summary.ts:26-33) | the order within a day | Not shown |
| Records' holders (leaderboard-records.ts:132-138, :158-159: on a tie, the earlier game keeps the record) | the order within a day | Exact or silent |
| Recent form (src/domain/history-summary.ts:63-67; src/domain/recent-form.ts:53: the last 20 games) | the order within a day | The strip: Not shown. Its win rate: Exact or silent |
| Mastery (src/domain/season-stats.ts:356-365, which drops points of 0; leaderboard-records.ts:195-199, the milestones; src/components/players/all-champions.tsx:173, :323, the column and its sort; src/components/players/player-card.tsx:602-607) | points (fixed at 0) | Not shown; no sort by it |
| Proficiency tiers (src/domain/proficiency/index.ts:148, :173, :190-195, :220: mastery points and recency; through src/server/proficiency/service.ts:48-57, :63, on Team overview, src/server/team/overview.ts:53-61, the vacant-role suggestions, src/server/team/roster.ts:177-189, player cards, player-card.tsx:574, and pools, src/components/champions/sortable-pool.tsx:149, :524) | points (fixed at 0), last_played_at | Not shown |
| Rank lines (`rankView`, src/server/players/overview.ts:155-160, which turns a NULL LP into "0 LP"; src/components/players/profile-header.tsx:269, :298; src/components/players/rank-emblem.tsx:81; the Leaderboards' `leaguePoints ?? 0`, service.ts:107) | league_points, ranked_wins, ranked_losses (NULL) | Tier and division shown. LP, wins and losses: Not shown, never 0 |
| LP changes and Ranked progress (src/components/team/team-roster.tsx:698-700; src/components/match-history/history-summary.tsx:171-173; src/components/players/ranked-progress.tsx:113, :122; src/components/players/rank-timeline-chart.tsx:305, :323-324; src/components/match-history/match-card.tsx:102-103) | rank_snapshots (none) | Not shown |

- **The brand image.** Its version is `updated_at` in milliseconds (src/server/repositories/branding.ts:16), and versioned addresses are cached for a year as immutable (src/app/api/branding/[asset]/route.ts:47-58). With the epoch, this account's version is always 0, so a logo replaced during a window can stay stale on its PCs. This is cosmetic; the day would change the address at most once a day, if phase 10 prefers it.
- **Game order.** Games of one day are sent and stored in mapped-key order (server.md §11.5), which does not follow play order (C4A-2). Nothing may present it as play order; hence Not shown, Exact or silent and Not offered, above.

**The handoff's tests** (phase 10 writes them; each fails on f1c91e2's pages):
- **`src/lib/certification-readers.test.ts`** (static). A module that calls `timeAgo`, `RelativeTime`, `useNow`, `formatTimeOfDay`, `formatDateTime`, `formatDateTimeAfter`, `sessionKeys`, `sessionSummaries`, `streakOf`, `longestWinStreak`, `historySummary`, `combineMastery`, `estimateProficiency`, `getProficiencyLookup` or `rankView`, or reads `leaguePoints`, `rankedWins`, `rankedLosses` or a mastery `points`, on a page open to the four views, must be in the handoff's `CERT_READERS` list with its rule. A new reader fails until it is listed. At f1c91e2 there is no list, so it fails.
- **certification-account.md §8.1's e2e, with a case "Cut values (C4A-3)".**
  - Setup: a frozen copy whose newest game was played at 23:00 on the day before `asOf`, with mastery rows and ranked accounts.
  - Assert, on Match History, a profile's Matches tab (the sessions option absent), the Accounts tab, a profile's champions, Team overview, and the Leaderboards' boards and records: no "ago"; no time of day, and no hover title with one (`/\b\d{1,2}:\d{2}\b/`); no session header; no "no mastery", mastery figure or proficiency tier; no "0 LP" and no win–loss count; no streak; "As of <asOf's date>" wherever freshness is shown.
  - On f1c91e2's pages it fails at the first card, which shows its game "… ago".

**Limits, stated** (revised after step 4a).
- **Arrival** (closed by the freeze, C4A-1). Nothing stored, changed or re-sent after the freeze reaches this account; only removals do, at once. What a tester can still learn from timing is server.md §11.9's: removal times, the freeze's moment, latency, the global allowance and sizes.
- **Labels** can collide (above).
- **The multikill rates.** `rows`, and the `own` entries of served members, count games of members no longer in R, as anonymous counts, as members see them, and as they stood at the freeze.
- **The account's own id** reaches the device raw in phase 8's session snapshot (8g; desktop-session.md:349). It names no member. Phase 9 never compares it with the ScopeView's `userId`: a member switch is detected from phase 8's session.
- **Ranked counts** can still be counted from the copy's ranked games (certification-account.md §3.6).

**Step 4a's findings** (the certification attack, 11 Dec 2026). Each was checked against the code at f1c91e2 and against server.md §10's rows, which give the server's part.

| Finding | Verdict here | What changed here and in client.md 11.2 | Test that fails first |
|---|---|---|---|
| **C4A-1** Arrival dates members' times of day (blocker) | Holds (server.md §10). The map's part: the sets, the games' rows, the day values and the Arrival limit; the client's part: `asOf` | The sets are computed at the freeze and only shrink; account_matches holds no game of the freeze's day; no day value is later than `asOf`; the Arrival limit is closed, and its residuals are server.md §11.9's. The client keeps `asOf` with the rows and refuses a value past it | Server: "The freeze (C4A-1)" and "The freeze's day" (sync-certification.test.ts). Client: apply.test.ts, "certification asOf (C4A-1)": a game at `asOf`, and an account whose `last_sync_at` is the next day's start, are refused and counted; before, both are stored |
| **C4A-2** Answers kept the real order of a day's games (minor) | Holds (server.md §10). The map's part: `own`'s key order, and pages that would read an order | `own` in pseudonym order; "Game order" and the rules Not shown, Exact or silent and Not offered in the handoff. The client stores rows in the order sent and presents none as play order | Server: "The order (C4A-2)". Pages: the e2e case "Cut values (C4A-3)" (no streak, no session header) |
| **C4A-3** Pages would show figures computed from cut values (major) | Holds, and wider than stated: proficiency tiers from mastery points and recency; "0 LP" from `rankView` (overview.ts:157); the recent boards' windows counted from the clock; the form strip; records' tie-breaks. Under the freeze, ages grow to days | The handoff rewritten: five rules (As of, Dates only, Not shown, Exact or silent, Not offered) and the reader list. The client passes `asOf` to pages, and its status line says "As of <date>" | Phase 10: src/lib/certification-readers.test.ts and the e2e case "Cut values (C4A-3)", both failing on f1c91e2's pages. Client: sync-status.test.ts, "certification: as of (C4A-3)" |
| **C4A-4** `shell` carried the data jobs' warnings (minor) | Holds; server only | None: the client keeps `shell` in memory and draws only `patch` (client.md 3.12) | Server: "The shell (C4A-4)" |
| **C4A-5** `readAt` would carry the transaction counter (minor) | Holds once phase 10 opens reads; server only | None: this account's allowed reads are static data or anonymous counts, never on-demand rows, which the client never stores for it (client.md 11.2) | Server: "No read position (C4A-5)" (tests/db/desktop-actions.test.ts) |
| **C4A-6** CI misses a wrong `send` classification (minor) | Holds, and one column needs a form today: a pool's champion id accepts any 1 to 40 characters (src/server/actions/players.ts:110) | "The value forms of sent values", `NOT_A_TIME` and the leaf forms; checks 3 (by type), 4 (more names), 5, 6 and 7; the client applies the forms it can check. server.md §11.4's "fallback" includes leaving the row out, where the forms table says so | sync-catalogue.test.ts, check 7's second mutation: all four additions named; before, all four pass. sync-certification.test.ts, "Value forms (C4A-6)": four markers frozen as fallbacks; before, they arrive. Client: apply.test.ts, "certification value forms (C4A-6)" |

**Changes this revision needs elsewhere**, made when plan:phase9 is written:
- 3.3: the `reduce` list gains `multikillRates` (3.4).
- 3.5: `certification_frozen` under "server" (server.md §11.12 lists it too).
- 3.8: `SyncStateV2` gains `asOf: number | null`; the growth reads gain the multikill row's read by key (3.4).
- Section 4: P1's catalogue test gains checks 3 to 7 as revised; P2 and P3 gain the multikill tests (3.4).
- client.md: 3.7's `SyncStatus` gains `asOf`; section 5's certification row says every pull is one removal check (server.md §11.11); P13 and C9 gain 11.2's new tests.
- server.md §11.4: a failing value's fallback includes leaving the row out, where the forms table says so.
- certification-account.md §3.5: "As of" the freeze's date, and the five rules' names, beside its rule (server.md §11.12 lists the date for P8-C and Q1a fact 8).

---

## 4. Privacy, permission and integrity properties

"Windows" means the GitHub windows-2025 runner. Node and PGlite steps run on Windows but not in WebView2. Under PLAN §1, "Tested on Windows" is claimed only for what runs in WebView2.

| # | Property | Enforced by | Test | Windows |
|---|---|---|---|---|
| P1 | Every column of every stored table has a rule; fallbacks satisfy constraints | catalogue types; CI | tests/db/sync-catalogue.test.ts: rule per schema column; two fallback rows per table into a migrated PGlite copy; no unclassified table; secret-looking names never sent; stand-in columns declared | yes, PGlite step (Node) |
| P2 | Each viewer holds exactly the rows and columns the web shows them | sets (3.2), rules (3.3-3.4), server and client | tests/db/sync-audience.test.ts, an oracle written from the page gates, not from scope.ts. 11 viewers: admin; standard; view-team only; view-players only; statistics only; view-matches only; view-matches with statistics; no rights; personal-use; restricted member with co-played games; member in setup. Fixtures include an archived player and a personal-use player kept in the current lineup (K: profile rows, never accounts or statistics). Run after the first sync and after grant, revoke, archive, team_member change, account move, a new co-played game and erasure. Mutation check: flipping any rule fails it | yes, PGlite step |
| P3 | No raw PUUID on the device, in rows or keys | stand-ins in the server process; client form check | tests/db/sync-privacy-scan.test.ts: every text and jsonb value and key of each viewer's copy is scanned for fixture PUUIDs, others' usernames, notes, sync_error text, Riot IDs outside D ∪ self ∪ CA, and others' admin flags. A test also checks that no SQL statement text contains key material | yes, PGlite step |
| P4 | Only build-known columns are sent; the client drops forbidden ones | schemaColumns; redactRow in writeRows | a server test (a live column missing from the compiled schema is not sent); narrowing test 7 (a rollback server sends a never column, and the default is stored) | yes (client half) |
| P5 | Narrowing is immediate, in place, and needs no network | W5 before pages render | tests/db/sync-narrowing.test.ts, step 6, a check that narrowing never waits for the server: a client-only narrowing with the network off leaves page queries answering and stores no forbidden value | yes |
| P6 | Row rules are re-applied on every write | enforce ends W1-W4 | narrowing test 7b: a rollback sends rows outside the client's row rules in a pull, a snapshot page and a refill; none survives the commit | yes |
| P7 | Emptying keeps the ledger; no rebuild follows | the explicit SYNC_WRITTEN list | apps/desktop/src/platform/copy-empty.test.ts: first sync into a persistent PGlite folder; emptyCopy; close; reopen through prepareLocalDatabase; expect pending = 0, unchanged ledger rows, no rebuild, every non-synced table empty. An OPFS case is added to apps/desktop/e2e/local-database.spec.ts | yes: desktop unit step (Node), and Chromium headless shell (OPFS), not WebView2 |
| P8 | Cached on-demand rows follow scope and erasure | 3.6 drops and GC; stand-in keys | tests/db/sync-ondemand.test.ts: revoke after caching (view-team plus statistics, then statistics revoked) leaves no rank row or answer after one pull; a stranger who joins becomes hidden; a rank insert invalidates the cached game; the erasure test finds the erased person's stand-in nowhere | yes, PGlite as both server and copy |
| P9 | Parity or silence for restricted viewers | CA; 3.10 | apps/desktop/e2e/read-paths.spec.ts: four restricted members (view-team only; statistics only; no rights; view-players only). Each page's visible text is compared with the web render of the same fixture; no stand-in, `'@'`-name or `'~'`-name may render; the Leaderboards figures equal the web's, or the multikill notice shows | Linux first; then the Chromium headless shell step on Windows; WebView2 only once the native check runs the sweep |
| P10 | Retention keeps every figure equal to the web's | 3.7 | tests/db/sync-retention.test.ts, a property test over generated readings | yes |
| P11 | No sync path changes server data | local writes only | server row counts unchanged across refill, emptyCopy and narrowing (extending sync-protocol.test.ts:676-692) | yes, PGlite |
| P12 | A table that lost rows is detected and refilled | counts (3.8) | rows deleted behind the copy's back, outside copyWrite: the next idle compare refills, `caughtUpAt` is cleared and then restored, and the copy equals the oracle | yes |
| P13 | Bookmarks: exactly the web's | F7 row rule | in the P2 oracle: archive the sharer; move them to personal use; a together game | yes |
| P14 | A catalogue change reaches copies already made | digests, refill | narrowing test steps 1-6, below | yes |
| P15 | The log stays bounded; clients still converge | compaction (3.12) | capture lane: a property test interleaves confirmations, compactions and pulls from random cursors at or above the floor; every client equals the oracle | yes, PGlite |

**tests/db/sync-narrowing.test.ts**, on PGlite and PostgreSQL 16:
1. Sync under catalogue A.
2. Switch the server to A′, which omits a players column, drops lineup_substitutes, and moves heldFrom.
3. After one pull, nothing A′ forbids remains.
4. After the refill, the copy equals the A′ oracle.
5. Widening back reads the earlier rows again.
6. Client-only narrowing needs no network: run with the network off, it never waits for the server (P5).
7. A rollback build sends a never column, a raw PUUID, and rows outside the client's rules (P4, P6).

---

## 5. Costs

These are measured with scripts/sync-measure.ts, extended as below. The figures marked as SYNC.md §12 are its measurements of 9 Dec 2026 (demo roster, PostgreSQL 16).

| Item | Figure | Against ADR 0009 |
|---|---|---|
| Idle pull | 1.2 KB, about 2 ms of sync code, about 10 ms with the framework (SYNC.md §12). Added: one digest comparison; ScopeView only on change; for restricted viewers, the CA query (database time, not Active CPU). | the budget line already assumes about 10 ms a pull |
| Busy pull (one account refresh) | 5.3 KB, about 9 ms (SYNC.md §12). Added: redactRow per row, plus an HMAC per account or on-demand PUUID, a few µs each (under 1 ms for about 100 rows). Strangers' `last_known_ranks` stand-in keys, under 40 B each. | — |
| Per day, pulls | 10 clients, every 60 s, 8 hours: about 48 CPU-seconds, 10% of about 480 (SYNC.md §12). Rank keys defeat more fast paths on game days, still within the 10 ms assumption. | under ADR 0009's 70% upgrade threshold |
| First sync | 2.5-4 MB database egress at production volume (SYNC.md §12). Plus about 0.4 MB of allowlisted settings (about 33 + 57 + 270 KB, the judged design's estimate; to be measured). The 20 MB images are never selected. | a few percent of 120 MB a day, once per device |
| Per patch | the Riot data keys change: about 0.4 MB per device, about 4 MB for 10 devices | negligible |
| Refill | only the changed tables. Worst case, account_matches: about 1.9 MB raw, close to one first sync per device. A keyId change refills riot_accounts (about 20 rows) and drops the on-demand cache. | 25-40 MB once for 10 devices, against 5 GB a month |
| Log, confirmations, uncompacted | 14 accounts × 2 queues × 288 runs = 8,064 entries a day ≈ 2.3 MB a day at 280 B; about 68 MB at 30 days (CHANGE_LOG_RETENTION_DAYS) | 13% of 500 MB, beside 173 MB used and about 2 MB a day of growth (docs/HOSTING_USAGE.md) |
| Log, with compaction | at most 28 live confirmation keys (about 8 KB), plus real changes. `last_known_ranks`: up to 1,000 a day, distinct keys, at most about 8.4 MB at 30 days | under 2% of 500 MB |

**Measurement.** Run locally on PostgreSQL 16 first, then on the D7 local production-build harness, which is an isolated environment with synthetic data at production volume. scripts/sync-measure.ts gains:
- a restricted viewer, for the CA query's time;
- a busy pull with redaction and stand-ins;
- a refill of account_matches;
- a simulated day of rank-watch confirmations (14 × 2 × 288), with and without compaction, recording sync_log's size through `pg_total_relation_size`.

Each endpoint's figures are reported with its pull request (ADR 0009 "New server work states its budget").

---

## 6. Steps, in order

Windows comes first, as the owner asked. The Windows runs are started by hand through GitHub's API: `POST /repos/{owner}/{repo}/actions/workflows/desktop.yml/dispatches` with the branch as `ref` (DECISION_REGISTER.md:306). They are never started by pushing to `2.0/windows-check/**`, a trigger removed on 10 Dec that only the owner can restore. On a ready pull request, the paths filter decides.

1. **The Windows PGlite step.**
   - Files:
     - .github/workflows/desktop.yml gains the step "Sync tests on PGlite", running `pnpm exec vitest run tests/db/sync- src/sync/` with `TEST_DATABASE_URL` unset. Vitest treats its arguments as path filters, so no shell glob is needed in the runner's PowerShell;
     - its paths filter gains `tests/db/sync-*.test.ts` and `tests/db/helpers.ts`;
     - apps/desktop/scripts/desktop-workflow.test.ts gets the same list.
   - Run on today's sync tests to fix the baseline.
   - Level: Tested in CI, through the desktop workflow, started by hand until a ready pull request runs it. On Windows, Node and PGlite only.
2. **The catalogue model and classification.**
   - Files: src/sync/catalogue.ts (rules; the CACHED list; the six undecided tables, sync_log and match_multikills decided), src/sync/rules.ts, src/sync/redact.ts, src/sync/digest.ts.
   - Tests: sync-catalogue.test.ts extended; src/sync/redact.test.ts; src/sync/digest.test.ts (independent of order and CRLF).
   - Level: Tested locally on PGlite and PostgreSQL 16; Tested in CI. Windows: PGlite step.
3. **The scope sets, the over-share fix, protocol 2 and the oracle.**
   - Files: src/server/sync/scope.ts (sets, C/CA, TEAM_VIEW_RIGHTS), src/sync/protocol.ts.
   - Tests: tests/db/sync-audience.test.ts; sync-protocol.test.ts's oracle replaced.
   - Level: locally and in CI. Windows: PGlite step.
4. **The server.**
   - Files: src/server/sync/schema-columns.ts, stand-in.ts, pull.ts (rules, redactRow, stand-ins, the new tables), and the on-demand answer filter for phase 10's reads.
   - Tests: build-known columns; never columns not selected; stand-in determinism; no key material in SQL; hidden members' ranks absent.
   - Level: Tested locally on PostgreSQL 16 and PGlite; CI. Windows: PGlite step, a free run only; the server does not run on Windows.
5. **The client.**
   - Files: src/sync/apply.ts (`writeRows` with redactRow; generalised enforce), src/sync/client.ts (W1-W6, refill, emptyCopy, counts, on-demand drops), src/sync/state.ts, and the hooks in phase 7's postcheck (apps/desktop/src/platform/).
   - Tests: sync-narrowing.test.ts; copy-empty.test.ts; the counts test; local-database.spec.ts (OPFS).
   - Level: locally. Windows: desktop unit step, PGlite step, and Chromium headless shell.
6. **Retention.**
   - Files: catalogue retention rules, src/sync/retention.ts, pull.ts; pruneRetention removed.
   - Tests: sync-retention.test.ts.
   - Level: locally. Windows: PGlite step.
7. **On-demand rows, with the capture lane.**
   - Stand-in keys, the `last_known_ranks` delivery, dropping games by stand-in, GC, the erasure test, and compaction with its property test.
   - Tests: sync-ondemand.test.ts; the capture lane's tests.
   - Level: locally on PostgreSQL 16 and PGlite; CI. Windows: PGlite step.
8. **The Leaderboards notice (F6).**
   - Files: src/server/leaderboards/service.ts, recent-view.ts and the board component.
   - Tests: a view-model unit test; a figure check in the sweep.
   - Level: locally. Windows: the browser specs.
9. **The privacy scan and the page sweep with restricted members.**
   - Files: tests/db/sync-privacy-scan.test.ts; apps/desktop/e2e/read-paths.spec.ts.
   - Level: locally (Chromium; the native shell on WebKitGTK). Windows: Chromium headless shell. "Tested on Windows" only when the native check runs the sweep in WebView2 against a local server (the client lane's end-to-end).
10. **Costs.** scripts/sync-measure.ts extensions, run locally, then on the D7 harness. Level: Tested in an isolated environment.
11. **Docs and review.**
    - Docs: SYNC.md §2-§4, §8 (the default window), §10 (multikills are server-only), §12, §14; SYNC.md:266 (sync_cursor); the PLAN §8 rows closed; FEATURE_PARITY rows for 3.10 and for the phase 10 reads below; the "Erasure records and stand-in key" label (admin/system/page.tsx:37; "Erasure records key" at f1c91e2), with a note on what rotating the secret does: no one is signed out; the erasure records become unusable to the reconcile; stand-ins and pseudonyms change, and every desktop resyncs.
    - Then the permissions and integrity reviewers' security review (ADR 0020, high risk).

No step touches production. This area adds no web migration. The capture migration with its grants and compaction belongs to the capture lane, and reaches production only under D8.

---

## 7. What phases 7 and 8 must deliver first, and the changes phase 9 needs

**Phase 7** (designed against its planned interfaces):
- **Delivered first:**
  - 7m: the migrator and its ledger;
  - 7n: the copy's files, seal and worker;
  - 7o: the orchestrator, with the postcheck stage where phase 9 hooks the client digests and the count comparison (PLAN-phase7.md:515-532);
  - the image lane: brand images come from the server, never from `brand_assets.data` in the copy;
  - the Windows workflow merged with phase 7.
- **Changes needed:**
  - `clearCopy` gives way to phase 9's emptyCopy over SYNC_WRITTEN, never the ledger (F1);
  - the `desktop` schema is outside CATALOGUED's `public` check (db-check.ts:110);
  - phase 7's copy-reopen spec takes the emptyCopy case.

**Phase 8:**
- **Delivered first:**
  - the bearer session, re-read on each request;
  - the session snapshot at sign-in, refreshed with each pull (desktop-session.md:852);
  - deleteCopy at sign-out and on a member switch;
  - D4 #3, with `notes` omitted and writeRows dropping it (local-protection.md §3.11), which phase 9's `never` rule keeps;
  - `CHANGE_LOG_RETENTION_DAYS = 30` and the facts' retention days (server.md §3.12; local-protection.md §3.12);
  - the hide and delete rules that read `caughtUpAt`.
- **Changes needed:**
  - task #33 does not make the over-share fix; phase 9 makes it in scope.ts;
  - phase 8's notes test asserts through the catalogue's rule API, so it passes under both `omit` and `never`;
  - its move of the protocol tests off `notes` lands before step 3.

**Phase 10** gets two on-demand reads (its "on-demand reads, cached"), each following ADR 0011's rule for cross-game answers (within the 10 minutes after the last applied pull: the kept answer with its time, never shown as current):
- Refine-by-member counts for viewers without statistics, computed by the web's historyMembers and memberGameCounts;
- the Accounts tab's "Newest game" for a profile whose games the copy does not hold (directory without statistics).

Optionally it also adds the request to work the multikill rates out (3.10). Until these land, the desktop shows nothing for them: silence, not a different value.

---

## 8. Questions that truly need the owner

None.
- Every restricted viewer gets the web's own values (CA), or silence that ADR 0011's accepted rule for server-computed answers already covers, until phase 10.
- Nothing is taken off the website.
- Holding everything since 8 Jan 2026 follows SYNC.md §8's own rule and stays within budget.
- D4 item 3 leaves the scope questions to the sync's security review (ADR 0019).

---

## 9. Alternatives rejected

- **Send account_matches rows of shared games to viewers without statistics** (for Refine). Rejected because:
  - it puts partial rows into a statistics table;
  - pull.ts:209-210 would send deletes revealing members' match ids unless the log filter matched on match id;
  - it grows whenever the viewer's games grow.
- **Put the remaining gaps to the owner instead** (F3's alternative). The server-computed CA closes them without over-sharing.
- **Send every member's Riot ID to every roster viewer.** An over-share: "linked Riot accounts" belong to view-players, or to games the viewer may open.
- **HMAC in SQL.** It sends key material to the database (tokens.ts:9-11).
- **Coalesce confirmations.** It changes LP figures and reasons. Compaction of log entries keeps the data exact.
- **TRUNCATE … CASCADE before fetching a refill.** Emptying a table before fetching would blank pages, and would put a synced copy behind the progress view at the next start (F4).
- **Recreate the copy on any narrowing, or delete the file to empty it.** It costs a rebuild each time and spends MAX_AUTO_REBUILDS_24H = 2 (copy-lifecycle.ts:175).
- **A moving "current season" window.** It breaks parity, because pages offer every season since 2026.
- **Recompute the multikill rates inside the erasure.** It adds about a second of database work to an already long transaction. The daily job, web loads and phase 10's optional request cover it.
- **A single "drop all cached ranks" signal.** It drops every cached rank on each rank-check run, all day. Per-key stand-ins are cheap.
- **Run the database tests on the runner's PostgreSQL 17 as an exit check.** The exit requires PostgreSQL 16 (Linux, local and CI). The server never runs on Windows, and PGlite is what devices run. The service (`Set-Service postgresql-x64-17 -StartupType Manual; Start-Service postgresql-x64-17`) stays optional, and any result is labelled "PostgreSQL 17".
- **A version-history file and a narrowing classifier** (the judged design's Design 1). Per-table digests suffice.

---

## 10. The skeptic's findings and their resolution

Every finding holds on checking. None is rejected. Two details are corrected.

| Finding | Verdict | Resolution |
|---|---|---|
| **F1** emptyCopy wipes the migration ledger | Holds. Correction: the first statement to fail is `CREATE TYPE` at drizzle/0000_init.sql:1 (42710), not a CREATE TABLE at :9. The outcome is the same: cannot-upgrade, then a rebuild (copy-lifecycle.ts:87-88, 301), then CopyStop after two in 24 hours (:175, 273). | emptyCopy truncates only SYNC_WRITTEN (3.8). sync_log becomes "server". P7's reopen test runs in the desktop unit step on Windows and in the OPFS spec. |
| **F2** on-demand ranks outlive scope and erasure | Holds, all three parts (verified at game-audience.ts:52-72, participant-ranks.ts:72-85, match-history.ts:410, erasure.ts:651-653). | 3.6: the loader's own filter (participants less hidden); a drop on any scope-digest or keyId change; GC by cached games; stand-in keys in the server process; the delivery rule; insert invalidation by game. Tests P8, including revoke after caching. |
| **F3** parity gaps decided without the owner | Holds, and wider than stated. Statistics-only viewers also open teammates' match windows (actions/match-history.ts:51-58; profile-access.ts:18-24), where the withheld Riot IDs gave a different value. | The CA and C sets (3.2); game_name and tag_line to D ∪ self ∪ CA. Refine counts and "Newest game" become phase 10 server answers under ADR 0011's rule, with silence until then. No owner question remains (section 8). |
| **F4** refill empties before fetching | Holds, with its reason restated: emptying a table before fetching would blank pages, and would put a synced copy behind the progress view at the next start. The attack's premise, "offline use is a stated goal", is withdrawn (the corrected brief of 11 Dec 2026; ADR 0022: the desktop requires the internet). | Narrow in place at once, before any page renders, without waiting for the network; fetch first, then one swap commit (W3) without cascade; the progress view only before the first completed sync. Test P5. |
| **F5** uncounted log growth and refill cost | Holds. | The log-size line (section 5): 8,064 entries a day, about 68 MB at 30 days. Compaction per (tbl, k, owner) below the horizon is required before D8 (3.12), with property test P15. The refill cost is restated: only changed tables, now true without cascade. |
| **F6** Leaderboards score on a different basis | Holds. | 3.10: a notice instead of the role basis on "not-stored"; a figure check in the sweep (P9). The server-side recompute is rejected (section 9). |
| **F7** bookmark rows the web hides | Holds. The web also marks together games whose sharer has left, which the suggested `player_id IS NULL OR roster` would drop. | The exact row rule (3.4), on the server and in enforce, with the oracle cases (P13). |
| **F8** phase 7's row-count contract dropped | Holds. | Counts in the sync state, compared after opening and on idle pulls; a mismatch refills (3.8; P12). The limit is recorded: an older file with equal counts is not detected. |
| **F9** row rules not re-applied on write | Holds. | Every write path ends with the client's enforce over the tables written and their descendants (3.8); test 7b (P6). |
