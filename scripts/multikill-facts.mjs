/*
  LEADERBOARDS' MULTIKILLS BOARD in the Production check (scripts/live-check.mjs, multikillFacts;
  docs/LIVE_VALIDATION.md, "What it checks"; docs/TEAM_LEADERBOARDS.md, "The Multikills board"): the
  board read in the page, and what the check asserts about it, apart from the browser so a unit test
  can hand it any state (src/server/ops/live-check-multikills.test.ts).

  The board (10 Dec 2026, the owner's request): every active player's season multikills, each counted
  once at its largest (no multipliers), in three modes: Performance (additional multikills per 100
  games against other players on the same champions and roles, src/domain/multikill-performance.ts),
  Total and Rate (multikills per 100 counted games). So the check redoes what a reader can: each row's
  Total from its four kinds, its rate from its Total and counted games, the figure cell from the
  row's own figures (or an explicit word where it has none), and the order under the board's sort.

  Read in the page only: counts, figures, places, true or false and the board's fixed words (the
  headings, the mode names, the line under the heading). No player's name, no address and no id
  leaves it: the rows' player ids are compared in the page and never returned.
*/

/** The kinds and Total, as the headings and the cells name them (full words: never "2×"). */
export const MULTIKILL_COLUMNS = { double: "Double", triple: "Triple", quadra: "Quadra", penta: "Penta", total: "Total" };

/** The three modes, as the mode control names them, in its order. */
export const MULTIKILL_MODE_NAMES = { performance: "Performance", total: "Total", rate: "Rate" };

/** The line under the heading when the comparison data could not be read (recent-view.ts, MULTIKILL_LINE_NO_COMPARISON). */
export const MULTIKILL_NO_COMPARISON = "The comparison data couldn't be read just now, so nobody is placed on Performance.";

/** What a row's figure cell says where it has no figure (multikills.tsx, unplacedWords): the short words only. */
export const MULTIKILL_REASONS = [/^\d{1,3}(,\d{3})* of \d+ games$/, /^Too few games$/, /^No counts$/, /^Too little data$/, /^No data$/, /^—$/];

/** The board as the page shows it (self-contained, for evaluate). */
export function readMultikillBoard() {
  const board = document.querySelector("[data-testid=multikills]");
  if (!board) return { present: false };
  const num = (v) => (v === null || v === undefined || v === "" ? null : Number(String(v).replace(/,/g, "").replace("−", "-").replace(/^\+/, "")));
  const drawn = (el) => !!el && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0 && getComputedStyle(el).visibility !== "hidden";
  // The words drawn: each text node in a rendered element outside a visually hidden (1px, clipped) box, wherever the sr-only class is undone by a width.
  const words = (el) => {
    if (!el) return "";
    const clipped = (e) => { for (; e; e = e.parentElement) { const r = e.getBoundingClientRect(); if (r.width <= 1 && r.height <= 1 && getComputedStyle(e).overflow === "hidden") return true; } return false; };
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let text = "";
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const p = n.parentElement;
      if (!p || clipped(p) || (p.checkVisibility ? !p.checkVisibility() : getComputedStyle(p).display === "none")) continue;
      text += n.textContent;
    }
    return text.replace(/\s+/g, " ").trim();
  };
  const KINDS = ["double", "triple", "quadra", "penta", "total"];
  const rows = [...board.querySelectorAll("[data-testid=multikill-row]")].map((r) => {
    const figure = r.querySelector("[data-testid=multikill-figure]");
    const value = figure?.querySelector("[data-testid=multikill-figure-value]");
    const reason = figure?.querySelector("[data-testid=multikill-figure-reason]");
    const link = r.querySelector("a[data-testid=board-member-profile]");
    return {
      place: num(r.getAttribute("data-place")),
      unplaced: r.getAttribute("data-unplaced"),
      status: r.getAttribute("data-status"),
      // The row's own figures (its data), and its cells as drawn (their numbers).
      counts: KINDS.map((k) => num(r.getAttribute(`data-${k}`))),
      cells: KINDS.map((k) => num(r.querySelector(`[data-testid=multikill-kind][data-kind=${k}] [data-testid=multikill-kind-value]`)?.textContent ?? null)),
      cellsDrawn: KINDS.map((k) => drawn(r.querySelector(`[data-testid=multikill-kind][data-kind=${k}] [data-testid=multikill-kind-value]`))),
      // The kinds' visible labels on a phone's second line (hidden on a table, where the headings name them).
      labels: [...r.querySelectorAll("[data-testid=multikill-kind-label]")].filter(drawn).map((l) => (l.textContent ?? "").trim()),
      games: num(r.getAttribute("data-games")),
      counted: num(r.getAttribute("data-counted")),
      // The games played, as the row's own (never "21 of 43": the board's foot says once how many games carry counts).
      gamesShown: drawn(r.querySelector("[data-testid=multikill-games]")) && /^\d{1,3}(,\d{3})* games?$/.test(words(r.querySelector("[data-testid=multikill-games]"))) && num(words(r.querySelector("[data-testid=multikill-games]")).split(" ")[0]) === num(r.getAttribute("data-games")),
      rate: num(r.getAttribute("data-rate")),
      performance: num(r.getAttribute("data-performance")),
      comparison: r.getAttribute("data-comparison"),
      figureKind: figure?.getAttribute("data-figure") ?? null,
      figureReason: figure?.getAttribute("data-unplaced-reason") ?? null,
      figureText: value ? words(value) : null,
      figureValue: value ? num(words(value)) : null,
      reasonText: reason ? words(reason) : null,
      linked: !!link && /^\/players\/[^/?#]+/.test(link.getAttribute("href") ?? ""),
      // Nothing on a row opens a Peek or a dialog any more (10 Dec 2026): the name is a link, the row is not.
      opener: !!r.querySelector("[data-peek-row], [aria-haspopup=dialog], [data-row-link]") || r.hasAttribute("data-peek-row"),
      height: Math.round(r.getBoundingClientRect().height),
      twoLines: (() => {
        const kinds = r.querySelector("[data-testid=multikill-kinds]");
        const player = r.querySelector("[data-testid=multikill-player]");
        if (!kinds || !player || !drawn(kinds)) return false;
        return kinds.getBoundingClientRect().top >= player.getBoundingClientRect().bottom - 1;
      })(),
    };
  });
  const heads = [...board.querySelectorAll("[data-testid=multikill-head]")].map((h) => ({
    col: h.getAttribute("data-col"),
    sort: h.getAttribute("aria-sort"),
    button: !!h.querySelector("button"),
    shown: drawn(h) ? words(h) : null,
  }));
  const modes = [...board.querySelectorAll("[data-testid=multikill-modes] [role=radio]")].map((b) => ({ value: b.getAttribute("data-value"), name: words(b), checked: b.getAttribute("aria-checked") === "true" }));
  const grid = document.querySelector("[data-testid=leaderboards-grid]") ?? board;
  return {
    present: true,
    mode: board.getAttribute("data-mode"),
    sort: board.getAttribute("data-sort"),
    comparison: board.getAttribute("data-comparison"),
    rule: board.getAttribute("data-counting-rule"),
    line: (board.querySelector("[data-testid=multikill-line]")?.textContent ?? "").trim(),
    modes,
    heads,
    rows,
    // Short multipliers ("2×") anywhere on the board, its hidden words included.
    multipliers: /\b[2-5]\s?×/.test(board.textContent ?? ""),
    // No InfoTip, no ⓘ and no Peek anywhere on the boards (the season select and the record game's window stay).
    tips: grid.querySelectorAll("button[aria-describedby]").length + [...grid.querySelectorAll("button")].filter((b) => (b.textContent ?? "").trim() === "ⓘ").length,
    // The record game's window keeps its own (its cells are data-peek-row); the player Peek is gone from the boards.
    peeks: document.querySelectorAll("[data-testid=player-peek], [data-testid=form-row] [data-peek-row], [data-testid=multikill-row] [data-peek-row], [data-testid=milestone] [data-peek-row]").length,
    // On the public page the names are not links (no profile there).
    publicPage: location.pathname.startsWith("/public/"),
    empty: !!board.querySelector("[data-testid=multikills-empty]"),
  };
}

/** A figure as the board shows it (domain shownFigure): a whole number, halves away from zero, never −0. */
export const shownFigure = (v) => Math.sign(v) * Math.round(Math.abs(v)) || 0;

/** What a row is placed by under a sort (domain sortValue), or null. */
function sortValueOf(r, sort) {
  if (sort === "performance") return r.performance;
  if (sort === "rate") return r.rate;
  const i = ["double", "triple", "quadra", "penta", "total"].indexOf(sort);
  return i < 0 ? null : r.counts[i];
}

/**
 * What the check asserts about the board read by readMultikillBoard. Each verdict: its name, PASS,
 * FAIL or WARN, and what was found (counts only).
 */
export function multikillVerdicts({ kind, read }) {
  const out = [];
  const fact = (name, ok, detail) => out.push({ name: `${kind}: ${name}`, status: ok ? "PASS" : "FAIL", detail });
  if (!read?.present) {
    fact("the Multikills board is on the page", false, { present: false });
    return out;
  }
  const modes = read.modes ?? [];
  const modesOk = JSON.stringify(modes.map((m) => [m.value, m.name])) === JSON.stringify(Object.entries(MULTIKILL_MODE_NAMES)) && modes.filter((m) => m.checked).length === 1 && modes.find((m) => m.checked)?.value === read.mode;
  fact("the mode control offers Performance, Total and Rate, one chosen (the board's mode)", modesOk, { modes: modes.length, chosen: modes.filter((m) => m.checked).length });
  fact("no InfoTip, ⓘ or Peek on the boards", (read.tips ?? 0) === 0 && (read.peeks ?? 0) === 0, { tips: read.tips ?? 0, peeks: read.peeks ?? 0 });
  fact("no short multiplier (\"2×\") anywhere on the board: full labels", !read.multipliers, { multipliers: !!read.multipliers });
  const noComparison = read.comparison === "none";
  fact("the line under the heading says what the mode ranks by (or that the comparison data couldn't be read)", read.line.length > 0 && (!noComparison || read.mode !== "performance" || read.line === MULTIKILL_NO_COMPARISON), { comparison: read.comparison, line: read.line.length > 0 });
  if (noComparison) out.push({ name: `${kind}: the multikill comparison data was read (Performance places nobody without it, and says so)`, status: "WARN", detail: { comparison: read.comparison } });
  if (read.empty || read.rows.length === 0) {
    out.push({ name: `${kind}: skipped: no active player has a game with multikill counts this season (the board's rows)`, status: "WARN", detail: { rows: 0 } });
    return out;
  }
  // Headings: the four kinds and Total by their full names wherever drawn, each a sort button with aria-sort (the sorted one descending).
  const heads = read.heads ?? [];
  const kindHeads = Object.entries(MULTIKILL_COLUMNS).map(([col, label]) => ({ label, h: heads.find((x) => x.col === col) }));
  const headsOk = kindHeads.every(({ label, h }) => h && h.button && (h.sort === "descending" || h.sort === "none") && (h.shown === null || h.shown === label));
  const sorted = heads.filter((h) => h.sort === "descending").map((h) => h.col);
  fact("the headings: Double, Triple, Quadra, Penta and Total in full, each a sort button with aria-sort, the board's sort marked", headsOk && sorted.length === 1 && (sorted[0] === read.sort || (sorted[0] === "figure" && (read.sort === "performance" || read.sort === "rate"))), { headings: heads.length, sorted: sorted.length });
  const rows = read.rows;
  const totalWrong = rows.filter((r) => r.counts.some((c) => c === null) || r.counts[4] !== r.counts.slice(0, 4).reduce((s, c) => s + c, 0)).length;
  fact("each row's Total is its doubles, triples, quadras and pentas added up (each multikill once)", totalWrong === 0, { rows: rows.length, different: totalWrong });
  const cellsWrong = rows.filter((r) => r.cells.some((c, i) => c !== r.counts[i]) || !r.cellsDrawn.every(Boolean)).length;
  fact("each row draws its four kinds and Total, as its own figures", cellsWrong === 0, { rows: rows.length, different: cellsWrong });
  const rateWrong = rows.filter((r) => (r.counted > 0 ? r.rate !== shownFigure((100 * r.counts[4]) / r.counted) : r.rate !== null)).length;
  fact("each row's rate is 100 × Total ÷ its counted games, as a whole number", rateWrong === 0, { rows: rows.length, different: rateWrong });
  fact("each row shows its games played under the name", rows.every((r) => r.gamesShown && r.counted <= r.games), { rows: rows.length, without: rows.filter((r) => !r.gamesShown).length });
  // The figure: the mode's figure where the row is placed by it, an explicit word where it is not.
  const figureWrong = rows.filter((r) => {
    if (r.figureReason) return r.figureText !== null || !MULTIKILL_REASONS.some((re) => re.test(r.reasonText ?? ""));
    const v = r.figureKind === "performance" ? r.performance : r.rate;
    return v === null || r.figureValue !== v || (r.figureKind === "performance" && v > 0 && !r.figureText?.startsWith("+"));
  }).length;
  fact("each row's figure is its own (Performance signed, Rate per 100 games), or an explicit word where it has none (too few games, too little data)", figureWrong === 0, { rows: rows.length, different: figureWrong, unplaced: rows.filter((r) => r.figureReason).length });
  // The order under the sort: placed rows first, highest first, places shared exactly on equal figures and none skipped; then the rest.
  const placed = rows.filter((r) => r.place !== null);
  const firstUnplaced = rows.findIndex((r) => r.place === null);
  const tail = firstUnplaced < 0 || rows.slice(firstUnplaced).every((r) => r.place === null);
  const values = placed.map((r) => sortValueOf(r, read.sort));
  const ordered = values.every((v, i) => v !== null && (i === 0 || (v <= values[i - 1] && (placed[i].place === placed[i - 1].place) === (v === values[i - 1]))));
  const noGap = placed.every((r, i) => (i === 0 ? r.place === 1 : r.place === placed[i - 1].place || r.place === i + 1));
  fact("the order under the sort: placed rows by the sorted figure, a place shared exactly on equal figures, none skipped; the unplaced below", tail && ordered && noGap, { rows: rows.length, placed: placed.length, tail, ordered, noGap });
  if (read.publicPage) fact("the public page links no name", rows.every((r) => !r.linked), { rows: rows.length });
  else fact("each name links to the player's profile", rows.every((r) => r.linked), { rows: rows.length, without: rows.filter((r) => !r.linked).length });
  fact("no row opens a Peek or a dialog", rows.every((r) => !r.opener), { rows: rows.length, openers: rows.filter((r) => r.opener).length });
  // A phone's row: two lines (the name and figure; the kinds by their full names under them). A table's: one line.
  if (kind === "phone") {
    const full = rows.every((r) => JSON.stringify(r.labels) === JSON.stringify(Object.values(MULTIKILL_COLUMNS)) && r.twoLines);
    fact("phone rows: two lines, the kinds under the name by their full names", full, { rows: rows.length, different: rows.filter((r) => !r.twoLines || r.labels.length !== 5).length });
  }
  // A row may grow into its board's spare room up to 3.5rem (board-fill.ts) and its line: 60px on a table.
  const limit = kind === "phone" ? 80 : 60;
  const tallest = Math.max(...rows.map((r) => r.height));
  fact(`compact rows: none taller than ${limit}px`, tallest <= limit, { rows: rows.length, tallest });
  return out;
}
