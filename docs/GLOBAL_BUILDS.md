# Champions: global builds and runes

Champions' (formerly Champion Intel's) **Builds and runes** show what high-elo League of Legends players play on each champion, from a sample
of public matches of players ranked Diamond and above in every supported region, independent of UNIIVERSE's own
accounts, pools and match history. This file is the design: the data source, what is counted, how it is stored and
shown, the guards that keep collection switched off until the owner's steps are done, the budgets, and those steps.

**The owner's request (30 Nov 2026).** Replace the builds derived from the team's own matches, which give too few games
and nothing for champions the team rarely plays, with popularity-based configurations from the global player base: all
regions, all ranks (narrowed the same day to Diamond and above: the second request below), the current patch where
there is enough data, three independent categories (Summoner's Rift, Arena, ARAM: Mayhem), the champion's most common
role by default. Never fall back to members' statistics, never fabricate missing information, never present a sample as
every game, and keep within the Vercel and Supabase budgets.

**The owner's second request (30 Nov 2026):** "Global Champion Intel should represent high-elo games across all
supported regions." The sampling frame is therefore the Ranked Solo/Duo ladders from **Diamond IV to Challenger** on all
15 platforms, not every rank ("The floor"); what is counted in a reached game (every seat, weighted) and the six Summoner's
Rift queues stay as they were ("The three counting options"). Collection stays off: nothing is switched on by this change.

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
  Relations to confirm (owner step 2).
- Static data: Data Dragon for champions, items, runes and spells (as everywhere else). Arena augment names come from
  CommunityDragon's `cherry-augments.json`, read by the collector once per patch and stored with the counts (names only,
  no icons, so pages make no request to CommunityDragon); this widens CommunityDragon's use beyond crests and role icons
  and is part of the owner's switch-on decision (owner step 5).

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

- **Sampling frame:** the Ranked Solo/Duo ladders of every supported platform from Diamond IV to Challenger: 7 strata per
  platform (Diamond IV, III, II and I, then Master, Grandmaster and Challenger, each apex tier with its one division, I).
  One constant sets the floor, `FRAME_FLOOR` (`"DIAMOND"`), in `src/domain/global-builds.ts`; `FRAME_TIERS` (the floor and
  every tier above it) and `LADDER_STRATA` are built from it, so a floor changed later is that constant, the words that
  name it and their tests ("The floor"). Every stratum, apex tiers included, is read with the same LEAGUE-EXP-V4
  `entries/RANKED_SOLO_5x5/{tier}/{division}?page=N` (this endpoint is new to the registration, owner step 2); the Riot
  client refuses a tier below the floor before any request, the ingestion route refuses one in a window's totals or the
  ladder sizes, and the collector never draws a stored stratum below it. Players below Diamond and unranked players are
  outside the frame; the page's source tip says "players at Diamond and above on every region's ranked ladders".
- **Platforms:** the 15 live platforms of `src/domain/riot-platforms.ts` (ph2 and th2 are merged into sg2 and are
  skipped). A platform answering 4xx for the ladder is skipped for the run and reported as a count.
- **Population:** each (platform, tier, division) stratum of the frame's players and pages, measured once per patch by
  finding its last page (doubling from page 1 until a page is empty, then halving: about 2·log₂ of its pages in
  requests; every page but the last holds as many as page 1), posted to the app and stored. The weights use it, so a
  region or tier is neither over- nor under-represented by how many players the sample happened to draw from it. A
  platform counts as measured only when every stratum of the frame is stored for the patch; a stored stratum outside the
  frame is never used. A ladder that changes during the patch leaves its stored size as it was measured; a page drawn
  past the ladder's end is an empty draw.
- **One draw** (per platform window, as many as its share of the run's time allows): a stratum with probability its
  players over the platform's, one of its pages uniformly, one player of that page uniformly (the team's own left out
  first); that player's match ids in the window from two lists, MATCH-V5 `by-puuid/{puuid}/ids` with `startTime`,
  `endTime`, `count=100` and `type=ranked`, then `type=normal` (no queue filter); two of each list's ids chosen uniformly;
  each chosen match fetched, classified by its own record, and its timeline fetched only when a category counts it on a
  kept patch (a timeline is needed for the skill order, starting items, boots and purchase order). Arena's games come
  from the normal list (Riot lists Arena as normal) and are classified by their record, so no list of Arena's queue ids is
  kept and a new Arena queue is counted as soon as it is played; ARAM, Swiftplay and the rest are fetched and counted
  nowhere. A ladder page or list that fails ends only that draw (it is not counted); five such draws in a row end the
  window early. A match Riot will not give (a private ARAM: Mayhem game answers 403) counts nowhere.
- **Weights (`drawWeight`, `src/domain/high-elo/sample.ts`, generalised from the Master+ design's Horvitz–Thompson
  weights):** each draw that reaches a game adds one over its chance of reaching it through its drawn player — the
  stratum's share × 1/pages × the drawn players over the page's (`inclusionProbability`) × the list's games fetched over
  found × the window's coverage — divided by the window's draws (the Hansen–Hurwitz estimator across draws: each draw is
  unbiased for the games in the window of every player in the frame, so their mean is too). A game reached by two draws
  is one observation with both weights added (its seats are counted once). Every seat of a counted game (10 on the Rift,
  up to 16 in Arena) carries the game's weight. Counts keep `n` (observations), `w` (Σ weight), `w2` (Σ weight²) and
  `ww` (Σ weight of wins); shares and win rates are weighted, and the sample size shown is the effective size (Σw)²/Σw²
  (never more than n). `src/domain/high-elo/sample.test.ts` simulates strata that play differently and a short last
  page: the raw share is biased, the weighted one is within a point of the truth.
- **What the weights estimate (review of 30 Nov 2026, statistics-1; the frame's players since the high-elo frame):** a
  game is in the match list of each of its players at Diamond and above and can be reached through any of them, so with
  every seat counted its expected weight is *m*, its number of players in the frame, not 1. The counts therefore
  estimate the games in the match histories of the players at Diamond and above, each game once for each of its players
  in the frame: a Diamond+ Ranked Solo/Duo game about ten times, a normal game or an Arena lobby with two such players
  twice. Shares and win rates lean towards the games with more players at Diamond and above (Diamond+ Ranked Solo/Duo
  on the Rift), and the weights add up to the games' players in the frame, not the games. `sample.test.ts` holds this
  (games of ten and of two players in the frame: the weights sum to them, the shares are weighted by them) and shows
  that dividing each game's weight by *m* would give every game once. The page says so in the weighted games' tip
  ("weighted by ladder size and each match's players at Diamond and above"). Under the high-elo frame this lean points
  where the owner asked: towards high-elo games. **Decided 30 Nov 2026 (the owner may veto it):** keep this estimand,
  option (a) of "The three counting options".
- **Effective size and clustering (statistics-5):** the effective size treats every seat as independent. A drawn
  player's own seat in their up to four fetched games often repeats a champion, a rune page and a build (one-trick
  players), and premade partners repeat too, so for niche champions the build shares' precision ("Most common", the
  5% and the 50-game gates) is a little overstated: about 12–14% narrower intervals at most today (the drawn seat is
  about one in ten of a Rift game's), a few percent typically; a player's wins across games are nearly independent, so
  win-rate ranges are essentially unaffected. Tracked; required work if only the drawn player's seat is ever counted
  (then count Σw² by draw, or fetch one game per list).
- **Windows, exactly once:** each platform has a cursor. A run reads the games played in [cursor, min(now − 1 h,
  cursor + 24 h)), and the cursor moves in the same transaction as that window's counts, so a window is never counted
  twice and a failed run loses only its own window. The first window of a platform starts 25 hours ago (a whole day).
  When the cursor is more than a day behind (runs missed), the window is the last day before an hour ago and its
  `coverage` (a day over the time since the cursor) scales the weights, as the Master+ design's `windowFor` did.
- **Players and games per run:** per regional host one worker; the host's platforms with a window share its time in
  proportion to their players, the largest first, each from the time left; within a platform, draws until its share of
  the time is spent. A window with no complete draw is not sent (its cursor stays, so the next run reads it).
- **Members excluded:** the app's state answer gives the team's linked accounts as keyed digests (HMAC-SHA-256 of each
  PUUID under `CRON_SECRET`, 32 hex digits; `src/server/global-builds/exclude.ts`), only while collection is open; the
  collector makes the same digest of every ladder entry and match seat it reads, leaves members out of the frame, and
  counts no game any of them played in (none of its seats, not in the totals; dropped before its timeline is read), so
  the team's own games play no part and no member's PUUID leaves the app. Riot encrypts PUUIDs per application, so the
  digests match only with the app's own key: the state also gives a keyed digest of the app's `RIOT_API_KEY`, and the
  collector reads nothing from Riot and fails the run when the runner's key is another (review security-3).

## The floor (decided 30 Nov 2026; the owner may veto it)

The frame starts at **Diamond IV** (`FRAME_FLOOR`). Three floors were weighed against what one runner can sample (about
4,000–5,000 games a day, 50,000–70,000 a patch; population figures are third-party estimates, not Riot's: LoLValue's
27 Oct 2026 snapshot as reported by expcarry.com, and OP.GG's tier statistics read on 30 Nov 2026):

| Floor | Strata per platform | Players (all 15 regions, about) | For | Against |
|---|---|---|---|---|
| Emerald+ (Emerald IV to Challenger) | 11 | 18% of ranked players, about 3.1 million | the largest frame: repeat players negligible, the best coverage of rarely played champions and of Arena, every server well populated | the top ~18% is a stretch for "high elo"; about 150–160 requests per platform host to measure each patch; more draws land on inactive players |
| **Diamond+ (Diamond IV to Challenger)** | **7** | **about 5%, about 0.8 million** (EUW ≈191k, KR ≈179k, NA ≈80k, OCE ≈10k) | genuinely high elo; thousands of players on every one of the 15 servers; a heavy player appears a few times a patch, not dozens; most champions and Arena reach the page's 100 games; about 80–90 requests per platform host to measure; "all regions, Diamond+" is as long as the line's old words | not "apex" (the earlier Master+ design meant Master and above); Arena thinner than at Emerald+; rarely played champions can stay under 100 games early in a patch; Diamond IV games hold some Emerald players, counted at reduced weight |
| Master+ (Master, Grandmaster, Challenger) | 3 | about 0.7%, about 125,000 (OCE ≈2,200) | what the earlier high-elo design meant; the most active players; about 20–25 requests per platform host to measure | the runner would sample roughly a tenth of all Master+ games each patch, so the same few thousand players and one-tricks recur: a rarely played champion's "Most common" could mirror one well-known player's build, close to showing something about a player; small servers stay uncounted longer ("N of 15 regions"); Arena likely too thin to show; the earlier design was sized for 385–770 games a day |

**Why Diamond+:** it is the smallest bracket that is still clearly high elo while staying large enough for the runner's
volume, so repeat players stay a small part of each champion's counts, most champions and Arena are shown, and every
server, OCE and the small sea and europe servers included, has thousands of players to draw from. It needs no new
endpoint (the apex tiers are read through the same LEAGUE-EXP-V4 entries with division I) and makes each patch's ladder
measurement 4–5 times cheaper than every tier was. **Check before trusting it:** the first manual run's log line
"ladder sizes … measured (N players in M strata)" should show non-empty Master, Grandmaster and Challenger strata on the
large servers: that LEAGUE-EXP-V4 serves the apex tiers is documented by a community wrapper's wiki, not read here from
Riot's reference.

## The three counting options (decided 30 Nov 2026: option (a); the owner may veto it)

The job picks a random player at Diamond or above and reads a couple of their recent games. What it then counts in
each game:

- **(a) Every player in the game, weighted (the code since the collector was built; kept).** It records what all ten
  players chose (up to sixteen in Arena). A game with several high-elo players in it could have been found through any
  of them, so it counts that many times as much. In a Diamond+ Ranked Solo/Duo game nearly every player is Diamond+, so
  those games count in full; a normal or Arena game where the drawn player queued with lower-ranked friends counts much
  less, but those friends' choices are still in the figures at that lower weight. The figures mean: choices made in
  high-elo players' games, each game weighted by how many players at Diamond and above were in it.
- **(b) Only the drawn player.** Exactly "what Diamond+ players choose", with nobody else mixed in, but about ten times
  fewer Rift choices per Riot request (one seat in ten; up to sixteen times fewer in Arena): about 40–60k Rift choices a
  patch, so most champions would say "not enough games yet" and Arena would be nearly empty, and the clustering of one
  player's games (statistics-5) would have to be counted per draw.
- **(c) Each game once.** Every player counts as in (a), but each game's weight is divided by its number of players at
  Diamond and above, which means looking up the current rank of every other player in each fetched game (LEAGUE-V4
  `entries/by-puuid`: up to 9 more requests a Rift game and 15 an Arena game on the server's host). That endpoint is
  already registered, for the players of members' games (`endpoints.test.ts`), so this needs a new use described in the
  registration text, not a new endpoint; it would cut the games a day about three times. Under a high-elo frame it also
  gives a game with one Diamond player and nine lower-ranked players the same weight as a game of ten Diamond players,
  so it is less "high elo" than (a), not more.

**Why (a):** under the Diamond+ frame, (a) and the exact answer to "what high-elo players choose", which is (b), nearly
coincide: a Diamond+ Ranked Solo/Duo game (almost every seat Diamond+) carries about ten times the weight of a normal or
Arena game in which the drawn player is the only Diamond+ player, so the lower-ranked seats are few and down-weighted.
(a) keeps about ten times more observations per Riot request than (b), which is the difference between most champions
and Arena being shown and most of them saying "not enough games yet" within a Personal key's limits. (c) costs about
three times the volume and a new described use, and moves the figures away from high elo. (a) is also the code as built,
so the frame change stays small. The queues stay the six Summoner's Rift queues (Arena has its own matchmaking: its rows
mean Arena games of high-elo players).

## What is counted

Per (patch, category, champion, role) the collector counts these kinds, each value an **observed configuration** (the
whole thing one player played, never a combination of separately popular parts):

| Kind | Category | Value | Notes |
|---|---|---|---|
| `page` | rift | `P:a,b,c,d|S:e,f#x,y,z` | the whole rune page: primary tree and its four runes, secondary tree and its two, the three stat shards |
| `spells` | rift | `4,14` | lower id first |
| `skills` | rift, arena | `QWE|QEW` | max order, then the first three points (`skillMaxOrder`) |
| `start` | rift | `1055,2003` | items bought in the first 60 s, less sales, ascending, repeats kept (`startingSet`) |
| `boots` | rift, arena | an item id, or `none` | only for a seat that completed three items: the first boots bought, or `none` without; so a game that ended early counts neither (one denominator for both) |
| `core` | rift | `a>b>c` | the first three completed items, in purchase order |
| `build` | rift | `a>b>c>d>e` | the first five completed items in purchase order (counted only for seats that completed five; its own total) |
| `item4`, `item5`, `item6` | rift | an item id | the 4th, 5th and 6th completed item: the popular alternatives by slot |
| `augment` | arena | an augment id | each of the seat's augments (`playerAugment1..6`, 0 skipped) counted once |
| `aitem` | arena | an item id | each completed item the seat finished with (Arena's own items, map 30) |

- The rules are `src/domain/champion-builds-observe.ts`'s (`completedInOrder`), extended with `page`,
  `build`, `item6` and Arena's kinds. Items are classified from Data Dragon's `item.json` for the match's patch and map
  (11 for the Rift, 30 for Arena); a seat whose purchases include an item the data does not know gives no item kinds.
- A seat's game counts once in the section total (`n`, `w`, `w2`, `ww`) and in `tl` when its timeline was read.
- Patches are Riot's `gameVersion` major.minor ("16.23", shown as "26.23" like everywhere else in the app).

## Storage (migration 0073, additive, with the grants block)

- `global_builds` (patch, category, champion, role) primary key, ordered (champion, patch, category, role) so the page's
  read of one champion is a range of it; champion is Riot's numeric champion key, role is a Rift position or `all`;
  `n`, `w`, `w2`, `ww`, `tl`; `kinds jsonb` = `{ kind: [[value, n, w, w2, ww], …] }`, each kind's total entry (value
  `""`, see "The contract") first, then its 40 values with the largest `w` and, at each merge, the window's own 10
  heaviest besides (so a value common from mid-patch is stored and counted from then on): at most 50 values a kind;
  `updated_at`.
- `global_build_totals` (patch, category): games observed (`n`, `w`), platforms and tiers seen, first and last window,
  updated_at: the page's source line.
- `global_build_cursors` (platform): the window cursor.
- `global_build_population` (patch, platform, tier, division): players, pages, read_at.
- `global_build_names` (patch, kind, id): Arena augment names (and rarity) from CommunityDragon.
- RLS on, nothing for Supabase's Data API roles, `SELECT` for the backup role (docs/DATABASE_PERMISSIONS.md).
- **No identifier of any player, no match id and no Riot ID is stored or accepted** (the ingestion schema refuses any
  value outside the kinds' formats). Kept: the current and previous patch (a patch newer than the current one too: Riot's
  patch day, before Data Dragon has it); older patches are deleted from every table before each ingest and in the daily
  housekeeping (`integrity`), whether or not collection runs, and their counts in a request are dropped; with no current
  patch known nothing is deleted or written. Cap: 60 MB of live data in these tables (the kinds' stored size plus 128
  bytes a row, and the small tables' rows; `globalBuildsBytes`), checked before each write; at the cap the write is
  refused (the cursor too, so the window is read again once there is room) and Admin says so. Live data, not the files'
  size: every merge leaves dead row versions until autovacuum reuses their space, and neither the retention's DELETE nor
  a VACUUM shrinks the files, so a cap on `pg_total_relation_size` would lock the writes out for good once crossed
  (review integrity-cap-latch). Admin and the state show the files' size beside it. The collector reads nothing from
  Riot when the state says the tables are at the cap.
- The Master+ design's tables (`high_elo_*`, migration 0072) are left as they are (no destructive migration): nothing
  reads or writes them; the Master+ source is superseded by this one and its page option, demo, job and Admin card are
  removed.

## The data path

```
GitHub Actions (global-builds.yml, daily)            Vercel (the app)                       Supabase
  scripts/global-builds/run.ts                        GET  /api/global-builds  (Bearer CRON_SECRET)
   gate (exit 0 if any switch is off)          ◀──     state: patch, cursors, ladder sizes, names, storage,
   ladder sizes once a patch, names once a patch         members as keyed digests (only while open)
   draws → ids → matches + timelines                  POST /api/global-builds  (Bearer CRON_SECRET)
   observe → weighted deltas in memory          ──▶    gate, strict schemas (zod), retention, cap,      ──▶  global_* tables
   (identifiers in memory only, logs counts only)       cursor CAS, then merge + trim inside Postgres
                                                       (one upsert per 200 rows), one locked transaction
                                                       Champions page: the counts, then the shown
                                                       rows' kinds, cached 1 h
```

- The collector runs on GitHub's runners (free for this public repository), not on Vercel: Vercel's memory allowance
  carries about 20k games a patch at most (docs/HOSTING_USAGE.md), far below a global sample. It posts one request per
  platform window (well under Vercel's 4.5 MB body limit), so Vercel only validates and writes (a fraction of a
  CPU-second a day).
- No database credential is given to Actions; the app's route is the only writer and applies every guard.
- Page views never contact Riot or CommunityDragon: the page reads the stored counts (per champion: every row's counts,
  then the packed kinds of only the rows it shows; shared cache, an hour).

## Switches (all required; none is on)

1. **In code:** `GLOBAL_BUILDS_REGISTERED = false` (`src/server/global-builds/switch.ts`). The Riot client's LEAGUE-EXP-V4
   entries method refuses to run while it is false, and `src/server/riot/api/endpoints.test.ts` lists it as pending
   registration, not as registered.
2. **In the repository:** the Actions variable `GLOBAL_BUILDS_COLLECTION=on` (exactly). Without it the workflow's job is
   skipped (no runner minutes).
3. **Secrets:** `RIOT_API_KEY` as an Actions secret (new; the same key as production's), with the existing `APP_URL` and
   `CRON_SECRET`.
- The collector checks all three on every run and exits at once ("off: …", counts only) without a client if any is
  missing. The ingestion route also refuses writes while the code switch is off. The route is on the proxy's public list
  (`src/proxy.ts`, as `/api/jobs`): the collector has no session, and the route checks its own Bearer `CRON_SECRET`.
- **Visible state:** Admin → Data & Integrations shows "Global builds · Off" with each reason the app can see, the last
  ingest (when a platform's cursor last moved; marked stale when the collection is on and nothing was counted for 36
  hours), games per category and patch, and the live data against the cap with the files' size beside it
  (`src/components/admin/global-builds-state.tsx`); `/api/health` says `globalBuilds: { collection: "off" | "on" }` and
  nothing more; the Production check holds the page to that flag. With the collection on, a run that could not do its
  work fails (exit 1, one `::error::` line), so GitHub's failed-run email reaches the owner ("The collector and the
  route").

## Budgets

- **Riot key** (Personal: 20 per second and 100 per 2 minutes on each routing host): the collector uses at most 60% of
  americas and europe, 50% of asia and 25% of sea (the members' match traffic is on sea, their league traffic on oc1),
  and at most 50% of each platform host for the ladders (25% on oc1). It honours `Retry-After`, stops every host on a
  401 or 403 from a ladder or a match list, and stops at its time limit.
- **Runner:** at most 100 minutes a day (`RUN_MINUTES`; the job's timeout 120; `GLOBAL_BUILDS_MINUTES` or the manual
  run's input shortens it); about 2,000–2,500 games an hour across the four hosts, so about 4,000–5,000 Rift and Arena
  games a day and 50,000–70,000 a patch, 10 seats each on the Rift. A draw costs one ladder page (a platform host) and
  about 2 + 2 × 2 × 2 = 10 regional requests at most (two lists, four matches, their timelines); ids of a player with no
  game in the window cost only the two lists. The first run of a patch also measures the frame's ladders: 7 strata ×
  about 2·log₂(pages) ≈ 80–90 requests per platform host at most, at its half share about 3–5 minutes, every platform at
  once (every tier, 31 strata, was 300–450 requests and 15–20 minutes).
  The install and checkout add about a minute.
- **Vercel:** about 15 ingestion calls a day (one per platform window), one state call, and once a patch 15 population
  calls and one names call; each validates its body and hands the merge to Postgres (no stored row is read into the
  function), well under a CPU-second. A window's request is at most 4 MB (`MAX_BODY_BYTES`, under Vercel's 4.5 MB limit):
  its kinds carry up to 200 values each before the merge trims to 40 and the window's 10 heaviest, fewer when a large
  window would not fit. Page reads are cached.
- **Supabase:** about 10–35 MB for two patches (one packed row per champion, category and role; a full Rift row is
  about 12 KB stored and 20–25 KB as text, with up to 50 values a kind); cap 60 MB of live data. Egress: the ingestion
  sends its windows in (ingress) and reads back only its answers and the totals' rows (a few KB a window; the review of
  30 Nov 2026 measured 3.65 MB a window when the merge read the stored rows back, `tests/db/global-builds-ingest.test.ts`
  now holds it under 20 KB); the state call a few KB; a page read without the cache about 20–25 KB per row it shows
  (the roles with 100 games on the patch shown, or the Arena row) and a few hundred bytes for the others, so 25–125 KB
  for a champion with full rows, cached an hour.

## What the page shows

- **The category:** Summoner's Rift (default), Arena, ARAM: Mayhem (Riot's name for the mode), one at a time, in the
  address as `?build=` (`rift` is left out). The role: the champion's most common role by default (the largest share of
  the champion's weighted games on the patch shown), the others offered unobtrusively with their shares, largest first;
  in the address as `role=` (the page's existing parameter). Compare shares the category, each column its own role.
- **The source line:** "Global sample · {games} games · all regions, Diamond+ · patch 26.23", with a tip: "Public
  matches of players at Diamond and above on every region's ranked ladders, weighted by ladder size. A sample, not every
  game; the team's own games play no part." While some of the 15 regions has no game counted on the patch shown (its
  ladder could not be read, or its window is not counted yet), the line says "13 of 15 regions, Diamond+" and the tip
  names up to two missing ones ("Public matches of players at Diamond and above, none yet from OCE, VN, …"), more as a
  count ("… in 12 of 15 regions, …"). Previous-patch data says so in the line ("patch 26.22 · not enough games on 26.23
  yet"). The champion's games' tip says they are "weighted by ladder size and each match's players at Diamond and above"
  ("How games are chosen", "What the weights estimate").
- **Thresholds** (effective games): a champion-role is shown from **100** games on the current patch, otherwise from
  the previous patch if it has 100, otherwise "not enough games yet" with the count (the previous patch's said so: "Not
  enough games on patch 26.23 yet (previous patch 26.22: 40 of 100)"); under **500** it carries a "small sample" mark. In
  a part, each shown configuration has at least 10 games and 5% of the part; the first is called "Most common" only when
  it is clearly ahead of the next most common value (`clearlyAhead`, "The contract"), otherwise the top ones are shown as
  close. Up to three configurations per part. A configuration's games are its share of the part's effective games, so
  they follow the shares and add up to at most the part's.
- **Win rates:** on Summoner's Rift only, for a configuration with at least 100 games (as shown, and of its own effective
  games), with its likely range in the tip. Never in Arena (Riot's policy). Popularity decides what is shown; there is no
  "highest win rate" mode.
- **States:** shown; not enough games (with the count); not collected yet (collection off, or the champion never seen);
  ARAM: Mayhem not available (Riot keeps it private); unavailable (the read failed). Every state is one compact line.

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
- **Roles:** those with 100 effective games on the patch shown, the largest share first (ties: more effective games,
  then Riot's position order); the default is the first, the champion's most common role (review statistics-2: ordered
  by effective games, a measure of precision, a 40% role could open before a 60% one). A role's share is its weighted
  share (Σw) of the champion's seats in every role on that patch, the roles not shown included.
- **Parts:** a part needs 50 effective games that record it (half a shown section), else "few" with its count. The 5% is
  of the part's seats (its total entry). Up to three configurations, most common by weight first; "varied" when none has
  10 games and 5%. Each option carries its stored value as `key`, its decoded icons, its share, its `games` (its share
  of the part's effective games: what the page shows, additive across the part's choices), its `sampleGames` (its own
  effective games, (Σw)²/Σw² of its seats, never shown as a count), and on Summoner's Rift, from 100 of both, its
  weighted win rate with the 95% Wilson range on its own effective games. A configuration is shown from 10 of both
  (review statistics-3: each option's own effective games, shown beside a share of the part's, could make a rarer
  choice show more games and the choices more than the part, since effective sizes do not add up).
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
  Platforms and tiers are kept as lists of routing values and tier names (the frame's tiers only: `totalsProblem` refuses
  any other) and shown in the supported list's and the ladder's order.
- **The loader** (`loadGlobalBuilds`): no permission gate (nothing in the counts concerns a member or any player; the page
  decides who sees the page); null without the game's current patch from Data Dragon (no section, as before); one read
  per champion in two steps (`readChampionGlobalBuilds` with the window: every row's counts on both patches, every
  category, with the totals; then the packed kinds of only the rows the views show, `shownRowKeys`, and only that Arena
  row's augment names), cached an hour in Next's shared cache on the production database (tag `global-builds`, key with
  `GLOBAL_BUILDS_FORMAT`, 2 since the cached read holds only the shown rows' kinds); never throws: a failure is logged as
  `global-builds.failed` with the error only and the collected categories say "unavailable". ARAM: Mayhem is always
  "blocked", data or not.
- **Switch stub** (`src/server/global-builds/switch.ts`): `GLOBAL_BUILDS_REGISTERED = false`; `collectorGate` names every
  missing switch on the runner; `ingestionGate` opens only with the code switch on and never on the in-memory demo;
  `/api/health`'s flag (`globalBuildsHealth`) follows it. Phase 2 wires them into the collector, the route, the health
  route and Admin.
- **The demo** (in-memory only, seeded at every start, no cookie; ids of Data Dragon 16.22.1; weighted seats counted by
  `countObservations`): Thresh on Summoner's Rift in support with a minor bot-lane role (small sample), his rune page
  clearly ahead and his boots close; Leona in support; Ahri in mid on the previous patch only; Cassiopeia in mid with about
  40 effective games ("not enough games yet"); Garen in top and Arena; Jinx in the bot lane and Arena; every other
  champion (Nasus among them) nothing ("not collected yet"). The team builds' demo and modules are removed (the page
  reads this source only).
- **Shared helpers** live in neutral modules: `src/domain/statistics.ts` (Wilson, Newcombe), `src/domain/build-icons.ts`
  (icon types, `SkillKey`), `previousPatch` in `src/domain/patch.ts`, `iconResolver` in
  `src/server/riot/static/build-icons.ts`, and the builds' item and skill rules in `src/domain/champion-builds.ts` and
  `champion-builds-observe.ts` (kept to the collector's rules).

## The collector and the route (built 30 Nov 2026, phase 2)

What was built on the contract, and the choices made where the design was silent. Every part is switched off (see
"Switches"): nothing below has run against Riot or production.

- **Riot client** (`src/server/riot/api/client.ts`): `ladderEntries(platform, tier, division, page)` reads
  `/lol/league-exp/v4/entries/RANKED_SOLO_5x5/{tier}/{division}?page=N`, refusing before any request is sent or counted
  while `GLOBAL_BUILDS_REGISTERED` is false (`RiotNotRegisteredError`), its tier, division and page checked against the
  ladder's own values and its tier against the frame's (a tier below Diamond is refused before any request: the code
  holds the registration's "from Diamond IV to Challenger"); `endpoints.test.ts` lists it as pending registration, apart
  from the registered paths, and holds "Endpoints used" to naming only the registered ones. `matchIdsByPuuid` takes a
  `type` and `queue: null` (no queue filter); with neither it still asks for Ranked Solo/Duo, so its other callers are
  unchanged (`client-global.test.ts`). The match schema reads `mapId`, `gameMode`, `playerAugment1..6`,
  `playerSubteamId`, `subteamPlacement` and `placement`, each tolerant (an unexpected value is absent, never a failed
  parse).
- **Observation** (`src/server/global-builds/observe.ts`, `observe.test.ts` with Riot-shaped matches and timelines in
  `test-matches.ts`): `countedMatch` decides a match's category and patch from its record before its timeline is
  fetched (no remake under 5 minutes, `GameComplete` only); `observeMatch` gives every counted seat at the game's weight,
  by `domain/champion-builds-observe`'s rules (`completedInOrder` now takes up to six items; its callers keep five).
  The timeline is read by `timelineParticipants`, moved to `src/server/accounts/timeline-participants.ts` (no database
  import) and re-exported where it was. The starting set keeps the starting trinket, as the builds' `startingSet` always
  did.
- **Static data** (`src/server/global-builds/static.ts`): Data Dragon's `versions.json`, and for each counted patch its
  newest version's `item.json` (Summoner's Rift's items by the builds' `itemClasses`; Arena's by `arenaItemClasses`:
  map 30, boots tagged Boots, completed items of 1,000 gold or more building into no Arena item that can be bought,
  purchasable or not, so prismatic and anvil items count) and `championFull.json` (each ability's maxrank, about 2 MB);
  CommunityDragon's `cherry-augments.json` once a patch (ids, names of letters, digits and a little punctuation, never a
  `#`, and rarity). Each file is read once a run once read; one that failed (a timeout, a 5xx) is asked for again on a
  later game, at most once a minute (review ops-3: one failure was kept for the whole run). Meanwhile its patch gives no
  item kinds or no skill order, never another patch's.
- **The run** (`src/server/global-builds/collector/run.ts`, entry `scripts/global-builds/run.ts` through
  `collector/main.ts`; Riot through `collector/riot.ts`, the app through `collector/app.ts`): the gate; the app's state;
  names; ladder sizes; one worker per regional host; one POST per platform window. A window's rows are merged by key and
  their kinds trimmed to 200 values each (`MAX_DELTA_VALUES`), fewer while the request is over 4 MB. Before any Riot
  request it reads nothing when the app's state cannot be read (logged with the app's answer, e.g. `answer 401`), when
  the tables are at the cap, or when the runner's Riot key is not the app's (the state's key digest). Exit code 0 when
  the collection is off or the run did its work; with it on, 1 with one `::error::` line in words when the run could not
  (`collectorFailure`: the state unreadable, the cap, another key, a refused key, a window the app refused, or windows
  sent and none counted; a platform with nothing drawn or a window another run counted first is not a failure), so
  GitHub's failed-run email reaches the owner (review ops-2: every such run exited 0); 1 for an unexpected error,
  printed as `::error::` with its kind and every identifier taken out. A refused key also prints a `::warning::` line.
- **The app's calls** (`collector/app.ts`): HTTPS only (a local address for a developer's own run), the secret in the
  `Authorization` header only; a POST is tried once more after a network error or a 5xx (a window that landed answers
  "already counted"); the state is checked against a schema before it is used.
- **The route** (`src/app/api/global-builds/route.ts`, `src/server/global-builds/ingest.ts`, `ingest-schema.ts`):
  `Bearer CRON_SECRET` only (`jobRequestAuthorised`, constant time; 503 without a secret configured, 401 otherwise). A
  write is refused (403) while the code switch is off or on the in-memory demo, before its body is read; a body over
  4 MB is refused unread (413). Strict schemas: every object strict, every number finite and non-negative, counts whole,
  lists bounded (4,000 rows, 201 entries a kind, 2,000 names, 105 strata: 15 platforms × the frame's 7), tiers only the
  frame's (a stratum also one of the frame's: Master II is refused), the rows and totals held to the contract
  (`rowProblem`, `totalsProblem`), a window ending at least an hour ago (five minutes of clock allowed), lasting at most
  a day and starting at or after its cursor. A refusal names the field and the rule, a key the schemas do not know as
  `?`, never the value sent. Writes take one transaction-level advisory lock, so two windows merging the same rows wait
  for each other. The merge happens inside Postgres (one `INSERT … SELECT … ON CONFLICT DO UPDATE` per 200 rows from a
  JSON parameter, the stored row joined in the statement: `mergeStatement`, the SQL form of `mergeRows`, weights added as
  float8 as JavaScript adds them; `tests/db/global-builds-ingest.test.ts` compares the two over six windows), so the
  stored kinds never leave the database (review ops-1: the merge read every stored row of the window's champions back,
  about the whole patch per window, 150–300 MB of egress a day). Sums of rows the contract accepts stay inside it, so the
  window's rows are checked once, before the write. Answers are counts and words through the public logs' redaction. A
  counted window drops the page's shared cache (`forgetGlobalBuilds`). The route is on the proxy's public list
  (`src/proxy.ts`; review security-1: the proxy answered the collector 401 before the route's own check).
- **The workflow** (`.github/workflows/global-builds.yml`): daily at 15:43 UTC (02:43 in Sydney, when the members'
  accounts are quiet) and by hand (with an optional number of minutes); the job runs only when
  `vars.GLOBAL_BUILDS_COLLECTION == 'on'` (otherwise skipped, no runner minutes); `permissions: {}`; one run at a time
  (`concurrency: global-builds`, a scheduled run waits for a manual one); `timeout-minutes: 120`; checkout without
  credentials, pnpm, Node 22, `pnpm install --frozen-lockfile`, `pnpm exec tsx scripts/global-builds/run.ts` with
  `GLOBAL_BUILDS_COLLECTION`, `RIOT_API_KEY`, `APP_URL` and `CRON_SECRET` (the last two Data jobs' existing secrets).
  `actionlint` 1.7.7 passes; CI's Workflow lint runs it on the pull request.
- **Retired** (the Master+ design, docs/HIGH_ELO_EVIDENCE.md): the `high-elo-sample` job (out of the tick, kept among
  `RETIRED_JOB_KEYS` so its old status row is left out of every view), its slice, client, observation, ability ranks and
  Admin card, `/api/health`'s `highElo` flag (now `globalBuilds`), and the daily housekeeping's Master+ pruning (it runs
  this design's retention instead). Migration 0072's tables (read and written by nothing; `tests/db/global-builds.test.ts`
  holds their columns free of identifiers) and the reusable domain module `domain/high-elo/sample` stay; `counts`, the
  page's Master+ option and its in-memory demo are removed.
- **Tests:** `src/domain/high-elo/sample.test.ts` (draw weights and their simulations: strata, a short last page, games
  with several ladder players; the first day), `observe.test.ts` (static data and its retries, classification, every
  kind of both categories, boots from three items, a member's game left out whole, unknown items, no identifier out),
  `collector/run.test.ts` (off makes nothing; on, windows the route's schemas accept with weighted counts; members never
  drawn or counted, nor their games; a game reached twice; ladder sizes, the frame's 7 strata; a stored stratum below the
  floor never drawn; cursors; a refused key; a 4xx ladder; only
  complete draws; the failures that exit 1: the state unreadable, the cap, another key, refused windows; an unexpected
  error; the app adapter), `src/proxy.test.ts` (the route passed to its handler without a session),
  `src/server/riot/api/endpoints.test.ts` and `client-global.test.ts`, `src/server/global-builds/switch.test.ts`,
  `src/components/admin/global-builds-state.test.ts` (the stale mark), `src/domain/global-builds.test.ts` (a value
  common from mid-patch, roles by share, additive games), and against a database `tests/db/global-builds-ingest.test.ts`
  (exactly once, a retry, a stale cursor, concurrent windows, trimming, the merge in SQL equal to `mergeRows` and its
  egress under 20 KB a window over a full patch, the live cap after rewrites and a patch's deletion, retention, invalid
  windows, the switch off and the demo, the secret, identifier-like and invalid values refused without being repeated,
  a tier below the floor refused in totals and ladder sizes, only the frame's strata in the state,
  the population and names, the members' and the key's digests) with `tests/db/global-builds.test.ts` (no identifier
  column in any `global_build*` or `high_elo*` table; the page's narrow read gives the same views as the full one) and
  `tests/db/health-route.test.ts`.

## Privacy

- Nothing about any player is stored or shown: the collector keeps PUUIDs and match ids in memory for the run only,
  prints counts, servers and outcomes only (the repository's Actions logs are public; a Riot error is printed by its
  status, since its message names its route and a route can hold a match id), and posts counts whose values the route
  checks against the kinds' formats.
- Members' PUUIDs never leave the app: the state answer gives the runner keyed one-way codes of them (HMAC under
  `CRON_SECRET`), only while collection is open, used in memory for the run to leave members and their games out, and
  never stored or printed there; and a keyed code of the app's Riot key, compared with the runner's own.
- The privacy notice gets one row when collection is switched on (owner step 3; prepared in docs/PRIVACY.md, not shown in
  the app before), naming GitHub's runners as the place the sampled players' identifiers and the members' one-way codes
  are used in memory.
- Riot's deletion requests concern identifiers; none is kept, so there is nothing to delete.

## For the owner

The builds' sentences in the proposed registration description (RIOT_COMPLIANCE.md, "Proposed description for the
registration": the text of 30 Nov 2026, rewritten that day for the high-elo frame, players ranked Diamond and above;
if the earlier text was already pasted, the owner pastes this one in its place), word for word
(`src/server/riot/registration-description.test.ts` keeps the copies the same):

> It also shows the builds and runes commonly chosen on each champion in high-elo play, from an anonymous sample of public matches of players ranked Diamond and above: once a day a scheduled job on GitHub Actions reads pages of the Ranked Solo/Duo ladders from Diamond IV to Challenger on each server (LEAGUE-EXP-V4), the match ids of a few randomly chosen players on those pages for one day (MATCH-V5), and some of those matches and timelines, using at most 60% of the key's rate limits on americas and europe, 50% on asia and 25% on sea, and at most half of each server's ladder limit (a quarter on oc1); members' own accounts are left out. It keeps only Summoner's Rift games of the standard queues (Ranked Solo/Duo, Ranked Flex, Draft, Blind, Quickplay and Clash) and Arena games, each kept apart, and reduces them at once to counts per patch, game mode, role and champion of the rune pages with stat shards, summoner spells, skill orders, starting items, boots, completed items in purchase order and Arena augments, weighted by ladder size. No player identifier, name, Riot ID or match id is stored or sent to the app, nothing is shown about any player, and counts older than the previous patch are deleted. The page shows the most common configurations, up to three per part, with pick rates and numbers of games, labelled as a sample and not every game, and gives no advice; win rates only on Summoner's Rift, from 100 games, with their likely ranges, and none for Arena augments or items. ARAM: Mayhem is not collected, as its matches are private. Arena augment names come from CommunityDragon.

1. **Approve the workflow and the secret** (CLAUDE.md §6: a new workflow with a schedule; STATUS.md: a new secret): the
   enabling pull request is when `.github/workflows/global-builds.yml` starts to matter, but it merges with this work,
   skipped until step 6.
2. **Riot Developer Portal:** paste the proposed description (docs/RIOT_COMPLIANCE.md, "Proposed description for the
   registration"), which describes this collector, its endpoints, its share of the limits and that it keeps no
   identifier. Keep the same application and key. Optionally (recommended) ask Riot Developer Relations
   (support-developer.riotgames.com) whether a Personal product may sample non-members' public matches for anonymous
   aggregates shown to a small private group; if Riot says it needs a Production key, stop and decide.
3. **Approve the privacy row** prepared in docs/PRIVACY.md ("Global builds").
4. **Add `RIOT_API_KEY` as an Actions secret** (GitHub → Settings → Secrets and variables → Actions), the same key as
   Vercel's. `APP_URL` and `CRON_SECRET` are already there (Data jobs uses them).
5. **Accept CommunityDragon for Arena augment names** (names only, read by the collector once per patch).
6. **Say "go":** the enabling PR sets `GLOBAL_BUILDS_REGISTERED = true`, moves the ladder request from `PENDING` to
   `REGISTERED` in `endpoints.test.ts` and into "Endpoints used", adds the privacy row (with `PRIVACY_UPDATED` and
   `e2e/privacy.spec.ts`), and updates Admin → System Health's Riot-compliance panel
   (`src/app/(admin)/admin/system/page.tsx`, its "game data is read only for accounts a player linked on purpose"
   sentence and its Champion Intel sentence) to describe the high-elo sample (players at Diamond and above on every
   server's ranked ladders), with a check of its words. Two choices were taken on 30 Nov 2026 and stand unless the owner
   vetoes them: the floor, Diamond ("The floor"), and what the weights estimate, option (a), every seat weighted by the
   match's players at Diamond and above ("The three counting options"; option (c) would need a new described use of the
   registered LEAGUE-V4 `entries/by-puuid`, not a new endpoint). After it merges and deploys, set the Actions variable
   `GLOBAL_BUILDS_COLLECTION=on` (GitHub → Settings → Secrets and variables → Actions → Variables). Then run the
   workflow once by hand with 20 minutes (Actions → Global builds → Run workflow) and read its log: the ladder sizes of
   each platform (7 strata each, with players in Master, Grandmaster and Challenger on the large servers: LEAGUE-EXP-V4
   serving the apex tiers), a window per platform with its draws and games, `counted`. Admin → Data & Integrations then
   shows the games per category. The first full run fills the current patch's first day; the page shows a champion-role
   once it has 100 effective games.
7. **To stop it:** set the variable to anything but `on` (the next run is skipped); the counts expire with their patch.
- **ARAM: Mayhem** stays unavailable unless Riot grants access to its matches (developer-relations issue 1154 asks for
  it); nothing else can be done within Riot's rules.
