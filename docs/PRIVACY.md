# Privacy: requests, permanent removal and the notice

How UNIIVERSE handles a request about someone's personal information, what permanent removal (erasure) does, how it stays in force, and where the public notice comes from. The notice itself is `/privacy` (`src/app/privacy/page.tsx`), public, and linked from sign-in, the public team page's footer and Settings.

## The privacy contact

- **Discord only:** the team owner, **@ascend1999** (`PRIVACY_DISCORD` in `src/domain/privacy.ts`; change it there if the username changes).
- There is no email, form or ticket system, and none should be added for this.
- The notice shows the username in full with a Copy button. There is no link: Discord has no address that opens a private message, so none is invented.
- Someone without a usable Discord account cannot make a request this way, and the notice says so.
- Requesters don't need a UNIIVERSE account or a place in the team's Discord server: they send a friend request to the owner, then message privately.

## Handling a request

**1. Check who is asking.** A Discord username is not proof of identity. Before acting on anything that involves someone's personal information:
- prefer the Discord account the member linked on their own profile (Settings → social links), or one the team already knows as theirs;
- otherwise ask for details only the account holder would know: their username, their linked Riot accounts, their roles and champion pools;
- or ask them to set their League of Legends profile icon to one you name, for a few minutes, and check it on their Riot profile (OP.GG shows it);
- never ask for a password, temporary password, sign-in link, session or code: nobody here needs one, and the notice tells people never to send one;
- for a former member whose account is gone, the profile-icon check, or details only they would know, is the way.

Keep the conversation private, and reply when it is done. For an erasure, give the reference (`ER-…`), never a copy of the data.

**2. Act on it.**
- **Access:** tell them what is stored about them. The notice's "What is stored" lists every kind; their profile shows most of it. Don't send exports of other people's data: shared games hold other players.
- **Correction:** most details they change themselves in Settings (display name, username, password, picture, social links) or on their profile (roles, pools, card). An administrator fixes the rest in Admin Mode.
- **Permanent removal:** Admin Mode → Users & Permissions → their person view → Danger zone → **Erase personal data** (Accounts), or **Personal data → Erase a former member** when their account and profile are already gone. Details below.

Deactivating, deleting and archiving are different actions, and none of them is a removal:
- **Deactivate** stops sign-in and deletes nothing.
- **Delete** removes the account and keeps the profile archived, or deletes the profile with its own history; shared games, team records and logs stay.
- **Archive** hides a profile and keeps its history.
- Only **Erase** removes the person, and it cannot be undone.

## What erasure does

`src/server/privacy/erasure.ts`, in one database transaction: an interrupted erasure changes nothing, and running it again completes it.

| | What happens |
|---|---|
| Account | Deleted, with its sessions, invites and activation codes. Invites or codes they issued no longer point to them |
| Profile | Deleted: roles, champion pools, card design, banner, picture, social links, the records kept from the retired Ranked Development (sessions, reviews, objectives, plans), notes about them on their own profile |
| Riot accounts | Deleted, with their games, ranks, mastery, season figures, last-known ranks, tracked-summoner and sync state (the Draft feature's scouting rows went with its tables, migration `0063`) |
| Games only they used | Deleted: the match record, its timeline and any bookmark to it (the record's rows in the players' multikill counters table, `match_multikills`, go with it) |
| Shared games | Kept for the others. Their place becomes **"Removed player"**: side and result only; no PUUID, name, Riot ID, champion, position (either of Riot's two), items, runes or shards, spells or figures (the challenge figures included). Team kills come from Riot's team total, so the others' figures stay right. Their timeline entries (level times, sales and items used up among them) and per-minute frames (their place on the map, haste and level among them) are deleted, and teammates' games no longer record them as the lane opponent. The summaries are rebuilt. Their row in the players' multikill counters table (`match_multikills`, read by the daily refresh of the multikill score's champion rates and the by-hand `multikill-audit` check: PUUID, position, champion, kills and multikill counts, copied by the database from the record) is rewritten from the de-identified record in the same transaction, so it holds nothing of theirs; the stored champion rates (anonymous counts worked out from that table) are cleared in the same transaction and worked out again without them. |
| Legacy opponent accounts | None are left; one that holds their Riot identity is deleted. |
| Notes others wrote | Whole-word mentions of their names, Riot names and Riot IDs (3 characters or more) become "[removed]"; the rest of each note stays. This includes the private text other players kept in the retired Ranked Development: review learning points and adjustments, session focus and closing notes, objective titles and explanations, and If–Then plans. |
| Admin activity | Entries keep what happened. Their name becomes **"Erased member"** as actor or target, and matching details become "[removed]". Since 19 Nov 2026, every entry about them by id (done to their account, profile or Riot account, by anyone, themselves included) loses every text in its details, whatever it says (numbers and yes/no values stay), so a detail naming them as they were called before a rename cannot survive. An entry they only made, about another member or a setting, keeps its details apart from values that name them: what access they gave someone else stays that person's record. **Forward only:** entries left by erasures made before that keep what those erasures left. Their ids were removed then, so neither a later erasure nor re-applying the records (`erasure-reconcile`, Personal data → Re-apply records) finds them by id; clearing them would need a one-off over the entries named "Erased member", which waits for the owner (the overhaul plan's OD21, with a read-only count first). |
| Job logs | Their Riot IDs are taken out of `job_runs` and `data_refresh_status`. Newer sync lines name an account only as `account 1a2b3c4d`. Run records are deleted after 60 days (the daily `integrity` job, in bounded batches). |
| Caches | Team, public page, leaderboards, public pictures and banners, proficiency and lookup caches, and the lanes Matchups keeps, are cleared on this server instance (`src/server/privacy/after-erasure.ts`); other instances follow within their cache times. Matchup Intel's lane games and curation queue, kept in Next's data cache that every instance shares until 1 Dec 2026, went with its band: nothing caches them any more. Champions' global builds hold no member's games (docs/GLOBAL_BUILDS.md), so nothing is cleared for them. Matchup Intel's reviewed notes, kept as stored and read by no page since 1 Dec 2026, lose the links to an erased administrator's account (the notes stay: they name no player). |

It then records:
- **An erasure record** (`privacy_erasures`): a random reference and keyed tokens of the account, profile, Riot account ids, PUUIDs and Riot IDs. Never the identifiers themselves.
- **One audit entry** (`privacy.erase`): the reference and counts only.

**Safeguards** (`guardErasure`, every action in `src/server/actions/privacy.ts`):
- administrators only (`manage-users`, checked on the server first);
- never your own account, never the Owner, and never the Production check's account (`verify`: it holds no one's personal data and its job keeps it; deactivate or delete it instead);
- another administrator only when the Owner asks;
- never the last active administrator;
- nothing happens until the dialog's preview has been read, the username (or Riot ID) typed exactly, and the permanence acknowledged;
- importing and re-applying the records (the `erasure-reconcile` job's work): the Owner only, with REAPPLY typed, checked on the server too (19 Nov 2026).

## Keeping it in force

- **Tokens:** HMAC-SHA256 under a key derived from `UNIIVERSE_AUTH_SECRET` (`src/server/privacy/tokens.ts`). The key never enters the database. A token cannot be tested against a guessed Riot ID without the deployment's secret.
- **New data:** an erased person is checked for wherever the app stores Riot data:
  - match details: a game synced later shows them as "Removed player";
  - the figures and timeline backfills;
  - the account sync, which refuses their accounts;
  - linking a Riot account (Settings, signup, Admin Mode), which refuses it with an explanation;
  - the rank checks of a game's players (when a member opens it, and after a member's game is collected), which never ask Riot about them or store a rank for them (`src/server/players/participant-ranks.ts`).
- **API key changes:** Riot's PUUIDs change with the API key, so people are also matched by Riot ID. A PUUID first seen that way is added to their record.
- **Safety net:** the daily `integrity` job re-applies every record to anything stored in the last two days.
- **Full re-apply:** run the `erasure-reconcile` job (Data jobs, on demand), or, as the Owner, Personal data → **Re-apply records** with REAPPLY typed (19 Nov 2026: it is the job's work, a setup job, so other administrators no longer see Import or Re-apply). It goes through the whole database.
- **Release:** if the person asks to come back, Personal data → **Release** (type the reference). Their Riot accounts can then be linked again, and games synced from then on include them. Nothing erased comes back.
- **Backups:** see `docs/BACKUPS.md`, "Backups and permanent removal". In short:
  - export the records after each erasure and keep the file with the offline copy;
  - after any restore, import it before the app is used (`pnpm privacy:records import <file>`);
  - keep `UNIIVERSE_AUTH_SECRET` with the backup passphrase. If the secret changes, the records become unusable (shown as "Cannot be applied").

## What erasure cannot reach

The notice says each of these:
- **Riot's records.** Riot publishes every game it hosts. Anyone who looks up a shared game on Riot's services or sites such as OP.GG still sees everyone who played it. UNIIVERSE keeps the match id of a shared game, so a member could look it up there.
- **Figures that can be worked out.** In a shared game, the removed player's kills are the team's total minus everyone else's.
- **Other services' copies:** Vercel's and Supabase's request logs, GitHub's backup artifacts (28 days), any offline backup (until it is replaced), Discord messages, and members' browser caches of a picture they once loaded. Their deletion is not immediate and is not promised.
- **Other server instances** keep cached pages and lists until their cache times run out (at most 30 minutes). The multikill score's champion rates (1 Dec 2026) are anonymous counts per champion and position of the other players in the members' stored games (no player, match or account id), stored in one `app_settings` row and worked out once a day: an erasure that changes or deletes a stored game clears that row in its own transaction (it is worked out again from what is left; a computation that read the games before the erasure committed is never stored over the clear, because it stores only while the row still has the mark it read before reading any game, and each clear leaves a new one), and an instance keeps its copy in memory for at most 10 minutes, so another instance may score with counts that still include the erased player's game for up to 10 minutes; none of them identifies anyone, and the page shows only each member's own average and the pool's size. (From 1 Dec 2026 until that change no aggregate of other players was kept at all; before it the multikill comparison's aggregate counts were cached for up to 30 minutes, six hours before 27 Nov 2026.) The lanes Matchups keeps have no cache time: there an erased player's frames (their own, or as someone's lane opponent) stay in memory until the instance stops, but are never shown: their accounts are gone, the erasure records stop them being linked again, and their games no longer name them as a lane opponent.
- **A replaced `UNIIVERSE_AUTH_SECRET`** makes the records unusable. Erase the person again by Riot ID.
- **A former member** erased by Riot ID is found by that Riot account and the names given. Very old games where they had both another name and another API key's PUUID can only be found through games of their own that are still stored.

## Clash Scout (retired 23 Oct 2026)

- Its pages, screenshot reading, Riot requests and Testing Lab are gone, and migration `0064` deleted the scouts saved before then with their tables (`docs/DATA_PIPELINES.md`). Encrypted backups made before that keep them until they expire, like any other deleted data.
- The draft key earlier versions kept in `localStorage`, and the text recogniser's old IndexedDB cache, are still deleted on the next visit (`src/components/legacy-storage.tsx`, tested in `e2e/privacy.spec.ts`).
- Screenshots were always read on the member's device and never uploaded, so none exist anywhere.
- Details: `docs/CLASH_SCOUT.md`.

## Changing the notice

- The contact, permanent-removal and backup paragraphs are wording the owner approved (22 October 2026). Change them only with the owner's approval.
- Update `PRIVACY_UPDATED` in `src/domain/privacy.ts` with any change to the text.
- `BACKUP_RETENTION_DAYS` must match `retention-days` in the private backup repository's `.github/workflows/backup.yml` (its source: `docs/backup-repository/`).
- The public Riot statistics sentence follows `UNIIVERSE_PUBLIC_RIOT_DATA` (`publicRiotDataAllowed`), so it is right for each deployment.
- The services list names every outside host in the page policy's `img-src` (`imageOrigins`, `next.config.ts`). Adding one, or setting `DDRAGON_BASE_URL` to another host, changes the notice in the same change: `e2e/privacy.spec.ts` fails on an image host it cannot match to a name in the list.
- `e2e/privacy.spec.ts` checks the approved wording, the contact and its copy button, the index, the phone layout in both orientations and the links to the page.

## Tests

- `tests/db/privacy-erasure.test.ts`, a realistic synthetic member, on PGlite and real Postgres:
  - identity discovery, the preview, the safeguards, an interrupted and a repeated run;
  - every removal and de-identification above;
  - a scan of every table for any trace of her;
  - later syncs, under the same and a new API key;
  - link refusal, release, and erasing a former member;
  - a restored backup reconciled from the exported records.
- `tests/db/privacy-actions.test.ts`: permissions, confirmations, the Owner and administrator safeguards, the audit entries, export and import.
- `src/server/privacy/privacy.test.ts`: tokens, matching, game redaction, names in notes, Riot IDs in old logs, and the records-file checks.
- `e2e/erasure.spec.ts`:
  - the Admin Mode flow on a throw-away account: preview, typed confirmation, the reference, the records and the admin log without the name;
  - the account can no longer sign in;
  - the Owner and the administrator's own account are protected;
  - members are kept out.
- `e2e/privacy.spec.ts`: the notice's wording, with nothing left about Clash scouts, and the old Clash Scout browser storage cleaned up on the next visit.

**Riot's error messages name nobody (4 Nov 2026).** A failed Riot request's message, which reaches job log lines, run summaries, the Data health page and the host's logs, is built from the request's route with the identifiers it names elided (`routeLabel` in `src/server/riot/api/client.ts`): `/lol/league/v4/entries/by-puuid/…`, never the PUUID or the Riot ID the request was about. The Personal-data actions log a failed statement's kind, code and text without its parameters, never the raw error.

## Sign-in sessions in Admin (overhaul S9, 19 Nov 2026)

The privacy notice says of sign-in sessions "Who sees it: nobody in the app". So Admin never shows how many sessions an account has or ended: **Sign out everywhere** (an administrator's, on another account; never the Owner's by another administrator) reports "Signed out everywhere", and its audit entry has no count. A member's own **Sign out of other devices** (Settings → Password) is not audited. Moderation (a picture replaced or removed, a public link hidden or removed) records the link's kind only (YouTube, Twitch, Discord), never its address; a link a member keeps to themselves is never shown in Admin. An administrator's change to someone else's Riot accounts in the person view (link, unlink, change Riot ID, make Main; S9c) is recorded as `riot.link`, `riot.unlink`, `riot.replace` or `riot.main`, naming the profile and the account by its label (Main or Alt), never its Riot ID or PUUID; a member's changes to their own Riot accounts are not recorded. Reactivate with a new temporary password records `account.activate` with "with a new temporary password", never the password (`tests/db/admin-riot-accounts.test.ts`). Withdrawing a temporary password records `account.password-withdrawn`, naming the account only, never the password; a withdrawal that changes nothing records nothing (`tests/db/withdraw-password.test.ts`).

## The account activity log (OD9, 23 Nov 2026)

The owner approved OD9 on 23 Nov 2026. The notice's "Account activity log" row says what is recorded, and the code records exactly that:

| Recorded | Action | Since |
|---|---|---|
| An administrator's change to an account or a setting | `account.*`, `branding.*`, `resources.*`, `jobs.*`, `privacy.*`, `preset.*` | before OD9 |
| The Owner's change to another member's username (OD8a) | `account.username` | 23 Nov 2026 |
| A member's own username, display name or profile picture | `self.username`, `self.display-name`, `self.picture`, `self.picture-remove` | 23 Nov 2026 |
| A member's own password change (that it changed, never the password) | `password.change` | before OD9 |
| A team manager's or an administrator's change to another member's roles or champion pools (`profile.edit`, the parts by name), archive or restore (`profile.archive`, `profile.restore`) and Riot accounts (`riot.*`) | as listed | `profile.edit` and a manager's archive since 23 Nov 2026 |

- Every entry names the account (or profile) and the kind of change, never the old or new value: no username, display name, picture, champion or Riot ID is stored in the details.
- A change that changes nothing records nothing.
- Permanent removal replaces the person's name in the log with "Erased member", as before.
- Tests: `tests/db/member-admin.test.ts` ("the permission hierarchy").

## Champion Intel's builds no longer use members' games (30 Nov 2026)

Champion Intel's build totals of the team's stored games (25–30 Nov 2026) are retired with the move to the global
builds (docs/GLOBAL_BUILDS.md, the owner's request of 30 Nov 2026): the notice's match-records row no longer names them
(`PRIVACY_UPDATED` 30 November 2026). Nothing was ever stored for them (only totals, cached for up to six hours), so
nothing is left to delete. The global builds use no member's game at all (see "Prepared, not active: global builds").

## Matchup Intel's lane totals and reviewed notes (27 Nov to 1 Dec 2026)

**Removed on 1 Dec 2026** (the owner's request; docs/MATCHUP_INTEL.md): the lane totals are no longer counted or
cached, and the notes are no longer shown or edited; `matchup_notes` stays as stored, read by no page, and permanent
removal still unlinks an administrator's account from it (the notice's row says so). Kept below as history.

The owner's request of 26 Nov 2026 (item 4) brought Matchup Intel back as Champion Intel's Compare
with a lane (docs/MATCHUP_INTEL.md). Two uses, said in the notice (`PRIVACY_UPDATED` 27 November 2026):

- **Lane totals** (the match-records row): for a lane and two champions chosen by hand, how the two
  players of that lane compared at 10 minutes in the stored draft games a current team member played
  (every lane of them, both teams): gold, experience and CS differences, kills between the two, first
  blood, result. One statement per pair counts inside the database; per game only anonymous numbers
  leave it (no PUUID, name, Riot ID or match id: `tests/db/lane-matchups.test.ts` checks the answer's
  keys), and only totals are shown, from 10 games. For members who may see teammates' statistics (a
  pair only one member plays would show that member's lane results, as the builds would). Nothing new
  is stored: kept up to six hours in Next's data cache, dropped at once by an erasure
  (`forgetLaneMatchups`); an erased player's seat is never counted.
- **Reviewed notes** (a row of their own): short observations about two champions' kits that
  administrators write, in `matchup_notes` (migration 0071). The reviewing administrator's account is
  stored with each note (with who created and last changed it); members see "an administrator", Admin
  the display name. A note's text may never name a player (the save refuses a member's, player's or
  linked Riot name and a Riot ID's tag, in its points, its sources' titles and its sources'
  addresses, a player's profile on a statistics site included). **Kept:** a draft that was never
  published until an administrator deletes it; a published note stays on record with its review, and
  retiring it only takes it off the band (Admin's All notes still lists it with its reviewer), so its
  account links have no end date. Permanent removal sets the three account links to NULL and keeps the
  note (`src/server/privacy/erasure.ts`; the preview counts the notes), as the account's deletion does
  (the links are `ON DELETE SET NULL`). The curation queue in Admin shows champion names and counts only, never whose games.

## Static game data from outside sources (1 Dec 2026)

The server reads static game data, never anything about a person, from two outside sources: Riot's Data Dragon (champions, items, runes, summoner spells, their icons) and, since the owner's decision of 1 Dec 2026 (OD7), CommunityDragon, a community copy of the game client's data that is not Riot, for the stat shards' names (`perks.json`, once a patch; docs/DATA_PIPELINES.md, "Stat shards' names"). Each request is a plain GET with no key, cookie, account, Riot ID or other personal data in it, and only the shards' ids and names are stored. The pages never ask CommunityDragon for the names: they come from the database with the item and rune names. Rank crests and role icons load in the browser from CommunityDragon as before (`src/components/players/rank-emblem.tsx`, `src/domain/role-icons.ts`): role icons on member pages and on the public team page, rank crests on member pages, and on the public team page only where it shows public Riot figures (`UNIIVERSE_PUBLIC_RIOT_DATA`, off on production).

## The notice's services list corrected (11 Dec 2026)

The services list did not name CommunityDragon, although browsers load the rank crests and role icons from it (signed-out visitors' browsers load the role icons on the public team page), so it understated who sees a visitor's address. It now names it beside Riot's image servers. The list also names what loads from Riot's image servers more fully (champion, item, rune and summoner spell pictures), and says what each host receives: the browser's address and the app's origin, never the page's path (`Referrer-Policy: strict-origin-when-cross-origin`; the role icons' CORS requests also send an `Origin` header). A review of 11 Dec 2026 found that nothing kept the list in step with the page policy, which is how CommunityDragon went unnamed: "Changing the notice" now says so, and `e2e/privacy.spec.ts` matches every `https://` image host in the policy to a name in the list. Production's Content-Security-Policy, read from the live public team page on 11 Dec 2026 and from the live notice on 12 and 19 Dec 2026, before the merge, has `img-src 'self' data: blob: https://ddragon.leagueoflegends.com https://raw.communitydragon.org`, and `next.config.ts` builds that list from Data Dragon's default, the origin of `DDRAGON_BASE_URL` when one is set, and CommunityDragon, so production's `DDRAGON_BASE_URL` names no other host and "Riot's image servers" is exact. The list also said that Resources loads each site's icon from that site. It does not: the icons ship with the app (`public/resource-icons`), and `e2e/resources.spec.ts` holds that Resources loads no image from another site. That item is gone. `PRIVACY_UPDATED` is 19 December 2026, the day the correction merged (the owner approved it on 12 Dec 2026).

## Prepared, not active: global builds (30 Nov 2026)

Champions' global builds (Champion Intel's until 1 Dec 2026) are built and **switched off** (migration `0073`, docs/GLOBAL_BUILDS.md, the owner's
request of 30 Nov 2026; a sample of the games of players of every rank on every region's ranked ladders, counted over
the last three patches, since the owner's request of 1 Dec 2026, which reversed the high-elo sample, Diamond and above,
asked for on 30 Nov; ARAM games counted beside Summoner's Rift's and Arena's since the owner's second request that day;
Summoner's Rift's games only of the Ranked Solo/Duo queue and counted per rank group since the owner's third request
that day: the rank group is the ladder tier of the player through whom a game was found, used in memory for the run and
kept only as one of four groups, Iron–Silver to Master and above, never with a player or a game; migration `0075`).
Nothing is collected: the Riot client refuses the ladder request while
`GLOBAL_BUILDS_REGISTERED` is false, the workflow's job is skipped without the repository's variable
`GLOBAL_BUILDS_COLLECTION=on`, and the app's ingestion route writes nothing while the code switch is off; the in-memory
demo's counts are seeded, never collected. The notice must not describe them as collected until the collection is
switched on. When it is, the notice gains this row (the owner approves it: docs/GLOBAL_BUILDS.md, "For the owner",
step 3), and `PRIVACY_UPDATED` changes with it:

> **What:** Anonymous counts of what is played in players' public games: from a sample of public Summoner's Rift Ranked Solo/Duo, ARAM and Arena games found through players on the ranked ladders of every region and tier (games with a member in them are left out), counts per patch, champion and Summoner's Rift role and rank group (the ladder tier of the player the game was found through, used in memory and kept only as that group), ARAM or Arena of what every player in those games chose (the rune pages, summoner spells, skill orders, starting items, boots and completed items, and Arena's augments), and of the games won. While a sample is taken, once a day on GitHub's servers, the Riot identifiers of the players in those games are used only in memory: no name, Riot ID, PUUID or match identifier is stored, sent to UNIIVERSE or shown. To leave members and their games out, UNIIVERSE gives that job one-way codes of members' linked Riot accounts, made with the app's secret key, used in memory for the run and never stored there. **Why:** The Champions page's builds and runes, from players' games in every region and rank, for all ranks or one rank group, rather than the team's own. **Who sees it:** Members who can open Champions, as counts only. **Kept:** The current patch and the two before it, shown together; older counts are deleted automatically. They name no one, so there is nothing to remove for a person.

And the notice's services list (`src/app/privacy/page.tsx`, section "services") gains GitHub's runners: "The
Champions page's daily sample of ranked players' public games is taken on GitHub's servers (GitHub Actions); the Riot
identifiers of the players in the sampled games are used there in memory for the run, never written down, and only the counts are sent to the
app; to leave members out, the app gives that job one-way codes of members' linked Riot accounts, made with the app's
secret key, used in memory for the run and never stored there".

Worded on 1 Dec 2026 after the audit of option (a): the counts hold every player of a sampled game, unranked players
queued with a drawn player among them (never drawn themselves), so the row says "games found through players on the
ranked ladders" and "what every player in those games chose", and the identifiers used in memory are those of every
player in the sampled games, not only the drawn one's.

What makes the row true in the code (before anything is collected):
- **"players on the ranked ladders of every region and tier":** the sampling frame is Iron IV to Challenger on the 15
  live platforms (`FRAME_FLOOR` `"IRON"`, `FRAME_TIERS` and `LADDER_STRATA`, 31 strata a platform, in
  `src/domain/global-builds.ts`); the Riot client refuses anything that is not a ladder tier and division (Master II
  among them) before a request is sent (`client-global.test.ts`), the ingestion route refuses one in a window's totals
  or the ladder sizes and takes at most every platform's 31 strata (`tests/db/global-builds-ingest.test.ts`), and the
  collector never draws a stored stratum outside the frame (`run.test.ts`). Unranked and Flex-only players are on no
  ladder Riot lists: they are in the counts only as other players of a sampled game, never drawn.
- **"Summoner's Rift Ranked Solo/Duo, ARAM and Arena games" … "Summoner's Rift role and rank group, ARAM or Arena":** a
  game's category comes from its own record (`categoryOf` in `src/domain/global-builds.ts`): Summoner's Rift's Ranked
  Solo/Duo queue (420) on map 11 (since 1 Dec 2026; its six queues until then), its rank group the drawn player's ladder
  tier's (`rankGroupOf`, applied in memory on the runner; only the group's name is sent and stored, `rank_group`), ARAM's queue 450 on
  map 12 in its ARAM mode, Arena on map 30, each counted in rows of its own and never mixed, and ARAM: Mayhem (queue 2400)
  never collected nor counted as ARAM (`global-builds.test.ts`, `observe.test.ts`; the ingestion route refuses any other
  category, `tests/db/global-builds-ingest.test.ts`). ARAM's games come from the same match lists and match requests as
  the others: no other kind of identifier is read for them.
- **"players who are not members"** and **"one-way codes of members' linked Riot accounts":** the app's state answer gives
  the collector the team's linked accounts only as keyed digests (HMAC under `CRON_SECRET`,
  `src/server/global-builds/exclude.ts`), and only while collection is open; the collector leaves those players out of
  every ladder page it draws and counts no game they played in (`src/server/global-builds/collector/run.test.ts`,
  "never draws or counts the team's own accounts, nor any game they played in"; `observe.test.ts`). The digests match
  only with the app's own Riot key (Riot encrypts PUUIDs per application), so the state also gives a keyed digest of the
  app's key and the collector reads nothing from Riot with another (`run.test.ts`, "the runner's key is not the app's").
- **"used only in memory … never stored, sent or shown":** the collector keeps PUUIDs and match ids in memory for the
  run, prints counts, servers and outcomes only (a Riot error by its status: its message names its route, which can hold a
  match id), and posts counts only; the ingestion route's strict schemas refuse any field the counts do not have and any
  value outside the kinds' formats, and never repeat a value in an answer (`tests/db/global-builds-ingest.test.ts`); no
  `global_build*` column can hold a player, a match or a Riot ID (`tests/db/global-builds.test.ts`).
- **"The current patch and the two before it, shown together":** the kept patches are the current one and the two
  before it in its season (`keptGlobalPatches`, `recentPatches` in `src/domain/patch.ts`), and the page reads them pooled
  (`readChampionGlobalBuilds`, `poolRows`); `tests/db/global-builds-ingest.test.ts` ("deletes patches older than the two
  before the current one …") holds what is kept and deleted, and `tests/db/global-builds.test.ts` the pooled read.
- **"older counts are deleted automatically":** older patches are deleted from every table before each ingest and by the
  daily housekeeping (`integrity`, `deleteOldGlobalBuilds`), whether or not collection runs.

The enabling pull request (the one setting `GLOBAL_BUILDS_REGISTERED = true`) adds the row and the services entry
to `src/app/privacy/page.tsx` and their check to `e2e/privacy.spec.ts`, and updates Admin → System Health's
Riot-compliance panel (`src/app/(admin)/admin/system/page.tsx`: its sentence that game data is read only for accounts
a player linked on purpose, and its Champions sentence) to describe the global sample, with a check of its words. Nothing to erase in the meantime or after: no
`global_build*` column can match a person, and a restore needs no removal step for them. Riot's deletion requests
concern identifiers, and none is kept.

The Master+ design's prepared row (docs/HIGH_ELO_EVIDENCE.md, D2 of 26 Nov 2026) is superseded by this one: its
collection was retired before it ever ran, and its tables (`high_elo_*`, migration 0072), never written in production,
were dropped by migration 0074 on 1 Dec 2026.

