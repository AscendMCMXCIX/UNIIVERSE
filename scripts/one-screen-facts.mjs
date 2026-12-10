/*
  ONE SCREEN in the Production check (scripts/live-check.mjs, oneScreenFacts; docs/LIVE_VALIDATION.md,
  "What it checks"): Release 16's promise that Leaderboards' four boards and a profile's Overview end
  within the window at 1440 × 900, 1920 × 950 (the owner's browser on a 1920 × 1080 screen) and 1920 ×
  1080, read in the page and judged apart from the browser
  so a unit test can hand it any state (src/server/ops/live-check-one-screen.test.ts).

  Leaderboards' names whole as well (the review's M4, with the team's real names): no word drawn
  across two lines. Since 25 Nov 2026 nothing on Leaderboards folds: the multikills' rows and the
  milestones' cells are all shown, with no Show all (the profile's pool keeps its fold).

  Since the review of 25 Nov 2026 the boards of a grid row leave no blank band: the shorter board's
  rows share its spare room, each up to 3.5rem (board-fill.ts), the rest under its last line, and the
  multikills' legend stays right under their last row.

  Room to spare under the sections (Release 19) follows the posture since 28 Nov 2026: in the flow,
  every section at least 12px above the page's own bottom padding (a warning under it); in the
  one-screen workspace (docs/RESPONSIVE.md, "One-screen desktop pages") the workspace's rule: the
  page does not scroll, every section ends above that padding and nothing in it scrolls, and each
  paged card keeps 12px to spare (since 30 Nov 2026, fit, don't fill: the card's foot at least 12px
  above the window's limit, or, its footer pinned to its foot in an equal-height layout, its rows
  12px above that footer). And no card or panel holds an empty band over 3rem (readHoles: a warning
  for now, docs/LIVE_VALIDATION.md).

  Read in the page only: positions in px, counts, true or false and the Show all's own words with
  their counts ("Show all 9 · 6 more"). No name, no address and no id leaves it: a broken word is
  counted, never quoted.
*/

import { WORKSPACE_MARGIN } from "./all-champions-workspace-facts.mjs";

/** The sections each page promises on its first screen, in reading order: [test id, what the report calls it]. */
export const ONE_SCREEN_SECTIONS = {
  leaderboards: [
    ["form-board", "Recent form"],
    ["records-multikills", "Multikills"],
    ["records-book", "Season records"],
    ["records-milestones", "Milestones"],
  ],
  profile: [
    ["season-figures", "Season performance"],
    ["ranked-progress", "Ranked progress"],
    ["recent-form", "Recent form"],
    ["champion-pools", "Roles & champion pools"],
  ],
};

/**
 * The boards whose rows are checked as all shown, or shown in part behind a Show all that says so: [board, its rows, its
 * Show all]. Leaderboards' boards fold nothing (25 Nov 2026): every row shown and no Show all is what passes there.
 */
const OVERVIEWS = {
  leaderboards: [
    ["records-multikills", "multikill-row", "multikill-show-all"],
    ["records-milestones", "milestone", "milestones-show-all"],
  ],
  profile: [["primary-pool", "pool-item", "primary-pool-fold"]],
};

/**
 * The boards whose rows share their spare room when they are the shorter of their grid row (25 Nov 2026,
 * the review: one blank band of up to 95px under the multikills at 1920 × 1080): [board, its rows, its
 * foot (a line right under the last row) or null]. Each row grows up to FILL_ROW_MAX_REM
 * (src/components/leaderboards/board-fill.ts); what is left beyond that goes under the last line.
 */
const FILLS = {
  leaderboards: [
    ["form-board", "[data-testid=form-row]", null],
    ["records-multikills", "[data-testid=multikill-row]", "[data-testid=multikill-foot]"],
    ["records-book", "[data-testid=season-records] > li", null],
    ["records-milestones", "[data-testid=milestone]", null],
  ],
  profile: null,
};
/** A row's most height when it grows into its board's spare room, in rem (board-fill.ts, FILL_ROW_MAX_REM). */
export const FILL_ROW_MAX_REM = 3.5;
/** The most room a board may leave under its last line while its rows could still grow, in px. */
export const FILL_SPARE_MAX = 24;

/** Where the names are read whole (the words of every text drawn in it): leaderboards only (its most-of-each tiles, held to one line, went on 25 Nov 2026). */
const WHOLE = {
  leaderboards: { root: "leaderboards", tiles: null },
  profile: null,
};

/** The page as it is drawn (self-contained, for evaluate): each section's box, and each overview's rows shown and in all. */
export function readOneScreen(input) {
  const { sections, overviews, whole, fills } = input;
  const shown = (el) => !!el && el.getBoundingClientRect().height > 0 && getComputedStyle(el).visibility !== "hidden";
  const boxes = sections.map(([id]) => {
    const el = document.querySelector(`[data-testid=${id}]`);
    if (!el) return { id, present: false };
    const b = el.getBoundingClientRect();
    return { id, present: true, top: Math.round(b.top + scrollY), bottom: Math.round(b.bottom + scrollY) };
  });
  const folds = overviews.map(([board, row, button]) => {
    const el = document.querySelector(`[data-testid=${board}]`);
    if (!el) return { board, present: false };
    const rows = [...el.querySelectorAll(`[data-testid=${row}]`)];
    const toggle = document.querySelector(`[data-testid=${button}]`);
    return { board, present: true, total: rows.length, shown: rows.filter(shown).length, button: shown(toggle), words: shown(toggle) ? (toggle.innerText ?? "").replace(/\s+/g, " ").trim() : null };
  });
  let words = null;
  const root = whole && document.querySelector(`[data-testid=${whole.root}]`);
  if (root) {
    // Each word of every text node, by the lines its boxes take (truncated text takes one).
    let broken = 0;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      for (const m of (n.textContent ?? "").matchAll(/\S+/g)) {
        range.setStart(n, m.index);
        range.setEnd(n, m.index + m[0].length);
        if (new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size > 1) broken++;
      }
    }
    const tiles = whole.tiles ? [...document.querySelectorAll(whole.tiles)].filter(shown) : [];
    const oneLine = tiles.filter((t) => Math.round(t.getBoundingClientRect().height / parseFloat(getComputedStyle(t).lineHeight)) <= 1 && t.getAttribute("title") === t.textContent).length;
    words = { broken, tiles: tiles.length, oneLine };
  }
  // Each board's room under its last line (its foot's, where it has one), the gap between its last row and its foot, and whether
  // its rows have grown as far as they may: their list at its cap (FILL_ROW_MAX_REM a row on average, the hairlines between them
  // included) or held taller by its content. Positions in px and counts only.
  const round = (n) => Math.round(n * 10) / 10;
  const spare = (fills ?? []).map(([board, row, foot]) => {
    const el = document.querySelector(`[data-testid=${board}]`);
    if (!el) return { board, present: false };
    const items = [...el.querySelectorAll(row)].filter(shown);
    if (!items.length) return { board, present: true, rows: 0 };
    const rows = items.map((r) => r.getBoundingClientRect());
    const last = Math.max(...rows.map((r) => r.bottom));
    const f = foot ? el.querySelector(foot) : null;
    const end = el.getBoundingClientRect().bottom - (parseFloat(getComputedStyle(el).borderBottomWidth) || 0);
    const list = items[0].parentElement;
    const cap = list ? parseFloat(getComputedStyle(list).maxHeight) : NaN;
    // A board in pages (its rows at their own height, whole rows a page: FILL_LIST stops growing them) may leave less than its
    // tallest row above its pager's footer (data-ws-foot), as every paged list may.
    const below = f ? f.getBoundingClientRect().bottom : last;
    const pager = el.querySelector("[data-ws-foot]");
    const paged = !!list && list.dataset.wsPaged !== undefined;
    return { board, present: true, rows: rows.length, spare: round(end - below), footGap: f ? round(f.getBoundingClientRect().top - last) : null, grown: !!list && Number.isFinite(cap) && list.getBoundingClientRect().height >= cap - 1, ...(paged && pager ? { paged: true, room: round(pager.getBoundingClientRect().top - below), row: round(Math.max(...rows.map((r) => r.height))) } : {}) };
  });
  // The page's own bottom padding (#content's): the room under the sections is measured above it (Release 19, ROOM_MIN).
  const content = document.getElementById("content");
  const pad = content ? Math.round(parseFloat(getComputedStyle(content).paddingBottom) || 0) : 0;
  // The one-screen workspace (the page carries data-workspace): what in #content scrolls (a window over the page aside), and
  // each drawn paged card's room to spare, in px: its foot above the window's limit (innerHeight less #content's padding), or,
  // its footer pinned to its foot (data-ws-pinned: an equal-height layout), that footer less the lowest drawn row before it.
  const workspace = !!document.querySelector("[data-workspace]");
  const scrolls = (el) => {
    const s = getComputedStyle(el);
    return (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1) || (/(auto|scroll)/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 1);
  };
  const scrollers = content ? [...content.querySelectorAll("*")].filter((el) => !el.closest("dialog") && scrolls(el)).length : 0;
  const margins = (content ? [...content.querySelectorAll("[data-ws-foot]")] : [])
    .filter((foot) => shown(foot) && !foot.closest("dialog"))
    .map((foot) => {
      const card = foot.closest("[data-ws-card]") ?? foot.parentElement;
      const rows = card ? [...card.querySelectorAll("[data-ws-row]")].filter((r) => shown(r) && r.compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING) : [];
      if (!rows.length) return null;
      if (foot.hasAttribute("data-ws-pinned") || foot.closest("[data-ws-frame]")) return round(foot.getBoundingClientRect().top - Math.max(...rows.map((r) => r.getBoundingClientRect().bottom)));
      return round(innerHeight - pad - card.getBoundingClientRect().bottom);
    })
    .filter((m) => m !== null);
  return { window: innerHeight, width: innerWidth, height: document.documentElement.scrollHeight, pad, boxes, folds, words, ...(fills ? { spare } : {}), workspace, scrollers, margins };
}

/**
 * The room the one-screen pages keep under their sections, above the page's own bottom padding, in px
 * (Release 19, the owner's request of 26 Nov 2026: no layout that depends on 2px of spare room). On
 * production a section ending in the window with less room is a warning, not a failure: real names
 * and rosters vary, and the window itself is the hard limit (the fact above).
 */
export const ROOM_MIN = 12;

/**
 * FIT, DON'T FILL (the owner's request of 30 Nov 2026; docs/RESPONSIVE.md, "One-screen desktop pages"): a card, a panel or a
 * workspace window is as tall as what it holds, the window's height a limit and never a target. The reasons a container may be
 * taller than its content, each a design choice made on purpose: an element marked data-ws-fill="<reason>" with one of these is
 * not read for holes (its descendants still are). A reason that is not here is reported, so a new exception is written down
 * with its reason before it passes (CLAUDE.md §7: a genuine exception goes into the check's own list, with its reason).
 */
export const FILL_REASONS = {
  "equal-row":
    "Cards side by side in one row share the row's height on purpose: Team Overview's lineup cards (the owner's equal-height player cards), Leaderboards' boards of a grid row (25 Nov 2026: no blank band, the shorter board's rows share the room) and Admin Branding's two image slots (their buttons on one baseline).",
  centred: "A frame that centres what it holds in the room it is given: Team Overview's lineup, centred in the window under the page's header.",
  canvas: "A canvas fitted to the window: Admin Previews' scaled device, as large as the room allows.",
  "docked-panel": "A drawer docked to the window's edge, as tall as the window: the Peek's panel beside a page.",
  panes: "Champion Stats' one window (All Champions until 1 Dec 2026; the owner's design of 27 Nov 2026, docs/STANDARDS.md): the open champion's pane beside the list, at the frame's foot, its lists paged to the window (the list's card is as tall as its ten rows since 1 Dec 2026).",
};

/** The empty band a card may hold before it is a hole, in rem (48px at a 16px root): a part's gap is at most 1.5rem, a row at least 2.5rem. */
export const HOLE_REM = 3;

/**
 * The holes in the drawn cards, panels and workspace windows (self-contained, for evaluate; e2e/workspace.ts' fits() and the
 * Production check): each one's empty vertical bands over `holeRem` (leading, between two marks, trailing), where a mark is
 * what a reader sees, inside the element's content box: a text's lines, a picture or a control, a rule, a small filled
 * shape, a card or a panel inside it (read on its own) and an element holding a height on purpose (data-ws-held: a paged
 * list held to its tallest page, a window that only grows while it is open). Such an element read for its own holes is read
 * against its natural height (its inline min-height let go): the hold's band is not a hole, a box stretched past its content
 * is, whether or not it carries a hold (a window's first height is its hold). A paged list on a page before its last may
 * leave up to a row and the guard under its rows (the pages are cut by whole rows). An element marked data-ws-fill with a
 * reason in `reasons` is not read; one with another reason is reported. Test ids, classes and px only, never text.
 */
export function readHoles(input = {}) {
  const { holeRem = 3, reasons = [], margin = 12 } = input;
  const root = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const least = holeRem * root;
  const CANDIDATE = "#content [data-ws-card], #content .rounded-card, #content .rounded-panel, dialog[open][data-size=workspace]";
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && (typeof el.checkVisibility !== "function" || el.checkVisibility({ visibilityProperty: true }));
  };
  const name = (el) => `${el.tagName.toLowerCase()}${el.getAttribute("data-testid") ? `[${el.getAttribute("data-testid")}]` : ""}.${[...el.classList].slice(0, 3).join(".")}`;
  const srOnly = (el) => {
    const s = getComputedStyle(el);
    return s.position === "absolute" && el.clientWidth <= 1 && el.clientHeight <= 1 && (s.clipPath.startsWith("inset(50%") || s.clip.startsWith("rect(0"));
  };
  const MARK = "img, svg, canvas, video, iframe, input, select, textarea, button, meter, progress, hr, [role=img], [role=progressbar]";
  const filled = (s) => (s.backgroundColor && !/rgba\(0, 0, 0, 0\)|transparent/.test(s.backgroundColor)) || (s.backgroundImage && s.backgroundImage !== "none");
  const bordered = (s) => ["Top", "Bottom", "Left", "Right"].some((side) => parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== "none");
  const out = [];
  // Drawn, and in the page's flow (an absolutely placed layer with a card's radius is a link's hit area over a card, not a card).
  const candidates = [...document.querySelectorAll(CANDIDATE)].filter((el) => shown(el) && (el.tagName === "DIALOG" || !/absolute|fixed/.test(getComputedStyle(el).position)));
  const isCandidate = new Set(candidates);
  for (const el of candidates) {
    const fill = el.getAttribute("data-ws-fill");
    if (fill !== null) {
      if (!reasons.includes(fill)) out.push(`${name(el)}: data-ws-fill="${fill}" is not a known reason`);
      continue;
    }
    const s = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    const top = box.top + (parseFloat(s.borderTopWidth) || 0) + (parseFloat(s.paddingTop) || 0);
    const bottom = box.bottom - (parseFloat(s.borderBottomWidth) || 0) - (parseFloat(s.paddingBottom) || 0);
    if (bottom - top < least) continue;
    const marks = [];
    const add = (t, b) => {
      const a = Math.max(t, top);
      const z = Math.min(b, bottom);
      if (z > a - 0.5) marks.push([a, Math.max(a, z)]);
    };
    // A fixed layer inside it (a popover, a toast) is not its content.
    const inLayer = (d) => {
      for (let at = d; at && at !== el; at = at.parentElement) if (getComputedStyle(at).position === "fixed") return true;
      return false;
    };
    const area = box.width * box.height;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === Node.TEXT_NODE) return n.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        const ds = getComputedStyle(n);
        if (ds.display === "none" || srOnly(n)) return NodeFilter.FILTER_REJECT;
        if (ds.position === "fixed") return NodeFilter.FILTER_REJECT;
        // A backdrop drawn behind everything (a splash's picture): absolutely placed over most of the box.
        if (ds.position === "absolute") {
          const r = n.getBoundingClientRect();
          if (r.width * r.height >= 0.9 * area) return NodeFilter.FILTER_REJECT;
        }
        // A card or a panel inside it is read on its own (its box is content here); so is an element holding a height on
        // purpose (data-ws-held, data-ws-fill): its box is the mark, and nothing under it is read again.
        if (isCandidate.has(n) || n.hasAttribute("data-ws-held") || n.hasAttribute("data-ws-fill")) {
          if (shown(n) && !inLayer(n)) {
            const r = n.getBoundingClientRect();
            add(r.top, r.bottom);
          }
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const range = document.createRange();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === Node.TEXT_NODE) {
        if (getComputedStyle(n.parentElement).visibility === "hidden") continue;
        range.selectNodeContents(n);
        for (const r of range.getClientRects()) if (r.width > 0 && r.height > 0) add(r.top, r.bottom);
        continue;
      }
      if (!shown(n) || inLayer(n)) continue;
      const r = n.getBoundingClientRect();
      const ns = getComputedStyle(n);
      if (n.matches(MARK) || ((filled(ns) || bordered(ns)) && r.height < least)) add(r.top, r.bottom);
      else if (bordered(ns) && r.width >= box.width / 2) {
        // A rule across it (a divider's border): the line itself.
        if (parseFloat(ns.borderTopWidth) > 0) add(r.top, r.top + parseFloat(ns.borderTopWidth));
        if (parseFloat(ns.borderBottomWidth) > 0) add(r.bottom - parseFloat(ns.borderBottomWidth), r.bottom);
      }
    }
    // A paged list on a page before its last: up to a row, the guard and the margin under its last row (whole rows a page).
    for (const region of [el, ...el.querySelectorAll("[data-ws-region]")]) {
      if (!region.hasAttribute("data-ws-region") || Number(region.getAttribute("data-page")) >= Number(region.getAttribute("data-pages"))) continue;
      const rows = [...region.querySelectorAll("[data-ws-row]")].filter(shown).map((r) => r.getBoundingClientRect());
      if (!rows.length) continue;
      const last = Math.max(...rows.map((r) => r.bottom));
      add(last, last + Math.max(...rows.map((r) => r.height)) + root + margin);
    }
    // An element holding a height on purpose (data-ws-held with its inline min-height: a window that only grows while it is
    // open, a paged list held to its tallest page) is read against its natural height, the hold let go for the moment: the band
    // the hold adds under its content is its own, never a hole, but a box taller than its content without the hold (a window
    // stretched to the screen, whose first height its hold records) is. Measured from the same content top (a centred window
    // moves as its hold goes).
    let end = bottom;
    if (el.hasAttribute("data-ws-held") && el.style.minHeight) {
      const hold = el.style.minHeight;
      el.style.minHeight = "";
      const natural = el.getBoundingClientRect().height;
      el.style.minHeight = hold;
      end = Math.min(bottom, top + natural - (box.height - (bottom - top)));
    }
    marks.sort((a, b) => a[0] - b[0]);
    const holes = [];
    let at = top;
    let first = true;
    for (const [t, b] of marks) {
      if (t - at > least) holes.push([Math.round(t - at), first ? "leading" : "between"]);
      first = false;
      at = Math.max(at, b);
    }
    if (!marks.length) holes.push([Math.round(bottom - top), "empty"]);
    else if (end - at > least) holes.push([Math.round(end - at), "trailing"]);
    if (holes.length) {
      const [px, where] = holes.reduce((a, b) => (b[0] > a[0] ? b : a));
      out.push(`${name(el)}: ${px}px ${where}`);
    }
  }
  return out;
}

/** The input readHoles takes on every page the check reads: the hole's least height and the data-ws-fill reasons. */
export const holesInput = () => ({ holeRem: HOLE_REM, reasons: Object.keys(FILL_REASONS), margin: WORKSPACE_MARGIN });

/**
 * Fit, don't fill (30 Nov 2026), as the Production check reports it: no card, panel or workspace window holds an empty band
 * over 3rem (readHoles). A failure since 1 Dec 2026: it began as a warning while real rosters and names showed what production
 * draws, and every check since #359's deploy read 0 holes on every page it reads (46413834934, 46434164956, 46465802161,
 * 46477660214, 46520538240), so a stretched card is now a regression the check stops (docs/LIVE_VALIDATION.md). The detail is
 * readHoles' own: test ids, classes and px only.
 */
export function holeVerdicts({ kind, holes }) {
  return [{ name: `${kind}: fit, don't fill: no card, panel or window holds an empty band over ${HOLE_REM}rem`, status: holes.length ? "FAIL" : "PASS", detail: holes.length ? { holes: holes.slice(0, 8) } : { holes: 0 } }];
}

/** The input readOneScreen takes for a page. */
export const oneScreenInput = (page) => ({ sections: ONE_SCREEN_SECTIONS[page], overviews: OVERVIEWS[page], whole: WHOLE[page], fills: FILLS[page] });

/** The numbers a Show all's words carry ("Show all 9 · 6 more", "Show all 26"): [all, more], either null where it says none. */
export function showAllCounts(words) {
  const all = /Show all (\d+)/.exec(words ?? "");
  const more = /(\d+) more/.exec(words ?? "");
  return [all ? Number(all[1]) : null, more ? Number(more[1]) : null];
}

/**
 * What the check asserts about a page read by readOneScreen at one window size: every section it
 * draws ends within the window (the essential ones must be drawn), and every overview that shows
 * fewer rows than it has says so in its Show all, with the true numbers; one that shows all has none.
 * Each verdict: its name, PASS, FAIL or WARN, and what was found (positions and counts only).
 */
export function oneScreenVerdicts({ page, size, read }) {
  const out = [];
  const fact = (name, ok, detail) => out.push({ name: `${size}: ${name}`, status: ok ? "PASS" : "FAIL", detail });
  const names = Object.fromEntries(ONE_SCREEN_SECTIONS[page].map(([id, name]) => [id, name]));
  const drawn = read.boxes.filter((b) => b.present);
  // The profile draws Recent form from five games and Ranked progress with a linked account: the season's card and the pools always.
  const essential = page === "leaderboards" ? ONE_SCREEN_SECTIONS.leaderboards.map(([id]) => id) : ["season-figures", "champion-pools"];
  const missing = essential.filter((id) => !drawn.some((b) => b.id === id));
  const below = drawn.filter((b) => b.bottom > read.window);
  fact(
    page === "leaderboards" ? "Leaderboards' four boards end within the window" : "the Overview's sections end within the window",
    missing.length === 0 && below.length === 0,
    { window: read.window, page: read.height, sections: drawn.length, missing: missing.map((id) => names[id]), below: below.map((b) => `${names[b.id]} ${b.bottom}px`), bottoms: Object.fromEntries(drawn.map((b) => [names[b.id], b.bottom])) },
  );
  for (const f of read.folds) {
    if (!f.present) continue;
    const label = page === "leaderboards" ? names[f.board] : "the primary pool";
    const [all, more] = showAllCounts(f.words);
    // The pool's Show all says the pool's size; the boards' say how many more as well.
    const says = f.button && all === f.total && (page === "profile" || more === f.total - f.shown);
    const ok = f.shown === f.total ? !f.button : says;
    fact(`${label}: ${f.shown === f.total ? "every row shown, no Show all" : "the rows not shown are behind a Show all that says how many"}`, ok, { rows: f.total, shown: f.shown, button: f.button, says: f.words ? [all, more] : null });
  }
  // The room under the sections (Release 19): a reading with the page's padding (the check's reader always has it). In the
  // one-screen workspace it is the workspace's rule (fits() in e2e/workspace.ts): the page does not scroll, every section ends
  // above the page's own bottom padding, nothing in it scrolls (each a failure), and each paged card keeps at least 12px to
  // spare (above the window's limit, or its rows above a footer pinned to its foot: under it a warning, as All Champions'
  // margin; past it a failure). In the flow it is as before.
  if (read.workspace && typeof read.pad === "number" && drawn.length) {
    const limit = read.window - read.pad + 0.5;
    const room = Math.min(...drawn.map((b) => read.window - read.pad - b.bottom));
    fact("room to spare in the workspace: the page does not scroll, every section ends above the page's own bottom padding, nothing in it scrolls", read.height <= read.window && drawn.every((b) => b.bottom <= limit) && read.scrollers === 0, { window: read.window, page: read.height, room, pad: read.pad, scrollers: read.scrollers });
    const margins = read.margins ?? [];
    if (margins.length) {
      const least = Math.min(...margins);
      out.push({ name: `${size}: room to spare in the workspace: each paged card ends at least ${WORKSPACE_MARGIN}px above the window's limit (or its rows above a footer pinned to its foot)`, status: least >= WORKSPACE_MARGIN ? "PASS" : least >= 0 ? "WARN" : "FAIL", detail: { margins, min: WORKSPACE_MARGIN } });
    }
    if (read.holes) out.push(...holeVerdicts({ kind: size, holes: read.holes }));
  } else if (typeof read.pad === "number" && drawn.length) {
    const room = Math.min(...drawn.map((b) => read.window - read.pad - b.bottom));
    out.push({ name: `${size}: room to spare: every section ends at least ${ROOM_MIN}px above the page's own bottom padding`, status: room >= ROOM_MIN ? "PASS" : "WARN", detail: { room, min: ROOM_MIN, pad: read.pad } });
  }
  if (read.words) {
    const w = read.words;
    fact("names whole: no word broken across two lines", w.broken === 0 && w.oneLine === w.tiles, { broken: w.broken, tiles: w.tiles, oneLine: w.oneLine });
  }
  if (read.spare) {
    // A board with rows (an empty one says so in a line): its last line within 24px of its end, unless its rows have grown as far as
    // they may (then the rest is under the last line, by design); a foot right under the last row (its hairline between them).
    const boards = read.spare.filter((b) => b.present && b.rows > 0);
    // A paged board: less than its tallest row free above its pager's footer (whole rows a page) is no band.
    const banded = boards.filter((b) => b.spare > FILL_SPARE_MAX && !b.grown && !(b.paged && b.room < b.row));
    const footApart = boards.filter((b) => b.footGap !== null && b.footGap !== undefined && (b.footGap > 4 || b.footGap < -1));
    fact(
      "no blank band in a board: the shorter board's rows share its spare room (its last line within 24px of its end, its rows grown to 3.5rem on average, or in pages less than a row above its pager), the multikills' foot right under their last row",
      banded.length === 0 && footApart.length === 0,
      { boards: boards.length, banded: banded.map((b) => `${names[b.board]} ${b.spare}px`), footApart: footApart.map((b) => `${names[b.board]} ${b.footGap}px`), spare: Object.fromEntries(boards.map((b) => [names[b.board], b.spare])) },
    );
  }
  return out;
}

/**
 * A workspace page's paged lists, as the Production check reads them (scripts/live-check.mjs, workspacePageFacts): each drawn
 * `[data-ws-region]` with its figures (data-per, data-page, data-pages, data-total; NaN where one is not drawn). A list writes
 * its row budget to the address once it has measured (a server render), and draws `data-per` only once the page of that size
 * has arrived: a region without it has not settled, and is a fact of its own (named), not pages worked out from NaN.
 * Each verdict: its name, PASS, FAIL or WARN, and what was found (the regions' names and figures only).
 */
export function workspaceRegionVerdicts({ kind, name, regions }) {
  const whole = (r) => [r.per, r.page, r.pages, r.total].every(Number.isFinite);
  const settled = regions.filter(whole);
  const unsettled = regions.filter((r) => !whole(r)).map((r) => r.region);
  const out = [
    {
      name: `${kind}: ${name}: its paged lists settle at the window's page size (each drawn with its page size)`,
      status: regions.length > 0 && unsettled.length === 0 ? "PASS" : "FAIL",
      detail: { regions: regions.length, unsettled },
    },
  ];
  const holds = settled.every((r) => r.per >= 1 && r.page >= 1 && r.page <= r.pages && r.pages === Math.max(1, Math.ceil(r.total / r.per)));
  const pagesName = `${kind}: ${name}: the pages hold every row (pages = total / per, rounded up)`;
  if (regions.length > 0 && settled.length === 0) out.push({ name: pagesName, status: "WARN", detail: "not checked: no paged list settled" });
  else out.push({ name: pagesName, status: regions.length > 0 && holds ? "PASS" : "FAIL", detail: settled });
  return out;
}
