/*
  CHAMPION INTEL in the Production check (scripts/live-check.mjs, championLookupFacts;
  docs/LIVE_VALIDATION.md, "What it checks"; docs/CHAMPION_INTEL.md): what the page shows, read in
  the page, and what the check asserts about it, apart from the browser so a unit test can hand it
  any state (src/server/ops/live-check-champion-lookup.test.ts).

  One page load of an ordinary champion (Ahri: her Q has a cooldown Riot's data gives) at the check's
  1440 × 900 and again with the window made 1920 × 1080; then, with no further request, 20 typed in
  the haste field, one ability's row opened, and the window of every champion opened from the
  champion's name and searched. Then Compare with Jinx (one request: the page builds the second
  champion on the server), read at 1440 × 900 on the aligned board; Swap (one request), read; and ✕
  on the first column (one request), which leaves Ahri alone again. Each read also takes the
  champion's builds and runes (from the global sample of public matches, streamed in after the
  abilities): whether they show, the three categories offered (Summoner's Rift when the address
  names none), the source line or the one line that says why there are none, held to /api/health's
  globalBuilds.collection (off: not collected yet), each part's choices, no word of the team's
  games, and no Riot ID or account id anywhere in them. The builds' shares, roles, win rates and
  categories are judged on popular champions (scripts/builds-facts.mjs). Where a step of Compare does not
  finish, only that step is judged (and fails, named); the steps after it never ran and are not. Then Matchup Intel's old address, which must land here in
  Compare with both champions and no lane (dropped on 1 Dec 2026). Each read also takes every row's range (docs/CHAMPION_INTEL.md, "Ranges"): whether one
  is shown, hidden since Riot changed the ability or none, Riot's numbers behind it and the words
  shown, so the check holds production's ranges to the reviewed rule (never a placeholder, never on
  the passive, the numbers shown Riot's own). Read in the page only: counts, true or false,
  px, numbers and the page's own fixed words; no name but champions' and abilities'.
*/

import { FEW_LINE, NONE_LINE, SOURCE_LINE } from "./builds-facts.mjs";

/** What the page shows, read in the page at its current size (Playwright's evaluate: self-contained). */
export function readChampionLookup() {
  const text = (el) => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  const panels = [...document.querySelectorAll('[data-testid="lookup-panel"]')];
  const shown = panels.filter((p) => p.offsetParent !== null);
  const panel = panels.find((p) => p.getAttribute("data-panel") === "1") ?? null;
  const rows = panel ? [...panel.querySelectorAll('[data-testid="lookup-ability"]')] : [];
  const values = (el) => (el?.getAttribute("data-values") ?? "").split(",").filter(Boolean).map(Number);
  const q = rows.find((r) => r.getAttribute("data-slot") === "Q");
  const p = rows.find((r) => r.getAttribute("data-slot") === "P");
  const qDetail = document.querySelector('[data-testid="lookup-pane"][data-slot="Q"], [data-testid="lookup-detail"][data-detail="Q"]');
  const boxes = shown.map((s) => s.getBoundingClientRect());
  // Compare's aligned board: each slot's row of the two columns at the same top (within a pixel).
  const rowTop = (n, slot) => document.querySelector(`[data-testid="lookup-panel"][data-panel="${n}"] [data-testid="lookup-ability"][data-slot="${slot}"]`)?.getBoundingClientRect().top ?? null;
  const levels = ["P", "Q", "W", "E", "R"].map((slot) => [rowTop(1, slot), rowTop(2, slot)]);
  // A champion's name shown whole: nothing cut, on one line (the Range's boxes on one top), at this size.
  const nameWhole = (el) => {
    const r = document.createRange();
    r.selectNodeContents(el);
    const tops = new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top)));
    return el.scrollWidth <= el.clientWidth + 1 && tops.size <= 1;
  };
  return {
    size: `${innerWidth}x${innerHeight}`,
    innerHeight,
    scrollHeight: document.documentElement.scrollHeight,
    heading: text(document.querySelector("main h1")),
    champion: panel?.getAttribute("data-champion") ?? null,
    name: text(panel?.querySelector('[data-testid="lookup-name"]')),
    source: text(document.querySelector('[data-testid="lookup-source"]')),
    slots: rows.map((r) => r.getAttribute("data-slot")).join(""),
    // Each row with a name, an icon (Riot's, or the key as its stand-in) and a cooldown line (numbers, or why there are none).
    complete: rows.filter((r) => text(r.querySelector('[data-testid="lookup-ability-name"]')) && (r.querySelector("img") || r.querySelector('[data-testid="lookup-icon-standin"]')) && (r.querySelector('[data-testid="lookup-base"]') || text(r.querySelector('[data-testid="lookup-no-number"]')))).length,
    haste: Number(panel?.querySelector('[data-testid="lookup-haste"]')?.getAttribute("data-haste") ?? "NaN"),
    qKind: q?.getAttribute("data-cooldown") ?? null,
    qBase: values(q?.querySelector('[data-testid="lookup-base"]')),
    qHasted: values(q?.querySelector('[data-testid="lookup-hasted"]')),
    // Opened: in place (the flow's fold), or on a desktop window in the pane beside the rows (one champion) or Compare's band (docs/CHAMPION_INTEL.md, "One screen on a desktop").
    qOpen: !!q?.querySelector("details[open]") || !!qDetail,
    qDescription: text((q?.querySelector("details[open]") ? q : qDetail)?.querySelector('[data-testid="lookup-description"]')).length,
    // The passive: why Riot's data gives no cooldown (its row's reason), the quiet dash shown, its words for a screen reader.
    passiveKind: p?.getAttribute("data-cooldown") ?? null,
    passiveDash: text(p?.querySelector('[data-testid="lookup-dash"]')),
    passive: text(p?.querySelector('[data-testid="lookup-no-number"]')),
    passiveHasted: !!p?.querySelector('[data-testid="lookup-hasted"]'),
    // The haste rule (the ⓘ beside the first champion's haste field) and what Riot's data does not hold (the abilities' ⓘ).
    rule: text(panel?.querySelector('[data-testid="lookup-rule"]')),
    limit: text(panel?.querySelector('[data-testid="lookup-data-limit"]')),
    // The champion's facts: Riot's attack range (a record from rules format 4 on); and the chips of what Riot's descriptions name.
    range: text(panel?.querySelector('[data-testid="lookup-range"]')),
    mechanics: panel?.querySelectorAll('[data-testid="lookup-mechanic"]').length ?? 0,
    // Each ability's slot key, a tile of its own: in the row (one champion) or in Compare's column of keys.
    slotKeys: [...document.querySelectorAll('[data-testid="lookup-slot-key"]')].filter((k) => k.offsetParent !== null).map((k) => text(k)).join(""),
    namesCut: shown.filter((s) => { const n = s.querySelector('[data-testid="lookup-name"]'); return n && !nameWhole(n); }).length,
    // The essential part of every panel shown: its haste field and its five rows.
    lastBottom: Math.round(Math.max(0, ...shown.flatMap((s) => [...s.querySelectorAll('[data-testid="lookup-ability"]')].map((r) => r.getBoundingClientRect().bottom)))),
    hasteBottom: Math.round(Math.max(0, ...shown.map((s) => s.querySelector('[data-testid="lookup-haste"]')?.getBoundingClientRect().bottom ?? 0))),
    panels: shown.length,
    sideBySide: boxes.length === 2 && Math.abs(boxes[0].top - boxes[1].top) <= 1 && Math.abs(boxes[0].width - boxes[1].width) <= 1,
    rowsLevel: shown.length === 2 && levels.every(([a, b]) => a !== null && b !== null && Math.abs(a - b) <= 1),
    // Elements in the page's main part that scroll on their own.
    scrollers: [...document.querySelectorAll("main *")].filter((e) => /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1).length,
    // Words a game-integrity rule refuses, and "verified", anywhere in the page's main text.
    timerWords: /\b(timer|countdown|ready at|ready in|verified)\b/i.test(text(document.querySelector("main"))),
    url: location.pathname + location.search,
    secondChampion: panels.find((p) => p.getAttribute("data-panel") === "2")?.getAttribute("data-champion") ?? null,
    // The first champion's builds and runes: "shown", "few", "unavailable", or null (no section).
    ...readBuilds(panel),
    // Each row's range, in each column (Compare's second column too; [] without one).
    abilityRanges: readRanges(panel),
    abilityRanges2: readRanges(panels.find((p) => p.getAttribute("data-panel") === "2") ?? null),
    // Compare: the two champions' builds slots on one row (level within a pixel); null with fewer than two drawn (a desktop
    // window's Abilities section hides the builds: two 0 × 0 boxes at the top read as level, and judged nothing).
    buildsLevel: (() => {
      const slots = shown.map((s) => s.querySelector('[data-testid="lookup-builds"]')).filter(Boolean).map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
      return slots.length === 2 ? Math.abs(slots[0].top - slots[1].top) <= 1 && Math.abs(slots[0].height - slots[1].height) <= 1 : null;
    })(),
    // A Riot ID ("Name#TAG") or an account id (a long unbroken token) anywhere in the builds sections, text or attributes (but a
    // choice's data-key: its stored ids, whose rune page writes its shards after a "#", "8100:…#5008,5008,5001").
    buildsIdentity: [...document.querySelectorAll('[data-testid="lookup-builds"]')].some((el) => {
      const said = [el.textContent ?? "", ...[...el.querySelectorAll("*")].flatMap((e) => [...e.attributes].filter((a) => a.name !== "data-key").map((a) => a.value))].join(" ");
      return /#[A-Za-z0-9]{2,5}\b/.test(said) || /[A-Za-z0-9_-]{60,}/.test(said);
    }),
  };

  /** Each row's range in a column: its status, what the item shows (words, with what a screen reader alone hears left out), Riot's numbers behind it and the ranks. */
  function readRanges(column) {
    const seen = (el) => {
      if (!el) return "";
      const copy = el.cloneNode(true);
      copy.querySelectorAll(".sr-only").forEach((e) => e.remove());
      return text(copy);
    };
    return [...(column?.querySelectorAll('[data-testid="lookup-ability"]') ?? [])].map((r) => {
      const item = r.querySelector('[data-testid="lookup-ability-range"]');
      return {
        slot: r.getAttribute("data-slot") ?? "",
        status: r.getAttribute("data-range-status") ?? "",
        kind: item?.getAttribute("data-range") ?? null,
        values: (item?.getAttribute("data-values") ?? "").split(",").filter(Boolean).map(Number),
        ranks: Number(item?.getAttribute("data-ranks") ?? "NaN"),
        shown: [...(item?.querySelectorAll("[data-range-value]") ?? [])].map((v) => Number((v.getAttribute("data-range-value") ?? "").replace(/,/g, ""))),
        text: seen(item),
      };
    });
  }

  /** The builds section of a column: its state, its category and the ones offered, its source line, its one line where it shows nothing, and each part. */
  function readBuilds(column) {
    const view = column?.querySelector('[data-testid="lookup-builds-view"]') ?? null;
    const choice = view?.querySelector('[data-testid="lookup-build-category"]') ?? null;
    return {
      buildsStatus: view?.getAttribute("data-status") ?? null,
      buildsCategory: view?.getAttribute("data-category") ?? null,
      // The categories offered, in order ("rift,arena,aram,mayhem"), and whether the address names one.
      buildsCategories: [...(choice?.querySelectorAll("[role=radio]") ?? [])].map((b) => b.getAttribute("data-value")).join(","),
      buildsAddressBuild: new URLSearchParams(location.search).has("build"),
      buildsLine: view?.querySelector('[data-testid="lookup-build-source"]')?.getAttribute("data-line") ?? "",
      buildsCurrentPatch: view?.querySelector('[data-testid="lookup-build-source"]')?.getAttribute("data-current-patch") ?? null,
      buildsState: text(view?.querySelector('[data-testid="lookup-build-state"] span')),
      // The retired team builds' words anywhere in the section (its tips' words included).
      buildsTeamWords: /in the team's matches|team's (?:stored )?(?:matches|games)|\bteammates?\b|Master\+|Ranked Solo\/Duo|Ranked Flex|Normal Draft|Highest win rate/i.test(view?.textContent ?? ""),
      buildsParts: [...(view?.querySelectorAll('[data-testid="lookup-build-part"]') ?? [])].map((r) => ({
        part: r.getAttribute("data-part") ?? "",
        status: r.getAttribute("data-status") ?? "",
        options: r.querySelectorAll('[data-testid="lookup-build-option"]').length,
        pictures: r.querySelectorAll('[data-testid="lookup-build-choice"] img, [data-testid="lookup-build-choice"] [role=img]').length,
      })),
    };
  }
}

/** The window of every champion, read in the page once it is open (and after a search typed in it). */
export function readChampionWindow() {
  const win = document.querySelector('[data-testid="lookup-picker"]');
  const grid = win?.querySelectorAll('[data-testid="lookup-picker-grid"] button[data-champion]') ?? [];
  const title = win?.querySelector('[data-testid="lookup-picker-all-title"]')?.textContent ?? "";
  const counted = Number(/·\s*(\d+)/.exec(title)?.[1] ?? "NaN");
  // On a desktop window the grid is paged by height (docs/CHAMPION_INTEL.md, "One screen on a desktop"): its region says every champion's count, a page's and the pages'.
  const region = win?.querySelector('[data-testid="lookup-picker-grid"][data-ws-region]');
  const paged = region ? { per: Number(region.getAttribute("data-per")), pages: Number(region.getAttribute("data-pages")), page: Number(region.getAttribute("data-page")) } : null;
  return { open: !!win, shown: region ? Number(region.getAttribute("data-total")) : grid.length, drawn: grid.length, paged, counted, first: grid[0]?.getAttribute("data-champion") ?? null, found: win?.querySelector('[data-testid="lookup-picker-count"]')?.textContent?.trim() ?? "" };
}

/** Riot's general rule, as the page writes it: base × 100 / (100 + haste), to two decimals. */
export const hasted = (base, haste) => Math.round(((base * 100) / (100 + haste)) * 100) / 100;

/** The public patch name ("26.23") of Data Dragon's numbering ("16.23"), as the page writes it. */
function publicPatch(patch) {
  const m = /^(\d+)\.(\d+)/.exec(patch ?? "");
  if (!m) return null;
  const major = Number(m[1]);
  return `${major >= 15 && major < 25 ? major + 10 : major}.${Number(m[2])}`;
}

/** The values a reach shows: one number where every rank has the same, else one per rank (shownReach in src/domain/champion-lookup/range.ts). */
const shownReach = (values) => (values.length > 0 && values.every((v) => v === values[0]) ? [values[0]] : values);

/**
 * Whether one column's ranges keep the reviewed rule (docs/CHAMPION_INTEL.md, "Ranges"): none on the
 * passive; a range shown only as "Range 970" (Riot's numbers, one per rank where they differ, each
 * above 50 and below 10,000, never smaller at a higher rank, as many as the ability's ranks, the
 * numbers drawn the ones behind it) or "Global"; an item only where the row says one is shown.
 * Returns what is wrong (empty when nothing is) and the counts.
 */
export function rangeProblems(ranges) {
  const wrong = [];
  for (const r of ranges ?? []) {
    const item = r.kind !== null;
    if (r.slot === "P" && (item || r.status === "shown")) wrong.push(`${r.slot}: a range on the passive`);
    if (item !== (r.status === "shown")) wrong.push(`${r.slot}: the item and the row's status disagree (${r.status})`);
    if (!item) continue;
    if (r.kind === "global") {
      if (r.text !== "Global") wrong.push(`${r.slot}: "${r.text}" for a global range`);
      continue;
    }
    if (r.kind !== "reach") {
      wrong.push(`${r.slot}: a range of kind ${r.kind}`);
      continue;
    }
    const v = r.values;
    if (!v.length || v.length !== r.ranks || !v.every((x) => Number.isFinite(x) && x > 50 && x < 10000) || !v.every((x, i) => i === 0 || x >= v[i - 1])) wrong.push(`${r.slot}: Riot's numbers ${v.join("/")} are not a reach for ${r.ranks} ranks`);
    if (shownReach(v).join(",") !== r.shown.join(",")) wrong.push(`${r.slot}: shows ${r.shown.join("/")} for Riot's ${v.join("/")}`);
    if (!/^Range \d[\d,]*(?: \/ \d[\d,]*)*$/.test(r.text)) wrong.push(`${r.slot}: "${r.text}" is not the range's words`);
  }
  const count = (s) => (ranges ?? []).filter((r) => r.status === s).length;
  return { wrong, shown: count("shown"), changed: count("changed"), self: count("self"), none: count("none") };
}

/**
 * What the check asserts: the page read at 1440 × 900 (`at`) and 1920 × 1080 (`wide`), after 20 typed
 * in the haste field and the Q's row opened (`hastedRead`), the window of every champion open (`all`)
 * and searched for "ahr" (`search`), a second champion added (`dual`, at 1440 × 900; undefined: not
 * judged), the two swapped (`swapped`) and the first column's ✕ pressed (`removed`; each undefined:
 * not judged), the step of those three that did not finish (`stopped`: "compare", "swap" or
 * "remove", read as that step's state; undefined: all finished), Matchup Intel's old address opened
 * (`legacy`), and /api/health's patch (`healthPatch`, Data Dragon's numbering; undefined: not
 * compared). Each fact: its name, PASS, FAIL or WARN, and what was found.
 */
export function championLookupVerdicts({ kind, champion, at, wide, hastedRead, all, search, dual, swapped, removed, stopped, legacy, healthPatch, healthGlobalBuilds }) {
  const out = [];
  const fact = (name, ok, detail) => out.push({ name: `${kind}: ${name}`, status: ok ? "PASS" : "FAIL", detail });
  const warn = (name, detail) => out.push({ name: `${kind}: ${name}`, status: "WARN", detail });
  // The page's heading is "Champions" since the owner's request of 1 Dec 2026 (Champion Intel before).
  fact(`Champions opens ${champion} under its own heading`, at.heading === "Champions" && at.champion === champion && at.name.length > 0, { heading: at.heading, champion: at.champion });
  const sourceOk = /^Riot Data Dragon \d+\.\d+\.\d+ · patch \d+\.\d+/.test(at.source);
  fact("the source line names Riot Data Dragon's version and its patch", sourceOk, { source: at.source });
  if (healthPatch !== undefined) {
    const shown = /patch (\d+\.\d+)/.exec(at.source)?.[1] ?? null;
    const game = publicPatch(healthPatch);
    const behind = /the game is on patch (\d+\.\d+)/.exec(at.source)?.[1] ?? null;
    fact("the abilities' patch is /api/health's, or the line says which patch the game is on", !!game && (shown === game || behind === game), { shown, game, behind });
  }
  if (at.slots === "") warn(`${champion}'s abilities are not on the page (not stored yet, or not readable): the page says so`, { slots: at.slots });
  else {
    fact("five abilities, Passive to R, each with its icon, its name and a cooldown line (numbers, or why there are none)", at.slots === "PQWER" && at.complete === 5, { slots: at.slots, complete: at.complete });
    fact("each ability's slot key is a tile of its own, P to R", at.slotKeys === "PQWER", { keys: at.slotKeys });
  }
  fact("the passive shows a quiet dash for the cooldown Riot's data does not give (said in words to a screen reader), and gets no haste", at.passiveKind === "passive-not-in-ddragon" && at.passiveDash === "—" && at.passive.includes("No cooldown in Riot's data") && !hastedRead.passiveHasted, { kind: at.passiveKind, dash: at.passiveDash, hasted: hastedRead.passiveHasted });
  if (at.qKind !== "per-rank") warn(`${champion}'s Q has no cooldown in Riot's data on this patch (${at.qKind}): the haste fact is not judged`, { q: at.qKind });
  else {
    const want = at.qBase.map((b) => hasted(b, 20));
    fact("20 typed in the haste field gives the Q's cooldown per rank by base × 100 / (100 + haste), the base kept, and the address keeps it", hastedRead.haste === 20 && hastedRead.qHasted.length === at.qBase.length && hastedRead.qHasted.every((v, i) => v === want[i]) && hastedRead.qBase.join() === at.qBase.join() && /[?&]haste=20(&|$)/.test(hastedRead.url), { base: at.qBase, hasted: hastedRead.qHasted, want, url: hastedRead.url });
  }
  fact("an ability's row opens to Riot's description", hastedRead.qOpen && hastedRead.qDescription > 0, { open: hastedRead.qOpen, description: hastedRead.qDescription });
  if (at.slots !== "") {
    if (at.mechanics > 0) fact("the abilities' chips name what Riot's descriptions name", true, { mechanics: at.mechanics });
    else warn("no mechanics from Riot's descriptions on this patch", { mechanics: at.mechanics });
    if (/^\d[\d,]*$/.test(at.range)) fact("the champion's facts give Riot's attack range", true, { range: at.range });
    else warn("no attack range: the stored abilities are from before rules format 4 (the next game-data update reads them)", { range: at.range });
  }
  // Ranges (docs/CHAMPION_INTEL.md, "Ranges"): shown only under the reviewed rule. Until the first
  // game-data update after rules format 5 reads a champion, its records hold no range and none shows.
  if (at.slots !== "") {
    const r = rangeProblems(at.abilityRanges);
    fact(`${champion}'s ranges keep the reviewed rule: none on the passive, only Riot's numbers as "Range 970" (never a placeholder, one per rank where they differ) or "Global"`, r.wrong.length === 0, { wrong: r.wrong });
    if (r.shown > 0) fact(`${champion}'s ranges come from the reviewed table: some shown, the rest hidden since a change or not shown`, true, { shown: r.shown, changed: r.changed, self: r.self, none: r.none });
    else if (r.changed > 0) warn(`${champion}'s ranges wait for a review: Riot changed the abilities reviewed (none shown)`, { changed: r.changed, none: r.none });
    else warn(`no range shown for ${champion}: the stored abilities are from before rules format 5 (the next game-data update reads them), or none is reviewed`, { none: r.none, self: r.self });
  }
  fact("the haste field's ⓘ says the formula and what it leaves out; the abilities' ⓘ what Riot's data does not hold", /base × 100 \/ \(100 \+ haste\)/.test(at.rule) && /Ultimate haste isn't counted/.test(at.rule) && /no damage values or scaling/.test(at.limit), { rule: at.rule, limit: at.limit });
  fact("the champion's name is whole, on one line, at 1440 × 900 and 1920 × 1080", at.namesCut === 0 && wide.namesCut === 0, { cut: at.namesCut, wide: wide.namesCut });
  const overBy = (r) => r.scrollHeight - r.innerHeight;
  fact("one screen at 1440 × 900: the haste and the five abilities on it, folded, nothing scrolling inside", at.size === "1440x900" && at.lastBottom > 0 && at.lastBottom <= at.innerHeight && at.hasteBottom <= at.innerHeight && at.scrollers === 0, { lastBottom: at.lastBottom, hasteBottom: at.hasteBottom, innerHeight: at.innerHeight, scrollers: at.scrollers });
  fact("one screen at 1920 × 1080, no page scroll", wide.size === "1920x1080" && overBy(wide) <= 1, { overBy: overBy(wide), size: wide.size });
  // On a desktop window a page of portraits at a time: the page drawn whole, the pages holding every champion.
  const pagesWhole = !all.paged || (all.paged.per >= 1 && all.drawn === Math.min(all.paged.per, all.shown) && all.paged.pages === Math.ceil(all.shown / all.paged.per));
  fact("the window of every champion lists every champion on the roster: its count, at least 160, every portrait drawn (a page of what fits at a time on a desktop window)", all.open && all.shown === all.counted && all.shown >= 160 && pagesWhole, { shown: all.shown, counted: all.counted, drawn: all.drawn ?? all.shown, paged: all.paged ?? null });
  fact('its search finds a champion as typed ("ahr": Ahri first)', search.first === "Ahri" && /champions? found$/.test(search.found), { first: search.first, found: search.found });
  // A step that did not finish is named; it is judged on what the page showed, the steps after it are not judged at all.
  if (dual !== undefined || stopped !== undefined) fact("Compare, Swap and ✕ on the first column each finished (a step that did not is named; the steps after it are not judged)", stopped === undefined, { stopped: stopped ?? null });
  if (dual !== undefined) {
    fact("a second champion sits beside the first at 1440 × 900, both in the address, the five abilities of each on the screen", dual.panels === 2 && dual.sideBySide && /[?&]champion2=Jinx(&|$)/.test(dual.url) && dual.lastBottom > 0 && dual.lastBottom <= dual.innerHeight && dual.hasteBottom <= dual.innerHeight, { panels: dual.panels, sideBySide: dual.sideBySide, url: dual.url, lastBottom: dual.lastBottom, innerHeight: dual.innerHeight });
    fact("Compare is one aligned board: each ability's row of the two champions level, the names whole, nothing scrolling inside", dual.rowsLevel && dual.namesCut === 0 && dual.scrollers === 0, { rowsLevel: dual.rowsLevel, namesCut: dual.namesCut, scrollers: dual.scrollers });
    // Each column its own ranges, under the same rule, and no word comparing them (two neutral references).
    const second = rangeProblems(dual.abilityRanges2);
    const first = rangeProblems(dual.abilityRanges);
    fact("Compare: each column's ranges keep the reviewed rule, its own champion's, with no word comparing them", (dual.abilityRanges2 ?? []).length === 5 && second.wrong.length === 0 && first.wrong.length === 0, { wrong: [...first.wrong.map((w) => `1 ${w}`), ...second.wrong.map((w) => `2 ${w}`)], shown: [first.shown, second.shown] });
  }
  if (swapped !== undefined) {
    fact("Swap exchanges the two champions, each with its own haste, in the address", swapped.champion === "Jinx" && swapped.secondChampion === champion && /^\/lookup\?champion=Jinx&champion2=[^&]+&haste2=20$/.test(swapped.url), { champion: swapped.champion, second: swapped.secondChampion, url: swapped.url });
  }
  if (removed !== undefined) {
    fact("✕ on the first column leaves the second champion alone, as the first, its haste with it", removed.panels === 1 && removed.champion === champion && /^\/lookup\?champion=[^&]+&haste=20$/.test(removed.url), { panels: removed.panels, champion: removed.champion, url: removed.url });
  }
  // Builds and runes, from the global sample of public matches (docs/CHAMPION_INTEL.md, "Builds and runes";
  // docs/GLOBAL_BUILDS.md): for every signed-in account, held to /api/health's globalBuilds.collection.
  const game = publicPatch(healthPatch ?? null) ?? /patch (\d+\.\d+)/.exec(at.source)?.[1] ?? null;
  fact("the builds and runes are shown to every signed-in account: the builds, or one line saying why there are none", ["shown", "few", "none"].includes(at.buildsStatus ?? ""), { status: at.buildsStatus });
  if (at.buildsStatus !== null) {
    fact("the builds offer Summoner's Rift, Arena, ARAM and ARAM: Mayhem, opening on Summoner's Rift with no build= in the address", at.buildsCategories === "rift,arena,aram,mayhem" && at.buildsCategory === "rift" && !at.buildsAddressBuild, { categories: at.buildsCategories, category: at.buildsCategory, inAddress: at.buildsAddressBuild });
    fact("no word of the team's games, of Master+ or of the team's queues in the builds", !at.buildsTeamWords && !(dual?.buildsTeamWords ?? false), { at: at.buildsTeamWords, dual: dual?.buildsTeamWords ?? null });
    if (healthGlobalBuilds === "off") fact(`/api/health says the global builds' collection is off, and ${champion}'s builds say they are not collected yet, in one line`, at.buildsStatus === "none" && NONE_LINE.test(at.buildsState) && at.buildsParts.length === 0, { status: at.buildsStatus, line: at.buildsState });
    else if (healthGlobalBuilds === "on" || healthGlobalBuilds === "demo") {
      if (at.buildsStatus === "shown") {
        fact("the builds' source line says a global sample, its games, all regions and ranks and the patches counted together (the last 3), its current patch the game's", SOURCE_LINE.test(at.buildsLine) && (game === null || at.buildsCurrentPatch === game), { line: at.buildsLine, currentPatch: at.buildsCurrentPatch, game });
        const parts = at.buildsParts.map((r) => r.part);
        const ok = (r) => (r.status === "shown" ? r.options >= 1 && r.options <= 3 && (r.part === "skills" || r.part === "boots" || r.pictures > 0) : r.options === 0);
        fact("each part of the builds shows up to three choices as icons, or says why there are none", ["page", "spells", "skills", "start", "boots", "core", "build", "item4", "item5", "item6"].every((p) => parts.includes(p)) && at.buildsParts.every(ok), { parts: at.buildsParts.map((r) => `${r.part}:${r.status}:${r.options}`) });
      } else fact("the builds' one line says why there are none: not collected yet, or not enough games yet with the count", (at.buildsStatus === "none" ? NONE_LINE : FEW_LINE).test(at.buildsState) && at.buildsParts.length === 0, { status: at.buildsStatus, line: at.buildsState });
    } else if (healthGlobalBuilds === null) warn("/api/health does not say whether the global builds' collection is on (a deployment from before it said so)", { collection: null });
  }
  fact("the builds name no player: no Riot ID or account id in them, one champion or two", !at.buildsIdentity && !(dual?.buildsIdentity ?? false), { at: at.buildsIdentity, dual: dual?.buildsIdentity ?? null });
  if (dual !== undefined && dual.buildsLevel !== null) fact("Compare: each champion's builds on one row after R, level in both columns", dual.buildsLevel === true, { level: dual.buildsLevel });
  // Changed on 1 Dec 2026 (Champions, then Champion Intel, holds abilities and builds only): both champions, the old lane dropped (27 Nov to 1 Dec it was carried).
  fact("Matchup Intel's old address lands on Champions' Compare with both champions and no lane (champion, vs; role dropped)", legacy.url === "/lookup?champion=Riven&champion2=Mordekaiser" && legacy.champion === "Riven" && legacy.secondChampion === "Mordekaiser" && legacy.heading === "Champions", { url: legacy.url, champion: legacy.champion, second: legacy.secondChampion, heading: legacy.heading });
  fact("no timer, countdown, ready time or \"verified\" anywhere on the page", !at.timerWords && !hastedRead.timerWords, null);
  return out;
}
