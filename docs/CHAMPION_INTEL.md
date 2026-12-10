# Champions (formerly Champion Intel)

**Champions** is this page's name since the owner's request of 1 Dec 2026: "Rename "Champion Intel"
to "Champions"". Champion Intel (24 Nov to 1 Dec 2026) and Champion Lookup (23 to 24 Nov 2026) were
its earlier names; the address, `/lookup`, and the code's identifiers (`CHAMPION_INTEL`,
`src/components/champion-lookup/`, the `lookup-*` test ids, this file's name) did not change.

"Rework the existing Champion Lookup feature into a more complete but intentionally simple
competitive reference tool" (the owner's request of 24 Nov 2026, Release 17), refined on 25 Nov 2026
into "a premium, practical gameplay reference understood in seconds". Champions (then Champion
Intel) is Champion Lookup renamed and extended: one champion, or two compared on one aligned board, each with its
five abilities as rows on one grid of rank columns (cooldowns and costs per rank, the cooldowns at
that champion's own ability haste), the mechanics Riot's descriptions name as chips on each row,
Riot's whole description of each ability behind its row, the champion's facts and its base
statistics, all from Riot's Data Dragon; and the **builds and runes** players of every rank play on
it, from a global sample of public matches of the players on every region's ranked ladders, counted
together over the last three patches (the owner's requests of 30 Nov and 1 Dec 2026, below;
[GLOBAL_BUILDS.md](GLOBAL_BUILDS.md) is the data's design), never the team's own games. Nothing is guessed. A second-monitor reference during play. Champion Lookup (23 Nov 2026) replaced Matchup Intel
([MATCHUP_INTEL.md](MATCHUP_INTEL.md) says what was retired); `docs/CHAMPION_LOOKUP.md` is a pointer
here. Since 1 Dec 2026 it is a quick lookup of abilities and builds and runes only (the owner's
request: "I only want matchup intel to be a quick lookup for champs abilities and runes"): Matchup
Intel's early-lane band in Compare, its Lane control and its Matchup section were removed, and All
Champions no longer links here.

It is a destination of its own, for every signed-in account, still at `/lookup` (`CHAMPION_INTEL`
in `src/lib/nav.ts`: the sidebar, a tablet's top bar, the phone's bottom bar, the phone's bar held
sideways and the installed app's shortcuts, as "Champions": one name, shown whole until a bar has
room for its icon alone, as Resources is; until 1 Dec 2026 "Champion Intel", or "Intel" where a bar
had no room). The address did not change, so every link, bookmark and installed shortcut made for
Champion Lookup or Champion Intel still opens it. A profile's **Champion Stats** (the owner's
decision of 1 Dec 2026: "Rename the profile's Champions section to Champion Stats. Keep the main
Champions page named Champions.") is a different thing: one player's own games per champion, at
`/overview/champions` and `/players/[id]/champions`. It has that one name at every size, on a
phone's sections row too (until then it was "All Champions", and "Champions" on that row, read out
whole to tell it apart), so no screen holds two links named "Champions" (`PROFILE_SECTIONS`,
`ProfileTabs`; docs/MOBILE.md, "Sections of a page"). It is not **Matchups**, a player's own games
against a lane opponent, which live in a champion's window under Champion Stats
([MATCHUPS.md](MATCHUPS.md)).

## The page

The owner's request of 25 Nov 2026 ("feels too much like a technical data table; names clip;
hierarchy needs work") reshaped the page into one board (`lookup-view.tsx`, `champion-panel.tsx`,
`ability-list.tsx`):

- **Title row.** "Champions" ("Champion Intel" until 1 Dec 2026), and beside it what the numbers come from: "Riot Data Dragon
  16.22.1 · patch 26.22" (the first champion's record), "· offline copy" where it is the committed
  offline copy, and "· the game is on patch 26.23" (in the warning colour) where the stored abilities
  are older than the game's patch. At the row's end **Compare** (one champion) or **Swap** (two), in
  the toolbar button's look.
- **The board**, one surface (no box inside it). One champion's column (`ChampionPanel`, a
  `<section data-testid="lookup-panel">`):
  - **Header**: the portrait (48px), the **name** (text-xl, the primary colour; it opens the window
    of every champion to change it: a chevron says so, "Ahri: change champion" is read out), Riot's
    title under it (secondary), the champion's **facts** (below), and its **Ability haste** field
    with the rule in its ⓘ. The champion's splash art, faint (15%), fades in from the header's right
    (decoration only, approved on 24 Nov 2026, dimmer since 25 Nov). The name is never cut,
    abbreviated or broken: the name block takes the width the name needs (`flex-none`), so it stays
    on one line at every desktop width ("Nunu & Willump", "Aurelion Sol", "Renata Glasc"), and wraps
    between words only where the header itself is narrower than the name (a phone at a large text
    size, where the portrait moves above it). Words break inside only where one word is wider than
    the whole line (`break-words`, never `overflow-wrap: anywhere`, never `truncate` or a line clamp).
  - **Facts**, once, as label and value pairs: "Attack range 550 · Resource Mana · Classes Mage ·
    Assassin" (sentence-case labels in the secondary colour, values in the primary; Data Dragon's
    `stats.attackrange`, `partype`, `tags`). No "melee" or "ranged" word (no such field; Jayce's,
    Nidalee's and Gnar's base ranges are their melee forms').
  - **Abilities**: their heading ("Abilities" with the ⓘ for what Riot's data holds, and over the rank
    columns "Cooldown (s)" and each rank's number), then the five rows (below).
  - **Beside the abilities** where the board is 64rem wide (a desktop; 24rem from 76rem): the
    **base statistics**, open. Narrower (a tablet, a phone), after the abilities, folded.
  - **Builds and runes** across the board's whole width, under the abilities and the statistics
    (below), so their rows have the room to sit side by side and the page stays on one screen.
- **Width.** One champion: `--content-max` (80rem). Two: `--content-wide` (100rem). Centred in the
  room beside the sidebar, open or folded, like every page.
- **Loading.** A champion chosen is built on the server: until it arrives its column shows the new
  champion's name and portrait with a spinner, is dimmed and out of reach (`inert`), and a status line
  says "Loading Jinx…"; the other column stays as it is. The route's `loading.tsx` takes the board's
  shape.
- **What is gone** (25 Nov 2026): the "PASSIVE/Q/W/E/R" label before every name and the 10px key on
  the icon (one key tile now), the grouped key mechanics block (the chips replace it, a duplicate),
  the "Named in it" list in an opened row (the chips again), attack range among the statistics (the
  facts say it), the two lines under the panels (now the two ⓘ), "Base" under a haste field at 0, the
  phone's switcher of two champions, and the uppercase tracked labels ("HASTE", "ATTACK RANGE",
  "CROWD CONTROL", "COOLDOWN, S", "RECENT").

## One screen on a desktop

The owner's requirement of 28 Nov 2026 (the one-screen rule, platform-wide: docs/RESPONSIVE.md,
"One-screen desktop pages"): on a desktop window (the platform's gate: a fine pointer, from 80rem
wide, at least 41rem tall) Champions is one screen. No document scroll, nothing scrolling inside,
nothing clipped, no text under 12px; a shorter window shows fewer rows, never smaller text. It
reverses, on a desktop window only, the 25 Nov 2026 rule that "opening a row grows the page".
Phones, tablets, touch screens, short or narrow windows and a larger text size keep the page below
as it always was: every part stacked, the rows folding open in place.

- **The board's sections** (`intel-sections.tsx`). Under the champions' headers (portrait, name,
  facts, haste, ✕; Swap and Compare stay in the title row) one switch in the board's heading, a
  segmented control of links: **Abilities** and **Builds and runes** (wherever the game's current
  patch is known: every champion has a builds section, with its builds or the one line that says why
  there are none). One section at a time fills what the headers leave. The section is in the address
  (`section=builds`; the first has none), each switch an entry of its own, so Back returns to the
  section before and Forward again; a link and a reload open it. Without builds there is nothing to
  switch, and no switch. Matchup Intel's **Matchup** section (Compare with a lane, 27 Nov 2026) was
  removed on 1 Dec 2026 (the owner's request; [MATCHUP_INTEL.md](MATCHUP_INTEL.md)): an old link's
  `section=matchup` reads as Abilities and the address drops it.
- **Abilities.** Each row is a button (the same summary: key, icon, name, chips, range, the rank grid
  and the cost). One champion: the row's details (why a cooldown has no number, Riot's whole
  description with the chips' words marked, where the range comes from, what changed) show in the
  **pane**, the column beside the rows that otherwise holds the base statistics (24rem, 20rem below a
  64rem panel); the row is marked (an accent edge, `aria-expanded`), the same row again or the pane's ✕
  or Escape bring the statistics back, the focus on the row. Compare: the row opens **Compare's band**
  in the rows' place, the slot for both champions side by side, each column under its champion (the
  row's figures, then its details), level as the aligned board's opened row was; its controls take the
  section switch's end (All abilities, P to R, Base stats: both statistics tables side by side, their
  rows level); All abilities or Escape go back, the focus on the row the band showed last. Compare's
  base statistics open from a **Base stats** way at the section switch's end (beside the pager), so no
  fold row under the five rows takes their room (at 1366 × 768 with the sidebar open it pushed R to a
  second page); their fold is the flow's.
- **The rows in pages** where the five do not fit the frame (usePagedRows, the cumulative measure:
  rows of several heights): a short window, Compare's long rows (Teemo and Jayce), a haste's base
  line. The range and the pager at the section switch's end ("1–3 of 5 ‹ 1 2 ›"), PageUp and PageDown
  between pages, both columns on the same page. At the owner's eight configurations the five rows
  are one page for most champions; at 1366 × 657 with the sidebar open Compare shows three or four.
- **Builds and runes**: one champion's section under the switch, its parts in two columns; Compare's
  two side by side, level part by part (the board's twelve rows), Summoner's Rift's parts a group at a
  time (Runes, Early items, Full build: the switch at the heading's end), so both fit the window.
- **The window of every champion** is wide and of a fixed height (DetailModal `wide`), its grid in
  pages of the complete rows of portraits that fit under the search and the Recent row (as many
  columns as its width draws), the range and the pager in its footer: its body never scrolls. The
  pages are cut once over every row by its own height (usePagedRows' cumulative mode: a name on two
  lines makes a taller row), each page drawing its own rows; the region counts champions, its
  `data-starts` the rows' starts times the columns (integration of 28 Nov 2026). The
  arrows cross pages (the focus follows), PageUp and PageDown turn a page, Home and End go to the first
  and the last champion, ↑ from the first row to the search, and a search shows its first page.
- **Measured** (28 Nov 2026, the demo build; `e2e/one-screen.spec.ts` holds each at the eight
  configurations and 1366 × 657 with CI's wider text): one champion, Udyr at 40 haste, Thresh's builds
  (support, the bot lane, Garen's Arena, Jinx's ARAM), Compare (Ahri and Jinx; Teemo and Jayce at 40 haste),
  Compare's builds (Thresh and Leona in each of the three groups, Garen and Jinx in Arena, Jinx and Garen
  in ARAM) and the window fit everywhere (Matchup's row, Ahri and Zed in Mid with the longest notes, went
  with the section on 1 Dec 2026). The
  longest description in the game, Aurelion Sol's R (617 characters, with its two-abilities line),
  ends 49px above the frame's foot in the pane and 37px in Compare's band at 1366 × 657 with the
  sidebar open (it ran 87 and 54px past before the pane widened to 24rem and the band's text took its
  column's width).
- **Before the page's code runs** the server's HTML already has the workspace's shape (the section
  from the address; the CSS gate decides); the band moves into the board once the page knows its
  posture, and the rows become buttons then (until then a click opens the fold in place).

## Abilities

Each ability is one row and one fold (the shared `Fold`, `variant="row"`: a native `<details>`, so it
opens with Enter or Space, by find-in-page, and before the page's code runs).

- **Folded** (the quick reference), one grid of rank columns for the five rows:
  - the slot's **key tile** (P, Q, W, E, R; `SlotKey`, 28px, the primary colour) beside the icon (36px;
    the key as a plain tile where the icon is missing or fails); a screen reader hears "Q: Orb of
    Deception" (the slot name is in the heading, the tile is drawn);
  - the ability's **name** (text-md semibold, the primary colour) and the **chips** of what Riot's
    description names (below), crowd control first, then its **range** where the review of what
    Riot's number measures is current ("Range 970", "Global": small and secondary, in the same flow,
    under the chips where the row has no room, never a grid line of its own; "Ranges", below), then
    "Changed since 26.22" where it is known;
  - the **cooldown at every rank** in aligned rank columns (tabular figures, the primary colour,
    semibold): at a haste above 0 the cooldown at that haste is *the* cooldown, and the base sits
    under each value, smaller and secondary, labelled "base"; at 0 the base alone;
  - the **cost at every rank** on the same grid (secondary), labelled with the champion's resource
    ("Mana", "Energy"), or Riot's words ("No cost", "Generates 1 Ferocity");
  - where Riot's data gives no cooldown that passed the guard, why not, in words, across the grid
    ("Two abilities share this slot in Riot's data · no haste applied"); a **passive**, whose cooldown
    Data Dragon never gives, has a quiet "—" in its first rank column instead of the sentence on
    every passive, its words ("No cooldown in Riot's data") for a screen reader and its why in the
    abilities' ⓘ.
  The fold's chevron at the row's end.
- **Opened**: Riot's whole description (the primary colour), the words behind each chip marked in it
  (an accent underline); why a cooldown has no number, in full ("Riot's data doesn't say which one its
  cooldown is. Riot lists 10 / 9 / 8 / 7 / 6 s for the slot."); where the range comes from and who
  decided what it measures, or why it waits for a review ("Ranges", below); and, where the sync knows it, what Riot
  changed in the last patch ("Riot changed this ability's text and cooldowns since patch 26.22. The
  numbers shown are the current ones."). A row opened grows the page; nothing scrolls inside it. On a
  desktop window it opens beside the rows or in their place instead ("One screen on a desktop").
- **Layout.** The rank grid is a 3rem label column and one 3.25rem column per rank (4rem on a wide
  row), as many as the champion's abilities have at most (`rankColumns` in
  `src/domain/champion-lookup/board.ts`: five, six for Udyr's and Jayce's basic abilities), the
  same in every row of that champion and in the heading, so rank n always sits in the same place.
  Each row measures itself (`@container/cell`) and takes one of three forms, the same in every row
  of a column:
  - **wide** (a desktop): the grid at the row's top right, the name and chips beside it and, where
    long, under it (the grid floats), so a long name or many chips use the row's whole width;
  - **stacked** (a narrower column): the name and chips, the grid under them at the right;
  - **line** (a phone, a narrow Compare column): one line per kind, "13 / 12 / 11 / 10 / 9 s", "base
    16 / 15 / 14 / 13 / 12 s", "Mana 60 / 65 / 70 / 75 / 80", wrapping between ranks only, each "/" ending the line it follows (a
    no-break space before it), so no line starts with "/", and the "s" held to the last value (until
    the review of 25 Nov 2026 a 390px phone's Compare drew "13 / 12 / 11 / 10" then "/ 9 s"); a Compare
    column under 11rem leaves the icon out (the slot's key is in the board's own column) and under
    15rem sets the name and the cooldown a size smaller (text-sm), so a long word keeps its line; one
    champion's row under 14rem (a small phone at a large text size), and a stacked Compare column's,
    puts the name and values under the key and the icon.
- **Descriptions** are Riot's own words from Data Dragon, their markup removed (`cleanDescription`);
  since rules format 4 they are kept whole, up to 1,000 characters (none at 16.22.1 is longer; 8 were
  cut at 400 before, Aurelion Sol's R the longest). A description whose placeholders stood for numbers
  is dropped rather than shown half-filled, and the row says "Riot's description isn't shown: it
  relies on numbers Riot's data leaves out" (none at 16.22.1).
- **The tooltip is never shown.** Riot's tooltips hold the numbers (damage, durations), but as
  placeholders Data Dragon leaves unfilled: at 16.22.1 only 10 of the 692 tooltips have every
  placeholder filled by the ability's own Data Dragon values, and that counts `effectBurn`, which is
  stale for many abilities. Too few to show, and a partly filled one would present a guess, so damage
  values, scaling and durations are not on the page (the abilities' ⓘ says so). The only third-party
  source that holds them in a machine-readable form, CommunityDragon's copy of the game files, is
  permitted by RIOT_COMPLIANCE.md for rank crests and role icons (and, pending the owner's step 5 in
  GLOBAL_BUILDS.md, Arena's augment names read by the builds' collector); using it for numbers is an
  owner decision, not taken here. The wiki's terms forbid automated use.
- **Per-ability ranges** are shown only where a committed review says what Riot's number measures
  and Riot's data is still what was reviewed (the owner's decision D3 of 26 Nov 2026; "Ranges",
  below). The champion's attack range is in its facts, once.

## Cost

`src/domain/champion-lookup/cost.ts`. Each spell has a `cost` array and Riot's own resource line,
the words the game writes under an ability's name, with placeholders: "{{ cost }}
{{ abilityresourcename }}" (556 of 692 spells at 16.22.1), "No Cost" (93), "{{ healthcost }} Health"…
The cost array is the value of "{{ cost }}", the champion's resource the value of
"{{ abilityresourcename }}", so a cost is shown only where every placeholder of Riot's line is filled
from the ability's own data:

1. "No Cost": **No cost**, Riot's words.
2. The line above (or "{{ cost }} Mana"), a Mana or Energy champion, one number per rank: the cost per
   rank, "55 / 65 / 75 / 85 / 95 Mana", "30 Mana" where every rank is the same. Every rank 0 is a
   placeholder, never "free": nothing is shown (Aphelios's E, Kindred's E, Samira's R, Sivir's E,
   Tahm Kench's E at 16.22.1).
3. A line with no placeholder: Riot's words as they are ("Generates 1 Ferocity", "Requires 100 Dragon
   Fury", "1 Seed").
4. Anything else (a health cost, a cost per second, a placeholder Data Dragon does not fill): nothing.

At 16.22.1: 552 per rank, 93 no cost, 5 in Riot's words, 42 nothing (`cost.test.ts`).

## Ranges

`src/domain/champion-lookup/range.ts` (the rule), `src/server/riot/static/ability-ranges.reviewed.json`
(the reviewed table), `scripts/static/review-ability-ranges.mjs` (the drafting and checking script).
The owner's decision D3 (26 Nov 2026): "Include ability ranges where they can be reliably sourced,
reviewed and maintained across patches. Do not invent or estimate unavailable values."

**Why a review.** Data Dragon gives every spell a `range`, one number per rank (all 692 at 16.22.1;
the passive has none), the number the game's range indicator draws. The number has no type: a cast
range, a skillshot's length, a dash, a radius around the champion (Garen's E, 325, is his spin), an
attack modifier (Kog'Maw's W, 530), the engine's "unlimited" (25000 on 32 spells, about 7 of them
global) or a placeholder (0, 1, 20, 40; 81 spells hold a number of 50 or less, or 10,000 or more),
and nothing in Riot's data says which. Riot's text names a range for one ability of 692 (Twisted
Fate's R, through a placeholder). A one-off research comparison with the game's files (41
champions, CommunityDragon's copy; a measurement, never a source) found Data Dragon's number is the
game's indicator value or cast range for 155 of 164 spells: current, not hand-kept, though it differs
from the mechanical cast range by 10 to 100 units for about 17% of real reaches (Morgana's Q 1,250
against 1,300). Taken as given, 26% of the numbers that are not placeholders mislead as a reach (a
hand classification of that sample). So a number is shown only where a review says what it measures.

**The rule** (`rangeDisplay`). A spell's range is shown only when:
1. its stored record carries Data Dragon's `range` (rules format 5; Q, W, E or R);
2. the table has a row for its champion and slot with the same Data Dragon spell id, the same range
   array element for element, and the same text hash (Riot's description and tooltip, `textHash`);
3. the row's kind is `reach` and the numbers pass validation (one per rank, each above 50 and below
   10,000, never smaller at a higher rank, not a slot of two abilities: " / " or " | " in its name),
   or `global` and Riot's number is 5,000 or more.

Then "Range 970" (one number where every rank has the same), "Range 2,000 / 2,500 / 3,000" (per rank
where they differ, through `formatCount`), or "Global". A row of kind `self` (cast on the champion)
shows nothing (the owner's decision, Release 19), as do `none` (the number is not the reach), no row,
the passive and a record from before format 5. When the key no longer matches (Riot changed the spell
id, its range or its text), the range is hidden and the opened row says "Range not shown: Riot changed
this ability after patch 26.23, when its range was last checked." Nothing is estimated, carried over
or rounded: the number shown is always Data Dragon's current one, which is then the reviewed one, and
no number from the table is ever shown on its own. A mid-patch hotfix Data Dragon does not publish is
not reflected until the next version, as with cooldowns.

**On the page.** Folded, a short item after the chips (text-xs, the secondary colour, tabular
figures), in the name-and-chips flow, spaced like a chip: on the name's line where there is room,
under the chips where there is none, never a grid line or column of its own, so the measured
one-screen fits hold ("Fit and measurements"); a per-rank range wraps between values only, each "/"
with the value before it, and a screen reader hears "Range 970 units". The row is marked
`data-range-status` "shown", "self", "changed" or "none" (the tests and the Production check read
it). Opened, one line: "Range from Riot's data, in game units. Classified by fixed rules from Riot's
text on patch 26.23, not by a person." for an automated draft ("Reviewed against Riot's text by an
automated review on patch 26.23, not by a person." for an automated review, "Reviewed by the team on
patch 26.23." for the owner's), or the line above when it waits for a review; nothing for a row
without a range. The abilities' ⓘ: "Mechanics come from Riot's descriptions; ranges only where checked
against Riot's text. Riot's data has no damage values or scaling, and no cooldown for passives (—)."
In Compare each column shows its own, with no difference, colour or comparing word. Never
"estimated", "about", "approximately", "accurate" or "verified" (`words.test.ts`).

**The table.** One row per reviewed spell, one per line, by champion and slot: champion, slot, Data
Dragon's spell id, `kind` (`reach`, `global`, `self`, or `none` with `why`: `placeholder`,
`two-forms`, `not-the-reach`, `scales-in-game`, `several-abilities`), Data Dragon's range array as
reviewed (written out so a reviewer reads it against Riot's file, and compared element for element:
no separate hash is needed), the text hash, the Data Dragon `version` reviewed at, the date, the
`reviewer` by role (`automated draft`, `automated review` or `owner`; never a name, the repository is
public) and, for a draft, the `rule` that decided. A row applies at any version where its key still
matches: the rows drafted at 16.23.1 match 16.22.1 (the browser tests' pin) row for row. It is read on
the server only (`src/server/riot/static/ability-ranges.ts`, joined in
`src/server/champion-lookup/view.ts`; `client-imports.test.ts` keeps `src/server` out of browser
code): the browser gets each ability's computed range. It changes through pull requests, so git
history is the review log. A committed file rather than a database table: no migration, no grants,
reviewable as a diff, held to the offline fixture in CI.

**The drafting rules** (`draftRange`, fixed, no champion named; each spell's draft with its
evidence, Riot's description and tooltip with the markup taken out, from `--draft`):
- `none`, high confidence: not one number per rank, two abilities in the slot, a number of 50 or
  less, a range smaller at a higher rank;
- `global`, high: every rank 10,000 or more and Riot's text says the whole map ("regardless of
  distance", "anywhere on the map", "across the map", "all enemy champions"…); 10,000 or more
  without those words is `none`, medium (a map-wide projectile the words miss is left to a
  reviewer);
- `reach`, high: Riot's description or tooltip aims the ability in its first sentence (thrown,
  fired, launched; the champion dashes, leaps or blinks; cast at a target, a location or in a
  direction), or the tooltip says "the first enemy hit", and nothing anywhere in Riot's text casts
  doubt: no radius or change to attacks ("nearby", "around him", "next attack", "attack range",
  "gains", "empowered"…), no parts or modes ("Passive:", "Recast:", "instead", "at 2 stacks"), no
  charge or hold, no words about range or distance, not the whole map, not equal to the champion's
  attack range (Tristana's E grows with it in a game), not a projectile shorter than the champion's
  attack range (Xayah's Q, 400: its cast field, not the daggers' flight), and between 100 and 5,000;
- `self`, high: the description's first sentence is about the champion itself (its next attack, a
  toggle, a passive, an area around it) and Riot's text has no sign of aim at all;
- anything else is medium or low confidence, "needs a reviewer", and the script never writes it.

Measured on Data Dragon 16.23.1 against the hand classification of 41 champions (164 spells) made
for the design: the high-confidence reaches were right 33 of 33 (finding 33 of the sample's 106 real
reaches) and the globals 6 of 6; the other high-confidence rows show nothing either way. The table
first held the rules' high-confidence drafts only (165 rows: 89 reaches, 7 Global, 2 self, 67 none).

**The review** (27 Nov 2026, Data Dragon 16.23.1; every row is now `automated review`). Every one of
the 692 spells was classified by two independent automated reviewers from the same evidence as the
drafts, without the draft (the brief: `scripts/static/range-review-brief.md`). They agreed with each
other on 641 and with the draft on 353. The verdicts are combined by fixed rules (in the brief):
- both reviewers give the drafting rules' kind: that kind (353);
- both say `self`, or both `none`: so (112; nothing is shown either way);
- both say `reach` or `global` where the rules did not (103): two adjudicators, a verifier and a
  skeptic, judge each from the same evidence; written so only when both confirm it (99; Bard's E,
  Illaoi's E, Syndra's R and Zoe's E were not);
- anything else, a reviewer unsure or the two split: `none`, why `unconfirmed`, never shown, and
  `--write` never drafts it again (124, with the 4 above).

The review is stricter than the drafts about the number itself: a reviewer who recalled a different
in-game reach (Ezreal's Q, 1,150 in Data Dragon against the 1,200 often cited; Caitlyn's Q, Thresh's
Q, Morgana's Q) made it `unconfirmed`, so where Data Dragon's indicator value and the mechanical
range are known to differ, nothing is shown rather than a number a player may read as wrong. It also
took back two high-confidence drafts that were wrong (Kled's Q, two forms; Ziggs's Q, whose bomb
bounces past Data Dragon's 850). The table holds 692 rows: **269 reaches and 11 Global shown**, 181
cast on the champion, 231 not the reach (128 of them `unconfirmed`); at 16.22.1 (the browser tests'
pin) the same, but Mel's W, which Riot changed at 16.23.1 (a self row). The owner may confirm or
change any row (reviewer `owner`), and spot-check rows on the page ("For the owner").

**Each patch** (after the version-check reads a new version; part of the patch-day procedure):
1. `node scripts/static/review-ability-ranges.mjs --version <new> --check` (or `--from
   championFull.json`; `--was <previous championFull.json>` adds Riot's old and new text): the rows
   Riot changed (spell id, range, text), rows whose spell is gone, and the count of spells with no
   row; exit 1 when a row no longer matches. Admin → Data & Integrations shows the same as a count,
   and how many of those abilities showed a range the page now hides (a changed ability reviewed as
   cast on the champion or not the reach showed nothing either way): "Riot changed 3 reviewed
   abilities since their review: review them again. 2 of their ranges are hidden until then."
2. Review each changed row against Riot's new text, as the first review did (`--draft out.json`
   writes every spell's draft and evidence; the changed rows go to two independent reviewers with
   `scripts/static/range-review-brief.md`, the draft taken out, and the verdicts are combined by its
   rules); `--write` keeps the matching rows, keeps a confirmed row that no longer matches (hidden
   until reviewed again), redrafts a stale automated draft from the fixed rules, and adds the new
   high-confidence drafts. It never deletes a reviewed row: one whose spell is not in the file (a
   partial or older file, or a spell Riot removed) stays, counted as `keptGone`, and the check it
   runs after writing lists it as gone (exit 1); delete such a row by hand only once Riot has removed
   the spell. A reviewed row gets the new version, date and reviewer.
3. Open a pull request; the table is in `src/`, so it deploys (batch it with other merges). Until
   then only the changed rows' ranges are hidden; every other range stays.

Measured churn (the design's drift measurements): rows whose key moves, 0 at 16.22.1 → 16.23.1 for
the committed table, about 7 a patch averaged over 2026 (155 spells over 21 patches, 139 of them a
tooltip change only); a rework moves 4 at once, spell ids included (Shyvana's, Skarner's), which the
key catches. Without a re-review coverage erodes by about 1% of spells a patch, which the counts make
visible.

**Counts.** The version-check job counts the table against the stored abilities once per version,
and again after a deploy that changes the table (`RANGE_TABLE_HASH`): ranges shown, "Global", cast
on the champion, not the reach, reviewed abilities Riot changed since their review (`changedSinceReview`,
each to review again) and of those the ones that showed a range, now hidden until reviewed again
(`hiddenSinceReview`: reviewed as a reach or Global), not reviewed, and stored before rules format 5.
It stores them in `app_settings` "ability_range_review" (a few hundred bytes; counts stored before
`hiddenSinceReview` existed are counted again), logs one line ("Ability ranges 16.23.1: 269 shown, 11
global, 181 cast on the champion (not shown), 231 not the reach; 0 changed since their review (0
ranges hidden until reviewed again); 0 not reviewed (692 rows).") and adds them to its summary
(`abilityRanges`): counts only, no champion named. An ordinary run reads only the stored counts.
Admin → Data & Integrations shows them under "Riot's static data between patches".

**Sources.** Data Dragon only, for the number and the text. No wiki: its values are often the
mechanical cast range and would contradict the number shown for about 17% of reaches, and its terms
forbid automated use. No CommunityDragon: RIOT_COMPLIANCE.md permits it for rank crests and role
icons only; it was read once to measure Data Dragon (above), and never by a job, a test or the table.

## Cooldowns

From Riot's Data Dragon alone (`src/domain/champion-lookup/cooldown.ts`, `ddragonCooldownDisplay`;
the rules were Matchup Intel's and carry over unchanged). Data Dragon gives one cooldown array per
ability slot. It is right for most abilities and misleading for some, so it is shown as the cooldown
only when it passes the guard; otherwise the row says why there is no number, in words, and no number
is made up. The rules, in order:

1. **The passive**: Data Dragon has no passive cooldown field, so "No cooldown in Riot's data", never
   "no cooldown". The opened row does not repeat it (it said "Riot's data gives passives no cooldown."
   until the Release 17 review).
2. **The exception list** (`NOT_THE_COOLDOWN`), each pinned to the array that was checked: Rengar's Q,
   W and E (0.25 s, reported to Riot as wrong); Corki's R, Teemo's R, Gangplank's E and Taric's Q
   (charges: "Charges: recharge not in Riot's data"); Aphelios's Q ("Several abilities share this slot
   in Riot's data"); Zoe's W ("This slot casts spells picked up in a game").
3. **Charges** (`maxammo` above 0): "Charges: recharge not in Riot's data", with "Riot's number is the
   wait between casts, not the time to regain a charge." Neither a number nor a count is shown.
4. **A value that is not a number of seconds**: "Riot's cooldown data can't be read".
5. **Two abilities in one slot** (a name with " / "): the two forms of a champion who transforms
   (Jayce, Nidalee, Elise, Gnar, Rek'Sai) or the two parts of an ability cast again (Lee Sin, Ambessa's
   Q): "Two abilities share this slot in Riot's data", Riot's array said as Riot's for the slot,
   never hasted.
6. **An empty or all-zero array**: "No cooldown number in Riot's data".
7. **Not one number per rank**: "Riot's data doesn't give one number per rank".
8. **Everything else**: Riot's array, one number per rank.

At Data Dragon 16.22.1 (173 champions, 865 abilities): 623 with a cooldown per rank; 173 passives;
26 slots of two abilities; 22 with charges; 16 with no number; Rengar's three; Aphelios's Q; Zoe's W.
Screen readers hear "Rank 1: 8 seconds" for each rank.

## Haste

`src/domain/champion-lookup/haste.ts`. Riot's published rule (patch 10.23, 2020): **cooldown = base ×
100 / (100 + ability haste)**, to two decimals (5.83 s, 116.67 s): the precision this page has
documented and tested since it first applied a haste, kept at the Release 17 review, which noted
"116.67 / 100 / 83.33 s". Each champion has its own **haste field** in its
header (`haste-field.tsx`; the quick values and Other of Champion Lookup were removed at the owner's
request): "Ability haste" (sentence case, said once per champion) and a compact field, 0 by default,
that changes the cooldowns as it is typed in; the rule in the ⓘ beside it, two short sentences
("Cooldowns at a haste use Riot's rule: base × 100 / (100 + haste), only where Riot's data gives
one. Ultimate haste isn't counted.", `HASTE_RULE_WORDS`; `words.test.ts` holds every ⓘ of the page
to 25 words in at most two sentences); at a haste above 0, "16.7% shorter" after it (one
champion; in Compare it is said to a screen reader only, the base line under each value saying it).
At 0 nothing more (the "Base" under the field was noise and went on 25 Nov 2026).

- **Validation** (`readHasteField`): the field takes a whole number from 0 to 300 written in digits;
  spaces around it are ignored (" 7 " is 7, "045" is 45) and an empty field is 0. More than 300 is
  held to 300 ("Held to 300"). Anything else is **not taken**: a number with a point ("12.5", "Whole
  numbers only") and anything that is not digits alone ("-20", "+5", "1e3", "4a5x", a pasted "20
  haste": "Digits only") leave the cooldowns at the haste already in use, so no number the reader
  did not type is applied. The text stays as typed while the field is in use; whenever it is held or
  not taken, the note says so and the field is `aria-invalid` until the next edit. On leaving the
  field it shows the haste in use. The field selects its value when focused, so typing replaces it.
  Until the Release 17 review, letters were dropped as typed and a minus took 0, so "-20" typed key
  by key read "020" and took 20, and "1e3" took 13.
- A numeric keypad (`inputmode="numeric"`), "Ability haste: ability haste for Ahri, a whole number from 0 to
  300" read out, its note announced (`aria-live`), 44px tall with 16px text on touch screens and
  phones, 32px with a mouse.
- **The rule is applied only to a cooldown that passed the guard** (`cooldownAtHaste` returns nothing
  for any other): every row that says why it has no number adds "· no haste applied" above 0 (a
  passive's dash needs no such words).
  Ultimate haste is not counted. Never a timer, a countdown or "ready at".

Examples at 16.22.1: Ahri's Q, 7 s at every rank, is 5.83 s at 20 haste and 3.5 s at 100; Darius's R,
120 / 100 / 80 s, is 75 / 62.5 / 50 s at 60; Teemo's R says "Charges: recharge not in Riot's data · no
haste applied".

## Mechanics (the rows' chips)

`src/domain/champion-lookup/mechanics.ts`, `mechanicChips` in `board.ts`. Each ability's row carries
chips for the kinds of mechanic Riot's description of it names, crowd control first (in the warning
tone: the one group a player reacts to), then mobility, damage (said "Magic damage", "Physical
damage", "True damage"), sustain, defence and how it is cast (neutral chips). The word is the chip,
never the colour alone; no duration, no number, no judgement. Opened, the row's description marks the
words each chip comes from. Where the descriptions name none, the row has no chips. The abilities' ⓘ
says where they come from ("Mechanics come from Riot's descriptions; ranges only where checked
against Riot's text. Riot's data has no damage values or scaling, and no cooldown for passives (—).",
`DATA_LIMIT_WORDS`; until 27 Nov 2026 "Mechanics are named from the words of Riot's descriptions.").
The
grouped block under the header (each kind with the keys of its abilities) was removed on 25 Nov 2026:
it repeated the chips.

The kinds: crowd control (stun, root, knock up, knock back, pull, slow, silence, fear, charm, taunt,
suppression, ground, polymorph, sleep, blind, disarm), mobility (dash, leap, blink, move speed),
damage (physical, magic, true), sustain (heal, life steal), defence (shield, spell shield,
untargetable, invulnerable, damage reduction, crowd control immunity, cleanse, stealth) and casting
(recast, cooldown reset, toggle, form swap).

**The rules.** Fixed word patterns on each ability's stored description (`MECHANIC_RULES`), one fact
per kind and ability, each with Riot's sentence and the position of the words matched. The
exceptions the whole roster showed are rules too: an effect someone is freed from or immune to
("immune to all slowing effects", "removing all crowd control effects") is not that effect; nor its
trigger ("charges his roar by stunning"); nor crowd control on minions only ("fearing nearby enemy
minions"), on the champion itself ("roots herself", "knocks Caitlyn back"), or a state another effect
caused ("a stunned enemy"); "pulls back her orb" pulls no one; healing someone loses ("reduces their
self healing") is not a heal; "his shield" is an object, not a shield; damage a champion takes less of
("reducing incoming physical and magical damage") is not a damage type it deals. Charges come from
Riot's data (the guard), never from the word "charges" (Vi "charges forward"). Twenty-three matches
the sentence shows are not the effect are listed in `NOT_THE_MECHANIC` with why ("Taste Their Fear" is
Kha'Zix's passive's name; "Kalista teleports the Oathsworn ally": the ally moves), each pinned to the
hash of Riot's text, so the rules judge it again once Riot changes the text. The tooltip is not read.

**Measured** at 16.22.1 (`mechanics.test.ts`): 1,015 facts on 647 of the 865 abilities, at least one
for every champion (1.17 chips a row on average, at most 6). Against the facts Matchup Intel's review
recorded from the same descriptions (19 Nov 2026, automated reviewers, retired with it, not revived
and not committed again): of the 673 facts it drew from descriptions in the kinds both name, the
rules find 659 (98%); of the rules' matches in those kinds, 42 are not in the review, every one read
and judged supported by Riot's sentence (most are another kind of movement: the review called
Malphite's R a dash, the rules a leap). The damage types and move speed are new kinds.

## Base statistics

`src/domain/champion-lookup/stats.ts`, `base-stats.tsx`. One small table, "Base stats": each
statistic, its value at "Level 1" (primary) and its growth "Per level" (secondary), Riot's numbers:
health, health regen per 5 s, mana or energy and its regen (only for a Mana or Energy champion: other
resources' `mp` is no pool, Viego's is 10000), attack damage, attack speed (its growth a percentage of
the base), armor, magic resist and move speed. Attack range is not listed: the champion's facts say
it once (`listedStats`). A growth above 0 only: attack damage growth is 0 for all 173 champions at
16.22.1, which no champion has in the game, a placeholder, so no growth is shown; a growth of 0
elsewhere (Thresh's armour, an energy pool) shows none, never "+0". No value at a later level is
computed. Critical strike is 0 for every champion and not listed. The ⓘ: "Riot's numbers at level 1
and per level; attack speed grows by a share of its base." and, where it applies, "Attack damage has
no growth in Riot's data." (`statsTipWords`); "Changed since 26.22" beside the heading where Riot
changed them. Open beside the abilities on a desktop; a fold after them narrower; in Compare one fold
per column on the same rows (`columnStats`, `board.ts`: a statistic only one champion has, mana
beside Garen's none, gets "—" in the other's), the two opening and closing together. A champion whose
statistics are not stored (a record from before rules format 4, or Riot's that failed the schema)
shows none, alone or in Compare: never a column of "—", which would say it has none of them.

The table is a grid with a table's roles (`role="table"`), laid out by its own width
(`@container/stats`): from 15rem the statistic, then "Level 1" and "Per level" in fixed columns
(3.25rem and 3.75rem), so two Compare columns as wide as each other wrap their labels alike;
narrower (a Compare column on a phone) each statistic's name takes a line of its own, its two numbers
under the headings in two halves, the ⓘ over the headings' left edge (under 7.5rem, a 320px phone at
200% text, the ⓘ on a line of its own and the figures a size smaller, so two still fit side by side). Where the two columns word a row differently ("Mana" beside "Energy", "Mana regen per
5 s" beside "Energy regen per 5 s"), each label keeps the room of the other (drawn invisibly), and a
"Changed since" mark in one column's summary keeps its room in the other's, so the two tables' rows
stay level at every width (26 Nov 2026, the review: an auto-sized table overran a 390px phone's
column by up to 35px, and wrapped "Per level" in one column and not the other).

## Changed this patch

`src/domain/champion-lookup/changes.ts`. When the version-check job reads a champion at a new game
version it compares the new record with the one it holds, and stores per ability whether Riot's text
(its hash), the base cooldowns or the cost changed, and whether the base stats did. The row shows
"Changed since 26.22" after the name and chips and, opened, which of the three changed; the statistics
say "Changed since 26.22" beside their heading. Only whether, never by how much: the numbers shown are the
new ones. Data Dragon cannot show a change Riot made without changing its data, so no mark means
"unchanged in Riot's data", not in the game. The marks first appear with the first game version after
rules format 4 is deployed (production holds 16.23.1, and reading it again at 16.23.1 has nothing
earlier to compare); the offline copy carries none.

**Skill max orders** come from the global sample of public matches and are shown with the builds
(below): Data Dragon has none.

## Compare

The owner's bot-lane case, and their request of 25 Nov 2026 ("Optional Compare"): one champion by
default; **Compare** (the title row's button, `lookup-add`; Add champion until 25 Nov 2026) opens the
window of every champion ("Compare with") and adds the one chosen as a second column, at haste 0, its
name then focused. No compare is forced, and it is no destination of its own.

- **One aligned board.** A narrow first column holds each ability row's slot key (P to R), then the
  two champions' columns, each a `<section data-testid="lookup-panel">` that is a CSS subgrid of the
  board's 21 rows: the header, the facts, the abilities' heading, P, Q, W, E, R, the builds' twelve
  rows (their heading, their source line and their parts, which the builds section takes as its own
  subgrid) and the base statistics. The same row of both champions therefore
  has the same height and top, with no script measuring anything: their cooldowns by rank (each at
  its own champion's haste), costs, chips, facts, each part of the builds and the statistics line up
  side by side. A row opened in one column grows that row in both (the other cell keeps the space
  empty), and the columns stay level.
- **Each champion its own haste** (its header's field, `haste` and `haste2` in the address), its
  own folds, and its own builds row (its role, `role` and `role2` in the address); the builds'
  category and Summoner's Rift's group of parts are the page's, the same in both columns.
- **Swap** (the title row, "Swap Ahri and Jinx") exchanges the two: each keeps its haste and its open
  rows (the columns are keyed by champion, so the browser moves them), shown at once while the
  address catches up. **Change** either from its name. **✕** on either column removes it: removing the
  first makes the second the first, its haste with it (`withoutHref`, `swappedHref` in `address.ts`);
  the focus goes to the champion that stays. The same champion twice is allowed (two hastes).
- **While a change is on its way** (a champion built on the server, a swap, a removal: a few hundred
  ms warm, seconds on a cold start), Swap and both ✕ wait: `aria-disabled`, never `disabled`, so the
  keyboard that pressed one keeps its focus, and pressing again does nothing (26 Nov 2026, the
  review: a ✕ pressed while the other column loaded dropped the champion just chosen, and on the
  first Compare did nothing at all; a disabled Swap dropped the focus to the page). A champion chosen
  for the other column meanwhile keeps the one still loading ("Loading Lux and Caitlyn…"). A haste
  typed, or a builds role chosen, while the page's own change is on its way stays when it arrives:
  the page tells its own address from one opened elsewhere (a link, Back), which brings its own.
- **Neutral.** Two references, never a verdict: no colour or word says which value is better,
  nothing is "faster" (RIOT_COMPLIANCE.md item 9; the browser spec checks the words), and no
  difference is computed. Matchup Intel's band (27 Nov to 1 Dec 2026), which stated differences in
  neutral words for a lane chosen beside Swap, was removed with its Lane control on 1 Dec 2026 (the
  owner's request: the page, then Champion Intel, is a quick lookup of abilities and builds and runes;
  [MATCHUP_INTEL.md](MATCHUP_INTEL.md)). Swap stands alone in the header.
- **Every width.** From a board of 22rem (a 390px phone at 100% text) up both champions sit side by
  side in every row (a phone's columns use the line form, values wrapping between ranks, the
  abilities' names and cooldowns a size smaller; the portrait above the name, the name a size
  smaller, the chevron under it where the two do not fit; ✕ in the column's corner). Under a 22rem
  board (phones of 375px and less, or a large text size) the two columns stack, each read as one
  champion's rows with its own slot keys: a 320px phone's columns side by side left an ability's
  name 77px, and broke "Resonating" and "Wingborne" inside the word (26 Nov 2026, the review; until
  then the columns stacked only under 17rem). Never wider than the screen, nothing scrolling inside,
  no name broken inside a word. Every control a 44px target on a touch screen.

## Builds and runes

The owner's requests of 30 Nov 2026: replace the builds counted in the team's own matches (too few
games, nothing for champions the team rarely plays) with popularity-based configurations from the
global player base, three independent categories, the champion's most common role by default; never
fall back to members' statistics, never fabricate missing information, never present a sample as
every game. A second request that day narrowed the sample to high elo (Diamond and above); the
owner's request of 1 Dec 2026 widened it back and pooled the patches: "Also don't make runes / build
tied to the patch. Make it average out across the last 3 patches with all Riot players and ranks for
better data averages." A third request that day added ARAM: "Be sure to include ARAAM in the builds
and runes not just mayhem": the ordinary ARAM (queue 450) is a fourth category, counted apart, while
ARAM: Mayhem stays not collected. So the sample is of the players on the Ranked Solo/Duo ladders of every tier,
Iron IV to Challenger, on all 15 platforms (unranked and Flex-only players are on no ladder Riot
lists: they appear only as other players in a sampled game), and the page counts the current patch
and the two before it together. A fourth request that day ("I want the statistics to be as
representative and accurate as reasonably possible across all regions and ranks… Ensure players can
distinguish between rank-specific and global statistics, with appropriate sample sizes and clear
indications when there is insufficient data") made Summoner's Rift's sample Ranked Solo/Duo games
only and added its rank control (All ranks, or one of four rank groups). The data, its
collection (switched off until the owner's steps), its storage, budgets and privacy are
[GLOBAL_BUILDS.md](GLOBAL_BUILDS.md)'s; this section is what the page shows and how. Code: the
section `src/components/champion-lookup/champion-builds.tsx` (its choices in `builds-choice.tsx`,
held by `lookup-view.tsx`), its words `src/domain/global-builds-words.ts`, the views
`src/domain/global-builds.ts` (`globalBuildsViews`), the read `src/server/global-builds/load.ts`.

The team builds (25–26 Nov 2026: one queue at a time, D5; "Highest win rate" from 30 games and 99%
clear, D6; the builds audit and its sealed probe; the dormant Master+ source) were removed with this
change, so nothing on the page is counted from the team's games and nothing falls back to them. The
page's Master+ option went with them (its collection was retired, GLOBAL_BUILDS.md; its tables, migration 0072,
never written, were dropped by migration 0074 on 1 Dec 2026).

**Who sees them.** Every signed-in account: the counts are anonymous counts of a public sample and
hold nothing about any member or player (the team builds needed "view-teammate-stats" because the
members' own games were in them). The section needs the game's current patch (the counts are kept by
patch, and the window of three patches counted together is the current one and the two before it,
never across a season: one patch on a season's first, two on its second); without one (the offline fixture) there is none, as before. It no longer needs the
champion's stored abilities.

**The category** (a segmented choice in the section's heading, "Summoner's Rift", "Arena", "ARAM",
"ARAM: Mayhem", Riot's name for the mode; its name "Thresh's builds: game mode"; ARAM since the owner's
request of 1 Dec 2026, "Be sure to include ARAAM in the builds and runes not just mayhem", beside ARAM:
Mayhem so the two read as two modes; on a 375px phone the four wrap to a second row): Summoner's Rift
by default. The page's, so both columns of Compare read the same category; in the address as
`build=arena`, `build=aram` or `build=mayhem` (Summoner's Rift left out; an old link's `queue=`,
Matchup Intel's band's until 1 Dec 2026, is ignored). Every category's
view comes with the page: a change reads nothing, and Swap, ✕ and a new champion keep it.

**The role** (Summoner's Rift): the champion's most common role over the window (the largest share
of its weighted games on the three patches), its others offered beside it as segments with their
shares of the champion's games, largest first ("Support 95%", "Bottom 5%"; a screen reader hears "of the champion's games"); a champion with one role shown names it with
its share. Each column's own, in the address as `role=` / `role2=` (the most common left out; a role
the champion has no builds in opens the most common). An old link's `lane=` (Matchup Intel's, until
1 Dec 2026) no longer picks it.

**The rank group** (Summoner's Rift, 1 Dec 2026): a compact control in the source line, "All ranks"
by default, then "Iron–Silver", "Gold–Platinum", "Emerald–Diamond" and "Master+" (its name
"Thresh's builds: rank"; the app's Select: a popover on a desktop, the phone's own picker on a
phone), with an ⓘ beside it: "Games of Gold and Platinum players in every region. A game counts
toward the rank group of the player it was found through, so games near a group's edge are shared
with the next." (All ranks': "Games of players of every rank in every region: the four rank groups
added up."). The page's, like the category, so both columns of Compare read the same group; in the
address as `rank=gold-platinum` (All ranks left out), kept by a reload, Swap and ✕, and by a change
of category (ARAM and Arena show no control). A group's view is its own: its roles (those with 100
games in the group, the most common the default), their shares of the group's games, every part's
choices and win rates from the group's own games, its sample in the line, and the champion's games
naming it ("1,234 Gold–Platinum games as Support", "small sample" under 500). A group with too few
games in every role: "Not enough Gold–Platinum games yet in the last 3 patches (42 of 100) · Show
all ranks", the last words a button back to All ranks. Where All ranks itself has nothing to show, a
group in the address shows All ranks' line. Every group's view comes with the page: a change reads
nothing (GLOBAL_BUILDS.md, "Rank groups").

**The source line**: on Summoner's Rift "Ranked Solo/Duo sample · 163,630 games · all regions · [All
ranks ▾] · last 3 patches", its first words behind an ⓘ: "Ranked Solo/Duo games of players on the
ranked ladders of every region and tier, weighted by ladder size. A sample, not every game; the
team's own games play no part."; in ARAM and Arena "Global sample · 71,650 games · all regions, all
ranks · last 3 patches", its ⓘ "Public matches of players on the ranked ladders of every region and
tier, weighted by ladder size. A sample, not every game; the team's own games play no part.", and
the line "Not split by rank: their matchmaking does not follow ranked tiers." (in Compare "Not split by
rank" with the rest behind an ⓘ, so the board keeps to a desktop window). The games are the
category's games over the window, every champion (the totals of its patches added; on Summoner's
Rift the group's, or every group's for All ranks). The patches
are those with games: "last 3 patches", "last 2 patches" (a season's second patch, or the oldest
with none), "patch 27.1" (one), or both named, older first, where they are not the newest
("patches 26.20 and 26.22"). Every patch counts as much as its sample's games, not a third each, so
a new patch weighs little at first (GLOBAL_BUILDS.md, "What the page shows"). While some of the 15
regions has no game counted in the window, it says how many have ("12 of 15 regions, all ranks") and
its ⓘ names up to two missing ones ("Public matches from the ranked ladders of every tier, none yet
from OCE, VN, …"), more as a count ("… of 12 of 15 regions, every tier, …"). Beside it the
champion's own games in the role shown, weighted, over the window ("2,821 games as Support"; its ⓘ:
how many were seen and what they count as, "weighted by ladder size" on Summoner's Rift, "weighted by
ladder size and each match's ranked players" in ARAM and Arena), and under 500 the mark "small
sample" with its ⓘ.

**Summoner's Rift's parts**, each a row: Runes (the whole rune page with its stat shards, one
configuration: each tree's icon, the keystone larger, the shards after), Summoner spells, Skill
order (the max order as keys, "first Q W E"), Starting items (×2 for a repeat), Boots (of the seats
that completed three items: the first boots, or "No boots" without), Core items (the first three completed, in purchase
order), Completed build (the first five, in purchase order) and Later items (the 4th, 5th and 6th
completed item side by side, the alternatives by slot). Each part shows its most common
configuration and up to two more, one a line, the alternatives a step smaller: its share of the
part's games ("56%"), its games (that share of the part's weighted games, so they follow the shares
and add up to the part's: "1,583 games") and, from 100 games (as shown and of its own), its win rate
("50% won", its ⓘ
"Won 50% of 1,583 games, likely 47–52%. A record of these games, not a forecast."; in the later items'
slots the win rate is behind the share's ⓘ). A choice whose item or rune the current patch's data
no longer names (removed since an older patch of the window) is not shown, its games still in the
part's. Under the label, "Most common" only where the first is
clearly ahead of the next (its ⓘ: played clearly more often, not just by chance in the sample);
otherwise "Close" ("the sample cannot tell which is more common"). A part with too few games says
"Too few games yet (41 games)"; one with no common choice "No common choice in 300 games". The rules
(100 games for a role, 500 for no small-sample mark, 50 for a part, 10 games and 5% for a choice, up
to three, the clear-lead test) are the contract's (GLOBAL_BUILDS.md, "The contract").

**ARAM** (the Howling Abyss's queue 450, counted apart from Summoner's Rift and Arena): Summoner's
Rift's parts, rows and rules as above, win rates included (a win or a loss, five against five), with
no role choice (ARAM has none): the source line is ARAM's own sample ("Global sample · 71,650 games ·
all regions, all ranks · last 3 patches" on the demo), the champion's ARAM games beside it ("304
games", "small sample" under 500), and one line: "Howling Abyss ARAM only; ARAM: Mayhem is private and
not counted." Compare shows its parts a group at a time, as on the Rift.

**Arena**: Augments (by name and rarity, never an id; "Augment 41" where no name is stored), Items
(the completed items the seats finished with), Boots and Skill order: shares and games only, and the
line "No win rates: Riot does not allow them for Arena augments and items." No role. Augments and
items are several per seat, so each share is of the seats and they need not add up to 100%.

**One line where there is nothing to show**, the heading and the category choice above it:
- **ARAM: Mayhem**: "ARAM: Mayhem builds aren't available, as Riot keeps these matches private." (always).
- **Not collected yet** (the collection off, or the champion never counted in the window):
  "Summoner's Rift builds are not collected yet" (or Arena's, or ARAM's), its ⓘ "No games of Nasus have been
  counted in the global sample on patches 26.20 to 26.22." While the collection is switched off,
  every champion shows this.
- **Not enough games yet** (fewer than 100 in every role over the window): "Not enough games yet in
  the last 3 patches (53 of 100)" ("on patch 27.1" when the window is one patch), its ⓘ the rule and
  the champion's games in its role "over the last 3 patches" (in Arena and ARAM, which have no
  roles, "Builds show from 100 weighted games.").
- **Unavailable** (the read failed): "Builds can't be loaded right now."

**Layout** (sized to its content, nothing stretched). One champion: the heading (title, category,
role), the source line, then the parts in two columns where the section is 56rem wide (Runes, Summoner
spells, Skill order, Starting items, Boots; Core items, Completed build, Later items), one column
narrower. Each part measures itself (`@container/part`): from 28rem its label sits beside its choices,
and the choices' figures line up in columns (a subgrid of the part); narrower, the label is over its
choices and each choice's figures follow its icons and wrap under them. **Compare**: twelve rows of
the board after R (the heading, the source line, the parts), each part of the two champions on one
line whatever the other column's heading holds. Summoner's Rift's parts show a group at a time in both
columns, "Runes" (runes, spells, skill order), "Early items" (starting items, boots, core items) and
"Full build" (completed build, later items), chosen at the heading's end (the page's; its name
"Thresh's builds: parts shown"), so the board fits a desktop window at the one-screen floor; from a
22rem to a 61.25rem board the later items' slots take a row each (`display: contents`), level with the
other column's. A segment alone on a line too short for it wraps its words (a 320px phone at 200%).
The section streams in after the abilities (Suspense, its skeleton keeping its place) and never
delays them.

**Cost.** One read per champion (its rows' counts on the window's three patches, every category, the
totals and its augments' names; then the shown roles' kinds pooled over the three patches inside the
database, about one stored row's each, so the same egress as reading one patch), cached an hour in
Next's shared cache on the production database (GLOBAL_BUILDS.md, "The loader"); page views never
contact Riot or CommunityDragon.

**The demo** (in-memory only, `src/server/demo/global-builds.ts`, seeded at every start by the
contract's own counting, stored per patch on the window's three): Thresh on Summoner's Rift on all
three patches in support and the bot lane (a small sample), his rune page clearly the most common and
his boots close; Leona in support; Ahri on the previous patch only (shown, the window pooled);
Cassiopeia with about 50 games over the window; Garen and Jinx with Arena too (counted on two patches:
"12 of 15 regions, all ranks · last 2 patches") and ARAM (on three, 71,650 games: Jinx's 2,400 seats,
her ARAM rune page apart from her Rift one, and Garen's 400, a small sample); every other champion
(Nasus; Thresh in ARAM) not collected yet. Summoner's Rift's seats are each in a rank group: Thresh
shows in Gold–Platinum as Support alone; Ahri, mostly Emerald and above, has too few Gold–Platinum
games. The demo's flag says "off" (the ingestion never opens on the in-memory demo), but its
seeded counts show: the Production check's local run reads it as "demo".

## Choosing a champion

- **A champion's name** opens the window of every champion (`champion-picker.tsx`; a task dialog,
  DESIGN_SYSTEM.md §7: the whole screen on a phone, 42rem wider up, no history entry; on a desktop
  window wide, of a fixed height and paged: "One screen on a desktop") with its own
  search (focused with a mouse), the Recent row (`recent.ts`: the champions this device showed lately,
  ids only, per account, never sent to the server) and every champion as a portrait grid, every
  name whole under its portrait (the shared `ChampionGrid`'s `wholeNames`: 6rem columns, one size,
  wrapping between words only, never clamped to two lines; the other pickers keep their denser grid).
  In the search's list a name is never cut either: Riot's title beside it gives way first. Enter takes
  the first match; the focus comes back to the name, or goes to the new champion's name once it has
  arrived.
- **"/"** anywhere on the page outside a field opens the window for the champion whose column holds
  the focus, else the first (a second monitor's quick reach).
- **With nothing chosen**: "Choose a champion", the search (`champion-search.tsx`: a WAI-ARIA
  combobox that finds any champion as typed, by name, by initials, "tf", or a reviewed nickname,
  "j4"; ↑/↓, Enter, Escape twice; 16px on phones), All champions, and the Recent row.

## Address

`/lookup?champion=<id>&haste=<n>&role=<role>&champion2=<id>&haste2=<n>&role2=<role>&build=<category>&rank=<group>&section=<section>`
(`address.ts`, `intelHref`; `section` is the desktop window's board section, `builds`, the first
left out, each switch an entry of its own: "One screen on a desktop"; the flow stacks every section
and ignores it), so a reload, a bookmark and a shared link open the same champions at the same
hastes, each builds section on its chosen role (left out for its default; a role is `TOP`, `JUNGLE`,
`MID`, `ADC` or `SUPPORT` in any case, anything else ignored), and the builds' category (`arena` or
`mayhem`; Summoner's Rift, the default, left out; anything else reads as Summoner's Rift:
`buildFromAddress`), and Summoner's Rift's rank group (`iron-silver`, `gold-platinum`,
`emerald-diamond` or `master-plus`; All ranks left out, anything else read as All ranks:
`rankFromAddress`), through a reload, Swap and ✕. The retired builds source (`source=master`) is
ignored and dropped, and so are Matchup Intel's lane and queue (`lane=`, `queue=`; removed on
1 Dec 2026, the owner's request): the server reads neither, and the page writes its address again
without them (an old `section=matchup` reads as the first section and is dropped too). A champion may be its Data
Dragon id or its name in any case, accents and punctuation ignored ("wukong" opens MonkeyKing); the
page writes each champion's own id back. One the roster lacks is left out with a line saying so,
never repeated back. A second champion with no first (or a first the roster lacks) becomes the first,
its haste with it. Each haste is a whole number from 0 to 300, held to 300 above it, 0 otherwise and
left out. All of it is the page's state, like a filter: a change replaces the address and adds no
history entry, so Back leaves the page in one step. A champion is built on the server
(`router.replace`); a haste, or a builds role or category, changes the page at once and only
rewrites the address (`history.replaceState`), with no request. A champion changed drops its
column's role and keeps the page's category. Compare's group of Summoner's Rift parts is
page state only, not in the address.

**Old links.** Matchup Intel's old address, `/resources/matchups` with any of its parameters,
redirects here (HTTP 308, `src/proxy.ts`, `legacyMatchupRedirect`): your champion (`champion`) and
the enemy (`vs`) as the two champions in Compare, the old lane (`role`) dropped since 1 Dec 2026 (from
27 Nov it was carried as the lane), so `/resources/matchups?role=top&champion=Riven&vs=Mordekaiser`
lands on `/lookup?champion=Riven&champion2=Mordekaiser`; one of the two alone is carried alone; with
neither, the bot lane's other enemy, else your duo partner. All Champions' preview no longer links
here (removed on 1 Dec 2026, the owner's request: an opened opponent shows its games only).

## Fit and measurements

Measured on 25 Nov 2026 with the demo build, Data Dragon 16.22.1, 100% text (`e2e/champion-lookup.spec.ts`
holds each; screenshots before and after in the lane's notes, never in the repository):

- **One screen, folded**: the header, the haste and the five ability rows are on the first screen
  with one champion at 1280 × 720, 1440 × 900, 1440 × 780, 1920 × 1080, 1920 × 950, 2560 × 1440 and
  3440 × 1440, the sidebar open and folded (Ahri at 100 haste, Udyr's six ranks, Aphelios at 300), the
  base statistics beside them from 64rem; and with two (Ahri and Jinx at 20, Udyr and Lee Sin at 40,
  Teemo and Jayce, whose four two-ability slots are the longest rows) from 1366 wide (the 25 Nov 2026
  decision: compare fits at 1440 × 900 and above; at 1280 × 720 with the sidebar open two columns
  of the aligned board run a little past the screen, about 800px). One champion at 1440 × 900: the
  last row ends near 600px; at 1366 × 768, near 620px. Two at 1440 × 900: Aurelion Sol and Nunu at 20
  end near 690px, Teemo and Jayce near 840px.
- **Names**: the champion's name whole and on one line at 1366, 1440 and 1920, the sidebar open and
  folded, one champion and two ("Nunu & Willump", "Aurelion Sol", "Renata Glasc", "Twisted Fate",
  "Heimerdinger", "Fiddlesticks"); no ability name broken inside a word; on phones of 320, 375, 390
  and 430 at 100% and 200% text, single and compared, no champion's or ability's name broken inside a
  word or past its column; whole in the search's list and the window's grid.
- **Nothing scrolls inside the page** at any size, every row open included; nothing is wider than the
  window from 320px up, at 200% text too (phones at 320, 375, 390 and 430, one champion and two).
- **Phones and a tablet** (768 × 1024): two champions side by side in every row, level, from a 390px
  phone (one column under the other at 375px and less, and at large text sizes); the base statistics
  and each part of the builds level too; on a phone the page scrolls, as every phone page does.
- **Centred** in the room beside the sidebar, open or folded, within 2px.
- **Ranges** (27 Nov 2026, measured with the demo build at 16.22.1, before and after, and again with
  text widened by 0.01em for CI's Chromium): the item sits after the chips on the name's line where
  there is room ("Range 975" beside Charm) and otherwise wraps to a line of its own under the chips,
  aligned with them (Ahri's Q, at 1366 × 768 with the sidebar open: that row 24px taller, the board's
  last row 512 → 536px, the builds' line 557 → 581px); elsewhere a row grows by 0 to 9px. One
  champion with builds at 1366 × 768 ends at 717px (Thresh, 743px with widened text) and 724px
  (Leona, 744px), within the screen with 24px to spare; at 1440 × 900, 714 and 720px. Compare at
  1440 × 900: Ahri and Jinx 671 → 679px, Teemo and Jayce 694px unchanged; at 1280 × 720 (not held
  to one screen) Ahri and Jinx 756 → 780px. Phones grow by a line where a row has a range (390 ×
  844: Ahri 873 → 897px), nothing wider than the screen at 320 to 820px and 200% text.
- **With the builds** (30 Nov 2026, the global builds on the demo's seed, `e2e/champion-builds.spec.ts`
  and `e2e/one-screen.spec.ts`): in the workspace the Builds and runes section of one champion
  (Thresh in support and in the bot lane, Garen in Arena) and of Compare (Thresh and Leona in each of
  the three groups, Garen and Jinx in Arena) ends within the window at 1366 × 768, 1440 × 900,
  1920 × 1080 and 2560 × 1440, the sidebar open and folded, with 12px to spare, and at the one-screen
  floor (1366 × 657); with CI's wider text at 1366 × 768. One champion's parts at 1440 × 900 end near
  610px (the two columns, the later items' three slots side by side); Compare's "Full build" group,
  its tallest, fills 1366 × 657 to its margin. The states with nothing to show are the heading and one
  line (about 70px). Phones (320 and 390px) and tablets (768 and 820px) at 100% and 200% text: nothing
  wider than the screen, nothing scrolling inside, the category and role segments 44px targets.

## Data

- **Where it comes from.** Each champion's record is read from Riot's Data Dragon by the version-check
  job once per game version and stored in `app_settings` ("champion_abilities",
  `src/server/riot/static/abilities.ts`; [DATA_PIPELINES.md](DATA_PIPELINES.md), "Champion
  abilities"): the passive and Q, W, E, R, each with its name, icon, ranks, base cooldown array,
  `maxammo`, description, text hash, and (rules format 4) each spell's `cost` and Riot's `resource`
  line, the champion's `partype`, `tags` and `stats`, and the patch marks, and (rules format 5, 27
  Nov 2026) each spell's `range` as Riot gives it. Where the server cannot
  reach Data Dragon, the committed offline copy (Data Dragon 16.22.1,
  `src/server/riot/fixtures/champion-abilities.fixture.json`, built by
  `scripts/static/build-ability-fixture.mjs`, which can still download it:
  `node scripts/static/build-ability-fixture.mjs --version 16.22.1`) is stored instead, labelled as
  such, and the first real sync replaces it. Rules format 4, and format 5 after it, made the next
  version-check read all 173 champions again; nothing else is needed (no migration). Until a
  champion is read under format 5 its record has no range and shows none.
- **The reviewed ranges** (`ability-ranges.reviewed.json`, "Ranges") are part of the deployed code,
  read on the server; the version-check counts them against the stored abilities once a version
  (`app_settings` "ability_range_review").
- **What the page reads.** The session, the cached roster and current patch, the stored records
  of the one or two champions the address names (one statement, cached ten minutes;
  `src/server/champion-lookup/view.ts`), and each champion's global build counts (one read each,
  cached an hour; above, and GLOBAL_BUILDS.md): only anonymous counts, no player, no Riot request.
- **What is stored and not shown.** Kept as they are, with no destructive migration, though no page
  reads them since Matchup Intel was retired (23 Nov 2026, and its band on 1 Dec 2026):
  - each champion's Riot tips (`allytips`, `enemytips`), inside the stored abilities;
  - `account_match_prep` (Matchup Intel's evidence from the team's own games): read and written by
    nothing since 23 Nov 2026, and dropped with its rows by migration 0076 (8 Dec 2026), under the
    owner's approval of 1 Dec 2026, once the 7 Dec backup held them (docs/DATA_PIPELINES.md,
    "Dropped tables (Matchup Intel's evidence)");
  - `matchup_notes` (migration 0071; the reviewed notes administrators wrote from 27 Nov to 1 Dec
    2026): nothing reads or writes it; an erasure, and an account's deletion, still remove the links
    to the administrator's account, and the notes stay ([MATCHUP_INTEL.md](MATCHUP_INTEL.md));
  - `match_details_champions_idx` (migration 0069), the champions' index the lane statement read:
    no reader since 1 Dec 2026, kept (dropping it needs a migration, the owner's decision);
  - `static_digests`, recorded once per patch, read by Admin's Data & Integrations and `/api/health`
    (counts only).

## Compliance

The app-wide checklist is [RIOT_COMPLIANCE.md](RIOT_COMPLIANCE.md), where this page is item 9 (named
there Champion Intel, its name until 1 Dec 2026).

- **Data Dragon only.** Riot publishes it for third parties ("All of which can be used by
  third-party developers", League docs). Names, icons, ranks, base cooldowns, costs, ranges (Data
  Dragon's own number, only where the review of what it measures is current), descriptions, base
  statistics, resource and classes, read once per game version, never while a page renders;
  icons, portraits and splash art are linked from Riot's CDN, never copied. No wiki and no
  CommunityDragon numbers. The builds and runes are the one other source: the global builds'
  counts (GLOBAL_BUILDS.md), with Arena's augment names from CommunityDragon (names only, read by the
  collector once a patch, pending the owner's step 5), never read while a page renders.
- **Static data, for champions chosen by hand.** "Game overlays that provide static data that is
  available prior to the game" are an approved use; this is a web page with the same static data, the
  same before any game and on a second screen during one. Nothing comes from a game in progress or
  from champion select, nothing names a player, and two champions compared are two references, never
  a verdict on a matchup: aligned side by side, with no better/worse colouring and no "faster" or
  winner wording, and no difference computed. Matchup Intel's band (a lane chosen by hand: neutral
  differences, the team's lane totals and reviewed notes) was removed on 1 Dec 2026
  ([MATCHUP_INTEL.md](MATCHUP_INTEL.md)).
- **No timers.** Base values per rank and their value at a chosen haste only: no timer, countdown,
  "used" or "ready at", and nothing records when an ability was used (`words.test.ts` and the browser
  spec check the words). No advice, ranking or matchup verdict.
- **Builds: anonymous counts of a global sample, worded as observations.** The builds are counts of
  what the players on every server's ranked ladders played, every tier, over the last three patches
  (GLOBAL_BUILDS.md: the collector, its endpoints and its share of the key's limits, switched off
  until the registration describes it), shown with their sample ("Global sample · 163,630 games · all
  regions, all ranks · last 3 patches", "a sample, not every game"),
  their shares and games, "Most common" only where the lead is clear, never "recommended" or "best":
  statistics of what was played, not an app that dictates a player's decisions. Win rates on
  Summoner's Rift and ARAM only, with their likely range; none at all in Arena (Riot's policy for augments
  and Arena items). ARAM: Mayhem is not collected (Riot keeps its matches private). No player is
  stored or named. The registration's description says it (RIOT_COMPLIANCE.md item 9; "For the
  owner").
- **Signed-in accounts only.** `/lookup` is not a public path (`src/proxy.ts`), the page calls
  `requirePageAccess` itself, and the Production check proves that a signed-out request, or one with
  a forged session cookie, is sent to sign-in ([LIVE_VALIDATION.md](LIVE_VALIDATION.md)).
- **Riot's notice** is in the sidebar ("Not endorsed by Riot Games" → Details) on every page, and in
  Admin's Health → Riot Games compliance.

## Tests

- Unit: `src/domain/champion-lookup/cooldown.test.ts` (the guard, every ability of the fixture),
  `haste.test.ts` (the formula at every haste from 0 to 300 on every ordinary ability, never on a
  special case, the clamp, the field's validation), `cost.test.ts` (the cost rule on all 692 spells),
  `stats.test.ts` (the statistics of all 173 champions, the placeholder growth), `mechanics.test.ts`
  (the rules on all 865 descriptions, the hard cases both ways, the exceptions pinned), `board.test.ts`
  (rank columns across the roster, the statistics listed and aligned for two champions, the other
  column's label kept, none for a champion without statistics, the chips' order on every ability),
  `changes.test.ts` (the patch marks, a range change among them), `range.test.ts` (the ranges' rule on
  every branch, and on every spell of the fixture with the committed table: never on a passive, never
  a placeholder, the counts at 16.22.1), `view.test.ts`, `words.test.ts` (no timer or "verified";
  each ⓘ at most 25 words in at most two sentences; the range words, never "estimated" or
  "approximate"), `src/components/champion-lookup/address.test.ts` (both
  champions in the address, Swap, removing either, the old links), `search.test.ts`;
  `src/server/riot/static/abilities.test.ts` (what is read from Data Dragon, the fixture against Data
  Dragon's own numbers, ranges included, the build script); `ability-ranges.test.ts` (the reviewed
  table's shape, one row per spell, every row against the fixture so a stale table fails CI, the
  drafting script's fixed rules giving its automated drafts unless a review decided the row, `--write`
  keeping reviewed rows); `src/domain/champion-lookup/range.test.ts` (every spell of the fixture under
  the rule: 269 reaches, 11 Global; Ahri's Q, E and R);
  `range-review.test.ts` (the version-check's counts); `src/components/admin/static-diff.test.ts`
  (Admin's ranges line).
- Matchup Intel's removal (1 Dec 2026): `src/components/champion-lookup/intel-sections.test.ts`
  (Abilities and Builds and runes only; `section=matchup` reads as the first),
  `src/components/champion-lookup/address.test.ts` (no lane or queue read or written; the old links
  without the lane), `src/proxy.test.ts`, and `tests/db/matchup-notes.test.ts` (the kept table's
  checks; an erasure unlinks the accounts and keeps the notes).
- Database: `tests/db/champion-abilities.test.ts` (the sync, the per-champion reads, the patch marks;
  rules format 5: ranges stored as given, a format-4 record read again, a range change marked and
  hidden, the counts once per version and table, never on an unchanged run, counts only in the log);
  `tests/db/global-builds.test.ts` (the global builds' tables, read, demo states and the loader: the
  core's, GLOBAL_BUILDS.md).
- Builds, unit: `src/domain/global-builds.test.ts` (the contract: categories, kinds, thresholds,
  views), `src/domain/global-builds-words.test.ts` (the source line and its ⓘ, every state's line,
  every ⓘ short with no advice and no word of the team's games), `src/domain/champion-builds.test.ts`
  (the counting rules the collector reads: the item rules on Data Dragon 16.22.1's items,
  `tests/fixtures/ddragon-16.22.1-item-builds.json` built by
  `scripts/static/build-item-builds-fixture.mjs`; the starting set; the skill order with six-rank
  abilities and Udyr), `src/domain/statistics.test.ts` (Wilson's and Newcombe's published values),
  `src/components/champion-lookup/address.test.ts` (build=, an old queue= and the retired source
  ignored).
- Browser: `e2e/champion-lookup.spec.ts` (the page, its facts, slot keys, chips and costs per rank,
  the ranges (Ahri's Q, E and R, "Global", per rank, none on the passive, a two-ability slot, a number
  that is not the reach or a reach the review could not confirm, the opened row's line, Compare's
  columns each their own),
  the passive's dash, the chips marked in the description, folds by keyboard, the haste field and every
  invalid input, the special cases, unusual champions, "/" and the search, the window, Compare on one
  aligned board, Swap and ✕ on either column, Swap by keyboard keeping its focus, Swap and ✕ waiting
  while a change is on its way (the server's answer held back), a haste typed during a swap kept, the
  base statistics' folds together, level and inside their columns, names never cut or broken, the
  address, phones and tablets side by side, the old links, one screen at every desktop size single
  and dual, the rank columns, phones at 320–430px and 200% text with names whole, axe), with the shared specs
  (navigation, journeys, page budgets, quality, design parity, shared controls, WebKit).
- Browser, the desktop window's workspace (28 Nov 2026): `e2e/champion-intel-workspace.spec.ts` (the
  sections in the address with Back, Forward and a reload; an old Matchup link (lane=, queue=,
  section=matchup) opening Abilities with the address settled; the pane, its keys, Escape and the
  focus; Compare's band, its slots and base statistics level, the focus back; the rows paged with
  every ability once and PageUp/PageDown; the window paged with every champion once, the arrows
  across pages, Home and the search; the flow unchanged outside the gate) and
  `e2e/one-screen.spec.ts` (the rows named "Champion Intel, …" at the eight configurations and 1366 × 657). The specs above hold the flow: on the desktop project they
  open at 1440 × 640, under the gate's height, unless a test sets its own size.
- Browser, builds: `e2e/champion-builds.spec.ts` on the demo's seed (Summoner's Rift by default with
  the most common role and the others' shares, the source line and its ⓘ, every part with up to three
  choices, most common first, "Most common" and "Close", win rates from 100 games with their range;
  the role chosen with no request and kept in the address, a small sample; the category chosen with
  no request as build= (never queue=), Arena with no win rate and its line, ARAM with the Rift's parts,
  no role, win rates and its line, ARAM: Mayhem's line, a reload; Compare in ARAM; the window pooled (a
  champion with no games on the current patch shown from the patches before it), too few games over the
  window, not collected yet; Compare's groups level part by part, each column its role, the category the
  page's, Swap and ✕; an old lane= and queue= no longer moving the role; phones and tablets at
  100% and 200%; the desktop one screen; axe), `e2e/champion-intel-workspace.spec.ts` (the category in
  the builds section), `e2e/one-screen.spec.ts` (the builds rows), `e2e/webkit.spec.ts` (the category
  and role segments 44px on an iPhone, no page load).
- Production check: `scripts/champion-lookup-facts.mjs` (Ahri: the builds section for every account,
  the four categories, no word of the team's games, held to `/api/health`'s globalBuilds.collection)
  and `scripts/builds-facts.mjs` (popular champions' builds, Arena's and ARAM's chosen in the page, or the not-collected line while the
  collection is off: LIVE_VALIDATION.md, "What it checks").

## For the owner

**The registration's description** (Riot's Developer Portal) still describes Matchup Intel. The
proposed description (RIOT_COMPLIANCE.md, "Proposed description for the registration"; the owner's D1
of 26 Nov 2026, rewritten for the owner's requests of 30 Nov and 1 Dec 2026: the builds' sample of
players of every rank, the current and two previous patches counted together, games of the standard
ARAM queue kept apart with win rates, and the page's name, Champions; and on 10 Dec 2026, when it
came to describe the desktop app too: the page read the same before or during a game, the ranges
where an automated review of Data Dragon's value is current, and no "a few" before the collector's
"randomly chosen players") covers what Champions shows or prepares: its static reference, the
ability ranges where reviewed (D3), and the builds and runes from the global builds' collector,
prepared and switched off until it is reviewed (docs/GLOBAL_BUILDS.md); the team's own build totals,
the Master+ collection and Compare's early-lane band with its lane figures and the administrators'
notes (removed at the owner's request of 1 Dec 2026) are no longer in it. Its Champions part is,
word for word (`src/server/riot/registration-description.test.ts` keeps the copies the same):

> Champions (the champion lookup), for signed-in accounts, is a static reference, the same before or during a game, for one or two champions chosen by hand: each ability's name, icon, description, cost and base cooldowns per rank from Data Dragon, those cooldowns at an ability haste the reader chooses, by Riot's published formula, each ability's range where an automated review of Data Dragon's value is current for the patch, each champion's base statistics from Data Dragon, and the mechanics its ability descriptions name, with Riot's sentence for each. It also shows the builds and runes players commonly choose on each champion, from an anonymous sample of public matches of players of every rank: once a day a scheduled job on GitHub Actions reads pages of the Ranked Solo/Duo ladders of every tier and division, from Iron IV to Challenger, on each server (LEAGUE-EXP-V4), the match ids of randomly chosen players on those pages for one day (MATCH-V5), and some of those matches and timelines, using at most 60% of the key's rate limits on americas and europe, 50% on asia and 25% on sea, and at most half of each server's ladder limit (a quarter on oc1); members' own accounts are left out. It keeps only Summoner's Rift games of the Ranked Solo/Duo queue, games of the standard ARAM queue and Arena games, each kept apart, and reduces them at once to counts per patch, game mode, role, champion and, for Summoner's Rift, rank group (Iron–Silver, Gold–Platinum, Emerald–Diamond, Master and above, from the ladder tier of the player through whom the game was found) of the rune pages with stat shards, summoner spells, skill orders, starting items, boots, completed items in purchase order and Arena augments, weighted by ladder size (players of Master and above are drawn four times as often and weighted down to match). No player identifier, name, Riot ID or match id is stored or sent to the app, nothing is shown about any player, and counts older than the two patches before the current one are deleted. The page shows the most common configurations of the current and two previous patches counted together, for all ranks or one rank group, up to three per part, with pick rates and numbers of games, labelled as a sample and not every game, and gives no advice; win rates only on Summoner's Rift and ARAM, from 100 games, with their likely ranges, and none for Arena augments or items. ARAM: Mayhem is not collected, as its matches are private. Arena augment names come from CommunityDragon. The Champions page makes no Riot API request and has no timers or tracking.

Pasting it is the owner's action (docs/GLOBAL_BUILDS.md, "For the owner", step 2). Where a part
does not ship before the paste, RIOT_COMPLIANCE.md lists the exact clause to delete. If the portal's
field refuses the whole text's length, apply the edits RIOT_COMPLIANCE.md lists ("If the portal's
field refuses the proposed text") in order until it fits (every copy, this one included, then
follows what was pasted); only if even the shortest text they reach is refused, tell a session the
field's limit.

**What to expect from the builds while the collection is off**: every champion's Summoner's Rift,
Arena and ARAM builds say "not collected yet" in one line, ARAM: Mayhem says Riot keeps its matches private,
and the Production check holds the page to `/api/health`'s `globalBuilds.collection` "off". Once the
owner's steps are done and the collector runs, a champion-role shows from 100 weighted games on the
current patch (or the previous one, said so); popular champions first, rarer ones as the days add up.

**Matchup Intel** (27 Nov 2026, Compare with a lane) was removed on 1 Dec 2026 (the owner's request;
[MATCHUP_INTEL.md](MATCHUP_INTEL.md)): there are no notes to write or re-review, and Admin → Matchup
notes leads to the Dashboard.

**Decisions left to the owner**: whether damage values, scaling and durations should come from a
source beyond Data Dragon (CommunityDragon's game files hold them; RIOT_COMPLIANCE.md permits that
source for rank crests and role icons, and pending for Arena's augment names); and whether the canonical address should become
`/intel` (it stays `/lookup`, so nothing that links to it changes). The global builds' own decisions
(the registration, the privacy row, the Actions secret, CommunityDragon for augment names, "go") are
in docs/GLOBAL_BUILDS.md, "For the owner".

**Ranges** (the owner's decision D3, 26 Nov 2026; built 27 Nov 2026, "Ranges"): shown only where a
committed review of what Data Dragon's number measures is current; abilities cast on the champion
show nothing (the owner's decision). Every spell has been reviewed by two independent automated
reviewers, with two adjudicators where they differed from the drafting rules (not by a person):
269 ranges and 11 "Global" are shown; wherever a reviewer had any doubt, nothing is. The owner may
spot-check rows on the page (open a champion's ability: the opened row says how its range was
decided) and say which, if any, should change, or confirm rows as the team's (reviewer `owner`). After each patch a session runs
the script's `--check`, reviews the rows Riot changed the same way and opens a pull request (about 1
to 10 a patch);
without it only those rows' ranges are hidden, and Admin's count says how many. The registration's
description should name "ranges where reviewed" among Data Dragon's facts (the description lane's
text, RIOT_COMPLIANCE.md).

**Builds** (30 Nov 2026): the team builds, their queues (D5), their "Highest win rate" rule (D6),
their builds audit and the page's Master+ source are retired; the builds come from the global sample
alone (above, and docs/GLOBAL_BUILDS.md for the data, the switches and the owner's steps). Summoner's
Rift is Ranked Solo/Duo alone since 1 Dec 2026, for all ranks or one rank group (it pooled Draft,
Ranked Solo/Duo, Blind, Ranked Flex, Quickplay and Clash until then; Swiftplay was always left out for
its faster economy); the thresholds (100 games for a role, 500 for no small-sample mark, 50 for a
part, 10 games and 5% for a choice, up to three, "Most common" only where the lead is clear) are the
contract's, `src/domain/global-builds.ts`.
