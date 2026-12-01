# Leaderboards: the model

Status: **live.** The owner approved the rules, and these boards replaced the previous ones (section 1).
- **Built as recommended on 3 Nov 2026:** one Recent form board (overall, All games, ranked by win
  rate) and the Records & achievements tab. Left out of the launch: the role boards, the Ranked
  switch and the lane figure (sections 3 and 5 describe the full model).
- **One page since 19 Nov 2026 (the owner's approved change):** Recent form leads and the
  season's records and achievements follow on the same page, with no tabs (docs/TEAM_LEADERBOARDS.md,
  "The page"). The rules below are unchanged.
- **A multikill score since 23 Nov 2026 (Release 15, the owner's request), made simple on 1 Dec
  2026 (the owner's request: "find a way to make it fairer for all players but in a way that makes
  sense when you look at it"):** each player's multikills against the average for the roles they
  played over as many games, shown side by side on the row, so the score can be checked with a
  calculator; the table shows the pentas, the multikills made and the role average, and from a
  40rem board the doubles, triples and quadras (section 4 and docs/TEAM_LEADERBOARDS.md, "The
  multikill score"). The one exception to principles 3 and 4 below.
- **Where the code is:**
  - `src/domain/leaderboard-recent.ts`, `src/domain/leaderboard-records.ts` and `src/domain/multikill-score.ts`
    (the score and its role averages, `ROLE_RATE`); the role averages' check in `src/domain/multikill-rates.ts`;
  - the page's data in `src/server/leaderboards/recent-view.ts` (both parts from one load);
  - the page in `src/components/leaderboards/leaderboards-dashboard.tsx`, Recent form's board in
    `recent-leaderboards.tsx`, the season records, multikills and milestones in `records.tsx`.
- **Who sees it:** everyone who can open Team Leaderboards (`/leaderboards`), and the public
  Leaderboards where the deployment allows Riot data on the public pages (`docs/TEAM_LEADERBOARDS.md`).
  Section 1 describes the boards it replaced.
- **Thresholds** were confirmed with the team's own figures (section 6; the 3 Nov data audit).

## 1. What was wrong with the previous boards

- **Small samples win, large ones freeze.** Rankings are season averages behind a flat minimum of
  10 games (5 in a role). A player at 12 games and 75% ranks above one at 400 games and 56%. The
  first player's rate moves about 2 points with each game; the second's moves about 0.1, so the
  heavy player can hardly climb.
- **Role-dependent figures are compared across roles.** Highlights sets CS per minute, vision per
  minute and objective damage side by side as if comparable, but these are won by laners, supports
  and junglers respectively, whoever played best.
- **Too many choices.** Three things multiply:
  - eight categories;
  - a season;
  - five game scopes, six role choices and a lineup switch.

  That gives hundreds of views, and no answer to "how am I doing lately?"
- **Different kinds of numbers share one grid.** Averages, totals and single-game records sit
  together.

## 2. Principles

1. **Compare like with like.** Everyone is compared on the same number of recent games. A figure
   that depends on the role is compared only within that role.
2. **Say what counts.** Every row shows its games, its record and its dates.
3. **Equal opportunity, not equal results.** Playing more does not raise anyone's place. Nobody's
   figures are adjusted, weighted or normalised. The one exception, at the owner's request (23 Nov
   2026): the multikill score holds a member's multikills against the average for the roles they
   played (section 4; champions too until 1 Dec 2026), because raw counts reward carries, volume and
   the roles that make the most multikills; the counts shown beside it are never adjusted.
4. **One plain figure per column.** No composite "impact" score, no hidden formula. The multikill
   score is one figure whose rule is stated and whose terms are on its row (the multikills and the
   role average; the board's ⓘ gives the formula), never an "impact" mix of unrelated figures.
5. **Two experiences, kept apart:** how players are doing lately (Recent performance), and what
   they have achieved (Records & achievements). Since 19 Nov 2026 they share one page, kept apart as its
   sections: Recent form leads as the page's lead card, the records and achievements follow under
   their own titles, and nothing is combined across them.

## 3. Recent performance (the page's first section)

### The window

- **A player's latest 20 eligible games from the last 60 days.**
- **An eligible game** is one of the supported 5v5 Summoner's Rift queues in the chosen mode (All
  games, or Ranked: Solo/Duo and Flex), at least 5 minutes long. Remakes are left out, as
  everywhere else in UNIIVERSE.
- **On a role board** only games played in that role count. The role is Riot's position for that
  game, not the player's preferred role.
- **It slides.** Each newly collected game enters and the oldest leaves. A game older than 60 days
  leaves even when no new game arrives, so the board ages with the calendar.
- **Missing figures.** A figure Riot did not provide for a game is left out of that figure only,
  never counted as zero. The figure then uses the latest 20 games that carry it, within the same
  60 days, and says how many it used.

### Status

| Games in the window | Status | On the board |
|---|---|---|
| 20 | Established | Ranked |
| 10–19 | Provisional | Not listed since 25 Nov 2026 (the owner's requirements: no provisional rows or "not enough" groups); kept in the model and the data audit, never above an established player |
| 0–9 | Not enough recent games | Not listed |

### Boards and figures

| Board | Ranked by | Also shown (each can be chosen to rank by) |
|---|---|---|
| Overall | Win rate | Record (W–L), games, last game |
| Top | Win rate | KDA, CS per minute, damage per minute |
| Jungle | Win rate | KDA, kill participation, vision per minute |
| Mid | Win rate | KDA, CS per minute, damage per minute |
| Bottom | Win rate | KDA, CS per minute, damage share |
| Support | Win rate | KDA, kill participation, vision per minute |

- **Overall** ranks only win rate, the one figure that means the same in every role.
- **KDA and kill participation** shift with role (supports and junglers collect assists), so they
  appear on role boards only.
- **How figures are formed:**
  - win rate: wins over the window's decided games;
  - KDA: (kills + assists) over deaths, from the window's totals (deaths of 0 count as 1, as Riot's
    own KDA does);
  - per-minute figures: the window's total over its total minutes, never an average of per-game
    rates;
  - shares: the window's total over the team's total in the same games.
- **Ties** share a place, written "2=". Places, ties and gaps use each figure as the page shows it
  (win rate in whole points, KDA to two decimals), so two figures that read the same always share a
  place.

### Uncertainty, in plain words

- **Twenty games is a short window.** One game moves a win rate by 5 points, and 65% against 55% is
  two games.
- **Gaps are shown in games or in the figure's own unit**, never as a bare rank. For example: "1 win
  behind Demo Mid", "0.40 KDA behind Demo Top". The gap is to the place directly above; when
  several players share it, all are named ("3 wins behind Demo Mid and Demo Top").
- **Recent form shows the gap short** ("1 win behind", "Next win: 3="). The full sentence, with the
  names, is read out by screen readers and is the row's tooltip on hover.
- **Shared places are joined.** A bracket in the place column joins the rows that share a place, and
  each reads "Tied for 4th".
- **No confidence interval** is drawn on the page, because a band most players cannot read is not
  honesty. The record (13–7) and the games stay visible on every row.

### What a player can do to climb

- **The window's next step is exact.** The next game replaces the oldest one in the window. Every
  established window has 20 games, so one win can at best draw level with the place above, and only
  when the window's oldest game was a loss. The page says so: the board shows "Next win: 3=" (the
  place that win would share), and the sentence "Win your next game to draw level with Demo Jungle"
  is spoken by screen readers and shown on hover. The sentence follows the viewer (PLAN §1.12,
  `viewerWords`): "your" on the viewer's own row only; on anyone else's, "Demo Mid draws level with
  Demo Jungle by winning their next game" (`drawLevelWords`, since 20 Nov 2026; before, every row said
  "your").
- **Otherwise** it shows the gap in wins to the place above. When the oldest game was a win, a win
  only keeps the gap, so the row says "1 win behind", not "win your next game".
- **These gaps assume the players above do not play in the meantime.** The page says this once,
  in the ⓘ in Recent form's title (a footnote under the board until 19 Nov 2026).

### Inactivity

- **Thirty days, on every board** (25 Nov 2026). A player is shown only while they have both a
  game the boards count (a supported Summoner's Rift queue, not a remake) within the last 30 days
  and a successful data update of one of their accounts within the same 30 days (the sync cursor,
  written on success only). A sync with no new game never makes a player active. It is a rule of
  what is shown, worked out from the page's time on every request, so a returning player is back
  with their next synced game; nothing is deleted, and the season's statistics stay season-based.
  Places are counted again among the players shown.
- **Sixty days.** Recent form's own window: a player needs 20 games in the last 60 days for a place.

### What this view does not do

- It has no season averages, no shrinkage towards a prior, no Elo-like rating and no
  cross-role ranking of role-dependent figures.
- **No shrinkage, because the window equalises samples.** Every established player has exactly 20
  games, so shrinking towards the team's mean would not change their order. It would only hide how
  provisional players are doing, and listing provisional players after established ones does that
  job openly (since 25 Nov 2026 by not listing them).

## 4. Records & achievements

Single games and achievements, clearly labelled. More games give more chances here, which is
expected of a record.

- **Season records** (this season, all supported games; each opens its game):
  - most kills;
  - most assists;
  - most damage per minute (games of 15 minutes or more);
  - most CS per minute (15 minutes or more);
  - most vision score per minute (15 minutes or more);
  - best KDA in a game with 10 or more takedowns;
  - longest win streak.

  Each record shows the role and champion it was set on.
- **Multikills this season** (since 23 Nov 2026; a rarest-first tally of triple, quadra and
  pentakills before): a ranking by the multikill score (the most-of-each tiles went on 25 Nov 2026:
  the table's columns show the counts).
  - **The score** (1 Dec 2026): 100 × (multikills + 20) ÷ (average + 20), rounded. The
    multikills count each once, at its largest (a pentakill is one multikill); the average is, over
    the games with counts, each game's champion in its stored position: its multikills per game
    among the other players in the members' games this season (allies and opponents, never a
    member, never a removed or erased player), pulled towards that role's rate (`ROLE_RATE`: Top
    0.448, Jungle 0.673, Mid 0.646, Bottom 0.960, Support 0.145, every position 0.574; measured by
    `multikill-audit` on 27 Nov 2026 from 21,799 games) by 25 pool games: (M + 25 × role rate) ÷
    (G + 25). A champion-position the pool has not seen is held to its role's rate; a game with no
    position to its champion over every position. Added up and rounded to one decimal before the
    score. 100 is as many multikills as an average player on the same champions and roles over as
    many games. How Riot's counters count is read from the stored games, nested assumed (the reading
    that never counts one twice) while they cannot tell; the board shows each multikill once.
    Champions and roles are adjusted for (the owner's decision of 1 Dec 2026: "fair across champions
    and roles, rather than simply rewarding total multikills"); queues are not, and the board says so.
  - **The rates, stored:** worked out once a day by the `integrity` job (one SUM and COUNT per
    position and champion over the players' counters) and kept as anonymous counts in one
    `app_settings` row; a page reads that row and never the other players' games, except once for a
    season with none stored; an erasure clears them. Where they cannot be read, each game is held to
    its role's rate and the board says so in plain words.
  - **Reliability:** the +20 on both sides (as if every member had made twenty multikills at their
    champions' and roles' average) pulls a short record toward 100: one more multikill moves a
    20-game mid about 3 points, a 300-game mid about 0.5; with equal skill a 20-game member tops a
    board of four 20-game and four 300-game members 64% of the time in the seeded simulation (no
    bias: 50%; held at 70% at most by a test). Each breakdown says how far luck alone moves that
    score ("about ±11").
  - **The trade-off:** a pentakill counts as one multikill, like a double, so the score rewards how
    often a player makes multikills; the 2×–5× columns keep every kind recognised. Holding each game
    to its champion finds the truly best member first 0.44 of the time against role only's 0.36 in
    the seeded simulation (K 25: docs/TEAM_LEADERBOARDS.md, "Choosing K"), and cuts the rank's bias
    towards high-multikill champions from −0.49 to −0.12; where the best multikillers really do pick
    high-multikill champions, it takes some of that away (0.52 against 0.59).
  - **Places:** 20 games with counts for a place; 10–19 provisional and fewer are not listed (25 Nov
    2026), the thresholds kept; places among the active players shown; equal shown scores share one.
  - **The table** (1 Dec 2026): place, player with the most-played role's icon (over the score's
    games), games, 2×, 3×, 4×, 5× (on every desktop window and a tablet: the owner's decision of 1
    Dec 2026), the multikills made, the average (its heading's tip: "the average for the same
    champions and roles, over as many games") and the Score; on a phone one line under the name
    ("280 games · 49 multikills · avg 42.3 · 1 penta"), the kinds in the breakdown and the Peek. How
    to read a score at its foot ("100 = the average · Scores within about 10 can swap on luck").
    Never called a percentage.
  - **One count everywhere:** the profiles show the same once-each counts as the board (round 3).
  - **The reason behind a score:** the Score is a button opening its four-line breakdown (the
    multikills by kind, the average for the same champions and roles with a line per position, the
    arithmetic giving the score, luck; docs/TEAM_LEADERBOARDS.md, "The Score breakdown"); the player
    Peek leads with its first three.
  - **Fairness:** reviewed on 25 Nov 2026 and reassessed on 27 Nov 2026 (twelve models in a seeded
    simulation and on the stored games: docs/TEAM_LEADERBOARDS.md, "Fairness evaluation, 27 Nov
    2026"); on 1 Dec 2026 the owner chose a score anyone can check, then fairness across champions
    and roles. The read-only `multikill-audit` job measures the role averages again, flags a role
    that drifts more than 5% or 2 standard errors and reports the stored champion rates' pool and
    age; new constants are the owner's to agree.
- **Champion milestones**, under their own "Milestones" heading ("Lifetime and milestones" until 19 Nov 2026):
  - games on one champion this season (25, 50, 100);
  - Riot mastery points on a champion (100,000, 500,000, 1,000,000).

  Mastery is all-time by Riot's definition, so it never mixes with season figures. The board shows the
  active players' most meaningful milestones, at most eight (the highest step first, each player's
  best before anyone's second), the rest on the profiles. The season records and milestones are the
  active players' own: a record held by a player away for 30 days moves while they are, and returns.

## 5. Navigation

- **One page** (two tabs until 19 Nov 2026): Recent performance, then Records & achievements.
- **Recent performance has one row of controls:**
  - a board (Overall, Top, Jungle, Mid, Bottom, Support);
  - a mode (All games, Ranked).

  No season or lineup choice is needed: the window is recent by definition, and the line under the
  title says which games count.
- **Records & achievements has one choice:** the season, current by default (in the season
  records' title row; Recent performance takes none).
- **The table shows** each player's place, figure, record and games, the window's dates, and the
  gap to the place above. Choosing another column ranks by it, and the choice is kept in the
  address.

## 6. Thresholds, from the team's own data

**Preliminary**, from production on 2 Nov 2026 (data-audit):
- 2,215 Summoner's Rift games in the last 90 days across members' linked accounts, about 740 a
  month.
- Most members' newest game is from the last three days. One last played on 1 Aug. One account
  last played on 27 Sep, but its owner plays on others. One member has no games.

**What that means for the window:**
- At about 80 games a month for an active member, 20 games is one to three weeks of play.
- 60 days keeps occasional players on the board and removes those who have stopped.
- 10 games for provisional status is half the window: enough to show a trend, but never enough to
  rank above a full window.

**Confirmation before the page switches:** `data-audit` → `leaderboardSamples` (added with this
change) reads the members' games exactly as the boards count them (one per match per player,
members only, read only) and reports, for All games and for Ranked:
- per board: established, provisional and not-enough members; members with 10 or more games (those
  a 10-game window would rank); the median days an established member's 20 games span; how many
  established members share a place; and their win rates as the page would show them, without
  labels (how far apart the places are, and how often a 20-game window ties);
- per member (anonymous labels, as elsewhere in the audit): eligible games in the last 60 days,
  overall and per role, not capped at 20;
- whether each board passes the acceptance below.

Acceptance:
- at least 5 established members overall;
- at least 3 established members on each role board.

If a role board falls short, its window becomes 10 games (one documented change, the same for every
role), because a board of one or two players is not a competition.

## 7. Validation in code

`src/domain/leaderboard-recent.ts` and its tests cover:
- the window (latest 20, 60 days, mode, role, remakes);
- statuses and their order (no provisional player above an established one);
- figures computed from totals;
- missing figures;
- ties;
- the "win your next game" calculation, and that the note says "draw level" only when one win
  does that;
- that the gap's parts (the short "Next win: 3=" and "1 win behind" on the board) always say what
  the sentence says: a part exactly when there is a note, the place of the players it names;
- that figures which read the same share a place;
- the audit's counts per board and mode, and that its read of the games matches the page's and
  copies nothing (`tests/db/leaderboard-samples.test.ts`);
- that playing more games never raises a player's place by itself;
- that a 10-game player at 80% does not outrank a 20-game player.

`src/domain/multikill-score.ts` and its tests cover the multikill score: the role averages and
their source; how Riot counts, read from the games; each multikill once; worked rows (a support's
49 multikills in 280 games above a mid's 192 in 310); a flex player held to each game's role; a
game with no position; the role average rounded first; the luck; places and ties; and a seeded
simulation (centred on 100 with the spread the breakdown quotes, a truly better member's score
rising toward its true ratio, 20-game members not topping equal boards out of proportion).
