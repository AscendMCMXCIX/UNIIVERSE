/*
  CHAMPION INTEL's builds and runes in the Production check (scripts/live-check.mjs,
  buildsChampionFacts; docs/LIVE_VALIDATION.md, "What it checks"; docs/GLOBAL_BUILDS.md, "What the
  page shows"): the builds come from the global sample of public matches, never the team's games,
  and the page is held to /api/health's one flag, `globalBuilds.collection`:

  - "off" (the collection switched off until the owner's steps are done): one popular champion
    opened (never a member's: the list is fixed, POPULAR_CHAMPIONS), its builds the compact "not
    collected yet" line in Summoner's Rift, in Arena and in ARAM, ARAM: Mayhem's one line, the four
    categories offered, and no word of the team's games;
  - "on": popular champions opened two at a time (at most two page loads) until one shows Summoner's
    Rift builds; then its source line (a global sample, its games, all regions and ranks or how many
    regions are counted, the patches counted together: "last 3 patches"), its current patch the one
    /api/health names, and its ⓘ (the ranked ladders of every tier, not every game, the team's own
    games no part), its default role
    (the largest share), the roles' shares, largest first, each part's shape (up to three choices,
    each from 10 games and 5% of its part, most common first, shares that add up, a win rate only from
    100 games, as shown and of the choice's own, with its likely range in its ⓘ, "Most
    common" only where the page says it is clear), Arena (chosen in the page: no win rate at all,
    the line that says why), ARAM (chosen in the page, since 1 Dec 2026: Summoner's Rift's parts
    with no role, win rates as on the Rift, and the line saying it is the Howling Abyss's ARAM, never
    ARAM: Mayhem) and ARAM: Mayhem's line;
  - Compare shows Summoner's Rift's parts a group at a time (Runes, Early items, Full build): the
    check reads each group in the page (no request) and judges the parts of all three, each group's
    rows level in both columns;
  - LIVE_LOCAL=1: the in-memory demo, whose seeded counts are shown while its flag says "off"
    ("demo"): Thresh and Jinx, as "on" (Jinx has ARAM builds).
  The rules are the page's (BUILD_RULES, held equal to src/domain/global-builds.ts by the unit test).
  Read in the page only: counts, true or false and the page's fixed words. The champions are popular
  ones chosen here, so naming them names no one.
*/

/** The page's rules (src/domain/global-builds.ts; the unit test holds them equal). */
export const BUILD_RULES = { show: 100, small: 500, part: 50, optionGames: 10, optionShare: 0.05, options: 3, winGames: 100 };
/** The categories as the page names them (src/domain/global-builds-words.ts CATEGORY_LABELS; the unit test holds them equal). */
export const CATEGORY_NAMES = { rift: "Summoner's Rift", arena: "Arena", aram: "ARAM", mayhem: "ARAM: Mayhem" };
/**
 * The source line: Summoner's Rift's (since 1 Dec 2026) "Ranked Solo/Duo sample", its games, all regions (or how many of
 * the 15 are counted), the rank group shown (All ranks by default); ARAM's and Arena's "Global sample", its games, all
 * regions and ranks (or how many regions); then the patches counted together ("last 3 patches", or 2 early in a season;
 * one or two named where those are what has games).
 */
export const SOURCE_LINE = /^(?:Ranked Solo\/Duo sample · \d[\d,]* games? · (?:all regions|\d{1,2} of 15 regions) · (?:All ranks|Iron–Silver|Gold–Platinum|Emerald–Diamond|Master\+)|Global sample · \d[\d,]* games? · (?:all regions|\d{1,2} of 15 regions), all ranks) · (?:last [23] patches|patch(?:es)? \d+\.\d+(?: and \d+\.\d+)?)$/;
/** Not collected yet (collection off, or the champion never counted). */
export const NONE_LINE = /^(?:Summoner's Rift|Arena|ARAM) builds are not collected yet$/;
/** Not enough games yet, with the count, over the window (the last 3 patches; one patch on a season's first). */
export const FEW_LINE = /^Not enough (?:(?:Iron–Silver|Gold–Platinum|Emerald–Diamond|Master\+) )?games yet (?:in the last [23] patches|on patch \d+\.\d+) \(\d[\d,]* of 100\)(?: · Show all ranks)?$/;
/** The source's ⓘ: the ranked ladders of every tier (every region, or the regions counted). */
const SOURCE_TIP_FRAME = /(?:ranked )?ladders of (?:every region and tier|every tier|\d{1,2} of 15 regions, every tier)|players (?:on every region's ladders|on the ladders, none yet from|on \d{1,2} of 15 regions' ladders)/;
/** ARAM: Mayhem's line (Riot keeps its matches private). */
export const MAYHEM_LINE = "ARAM: Mayhem builds aren't available, as Riot keeps these matches private.";
/** Arena's line: no win rates. */
export const ARENA_NO_WIN = "No win rates: Riot does not allow them for Arena augments and items.";
/** ARAM's line: the Howling Abyss's ARAM only, never ARAM: Mayhem (src/domain/global-builds-words.ts ARAM_ONLY; the unit test holds them equal). */
export const ARAM_ONLY_LINE = "Howling Abyss ARAM only; ARAM: Mayhem is private and not counted.";
/** The team builds' words (retired on 30 Nov 2026): never anywhere in the section ("Ranked Solo/Duo" and "Master+" are the global sample's own since 1 Dec 2026: Summoner's Rift's queue and a rank group). */
export const TEAM_WORDS = /in the team's matches|team's (?:stored )?(?:matches|games\b(?! play no part))|\bteammates?\b|Ranked Flex|Normal Draft|Highest win rate/i;
/** Champions the whole player base plays a lot, tried in this order (never a member's choice, so naming them names no one). */
export const POPULAR_CHAMPIONS = ["Ezreal", "Kaisa", "Jhin", "LeeSin"];
/** The local demo's champions with Summoner's Rift, Arena and ARAM builds (src/server/demo/global-builds.ts). */
export const LOCAL_CHAMPIONS = ["Thresh", "Jinx"];
const RIFT_PARTS = ["page", "spells", "skills", "start", "boots", "core", "build", "item4", "item5", "item6"];
const ARENA_PARTS = ["augments", "aitems", "boots", "skills"];
/** The later items' slots, side by side in one row: each one's win rate is behind its share's ⓘ. */
const SLOT_PARTS = ["item4", "item5", "item6"];
/** Kinds a seat holds several values of: their shares are each of the seats, so they need not add up to one. */
const MULTI_PARTS = ["augments", "aitems"];

/** The page's address for two champions side by side (or one), with the category (Summoner's Rift left out). */
export function buildsPath(champions, category = "rift") {
  const q = new URLSearchParams();
  q.set("champion", champions[0]);
  if (champions[1]) q.set("champion2", champions[1]);
  if (category !== "rift") q.set("build", category);
  return `/lookup?${q.toString()}`;
}

/** Compare's groups of Summoner's Rift's parts, in the order the page offers them (a group at a time in both columns). */
export const RIFT_GROUPS = ["runes", "early", "build"];

/** One column's parts across Compare's groups (`also`: the reads of the other groups): every part once, as one champion's section shows them. */
export function withGroups(col, also = []) {
  const parts = [...col.parts];
  for (const read of also) for (const p of read.columns.find((c) => c.n === col.n)?.parts ?? []) if (!parts.some((x) => x.part === p.part)) parts.push(p);
  return { ...col, parts };
}

/** The champions to open, two per page load, for the collection's state. */
export function buildsPlan(collection, local) {
  if (local) return [LOCAL_CHAMPIONS];
  if (collection === "off") return [POPULAR_CHAMPIONS.slice(0, 1)];
  return [POPULAR_CHAMPIONS.slice(0, 2), POPULAR_CHAMPIONS.slice(2, 4)];
}

/** Both columns' builds sections, read in the page (Playwright's evaluate: self-contained). */
export function readBuildsColumns() {
  const text = (el) => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  const num = (el, attr) => (el?.hasAttribute(attr) ? Number(el.getAttribute(attr)) : null);
  const tipOf = (button) => {
    const id = button?.getAttribute("aria-describedby");
    return id ? text(document.getElementById(id)) : "";
  };
  const columns = [1, 2]
    .map((n) => {
      const view = document.querySelector(`[data-testid="lookup-panel"][data-panel="${n}"] [data-testid="lookup-builds-view"]`);
      if (!view) return null;
      const source = view.querySelector('[data-testid="lookup-build-source"]');
      const games = view.querySelector('[data-testid="lookup-build-role-games"]');
      const state = view.querySelector('[data-testid="lookup-build-state"]');
      const choice = view.querySelector('[data-testid="lookup-build-category"]');
      return {
        n,
        status: view.getAttribute("data-status"),
        category: view.getAttribute("data-category"),
        // Compare: the group of Summoner's Rift's parts shown (runes, early, build); null for one champion.
        group: view.getAttribute("data-group"),
        categories: [...(choice?.querySelectorAll("[role=radio]") ?? [])].map((b) => ({ value: b.getAttribute("data-value"), name: text(b), on: b.getAttribute("aria-checked") === "true" })),
        role: view.getAttribute("data-role"),
        defaultRole: view.getAttribute("data-default-role"),
        roles: (view.getAttribute("data-roles") ?? "")
          .split(",")
          .filter(Boolean)
          .map((x) => {
            const [role, g, share] = x.split(":");
            return { role, games: Number(g), share: Number(share) };
          }),
        line: source?.getAttribute("data-line") ?? "",
        currentPatch: source?.getAttribute("data-current-patch") ?? null,
        sourceTip: tipOf(view.querySelector('[data-testid="lookup-build-source-tip"]')),
        sampleGames: num(source, "data-games"),
        roleGames: num(games, "data-games"),
        small: games ? games.getAttribute("data-small") === "true" : null,
        stateLine: text(state?.querySelector("span")),
        state: state?.getAttribute("data-state") ?? null,
        noWin: text(view.querySelector('[data-testid="lookup-build-no-win"]')),
        aramOnly: text(view.querySelector('[data-testid="lookup-build-aram-only"]')),
        wins: view.querySelectorAll('[data-testid="lookup-build-win"]').length,
        top: Math.round(view.getBoundingClientRect().top),
        parts: [...view.querySelectorAll('[data-testid="lookup-build-part"]')].map((r) => ({
          part: r.getAttribute("data-part") ?? "",
          status: r.getAttribute("data-status") ?? "",
          clear: r.hasAttribute("data-clear") ? r.getAttribute("data-clear") === "true" : null,
          total: num(r, "data-total"),
          mostCommon: !!r.querySelector('[data-testid="lookup-build-clear"]'),
          close: !!r.querySelector('[data-testid="lookup-build-close"]'),
          top: Math.round(r.getBoundingClientRect().top),
          options: [...r.querySelectorAll('[data-testid="lookup-build-option"]')].map((o) => {
            const win = o.querySelector('[data-testid="lookup-build-win"]');
            return {
              share: num(o, "data-share"),
              games: num(o, "data-games"),
              sampleGames: num(o, "data-sample-games"),
              win: num(o, "data-win"),
              shown: text(o.querySelector('[data-testid="lookup-build-share"]')),
              winText: text(win),
              winTip: tipOf(win),
              pictures: o.querySelectorAll('[data-testid="lookup-build-choice"] img, [data-testid="lookup-build-choice"] [role=img]').length,
              words: text(o.querySelector('[data-testid="lookup-build-choice"]')),
            };
          }),
        })),
        // The team builds' words anywhere in the section (its tips' words included).
        teamWords: /in the team's matches|team's (?:stored )?(?:matches|games\b(?! play no part))|\bteammates?\b|Master\+|Ranked Solo\/Duo|Ranked Flex|Normal Draft|Highest win rate/i.test(view.textContent ?? ""),
        // A Riot ID ("Name#TAG") or an account id (a long unbroken token) anywhere in the section, text or attributes (but a
        // choice's data-key: its stored ids, whose rune page writes its shards after a "#").
        identity: (() => {
          const said = [view.textContent ?? "", ...[...view.querySelectorAll("*")].flatMap((e) => [...e.attributes].filter((a) => a.name !== "data-key").map((a) => a.value))].join(" ");
          return /#[A-Za-z0-9]{2,5}\b/.test(said) || /[A-Za-z0-9_-]{60,}/.test(said);
        })(),
        scrollers: [...view.querySelectorAll("*")].filter((e) => /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1).length,
      };
    })
    .filter(Boolean);
  const q = new URLSearchParams(location.search);
  return { url: location.pathname + location.search, buildInAddress: q.get("build"), queueInAddress: q.get("queue"), roleInAddress: q.get("role"), loads: performance.getEntriesByType("navigation").length, mark: !!window.__buildsMark, columns };
}

const publicPatch = (patch) => {
  const m = /^(\d+)\.(\d+)/.exec(patch ?? "");
  if (!m) return null;
  const major = Number(m[1]);
  return `${major >= 15 && major < 25 ? major + 10 : major}.${Number(m[2])}`;
};

/** What is wrong with one part's choices (empty: nothing). `winRates`: Summoner's Rift and ARAM (true) or Arena (false, none at all). */
export function partProblems(p, winRates, rules = BUILD_RULES) {
  const out = [];
  if (p.status === "few") {
    if (!(p.total < rules.part) || p.options.length) out.push(`${p.part}: few`);
    return out;
  }
  if (!(p.total >= rules.part)) out.push(`${p.part}: total`);
  if (p.status === "varied") {
    if (p.options.length) out.push(`${p.part}: varied`);
    return out;
  }
  if (p.status !== "shown") return [`${p.part}: ${p.status}`];
  if (!(p.options.length >= 1 && p.options.length <= rules.options)) out.push(`${p.part}: options`);
  let sum = 0;
  p.options.forEach((o, i) => {
    sum += o.share ?? 0;
    // The games are rounded on the page: 10 effective games may read 10.
    if (!(o.games >= rules.optionGames) || !(o.share >= rules.optionShare - 1e-4) || !(o.share <= 1)) out.push(`${p.part}: threshold`);
    if (i > 0 && !((p.options[i - 1].share ?? 0) >= (o.share ?? 0) - 1e-4)) out.push(`${p.part}: order`);
    if (o.shown !== `${Math.round((o.share ?? 0) * 100)}%`) out.push(`${p.part}: share shown`);
    if (winRates) {
      // A win rate needs 100 games both as shown (its share of the part's) and of its own (each rounded on the page).
      const own = Math.min(o.games ?? 0, o.sampleGames ?? o.games ?? 0);
      if (o.win !== null && !(own >= rules.winGames)) out.push(`${p.part}: win rate under ${rules.winGames} games`);
      // The later items' slots (4th, 5th, 6th) keep the win rate behind the share's ⓘ; every other part shows it ("51% won").
      const winShown = SLOT_PARTS.includes(p.part) ? o.shown : `${Math.round((o.win ?? 0) * 100)}% won`;
      if (o.win !== null && (o.winText !== winShown || !/likely \d{1,3}–\d{1,3}%/.test(o.winTip))) out.push(`${p.part}: win rate and its range`);
      // Rounded on the page, so 100 may read 100 from 99.6.
      if (o.win === null && own >= rules.winGames + 1) out.push(`${p.part}: no win rate from ${rules.winGames} games`);
    } else if (o.win !== null || o.winText) out.push(`${p.part}: a win rate in Arena`);
    if (p.part !== "skills" && !(p.part === "boots" && o.words === "No boots") && p.part !== "augments" && o.pictures === 0) out.push(`${p.part}: icons`);
    if (p.part === "augments" && !o.words) out.push(`${p.part}: name`);
  });
  if (!MULTI_PARTS.includes(p.part) && sum > 1 + 1e-3) out.push(`${p.part}: shares above 100%`);
  // "Most common" only where the page says the first is clearly ahead; "Close" where it is not and more than one is shown.
  if (p.mostCommon !== (p.clear === true)) out.push(`${p.part}: most common mark`);
  if (p.close !== (p.clear === false && p.options.length > 1)) out.push(`${p.part}: close mark`);
  return out;
}

/** What is wrong with one column's shown section (empty: nothing): the source line, the roles, every part. */
export function sectionProblems(col, game, rules = BUILD_RULES) {
  const out = [];
  if (col.status !== "shown") return ["not shown"];
  if (!SOURCE_LINE.test(col.line)) out.push("source line");
  // The window's current patch (the source's data-current-patch) is the one /api/health names.
  if (game && col.currentPatch !== game) out.push("source patch");
  if (!SOURCE_TIP_FRAME.test(col.sourceTip) || !/not every game/.test(col.sourceTip) || !/the team's own games play no part/.test(col.sourceTip)) out.push("source tip");
  if (!(col.roleGames >= rules.show - 0.5)) out.push("games");
  if (col.small !== col.roleGames < rules.small) out.push("small sample");
  // ARAM's line on ARAM's view only: it is never said anywhere else (it names the mode shown).
  if ((col.category === "aram") !== (col.aramOnly === ARAM_ONLY_LINE)) out.push("aram line");
  if (col.category === "rift") {
    if (!col.roles.length || col.roles.some((r) => !(r.games >= rules.show - 0.5) || !(r.share > 0 && r.share <= 1))) out.push("roles");
    if (col.roles.reduce((s, r) => s + r.share, 0) > 1 + 1e-3) out.push("role shares");
    // The largest share first (the shares are given to four places).
    if (col.roles.some((r, i) => i > 0 && r.share > col.roles[i - 1].share + 1e-4)) out.push("role order");
    if (col.defaultRole !== col.roles[0]?.role) out.push("default role");
    const parts = col.parts.map((p) => p.part);
    if (RIFT_PARTS.some((p) => !parts.includes(p))) out.push("parts");
    for (const p of col.parts) out.push(...partProblems(p, true, rules));
  } else if (col.category === "arena") {
    if (col.noWin !== ARENA_NO_WIN || col.wins !== 0) out.push("arena win rates");
    const parts = col.parts.map((p) => p.part);
    if (ARENA_PARTS.some((p) => !parts.includes(p))) out.push("parts");
    for (const p of col.parts) out.push(...partProblems(p, false, rules));
  } else if (col.category === "aram") {
    // Summoner's Rift's parts with no role offered, win rates as on the Rift, never Arena's line.
    if (col.roles.length || col.role !== null || col.noWin) out.push("aram roles");
    const parts = col.parts.map((p) => p.part);
    if (RIFT_PARTS.some((p) => !parts.includes(p))) out.push("parts");
    for (const p of col.parts) out.push(...partProblems(p, true, rules));
  }
  return out;
}

/** A column's line where it shows nothing (empty: right): its words for its status. */
export function lineProblems(col) {
  if (col.status === "none") return NONE_LINE.test(col.stateLine) && col.parts.length === 0 ? [] : ["not-collected line"];
  if (col.status === "few") return FEW_LINE.test(col.stateLine) && col.parts.length === 0 ? [] : ["few line"];
  if (col.status === "blocked") return col.stateLine === MAYHEM_LINE && col.parts.length === 0 ? [] : ["Mayhem line"];
  if (col.status === "unavailable") return ["unavailable"];
  return [];
}

/** The four categories offered (ARAM beside ARAM: Mayhem since 1 Dec 2026), the one shown chosen. */
const categoriesOffered = (col) => col.categories.map((c) => c.value).join(",") === "rift,arena,aram,mayhem" && col.categories.every((c) => c.name === CATEGORY_NAMES[c.value]) && col.categories.filter((c) => c.on).length === 1 && col.categories.find((c) => c.on)?.value === col.category;

/**
 * What the check asserts on the builds (`collection`: /api/health's globalBuilds.collection, "on",
 * "off", "demo" for a local run, or null when it does not say): the page as it opened (`at`), Arena,
 * ARAM and ARAM: Mayhem chosen in the page (`arena`, `aram`, `mayhem`), Summoner's Rift again
 * (`back`), and the other loads tried (`tried`, the reads before one showed builds). An undefined
 * read was not reached.
 */
export function buildsVerdicts({ kind, collection, at, groups = [], arena, aram, mayhem, back, tried = [], healthPatch }) {
  const out = [];
  const fact = (name, ok, detail) => out.push({ name: `${kind}: builds: ${name}`, status: ok ? "PASS" : "FAIL", detail });
  const warn = (name, detail) => out.push({ name: `${kind}: builds: ${name}`, status: "WARN", detail });
  if (collection !== "on" && collection !== "off" && collection !== "demo") {
    warn("/api/health does not say whether the global builds' collection is on (a deployment from before it said so): not judged", { collection: collection ?? null });
    return out;
  }
  const cols = at?.columns ?? [];
  if (!cols.length) {
    fact("the builds section is on the page", false, { columns: 0 });
    return out;
  }
  const game = publicPatch(healthPatch ?? null);
  const reads = [...tried, at, arena, aram, mayhem, back].filter(Boolean);
  const all = reads.flatMap((r) => r.columns);
  fact("the four categories are offered (Summoner's Rift, Arena, ARAM, ARAM: Mayhem), the page opening on Summoner's Rift with no build= in the address", cols.every((c) => categoriesOffered(c) && c.category === "rift") && at.buildInAddress === null, { categories: cols.map((c) => c.categories.map((x) => `${x.value}${x.on ? "*" : ""}`).join(",")), inAddress: at.buildInAddress });
  fact("no word of the team's games, of Master+ or of the team's queues in the builds", all.every((c) => !c.teamWords), { teamWords: all.map((c) => c.teamWords) });
  fact("no Riot ID or account id in the builds", all.every((c) => !c.identity), { identity: all.map((c) => c.identity) });
  if (collection === "off") {
    fact("/api/health says the global builds' collection is off, and every champion opened says its Summoner's Rift builds are not collected yet, in one line", cols.every((c) => c.status === "none" && lineProblems(c).length === 0), { status: cols.map((c) => c.status), lines: cols.map((c) => c.stateLine) });
    if (arena) fact("Arena chosen in the page (no page load, build=arena in the address): not collected yet, in one line", arena.mark && arena.buildInAddress === "arena" && arena.columns.every((c) => c.category === "arena" && c.status === "none" && lineProblems(c).length === 0), { status: arena.columns.map((c) => c.status), inAddress: arena.buildInAddress, noLoad: arena.mark });
    else fact("Arena chosen in the page (the category choice could not be used)", false, null);
    if (aram) fact("ARAM chosen in the page (no page load, build=aram in the address): not collected yet, in one line", aram.mark && aram.buildInAddress === "aram" && aram.columns.every((c) => c.category === "aram" && c.status === "none" && lineProblems(c).length === 0), { status: aram.columns.map((c) => c.status), inAddress: aram.buildInAddress, noLoad: aram.mark });
    else fact("ARAM chosen in the page (the category choice could not be used)", false, null);
  } else {
    // Compare shows Summoner's Rift's parts a group at a time: the other groups' reads (`groups`) complete each column.
    const first = cols.find((c) => c.status === "shown");
    const shown = first ? withGroups(first, groups) : undefined;
    if (!shown) {
      // Popular champions with no builds yet: the first days of a patch, or a collection just switched on. Each says so in its line.
      warn(`/api/health says the collection is ${collection}, but none of the popular champions opened has Summoner's Rift builds yet (a new patch, or a collection just switched on)`, { status: all.map((c) => c.status) });
      fact("each champion without builds says so in one line (not collected yet, or not enough games yet with the count)", all.every((c) => c.status === "shown" || lineProblems(c).length === 0), { lines: all.map((c) => c.stateLine) });
    } else {
      const problems = sectionProblems(shown, game);
      fact("a popular champion's Summoner's Rift builds: the source line (a global sample, its games, all regions and ranks, the last 3 patches counted together, the current one /api/health's) and its ⓘ (the ranked ladders of every tier, not every game, the team's own games no part)", !problems.some((p) => /^source/.test(p)), { line: shown.line, game, problems: problems.filter((p) => /^source/.test(p)) });
      fact("they open on the champion's most common role (the largest share), the address naming no role; each role offered has 100 games or more, its share of the champion's games, the largest first, the shares adding up to no more than 100%", at.roleInAddress === null && shown.role === shown.defaultRole && !problems.some((p) => /^(roles|role shares|role order|default role|games)$/.test(p)), { role: shown.role, defaultRole: shown.defaultRole, roles: shown.roles, problems: problems.filter((p) => /role|games/.test(p)) });
      fact("every part of the Summoner's Rift builds: up to three choices, each from 10 games and 5% of its part, the most common first, shares adding up, a win rate only from 100 games (as shown and of its own) with its likely range, \"Most common\" only where it is clear", !problems.some((p) => /:/.test(p) || p === "parts" || p === "small sample"), { problems: problems.filter((p) => /:/.test(p) || p === "parts" || p === "small sample") });
      for (const c of all.filter((x) => x.status !== "shown")) if (lineProblems(c).length) fact("a champion without builds says so in one line", false, { status: c.status, line: c.stateLine });
      if (cols.length === 2 && cols.every((c) => c.status === "shown")) {
        // Each group's read: the parts it shows, level in both columns; every part in one of them.
        const reads = [at, ...groups];
        const level = reads.every((r) => {
          const [one, two] = r.columns;
          return !!one && !!two && one.parts.length > 0 && one.parts.every((p) => {
            const other = two.parts.find((x) => x.part === p.part);
            return !!other && Math.abs(p.top - other.top) <= 1;
          });
        });
        const every = RIFT_PARTS.every((p) => reads.some((r) => r.columns[0]?.parts.some((x) => x.part === p)));
        fact("Compare: each part's row level across the two champions' builds, group by group, every part in one of them, nothing scrolling inside", level && every && reads.every((r) => r.columns.every((c) => c.scrollers === 0)), { level, every, groups: reads.map((r) => r.columns[0]?.group ?? null), scrollers: cols.map((c) => c.scrollers) });
      }
    }
    if (arena) {
      const a = arena.columns[shown ? shown.n - 1 : 0];
      const ok = arena.mark && arena.buildInAddress === "arena" && arena.queueInAddress === null && !!a && a.category === "arena" && (a.status === "shown" ? sectionProblems(a, game).length === 0 : lineProblems(a).length === 0);
      fact("Arena chosen in the page (no page load, build=arena in the address, no queue): shares and games only, no win rate at all and the line that says why, or its one line", ok, { status: a?.status ?? null, problems: a?.status === "shown" ? sectionProblems(a, game) : a ? lineProblems(a) : ["not read"], inAddress: arena.buildInAddress, noLoad: arena.mark });
    } else fact("Arena chosen in the page (the category choice could not be used)", false, null);
    if (aram) {
      // ARAM's view of the same column: shown on its own (a champion may have Summoner's Rift builds and none on ARAM yet, or the other way), or its one line.
      const m = aram.columns[shown ? shown.n - 1 : 0];
      const ok = aram.mark && aram.buildInAddress === "aram" && aram.queueInAddress === null && !!m && m.category === "aram" && (m.status === "shown" ? sectionProblems(m, game).length === 0 : lineProblems(m).length === 0);
      fact("ARAM chosen in the page (no page load, build=aram in the address, no queue): Summoner's Rift's parts with no role, win rates as on the Rift, the line that it is the Howling Abyss's ARAM and not ARAM: Mayhem, or its one line", ok, { status: m?.status ?? null, problems: m?.status === "shown" ? sectionProblems(m, game) : m ? lineProblems(m) : ["not read"], inAddress: aram.buildInAddress, noLoad: aram.mark });
    } else fact("ARAM chosen in the page (the category choice could not be used)", false, null);
  }
  if (mayhem) fact("ARAM: Mayhem chosen in the page: one line, Riot keeps its matches private", mayhem.buildInAddress === "mayhem" && mayhem.columns.every((c) => c.category === "mayhem" && c.status === "blocked" && lineProblems(c).length === 0), { status: mayhem.columns.map((c) => c.status), lines: mayhem.columns.map((c) => c.stateLine) });
  else fact("ARAM: Mayhem chosen in the page (the category choice could not be used)", false, null);
  if (back) fact("Summoner's Rift chosen again: the address names no category", back.buildInAddress === null && back.columns.every((c) => c.category === "rift"), { inAddress: back.buildInAddress });
  return out;
}
