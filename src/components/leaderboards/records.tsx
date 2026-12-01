import { Fragment, type ReactNode } from "react";
import { ChevronRight, Flame, Sparkles, TrendingUp, Trophy } from "lucide-react";
import { ChampionPortrait, type PortraitChampion } from "@/components/champion-portrait";
import { CardName, cardColourVars } from "@/components/players/card-look";
import { BOARD_PANEL, DataHead, DataList, DataRow, FigureCell, MemberCell, Place, ROW_PAD_X, ROW_STATES, RowLink, tieRuns, type TiePosition } from "@/components/ui/data-list";
import { BreakdownPopover } from "@/components/ui/breakdown-popover";
import { EmptyState } from "@/components/ui/empty-state";
import { InfoTip } from "@/components/ui/info-tip";
import { LEADERBOARD_ACTIVE_DAYS } from "@/domain/leaderboards";
import { KDA_RECORD_MIN_TAKEDOWNS, RECORD_MIN_GAME_S } from "@/domain/leaderboard-records";
import { MULTIKILL_KEYS, type MultikillKey } from "@/domain/multikill-score";
import { ROLE_LABELS } from "@/domain/roles";
import { cn } from "@/lib/cn";
import { formatCount } from "@/lib/format";
import type { BoardPlayer, MilestoneItem, MultikillRow, MultikillsView, RecordHolder, RecordsView, RecordView } from "@/server/leaderboards/recent-view";
import { BoardTitle } from "./board-title";
import { FILL_GRID, FILL_LIST, FILL_ROW, fillRows } from "./board-fill";
import { MultikillBreakdownBody, RoleMark } from "./multikill-breakdown";
import { RECORD_YOURS, RECORD_YOURS_VALUE } from "./record-yours";
import { SECTIONS } from "./sections";
import { PeekRowLink } from "./leaderboards-peek";
import { RecordGameLink } from "./record-game";
import { FOOT_NEXT, PagedRanking } from "./paged-ranking";

const PLAYER_WORDS = { one: "player", many: "players" };

/*
  THE SEASON'S RECORDS AND ACHIEVEMENTS (docs/TEAM_LEADERBOARDS.md), the Leaderboards page's
  boards beside and under Recent form: single games, multikills and milestones, which reward
  playing more. Three boards, each a section the page places (leaderboards-dashboard.tsx), each laid
  out by its own width, not the window's, each the active players' own (the 30-day rule, 25 Nov 2026):
    Season records   seven cells in one panel: one column, two from a 34rem panel (the desktop
                     board's, under Recent form; a tablet's), the streak a cell like the others; each
                     cell measures itself (@container/list), so a record reads the same wherever it
                     is placed (RecordRow);
    Multikills       the multikill score's table: a row per ranked player, their multikills against the
                     average for their roles and the Score, a button that opens how it was worked out
                     (the shared breakdown popover);
    Milestones       the most meaningful champion milestones of the active players, at most eight,
                     two columns of cells like the records', the rest on the profiles.
  Neutral, as Recent form: no colour marks a figure but first place's gold; the milestones carry their
  rarities (violet, gold), as everywhere. Nothing folds: every row and cell is on the page. Where a
  board is the shorter of its grid row, its rows share the spare room (board-fill.ts), not one band.
*/

// ── Season records ─────────────────────────────────────────────────────────────────────────────

/*
  The records' cells, by the panel's width: a column of cells, two columns from a 34rem panel (the
  desktop board's, under Recent form, 36–55rem: cells of 18–27rem, each in its two-line layout; a
  tablet's or a sideways phone's, cells of 19rem or more in the three-line layout). The seventh (the
  streak) is a cell like the others (Release 19: across both columns it read as a different kind of
  record, and its figure stood far from its words), the last row's second place left empty. A hairline between neighbours: above
  every cell but the first row's, and right of each left-hand cell. Each cell (an li) is its own
  @container/list and holds its column template (BOOK_COLS), so its row picks its layout by the
  cell's width, or by the page's from 59rem (the record-two variant, globals.css).
*/
const RECORD_CELLS = "grid grid-cols-[minmax(0,1fr)] border-t border-border/70 @min-[34rem]/list:grid-cols-2";
const RECORD_CELL =
  "@container/list min-w-0 border-border/60 [&:not(:first-child)]:border-t @min-[34rem]/list:[&:nth-child(2)]:border-t-0 @min-[34rem]/list:[&:nth-child(odd):not(:last-child)]:border-r";
/** A record nobody holds yet, in words (read out in a two-line cell, which draws "No game yet"). */
const RECORD_NONE = "No game sets this record yet this season.";
/** What the records count beyond their names, and whose they are: the records' ⓘ (the qualifiers stay on wider cells, and are read out). */
const RECORDS_TIP = `Records among players active in the last ${LEADERBOARD_ACTIVE_DAYS} days. Per-minute records need ${RECORD_MIN_GAME_S / 60}+ minute games; the KDA record ${KDA_RECORD_MIN_TAKEDOWNS} takedowns.`;

/*
  A cell's columns:
    narrow  (a phone, a tablet's two columns) picture · text · figure · chevron, three lines beside the
            48px picture: the record and its qualifier; the holder; the champion, role, K/D/A and
            date; your best under them (a fourth line); the chevron where the row opens its game. The
            value and its unit: from a 20rem cell (a phone at 393) at the record's line's top right,
            one value position in every cell whatever the qualifier's length (UD.L2); in a narrower
            cell (large text) at the holder's line's end, so the record's words keep the width. The
            holder keeps at least 5rem: on a 320px phone a long figure's unit wraps under its value
            (the figure is flex-wrap) rather than squeeze the name. Under 16rem (a phone at a large
            text size) one column: the picture, then the record, the holder, the game, the value with
            its unit (which wrap) and your best, each across the row, so nothing is held wider than
            the phone and no word is squeezed beside the picture.
    two     (record-two: a 36rem cell, or any cell from a 59rem page, the desktop's one-screen board,
            Release 16) picture · text · figure · chevron, two lines beside a 36px picture, 44px: the
            record in a few words (RECORD_SHORT, "Damage/min": the full label is its name; the units' own short form since 26 Nov 2026, as "Damage per min" filled a 1366 × 768 cell with nothing to spare and a browser that sets text a hair wider wrapped it, the page 11px past the window) and,
            in a cell of 24rem or more, its qualifier (read out in a narrower one: the records' ⓘ says
            what they count); the holder and the champion, with your best after them ("Your best 9");
            the value over its unit at the right, across both lines. The game's role, K/D/A and date
            (and your best's date) are read out but not drawn: the cell opens the game, which shows
            them, so a record keeps two lines in an 18rem cell (two cells a row under Recent form).
  A qualifier that does not fit beside its record takes the next line whole, and its "·" stays
  behind (the title's clipped edge), so no line starts or ends with one.
*/
const BOOK_COLS = "[--dl-cols:3rem_minmax(5rem,1fr)_auto_1rem] @max-[16rem]/list:[--dl-cols:minmax(0,1fr)] record-two:[--dl-cols:2.25rem_minmax(0,1fr)_auto_1rem]";

/**
 * Season records: the season's seven records in one panel, its title saying what it counts (the
 * games, the ties) and whose they are (its ⓘ). The season is the page header's (the season's choice
 * there, where there are two). `className` places it on the page.
 */
export function SeasonRecords({ records, player, champ, viewer, className }: { records: RecordsView; player: (id: string) => BoardPlayer; champ: (id: string | null) => PortraitChampion | null; /** The viewer's player, when they are on the board. */ viewer: string | null; className?: string }) {
  return (
    <section id={SECTIONS.records} aria-labelledby="season-records-title" className={cn("flex min-w-0 flex-col", className)} data-testid="records" data-ws-after="">
      <div className={cn(BOARD_PANEL, "flex flex-auto flex-col")} data-testid="records-book" data-ws-fill="equal-row">
        <BoardTitle
          id="season-records-title"
          icon={<Trophy className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden />}
          aside={<InfoTip label="Whose records, and what counts" text={RECORDS_TIP} testId="records-tip" />}
          // A season with no game yet (a new season's first days, 1 Dec 2026) says which: the header's season is a choice there, and
          // the panel's seven empty cells should not leave the reader to work out whose season they are.
          note={records.games === 0 ? `No games in ${records.seasonLabel} yet` : `${formatCount(records.games)} games · ties: first to set it`}
          noteTestId="records-scope"
        >
          Season records
        </BoardTitle>
        {/* The rows of cells share the panel's spare room where it is the shorter of its grid row (board-fill.ts): seven cells, four rows from 34rem. */}
        <ul aria-label="Season records" className={cn(RECORD_CELLS, FILL_GRID, "@min-[34rem]/list:max-h-[calc(var(--fill-rows-wide)*3.5rem)]")} style={fillRows(records.records.length, Math.ceil(records.records.length / 2))} data-testid="season-records">
          {records.records.map((r) => (
            <li key={r.id} className={RECORD_CELL}>
              <RecordRow record={r} player={player} champ={champ} viewer={viewer} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/**
 * "You hold this record", "Your best: 9 · 4 Oct 2026", or nothing: for a viewer off the board (no
 * profile of their own), on a record nobody holds yet, and for a viewer with no game that sets it (the
 * record cards said they held it). In a two-line cell the best's date is read out, not drawn.
 */
function yoursText(record: RecordView, viewer: string | null): ReactNode {
  if (!viewer || !record.holder) return null;
  if (record.holder.playerId === viewer) return <span className="font-medium text-fg">You hold this record</span>;
  if (!record.yours) return null;
  return (
    <>
      Your best: <span className={RECORD_YOURS_VALUE}>{record.yours.value}</span>
      {record.yours.when ? <span className="record-two:sr-only">{` · ${record.yours.when}`}</span> : ""}
    </>
  );
}

/**
 * One season record, a cell of the panel (see BOOK_COLS): the champion it was set on, the record
 * with its qualifier, who holds it (by name, in their colours: the row's picture is the champion's),
 * the champion, role, K/D/A and date (in a two-line cell the role, K/D/A and date for screen readers
 * only), the value with its unit, and the viewer's own best. The whole cell opens the game over the
 * board (`/leaderboards?match=`, RecordGamePeek), with the way to the holder's Match History inside;
 * the streak, set over several games, and the public boards open none. Inside its own li (the cell,
 * which measures itself), so it is a div. Exported for its markup test (the states the demo never
 * shows).
 */
export function RecordRow({ record, player, champ, viewer }: { record: RecordView; player: (id: string) => BoardPlayer; champ: (id: string | null) => PortraitChampion | null; viewer: string | null }) {
  const { holder } = record;
  const p = holder ? player(holder.playerId) : null;
  const c = holder ? champ(holder.championId) : null;
  const href = holder?.href ?? null;
  const yours = yoursText(record, viewer);
  const role = holder?.role ? ROLE_LABELS[holder.role] : null;
  return (
    // The cell's column template, read by its row (a container query cannot style its own container).
    <div className={cn(BOOK_COLS, "h-full")}>
      <DataRow
        as="div"
        testId="season-record"
        data-record={record.id}
        density="two-line"
        // Top-aligned: a grid row is as tall as its taller cell, and each cell starts at its top padding.
        align="start"
        className="h-full record-two:min-h-11 record-two:py-1 pointer-coarse:record-two:min-h-11"
        lead={<RecordPicture record={record} holder={holder} champion={c} />}
        // Named by the record, so speech control finds it by the words on the row; the visible words are then not read twice.
        // Not prefetched: on the one page every visit draws the seven cells, and a prefetch of each game's Match History in view
        // would be a server render of its own (Vercel Active CPU); the game loads in full on the click anyway.
        link={
          href ? (
            holder?.game ? (
              <RecordGameLink matchId={holder.game.matchId} href={href}>
                {record.label}: open the game
              </RecordGameLink>
            ) : (
              <RowLink href={href} prefetch={false} testId="record-open">
                {record.label}: open the game
              </RowLink>
            )
          ) : null
        }
        figures={
          holder ? (
            // The value with its unit: top right over each other from a 20rem cell and in a two-line cell (across both its lines), at
            // the holder's line's end in a narrower cell, a line of its own (wrapping) under 16rem.
            <span data-testid="record-figure" className="col-[3/4] row-[2/3] flex min-w-0 flex-wrap items-baseline justify-end gap-x-1 @min-[20rem]/list:row-[1/span_2] @min-[20rem]/list:flex-col @min-[20rem]/list:items-end @min-[20rem]/list:gap-0 @min-[20rem]/list:self-start @max-[16rem]/list:col-[1/-1] @max-[16rem]/list:row-[5/6] @max-[16rem]/list:justify-start record-two:row-[1/span_2] record-two:flex-col record-two:items-end record-two:gap-0 record-two:self-center">
              {/* 18px on a 20px line, so beside the record's 20px line it adds no height to the row. */}
              <FigureCell testId="record-value" size={null} emphasis="strong" className="text-lg leading-5">
                {holder.value}
              </FigureCell>
              <span data-testid="record-unit" className="min-w-0 text-xs text-fg-muted @min-[20rem]/list:whitespace-nowrap">
                {/* A narrow cell breaks the unit after its "/" ("damage/" "min"), never inside a word. */}
                {holder.unit.split("/").map((part, i, all) => (i < all.length - 1 ? <Fragment key={i}>{part}/<wbr /></Fragment> : part))}
              </span>
            </span>
          ) : null
        }
        // The chevron on every row that opens a game (UD.L4: it showed only from 36rem, and hover was the only cue), never under 16rem.
        trail={href ? <ChevronRight aria-hidden className="col-[4/5] row-[1/span_3] size-4 self-center text-fg-subtle transition-transform duration-150 group-hover/row:translate-x-0.5 group-hover/row:text-fg-muted @max-[16rem]/list:hidden record-two:row-[1/span_2]" /> : null}
      >
        {/* The record and its qualifier: across the text and the figure in a cell under 20rem, the first line beside the figure from
            20rem. The two are shifted left by a separator's room inside a clipped edge: the qualifier's "·" shows beside the record,
            and is cut off with that room when the qualifier starts a line of its own. */}
        <span className="col-[2/4] row-[1/2] min-w-0 overflow-hidden text-sm @min-[20rem]/list:col-[2/3] @max-[16rem]/list:col-[1/-1] @max-[16rem]/list:row-[2/3] record-two:col-[2/3] record-two:self-end" data-testid="record-title">
          <span className="-ml-3 flex min-w-0 flex-wrap items-baseline">
            <span aria-hidden={href ? true : undefined} className="min-w-0 pl-3 font-semibold text-fg [overflow-wrap:anywhere]" data-testid="record-label">
              {/* The record in a few words in a two-line cell (the full label stays its name: the link's words, or read out here). */}
              <span className="record-two:hidden">{record.label}</span>
              <span className="hidden record-two:inline" aria-hidden>
                {record.short}
              </span>
              <span className="sr-only hidden record-two:inline">{record.label}</span>
            </span>
            {record.qualifier ? (
              <span className="relative min-w-0 pl-3 text-xs text-fg-muted [overflow-wrap:anywhere] record-two:@max-[24rem]/list:sr-only" data-testid="record-qualifier">
                <span aria-hidden className="absolute left-1">
                  ·
                </span>
                <span className="sr-only">, </span>
                {record.qualifier}
              </span>
            ) : null}
          </span>
        </span>
        {holder && p ? (
          // Who holds it, then the game and your best: a line each in a narrow cell (the holder beside the figure, the game and your
          // best across the row), one line in a two-line cell (the game's role, K/D/A and date read out there, not drawn).
          <span data-testid="record-game" className="contents record-two:col-[2/3] record-two:row-[2/3] record-two:flex record-two:min-w-0 record-two:flex-wrap record-two:items-baseline record-two:gap-x-1.5 record-two:self-start">
            <MemberCell look={p.look} name={p.name} avatar={false} nameTestId="record-holder" nameClassName="record-two:text-xs record-two:font-semibold" className="col-[2/3] row-[2/3] @max-[16rem]/list:col-[1/-1] @max-[16rem]/list:row-[3/4] record-two:text-xs" />
            {/* In a two-line cell the champion follows the holder (the streak, set over several games, has none: no "·" then); in one
                under 22rem (two cells a row under Recent form at 1366 and 1440) its portrait says which, and its name is read out. */}
            {c?.name ? (
              <span aria-hidden className="hidden text-xs text-fg-subtle record-two:inline record-two:@max-[22rem]/list:hidden">
                ·
              </span>
            ) : null}
            <span data-testid="record-context" className={cn("col-[2/4] row-[3/4] min-w-0 text-xs text-fg-muted @max-[16rem]/list:col-[1/-1] @max-[16rem]/list:row-[4/5]", c?.name ? "record-two:@max-[22rem]/list:sr-only" : "record-two:sr-only")}>
              {c?.name ?? null}
              {[role, holder.kda, holder.when].filter(Boolean).map((part, i) => (
                <span key={i} className="record-two:sr-only">
                  {c?.name || i > 0 ? " · " : ""}
                  {part}
                </span>
              ))}
            </span>
            {yours ? (
              <>
                <span aria-hidden className="hidden text-xs text-fg-subtle record-two:inline">
                  ·
                </span>
                <span data-testid="record-yours" className={RECORD_YOURS}>
                  {yours}
                </span>
              </>
            ) : null}
          </span>
        ) : (
          // Nobody holds it yet. In a two-line cell (the desktop's board) "No game yet" on the holder's line, so the cell keeps its
          // two lines, as a held record's does, and the sentence is read out: the sentence there took two lines of its own in an 18rem
          // cell (three-line cells), so an empty season's records stood 64px taller and pushed Recent form into pages at 1366 × 768
          // (1 Dec 2026, the new-season demo). The panel's title says which season has no game.
          <span className="col-[2/4] row-[2/3] text-sm text-fg-subtle @max-[16rem]/list:col-[1/-1] @max-[16rem]/list:row-[3/4] record-two:col-[2/3] record-two:text-xs record-two:self-start" data-testid="record-none">
            <span className="record-two:hidden">{RECORD_NONE}</span>
            <span className="hidden record-two:inline" aria-hidden>
              No game yet
            </span>
            <span className="sr-only hidden record-two:inline">{RECORD_NONE}</span>
          </span>
        )}
      </DataRow>
    </div>
  );
}

/**
 * The row's picture: the champion the record was set on (48px, 36px in a two-line cell); the streak,
 * set over several games, a tile with its mark; a dashed tile while nobody holds the record.
 * Decorative: the row names the champion in words.
 */
function RecordPicture({ record, holder, champion }: { record: RecordView; holder: RecordHolder | null; champion: PortraitChampion | null }) {
  return (
    <span aria-hidden className="col-[1/2] row-[1/span_3] self-start @max-[16rem]/list:row-[1/2] record-two:row-[1/span_2] record-two:self-center record-two:[&>*]:size-9!" data-testid="record-picture">
      {holder && champion ? (
        <ChampionPortrait champion={champion} size="md" className="ring-1 ring-border-strong/60" />
      ) : holder && record.id === "win-streak" ? (
        <span className="grid size-12 place-items-center rounded-md border border-border bg-surface-2 text-fg-subtle">
          <TrendingUp className="size-5" />
        </span>
      ) : (
        <ChampionPortrait champion={null} size="md" />
      )}
    </span>
  );
}

// ── Multikills ─────────────────────────────────────────────────────────────────────────────────

/*
  The multikill table (docs/TEAM_LEADERBOARDS.md, "The multikill score"): one panel, a row per
  active player with a place (20 or more games with counts), nobody else (25 Nov 2026: no "not
  placed yet" group, no "most of each" tiles). Its title says what the score is ranked by
  ("against the average for the same champions and roles"), its ⓘ the formula, how the averages are
  made and that queues are not adjusted for, and its foot how to read a score (100 = the average;
  scores within about 10 can swap on luck). Each row carries its own check (1 Dec 2026, the owner's
  request: a score that makes sense at a glance): the multikills made beside the average they are
  held to, so "49 against 42.3 → 111" reads off the row. By the board's own width:
    table   (from 26rem: every desktop window's board, 28.15rem at 1366 with the sidebar open, a
            tablet's) place · player and the most-played role's icon · games with counts · the
            doubles, triples, quadras and pentas (2× 3× 4× 5×, each multikill once at its largest,
            so they add up to Made: the owner's decision of 1 Dec 2026, "always display doubles,
            triples, quadras and pentas on desktop") · Made · Avg · Score. Fitted, not filled: the
            kinds in small figures in their own narrow columns, 6px apart, so the name keeps about
            6.5rem at 1366;
    wide    (from 36rem: 1920's 38.7rem board, a tablet's) the same columns, roomier, the kinds at
            the table's own size, 8px apart;
    narrow  (a phone) place · player and icon · Score on the first line; one line of words under it,
            across the row from under the place ("280 games · 49 multikills · avg 42.3 · 1 penta",
            the penta only when there is one), wrapping between items only; under 15rem (a phone at a large text size) the place and the
            Score on the first line, the name the row's whole width under them, then the words. The
            kinds stay in the Score's breakdown and the Peek.
  The Score is a button (the shared breakdown popover): the four lines that make it
  (multikill-breakdown.tsx). The Avg heading's tip and each cell's spoken words say what the average
  is. The role icon's ⓘ (hover, focus, tap) gives every position's share of the score's games. The
  row itself opens the player Peek; the name, the role and the Score keep their own presses above it
  (ROW_CONTROL). Places are plain numbers, first in gold, a shared place "4=" with its bracket, as on
  Recent form.
*/
const MK_COLS =
  "flex h-full flex-col [--dl-cols:1.75rem_minmax(0,1fr)_auto] " +
  "@min-[26rem]/list:[--dl-cols:1.75rem_minmax(0,1fr)_2.25rem_1.5rem_1.25rem_1rem_1rem_2.25rem_2.5rem_3rem] " +
  "@min-[36rem]/list:[--dl-cols:2rem_minmax(0,1fr)_3rem_repeat(4,2rem)_3.25rem_3.25rem_3.5rem]";
/**
 * The table's column gap: 6px on the table (the rows' and the headings' alike, over DataList's 10–12px), so the name keeps its room
 * beside ten columns in 1366's 28.15rem board; 8px from 36rem.
 */
const TABLE_GAP = "@min-[26rem]/list:gap-x-1.5! @min-[36rem]/list:gap-x-2!";
/** A cell of the table's own columns (hidden on a narrow board, where the line of words says the same). */
const TABLE_CELL = "hidden @min-[26rem]/list:block";
/** The kinds' figures: small on the table (each in its own narrow column), the table's own size from 36rem. */
const KIND_TEXT = "text-xs leading-5 @min-[36rem]/list:text-sm";
/** Each kind's heading and its words read out. */
const KIND_HEAD: Record<MultikillKey, { short: string; spoken: [string, string] }> = {
  double: { short: "2×", spoken: ["double kill", "double kills"] },
  triple: { short: "3×", spoken: ["triple kill", "triple kills"] },
  quadra: { short: "4×", spoken: ["quadra kill", "quadra kills"] },
  penta: { short: "5×", spoken: ["pentakill", "pentakills"] },
};
/** Where each cell goes on the table (the phone's three columns place only the Score). */
const COL = {
  games: "@min-[26rem]/list:col-[3/4]",
  double: "@min-[26rem]/list:col-[4/5]",
  triple: "@min-[26rem]/list:col-[5/6]",
  quadra: "@min-[26rem]/list:col-[6/7]",
  penta: "@min-[26rem]/list:col-[7/8]",
  made: "@min-[26rem]/list:col-[8/9]",
  average: "@min-[26rem]/list:col-[9/10]",
  score: "col-[3/4] @min-[26rem]/list:col-[10/11]",
} as const;

const mkHeads = (averageTip: string) => (
  <>
    <DataHead align="end" className="pr-1">
      #
    </DataHead>
    <DataHead>Player</DataHead>
    <DataHead align="end">Games</DataHead>
    {MULTIKILL_KEYS.map((k) => (
      <DataHead key={k} align="end">
        {KIND_HEAD[k].short}
      </DataHead>
    ))}
    <DataHead align="end">Made</DataHead>
    <DataHead align="end">
      {/* What the average is, on hover or a tap (the headings are aria-hidden: each Avg cell says it to screen readers; out of the tab
          order, as the rows' own words already say it). */}
      <InfoTip text={averageTip} tabIndex={-1} testId="multikill-average-head">
        Avg
      </InfoTip>
    </DataHead>
    <DataHead align="end" className="pr-1.5">
      Score
    </DataHead>
  </>
);

/** The season's multikill table; `className` places it on the page. */
export function Multikills({ records, player, className, cap }: { records: RecordsView; player: (id: string) => BoardPlayer; className?: string; /** A browser test's cap on the workspace's rows a page (rowsPerPageCap). */ cap?: number | null }) {
  const board = records.multikills;
  const ties = tieRuns(board.rows.map((r) => r.place));
  // How to read a score, always in view, right under the table: "100 = the average · Scores within about 10 can swap on luck", each
  // part whole where it fits and wrapping as a whole, its "·" ending the line of the part before it (never starting a line). The games
  // counted take the line's end from 35rem, or their own line on a phone's board.
  const legend = (
    <p className={cn(FOOT_NEXT, "flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 py-1.5 text-xs text-fg-muted", ROW_PAD_X)} data-testid="multikill-score-legend" data-ws-legend="" data-counting-rule={board.rule} data-counting-shown={board.ruleShown} data-cushion={board.cushion} data-average-basis={board.averageBasis}>
      {board.legend.map((part, i) => (
        <span key={part} className="min-w-0 @min-[26rem]/list:whitespace-nowrap" data-testid="multikill-legend-part">
          {i === 0 ? <span className="font-medium text-fg">{part}</span> : part}
          {i < board.legend.length - 1 ? <span className="text-fg-subtle"> ·</span> : null}
        </span>
      ))}
      {records.multikillShort ? (
        <span className="basis-full text-right text-fg-subtle @min-[26rem]/list:@max-[35rem]/list:hidden @min-[35rem]/list:ml-auto @min-[35rem]/list:basis-auto" data-testid="multikill-short">
          {records.multikillShort}
        </span>
      ) : null}
    </p>
  );
  return (
    <section id={SECTIONS.multikills} aria-labelledby="multikills-title" className={cn("flex min-w-0 flex-col", className)} style={fillRows(board.rows.length)} data-testid="multikills">
      <DataList
        columns={MK_COLS}
        className="flex-auto"
        testId="records-multikills"
        fill="equal-row"
        headsTestId="multikill-heads"
        headsClassName={cn("hidden @min-[26rem]/list:grid", TABLE_GAP)}
        heads={board.rows.length ? mkHeads(board.averageTip) : undefined}
        title={
          <BoardTitle
            id="multikills-title"
            icon={<Flame className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden />}
            aside={
              <InfoTip
                label="How the multikill score works"
                testId="multikill-explain"
                text={
                  <>
                    {board.explain.map((line, i) => (
                      <span key={i} className={cn("block", i > 0 && "mt-1.5")}>
                        {line}
                      </span>
                    ))}
                  </>
                }
              />
            }
            // How many of the season's games the counts come from: on the title's row on a board under 35rem (1366 and 1440, the
            // multikills' 28-31rem column), where beside the legend it took the legend a second line (Release 19: the board's chrome
            // was 150px against Recent form's 71, and with eight or nine players the row ran past the window); in the legend's line
            // from 35rem, where its parts and it fit one line.
            end={
              records.multikillShort ? (
                <span className="text-xs text-fg-muted" data-testid="multikill-short-title">
                  {records.multikillShort}
                </span>
              ) : null
            }
            endClassName="hidden @min-[26rem]/list:@max-[35rem]/list:flex"
            note={<span data-testid="multikill-basis">{board.basis}</span>}
            noteTestId="multikill-note-line"
            noteClassName="@min-[26rem]/list:@max-[35rem]/list:basis-full"
          >
            Multikills
          </BoardTitle>
        }
      >
        {/* No ranked player (a new season's first days): the line takes the board's room, its words centred in it, and the legend
            stays at the board's foot, so the board stretched to Recent form's height (equal-row) leaves no band under its legend
            (1 Dec 2026, the new-season demo: about 70px under it at 1366). It names the season, as the records' title does. */}
        {board.rows.length === 0 ? <EmptyState variant="row" testId="multikills-empty" className="flex-auto content-center" title={<>No active player has {formatCount(board.rankedFrom)} games with multikill counts in <span className="whitespace-nowrap">{records.seasonLabel}</span> yet.</>} /> : null}
        {board.rows.length ? (
          // A shorter table's rows share its spare room, up to 3.5rem each on average; the legend stays right under the last, the rest goes below it (board-fill.ts).
          // In the one-screen workspace a page of them at a time (paged-ranking.tsx); elsewhere every row. The legend follows the rows.
          <PagedRanking
            label="Multikill score ranking"
            pagerLabel="Multikill ranking pages"
            testId="multikill-rows"
            className={FILL_LIST}
            pagerTestId="multikills"
            region="multikills"
            words={PLAYER_WORDS}
            cap={cap}
            keys={board.rows.map((r) => r.playerId)}
            rows={board.rows.map((r, i) => <MultikillRowItem key={r.playerId} r={r} p={player(r.playerId)} tie={ties[i] ?? null} board={board} />)}
            legend={legend}
          />
        ) : (
          legend
        )}
      </DataList>
    </section>
  );
}

/** The most-played role's icon with its ⓘ (hover, focus or tap: every position's share), named by what it says; "role unknown" read out when no game recorded one. */
function RoleTip({ role }: { role: MultikillRow["role"] }) {
  if (role.kind === "unknown")
    return (
      <span className="sr-only" data-testid="multikill-role" data-role-kind="unknown">
        {role.label}
      </span>
    );
  return (
    <InfoTip
      label={role.label}
      testId="multikill-role"
      className="relative z-[2] shrink-0 no-underline pointer-coarse:-m-3 pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center"
      text={
        <>
          {role.rows.map((r) => (
            <span key={r.role ?? "unknown"} className="block tabular-nums">
              {r.text}
            </span>
          ))}
        </>
      }
    >
      <RoleMark role={role} />
    </InfoTip>
  );
}

const spokenKind = (k: MultikillKey, n: number) => `${formatCount(n)} ${KIND_HEAD[k].spoken[n === 1 ? 0 : 1]}`;

/**
 * One ranked player's row (MK_COLS): the place, the name with the role's icon, the games, the four
 * kinds (each multikill once, at its largest, adding up to Made), the multikills made, the average
 * for the same champions and roles and the Score button. The whole row opens the player's Peek;
 * screen readers hear the place, the name, the role, the games, the kinds, the multikills against
 * the average and the score.
 */
function MultikillRowItem({ r, p, tie, board }: { r: MultikillRow; p: BoardPlayer; tie: TiePosition | null; board: MultikillsView }) {
  const linked = !!p.profileHref;
  const cell = "row-[1/2] text-right text-sm tabular-nums";
  return (
    <DataRow
      testId="multikill-row"
      data-player-id={r.playerId}
      data-place={r.place}
      data-status={r.status}
      data-score={r.score}
      data-double={r.counts.double}
      data-triple={r.counts.triple}
      data-quadra={r.counts.quadra}
      data-penta={r.counts.penta}
      data-made={r.made}
      data-average={r.average}
      data-average-parts={r.averageParts}
      data-riot={`${r.riot.double},${r.riot.triple},${r.riot.quadra},${r.riot.penta}`}
      data-counted={r.counted}
      data-games={r.games}
      data-you={r.you || undefined}
      data-ws-row=""
      data-row-key={r.playerId}
      own={r.you}
      // Its height follows the roster (36-40px, the grid's --rank-row: Release 19), as Recent form's beside it.
      density="rank"
      className={cn("gap-y-0!", TABLE_GAP, FILL_ROW)}
      lead={<Place place={r.place} tie={tie} leader={r.place === 1} testId="multikill-place" className="col-[1/2] row-[1/2] self-center" />}
      link={linked ? <PeekRowLink playerId={p.id} name={p.name} profileHref={p.profileHref!} /> : null}
      figures={
        <>
          <span className={cn(TABLE_CELL, cell, COL.games, "text-fg")} data-testid="multikill-games">
            <span aria-hidden>{r.gamesText}</span>
            <span className="sr-only">{r.gamesSpoken}</span>
          </span>
          {MULTIKILL_KEYS.map((k) => (
            <span key={k} className={cn(TABLE_CELL, cell, KIND_TEXT, COL[k], k === "penta" && r.counts.penta ? "text-fg" : "text-fg-subtle")} data-testid="multikill-kind" data-kind={k}>
              {formatCount(r.counts[k])}
              <span className="sr-only"> {KIND_HEAD[k].spoken[1]}</span>
            </span>
          ))}
          <span className={cn(TABLE_CELL, cell, COL.made, "font-medium text-fg")} data-testid="multikill-made">
            {r.madeText}
            <span className="sr-only"> multikills</span>
          </span>
          <span className={cn(TABLE_CELL, cell, COL.average, "text-fg-muted")} data-testid="multikill-average">
            <span className="sr-only">against an average {r.averageSpoken} of </span>
            {r.average}
          </span>
          <span className={cn("row-[1/2] flex justify-end self-center", COL.score)} data-testid="multikill-score-cell">
            <BreakdownPopover
              trigger={
                <span className="text-lg font-semibold leading-6 text-fg" data-testid="multikill-score">
                  {r.score}
                </span>
              }
              triggerLabel={`Score ${r.score}: how it was worked out`}
              title={`${p.name} · multikill score`}
              testId="multikill-score-open"
              panelTestId="multikill-breakdown"
            >
              <MultikillBreakdownBody breakdown={r.breakdown} board={board} />
            </BreakdownPopover>
          </span>
        </>
      }
    >
      {/* The player as their card names them, and the role they mostly played in the score's games (its ⓘ: every position's share). */}
      {/* The name's longest word sets its least width (its text breaks between words, wrap-break-word over CardName's "anywhere"); where
          the name and the icon do not fit one line (a long one-word name in 1366's column), the icon wraps under the name rather than a
          word breaking. */}
      <span className="col-[2/3] row-[1/2] flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 self-center @max-[15rem]/list:col-[1/-1] @max-[15rem]/list:row-[2/3]" data-testid="multikill-player">
        <MemberCell look={p.look} name={p.name} avatar={false} you={r.you} readName={!linked} nameHref={p.profileHref ?? undefined} nameTestId="board-member-name" nameClassName="*:wrap-break-word" className="min-w-0" />
        <RoleTip role={r.role} />
      </span>
      {/* A phone's line of words under the row's first line: "280 games · 49 multikills · role avg 40.6 · 1 penta" (the table's columns say
          these from 26rem), across the row's whole width from under the place, so the owner's one line fits a 360–375px phone with a
          penta part (under the name alone it had 279px of the 287 it needed at 375). It wraps between items only, each whole, and each "·"
          ends the line of the item before it, never starting the next ("· 2 pentas" started a line until the owner's review of 25 Nov 2026). */}
      <span aria-hidden className="col-[1/-1] row-[2/3] flex min-w-0 flex-wrap gap-x-1.5 self-start text-xs tabular-nums text-fg-muted @max-[15rem]/list:row-[3/4] @min-[26rem]/list:hidden" data-testid="multikill-words">
        {r.words.map((w, i) => (
          <span key={i} className="whitespace-nowrap" data-word="">
            {w}
            {i < r.words.length - 1 ? <span className="text-fg-subtle"> ·</span> : null}
          </span>
        ))}
      </span>
      <span className="sr-only @min-[26rem]/list:hidden">{`${r.gamesSpoken}, ${r.madeText} multikills against an average ${r.averageSpoken} of ${r.average}${r.counts.penta ? `, ${spokenKind("penta", r.counts.penta)}` : ""}`}</span>
    </DataRow>
  );
}

// ── Milestones ─────────────────────────────────────────────────────────────────────────────────

/** A milestone's step, as the system marks rarities: plain, raised, violet, gold (never a state colour), on the champion's portrait. */
const TIER_RING = ["ring-1 ring-border", "ring-1 ring-border-strong", "ring-2 ring-violet/70", "ring-2 ring-gold/80"] as const;
/** What counts as a milestone (the board's ⓘ): the steps of both kinds, and where the rest are. */
const MILESTONES_TIP = "25, 50 or 100 games on one champion this season, or 100K, 500K or 1M mastery points on one. The rest are on players' profiles.";
/** The cells: one column, two from a 26rem panel (the desktop board's column beside the records); a hairline between neighbours, as the records'. */
const MILESTONE_CELLS = "grid grid-cols-[minmax(0,1fr)] border-t border-border/70 @min-[26rem]/list:grid-cols-2";
const MILESTONE_CELL = "relative isolate flex min-h-11 min-w-0 items-center gap-2.5 border-border/60 py-1 [&:not(:first-child)]:border-t @min-[26rem]/list:[&:nth-child(2)]:border-t-0 @min-[26rem]/list:[&:nth-child(odd)]:border-r";

/**
 * The milestones: the active players' most meaningful champion milestones (the highest step first,
 * each player's best before anyone's second, at most eight), as two-line cells like the records':
 * the champion's portrait ringed in the step's rarity, the player over the champion and the figure;
 * the rest counted, on the players' profiles. One presentation for both kinds (games on a champion
 * this season, mastery all-time), no fold.
 */
export function Milestones({ records, player, champ, className }: { records: RecordsView; player: (id: string) => BoardPlayer; champ: (id: string | null) => PortraitChampion | null; className?: string }) {
  const { items, more } = records.milestones;
  return (
    <section id={SECTIONS.milestones} aria-labelledby="milestones-title" className={cn("flex min-w-0 flex-col", className)} data-testid="milestones" data-ws-after="">
      <div className={cn(BOARD_PANEL, "flex flex-auto flex-col")} data-testid="records-milestones" data-ws-fill="equal-row">
        <BoardTitle
          id="milestones-title"
          icon={<Sparkles className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden />}
          aside={<InfoTip label="What counts as a milestone" text={MILESTONES_TIP} testId="milestones-tip" />}
          // The rest, counted at the title's end (on the players' profiles): a line of its own at the board's foot cost the desktop's one screen 28px.
          end={
            more ? (
              <span className="text-xs text-fg-muted" data-testid="milestones-more">
                {formatCount(more)} more on profiles
              </span>
            ) : null
          }
        >
          Milestones
        </BoardTitle>
        {items.length ? (
          // The rows of cells share the panel's spare room where it is the shorter of its grid row (board-fill.ts): two cells a row from 26rem.
          <ul aria-label="Milestones" className={cn(MILESTONE_CELLS, FILL_GRID, "@min-[26rem]/list:max-h-[calc(var(--fill-rows-wide)*3.5rem)]")} style={fillRows(items.length, Math.ceil(items.length / 2))} data-testid="milestones-list">
            {items.map((m) => (
              <MilestoneCell key={`${m.kind}|${m.playerId}|${m.championId}`} m={m} p={player(m.playerId)} champion={champ(m.championId)} />
            ))}
          </ul>
        ) : (
          <div className="border-t border-border/70">
            <EmptyState variant="row" testId="milestones-empty" title="No milestones among the active players yet." />
          </div>
        )}
      </div>
    </section>
  );
}

/** One milestone: the champion's portrait in the step's ring, the player (in their colours) over the champion and the figure. The cell opens the player's Peek. */
function MilestoneCell({ m, p, champion }: { m: MilestoneItem; p: BoardPlayer; champion: PortraitChampion | null }) {
  const linked = !!p.profileHref;
  const name = champion?.name ?? m.championId;
  return (
    <li className={cn(MILESTONE_CELL, ROW_PAD_X, linked && ROW_STATES)} data-testid="milestone" data-tier={m.tier} data-kind={m.kind} data-player-id={m.playerId}>
      {linked ? <PeekRowLink playerId={p.id} name={p.name} profileHref={p.profileHref!} /> : null}
      <span aria-hidden className={cn("flex shrink-0 rounded-md", TIER_RING[Math.min(m.tier, 3)])} data-testid="milestone-portrait">
        <ChampionPortrait champion={champion} size="sm" className="size-8!" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col" style={cardColourVars(p.look)}>
        <span className="min-w-0 text-sm leading-5 text-fg" aria-hidden={linked || undefined} data-testid="milestone-player">
          <CardName look={p.look} name={p.name} />
        </span>
        <span className="min-w-0 text-xs leading-4 text-fg-muted" data-testid="milestone-champion">
          {name} · <span className="tabular-nums text-fg">{m.short}</span> {m.unit}
          <span className="sr-only">
            , {m.value}, {m.milestone} milestone
          </span>
        </span>
      </span>
    </li>
  );
}
