# Champion Intel: global builds and runes

Champion Intel's **Builds and runes** show what the wider League of Legends player base plays on each champion, from a
sample of public matches across every supported region and every rank, independent of UNIIVERSE's own accounts, pools
and match history. This file is the design: the data source, what is counted, how it is stored and shown, the guards
that keep collection switched off until the owner's steps are done, the budgets, and those steps.

**The owner's request (30 Nov 2026).** Replace the builds derived from the team's own matches, which give too few games
and nothing for champions the team rarely plays, with popularity-based configurations from the global player base: all
regions, all ranks, the current patch where there is enough data, three independent categories (Summoner's Rift,
Arena, ARAM Mayhem), the champion's most common role by default. Never fall back to members' statistics, never fabricate
missing information, never present a sample as every game, and keep within the Vercel and Supabase budgets.

**State:** built, tested and SWITCHED OFF (see "Switches"). Until the owner's steps are done, every champion shows the
compact "not collected yet" state, and nothing is read from Riot for this feature.

## The data source, and why

- **Riot API sampling with the team's own key** is the only source that is both permitted and sustainable. Riot has no
  aggregate endpoint. No third-party build-statistics site licenses its data for reuse: OP.GG's Terms (its MCP server
  included) forbid reproducing or displaying its content without written permission, and U.GG, Mobalytics, METAsrc,
  League of Graphs and Lolalytics forbid automated collection or grant no licence. (Research of 30 Nov 2026.)
- Riot's documents list "Aggregate player stats (no specific players)" among Production-key uses and say Personal keys
  are for "just the developer or a small private community". They do not say whether a Personal product may sample
  non-members' matches for anonymous aggregates shown to a small private group. So the registration must describe the
  sampler exactly (Riot: "keep its description and metadata up to date"), and the owner should ask Riot Developer
  Relations to confirm (owner step 1).
- Static data: Data Dragon for champions, items, runes and spells (as everywhere else). Arena augment names come from
  CommunityDragon's `cherry-augments.json`, read by the collector once per patch and stored with the counts (names only,
  no icons, so pages make no request to CommunityDragon); this widens CommunityDragon's use beyond crests and role icons
  and is part of the owner's switch-on decision (owner step 4).

## Categories (statistically independent, never mixed)

| Category | Matches | Roles | Parts shown |
|---|---|---|---|
| `rift` Summoner's Rift | `mapId 11`, `gameMode CLASSIC`, queues 400 Draft, 420 Ranked Solo/Duo, 430 Blind, 440 Ranked Flex, 490 Quickplay, 700 Clash | Riot's `teamPosition` (TOP, JUNGLE, MIDDLE, BOTTOM, UTILITY); a seat with none is not counted | rune page with shards, summoner spells, skill order, starting items, boots, first three core items in purchase order, completed build, popular alternatives by item slot; pick shares, games, win rates where reliable |
| `arena` Arena | `gameMode CHERRY` and `mapId 30` (any Arena queue: 1700, 1710, 1740, 1750 and later ones) | none | augments, completed items, boots, skill order; **pick shares and games only**: Riot's policy forbids showing win rates for augments or Arena items, so the Arena category shows no win rate or placement at all |
| `mayhem` ARAM: Mayhem | queue 2400 (`gameMode KIWI`) | none | nothing: Riot keeps ARAM: Mayhem matches private (match fetches return 403; Riot's developer-relations issue 1109 was closed "Expected behavior. Mayhem matches are private."). The page says so in one line. |

- Swiftplay (480) is left out of Summoner's Rift: its faster economy (boosted gold and experience) changes builds.
  ARAM (450), URF, bots, customs and tutorials are out of every category.
- A match is classified by its own record (`queueId`, `mapId`, `gameMode`), never by the list it came from.

## How games are chosen

- **Sampling frame:** the Ranked Solo/Duo ladders of every supported platform, every tier and division (Iron IV to
  Challenger), read with LEAGUE-EXP-V4 `entries/RANKED_SOLO_5x5/{tier}/{division}?page=N` (this endpoint is new to the
  registration, owner step 1). Unranked players are outside the frame; the page's source tip says "players on the ranked
  ladders, every tier".
- **Platforms:** the 15 live platforms of `src/domain/riot-platforms.ts` (ph2 and th2 are merged into sg2 and are
  skipped). A platform answering 4xx for the ladder is skipped for the run and reported as a count.
- **Population:** each (platform, tier, division) stratum's player count, measured once per patch by finding its last
  page, and stored. The weights use it, so a region or tier is neither over- nor under-represented by how many players
  the sample happened to draw from it.
- **Weights (Horvitz–Thompson, `src/domain/high-elo/sample.ts`, reused from the Master+ design):** a game's weight is the
  inverse of its probability of being drawn: the sampled player's inclusion probability in its stratum times the share
  of that player's in-window games that were fetched. Every seat of a drawn game (10 on the Rift, up to 18 in Arena) is
  counted with the game's weight. Counts keep `n` (observations), `w` (Σ weight), `w2` (Σ weight²) and `ww` (Σ weight of
  wins); shares and win rates are weighted, and the sample size shown is the effective size (Σw)²/Σw² (never more than n).
- **Windows, exactly once:** each platform has a cursor. A run reads the games played in [cursor, min(now − 1 h,
  cursor + 24 h)), and the cursor moves in the same transaction as that window's counts, so a window is never counted
  twice and a failed run loses only its own window. The first window of a platform starts 25 hours ago.
- **Players and games per run:** per regional host, platforms by population, strata by population, a random ladder page,
  a few players from it, their match ids in the window (MATCH-V5 `by-puuid/{puuid}/ids` with `startTime`, `endTime` and
  `type=ranked` / `type=normal`; Arena ids with its queue filter), then the matches and timelines (a timeline is needed
  for the skill order, starting items, boots and purchase order).
- **Members excluded:** members' PUUIDs are dropped from the frame (as the Master+ design did), so the sample is
  independent of the team.

## What is counted

Per (patch, category, champion, role) the collector counts these kinds, each value an **observed configuration** (the
whole thing one player played, never a combination of separately popular parts):

| Kind | Category | Value | Notes |
|---|---|---|---|
| `page` | rift | `P:a,b,c,d|S:e,f#x,y,z` | the whole rune page: primary tree and its four runes, secondary tree and its two, the three stat shards |
| `spells` | rift | `4,14` | lower id first |
| `skills` | rift, arena | `QWE|QEW` | max order, then the first three points (`skillMaxOrder`) |
| `start` | rift | `1055,2003` | items bought in the first 60 s, less sales, ascending, repeats kept (`startingSet`) |
| `boots` | rift, arena | an item id, or `none` | the first boots bought; `none` once three items are completed without boots |
| `core` | rift | `a>b>c` | the first three completed items, in purchase order |
| `build` | rift | `a>b>c>d>e` | the first five completed items in purchase order (counted only for seats that completed five; its own total) |
| `item4`, `item5`, `item6` | rift | an item id | the 4th, 5th and 6th completed item: the popular alternatives by slot |
| `augment` | arena | an augment id | each of the seat's augments (`playerAugment1..6`, 0 skipped) counted once |
| `aitem` | arena | an item id | each completed item the seat finished with (Arena's own items, map 30) |

- The rules are `src/domain/champion-builds-observe.ts`'s (`observeBuild`, `completedInOrder`), extended with `page`,
  `build`, `item6` and Arena's kinds. Items are classified from Data Dragon's `item.json` for the match's patch and map
  (11 for the Rift, 30 for Arena); a seat whose purchases include an item the data does not know gives no item kinds.
- A seat's game counts once in the section total (`n`, `w`, `w2`, `ww`) and in `tl` when its timeline was read.
- Patches are Riot's `gameVersion` major.minor ("16.23", shown as "26.23" like everywhere else in the app).

## Storage (migration 0073, additive, with the grants block)

- `global_builds` (patch, category, champion, role) primary key, ordered (champion, patch, category, role) so the page's
  read of one champion is a range of it; champion is Riot's numeric champion key, role is a Rift position or `all`;
  `n`, `w`, `w2`, `ww`, `tl`; `kinds jsonb` = `{ kind: [[value, n, w, w2, ww], …] }`, each kind's total entry (value
  `""`, see "The contract") first, then its 40 values with the largest `w` (re-trimmed at every merge); `updated_at`.
- `global_build_totals` (patch, category): games observed (`n`, `w`), platforms and tiers seen, first and last window,
  updated_at: the page's source line.
- `global_build_cursors` (platform): the window cursor.
- `global_build_population` (patch, platform, tier, division): players, read_at.
- `global_build_names` (patch, kind, id): Arena augment names (and rarity) from CommunityDragon.
- RLS on, nothing for Supabase's Data API roles, `SELECT` for the backup role (docs/DATABASE_PERMISSIONS.md).
- **No identifier of any player, no match id and no Riot ID is stored or accepted** (the ingestion schema refuses any
  value outside the kinds' formats). Kept: the current and previous patch; older patches are deleted at each ingest and
  in the daily housekeeping. Cap: 60 MB for these tables (bloat included), checked before each write; over the cap the
  write is refused and Admin and `/api/health` say so.
- The Master+ design's tables (`high_elo_*`, migration 0072) are left as they are (no destructive migration); the
  Master+ source is superseded by this one and its page option, job and Admin card are retired.

## The data path

```
GitHub Actions (global-builds.yml, daily)            Vercel (the app)                       Supabase
  scripts/global-builds/run.ts                        POST /api/global-builds  (Bearer CRON_SECRET)
   gate → ladders → ids → matches + timelines   ──▶    validate (zod, strict), cursor CAS,   ──▶  global_* tables
   observe → weighted deltas in memory                 merge + trim, retention, cap
   (identifiers in memory only, logs counts only)     GET  /api/global-builds  (state: cursors, population ages)
                                                       Champion Intel page: one read per champion, cached 1 h
```

- The collector runs on GitHub's runners (free for this public repository), not on Vercel: Vercel's memory allowance
  carries about 20k games a patch at most (docs/HOSTING_USAGE.md), far below a global sample. It posts one request per
  platform window (well under Vercel's 4.5 MB body limit), so Vercel only validates and writes (a fraction of a
  CPU-second a day).
- No database credential is given to Actions; the app's route is the only writer and applies every guard.
- Page views never contact Riot or CommunityDragon: the page reads the stored counts (one query per champion, shared
  cache, an hour).

## Switches (all required; none is on)

1. **In code:** `GLOBAL_BUILDS_REGISTERED = false` (`src/server/global-builds/switch.ts`). The Riot client's LEAGUE-EXP-V4
   entries method refuses to run while it is false, and `src/server/riot/api/endpoints.test.ts` lists it as pending
   registration, not as registered.
2. **In the repository:** the Actions variable `GLOBAL_BUILDS_COLLECTION=on` (exactly). Without it the workflow's job is
   skipped (no runner minutes).
3. **Secrets:** `RIOT_API_KEY` as an Actions secret (new; the same key as production's), with the existing `APP_URL` and
   `CRON_SECRET`.
- The collector checks all three on every run and exits at once ("off: …", counts only) without a client if any is
  missing. The ingestion route also refuses writes while the code switch is off.
- **Visible state:** Admin → Data & Integrations shows "Global builds · Off" with each reason, the last run, games per
  category and patch, and the storage used; `/api/health` says `globalBuilds: { collection: "off" | "on" }` and nothing
  more; the Production check holds the page to that flag.

## Budgets

- **Riot key** (Personal: 20 per second and 100 per 2 minutes on each routing host): the collector uses at most 60% of
  americas and europe, 50% of asia and 25% of sea (the members' match traffic is on sea, their league traffic on oc1),
  and at most 50% of each platform host for the ladders (25% on oc1). It honours `Retry-After`, stops every host on a
  401 or 403 from a ladder or a match list, and stops at its time limit.
- **Runner:** at most 100 minutes a day (the job's timeout 120); about 2,000–2,500 games an hour across the four hosts,
  so about 4,000–5,000 Rift and Arena games a day and 50,000–70,000 a patch, 10 seats each on the Rift.
- **Vercel:** about 16 ingestion calls a day (one per platform window) plus the population and state calls; well under a
  CPU-second each. Page reads are cached.
- **Supabase:** about 10–30 MB for two patches (one packed row per champion, category and role); cap 60 MB; egress a few
  MB a day.

## What the page shows

- **The category:** Summoner's Rift (default), Arena, ARAM Mayhem, one at a time, in the address as `?build=` (`rift` is
  left out). The role: the champion's most common role by default (the most games on the patch shown), the others
  offered unobtrusively with their shares; in the address as `role=` (the page's existing parameter). Compare shares the
  category, each column its own role.
- **The source line:** "Global sample · {games} games · all regions and ranks · patch 26.23", with a tip: a sample of
  public matches of players on the ranked ladders of every region and tier, weighted by ladder size; not every game; the
  team's own games play no part. Previous-patch data says so in the line ("patch 26.22 · not enough games on 26.23 yet").
- **Thresholds** (effective games): a champion-role is shown from **100** games on the current patch, otherwise from
  the previous patch if it has 100, otherwise "not enough games yet" with the count; under **500** it carries a "small
  sample" mark. In a part, each shown configuration has at least 10 games and 5% of the section; the first is called
  "Most common" only when it is clearly ahead of the second (the 95% Newcombe interval of their difference excludes 0),
  otherwise the top ones are shown as close. Up to three configurations per part.
- **Win rates:** on Summoner's Rift only, for a configuration with at least 100 effective games, with its likely range
  in the tip. Never in Arena (Riot's policy). Popularity decides what is shown; there is no "highest win rate" mode.
- **States:** shown; not enough games (with the count); not collected yet (collection off, or the champion never seen);
  ARAM Mayhem not available (Riot keeps it private); unavailable (the read failed). Every state is one compact line.

## The contract (built 30 Nov 2026, phase 1)

What the page, the collector and the ingestion route share, and the choices made where this design was silent. Code:
`src/domain/global-builds.ts` (pure, `global-builds.test.ts`), `src/server/global-builds/` (store, loader, switch, state),
migration `0073_global_builds` (`src/server/db/schema/global-builds.ts`), the demo `src/server/demo/global-builds.ts`
(`tests/db/global-builds.test.ts`).

- **Classification** (`categoryOf`): ARAM: Mayhem by queue 2400 or mode `KIWI` first (so it is never counted as anything
  else), then Arena by `CHERRY` on map 30, then Summoner's Rift by map 11, `CLASSIC` and the six queues.
- **Strict values** (`validKindValue`): ids in their places only, Rift items up to four digits and Arena's copies up to
  six, runes, trees and shards four digits, spells up to four, augments up to five; spells lower id first and different;
  a skill order's letters different (R only in a four-letter order); a start ascending (repeats kept, up to six); core and
  build different items. A row or totals object with any field it does not have (a player's or a match's identifier
  among them) is refused, not ignored; a refusal names the field or kind, never the value (`rowProblem`, `totalsProblem`),
  so an answer can echo nothing it was sent. Counts are held to what a sample can give: n a whole number, Σw² between
  (Σw)²/n and (Σw)², ww within w.
- **Each kind's total entry:** the value `""` holds the seats that recorded the kind (each seat once, weighted like every
  value). Trimming keeps it, so a part's shares stay of all its seats when its rarer values are dropped; for augments and
  finished Arena items (several per seat) it is the seats, so each share is "of the seats". It is how `build` has its own
  total.
- **The patch, per champion and category** (one patch per view, so every role, share and figure on the page is of one
  patch): the current patch where one of the champion's roles has 100 effective games on it, else the previous patch
  where one has 100 there (the source line says so), else "not enough games yet" with the most effective games in one
  role (on the current patch, unless the previous one has more, and named), else "not collected yet" (nothing counted on
  either patch). A role with 100 games only on the previous patch is not shown while another role is shown on the current.
- **Roles:** those with 100 effective games on the patch shown, most games first; the default is the first. A role's
  share is its weighted share (Σw) of the champion's seats in every role on that patch, the roles not shown included.
- **Parts:** a part needs 50 effective games that record it (half a shown section), else "few" with its count. The 5% is
  of the part's seats (its total entry). Up to three configurations, most common by weight first; "varied" when none has
  10 effective games and 5%. Each option carries its stored value as `key`, its decoded icons, its effective games, its
  share, and on Summoner's Rift from 100 effective games its weighted win rate with the 95% Wilson range.
- **"Most common" only when clear** (`clearlyAhead`): two shares of one part are not independent samples (a seat takes
  one value), so Newcombe's interval for two independent samples would call a leader clear with about half the games it
  needs. The test is the leader's weighted share of the two values' games together, on their effective number, whose 95%
  Wilson interval must lie wholly above one half. It reproduces the research's table (60% against 30%: about 35 games;
  40% against 30%: 265; 35% against 30%: 995). The rival is the next most common value, shown or not (a heavy value with
  fewer than 10 effective games still keeps the leader from being called clear).
- **Small sample:** carried by each Summoner's Rift role's builds and by the Arena view (the roles differ), under 500
  effective games.
- **Arena:** augments (names and rarity from `global_build_names`, only those the champion's rows hold are read; one with
  no stored name is "Augment {id}"), finished items, boots and skill order. Riot's win flag (placements 1 to 3) is counted
  in `ww` like any category's and never shown: every Arena option has no win rate and no range.
- **Totals:** `n` counts games (matches) observed in the category on the patch, every champion; the source line's games.
  Platforms and tiers are kept as lists of routing values and tier names and shown in the supported list's and the
  ladder's order.
- **The loader** (`loadGlobalBuilds`): no permission gate (nothing in the counts concerns a member or any player; the page
  decides who sees the page); null without the game's current patch from Data Dragon (no section, as before); one read
  per champion (its rows on both patches, every category, the totals and its augments' names), cached an hour in Next's
  shared cache on the production database (tag `global-builds`, key with `GLOBAL_BUILDS_FORMAT`); never throws: a failure
  is logged as `global-builds.failed` with the error only and the collected categories say "unavailable". ARAM: Mayhem is
  always "blocked", data or not.
- **Switch stub** (`src/server/global-builds/switch.ts`): `GLOBAL_BUILDS_REGISTERED = false`; `collectorGate` names every
  missing switch on the runner; `ingestionGate` opens only with the code switch on and never on the in-memory demo;
  `/api/health`'s flag (`globalBuildsHealth`) follows it. Phase 2 wires them into the collector, the route, the health
  route and Admin.
- **The demo** (in-memory only, seeded at every start, no cookie; ids of Data Dragon 16.22.1; weighted seats counted by
  `countObservations`): Thresh on Summoner's Rift in support with a minor bot-lane role (small sample), his rune page
  clearly ahead and his boots close; Leona in support; Ahri in mid on the previous patch only; Cassiopeia in mid with about
  40 effective games ("not enough games yet"); Garen in top and Arena; Jinx in the bot lane and Arena; every other
  champion (Nasus among them) nothing ("not collected yet"). The team builds' demo (`builds-fixture.ts`) stays until the
  page moves to this source.
- **Shared helpers** moved to neutral modules and re-exported by the team builds' modules, which keep working until they
  are removed: `src/domain/statistics.ts` (Wilson, Newcombe), `src/domain/build-icons.ts` (icon types, `SkillKey`),
  `previousPatch` in `src/domain/patch.ts`, and `iconResolver` in `src/server/riot/static/build-icons.ts`.

## Privacy

- Nothing about any player is stored or shown: the collector keeps PUUIDs and match ids in memory for the run only,
  prints counts only (the repository's Actions logs are public), and posts counts whose values the route checks against
  the kinds' formats.
- The privacy notice gets one row when collection is switched on (owner step 2; prepared in docs/PRIVACY.md, not shown in
  the app before), naming GitHub's runners as the place the identifiers are used in memory.
- Riot's deletion requests concern identifiers; none is kept, so there is nothing to delete.

## For the owner

1. **Riot Developer Portal:** paste the proposed description (docs/RIOT_COMPLIANCE.md, "Proposed description for the
   registration"), which describes this collector, its endpoints, its share of the limits and that it keeps no
   identifier. Keep the same application and key. Optionally (recommended) ask Riot Developer Relations
   (support-developer.riotgames.com) whether a Personal product may sample non-members' public matches for anonymous
   aggregates shown to a small private group; if Riot says it needs a Production key, stop and decide.
2. **Approve the privacy row** prepared in docs/PRIVACY.md ("Global builds").
3. **Add `RIOT_API_KEY` as an Actions secret** (GitHub → Settings → Secrets and variables → Actions), the same key as
   Vercel's.
4. **Accept CommunityDragon for Arena augment names** (names only, read by the collector once per patch).
5. **Say "go":** the enabling PR sets `GLOBAL_BUILDS_REGISTERED = true`, moves the ladder method to the registered list
   and "Endpoints used", and adds the privacy row. After it merges, set the Actions variable
   `GLOBAL_BUILDS_COLLECTION=on`. The first run fills the current patch's first day; the page shows a champion-role once
   it has 100 games.
- **ARAM: Mayhem** stays unavailable unless Riot grants access to its matches (developer-relations issue 1154 asks for
  it); nothing else can be done within Riot's rules.
