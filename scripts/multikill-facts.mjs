/*
  LEADERBOARDS' MULTIKILL TABLE in the Production check (scripts/live-check.mjs, multikillFacts;
  docs/LIVE_VALIDATION.md, "What it checks"; docs/TEAM_LEADERBOARDS.md, "The multikill score"): the
  table read in the page, and its Score breakdown once opened, and what the check asserts about
  them, apart from the browser so a unit test can hand it any state
  (src/server/ops/live-check-multikills.test.ts).

  The score (1 Dec 2026, the owner's request and decision): 100 × (multikills + 20) ÷ (average + 20),
  the multikills each once at its largest, the average each game's champion in its position over the
  comparison pool, pulled towards its role's rate (the stored champion rates,
  src/domain/multikill-champion-rates.ts); where those could not be read, the games on each position ×
  that role's multikills per game (ROLE_RATE, src/domain/multikill-score.ts; MULTIKILL_ROLE_RATES here,
  a unit test keeps the two equal), and the board says so (its basis line, data-average-basis). So the
  check redoes every row's arithmetic from what the row itself shows: its Score from its shown Made and
  Avg, its Avg from its parts (each position's games and their rates added up), and on the desktop its
  four kinds, drawn, adding up to its Made.

  Read in the page only: counts, scores, places, rates, true or false, the role icon's accessible
  label as a pattern (matched in the page, never sent: it could only name a position, but the check
  keeps to counts) and the board's fixed words (the basis line, the column headings, the legend). No
  player's name, no address and no id leaves it.
*/

/** The cushion added to both sides of the score (MULTIKILL_CUSHION). */
export const MULTIKILL_CUSHION = 20;

/** Each role's multikills per game, and every position's (ALL) for a game with none (ROLE_RATE, season 16, measured 27 Nov 2026). */
export const MULTIKILL_ROLE_RATES = { TOP: 0.448, JUNGLE: 0.673, MID: 0.646, ADC: 0.96, SUPPORT: 0.145, ALL: 0.574 };

/**
 * What a role icon's accessible name says (recent-view.ts, roleView): the most-played position with its
 * share of the score's games ("Most played: Mid, 78% of 1,024 games": the count as format.ts writes
 * it, with a thousands separator from 1,000), a split ("Split: Top and Mid, 45% each") or an unknown
 * role. The page reads it as a pattern, handed in (readMultikillBoard runs in the page, self-contained).
 */
export const MULTIKILL_ROLE_LABEL = "^(Most played: (Top|Jungle|Mid|Bottom|Support), \\d{1,3}% of \\d{1,3}(,\\d{3})* games?|Split: .+, \\d{1,3}% each|Role unknown: .+)$";

/** True where a role icon's accessible name says what MULTIKILL_ROLE_LABEL allows. */
export const roleLabelNamed = (label) => new RegExp(MULTIKILL_ROLE_LABEL).test(label ?? "");

/** The table as the page shows it (self-contained, for evaluate; `rolePattern` is MULTIKILL_ROLE_LABEL). */
export function readMultikillBoard(rolePattern) {
  const board = document.querySelector("[data-testid=records-multikills]");
  if (!board) return { present: false };
  const num = (v) => (v === null || v === undefined || v === "" ? null : Number(String(v).replace(/,/g, "")));
  const ROLE_LABEL = new RegExp(rolePattern);
  const rows = [...board.querySelectorAll("[data-testid=multikill-row]")].map((r) => {
    const role = r.querySelector("[data-testid=multikill-role]");
    const roleLabel = role ? (role.getAttribute("aria-label") ?? role.textContent ?? "").trim() : "";
    // Each position's games and what they are held to (positions only, never a name): the champion rates' "MID:60:42060" (the games'
    // rates added up, in thousandths), or on role rates alone "MID:60×0.646" (the role's rate).
    const parts = (r.getAttribute("data-average-parts") ?? "").split(",").filter(Boolean).map((p) => {
      const c = /^([A-Z]+):(\d+):(\d+)$/.exec(p);
      if (c) return { role: c[1], games: Number(c[2]), rate: null, thousandths: Number(c[3]) };
      const m = /^([A-Z]+):(\d+)×([\d.]+)$/.exec(p);
      return m ? { role: m[1], games: Number(m[2]), rate: Number(m[3]), thousandths: Number(m[2]) * Math.round(Number(m[3]) * 1000) } : { role: null, games: null, rate: null, thousandths: null };
    });
    // The four kinds' cells as drawn (a cell the table hides has no width): the desktop's table draws all four.
    const drawn = ["penta", "quadra", "triple", "double"].map((k) => {
      const cell = r.querySelector(`[data-testid=multikill-kind][data-kind=${k}]`);
      return !!cell && cell.getBoundingClientRect().width > 0;
    });
    return {
      status: r.getAttribute("data-status"),
      place: num(r.getAttribute("data-place")),
      score: num(r.getAttribute("data-score")),
      shown: r.querySelector("[data-testid=multikill-score]")?.textContent?.trim() ?? null,
      // Penta, quadra, triple, double: each multikill once, at its largest (the row's own data).
      counts: ["data-penta", "data-quadra", "data-triple", "data-double"].map((k) => Number(r.getAttribute(k) ?? "0")),
      // The table's four kind cells, penta to double (their first text: the count; all four drawn on a 26rem table and wider).
      cells: ["penta", "quadra", "triple", "double"].map((k) => num(r.querySelector(`[data-testid=multikill-kind][data-kind=${k}]`)?.firstChild?.textContent?.trim() ?? null)),
      drawn,
      made: num(r.getAttribute("data-made")),
      madeCell: num(r.querySelector("[data-testid=multikill-made]")?.firstChild?.textContent?.trim() ?? null),
      average: num(r.getAttribute("data-average")),
      averageCell: num(r.querySelector("[data-testid=multikill-average]")?.lastChild?.textContent?.trim() ?? null),
      parts,
      counted: num(r.getAttribute("data-counted")),
      games: num(r.querySelector("[data-testid=multikill-games] [aria-hidden]")?.textContent ?? null),
      // Riot's own counters, double to penta (the board shows each multikill once, read from these).
      riot: (r.getAttribute("data-riot") ?? "").split(",").filter(Boolean).map(Number),
      leader: !!r.querySelector("[data-testid=multikill-place][data-leader]"),
      crown: !!r.querySelector("[aria-label='First place']"),
      // The role icon's accessible name says the most-played position (or that it is split or unknown): checked here, not sent.
      roleNamed: ROLE_LABEL.test(roleLabel),
      scoreButton: !!r.querySelector("button[data-testid=multikill-score-open][aria-haspopup=dialog]"),
      height: Math.round(r.getBoundingClientRect().height),
    };
  });
  const heads = board.querySelector("[data-testid=multikill-heads]");
  const legend = board.querySelector("[data-testid=multikill-score-legend]");
  // The headings as drawn: each heading's visible words (a hidden heading, or a hidden word of one, is left out; the Avg heading's tip,
  // read out by its own InfoTip only, too).
  const shownText = (h) => {
    const copy = h.cloneNode(true);
    copy.querySelectorAll(".sr-only").forEach((n) => n.remove());
    return (h.innerText !== undefined ? (copy.innerText ?? copy.textContent) : copy.textContent ?? "").replace(/\s+/g, " ").trim();
  };
  const drawnHeads = heads && heads.getBoundingClientRect().height > 0 ? [...heads.children].filter((h) => h.getBoundingClientRect().width > 0).map(shownText) : null;
  return {
    present: true,
    rows,
    // The column headings where they are drawn (a 26rem table and wider; a phone's rows say the same in words).
    heads: drawnHeads,
    basisLine: board.querySelector("[data-testid=multikill-basis]")?.textContent?.trim() ?? "",
    explained: !!board.querySelector("[data-testid=multikill-explain]"),
    // Its parts as drawn, each its own element ("100 = role average", "Scores within about 10 can swap on luck"; fixed words), its "·" left off.
    legend: legend ? [...legend.querySelectorAll("[data-testid=multikill-legend-part]")].map((c) => (c.textContent ?? "").replace(/\s+/g, " ").replace(/\s*·$/, "").trim()) : [],
    cushion: num(legend?.getAttribute("data-cushion")),
    // How Riot's counters are read: the board states it as data (its words are in the breakdown, drawn only while open).
    rule: legend?.getAttribute("data-counting-rule") ?? null,
    // What each game is held to: "champion" (the stored champion rates) or "role" (they could not be read; the basis line says so).
    basis: legend?.getAttribute("data-average-basis") ?? null,
    empty: !!board.querySelector("[data-testid=multikills-empty]"),
    // Nothing scrolling inside the page's main area (no inner scrollbar: 25 Nov 2026).
    scrollers: [...document.querySelectorAll("main *")].filter((e) => {
      const st = getComputedStyle(e);
      return /(auto|scroll)/.test(st.overflowY + st.overflowX) && (e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1);
    }).length,
    // Nothing folded on the page (25 Nov 2026): no Show all, no fold.
    folds: document.querySelectorAll("[data-testid=leaderboards] [data-fold], [data-testid=leaderboards] [data-testid$=show-all]").length + [...document.querySelectorAll("[data-testid=leaderboards] button")].filter((b) => /Show all/.test(b.textContent ?? "")).length,
  };
}

/** The open Score breakdown as the page shows it (self-contained, for evaluate): its figures only. */
export function readMultikillBreakdown() {
  const panel = document.querySelector("[data-testid=multikill-breakdown]");
  if (!panel) return { present: false };
  const n = (v) => (v === null || v === undefined || v === "" ? null : Number(String(v).replace(/,/g, "")));
  const calc = panel.querySelector("[data-testid=breakdown-calculation]");
  const made = panel.querySelector("[data-testid=breakdown-made]");
  const average = panel.querySelector("[data-testid=breakdown-average]");
  // "44 doubles", "1 quadra": each kind's count (the kind's word is fixed, not sent).
  const kinds = [...panel.querySelectorAll("[data-testid=breakdown-kind]")].map((k) => n(/^([\d,]+)/.exec((k.textContent ?? "").trim())?.[1] ?? null));
  // Each position's line, "280 Support games on these champions: 42.3, 0.151 a game" (role rates alone: "280 Support games × 0.145 =
  // 40.6"): its games, its rate and its figure, as the line states them as data (the position's word is fixed, not sent).
  const lines = [...panel.querySelectorAll("[data-testid=breakdown-average-line]")].map((l) => {
    const figure = l.getAttribute("data-average") ?? "";
    return { games: n(l.getAttribute("data-games")), rate: n(l.getAttribute("data-rate")), average: n(figure), digits: (figure.split(".")[1] ?? "").length };
  });
  // Scrolling inside the open panel (it should open whole at the check's sizes).
  const scrolls = [panel, ...panel.querySelectorAll("*")].filter((e) => /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1).length;
  return {
    present: true,
    score: n(panel.querySelector("[data-testid=breakdown-score]")?.textContent?.trim() ?? null),
    calc: calc ? { made: n(calc.getAttribute("data-made")), average: n(calc.getAttribute("data-average")), cushion: n(calc.getAttribute("data-cushion")), score: n(calc.getAttribute("data-score")) } : null,
    made: n(made?.getAttribute("data-made")),
    kinds,
    lines,
    total: n(average?.getAttribute("data-average")),
    basis: average?.getAttribute("data-basis") ?? null,
    luck: !!panel.querySelector("[data-testid=breakdown-luck]"),
    rule: !!panel.querySelector("[data-testid=breakdown-rule]"),
    scrolls,
    // Words of the retired score (points, typical results): true or false only.
    retired: /typical|points/i.test(panel.textContent ?? ""),
  };
}

/**
 * Where the keyboard is after leaving the open Score breakdown (self-contained, for evaluate): whether
 * it is still open, and whether the focus is on the first row's Score or on something after it in the
 * page's order (true or false only).
 */
export function readBreakdownFocus() {
  const trigger = document.querySelector("[data-testid=multikill-row] [data-testid=multikill-score-open]");
  const at = document.activeElement;
  const open = !!document.querySelector("[data-testid=multikill-breakdown]");
  const real = !!at && at !== document.body && at !== document.documentElement;
  return {
    open,
    onTrigger: !!trigger && at === trigger,
    afterTrigger: !!trigger && real && at !== trigger && !!(trigger.compareDocumentPosition(at) & Node.DOCUMENT_POSITION_FOLLOWING),
  };
}

/** The board's line under its heading: the same champions and roles, or (the champion rates could not be read) the role averages, said so. */
export const MULTIKILL_BASIS = { champion: "Ranked against the average for the same champions and roles.", role: "Ranked against the role averages: the champion averages couldn't be read just now." };

/** The legend's two parts, under the table, by what each game is held to. */
export const MULTIKILL_LEGEND_PARTS = { champion: ["100 = the average", "Scores within about 10 can swap on luck"], role: ["100 = role average", "Scores within about 10 can swap on luck"] };

/** The table's column headings as drawn, on every table from 26rem (every desktop window): the four kinds, Made and Avg. */
export const MULTIKILL_HEADS = [["#", "Player", "Games", "2×", "3×", "4×", "5×", "Made", "Avg", "Score"]];

/** Where a row's kinds are drawn as columns: the desktop's (and the tablet's) table; a phone's rows say the made in words. */
const KINDS_DRAWN = new Set(["desktop", "tablet"]);

/** Riot's counters (double, triple, quadra, penta) as each multikill once, at its largest, rarest first like the rows' counts. */
export function eventsOf(riot, rule) {
  const [d = 0, t = 0, q = 0, p = 0] = riot;
  const e = rule === "separate" ? [d, t, q, p] : [Math.max(0, d - t), Math.max(0, t - q), Math.max(0, q - p), p];
  return [e[3], e[2], e[1], e[0]];
}

/** The score's arithmetic, as a reader would do it: 100 × (multikills + cushion) ÷ (role average + cushion), rounded. */
export const scoreFrom = ({ made, average, cushion }) => Math.round((100 * (made + cushion)) / (average + cushion));

/**
 * An average from its parts, as the score works it out: each position's games' rates added up (the champion rates' thousandths, or
 * on role rates the games × the role's rate), added in thousandths, rounded half up to one decimal.
 */
export function averageFrom(parts) {
  const thousandths = parts.reduce((s, p) => s + (p.thousandths ?? p.games * Math.round(p.rate * 1000)), 0);
  return Math.round(thousandths / 100) / 10;
}

/**
 * What the check asserts about the table read by readMultikillBoard. Each verdict: its name, PASS,
 * FAIL or WARN, and what was found (counts only).
 */
export function multikillVerdicts({ kind, read }) {
  const out = [];
  const fact = (name, ok, detail) => out.push({ name: `${kind}: ${name}`, status: ok ? "PASS" : "FAIL", detail });
  if (!read?.present) {
    fact("the multikill table is on the page", false, { present: false });
    return out;
  }
  const basis = read.basis === "role" ? "role" : "champion";
  const legend = MULTIKILL_LEGEND_PARTS[basis].every((w) => (read.legend ?? []).includes(w));
  fact("the multikill table says what its score is ranked by (the average for the same champions and roles), explains it behind its ⓘ, and how to read a score (100 = that average; scores within about 10 can swap on luck)", read.basisLine === MULTIKILL_BASIS[basis] && read.explained && legend, { basis, line: read.basisLine === MULTIKILL_BASIS[basis], explained: read.explained, legend });
  // The champion rates are stored once a day and worked out once by a page when none are; a board on the role averages could not read them.
  if (basis === "role") out.push({ name: `${kind}: the multikill board holds each game to the average for the same champions and roles (it fell back to the role averages, and says so)`, status: "WARN", detail: { basis } });
  fact("nothing folded on Leaderboards: no Show all, no fold", read.folds === 0, { folds: read.folds });
  fact("nothing scrolls inside the page: no inner scrollbar", (read.scrollers ?? 0) === 0, { scrollers: read.scrollers ?? 0 });
  if (read.empty || read.rows.length === 0) {
    out.push({ name: `${kind}: skipped: no active player has 20 games with multikill counts this season (the table's rows)`, status: "WARN", detail: { rows: 0 } });
    return out;
  }
  if (read.heads) fact("the table's columns: place, player, games, the doubles, triples, quadras and pentas, the multikills made, the average and the Score", MULTIKILL_HEADS.some((h) => JSON.stringify(h) === JSON.stringify(read.heads)), { columns: read.heads.length });
  const rows = read.rows;
  const ranked = rows.every((r) => r.status === "ranked" && (r.counted ?? 0) >= 20);
  const byScore = rows.every((r, i) => i === 0 || (r.score <= rows[i - 1].score && (r.place === rows[i - 1].place) === (r.score === rows[i - 1].score)));
  const noGap = rows.every((r, i) => (i === 0 ? r.place === 1 : r.place === rows[i - 1].place || r.place === i + 1));
  const restrained = rows.every((r) => !r.crown && r.leader === (r.place === 1));
  fact("the multikill ranking: ranked players only (20+ games with counts), by score, a place shared exactly on equal scores, none skipped; first in gold, no crown", ranked && byScore && noGap && restrained, { rows: rows.length, ranked, byScore, noGap, restrained });
  fact("every row shows its score as a button that opens its breakdown", rows.every((r) => r.shown === String(r.score) && r.scoreButton), { rows: rows.length, withoutScore: rows.filter((r) => r.shown !== String(r.score)).length, withoutButton: rows.filter((r) => !r.scoreButton).length });
  const once = rows.filter((r) => r.riot?.length === 4 && read.rule && JSON.stringify(eventsOf(r.riot, read.rule)) !== JSON.stringify(r.counts)).length;
  fact("each row shows each multikill once, at its largest: Riot's counters read by the rule the board states", !!read.rule && rows.every((r) => r.riot?.length === 4) && once === 0, { rule: read.rule, rows: rows.length, different: once });
  // Made: the kinds added up (each once); under nested counting, Riot's doubles counter (a pentakill's counters nest down to one double).
  const madeWrong = rows.filter((r) => r.made !== r.counts.reduce((s, c) => s + c, 0) || (read.rule === "nested" && r.made !== r.riot?.[0])).length;
  fact("each row's multikills made are its kinds added up (Riot's doubles under nested counting)", madeWrong === 0, { rule: read.rule, rows: rows.length, different: madeWrong });
  // Avg, over exactly the row's games with counts: each position's games' rates added up. With the champion rates each position's rates
  // stay within a game's possible range (0 to 3 multikills a game on average); on role rates alone each is games × that role's rate.
  const rates = Object.entries(MULTIKILL_ROLE_RATES);
  const averageWrong = rows.filter((r) => {
    const parts = r.parts ?? [];
    const known = parts.every((p) => p.role && (basis === "champion" ? p.rate === null && p.thousandths !== null && p.thousandths >= 0 && p.thousandths <= (p.games ?? 0) * 3000 : rates.some(([role, rate]) => role === p.role && rate === p.rate)));
    return !parts.length || !known || parts.reduce((s, p) => s + (p.games ?? 0), 0) !== r.counted || averageFrom(parts) !== r.average;
  }).length;
  fact(basis === "champion" ? "each row's average is its games' rates on each position added up, over exactly its games with counts" : "each row's role average is its games on each position × that role's multikills per game", averageWrong === 0, { basis, rows: rows.length, different: averageWrong });
  const cushion = read.cushion === MULTIKILL_CUSHION;
  const scoreWrong = rows.filter((r) => r.made === null || r.average === null || scoreFrom({ made: r.made, average: r.average, cushion: MULTIKILL_CUSHION }) !== r.score).length;
  fact("each row's score reproduces from its multikills and average: 100 × (made + 20) ÷ (avg + 20)", cushion && scoreWrong === 0, { cushion: read.cushion, rows: rows.length, different: scoreWrong });
  const cells = rows.filter((r) => JSON.stringify(r.cells) !== JSON.stringify(r.counts) || r.games !== r.counted || r.madeCell !== r.made || r.averageCell !== r.average).length;
  fact("each row's cells are its own: games, kinds, multikills made and average", cells === 0, { rows: rows.length, different: cells });
  // The desktop's table (and the tablet's) draws the doubles, triples, quadras and pentas on every row (the owner's decision of 1 Dec
  // 2026), and the four drawn cells add up to the row's drawn Made.
  if (KINDS_DRAWN.has(kind)) {
    const hidden = rows.filter((r) => !(r.drawn ?? []).every(Boolean)).length;
    const unequal = rows.filter((r) => r.madeCell === null || (r.cells ?? []).some((c) => c === null) || r.cells.reduce((s, c) => s + c, 0) !== r.madeCell).length;
    fact("each row draws its doubles, triples, quadras and pentas, and they add up to its Made (2× + 3× + 4× + 5×)", hidden === 0 && unequal === 0, { rows: rows.length, hidden, unequal });
  }
  fact("each row's role icon is named by the most-played position over the score's games (or split, or unknown)", rows.every((r) => r.roleNamed), { rows: rows.length, unnamed: rows.filter((r) => !r.roleNamed).length });
  // A phone's row is two lines (the 44px Score's line, the words under it, which may wrap): 96px; the table's one line elsewhere.
  const limit = kind === "phone" ? 96 : 72;
  const tallest = Math.max(...rows.map((r) => r.height));
  fact(`compact rows: none taller than ${limit}px`, tallest <= limit, { rows: rows.length, tallest });
  return out;
}

/** What the check asserts about the first Score's breakdown (readMultikillBreakdown), against the row it opened from ({ score, made, average }). */
export function breakdownVerdicts({ kind, read, row }) {
  const out = [];
  const fact = (name, ok, detail) => out.push({ name: `${kind}: ${name}`, status: ok ? "PASS" : "FAIL", detail });
  if (!row || row.score === null || row.score === undefined) {
    out.push({ name: `${kind}: skipped: no Score to open (the breakdown)`, status: "WARN", detail: { rows: 0 } });
    return out;
  }
  if (!read?.present) {
    fact("the Score opens its breakdown", false, { present: false });
    return out;
  }
  const c = read.calc;
  const reproduces = !!c && c.cushion === MULTIKILL_CUSHION && c.score === row.score && read.score === row.score && c.made === row.made && c.average === row.average && scoreFrom(c) === row.score;
  fact("the breakdown's third line, 100 × (multikills + 20) ÷ (average + 20), is the row's and gives the score shown", reproduces, { shown: row.score, recomputed: c ? scoreFrom(c) : null, cushion: c?.cushion ?? null });
  const kinds = read.made === row.made && read.kinds.length > 0 === row.made > 0 && read.kinds.every((k) => k !== null && k > 0) && read.kinds.reduce((s, k) => s + (k ?? 0), 0) === row.made;
  fact("the breakdown's first line: the multikills made, the kinds adding up to them", kinds, { kinds: read.kinds.length });
  // Each line: its figure is its games × its rate a game (the rate is three decimals, the figure written to its own decimals: within the
  // rounding of both); the lines added up (as written) give the total, which is the third line's.
  const lineOk = read.lines.length > 0 && read.lines.every((l) => l.games !== null && l.rate !== null && l.average !== null && Math.abs(l.games * l.rate - l.average) <= 0.5 * 10 ** -l.digits + (read.basis === "champion" ? l.games * 0.0005 : 0) + 1e-9);
  const sum = Math.round(read.lines.reduce((s, l) => s + Math.round((l.average ?? 0) * 1000), 0) / 100) / 10;
  const games = read.lines.reduce((s, l) => s + (l.games ?? 0), 0);
  fact("the breakdown's average: a line per position (its games and their rate a game), adding up to the total the score uses", lineOk && read.total === row.average && (read.lines.length === 1 ? read.lines[0].average === read.total || Math.round(read.lines[0].average * 10) / 10 === read.total : sum === read.total) && games > 0, { basis: read.basis, lines: read.lines.length });
  fact("the breakdown says how far luck moves the score and how Riot's counters are read", read.luck && read.rule, { luck: read.luck, rule: read.rule });
  fact("the breakdown opens whole, with no scrollbar of its own", read.scrolls === 0, { scrolls: read.scrolls });
  fact("the breakdown says nothing of the retired score (points, typical results)", !read.retired, { retired: !!read.retired });
  return out;
}
/**
 * What the check asserts about the keyboard leaving the open breakdown (readBreakdownFocus after each
 * way out): Tab past its last control closes it and goes on after the Score (the next row), Shift+Tab
 * out of it closes it with the focus back on the Score, as if it came right after the Score in the page
 * (it is drawn at the page's end). Either reading null: not run (no Score, or it did not open by Enter).
 */
export function breakdownKeyboardVerdicts({ kind, forward, back }) {
  const name = `${kind}: the breakdown keeps the keyboard's place: Tab past its end closes it and goes on after the Score, Shift+Tab closes it back on the Score`;
  if (!forward || !back) return [{ name: `${kind}: skipped: the breakdown's keyboard order (no Score opened by Enter)`, status: "WARN", detail: { forward: !!forward, back: !!back } }];
  const ok = !forward.open && forward.afterTrigger && !back.open && back.onTrigger;
  return [{ name, status: ok ? "PASS" : "FAIL", detail: { forward: { open: forward.open, after: forward.afterTrigger }, back: { open: back.open, onScore: back.onTrigger } } }];
}
