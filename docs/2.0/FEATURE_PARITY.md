# UNIIVERSE 2.0: feature parity

The 2.0 directive asks for a Windows desktop client at one-to-one parity with the web app. This file is the inventory that parity is measured against: every page, route handler, layout and server action of the web app, and the features that cut across pages, each with its desktop plan. Its purpose is that no existing feature leaves 2.0 silently: each is carried over, adapted, or recorded as web only with its reason. The plan (`docs/2.0/PLAN.md`) links here. Phase 10 implements every row, and the release checklist (PLAN.md §6) allows no gap row the owner has not accepted.

**Status (9 Dec 2026).** This is the planned parity. Nothing of the desktop client has shipped. `apps/desktop` is the feasibility prototype (`FEASIBILITY.md`, P1–P4). The sync is a tested prototype with nothing wired (`SYNC.md`). The server has one desktop endpoint, `POST /api/desktop/actions/run` (ADR 0012); `/api/desktop/session`, which the shell's client already calls (`apps/desktop/src-tauri/src/server.rs`), is phase 8's. The rows that say "Done in phase 6" are implemented and tested locally, in the levels of PLAN.md §1. Every other row says what the desktop is to do, not what it does. The facts about the web app were read from the code at commit `fa594c8`.

**Sources.** `src/app/`, the action modules in `src/server/actions/`, `src/server/auth/permissions.ts`, `src/sync/catalogue.ts`, the browser specs in `e2e/`, and `apps/desktop/`. Two earlier surveys of the pages and the write paths were leads only. Every row was checked against the code; what could not be checked says "not verified".

## Counts

From the repository root, 9 Dec 2026.

| What | Command | Result |
|---|---|---|
| Pages | `find src/app -name page.tsx \| wc -l` | 50 |
| Route handlers | `find src/app -name route.ts \| wc -l` | 13 |
| Layouts | `find src/app -name layout.tsx \| wc -l` | 8 |
| Loading, error and not-found files | `find src/app -name loading.tsx -o -name error.tsx -o -name not-found.tsx \| wc -l` | 18: 15, 2 and 1 |
| Server action modules | `grep -rl '^"use server"' src \| wc -l` | 16, all in `src/server/actions/` |
| Server actions | `grep -h '^export async function' $(grep -rl '^"use server"' src) \| wc -l` | 94 |
| Actions no component calls | each exported name searched in `src/`, outside `src/server/actions/` and the tests | 12 (Writes, below). `setTeamMemberAction` appears there only in a comment |
| Browser spec files | `ls e2e/*.spec.ts \| wc -l` | 112 |

The matrix has one row for each page, route handler and layout: 50, 13 and 8 rows.

## How to read

**Page or route.** The address, then its file under `src/app/`. `[id]` is a parameter. "(redirect)" marks a page that only redirects.

**Who.** The check the page or route makes itself:

- **Anyone**: no check.
- **Any account**: `requirePageAccess()` with no permission (`src/server/auth/page-access.ts`). No session goes to `/login`; a password change owed, or first-time setup unfinished for an account with a player (`needsSetup`), goes to `/welcome`.
- **A permission**, such as `view-team`: `requirePageAccess("view-team")`; without it, `/no-access`. The nine team permissions and the three admin ones (`manage-users`, `manage-branding`, `manage-data`) are in `src/server/auth/permissions.ts`.
- **Administrator**: `isAdmin`.
- Anything else is said in words, from the page's own code.

**Reads.** What the page's loaders read, by sync tier (`SYNC.md` §2):

- **A**: shared reference, on every device: teams, patches, champions, skins.
- **B**: roster and statistics, by the viewer's scope, redacted (SYNC.md §3–4).
- **C**: on demand: game records, timelines, multikills, last known ranks, global builds. Read through the server and kept once read (SYNC.md §10, plan).
- **U**: one of the six undecided tables, not copied until decided: `app_settings` (the rows name its keys), `audit_events`, `permission_presets`, `matchup_notes`, `player_tags`, `team_bookmarks`.
- **S**: never copied (sessions, job tables, erasure records, images): only the server has it.
- **env**: a server environment variable. The desktop build replaces `process.env` with four keys of its own, besides `NODE_ENV` (`define` in `apps/desktop/vite.config.ts`), so any other value must come from the server.

Every page also reads the branding (`app_settings` "branding", U) through the shell; that is listed once, under cross-cutting features.

**Writes.** The server actions the page's components call, with an offline class:

- **O**: personal; may queue offline in the outbox (SYNC.md §9).
- **Q**: may queue only if the server checks the row's version on replay; a changed row is a conflict shown to the member.
- **N**: needs the server at the time: Riot, passwords, sessions, files, admin.
- **R**: a read action, run on the server.
- **†**: consequential under SYNC.md §9 (the lineup, the roster, permissions, accounts, admin, anything others rely on): refused offline with the input kept, whatever the class.

Phase 6 takes each action's class from here (PLAN.md); phase 12 builds the outbox and settles its list.

**Desktop plan.**

- **Same page (local data)**: the web's page, rendered on the device from the local copy; it works offline once synced.
- **Same page, server reads on demand**: the web's page; its tier C or undecided reads go to the server and are kept. Offline, it says what it lacks.
- **Online only**: what the page shows comes from the server (PLAN.md phase 6, the read path). Offline, it says it needs the connection.
- **Native handler**: a route the desktop answers itself, in the shell or in the renderer.
- **Server snapshot**: the page shows the server's own state from a snapshot the server sends.
- **Adapted**: the desktop changes the page or route, as the row says.
- **Web only**: not on the desktop, for the reason given.

**Web tests.** The `e2e/` spec files that hold the page's address in quotes (`"/team"`, `` `/players/${id}/matches` ``) followed by a quote, `?`, `#`, `)` or a space. Where many do, the count and some of those written for the page. Unit and database tests are named where no spec covers the page or route. The desktop's own tests are `apps/desktop/e2e/` (2 specs, 6 tests) and `apps/desktop/src-tauri/tests/` (4 files).

**Phase.** A gap's owning phase in PLAN.md §3 ends its note.

## The matrix

### Start, sign-in and public pages

| Page or route | Who | Reads | Writes | Desktop plan | Web tests | Notes |
|---|---|---|---|---|---|---|
| `/`, `page.tsx` | Anyone | The session; the preferred mode (`src/server/auth/view-mode.ts`) | None | Adapted: signed in, the same redirect to the mode's home; signed out, the desktop's sign-in rather than `/public` (proposal) | `admin`, `field-metrics`, `public-guest`, `public-sign-in` | A stale admin preference goes through `/api/mode`. Question 2. Phase 8 |
| `/login`, `login/page.tsx` | Signed out: a session goes on to `/`, setup or locked mode to `/setup` | Branding | `login` N | Adapted: the same page, submitting through the shell's `sign_in`; the token is kept in Windows Credential Manager, not a cookie | 11, among them `public-sign-in`, `public-guest`, `white-label`, `security-headers`, `webkit` | The desktop's `signIn` throws by design (`apps/desktop/src/platform/session-state.ts`), and the login action is not on the desktop (`NOT_ON_DESKTOP`, ADR 0012). Phase 8 |
| `/setup`, `setup/page.tsx` | Signed out, the deployment in setup mode; production also needs the setup key | env: the production settings, the setup key | `setupOwner` N | Web only: it creates a new deployment's first Owner. The desktop is a client of a finished deployment (`missingProductionSetup()` returns nothing in `apps/desktop/src/platform/session-state.ts`) | None; the action's guard is in `src/server/actions/guards.test.ts` | Question 3 |
| `/recover`, `recover/page.tsx` | Signed out; setup or locked mode go to `/setup` | env: the setup key | `recovery` N | Web only: the Owner's recovery with the deployment's setup key (`src/server/actions/recovery.ts`). Proposal: the desktop's sign-in links to the web page | `privacy`, `quality`, `webkit`; `tests/db/recovery.test.ts` | Question 3 |
| `/invite/[token]`, `invite/[token]/page.tsx` | Anyone | None | None | Same page (local data) | None | A static notice that invitation links are no longer used. Nothing on the desktop links to it |
| `/privacy`, `privacy/page.tsx` | Anyone | Branding | None | Same page (local data) | `privacy`, `field-metrics`, `webkit` | Says nothing yet about copies on a device (question 1). The contact copy uses the clipboard (`src/lib/copy-text.ts`) |
| `/public`, `public/page.tsx` | Anyone | A teams, champions; B the lineup, players, public social links; images from `/api/public/*` | None; `getOrCreateTeam` inserts a team if none exists (never on the device: phase 6) | Same page, server reads on demand: `loadPublicTeam` (`src/server/public/team.ts`) runs on the server | 13, among them `public-guest`, `public-sign-in`, `large-text-public`, `team-carousel`, `social-cards` | The lineup tables are only in copies with `view-team`, and a signed-out device holds no copy. Question 2. Phase 10 |
| `/public/leaderboards`, `public/leaderboards/page.tsx` | Anyone, if `UNIIVERSE_PUBLIC_RIOT_DATA` is on (`src/server/public/access.ts`); else not found | A; B games; U `multikill-champion-rates`, else C `match_multikills`; env | None | Same page, server reads on demand | `public-guest` | The desktop takes the switch from the server's word (`apps/desktop/src/platform/server-facts.ts`, phase 6): until the server has said, the page is not found there. Phases 9, 10 |
| `/welcome`, `welcome/page.tsx` | Signed in: a password change owed gets the password step; otherwise an account with a player whose setup is unfinished, or `?step=name` or `profile` to go back | The onboarding answers (`users`, omitted from the copy: SYNC.md §4); branding | `setPermanentPassword` N, `saveSetupProgress` O, `finishSetup` Q | Online only: a session owing a password change or in first-time setup has no sync scope (SYNC.md §3) | `demo-viewer`, `quality`; its form's test id `setup-form` is also used by `display-name`, `players-directory`, `card-layout` | Its sign-out form posts to `/api/auth/logout`. The first sync starts once setup is done. Phases 8, 9 |
| `/welcome/personalise`, `welcome/personalise/page.tsx` | Signed in, setup finished, with a player | A champions; B the member's player, accounts, rank, social links; the avatar | `saveSocialLinks` O, `setCardStyle` O, `uploadCardBanner` Q, `removeCardBanner` Q, avatar Q | Same page (local data), once the first sync has landed | `demo-viewer`, `phone-wraps`, `quality` | |
| `/preview/login`, `preview/login/page.tsx` | Administrator (`src/app/preview/guard.ts`) | Branding | None | Same page (local data) | `mobile-landscape` | Admin → Previews shows it in a frame, which the desktop blocks (`/admin/previews`) |
| `/preview/setup`, `preview/setup/page.tsx` | Administrator | Branding | None | Same page (local data) | `mobile-landscape`, `onboarding-preview`, `quality` | As `/preview/login` |

### Team

| Page or route | Who | Reads | Writes | Desktop plan | Web tests | Notes |
|---|---|---|---|---|---|---|
| `/team`, `(app)/team/page.tsx` | `view-team` | A; B the lineup, players, pools, accounts (ranks only with statistics), rank history; the freshness digest (also U `team_bookmarks`); env `RIOT_API_KEY`, `UNIIVERSE_PUBLIC_RIOT_DATA` | `setLineupSlot` Q†, `setLineupSubstitute` Q†; `getPlayerPeek` R; the card customiser (`CustomiseCardButton` in `src/components/team/team-roster.tsx`): `setCardStyle` O, banner Q | Same page (local data) | 67, among them `team`, `team-layout`, `team-carousel`, `team-flip`, `team-nav`, `members`, `large-text-lineup` | Lineup changes are refused offline. On the web, `getOrCreateTeam` and `getCurrentLineup` insert missing rows; on the device they write nothing (cross-cutting: writes on read paths) |
| `/players`, `(app)/players/page.tsx` | `view-players` | A; B players, pools, accounts, social links, avatars; the freshness digest; env `RIOT_API_KEY` | `getPlayerPeek` R | Same page (local data) | 60, among them `players-directory`, `large-text-roster-figures` | `?archived=1` lists archived profiles for `manage-players`; whether they are in the copy is not verified (`src/server/sync/scope.ts`) |
| `/leaderboards`, `(app)/leaderboards/page.tsx` | `view-teammate-stats` | A; B games, ranks; U `multikill-champion-rates`, else C `match_multikills`; env `RIOT_API_KEY` | `summariseMatches` during the load (`src/server/leaderboards/service.ts`); the multikill champion rates worked out and stored when none are (`src/server/leaderboards/multikill-rates-store.ts`) | Same page, server reads on demand | 30, among them `leaderboards-recent`, `leaderboards-new-season`, `leaderboards-full-roster`, `large-text-leaderboards`, `multikills` | The load copies figures from stored game records into `account_matches` (`src/server/accounts/match-summary.ts`), and the rates into `app_settings`. The copy never computes shared data (SYNC.md §1): on the device neither writes, and without stored rates the board holds each game to its role's rate and says so (phase 6). Phase 10 |
| `/matches`, `(app)/matches/page.tsx` | `view-matches`; its games also need `view-teammate-stats`, else the empty state `matches-no-stats` | A; B games; C `match_details` (`src/server/matches/compositions.ts`, `together-scores.ts`); U `team_bookmarks` (`src/server/matches/links.ts`); env `RIOT_API_KEY` | `setTeamBookmark` O; the game window's reads R | Same page, server reads on demand | 37, among them `matches-workspace`, `played-together`, `bookmarks`, `match-teams` | `?view=encounters` redirects to the profile's Encounters (`encountersRedirect`, `src/lib/nav.ts`) |

### Champions and Resources

| Page or route | Who | Reads | Writes | Desktop plan | Web tests | Notes |
|---|---|---|---|---|---|---|
| `/lookup`, `(app)/lookup/page.tsx` | Any account | A champions, patches; U `champion_abilities`, `ability_range_review`, `riot_assets`, `riot_build_data`; C global builds | None | Same page, server reads on demand | 18, among them `champion-lookup`, `champion-builds`, `champion-intel-workspace` | Its ability data can be local once those keys are in the `app_settings` allowlist (SYNC.md §2). Phase 9 |
| `/resources`, `(app)/resources/page.tsx` | Any account | U `app_settings` "resources" (`src/server/resources/library.ts`) | None; favourites stay on the device (`uniiverse.resources.favourites.v1`) | Same page, server reads on demand; local once "resources" is in the allowlist | 18, among them `resources`, `large-text-resources` | The site icons it ships (`public/resource-icons/`, 6 files) are not in the desktop build: `apps/desktop/public` holds only `demo-db.tar.gz`. Phase 7 |
| `/resources/matchups` (redirect), `(app)/resources/matchups/page.tsx` | Anyone; the target checks | None | None | Same page (local data) | `champion-lookup`, `public-guest`; `src/components/champion-lookup/address.test.ts` | Matchup Intel's old address. On the web `src/proxy.ts` answers first with a 308; on the desktop the page's own redirect runs |

### My Profile

| Page or route | Who | Reads | Writes | Desktop plan | Web tests | Notes |
|---|---|---|---|---|---|---|
| `/overview`, `(app)/overview/page.tsx` | Any account | A; B the member's player, pools, accounts, games, mastery, champion history, rank history; env `RIOT_API_KEY` | `saveProfilePatch` O (`src/components/profile/use-profile-autosave.ts`, `first-role.tsx`); `getChampionPreview`, `getPairingGames` R; the profile header's (layouts) | Same page (local data) | 20, among them `journeys`, `seasons`, `card-layout`, `social-links` | The tab asks `riotKeyConfigured()` (`src/components/players/profile-overview-tab.tsx:71`), which the desktop swaps for the server's word (`apps/desktop/src/platform/server-facts.ts`). The champion preview reads game records (C) through the server. Phase 10 |
| `/overview/champions`, `(app)/overview/champions/page.tsx` | Any account | A; B champion history, games, mastery; env `RIOT_API_KEY` | `getChampionPreview`, `getPairingGames` R, reading C `match_details`, `match_timelines` (`src/server/players/matchups.ts`) | Same page, server reads on demand | `seasons`, `demo-viewer`, `large-text-pages`, `quality`, `responsive` | The list is local; the preview's games come from the server |
| `/overview/matches`, `(app)/overview/matches/page.tsx` | Any account | B games; C `match_details` (`src/server/players/match-history.ts`, `encounters.ts`), `last_known_ranks` (`participant-ranks.ts`); U `team_bookmarks`; env `RIOT_API_KEY` | The game window: `getMatchDetail`, `getMatchTimeline`, `getMatchGroups`, `getMatchMeetings`, `getMatchRanks` R | Same page, server reads on demand | `journeys`, `seasons`, `one-screen`, `large-text-pages`, `public-guest`, `quality`, `responsive` | The game window's reads may call Riot and store the answer, on the server. Rank checks are offered only where a Riot key is set (`rankChecksAvailable`, `participant-ranks.ts:202`). A kept game record can change after an erasure (cross-cutting). Phases 9, 10 |
| `/overview/accounts`, `(app)/overview/accounts/page.tsx` | Any account | B the member's accounts and their sync state; env `RIOT_API_KEY` | The Riot accounts panel (`src/components/team/riot-accounts-panel.tsx`): `addPlayerAccount` N, `changeRiotId` N, `syncPlayerAccount` N, `removePlayerAccount` Q†, `setMainAccount` Q†, `reorderAccounts` O | Same page (local data); its writes go to the server | `cross-device`, `public-guest`, `responsive` | Without `riotConfigured` the panel shows the notice that Riot data is not available (`riot-accounts-panel.tsx:310`) and no retry (:270); its link form stays (:281), and its action runs on the server, which decides. On the desktop it reads as off until the server's word arrives (phases 8, 9). Phase 10 |
| `/overview/matchups` (redirect), `(app)/overview/matchups/page.tsx` | Anyone; the target checks | None | None | Same page (local data) | `public-guest`, `seasons` | `matchupsRedirect` (`src/lib/nav.ts`) |

### Teammate profiles

| Page or route | Who | Reads | Writes | Desktop plan | Web tests | Notes |
|---|---|---|---|---|---|---|
| `/players/[id]`, `(app)/players/[id]/page.tsx` | `view-players`, and a profile the viewer may open (`viewableProfileHeader`), else not found; one's own goes to `/overview` | As `/overview`; ranks and statistics only with `view-teammate-stats` | `saveProfilePatch` O† (a manager's edit, `manage-players`); the profile header's (layouts) | Same page (local data) | 24, among them `permission-boundaries`, `encounters`, `card-studio`, `readability` | |
| `/players/[id]/champions`, `(app)/players/[id]/champions/page.tsx` | As `/players/[id]` | As `/overview/champions` | As `/overview/champions` | Same page, server reads on demand | `all-champions-workspace`, `card-studio`, `detail-panel`, `mobile-refinements`, `readability` | |
| `/players/[id]/matches`, `(app)/players/[id]/matches/page.tsx` | As `/players/[id]` | As `/overview/matches` | As `/overview/matches` | Same page, server reads on demand | 20, among them `match-breakdown`, `match-card-ranks`, `match-lp`, `match-ranks`, `match-score`, `possible-groups` | |
| `/players/[id]/accounts`, `(app)/players/[id]/accounts/page.tsx` | As `/players/[id]` | B the player's accounts, ranks only with statistics | The Riot accounts panel, for those who manage the player's accounts (`manage-players`): as `/overview/accounts` | Same page (local data); its writes go to the server | `account-privacy`, `journeys`, `permission-boundaries`, `player-data` | |
| `/players/[id]/edit` (redirect), `(app)/players/[id]/edit/page.tsx` | Anyone; the target checks | None | None | Same page (local data) | None | Goes to `/players/[id]/champions` |
| `/players/[id]/matchups` (redirect), `(app)/players/[id]/matchups/page.tsx` | Anyone; the target checks | None | None | Same page (local data) | None | `matchupsRedirect` |
| `/players/[id]/stats` (redirect), `(app)/players/[id]/stats/page.tsx` | Anyone; the target checks | None | None | Same page (local data) | None | Goes to `/players/[id]`, keeping the query |

### Account

| Page or route | Who | Reads | Writes | Desktop plan | Web tests | Notes |
|---|---|---|---|---|---|---|
| `/settings`, `(app)/settings/page.tsx` | Any account | B the member's user and player: names, social links, avatar; the device's own storage | `src/components/settings/account-settings.tsx`: `changeUsername` Q, `changeDisplayName` Q, `saveSocialLinks` O, avatar Q, `changeOwnPassword` N, `signOutOtherDevices` N | Same page (local data) | 29, among them `settings-workspace`, `account-screen`, `avatar-editor`, `display-name`, `social-links` | "On this device" speaks of "this browser" (`src/components/settings/on-this-device.tsx`). Phase 11 |
| `/settings/riot` (redirect), `(app)/settings/riot/page.tsx` | Anyone; the target checks | None | None | Same page (local data) | None; `src/app/page-guards.test.ts` lists it | Goes to `/overview/accounts` |
| `/me`, `(app)/me/page.tsx` | Any account; one with a player goes to its profile | The member's user | `completeProfile` N (`src/components/auth/complete-profile-form.tsx`), `changeOwnPassword` N | Same page (local data); its writes go to the server | `large-text-pages`, `responsive` | For accounts without a player |
| `/no-access`, `(app)/no-access/page.tsx` | No check; reads the session | The session | None | Same page (local data) | `quality` | |

### Admin Mode

| Page or route | Who | Reads | Writes | Desktop plan | Web tests | Notes |
|---|---|---|---|---|---|---|
| `/admin`, `(admin)/admin/page.tsx` | `manage-users`, `manage-branding` or `manage-data` | U `audit_events`; S `data_refresh_status`; B users, players (`src/server/admin/needs-you.ts`); env `RIOT_API_KEY` | None | Online only | 11, among them `admin`, `journeys`, `cross-device` | Its "needs you" list reads the audit log and the refresh state, which no device holds |
| `/admin/audit`, `(admin)/admin/audit/page.tsx` | As `/admin` | U `audit_events` (`src/server/audit/log.ts`) | `loadOlderAudit` R | Online only | 9, among them `audit-workspace`, `erasure` | |
| `/admin/branding`, `(admin)/admin/branding/page.tsx` | `manage-branding` | U branding; S brand images | `saveBranding` Q†, `resetBranding` Q†, `finishBrandUpload` N, `removeBrandAsset` N; chunks to `/api/branding/upload` | Online only | 13, among them `admin-branding`, `white-label` | Also holds the public page's section (`?section=public`). The desktop's window title and installer name do not follow it (question 4) |
| `/admin/data`, `(admin)/admin/data/page.tsx` | `manage-data` | S job runs, refresh state, schedules, the database connection (`src/server/ops/status.ts`, `getDbHandle`); U `app_settings` Riot static data (shard names, range reviews); C global builds (`src/server/global-builds/state.ts`); env | `runJob`, `saveSchedule`, `demoData` N (`src/components/settings/settings-panels.tsx`); `retryPendingAccounts`, `checkRiotKey` N (`riot-health-panel.tsx`) | Server snapshot | `admin-safety`, `navigation-reach`, `one-screen`, `phone-wraps`, `quality`, `webkit` | Reads the server's own state (FEASIBILITY.md, P1). Its module cannot load on the desktop today: `src/server/db/tls-probe.ts` reads the server database's certificates as it loads (PLAN.md §8). Phase 10 |
| `/admin/matchup-notes` (redirect), `(admin)/admin/matchup-notes/page.tsx` | Anyone; the target checks | None | None | Same page (local data) | `quality` | Goes to `/admin`; Matchup Intel is retired |
| `/admin/people`, `(admin)/admin/people/page.tsx` | `manage-users` | Users with every column, including those the copy omits (SYNC.md §4); B players, accounts, the lineup (`src/server/auth/account-admin.ts`); U `permission_presets`; env `RIOT_API_KEY` | Person view (`src/components/admin/person-view.tsx`): `personActivity` R; `setMemberDisplayName`, `signOutEverywhere`, `moderatePicture`, `moderateSocialLink` N; `archivePlayer` Q†. `account-actions.tsx`: `setMemberUsername`, `resetPassword`, `withdrawTemporaryPassword`, `setAccountActive`, `reactivateWithTemporaryPassword`, `deleteAccount`, `deleteProfile` N. `saveAccess` N. `verifyRiotId`, `createPlayerAccount` N | Online only | 16, among them `admin-people`, `people-workspace`, `admin-safety` | A temporary password is copied to the clipboard (`account-actions.tsx:47`) |
| `/admin/people/access`, `(admin)/admin/people/access/page.tsx` | `manage-users` | U `permission_presets` (`src/server/repositories/permissions.ts`); users, with columns the copy omits | `savePermissionPreset`, `deletePermissionPreset` N (`src/components/admin/permissions-editor.tsx`) | Online only | 9, among them `people-workspace`, `navigation-landings` | |
| `/admin/people/privacy`, `(admin)/admin/people/privacy/page.tsx` | `manage-users` | S erasure records (`src/server/privacy/ledger.ts`); B users | `previewErasure`, `previewFormerErasure` R; `erase`, `eraseFormer` N (`erase-person.tsx`); `releaseErasure`, `reconcileErasures`, `exportErasures`, `importErasures` N (`erasure-records.tsx`) | Online only | 8, among them `erasure`, `admin-safety` | The app's only download: the erasure records as a JSON file (`erasure-records.tsx:152-155`). An erasure must reach every copy (cross-cutting) |
| `/admin/players` (redirect), `(admin)/admin/players/page.tsx` | Anyone; the target checks | None | None | Same page (local data) | `admin` | Goes to `/admin/people` |
| `/admin/previews`, `(admin)/admin/previews/page.tsx` | `manage-branding` | Branding | None | Adapted: its two previews are frames of `/preview/login` and `/preview/setup` (`src/components/admin/preview-studio.tsx:10-11, 106`), and the desktop's policy has `frame-src 'none'`. Proposal: render them in place | 8, among them `admin-previews` | Phase 10 |
| `/admin/public-access` (redirect), `(admin)/admin/public-access/page.tsx` | Anyone; the target checks | None | None | Same page (local data) | `admin-branding`, `public-guest` | Goes to `/admin/branding?section=public#brand-public`. Whether the renderer scrolls to the fragment is not verified |
| `/admin/resources`, `(admin)/admin/resources/page.tsx` | `manage-branding` | U "resources" | `addResource`, `updateResource`, `setResourceHidden`, `moveResource`, `removeResource`, `restoreResourceDefaults` Q† (`src/components/resources/resources-manager.tsx`) | Online only | 7, among them `resources` | |
| `/admin/settings`, `(admin)/admin/settings/page.tsx` | Administrator; others go to `/settings` | As `/settings` | As `/settings` | Same page (local data) | 10, among them `settings-workspace`, `admin-branding` | The same account settings, in Admin Mode |
| `/admin/system`, `(admin)/admin/system/page.tsx` | `manage-data` | S job runs and diagnostics (`src/server/ops/diagnostics.ts`), field metrics (`src/server/observability/web-vitals.ts`), the server's own status; env `RIOT_API_KEY` (`system/page.tsx:130`) | The job buttons of `settings-panels.tsx` N | Server snapshot | 9, among them `system-health-workspace` | Its field performance covers the web only: the desktop sends no metrics. Phase 10 |
| `/admin/users` (redirect), `(admin)/admin/users/page.tsx` | Anyone; the target checks | None | None | Same page (local data) | `admin` | Goes to `/admin/people` |

### Route handlers

| Page or route | Who | Reads | Writes | Desktop plan | Web tests | Notes |
|---|---|---|---|---|---|---|
| `/api/auth/logout`, `api/auth/logout/route.ts` | Anyone, POST | S sessions | Ends the browser's sessions, clears three cookies, 303 to `/` | Native handler: the shell's `sign_out` ends the server session (`/api/desktop/session/end`) and forgets the token; `clearCopy` empties the copy (SYNC.md §7) | `public-sign-in`; `tests/db/single-sign-in.test.ts` | Posted by the account menu and `/welcome`. Phase 8 |
| `/api/avatars/[userId]`, `api/avatars/[userId]/route.ts` | Signed in; another's picture only if their profile may be opened (`mayOpenProfile`) | S the picture | None | Native handler: fetched from the server with the session and kept on disk (PLAN.md phase 7, images) | `avatar-editor`, `public-guest`, `studio-touch`, `team-layout`; `tests/db/profile-visibility.test.ts` | Images are never copied (SYNC.md §2). Phase 7 |
| `/api/branding/[asset]`, `api/branding/[asset]/route.ts` | Anyone | S brand images | Stores a web copy after answering (`after`) | Native handler, as avatars | `security-headers`, `team-logo`, `webkit` | The web copy is made on the server only. Phase 7 |
| `/api/branding/upload`, `api/branding/upload/route.ts` | `manage-branding` | None | Stores one chunk of up to `BRAND_UPLOAD_CHUNK_BYTES` | Online only: the chunks go to a route handler, not an action, so the desktop needs an endpoint of its own for them (ADR 0012, "Consequences") | None; `tests/db/branding.test.ts` | Phase 10 |
| `/api/card-banners/[playerId]`, `api/card-banners/[playerId]/route.ts` | Signed in, `mayOpenProfile` | S the banner | None | Native handler, as avatars | `public-guest` | Phase 7 |
| `/api/freshness`, `api/freshness/route.ts` | Signed in, by scope: a player, the team or the jobs (`src/server/auth/permissions.ts:190-192`) | The freshness digests (`src/server/ops/freshness.ts`): B, C `match_timelines` and `last_known_ranks`, U `app_settings` leases and `team_bookmarks`, S job runs | The player scope starts `refreshPlayerAccountsIfDue` after answering (Riot) | Adapted: the watcher compares the copy's own sync state (SYNC.md §11); the visit-started refresh becomes a server call | `auto-update`, `champion-preview`; `src/app/api/freshness/route.test.ts` | Polled by `src/components/ui/freshness-watcher.tsx`. Phases 9, 10 |
| `/api/global-builds`, `api/global-builds/route.ts` | `CRON_SECRET` | None | Stores the collector's global builds | Web only: the scheduled collector's endpoint | None; `tests/db/global-builds-ingest.test.ts` | Question 3 |
| `/api/health`, `api/health/route.ts` | Anyone | S the database, schedules, the Riot key's state | None | Web only: the deployment's health check | `security-headers`, `system-health-workspace`; `tests/db/health-route.test.ts` | Question 3 |
| `/api/jobs/[job]`, `api/jobs/[job]/route.ts` | `CRON_SECRET`, GET or POST | None | Runs any job, setup jobs included, as `src/server/jobs/registry.ts` documents | Web only: Data jobs and the schedules call it | `permission-boundaries`; `tests/db/job-endpoint.test.ts` | Question 3 |
| `/api/mode`, `api/mode/route.ts` | Signed in; Admin Mode for administrators only | The session | Sets the `uniiverse_view` cookie, 303 to the mode's home | Native handler: keeps the choice on the device (the cookie stand-in, `apps/desktop/src/shims/next-headers.ts`) | `admin`, `journeys`; `tests/db/administrators.test.ts` | Phase 10 |
| `/api/public/avatars/[playerId]`, `api/public/avatars/[playerId]/route.ts` | Anyone; lineup starters and designated substitutes only (`src/server/public/image-response.ts`) | S the picture | None | Native handler | `public-guest`; `tests/db/public-access.test.ts`, `tests/db/public-image-cache.test.ts` | Phase 7 |
| `/api/public/card-banners/[playerId]`, `api/public/card-banners/[playerId]/route.ts` | As public avatars | S the banner | None | Native handler | None found | Phase 7 |
| `/api/vitals`, `api/vitals/route.ts` | Anyone; ignored while field metrics are off | None | Records page-speed metrics (`src/server/observability/web-vitals.ts`) | Web only: the desktop sends none (`UNIIVERSE_FIELD_METRICS` is "off" in its build) | `field-metrics`; `src/app/api/vitals/route.test.ts` | Question 3 |

### Layouts

| Page or route | Who | Reads | Writes | Desktop plan | Web tests | Notes |
|---|---|---|---|---|---|---|
| Root, `layout.tsx` | Every page | Branding; the shell's metadata (`src/server/ops/shell-metadata.ts`) | None | Adapted: replaced by `apps/desktop/src/platform/root-layout.tsx`, without the service worker, the install prompt and the new-version reload. Inter comes from `@fontsource-variable/inter` rather than `next/font/local` | Through every page | The desktop's early scripts leave out the web's install capture (`earlyScripts` in `apps/desktop/vite.config.ts`, phase 6) |
| Player Mode, `(app)/layout.tsx` | Its pages | The shell status (`src/server/ops/shell.ts`): A patches, S `data_refresh_status`, branding | `after(() => runTickIfDue(db))` (line 35): a visit may start the server's background refresh | Adapted: the app shell (`src/components/app-shell.tsx`) without Install App, with sign-out and the mode switch through native handlers; `runTickIfDue` does nothing (`apps/desktop/src/platform/background.ts`) | Through its pages | The shell's refresh state must come from the sync. The account guard is not verified on the desktop (cross-cutting). Phases 6, 9 |
| Admin Mode, `(admin)/layout.tsx` | Its pages | As `(app)` | As `(app)` (line 41) | Adapted, as `(app)` | Through its pages | |
| Admin column, `(admin)/admin/layout.tsx` | Its pages | None | None | Same page (local data) | Through its pages | The workspace column only (`WS_COLUMN`) |
| Users & Permissions, `(admin)/admin/people/layout.tsx` | Its pages | None | None | Same page (local data) | Through its pages | The section's page header |
| My Profile, `(app)/overview/layout.tsx` | Its pages | B the profile header (`src/components/players/profile-sections.tsx`); the freshness digest | The profile header: `setCardStyle` O, `uploadCardBanner` Q, `removeCardBanner` Q, `saveSocialLinks` O, `ownSocialLinks`, `listChampionSkins`, `cardPreviewFigures` R (`src/components/players/customise-card.tsx`); avatar Q (`src/components/profile/avatar-upload.tsx`); Refresh: `refreshMatches`, `catchUpFigures` N (`src/components/ui/refresh-store.ts`) | Same page (local data) | Through its pages | Refresh shows only if `refreshAvailable()` finds a Riot key (`profile-sections.tsx:125`), so the server must say whether it is available. The freshness watcher follows the sync. Phases 9, 10 |
| Teammate profile, `(app)/players/[id]/layout.tsx` | Its pages | As My Profile | As My Profile, for those who may (`canManageRiotAccounts` for Refresh) | Same page (local data) | Through its pages | As My Profile |
| Public, `public/layout.tsx` | Its pages | Branding | None | Adapted: no Install App (`InstallAppEntry`, line 75); sign-in leads to the desktop's | Through its pages | Phase 6, the platform flag |

### Writes: the server actions

All 94, by module in `src/server/actions/`, with their classes. Components are under `src/components/`. The table drops the `Action` suffix that every export but `recoveryAvailable` carries: `saveAccess` is `saveAccessAction`. The action call's allowlist uses the exported names.

| Module | Actions and classes | Called from |
|---|---|---|
| `account.ts` (7) | `changeUsername` Q, `changeDisplayName` Q, `ownSocialLinks` R, `saveSocialLinks` O, `uploadAvatar` Q, `removeAvatar` Q, `signOutOtherDevices` N | `settings/account-details.tsx`, `settings/social-links-editor.tsx`, `players/customise-card.tsx`, `profile/avatar-upload.tsx`, `settings/change-password-panel.tsx` |
| `accounts.ts` (8) | `addPlayerAccount` N, `changeRiotId` N, `removePlayerAccount` Q†, `setMainAccount` Q†, `reorderAccounts` O, `syncPlayerAccount` N, `retryPendingAccounts` N, `checkRiotKey` N | `team/riot-accounts-panel.tsx`, `settings/riot-health-panel.tsx` |
| `audit.ts` (2) | `loadOlderAudit` R, `personActivity` R | `admin/audit-log.tsx`, `admin/person-view.tsx` |
| `auth.ts` (6) | `login` N, `setupOwner` N, `logout` N, `saveSetupProgress` O, `setPermanentPassword` N, `finishSetup` Q | `src/app/login/login-form.tsx`, `public/sign-in.tsx`, `src/app/setup/setup-form.tsx`, `auth/setup-form.tsx`, `auth/set-password-form.tsx` |
| `branding.ts` (5) | `saveBranding` Q†, `resetBranding` Q†, `uploadBrandAsset` N, `finishBrandUpload` N, `removeBrandAsset` N | `settings/branding-panel.tsx` |
| `champion-preview.ts` (2) | `getChampionPreview` R, `getPairingGames` R | `players/preview-data.ts` |
| `match-history.ts` (7) | `getMatchDetail`, `getMatchTimeline`, `getMatchGroups`, `getMatchMeetings`, `getMatchRanks` R; `refreshMatches` N, `catchUpFigures` N | `match-history/match-detail.tsx`, `match-detail-cache.tsx`, `post-game.tsx`, `leaderboards/record-game.tsx`, `ui/refresh-store.ts` |
| `matches.ts` (1) | `setTeamBookmark` O | `matches/bookmark-button.tsx` |
| `member-admin.ts` (6) | `setMemberDisplayName`, `setMemberUsername`, `signOutEverywhere`, `moderatePicture`, `moderateSocialLink`, `saveAccess`: N | `admin/person-view.tsx`, `admin/account-actions.tsx`, `admin/access-dialog.tsx` |
| `player-peek.ts` (1) | `getPlayerPeek` R | `players/player-peek.tsx` |
| `players.ts` (10) | `currentSession` R, `archivePlayer` Q†, `setLineupSlot` Q†, `setLineupSubstitute` Q†, `saveProfilePatch` O (a teammate's: †), `setCardStyle` O, `uploadCardBanner` Q, `removeCardBanner` Q, `listChampionSkins` R, `cardPreviewFigures` R | `team/team-roster.tsx`, `admin/person-view.tsx`, `profile/use-profile-autosave.ts`, `profile/first-role.tsx`, `players/customise-card.tsx` |
| `privacy.ts` (9) | `previewErasure`, `previewFormerErasure`, `listErasures` R; `erase`, `eraseFormer`, `releaseErasure`, `reconcileErasures`, `exportErasures`, `importErasures` N | `admin/erase-person.tsx`, `admin/erasure-records.tsx` |
| `recovery.ts` (2) | `recovery` N, `recoveryAvailable` R | `src/app/recover/recover-form.tsx` |
| `resources.ts` (7) | `getManagedResources` R; `addResource`, `updateResource`, `setResourceHidden`, `moveResource`, `removeResource`, `restoreResourceDefaults` Q† | `resources/resources-manager.tsx` |
| `settings.ts` (3) | `runJob`, `saveSchedule`, `demoData`: N | `settings/settings-panels.tsx` |
| `users.ts` (18) | All N: `verifyRiotId`, `createPlayerAccount`, `setTeamMember`, `resetPassword`, `withdrawTemporaryPassword`, `setAccountActive`, `reactivateWithTemporaryPassword`, `deleteAccount`, `deleteProfile`, `setAdministrator`, `setAccountRole`, `changeOwnPassword`, `completeProfile`, `setUserPermissions`, `setAccessLevel`, `setAccessGroups`, `savePermissionPreset`, `deletePermissionPreset` | `admin/add-player-account.tsx`, `admin/account-actions.tsx`, `admin/permissions-editor.tsx`, `settings/change-password-panel.tsx`, `auth/complete-profile-form.tsx` |

**No component calls 12 of them:** `currentSessionAction`, `logoutAction`, `uploadBrandAssetAction`, `listErasuresAction`, `recoveryAvailable`, `getManagedResourcesAction`, `setTeamMemberAction`, `setAdministratorAction`, `setAccountRoleAction`, `setUserPermissionsAction`, `setAccessLevelAction` and `setAccessGroupsAction` (their exported names). The interface signs out through `/api/auth/logout`, uploads brand images through `/api/branding/upload`, and saves access through `saveAccessAction`. **Done (ADR 0012):** the action call (`POST /api/desktop/actions/run`) accepts only the actions the interface calls, by exported name, rather than every export: the 82 less the three that start a browser session (`login`, `setupOwner`, `recovery`), 79 in all (`src/lib/desktop-actions.ts`). The other 15 exports are listed with their reasons in `NOT_ON_DESKTOP`, and a test fails when an export is in neither list.

**Notes on the classes.**

- `saveSetupProgress` O and `finishSetup` Q are moot: `/welcome` is online only.
- The uploads (`uploadAvatar`, `uploadCardBanner`) are Q; a queued upload would hold the file in the outbox. Proposal: keep them online only.
- `setTeamBookmark` is O, but the team sees bookmarks and `manage-matches` removes anyone's, so §9's "anything others rely on" may make it consequential. Phase 12 decides.
- The game window's reads (`getMatchDetail`, `getMatchTimeline`, `getMatchRanks`) can call Riot and store the answer, and storing a game's record also rewrites its summary in `account_matches`, which is synced. On the desktop they run on the server, where they already do. The catalogue marks them `stores`, so their answers carry the cursor that holds what they stored, as a write's does (ADR 0012).
- `setCardStyle` and `reorderAccounts` are O, but their guards (`requirePlayerEditor`, `requireRiotAccountEditor`) also let an editor act on another member's profile, as on the web. Queued offline, such an edit could replay over that member's newer change, so it queues as Q when the profile is not the caller's own. Phase 12.

## Cross-cutting features

| Feature | On the web | Desktop plan | Notes |
|---|---|---|---|
| **Sign-in and sessions** | A cookie session of 24 hours (`SESSION_HOURS`, `src/server/auth/config.ts`); one account per browser (`src/server/auth/account-jar.ts`) | Adapted: a bearer session from `/api/desktop/session`; its token in Windows Credential Manager (`apps/desktop/src-tauri/src/secure.rs`), forgotten on a 401 (`server.rs`) | The lifetime is the owner's decision D1 (ADR 0006). Phase 8 |
| **Permissions** | `requirePageAccess` in every page (`src/app/page-guards.test.ts`); action guards (`src/server/actions/guards.test.ts`) | Same: pages check a snapshot of identity and rights the server sends; the server checks every action and every sync again (PLAN.md phase 6; SYNC.md §1) | Done in phase 6: one set of guards (`src/server/auth/guards.ts`); the desktop swaps only the session's source (`apps/desktop/src/platform/session-state.ts`), and every action it calls runs on the server under its own guard (ADR 0012) |
| **What a viewer may see** | Each page filters on the server (`docs/PROFILE_VISIBILITY.md`) | The copy holds what the viewer may see, redacted (SYNC.md §3–4) | Phase 9 |
| **Writes** | 94 server actions | All on the server through the action call; consequential writes refused offline, a short personal list queued (SYNC.md §9) | Phases 6, 12 |
| **Riot** | Server only. At the inventory, 21 reads of `process.env.RIOT_API_KEY` outside the jobs, global builds, the Riot client and tests, 18 of them in pages and loaders the device renders | The device never calls Riot (ADR 0007). Done in phase 6: all but two ask one rule, `riotKeyConfigured()` (`src/server/riot/configured.ts`, the client's own reading of the key), and the desktop swaps it, and the public Riot data switch, for the server's word (`apps/desktop/src/platform/server-facts.ts`). The two, Admin → System's Environment panel and Admin → Data's credential check, read the key themselves and are to be server snapshots on the desktop (phase 10). `src/server/riot/configured.test.ts` fails when a module not on its list reads the key | Until the server has said (the session in phase 8, each sync in phase 9), both read as off: the device shows the web's notice that Riot data is not available, with no Refresh or rank checks, while its link form, whose action runs on the server, may link an account. Phases 8, 9 |
| **Mode switch** | `/api/mode` and the `uniiverse_view` cookie; the switch in the shell for administrators | Native handler | Phase 10 |
| **Account guard** | `src/components/account-guard.tsx`: the `uniiverse_who` cookie and a `BroadcastChannel`, so a tab notices another account signing in | Adapted: one window and one member per device (PLAN.md phase 8). How the guard behaves without the identity cookie, which only the server sets, is not verified | Phase 8 |
| **Branding and white label** | `app_settings` "branding" on nearly every page; images from `/api/branding/[asset]`; the product name in titles and in the Riot notice | The "branding" key in the `app_settings` allowlist (SYNC.md §2); images by native handler. The window title, product name and installer are "UNIIVERSE", fixed at build (`apps/desktop/src-tauri/tauri.conf.json`) | `apps/desktop/src/router/metadata.ts` says the page title shows in the window and taskbar: not verified natively, and the capability grants no window permission. Question 4. Phases 7, 9 |
| **Images** | Data Dragon (champions, items); CommunityDragon (rank emblems, `src/components/players/rank-emblem.tsx`; role icons, `src/domain/role-icons.ts`); the server's image routes | Data Dragon and the server's routes from a native disk cache (PLAN.md phase 7). CommunityDragon is not in the desktop's `img-src`, so emblems fall back to a tier-coloured dot and role icons to built-in shapes | A visible gap until CommunityDragon is a cached source too (proposal). `docs/RIOT_COMPLIANCE.md` says the app "does not mirror or rehost the images": Riot's registration (A6, ADR 0007) describes the cache. Phase 7 |
| **Dates and numbers** | `src/lib/format.ts`; the zone from `NEXT_PUBLIC_UNIIVERSE_TIME_ZONE`, default `Australia/Sydney` (line 14) | Same code. The desktop build lacks the variable, so it always uses the default | A deployment with another zone needs it from the server or the build; whether production sets one is not verified. Phase 7 |
| **One-screen desktop pages** | A fine pointer, at least 80rem (1280px) wide and 656px tall (`src/components/ui/posture.ts:67`); held by `e2e/one-screen.spec.ts` | Same. The window opens at 1440×900; its minimum is 768×520 (`tauri.conf.json`, ADR 0016). Below the gate the pages use their flow layouts, as the website does in a browser window of that size | ADR 0016 sets the minimum: 768 is the tablet shell's floor, 520 is above the short-window posture. Phase 11 checks scaling. At 150%, a 1920×1080 screen gives 1280×720 CSS pixels before the taskbar and title bar (not measured). Phases 7, 11 |
| **Accessibility** | The shared components; axe in `e2e/quality.spec.ts` | Same components; axe on the desktop's pages (PLAN.md phase 11) | Phase 11 |
| **Background work and freshness** | A visit may start the background refresh (`runTickIfDue`); `FreshnessWatcher` polls `/api/freshness`; a profile visit can start a Riot refresh | None on the device (`apps/desktop/src/platform/background.ts`; `UNIIVERSE_BACKGROUND_REFRESH` "false"). Freshness from the copy's sync time (SYNC.md §11) | Desktop use starts no server refresh, unlike a web visit; the database's schedule also calls the tick (`src/server/ops/tick-schedule-calls.ts`). Whether the desktop endpoints should start it is phase 9's |
| **Writes on read paths** | `getOrCreateTeam` and `getCurrentLineup` insert missing rows (`src/server/repositories/team.ts`); `summariseMatches`, and the multikill champion rates worked out and stored (`src/server/leaderboards/multikill-rates-store.ts`), on Leaderboards; the brand route's web copy; the game window's reads store Riot answers | Never in the copy (SYNC.md §1). Done in phase 6: the first four write nothing on the device (PLAN.md, phase 6), and the copy's session is read-only once migrated, so any other write fails (`apps/desktop/src/platform/db-prepare.ts`; every page swept on the demo copy, where Admin → Data's module cannot load, `apps/desktop/e2e/read-paths.spec.ts`; the team and lineup writes, which run only when their row is missing, `tests/db/desktop-read-paths.test.ts`). The brand route is a server endpoint, and the game window's reads are actions, which run on the server | The champion rates were found by the sweep. Phase 6 |
| **Erasure** | `src/server/privacy/erasure.ts` deletes the person's rows and rewrites the game records and timelines that name them (lines 611-639) | Deletions reach every device as deletes (ADR 0005). Kept game records (tier C) are dropped when the server rewrites or deletes them: the on-demand tables' changes enter the change log, and the next pull names them (ADR 0011; SYNC.md §10) | Found by this inventory: SYNC.md §10 had said a kept record "stays valid". The notice's wording is question 1. Phase 9 |
| **Downloads, uploads, clipboard** | One download (erasure records, a JSON file); uploads: avatar, card banner, brand images in chunks, erasure records import; clipboard in `src/lib/copy-text.ts`, `admin/account-actions.tsx:47`, `players/social-links.tsx:64`, `install/install-app.tsx:236`; no printing | The avatar and the card banner cross the action call as the data URLs the web sends, and the erasure records import as the text it sends (ADR 0012); the brand images' chunks need an endpoint of their own (phase 10). The download and the clipboard in WebView2 are not verified | `dragDropEnabled` is off (`tauri.conf.json`); the upload controls take files from a picker only. Phases 6, 7 |
| **External links** | New-tab links in 10 files (`person-view.tsx`, `preview-studio.tsx`, `player-link.tsx`, `opgg-history-link.tsx`, `encounter-games.tsx`, `riot-accounts-panel.tsx`, `social-links.tsx`, `resources-manager.tsx`, `resources-view.tsx`, `(admin)/admin/branding/page.tsx`) | Https links in the system browser through a native handler, other schemes refused (PLAN.md phase 7) | The prototype's router calls `window.open` for off-origin addresses (`apps/desktop/src/router/app.tsx`), and the shell has no opener yet. Phases 6, 7 |
| **Install App** | `src/app/manifest.ts` and its shortcuts (`MANIFEST_SHORTCUTS`, `src/lib/nav.ts`: My Profile, Team, Champions, Resources); `public/sw.js`, `public/offline.html`; Install App in `app-shell.tsx`, `account-menu.tsx`, `mobile-nav.tsx`, `src/app/public/layout.tsx` | Web only: the desktop is itself installed. The entries are hidden by the platform flag (PLAN.md phase 6); the desktop's root layout already drops the service worker and the prompt | Proposal: the same four shortcuts in the taskbar icon's jump list. Question 3. Phases 6, 7 |
| **New versions** | `NewVersionReload` reloads after a deployment (`src/components/new-version.tsx`) | Adapted: the signed updater (`update_check`, `update_install`; `apps/desktop/src-tauri/src/updates.rs`; ADR 0008), and a minimum client version the server can require (SYNC.md §14) | Phases 9, 16 |
| **Field metrics** | `/api/vitals` while `UNIIVERSE_FIELD_METRICS` allows; Admin → System Health shows them | Web only: the desktop sends none (`apps/desktop/src/shims/next-web-vitals.ts`) | Desktop speed is measured in phase 13. Question 3 |
| **Cookies and device storage** | Preferences in cookies that server components read (sidebar, rows per page, view mode); four items in local storage (`DEVICE_ITEMS`, `src/components/device-storage.ts`) | Same: the cookie stand-in keeps them in `document.cookie` (`apps/desktop/src/shims/next-headers.ts`); local storage stays in the web view's profile | "On this device" needs desktop wording. Whether sign-out clears them is phase 8's |
| **Old addresses** | `next.config.ts` sends Ranked Development's addresses to `/overview`; `src/proxy.ts` answers `/resources/matchups` with a 308 and sends signed-out visits to `/login?next=` | Web only: neither runs on the desktop, which has no address bar; the pages' own redirects do | Question 3 |
| **Loading, error and not-found states** | 15, 2 and 1 files | Same: the renderer reads them (`apps/desktop/src/router/routes.ts`, `boundaries.tsx`) | |
| **Security headers** | `SECURITY_HEADERS` and the page policy in `next.config.ts` | Adapted: the desktop's own policy in `tauri.conf.json` (images from itself, data, blobs and Data Dragon; no frames; connections to itself and the shell) | The policy is about 17 KB of script hashes (PLAN.md §8). Phases 7, 13 |
| **Demo data** | `UNIIVERSE_SEED_DEMO`; Admin → Data's demo action | The build sets `UNIIVERSE_SEED_DEMO` "false". The prototype embeds a demo database (`apps/desktop/public/demo-db.tar.gz`) that release builds leave out | Phase 7 |

## Retired and rejected features

**Retired.** Each was removed from the web app; none is in the desktop plan.

| Feature | Retired | What remains | Evidence |
|---|---|---|---|
| Draft (champion select drafting) | October 2026 | Old addresses not found; `users.draft_lead` kept unused, omitted from the copy | `STATUS.md` (Retired); `docs/STANDARDS.md`; `docs/2.0/PRESERVATION.md`; migration 0063 drops 9 tables, two columns and 6 enum types |
| Clash Scout (with its screenshot reading) | 23 Oct 2026 | Nothing; local storage cleanup removes `uniiverse.clash-scout.draft.v1` | `docs/CLASH_SCOUT.md`; `docs/ARCHITECTURE.md`; migration 0064 drops 2 tables |
| Meta & Trends (`/trends/*`) | 19 Oct 2026 | Nothing | Migration 0042 retires `view-trends`; 0062 drops 12 tables; 0068 drops the last 6 and the `stat_source` type |
| Patterns & Notes | Not verified | Nothing found | `STATUS.md`; `docs/STANDARDS.md` |
| Ranked Development (Solo Queue Blocks, the Ranked Improvement journal) | 29 Oct 2026 | Addresses redirect to `/overview` (`next.config.ts`); five tables kept, never copied (`ranked_blocks`, `ranked_games`, `ranked_profiles`, `development_plans`, `development_objectives`) | `docs/RANKED_DEVELOPMENT.md`; `src/sync/catalogue.ts` |
| Team insights (`/matches/insights`) | 23 Nov 2026 | Nothing | `docs/ARCHITECTURE.md` |
| Match notes, with the gold chart and the build order | 23 Nov 2026 | Nothing | `docs/MATCH_NOTES.md` |
| Matchup Intel, including Compare with a lane | 1 Dec 2026 (its own page on 23 Nov) | `/resources/matchups` redirects to Champions; `matchup_notes` kept and read by no page; `uniiverse.matchup-intel.v1` in the retired storage list | `docs/MATCHUP_INTEL.md`; `tests/db/matchup-notes.test.ts` |
| Champion experience labels | 2 Nov 2026 | Nothing shown | `docs/CHAMPION_EXPERIENCE_LABELS.md` |
| Team strength tags | Not dated | `player_tags` kept, read by nothing | `docs/ARCHITECTURE.md` |
| The Other Players group and the Coach role | Migration 0031 | Check constraints refuse both | `docs/ARCHITECTURE.md` |
| Invitation links | Not dated | `/invite/[token]` shows a notice; `invites` never copied | `src/app/invite/[token]/page.tsx` |
| The public profile switch | Not dated | Two `players` columns kept, omitted from the copy | `SYNC.md` §4 |
| The public page redesign | 20 Oct 2026, the day it went live | Nothing | `docs/ARCHITECTURE.md` |
| "Remember this device" and account switching | Not dated | The unused `remember` column; the `uniiverse_accounts` cookie's leftovers | ADR 0006; `src/server/auth/account-jar.ts` |
| The `builds-audit` and `high-elo-sample` jobs | 30 Nov 2026 | Nothing | `docs/DATA_PIPELINES.md`; migration 0074 drops 3 tables |
| Match prep | Migration 0076 | Nothing (`account_match_prep` dropped) | `drizzle/0076_retire_match_prep.sql` |

**Rejected.** Never built, by design: `docs/RIOT_COMPLIANCE.md`, "Things the app deliberately does NOT do". No League Client integration, no reading of the live game client, no automatic picks or bans, no scraping of or API calls to op.gg-style sites, no Spectator features or scouting during a game, no timers or cooldown tracking, no champion-select scouting, no automated reads of the League of Legends Wiki, no matchup rankings, counter or ban lists, tier lists or pick suggestions, and no sharing of collected data outside the team. A desktop client invites some of these (League Client integration above all); they stay out. An earlier report recommended against a native Windows app (`OVERNIGHT_ENGINEERING_REPORT.md`, "Recommendation"); the 2.0 directive supersedes that one recommendation only.

**2.0 restores none of these features without the owner's approval.**

## Design system and desktop adaptations

**Inherited unchanged.** The desktop compiles the web's own `src/`:

- **Tokens and styles.** `apps/desktop/src/styles.css` imports `src/app/globals.css` unchanged and scans `src/` for class names. The design-token test (`src/app/design-tokens.test.ts`), the formatting rule in `eslint.config.mjs` and the client-import test run on the shared source, so they hold for both clients.
- **Components and layout.** The pages, the shared components (`src/components/ui/`), the posture and workspace modules (`src/components/ui/posture.ts`) and the navigation (`src/lib/nav.ts`).
- **Type.** The same Inter, through the same `--font-inter` variable, from `@fontsource-variable/inter` rather than `next/font/local`.
- **States.** The loading, error and not-found files.

**Web-only interface that must be adapted.**

| Interface | Where | On the desktop |
|---|---|---|
| Install App entries | `app-shell.tsx`, `account-menu.tsx`, `mobile-nav.tsx`, `src/app/public/layout.tsx` | Hidden by the platform flag (PLAN.md phase 6) |
| The sign-in form | `src/app/login/` | Submits through the shell's `sign_in` (PLAN.md phase 8) |
| The new-version reload | `src/app/layout.tsx:91` | The updater's prompt (ADR 0008) |
| Previews' frames | `src/components/admin/preview-studio.tsx` | Blocked by `frame-src 'none'`. Proposal: render the previews in place |
| "On this device" | `src/components/settings/on-this-device.tsx` | Proposal: say "this computer" and that signing out deletes the copy |
| Rank emblems and role icons | `rank-emblem.tsx`, `src/domain/role-icons.ts` | Fallbacks today; proposal: CommunityDragon as a cached source |
| Shipped resource icons | `public/resource-icons/` | Missing from the desktop build; proposal: copied into it |
| New-tab and off-site links | 10 files (cross-cutting) | The system browser (PLAN.md phase 7) |
| The minimum window | `tauri.conf.json` | 768×520 (ADR 0016): the tablet shell's floor, above the short-window posture |
| The product name in the window and installer | `tauri.conf.json` | Fixed today (question 4) |

**Desktop-only additions already required.**

- The sync status, freshness and offline indicators (SYNC.md §11; PLAN.md phase 11).
- Refusals that keep the member's input, and conflicts shown for queued writes (SYNC.md §9).
- "Not kept on this device" for on-demand data offline (SYNC.md §10).
- The sign-in screen through the shell, and pending changes offered at sign-out (PLAN.md phase 8).
- The update prompt (PLAN.md phase 16; ADR 0008).
- The window's size and position remembered, one instance, the native title bar, and a window shown when the first page is ready (PLAN.md phase 7).
- Keyboard navigation, and scaling at 100, 125, 150 and 200% (PLAN.md phase 11).

**Proposals, not decided:** the taskbar jump list with the four shortcuts; the previews rendered in place; the "On this device" wording; CommunityDragon as a cached image source.

## Open questions for the owner

Decisions already with the owner (PLAN.md §5) are not repeated here: the session's lifetime (D1), the copy at rest (D4) and Riot's registration (A6).

1. **The privacy notice for the desktop.** It does not yet say that a member's computer keeps a copy of what they may see, that signing out deletes it, or that an erasure reaches every device. Its contact, removal and backup paragraphs are your approved wording (22 Oct 2026, `src/app/privacy/page.tsx`), so the new paragraph needs your approval too. Separately, its list of services says Resources loads each site's icon from that site (line 268). The code ships those icons with the app and loads nothing from the sites (`src/components/resources/resource-icon.tsx`). May the sentence be corrected?
2. **A signed-out desktop.** Does it show only the sign-in, or also the public team page? The public page would need a public read from the server, since a signed-out device holds no copy.
3. **The web-only entries.** Do you accept these as web only: `/setup`, `/recover`, Install App and the installed web app, field metrics, the old-address redirects, and the server endpoints `/api/global-builds`, `/api/health`, `/api/jobs/[job]` and `/api/vitals`?
4. **The desktop's name.** The window title, the installer and the Start menu entry are "UNIIVERSE", fixed at build, while the web's product name follows Branding. Keep the fixed name, or follow Branding where it can (the window title at run time, through a new named command under ADR 0002; the installer's name stays fixed at build)?
