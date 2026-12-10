# Champions: global builds and runes

Champions' (formerly Champion Intel's) **Builds and runes** show what League of Legends players of every rank play on each
champion, from a sample of public matches of the players on the ranked ladders of every supported region, counted together
over the last three patches, on Summoner's Rift (Ranked Solo/Duo games, for all ranks or one of four rank groups), in ARAM
and in Arena, each apart, independent of UNIIVERSE's own accounts, pools and match history. This file is the design: the data source, what is counted, how it is stored and
shown, the guards that keep collection switched off until the owner's steps are done, the budgets, and those steps.

**The owner's request (30 Nov 2026).** Replace the builds derived from the team's own matches, which give too few games
and nothing for champions the team rarely plays, with popularity-based configurations from the global player base: all
regions, all ranks (narrowed the same day to Diamond and above by the second request below, back to every rank by the
third), the current patch where there is enough data (counted together with the two before it since the third), three independent categories (Summoner's Rift, Arena, ARAM: Mayhem), the champion's most common
role by default. Never fall back to members' statistics, never fabricate missing information, never present a sample as
every game, and keep within the Vercel and Supabase budgets.

**The owner's second request (30 Nov 2026):** "Global Champion Intel should represent high-elo games across all
supported regions." The sampling frame became the Ranked Solo/Duo ladders from Diamond IV to Challenger (reversed the
next day by the third request).

**The owner's third request (1 Dec 2026):** "Also don't make runes / build tied to the patch. Make it average out across
the last 3 patches with all Riot players and ranks for better data averages." The sampling frame is therefore the
Ranked Solo/Duo ladders of **every tier, Iron IV to Challenger**, on all 15 platforms ("The frame"), and the page counts
**the current patch and the two before it together** ("The window"), the counts kept that long ("Storage"). What is
counted in a reached game (every seat, weighted) and the six Summoner's Rift queues stayed as they were ("The counting
method"; since the fifth request below, Summoner's Rift is Ranked Solo/Duo alone). "All Riot players" cannot be met to the letter: no Riot endpoint lists unranked or Flex-only players,
so the frame is every ranked Solo/Duo player, and other players appear only as players in a sampled game (counted at the
game's weight); the page's words say "the ranked ladders of every region and tier", never "all players". Collection
stays off: nothing is switched on by this change.

**The owner's fourth request (1 Dec 2026):** "Be sure to include ARAAM in the builds and runes not just mayhem." The
ordinary ARAM (queue 450 on the Howling Abyss) is therefore a category of its own beside Summoner's Rift and Arena
("Categories"), never mixed with them: the collector keeps the ARAM games it already fetched from the sampled players'
normal match lists (until then fetched and dropped), counts Summoner's Rift's kinds for them with no role, and the page
offers ARAM with win rates from 100 games, as on Summoner's Rift ("What the page shows"). ARAM: Mayhem (queue 2400)
stays not collected, as its matches are private, and stays its own choice with its own line, never counted as ARAM. It
costs no new endpoint and no new kind of identifier: ARAM's games come from the same match lists and match requests, and
each one kept adds its timeline ("Budgets"). No migration: the category column is text. Collection stays off.

**The owner's fifth request (1 Dec 2026):** "I want the statistics to be as representative and accurate as reasonably
possible across all regions and ranks… Ensure players can distinguish between rank-specific and global statistics, with
appropriate sample sizes and clear indications when there is insufficient data." Summoner's Rift therefore counts
**Ranked Solo/Duo games only** (queue 420: "The counting method"), split into four **rank groups** that the page shows
one at a time or added up as All ranks, each with its own sample size and its own "not enough games" line ("Rank
groups"); players of Master and above are drawn four times as often and weighted down to match, and each stored ladder
size is checked on every run so a new season's growing ladders are not under-weighted ("How games are chosen"). ARAM and
Arena are not split (their matchmaking does not follow ranked tiers) and keep their counting as it was. Migration
`0075_global_builds_rank_groups` adds the group to the counts' keys. Nothing beyond this was added; collection stays off.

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
  sampler exactly (Riot: "keep its description and metadata up to date"), and the owner asks Riot Developer Relations
  to confirm: by the owner's decision of 1 Dec 2026, nothing is collected without Riot's written confirmation that a
  Personal key covers it (owner step 2).
- Static data: Data Dragon for champions, items, runes and spells (as everywhere else). Arena augment names come from
  CommunityDragon's `cherry-augments.json`, read by the collector once per patch and stored with the counts (names only,
  no icons, so pages make no request to CommunityDragon); this widens CommunityDragon's use beyond crests and role icons
  and is part of the owner's switch-on decision (owner step 5).

## Categories (statistically independent, never mixed)

| Category | Matches | Roles | Parts shown |
|---|---|---|---|
| `rift` Summoner's Rift | `mapId 11`, `gameMode CLASSIC`, queue 420 Ranked Solo/Duo only (since 1 Dec 2026; Draft 400, Blind 430, Ranked Flex 440, Quickplay 490 and Clash 700 until then: "The counting method"); stored per rank group ("Rank groups") | Riot's `teamPosition` (TOP, JUNGLE, MIDDLE, BOTTOM, UTILITY); a seat with none is not counted | rune page with shards, summoner spells, skill order, starting items, boots, first three core items in purchase order, completed build, popular alternatives by item slot; pick shares, games, win rates where reliable |
| `arena` Arena | `gameMode CHERRY` and `mapId 30` (any Arena queue: 1700, 1710, 1740, 1750 and later ones) | none | augments, completed items, boots, skill order; **pick shares and games only**: Riot's policy forbids showing win rates for augments or Arena items, so the Arena category shows no win rate or placement at all |
| `aram` ARAM (since 1 Dec 2026) | queue 450, `mapId 12` (the Howling Abyss), `gameMode ARAM`: all three | none | Summoner's Rift's parts: rune page with shards, summoner spells, skill order, starting items, boots, the first three core items in purchase order, completed build, alternatives by item slot (items: map 12's); pick shares, games, win rates where reliable (a win or a loss, five against five) |
| `mayhem` ARAM: Mayhem | queue 2400 (`gameMode KIWI`) | none | nothing: Riot keeps ARAM: Mayhem matches private (match fetches return 403; Riot's developer-relations issue 1109 was closed "Expected behavior. Mayhem matches are private."). The page says so in one line. |

- Every Summoner's Rift queue but Ranked Solo/Duo is out since 1 Dec 2026 (Swiftplay 480 was out before: its faster
  economy changes builds). URF, bots, customs and tutorials are out of every category, and so are the other ARAM queues
  (ARAM Clash 720, the Butcher's Bridge's 100, ARURF 900): ARAM is queue 450 alone (until 1 Dec 2026 it was out of every
  category too).
- A normal Summoner's Rift game (Draft, Blind, Quickplay) still reaches the sample through the "normal" match list, which
  Arena's and ARAM's games need: it is fetched (a match is classified by its own record, so it must be read) and counted
  nowhere, and its timeline is never asked for. The "ranked" list is asked for Ranked Solo/Duo alone (`queue=420`), so a
  Ranked Flex game is never fetched.
- A match is classified by its own record (`queueId`, `mapId`, `gameMode`), never by the list it came from. ARAM:
  Mayhem is played on the Howling Abyss too, so it is classified first, by its queue or its mode: a Mayhem game is never
  ARAM, and an ARAM game needs its queue, its map and its mode.

## How games are chosen

- **Sampling frame:** the Ranked Solo/Duo ladders of every supported platform, every tier from Iron IV to Challenger: 31
  strata per platform (Iron to Diamond with their four divisions each, IV to I, then Master, Grandmaster and Challenger,
  each apex tier with its one division, I). One constant sets the floor, `FRAME_FLOOR` (`"IRON"` since 1 Dec 2026;
  `"DIAMOND"` from 30 Nov), in `src/domain/global-builds.ts`; `FRAME_TIERS` (the floor and every tier above it) and
  `LADDER_STRATA` are built from it, so a floor set again later is that constant, the words that name it and their tests
  ("The frame"). Every stratum, apex tiers included, is read with the same LEAGUE-EXP-V4
  `entries/RANKED_SOLO_5x5/{tier}/{division}?page=N` (this endpoint is new to the registration, owner step 2); the Riot
  client refuses anything that is not a ladder tier and division (Master II among them) before any request, the
  ingestion route refuses one in a window's totals or the ladder sizes, and the collector never draws a stored stratum
  outside the frame. Unranked and Flex-only players are on no ladder Riot lists, so they are outside the frame (they
  appear only as other players in a sampled game); the page's source tip says "the ranked ladders of every region and
  tier".
- **Platforms:** the 15 live platforms of `src/domain/riot-platforms.ts` (ph2 and th2 are merged into sg2 and are
  skipped). A platform answering 4xx for the ladder is skipped for the run and reported as a count.
- **Population:** each (platform, tier, division) stratum of the frame's players and pages, measured on a patch's first
  run by finding its last page (doubling from page 1 until a page is empty, then halving: about 2·log₂ of its pages in
  requests; every page but the last holds as many as page 1), posted to the app and stored. **Checked on every later run
  (since 1 Dec 2026):** each stored stratum's last page and the page after it are read again (one page for a stratum stored
  empty: about 62 requests a platform, within the ladders' share), and only a stratum whose page count changed (the last
  page empty, or the next one not) is measured again; a one-page stratum takes the players read on its page. The ladders
  grow for days after January's reset, and sizes measured once a patch would under-weight the strata that filled later;
  a change within the last page of a longer stratum (under one page of its players) is left as measured
  (`ladderRecheck`, `collector/run.ts`). The weights use it, so a
  region or tier is neither over- nor under-represented by how many players the sample happened to draw from it. A
  platform counts as measured only when all 31 strata of the frame are stored for the patch (nothing is posted for a
  platform until its 31 are read); a stored stratum outside the frame is never used. A page drawn past the ladder's end
  (a ladder that shrank since its last check) is an empty draw.
- **One draw** (per platform window, as many as its share of the run's time allows): a stratum with probability its
  players times its boost over the platform's sum (the boost is 4 for Master, Grandmaster and Challenger and 1 below:
  `stratumShares`, `MASTER_PLUS_BOOST`; 1 Dec 2026), one of its pages uniformly, one player of that page uniformly (the
  team's own left out first); that player's match ids in the window from two lists, MATCH-V5 `by-puuid/{puuid}/ids` with
  `startTime`, `endTime`, `count=100` and `type=ranked` with `queue=420` (Ranked Solo/Duo alone, since 1 Dec 2026), then
  `type=normal` (no queue filter); two of each list's ids chosen uniformly; each chosen match fetched, classified by its
  own record, and its timeline fetched only when a category counts it on a kept patch (a timeline is needed for the skill
  order, starting items, boots and purchase order). Arena's games come
  from the normal list (Riot lists Arena as normal) and are classified by their record, so no list of Arena's queue ids is
  kept and a new Arena queue is counted as soon as it is played; ARAM's games (queue 450) are expected in the normal
  list too and are counted in their own category since 1 Dec 2026 (before, fetched and dropped). Riot does not document
  which queues `type=normal` lists, so this is to be confirmed by the first run's "ARAM N" counts: ARAM 0 in every window
  means the list leaves ARAM out, so ARAM honestly stays "not collected yet", a draw costs what it did before ARAM (the
  budgets' ARAM estimates do not apply), and collecting ARAM would need another list (a session's change); Swiftplay, ARAM: Mayhem's (when
  Riot gives one) and the rest are fetched and counted nowhere. A ladder page or list that fails ends only that draw (it is not counted); five such draws in a row end the
  window early. A match Riot will not give (a private ARAM: Mayhem game answers 403) counts nowhere.
- **Weights (`drawWeight`, `src/domain/high-elo/sample.ts`, generalised from the Master+ design's Horvitz–Thompson
  weights):** each draw that reaches a game adds one over its chance of reaching it through its drawn player — the
  stratum's true draw chance (its share with the boost: the boost raises the chance and so lowers the weight, which keeps
  the weights exact; `sample.test.ts` simulates it) × 1/pages × the drawn players over the page's
  (`inclusionProbability`) × the list's games fetched over found × the window's coverage — divided by the window's draws
  (the Hansen–Hurwitz estimator across draws: each draw is unbiased for the games in the window of every player in the
  frame, so their mean is too, and the draws landing in a rank group's strata are unbiased for that group's players'
  games). On Summoner's Rift a draw's weight goes to its drawn player's rank group: a game reached by two draws of one
  group is one observation of that group with both weights added, and a game reached through players of two groups is an
  observation in each, each at its own draws' weights ("Rank groups"). In ARAM and Arena a game reached by two draws is
  one observation with both weights added (its seats are counted once). Every seat of a counted game (10 on the Rift
  and in ARAM, up to 16 in Arena) carries the game's weight. Counts keep `n` (observations), `w` (Σ weight), `w2` (Σ weight²) and
  `ww` (Σ weight of wins); shares and win rates are weighted, and the sample size shown is the effective size (Σw)²/Σw²
  (never more than n). `src/domain/high-elo/sample.test.ts` simulates strata that play differently and a short last
  page: the raw share is biased, the weighted one is within a point of the truth.
- **What the weights estimate (review of 30 Nov 2026, statistics-1; restated for every rank on 1 Dec 2026):** a game is
  in the match list of each of its ranked players and can be reached through any of them, so with every seat counted
  its expected weight is *m*, its number of players in the frame (ranked Solo/Duo players), not 1. The counts therefore
  estimate the games in the match histories of the ranked players, each game once for each of its ranked players: a
  Ranked Solo/Duo game (ten ranked players) about ten times, a normal game or an Arena lobby with two ranked players
  twice, and a game of unranked players only through the ranked players in it. Shares and win rates lean towards the
  games with more ranked players (Ranked Solo/Duo on the Rift, at every rank), and the weights add up to the games'
  ranked players, not the games. `sample.test.ts` holds this (games of ten and of two players in the frame: the weights
  sum to them, the shares are weighted by them) and shows that dividing each game's weight by *m* would give every game
  once. The page says so in the weighted games' tip ("weighted by ladder size and each match's ranked players"). **Kept
  on 1 Dec 2026 (the owner may veto it):** this estimand, option (a) of "The counting method", **for ARAM and Arena**.
  **On Summoner's Rift since 1 Dec 2026** every counted game is a Ranked Solo/Duo game, all ten of whose players are in
  the frame, so *m* is 10 for every game: the weights count each game alike (ten times, a constant that cancels in every
  share and win rate), and the Rift's tip says "weighted by ladder size" alone.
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

## The frame (every rank: the owner's request of 1 Dec 2026)

The frame is **every tier, Iron IV to Challenger** (`FRAME_FLOOR = "IRON"`), as the owner asked on 1 Dec 2026 ("all Riot
players and ranks"). Every guard reads it from that one constant, so the frame is never two things at once: the Riot
client refuses anything that is not a ladder tier and division, the ingestion route accepts at most every platform's 31
strata (465) and refuses a non-stratum (Master II), and the collector and its state use only the frame's strata.

**History (30 Nov 2026):** the owner's request that day to "represent high-elo games" set the floor at Diamond IV
(7 strata a platform, about the top 5% of ranked players, about 0.8 million across the 15 regions by third-party
estimates), after weighing Emerald+ (11 strata, about 18%) and Master+ (3 strata, about 0.7%: too few players for the
runner's volume, so one-tricks would recur). The 1 Dec request reversed it to every rank; the code kept the frame's
constant and guards, so the frame is one constant if the owner wants a floor again.

**What every rank changes:** many more players to draw from (about 3–4 million ranked players on EUW alone), so repeat
players are negligible and every server is well populated; the ladder measurement grows from about 80–90 to about
270–560 requests per platform host each patch ("Budgets"); and more draws land on players with no game that day, so
fewer games a day than the design's upper bound. **Check the first run before trusting it:** each platform's log line
"ladder sizes … measured (N players in M strata)" should show totals that look like whole ladders (EUW about 3–4
million, KR about 3–4 million, OCE about 0.1–0.2 million), non-empty Master, Grandmaster and Challenger strata on the
large servers (that LEAGUE-EXP-V4 serves the apex tiers is documented by a community wrapper's wiki, not read here from
Riot's reference), and no sign of a page cap (a large Silver or Gold stratum whose players are an exact multiple of 205,
the page size, at a round number of pages is suspect: a capped ladder would under-weight that stratum).

## Rank groups (Summoner's Rift; the owner's request of 1 Dec 2026)

- **The groups:** `iron-silver` (Iron, Bronze, Silver), `gold-platinum` (Gold, Platinum), `emerald-diamond` (Emerald,
  Diamond) and `master-plus` (Master, Grandmaster, Challenger): `RANK_GROUPS` and `RANK_GROUP_TIERS` in
  `src/domain/global-builds.ts`, shown as Iron–Silver, Gold–Platinum, Emerald–Diamond and Master+.
- **Which group a game counts toward:** the group of the drawn player it was found through (their ladder tier, used in
  memory for the run and kept only as the group: no tier, division or player is stored with a game). Where two draws
  reach the same game, each draw's weight goes to its own group, so the game is an observation in each. Ranked Solo/Duo's
  matchmaking keeps a lobby close in rank (about a tenth of the seats of a group's games, a quarter for Master and
  above, belong to players of the next group: the analysis below), so a group's figures are its players' games with
  some of the next group's near its edges; the page's tip says so ("games near a group's edge are shared with the next").
  ARAM and Arena are not split: their lobbies spread over two to three tiers (most of a group's seats would be other
  groups' players), so their rows and totals have the group `all` only, and the page says "Not split by rank: their
  matchmaking does not follow ranked tiers."
- **Stored per group, added up when read:** each Summoner's Rift row is a group's (`rank_group`, migration 0075, in
  both tables' keys; `all` for ARAM and Arena, a Summoner's Rift row of `all` refused by the ingestion route). "All
  ranks" is the four groups added up when the page reads, as the three patches already are: its counts in the app
  (`allRanksRows`, `poolRows`), its shown keys' kinds inside the database (`pooledKindsStatement` takes every group's
  rows for an All ranks key).
- **All ranks' game count, exact** (the review's fix round of 1 Dec 2026): a game reached through players of two groups
  (rare: about one game in a few hundred at the runner's volume) counts once in each group's total, so the groups'
  totals added would be a little over the games. Each window therefore also posts Summoner's Rift's total of the group
  `all`, its distinct games (the collector counts each game once, whichever groups reached it: `windowRows`), with every
  group's weights and tiers; `validTotalsGroup` takes `all` for Summoner's Rift's totals only, never its rows. The source
  line's All ranks games are those (`sampleOf`; a patch counted before it was kept adds its groups'), each group's line
  its own total, unchanged. The champion's own "seen" count stays as it is said: its seats in every group added (a seat
  of a game reached through two groups is in each group's row), its weights exact.
- **What each group shows:** its own roles (those with 100 effective games in the group), their shares of the group's
  games, the default role (the group's most common), every part's choices and win rates from the group's own effective
  games, and its own sample in the source line (the group's games over the window). A group under 100 effective games in
  every role says "Not enough Gold–Platinum games yet in the last 3 patches (42 of 100) · Show all ranks"; "small sample"
  marks a group's role under 500, as for All ranks.
- **The boost:** Master and above are about 2–3% of ranked players, too few for their own group at the runner's volume
  (about 3–8 champions a role with 100 games over the window, by the analysis's model); drawn four times as often, about
  18–23. The weights take the true draw chance, so every group and All ranks stay unbiased; All ranks loses about 5% of
  its precision (the weights are less equal).
- **Page:** a rank control in the Summoner's Rift source line ("Ranked Solo/Duo sample · N games · all regions · [All ranks
  ▾] · last 3 patches"), All ranks by default, in the address as `rank=` (`gold-platinum`; left out for All ranks), the
  page's, so both columns of Compare read the same group, kept by Swap and ✕ ("What the page shows").

## The counting method (Ranked Solo/Duo for Summoner's Rift since 1 Dec 2026; option (a) for ARAM and Arena)

**The decision of 1 Dec 2026 (the owner's fifth request):** Summoner's Rift counts Ranked Solo/Duo games only, every seat
still counted; ARAM and Arena keep option (a) below, from the normal list. **Why:** a simulation of the sampler over a
synthetic population of 60,000 ladder players and their games (Ranked Solo/Duo, Ranked Flex, normals, ARAM and Arena, by
the ladder's tier shares; the session's analysis of 1 Dec 2026) found that option (a)'s only bias came from mixing queues:
a Ranked Solo/Duo game (ten ranked players) weighs ten, a normal game with two ranked players two, so the pooled figures
are about 57% Ranked Solo/Duo by weight where the games are 37.5%, and a build's share came out 38.8% against 35.1% of the
games (42.5% in Ranked Solo/Duo alone). Within one queue whose players are all in the frame the weighting is a constant,
and the sampler recovered Ranked Solo/Duo's own figures within about 0.4 points (standard deviation 1.2 at 6,000 draws).
Normals, ARAM and Flex weigh games by their ranked players and **cannot be split by rank honestly**: their lobbies spread
0.46 (Flex), 0.57 (normals) and 0.65 (ARAM) tiers against Ranked Solo/Duo's 0.26 (about one division), so 23–55%, 36–71%
and 44–74% of the seats a group would be credited with are other groups' players, against 9–23% in Ranked Solo/Duo; there
a build share credited through the drawn players stays within 0.2–0.4 points of the group's own seats (1.0 for Master and
above). **The cost:** about 40 effective Summoner's Rift games per 1,000 regional requests against 75 with every queue
(0.53; more Ranked Solo/Duo games a draw do not change it), so about 47–52 champions a role reach 100 games for All ranks
over the window against 54–59, and 31–40 a role in each of the three lower groups. Option (c) below would weigh every game
once in every queue at about three times the requests and a new described use; option (b) keeps a tenth of the seats.

The options as weighed on 1 Dec 2026 before this decision (option (a) kept then for every category, now for ARAM and Arena):

The job picks a random player on a ranked ladder and reads up to four of their games from the last day (two at random
from their Ranked Solo/Duo match list and two from their "normal" one; until 1 Dec 2026 the "ranked" list with Flex). What it then counts in each game:

- **(a) Every player in the game, weighted (the code since the collector was built; kept).** It records what all ten
  players chose (up to sixteen in Arena). A game with several ranked players in it could have been found through any of
  them, so it counts that many times as much **on average**: every seat of a game that is found gets the same weight (how
  many of that server's games that day the found game stands for), which does not depend on the game's ranked players,
  but a game with ten ranked players is found about ten times as often as one with a single ranked player. So a Ranked
  Solo/Duo game (ten ranked players) counts in full; a normal or Arena game where the drawn player queued with unranked
  friends is found, and so counts, much less often, but when it is, those friends' choices are in the figures at the
  same weight as the drawn player's (the audit of 1 Dec 2026; worked examples in docs/OWNER_ACTIONS.md, item 10). The figures mean: choices made in ranked players' games, at every rank, each game
  weighted by how many ranked players were in it.
- **(b) Only the drawn player.** Exactly "what ranked players choose", with nobody else mixed in, but about ten times
  fewer Rift choices per Riot request (one seat in ten; up to sixteen times fewer in Arena): about 30–45k Rift choices a
  patch at the volume expected for every rank (against 300–450k with every seat), so most champions would say "not enough games yet" and Arena would be
  nearly empty, and the clustering of one player's games (statistics-5) would have to be counted per draw.
- **(c) Each game once.** Every player counts as in (a), but each game's weight is divided by its number of ranked
  players, which means looking up the current rank of every other player in each fetched game (LEAGUE-V4
  `entries/by-puuid`: up to 9 more requests a Rift game and 15 an Arena game on the server's host). That endpoint is
  already registered, for the players of members' games (`endpoints.test.ts`), so this needs a new use described in the
  registration text, not a new endpoint; it would cut the games a day about three times.

**Why (a), for ARAM and Arena:** it keeps about ten times more observations per Riot request than (b), which is the
difference between most champions and Arena being shown and most of them saying "not enough games yet" within a Personal
key's limits. Its lean is towards games with more ranked players: ARAM and Arena games with unranked players weigh less.
(c) would weigh every game the same at about three times the cost and a new described use. (Arena has its own
matchmaking: its rows mean Arena games of ranked players.) On Summoner's Rift, Ranked Solo/Duo alone removes the lean
(above).

## What is counted

Per (patch, category, champion, role) the collector counts these kinds, each value an **observed configuration** (the
whole thing one player played, never a combination of separately popular parts):

| Kind | Category | Value | Notes |
|---|---|---|---|
| `page` | rift, aram | `P:a,b,c,d|S:e,f#x,y,z` | the whole rune page: primary tree and its four runes, secondary tree and its two, the three stat shards |
| `spells` | rift, aram | `4,14` | lower id first (ARAM's Mark is 32: `4,32`) |
| `skills` | rift, arena, aram | `QWE|QEW` | max order, then the first three points (`skillMaxOrder`) |
| `start` | rift, aram | `1055,2003` | items bought in the first 60 s, less sales, ascending, repeats kept (`startingSet`) |
| `boots` | rift, arena, aram | an item id, or `none` | only for a seat that completed three items: the first boots bought, or `none` without; so a game that ended early counts neither (one denominator for both) |
| `core` | rift, aram | `a>b>c` | the first three completed items, in purchase order |
| `build` | rift, aram | `a>b>c>d>e` | the first five completed items in purchase order (counted only for seats that completed five; its own total) |
| `item4`, `item5`, `item6` | rift, aram | an item id | the 4th, 5th and 6th completed item: the popular alternatives by slot |
| `augment` | arena | an augment id | each of the seat's augments (`playerAugment1..6`, 0 skipped) counted once |
| `aitem` | arena | an item id | each completed item the seat finished with (Arena's own items, map 30) |

- The rules are `src/domain/champion-builds-observe.ts`'s (`completedInOrder`), extended with `page`,
  `build`, `item6` and Arena's kinds. Items are classified from Data Dragon's `item.json` for the match's patch and map
  (11 for the Rift, 12 for ARAM, 30 for Arena); a seat whose purchases include an item the data does not know gives no
  item kinds (in ARAM: an item of up to four digits sold on map 12, `isAramItem`, so a Rift-only item such as Doran's
  Blade gives none, never a wrong one). ARAM counts the Rift's kinds by the same rules with one role, `all`.
- A seat's game counts once in the section total (`n`, `w`, `w2`, `ww`) and in `tl` when its timeline was read.
- Patches are Riot's `gameVersion` major.minor ("16.23", shown as "26.23" like everywhere else in the app).

## Storage (migration 0073, additive, with the grants block)

- `global_builds` (patch, category, champion, role, rank_group) primary key, ordered (champion, patch, category, role,
  rank_group) so the page's read of one champion is a range of it; category is `rift`, `arena` or `aram` (text: ARAM,
  added on 1 Dec 2026, needed no migration; the ingestion route's schemas allow only those three); champion is Riot's
  numeric champion key, role is a Rift position or `all` (Arena and ARAM); rank_group (migration
  `0075_global_builds_rank_groups`, 1 Dec 2026: `text NOT NULL DEFAULT 'all'`, the key rebuilt with it, the tables empty
  while the collection is off; no new table, so 0073's grants stand; reversible as it is only while the tables are
  empty: once collected, Summoner's Rift has up to four rows per old key, so its group rows must first be deleted or
  merged to one row per old key, and its totals of `all` deleted, before the old keys come back) is a Summoner's Rift
  rank group or `all` (ARAM, Arena);
  `n`, `w`, `w2`, `ww`, `tl`; `kinds jsonb` = `{ kind: [[value, n, w, w2, ww], …] }`, each kind's total entry (value
  `""`, see "The contract") first, then its 40 values with the largest `w` and, at each merge, the window's own 10
  heaviest besides (so a value common from mid-patch is stored and counted from then on): at most 50 values a kind;
  `updated_at`.
- `global_build_totals` (patch, category, rank_group): games observed (`n`, `w`), platforms and tiers seen (a rank
  group's own tiers only), first and last window, updated_at: the page's source line.
- `global_build_cursors` (platform): the window cursor.
- `global_build_population` (patch, platform, tier, division): players, pages, read_at.
- `global_build_names` (patch, kind, id): Arena augment names (and rarity) from CommunityDragon.
- RLS on, nothing for Supabase's Data API roles, `SELECT` for the backup role (docs/DATABASE_PERMISSIONS.md).
- **No identifier of any player, no match id and no Riot ID is stored or accepted** (the ingestion schema refuses any
  value outside the kinds' formats). Kept: the current patch and the two before it, the window the page counts together
  (`keptGlobalPatches`, `recentPatches`: never across a season; a patch newer than the current one too: Riot's patch day,
  before Data Dragon has it), so a patch's counts are deleted when the third patch after it arrives, about six weeks
  after it began; older patches are deleted from every table before each ingest and in the daily housekeeping
  (`integrity`), whether or not collection runs, and their counts in a request are dropped; with no current patch known
  nothing is deleted or written. Storage stays per patch: the page pools the window when it reads ("What the page shows", "The window"). Cap:
  90 MB of live data in these tables (60 MB until 1 Dec 2026, raised by the retention's 1.5; the kinds' stored size plus
  128 bytes a row, and the small tables' rows; `globalBuildsBytes`), checked before each write; at the cap the write is
  refused (the cursor too, so the window is read again once there is room) and Admin says so. Live data, not the files'
  size: every merge leaves dead row versions until autovacuum reuses their space, and neither the retention's DELETE nor
  a VACUUM shrinks the files, so a cap on `pg_total_relation_size` would lock the writes out for good once crossed
  (review integrity-cap-latch). Admin and the state show the files' size beside it. The collector reads nothing from
  Riot when the state says the tables are at the cap.
- The Master+ design's tables (`high_elo_*`, migration 0072), empty and read and written by nothing, were dropped by
  migration `0074_retire_high_elo` (1 Dec 2026, with the owner's approval; docs/DATA_PIPELINES.md, "Dropped tables");
  the Master+ source is superseded by this one and its page option, demo, job and Admin card are removed.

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
                                                       Champions page: the window's counts, then the
                                                       shown keys' kinds pooled in SQL, cached 1 h
```

- The collector runs on GitHub's runners (free for this public repository), not on Vercel: Vercel's memory allowance
  carries about 20k games a patch at most (docs/HOSTING_USAGE.md), far below a global sample. It posts one request per
  platform window (well under Vercel's 4.5 MB body limit), so Vercel only validates and writes (a fraction of a
  CPU-second a day).
- No database credential is given to Actions; the app's route is the only writer and applies every guard.
- Page views never contact Riot or CommunityDragon: the page reads the stored counts (per champion: every row's counts
  on the window's three patches, pooled, then the shown keys' packed kinds pooled over the window inside the database;
  shared cache, an hour).

## Switches (all required; none is on)

1. **In code:** `GLOBAL_BUILDS_REGISTERED = false` (`src/server/global-builds/switch.ts`). The Riot client's LEAGUE-EXP-V4
   entries method refuses to run while it is false, and `src/server/riot/api/endpoints.test.ts` lists it as pending
   registration, not as registered.
2. **In the repository:** the Actions variable `GLOBAL_BUILDS_COLLECTION=on` (exactly). Without it the workflow's job is
   skipped (no runner minutes).
3. **Secrets:** `RIOT_API_KEY` as a secret of the Actions environment `global-builds`, limited to the branch `main`, never a
   repository secret (new; the same key as production's), with the existing repository secrets `APP_URL` and `CRON_SECRET`.
   The job runs only from `main` and inside that environment (`switch.test.ts`).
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
- **Since 1 Dec 2026 (Ranked Solo/Duo for the Rift, rank groups):** no new endpoint and no new kind of request. The
  ranked list asks for `queue=420`, so it lists only Ranked Solo/Duo games; the normal list's Summoner's Rift games are
  fetched and counted nowhere, with no timeline (one regional request each instead of two). Summoner's Rift keeps about
  half its effective games for the same requests ("The counting method"): about **1,500–2,500** Ranked Solo/Duo games a
  day at the volume below, ten seats each, split over the four groups (Master and above about a tenth with the boost).
  The ladder check of every run after a patch's first adds about 62 requests a platform host (31 strata, the last page
  and the next; one for an empty stratum), at the ladders' share (25 a minute; 12.5 on oc1): about 2.5 minutes before a
  platform's draws (5 on oc1), every platform on its own host at once, so each regional worker starts about 2.5–5
  minutes later (about 3–5% of the run). A stratum whose page count changed is measured again (about 2·log₂ of its pages
  more): many in the days after January's reset, few later.
- **Runner:** at most 100 minutes a day (`RUN_MINUTES`; the job's timeout 120; `GLOBAL_BUILDS_MINUTES` or the manual
  run's input shortens it). Regional capacity is about 9,500 requests a day (30 + 30 + 25 + 12.5 a minute on americas,
  europe, asia and sea for about 98 minutes). A draw costs one ladder page (a platform host) and about 2 + 2 × 2 × 2 = 10
  regional requests at most (two lists, four matches, their timelines); ids of a player with no game in the window cost
  only the two lists, and across every rank more draws land on such players, so expect about **2,500–4,000** Rift and
  Arena games a day (the design's 4,000–5,000 is the upper bound at about 2 requests a game), **35,000–55,000** a patch
  and **100,000–160,000** over the window's three patches, 10 seats each on the Rift; the first runs' summaries measure
  it. **ARAM (1 Dec 2026)** changes no match request and no list: its games are among the normal list's two fetched
  games, which were fetched before and dropped; now each ARAM game kept adds its timeline (one regional request), so a
  draw's upper bound stays 10 regional requests and a draw whose four games hold k ARAM games costs k more than before
  (10 − k then; if the normal list holds ARAM at all, which the first run confirms: "How games are chosen"). If a draw's games hold on average 0.5 to 1 ARAM game, a draw costs about 5–10% more, so within the same
  time limit Summoner's Rift and Arena get about 5–10% fewer games (about 2,300–3,800 a day) and ARAM gets that 0.5 to 1
  game a draw besides, at most half the fetched games (an estimate: the share of ARAM in the normal lists is not known;
  the run's summary and each window's log line count ARAM apart, "ARAM N"). The first run of a patch also measures the frame's ladders: 31 strata × about 2·log₂(pages) + 1 requests on each
  platform host (Riot's league-exp pages hold 205 entries; from third-party tier shares): about 560 on EUW and KR, 536 on
  VN, 486 on NA, BR and EUNE, 424 on TR, 314 on OCE and 266 on ME, about **6,500** in all, every platform at once on its
  own host. At the ladders' half share (25 a minute) that is 10–22 minutes; oc1 at its quarter (12.5 a minute) about 25,
  the slowest; Diamond+ took 3–5. Each regional worker waits for its slowest platform's measurement, so the first run of
  each patch loses about 20–25 of its 100 minutes (about 1.5–2% of a patch's games); it still fits `RUN_MINUTES` and the
  job's timeout. The install and checkout add about a minute.
- **Vercel:** about 15 ingestion calls a day (one per platform window), one state call (its answer about 50 KB once a
  patch's 465 ladder sizes are stored), and once a patch 15 population calls (31 strata each; since 1 Dec 2026 also one
  for a platform whose ladder check found a stratum changed, most days after a season's reset) and one names call; each validates its body and hands the merge to Postgres (no stored row is read into the
  function), well under a CPU-second. A window's request is at most 4 MB (`MAX_BODY_BYTES`, under Vercel's 4.5 MB limit):
  its kinds carry up to 200 values each before the merge trims to 40 and the window's 10 heaviest, fewer when a large
  window would not fit; up to 8,000 rows (4,000 until the rank groups) and 28 totals (Summoner's Rift's four groups and
  its distinct games, ARAM and Arena on up to four patches). Page reads are cached.
- **Supabase, with the rank groups (1 Dec 2026):** Summoner's Rift's rows are stored per group (and All ranks is added
  up when read, so no All ranks row is stored): about **2.4 times** the Rift's rows of before (the analysis's storage
  model: 2.35–2.47 times, with half the seats from Ranked Solo/Duo alone and four smaller rows in place of one), so
  about **35–110 MB** for the window's three patches with Arena and ARAM, against the **90 MB** cap. At the high end the
  cap can be reached before the oldest patch ages out: the writes then stop (the cursor too), Admin says so and each
  run fails until a patch is deleted; the cap itself is unchanged (the owner may raise it: the database had about 200 MB
  of its 400 MB alert at the switch-on). Tracked: watch Admin's live data against the cap in the first two weeks.
- **Supabase (before the rank groups):** about **15–52 MB** for the window's three patches (one packed row per champion, category, role and
  patch; a full Rift row is about 12 KB stored and 20–25 KB as text, with up to 50 values a kind; every rank shows more
  varied values, so rows sit nearer the full size), and ARAM about 2–6 MB more (one row per champion and patch, about
  170 × 3 rows of at most about 12 KB), so **17–58 MB**; cap **90 MB** of live data (60 MB until 1 Dec 2026: the retention's
  1.5). The cap counts the rows' live bytes, not the files: the daily upserts of packed jsonb leave dead row versions and
  TOAST bloat until autovacuum reuses the space, so the tables' files can grow well past 90 MB. What the 80% alert sees is
  `db-usage`'s database size (docs/MONITORING.md, 400 of the plan's 500 MB), files included: the database held 173 MB on
  18 Nov 2026 and grows about 2 MB a day, so about 200 MB at the switch-on, and 90 MB of live rows leaves about 110 MB for
  bloat and growth. Check `db-usage`'s size for the five `global_build*` tables a week after switching on
  (docs/HOSTING_USAGE.md, "What to watch after switching on"). If the cap is reached
  mid-patch, writes and cursors stop until a patch ages out (up to two weeks of failed runs, each emailed), and Admin
  says so. Egress: the ingestion sends its windows in (ingress) and reads back only its answers and the totals' rows (a
  few KB a window; the review of 30 Nov 2026 measured 3.65 MB a window when the merge read the stored rows back,
  `tests/db/global-builds-ingest.test.ts` now holds it under 20 KB); the state call a few KB to 50 KB; a page read
  without the cache: every key's counts on the three patches (a few hundred bytes each), then the shown keys' kinds
  pooled over the window inside the database (`pooledKindsStatement`), about one stored row's kinds per shown key, about
  20–25 KB (the tests hold it under 30 KB: about 23 KB a key on full rows, 0.4 of reading the three patches' rows), so
  25–125 KB for a champion with full rows, cached an hour: about 2–6 MB a day at 50 champions, the same as reading one
  patch. ARAM adds one shown key a champion where it has 100 games (its one row, read with the page's other categories),
  so about 45–150 KB a champion and **2.5–7.5 MB a day** at 50 champions. Pooling in the app instead would read the shown
  keys' rows on all three patches, about three times that. **With the rank groups (1 Dec 2026)** the page reads every
  group at once (the rank control changes nothing on the server): All ranks' shown keys (each pooled over the window and
  the four groups inside the database, still about one row's kinds) and each group's shown keys (smaller rows, fewer
  roles reaching 100 games), so about 2.5–4 times as much, about **7–30 MB a day** at 50 champions, cached an hour, of the
  120 MB a day (`tests/db/global-builds-ingest.test.ts` holds a pooled key under 30 KB).

## What the page shows

- **The category:** Summoner's Rift (default), Arena, ARAM and ARAM: Mayhem (Riot's name for the mode), one at a time,
  in the address as `?build=` (`rift` is left out; `aram` since 1 Dec 2026), ARAM beside ARAM: Mayhem so the two read as
  two modes. The role: the champion's most common role by default (the largest share of
  the champion's weighted games in the window), the others offered unobtrusively with their shares, largest first; in
  the address as `role=` (the page's existing parameter). Compare shares the category, each column its own role.
- **The rank group (Summoner's Rift, 1 Dec 2026):** a compact rank control in the source line, All ranks by default, then
  Iron–Silver, Gold–Platinum, Emerald–Diamond and Master+; in the address as `rank=` (`rank=gold-platinum`; left out for
  All ranks); the page's, so both columns of Compare read the same group, kept by Swap, ✕ and a reload, and by a change of
  category (ARAM and Arena show no control; going back to Summoner's Rift keeps the group). Its tip: "Games of Gold and
  Platinum players in every region. A game counts toward the rank group of the player it was found through, so games near
  a group's edge are shared with the next." (All ranks': "Games of players of every rank in every region: the four rank
  groups added up.") A group's view has its own roles, shares and win rates, each from its own effective games; the
  champion's games say the group ("1,234 Gold–Platinum games as Support", "small sample" under 500). A group under 100
  effective games in every role: "Not enough Gold–Platinum games yet in the last 3 patches (42 of 100) · Show all ranks",
  the last words a button back to All ranks. A group asked for where All ranks itself has nothing to show (not
  collected, too few) shows All ranks' line. Every group's view comes with the page: a change reads nothing.
- **The window:** the current patch and the two before it, counted together (pooled): each role's and each value's
  counts summed over the three patches, so every share is Σw over Σw and every win rate Σww over Σw of the three. Each
  patch weighs as much as the play its sample estimates over the days it was collected, not a third each: the current
  patch weighs little in its first days and more as it fills, so a big balance change shows gradually, and win rates
  blend three patches' balance. The window never crosses a season (`recentPatches`): on a season's first patch (27.1,
  early January 2027) it is that patch alone, on its second two patches, from the third three (a new season changes
  items and runes).
- **The source line:** Summoner's Rift's (since 1 Dec 2026) "Ranked Solo/Duo sample · {games} games · all regions ·
  [All ranks ▾] · last 3 patches", the games the totals of the group shown (or every group's added) over the window, with
  a tip: "Ranked Solo/Duo games of players on the ranked ladders of every region and tier, weighted by ladder size. A
  sample, not every game; the team's own games play no part."; Arena's and ARAM's "Global sample · {games} games · all
  regions, all ranks · last 3 patches", the games the category's totals over the window; with a tip: "Public matches of
  players on the ranked ladders of every region and tier, weighted by ladder size. A sample, not every game; the team's
  own games play no part." While some of the 15
  regions has no game counted in the window, the line says "13 of 15 regions, all ranks" and the tip names up to two
  missing ones ("Public matches from the ranked ladders of every tier, none yet from OCE, VN, …"), more as a count ("…
  of 12 of 15 regions, every tier, …"). The patches are those with games: "last 3 patches", "last 2 patches" (a season's
  second patch, or the window's oldest with none), "patch 27.1" (one), or both named, older first, where the games are
  not the newest patches' ("patches 26.20 and 26.22"). The champion's games' tip says they are "weighted by ladder size
  and each match's ranked players" in ARAM and Arena, "weighted by ladder size" on Summoner's Rift (every player of a
  Ranked Solo/Duo game is ranked: "How games are chosen", "What the weights estimate").
- **Thresholds** (effective games, over the window): a champion-role is shown from **100** games, otherwise "Not enough
  games yet in the last 3 patches (42 of 100)" ("on patch 27.1" when the window is one patch); under **500** it carries a
  "small sample" mark. In a part, each shown configuration has at least 10 games and 5% of the part; the first is called
  "Most common" only when it is clearly ahead of the next most common value (`clearlyAhead`, "The contract"), otherwise
  the top ones are shown as close. Up to three configurations per part. A configuration's games are its share of the
  part's effective games, so they follow the shares and add up to at most the part's.
- **ARAM** (1 Dec 2026): Summoner's Rift's parts in the same two columns (Compare: the same three groups), with no role
  choice (ARAM has none) and its own source line (ARAM's games over the window: "Global sample · 71,650 games · all
  regions, all ranks · last 3 patches" on the demo), the champion's ARAM games ("304 games", "small sample" under 500),
  and one line beside it: "Howling Abyss ARAM only; ARAM: Mayhem is private and not counted."
- **ARAM and Arena, not split by rank** (1 Dec 2026): no rank control, and one line beside the source: "Not split by
  rank: their matchmaking does not follow ranked tiers." (in Compare, where two columns share a desktop window's height,
  "Not split by rank" with the rest behind its ⓘ, and ARAM's and Arena's notes a step smaller). The source, the
  champion's games and these notes flow as one text, so Summoner's Rift's longer line with its rank control leaves room
  on its last line for the games.
- **Win rates:** on Summoner's Rift and ARAM, for a configuration with at least 100 games (as shown, and of its own
  effective games), with its likely range in the tip. Never in Arena (Riot's policy). Popularity decides what is shown;
  there is no "highest win rate" mode.
- **States:** shown; not enough games (with the count; "Builds show from 100 weighted games." in Arena and ARAM, "in one
  role" on the Rift; a rank group's with its name and the way back to All ranks); not collected yet (collection off, or the champion never seen in the window: "ARAM builds are not
  collected yet", "No games of Nasus have been counted in the global sample on patches 26.20 to 26.22."); ARAM: Mayhem not
  available (Riot keeps it private); unavailable (the read failed). Every state is one compact line.

## The contract (built 30 Nov 2026, phase 1)

What the page, the collector and the ingestion route share, and the choices made where this design was silent. Code:
`src/domain/global-builds.ts` (pure, `global-builds.test.ts`), `src/server/global-builds/` (store, loader, switch, state),
migration `0073_global_builds` (`src/server/db/schema/global-builds.ts`), the demo `src/server/demo/global-builds.ts`
(`tests/db/global-builds.test.ts`).

- **Classification** (`categoryOf`): ARAM: Mayhem by queue 2400 or mode `KIWI` first (so it is never counted as anything
  else, ARAM included), then Arena by `CHERRY` on map 30, then ARAM by queue 450, map 12 and mode `ARAM` together, then
  Summoner's Rift by map 11, `CLASSIC` and Ranked Solo/Duo (queue 420, `RIFT_QUEUES`, since 1 Dec 2026; six queues until
  then). `COLLECTED_CATEGORIES` is `rift`, `arena`, `aram`; the
  ingestion route's schemas and `rowProblem`/`totalsProblem` refuse any other category (`mayhem` included).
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
- **The window, per champion and category** (changed 1 Dec 2026; until then one patch per view, the current one or the
  previous one said so): the window's rows pooled first (`poolRows`): rows of patches outside the window left out, the
  rest grouped by category, champion and role, `n`, `w`, `w2`, `ww` and `tl` added, and each kind's entries added by
  value (its total entry included), then trimmed to its total and its 50 heaviest. Then "not collected yet" where nothing
  was counted in the window, "not enough games yet" with the most effective games in one pooled role where none has 100,
  else shown. The effective games (Σw)²/Σw² stay valid over the window (its patches are independent samples). A value one
  patch's row kept and another's trimmed away (each stored patch keeps 40 + 10 values a kind) is a little under its true
  count; values of 5% or more and the kinds' totals are exact.
- **Ids across patches:** each seat's items were classified with its own patch's `item.json`, and values pool by their
  exact ids (a reworked item with a new id is its own value; a champion rework with the same Q, W and E inside the window
  is blended, rare and accepted). A value with an item or rune the current static data cannot name (removed since an
  older patch of the window; `IconResolver.known`) is not shown and not taken as the leader's rival, though its seats stay
  in the part's games, so the shares stay "of the part's games"; only when the stored static data is the current patch's
  own (`windowIcons`: an older copy, a new patch's files not stored yet, would hide the new patch's new items, so then
  nothing is left out and an unknown id draws as a stand-in, as before). Augment names come from the newest patch of the window
  that names them.
- **Roles:** those with 100 effective games in the window, the largest share first (ties: more effective games, then
  Riot's position order); the default is the first, the champion's most common role (review statistics-2: ordered by
  effective games, a measure of precision, a 40% role could open before a 60% one). A role's share is its weighted share
  (Σw) of the champion's seats in every role in the window, the roles not shown included.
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
  fewer than 10 effective games still keeps the leader from being called clear). A value the current static data cannot
  name is not the rival, but one with at least the leader's seats keeps the leader from being called clear: the label
  would otherwise say "Most common" of a configuration that a hidden value outnumbers (review, 1 Dec 2026; an item
  removed mid-season can do it for up to four weeks).
- **Small sample:** carried by each Summoner's Rift role's builds and by the Arena and ARAM views (the roles differ),
  under 500 effective games.
- **ARAM** (1 Dec 2026): `ARAM_KINDS` are Summoner's Rift's kinds, in rows of their own with one role, `all`; its view
  (`AramShownView`) has the Rift's parts (`ItemBuildParts`, shared with each Rift role's builds) with win rates by the
  Rift's rules, its own sample (ARAM's totals), and no role. A champion's ARAM rows never change its Rift or Arena views
  (`global-builds.test.ts`).
- **Arena:** augments (names and rarity from `global_build_names`, only those the champion's rows hold are read; one with
  no stored name is "Augment {id}"), finished items, boots and skill order. Riot's win flag (placements 1 to 3) is counted
  in `ww` like any category's and never shown: every Arena option has no win rate and no range.
- **Rank groups** (1 Dec 2026): every row and total carries `group`, a rank group on Summoner's Rift and `all` in ARAM
  and Arena (`validGroup`; `rowProblem` and `totalsProblem` refuse any other, and a rank group's totals with a tier of
  another group). The views: `views.rift` is All ranks (the groups added, or the read's rows of `all` where it pooled
  them), `riftRanks` each group's view (its own roles, shares, win rates and sample; "few" with 0 for a group with
  nothing), `riftViewFor` the one a page shows (a group only where All ranks is shown).
- **Totals:** `n` counts games (matches) observed in the category on the patch, every champion (per rank group on
  Summoner's Rift); the source line's games are their sum over the window (and, for All ranks, the groups), its platforms and tiers the union, its patches those with games (newest first). Platforms
  and tiers are kept as lists of routing values and tier names (the frame's tiers only: `totalsProblem` refuses any
  other) and shown in the supported list's and the ladder's order.
- **The loader** (`loadGlobalBuilds`): no permission gate (nothing in the counts concerns a member or any player; the page
  decides who sees the page); null without the game's current patch from Data Dragon (no section, as before); the window
  from `recentPatches` over the known patches; one read per champion in two steps (`readChampionGlobalBuilds` with the
  window: every row's counts on the window's patches, every category, with the totals, pooled; then, for the keys the
  views show only, `shownRowKeys`, their kinds pooled over the window inside the database, `pooledKindsStatement`, the
  same sums, trim and order as `poolRows`, and the augment names the Arena rows hold), one row per key back (ARAM's one row among them;
  per rank group and for All ranks on Summoner's Rift, every group read at once), cached an
  hour in Next's shared cache on the production database (tag `global-builds`, key with `GLOBAL_BUILDS_FORMAT`, 5 since the
  rank groups, 4 since ARAM was added on 1 Dec 2026, 3 from the pooled read the same day, the window's patches and the rank
  groups read); never throws: a failure is logged as
  `global-builds.failed` with the error only and the collected categories say "unavailable". ARAM: Mayhem is always
  "blocked", data or not.
- **Switch stub** (`src/server/global-builds/switch.ts`): `GLOBAL_BUILDS_REGISTERED = false`; `collectorGate` names every
  missing switch on the runner; `ingestionGate` opens only with the code switch on and never on the in-memory demo;
  `/api/health`'s flag (`globalBuildsHealth`) follows it. Phase 2 wires them into the collector, the route, the health
  route and Admin.
- **The demo** (in-memory only, seeded at every start, no cookie; ids of Data Dragon 16.22.1; weighted seats counted by
  `countObservations`, stored per patch on the window's three, 16.22, 16.21 and 16.20): Thresh on Summoner's Rift on all
  three patches in support with a minor bot-lane role (small sample), his rune page clearly ahead and his boots close;
  Leona in support; Ahri in mid on the previous patch only (shown, pooled); Cassiopeia in mid with about 50 effective
  games over the window ("not enough games yet"); Garen in top and Arena; Jinx in the bot lane and Arena; Arena counted
  on two patches only ("12 of 15 regions, all ranks · last 2 patches"), the Rift on three (163,630 games); ARAM (1 Dec
  2026) on three in every region (71,650 games): Jinx with 2,400 seats (her ARAM rune page leads with Fleet Footwork, her
  Rift one with Press the Attack, so the two samples are seen apart) and Garen with 400 (a small sample), from a
  generator of their own so the Rift's and Arena's counts stayed as they were; Summoner's Rift's seats each in a rank
  group drawn by a generator of their own (1 Dec 2026: about a third Iron–Silver, more than a third Gold–Platinum, a fifth
  Emerald–Diamond, the rest Master+; Ahri mostly Emerald and above, so too few Gold–Platinum games; each patch's games split
  into the groups' totals), so All ranks shows what it did; every other champion (Nasus among them,
  Thresh in ARAM) nothing ("not collected yet"). The team builds' demo and modules are removed (the page
  reads this source only).
- **Shared helpers** live in neutral modules: `src/domain/statistics.ts` (Wilson, Newcombe), `src/domain/build-icons.ts`
  (icon types, `SkillKey`), `previousPatch` and `recentPatches` in `src/domain/patch.ts`, `iconResolver` in
  `src/server/riot/static/build-icons.ts`, and the builds' item and skill rules in `src/domain/champion-builds.ts` and
  `champion-builds-observe.ts` (kept to the collector's rules).

## The collector and the route (built 30 Nov 2026, phase 2)

What was built on the contract, and the choices made where the design was silent. Every part is switched off (see
"Switches"): nothing below has run against Riot or production.

- **Riot client** (`src/server/riot/api/client.ts`): `ladderEntries(platform, tier, division, page)` reads
  `/lol/league-exp/v4/entries/RANKED_SOLO_5x5/{tier}/{division}?page=N`, refusing before any request is sent or counted
  while `GLOBAL_BUILDS_REGISTERED` is false (`RiotNotRegisteredError`), its tier, division and page checked against the
  ladder's own values and the frame's (every tier, Iron IV to Challenger, as the registration says; Master II is refused
  before any request); `endpoints.test.ts` lists it as pending registration, apart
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
  `collector/main.ts`; Riot through `collector/riot.ts`, the app through `collector/app.ts`): the gate; the app's state
  (with `oldestPatch`, the window's oldest: a game of it or later counts; from an app on an older commit that sends none,
  the previous patch); names; ladder sizes (31 strata a platform, posted once all 31 are read; checked on every later
  run, `ladderRecheck`); one worker per regional host; one POST per platform window (its rows of every category and rank
  group, and up to 28 totals: Summoner's Rift's four groups and its distinct games, ARAM and Arena over the patches a window holds); the summary and each window's log line count Summoner's Rift's, Arena's and ARAM's games apart. A window's rows are merged by key and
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
  "already counted"); the state is checked against a schema before it is used (`oldestPatch` optional, so a runner on a
  newer commit than the deployed app still reads its state).
- **The route** (`src/app/api/global-builds/route.ts`, `src/server/global-builds/ingest.ts`, `ingest-schema.ts`):
  `Bearer CRON_SECRET` only (`jobRequestAuthorised`, constant time; 503 without a secret configured, 401 otherwise). A
  write is refused (403) while the code switch is off or on the in-memory demo, before its body is read; a body over
  4 MB is refused unread (413). Strict schemas: every object strict, every number finite and non-negative, counts whole,
  lists bounded (4,000 rows, 201 entries a kind, 2,000 names, 465 strata: 15 platforms × the frame's 31), tiers only the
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
  `vars.GLOBAL_BUILDS_COLLECTION == 'on'` and from `main` (otherwise skipped, no runner minutes), inside the environment
  `global-builds`, which holds `RIOT_API_KEY` and only `main` may use (since the audit of 1 Dec 2026); `permissions: {}`; one run at a time
  (`concurrency: global-builds`, a scheduled run waits for a manual one); `timeout-minutes: 120`; checkout without
  credentials, pnpm, Node 24, `pnpm install --frozen-lockfile`, `pnpm exec tsx scripts/global-builds/run.ts` with
  `GLOBAL_BUILDS_COLLECTION`, `RIOT_API_KEY`, `APP_URL` and `CRON_SECRET` (the last two Data jobs' existing secrets).
  `actionlint` 1.7.7 passes; CI's Workflow lint runs it on the pull request.
- **Retired** (the Master+ design, docs/HIGH_ELO_EVIDENCE.md): the `high-elo-sample` job (out of the tick, kept among
  `RETIRED_JOB_KEYS` so its old status row is left out of every view), its slice, client, observation, ability ranks and
  Admin card, `/api/health`'s `highElo` flag (now `globalBuilds`), and the daily housekeeping's Master+ pruning (it runs
  this design's retention instead). The reusable domain module `domain/high-elo/sample` stays; `counts`, the page's
  Master+ option and its in-memory demo are removed, and migration 0072's tables (read and written by nothing, empty)
  were dropped by migration 0074 on 1 Dec 2026.
- **Tests (rank groups, 1 Dec 2026):** `sample.test.ts` (Master and above drawn four times as often: the weights stay
  unbiased with the true share, about four times over with the plain one); `global-builds.test.ts` (Ranked Solo/Duo
  alone; the groups, their tiers and the address's rank; the boost's shares; a game in two groups' rows; groups adding up
  to All ranks, the pooled All ranks rows giving the same view; a group's own roles, shares and win rates; "few" with its
  games or 0; `riftViewFor`; each group's sample); `global-builds-words.test.ts`; `observe.test.ts` (seats come as `all`,
  the collector gives the group); `run.test.ts` (the queue asked for; a normal list's Summoner's Rift game counted
  nowhere, no timeline; draws' weights by group and the boost; the ladder check and its requests); `client-global.test.ts`
  (the queue passed through); `tests/db/global-builds-ingest.test.ts` (rows and totals by group, the SQL merge equal to
  `mergeRows` with two groups, the pooled kinds per group and for All ranks equal to `poolRows`, groups refused where they
  do not belong, 28 totals; a game reached through two groups once in All ranks' total); `tests/db/global-builds.test.ts` (the demo's groups, their totals adding up, the groups' seats
  adding up to All ranks, a group's own view, Ahri's too few); `e2e/champion-builds.spec.ts` (the rank control, the
  address, Compare, the way back, ARAM and Arena without it, phones, one screen, axe).
- **Tests:** `src/domain/high-elo/sample.test.ts` (draw weights and their simulations: strata, a short last page, games
  with several ladder players; the first day), `observe.test.ts` (static data and its retries, classification, every
  kind of every category, ARAM's seats in one role with map 12's items, boots from three items, a member's game left out whole, unknown items, no identifier out),
  `collector/run.test.ts` (off makes nothing; on, windows the route's schemas accept with weighted counts, ARAM's rows and totals among them; members never
  drawn or counted, nor their games; a game reached twice; ladder sizes, the frame's 31 strata in ladder order; a stored
  Master II never drawn; a game of the oldest patch kept counted, and not from an app that sends no `oldestPatch`; cursors; a refused key; a 4xx ladder; only
  complete draws; the failures that exit 1: the state unreadable, the cap, another key, refused windows; an unexpected
  error; the app adapter), `src/proxy.test.ts` (the route passed to its handler without a session),
  `src/server/riot/api/endpoints.test.ts` and `client-global.test.ts`, `src/server/global-builds/switch.test.ts`,
  `src/components/admin/global-builds-state.test.ts` (the stale mark), `src/domain/patch.test.ts` (`recentPatches`:
  season boundaries, gaps, a missing list), `src/domain/global-builds.test.ts` (a value common from mid-patch, roles by
  share, additive games; ARAM: queue 450 and its neighbours classified, never Mayhem, its view with win rates, its own
  sample, its rows never changing the Rift's or Arena's; the window: sums across patches, patches outside it ignored, few and none, the sample's sums and
  union, the pooled win rate Σww/Σw weighted by each patch's games, `poolRows`' trim and totals, the removed-ids guard), and against a database `tests/db/global-builds-ingest.test.ts`
  (exactly once, a retry, a stale cursor, concurrent windows, trimming, the merge in SQL equal to `mergeRows` and its
  egress under 20 KB a window over a full patch, the live cap after rewrites and a patch's deletion, retention, invalid
  windows, the switch off and the demo, the secret, identifier-like and invalid values refused without being repeated,
  a non-tier or non-stratum refused in totals and ladder sizes and every platform's 31 strata taken, only the frame's
  strata in the state, retention of three patches and the season's first patch alone, `oldestPatch` in the state, the
  90 MB cap, the pooled kinds in SQL equal to `poolRows` with fractional weights and about one row's egress a shown key,
  the population and names, the members' and the key's digests; an ARAM window's rows and totals merged apart, an ARAM
  row with a Rift role and `mayhem` refused) with `tests/db/global-builds.test.ts` (no identifier
  column in any `global_build*` table, and no `high_elo*` table left; ARAM's rows beside the Rift's stored and read back; the demo on
  three patches, ARAM's views with win rates and apart from the Rift's; the page's pooled read gives the same
  views as the full per-patch read, its kinds `poolRows`') and `tests/db/health-route.test.ts`.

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
  are used in memory, every rank's ladders as the frame, Summoner's Rift Ranked Solo/Duo, ARAM and Arena games as what is
  counted (Summoner's Rift's per rank group: the ladder tier of the player through whom a game was found, used in memory
  and kept only as that group), and the last three patches as what is kept.
- Riot's deletion requests concern identifiers; none is kept, so there is nothing to delete.

## For the owner

The builds' sentences in the proposed registration description (RIOT_COMPLIANCE.md, "Proposed description for the
registration": those of the text of 1 Dec 2026, rewritten for the owner's requests that day, players of every rank,
the last three patches counted together, games of the standard ARAM queue kept apart with win rates, and Summoner's
Rift's Ranked Solo/Duo games only, per rank group, Master and above drawn four times as often, kept in the text of
10 Dec 2026, which adds the desktop app, without "a few" before "randomly chosen players", as a run draws one player
a page as many times as its time allows ("How games are chosen"); if a 30 Nov or 1 Dec text was already pasted, the
owner pastes the new one in its place), word for word (`src/server/riot/registration-description.test.ts` keeps the
copies the same):

> It also shows the builds and runes players commonly choose on each champion, from an anonymous sample of public matches of players of every rank: once a day a scheduled job on GitHub Actions reads pages of the Ranked Solo/Duo ladders of every tier and division, from Iron IV to Challenger, on each server (LEAGUE-EXP-V4), the match ids of randomly chosen players on those pages for one day (MATCH-V5), and some of those matches and timelines, using at most 60% of the key's rate limits on americas and europe, 50% on asia and 25% on sea, and at most half of each server's ladder limit (a quarter on oc1); members' own accounts are left out. It keeps only Summoner's Rift games of the Ranked Solo/Duo queue, games of the standard ARAM queue and Arena games, each kept apart, and reduces them at once to counts per patch, game mode, role, champion and, for Summoner's Rift, rank group (Iron–Silver, Gold–Platinum, Emerald–Diamond, Master and above, from the ladder tier of the player through whom the game was found) of the rune pages with stat shards, summoner spells, skill orders, starting items, boots, completed items in purchase order and Arena augments, weighted by ladder size (players of Master and above are drawn four times as often and weighted down to match). No player identifier, name, Riot ID or match id is stored or sent to the app, nothing is shown about any player, and counts older than the two patches before the current one are deleted. The page shows the most common configurations of the current and two previous patches counted together, for all ranks or one rank group, up to three per part, with pick rates and numbers of games, labelled as a sample and not every game, and gives no advice; win rates only on Summoner's Rift and ARAM, from 100 games, with their likely ranges, and none for Arena augments or items. ARAM: Mayhem is not collected, as its matches are private. Arena augment names come from CommunityDragon.

1. **Approve the workflow and the secret** (CLAUDE.md §6: a new workflow with a schedule; STATUS.md: a new secret): the
   enabling pull request is when `.github/workflows/global-builds.yml` starts to matter, but it merges with this work,
   skipped until step 6.
2. **Riot Developer Portal:** paste the proposed description (docs/RIOT_COMPLIANCE.md, "Proposed description for the
   registration"; first "Before the paste: D2", under it), which describes this collector, its endpoints, its share of
   the limits and that it keeps no identifier. Keep the same application and key. Then ask Riot Developer Relations
   (support-developer.riotgames.com), in a ticket of its own, whether a Personal product may sample non-members' public
   matches for anonymous aggregates shown to a small private group: the question in docs/OWNER_ACTIONS.md, item 13,
   step 3 (the desktop app's ticket, docs/RIOT_COMPLIANCE.md, "The question for Riot, with the next update", does not
   ask it). Required (the owner's decision of 1 Dec 2026; OWNER_ACTIONS.md, items 13 and 14): the collector stays off
   until Riot confirms in writing that a Personal key covers it; if Riot says it needs a Production key, stop and
   decide.
3. **Approve the privacy row** prepared in docs/PRIVACY.md ("Global builds").
4. **The key, after step 6's enabling deploy (either order is safe): `RIOT_API_KEY` as a secret of the Actions environment
   `global-builds`, limited to `main`** (GitHub → Settings → Environments → `global-builds` (open it if GitHub already lists it; otherwise New environment `global-builds` → Configure environment) → first Deployment branches and tags: Selected branches and tags → Add deployment branch or tag rule → Ref type **Branch**, name pattern `main` → Add rule; then Environment secrets → `RIOT_API_KEY`, the same key as Vercel's; docs/OWNER_ACTIONS.md, item 14). If `RIOT_API_KEY` is listed under Settings →
   Secrets and variables → Actions → Repository secrets, delete it: a repository secret reaches a workflow edited on any
   branch (the audit and its review, 1 Dec 2026). The job runs only from `main`, inside that environment
   (`switch.test.ts` holds both). `APP_URL` and `CRON_SECRET` stay repository secrets (Data jobs uses them).
5. **CommunityDragon for Arena augment names: accepted by the owner on 1 Dec 2026** (names only, read by the collector
   once per patch; the stat shards' names were accepted too and are read by the static sync).
6. **Say "go"** (never before Riot's written confirmation, step 2, and the other steps OWNER_ACTIONS.md, item 14,
   waits for): the enabling PR sets `GLOBAL_BUILDS_REGISTERED = true`, moves the ladder request from `PENDING` to
   `REGISTERED` in `endpoints.test.ts` and into "Endpoints used", adds the privacy row (with `PRIVACY_UPDATED` and
   `e2e/privacy.spec.ts`), and updates Admin → System Health's Riot-compliance panel
   (`src/app/(admin)/admin/system/page.tsx`, its "game data is read only for accounts a player linked on purpose"
   sentence and its Champions sentence) to describe the global sample (players on every server's ranked ladders,
   every tier), with a check of its words. The frame is every tier, Iron IV to Challenger, by the owner's request of
   1 Dec 2026 ("The frame"); Summoner's Rift is Ranked Solo/Duo alone, per rank group, by the owner's request of the same
   day ("The counting method", "Rank groups"); one choice stands unless the owner vetoes it: what the weights estimate in
   ARAM and Arena, option (a), every seat weighted by the match's ranked players ("The counting method"; option (c) would
   need a new described use of the registered LEAGUE-V4 `entries/by-puuid`, not a new endpoint). After it merges and deploys, set the Actions
   variable `GLOBAL_BUILDS_COLLECTION=on` (GitHub → Settings → Secrets and variables → Actions → Variables). Then run
   the workflow once by hand with 60 minutes, or with the minutes left empty for the full 100 (Actions → Global builds →
   Run workflow; a shorter run would end while the big servers' ladders are still being measured, and nothing is posted
   for a platform before its 31 strata are read) and read its log: the ladder sizes of each platform (31 strata each,
   totals that look like whole ladders, EUW about 3–4 million, with players in Master, Grandmaster and Challenger on the
   large servers and no stratum at a suspicious exact multiple of 205: "The frame"), a window per platform with its draws
   and games (Summoner's Rift, Arena and ARAM counted apart), `counted`. ARAM 0 in every window means Riot's normal match
   list leaves ARAM out: ARAM then stays "not collected yet" (honestly) and its budget estimates do not apply; tell a
   session, which would need another list to collect it. Admin → Data & Integrations then shows the games per category. The first full run fills the
   current patch's first day; the page shows a champion-role once it has 100 effective games over the window.
7. **To stop it:** set the variable to anything but `on` (the next run is skipped); the counts expire three patches
   later (about six weeks), when the daily housekeeping deletes them.
- **ARAM: Mayhem** stays unavailable unless Riot grants access to its matches (developer-relations issue 1154 asks for
  it); nothing else can be done within Riot's rules. The ordinary ARAM (queue 450) is collected with the rest from the
  switch-on, as the owner asked on 1 Dec 2026; the page keeps the two apart, each its own choice.
