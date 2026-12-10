import { describe, expect, it } from "vitest";
import { FILL_REASONS, FILL_ROW_MAX_REM, FILL_SPARE_MAX, HOLE_REM, ONE_SCREEN_SECTIONS, ROOM_MIN, holeVerdicts, holesInput, oneScreenInput, oneScreenVerdicts, showAllCounts, workspaceRegionVerdicts, type OneScreenRead } from "../../../scripts/one-screen-facts.mjs";

/*
  The Production check's one-screen facts (scripts/one-screen-facts.mjs, Release 16): the readings
  below are the demo's pages as the check's own reader saw them (the profile 23 Nov 2026; Leaderboards
  25 Nov 2026, the 2 × 2 grid with nothing folded; the sidebar open). The facts pass on them, and fail
  a board that runs below the window, an essential section not drawn, rows folded away without a Show
  all saying how many, and a Show all on Leaderboards at all.
*/

const box = (id: string, top: number, bottom: number) => ({ id, present: true, top, bottom });
const LEADERBOARDS_1440: OneScreenRead = {
  window: 900,
  width: 1440,
  height: 900,
  boxes: [box("form-board", 124, 489), box("records-multikills", 124, 489), box("records-book", 505, 751), box("records-milestones", 505, 751)],
  folds: [
    { board: "records-multikills", present: true, total: 5, shown: 5, button: false, words: null },
    { board: "records-milestones", present: true, total: 8, shown: 8, button: false, words: null },
  ],
  words: { broken: 0, tiles: 0, oneLine: 0 },
  // The shorter board's spare room spread over its rows (the review of 25 Nov 2026): the multikills' five rows grown beside Recent form's seven.
  spare: [
    { board: "form-board", present: true, rows: 7, spare: 0, footGap: null, grown: false },
    { board: "records-multikills", present: true, rows: 5, spare: 0, footGap: 1, grown: false },
    { board: "records-book", present: true, rows: 7, spare: 0, footGap: null, grown: false },
    { board: "records-milestones", present: true, rows: 8, spare: 0, footGap: null, grown: false },
  ],
};
const PROFILE_1440: OneScreenRead = {
  window: 900,
  width: 1440,
  height: 900,
  boxes: [box("season-figures", 208, 416), box("ranked-progress", 208, 473), box("recent-form", 489, 856), box("champion-pools", 432, 849)],
  folds: [{ board: "primary-pool", present: true, total: 6, shown: 6, button: false, words: null }],
};
const statuses = (v: ReturnType<typeof oneScreenVerdicts>) => v.map((x) => x.status);

describe("one screen", () => {
  it("reads the four boards and the Overview's four sections, in reading order", () => {
    expect(oneScreenInput("leaderboards").sections.map(([id]) => id)).toEqual(["form-board", "records-multikills", "records-book", "records-milestones"]);
    expect(oneScreenInput("profile").sections.map(([id]) => id)).toEqual(["season-figures", "ranked-progress", "recent-form", "champion-pools"]);
    expect(Object.keys(ONE_SCREEN_SECTIONS)).toEqual(["leaderboards", "profile"]);
  });

  it("reads the counts in a Show all's words, and only the counts", () => {
    expect(showAllCounts("Show all 7 · , 3 more of the multikill ranking")).toEqual([7, 3]);
    expect(showAllCounts("Show all 26")).toEqual([26, null]);
    expect(showAllCounts(null)).toEqual([null, null]);
  });

  it("passes the demo's pages at 1440 × 900", () => {
    const lb = oneScreenVerdicts({ page: "leaderboards", size: "1440 × 900", read: LEADERBOARDS_1440 });
    expect(lb.map((v) => v.name)).toEqual([
      "1440 × 900: Leaderboards' four boards end within the window",
      "1440 × 900: Multikills: every row shown, no Show all",
      "1440 × 900: Milestones: every row shown, no Show all",
      "1440 × 900: names whole: no word broken across two lines",
      "1440 × 900: no blank band in a board: the shorter board's rows share its spare room (its last line within 24px of its end, its rows grown to 3.5rem on average, or in pages less than a row above its pager), the multikills' foot right under their last row",
    ]);
    expect(statuses(lb)).toEqual(["PASS", "PASS", "PASS", "PASS", "PASS"]);
    const pr = oneScreenVerdicts({ page: "profile", size: "1440 × 900", read: PROFILE_1440 });
    expect(statuses(pr)).toEqual(["PASS", "PASS"]);
    expect(pr[1]!.name).toBe("1440 × 900: the primary pool: every row shown, no Show all");
    // A long pool: five rows and its Show all, which says the pool's size.
    const long = { ...PROFILE_1440, folds: [{ board: "primary-pool", present: true, total: 26, shown: 5, button: true, words: "Show all 26" }] };
    expect(statuses(oneScreenVerdicts({ page: "profile", size: "1440 × 900", read: long }))).toEqual(["PASS", "PASS"]);
    // A profile without Recent form and Ranked progress (too few games, no account): the two it always draws are enough.
    const thin = { ...PROFILE_1440, boxes: [box("season-figures", 208, 416), { id: "ranked-progress", present: false }, { id: "recent-form", present: false }, box("champion-pools", 432, 700)] };
    expect(statuses(oneScreenVerdicts({ page: "profile", size: "1440 × 900", read: thin }))).toEqual(["PASS", "PASS"]);
  });

  it("keeps room to spare under the sections (Release 19): at least 12px above the page's padding passes, less is a warning (never a failure on its own: the window is the hard limit)", () => {
    expect(ROOM_MIN).toBe(12);
    const roomy = oneScreenVerdicts({ page: "profile", size: "1440 × 900", read: { ...PROFILE_1440, pad: 28 } });
    const room = roomy.find((v) => v.name.includes("room to spare"))!;
    // The lowest section ends at 856: 900 - 28 - 856 = 16px.
    expect(room.status).toBe("PASS");
    expect(room.detail).toEqual({ room: 16, min: 12, pad: 28 });
    const tight = oneScreenVerdicts({ page: "profile", size: "1920 × 950", read: { ...PROFILE_1440, window: 950, pad: 31, boxes: [box("season-figures", 208, 416), box("ranked-progress", 208, 473), box("recent-form", 489, 916), box("champion-pools", 432, 915)] } });
    expect(tight.find((v) => v.name.includes("room to spare"))!.status).toBe("WARN");
    expect(statuses(tight).filter((s) => s === "FAIL")).toEqual([]);
    // A reading without the page's padding (an older reader) has no such fact.
    expect(oneScreenVerdicts({ page: "profile", size: "1440 × 900", read: PROFILE_1440 }).some((v) => v.name.includes("room to spare"))).toBe(false);
  });

  it("in the one-screen workspace, room to spare is the workspace's rule: the page fits and nothing scrolls, each paged card 12px to spare (28 and 30 Nov 2026)", () => {
    // Batch 3's tracked item: the one-screen Overview's pools card reached the frame's foot then (30 Nov 2026: it is as tall as
    // its page, fit, don't fill), so the flow's 12px under the sections warned with room 0; the workspace keeps its own rule.
    const ws: OneScreenRead = { ...PROFILE_1440, pad: 28, workspace: true, scrollers: 0, margins: [14], boxes: [box("season-figures", 140, 404), box("ranked-progress", 140, 470), box("recent-form", 486, 760), box("champion-pools", 420, 872)] };
    const fitted = oneScreenVerdicts({ page: "profile", size: "1440 × 900", read: ws });
    expect(fitted.filter((v) => v.name.includes("room to spare")).map((v) => [v.name, v.status])).toEqual([
      ["1440 × 900: room to spare in the workspace: the page does not scroll, every section ends above the page's own bottom padding, nothing in it scrolls", "PASS"],
      ["1440 × 900: room to spare in the workspace: each paged card ends at least 12px above the window's limit (or its rows above a footer pinned to its foot)", "PASS"],
    ]);
    expect(statuses(fitted)).not.toContain("WARN");
    // The flow's reading of the same page (no data-workspace) keeps the flow's rule: room 0 is a warning there, as ever.
    expect(oneScreenVerdicts({ page: "profile", size: "1440 × 900", read: { ...ws, workspace: false } }).find((v) => v.name.includes("room to spare"))).toMatchObject({ status: "WARN", detail: { room: 0, min: ROOM_MIN } });
    // The workspace's rule is never weaker: each part of it fails on its own.
    const failsWith = (read: Partial<OneScreenRead>) => oneScreenVerdicts({ page: "profile", size: "1440 × 900", read: { ...ws, ...read } }).find((v) => v.name.includes("the page does not scroll"))!.status;
    expect(failsWith({ height: 901 })).toBe("FAIL");
    expect(failsWith({ scrollers: 1 })).toBe("FAIL");
    expect(failsWith({ boxes: [box("season-figures", 140, 404), box("champion-pools", 420, 873)] })).toBe("FAIL");
    const margin = (margins: number[]) => oneScreenVerdicts({ page: "profile", size: "1440 × 900", read: { ...ws, margins } }).find((v) => v.name.includes("each paged card"))?.status;
    expect(margin([14, 11])).toBe("WARN");
    expect(margin([-2])).toBe("FAIL");
    // No paged list's footer drawn (Leaderboards where every row fits): no margin to judge.
    expect(margin([])).toBeUndefined();
  });

  it("fit, don't fill (30 Nov 2026): no card, panel or window holds an empty band over 3rem, a failure since 1 Dec 2026, its detail test ids and px only", () => {
    expect(HOLE_REM).toBe(3);
    expect(holesInput()).toEqual({ holeRem: 3, reasons: Object.keys(FILL_REASONS), margin: 12 });
    expect(holeVerdicts({ kind: "1440 × 900", holes: [] })).toEqual([{ name: "1440 × 900: fit, don't fill: no card, panel or window holds an empty band over 3rem", status: "PASS", detail: { holes: 0 } }]);
    const found = holeVerdicts({ kind: "desktop: the game window", holes: ["dialog[match-detail].h-fit: 312px trailing"] });
    expect(found).toEqual([{ name: "desktop: the game window: fit, don't fill: no card, panel or window holds an empty band over 3rem", status: "FAIL", detail: { holes: ["dialog[match-detail].h-fit: 312px trailing"] } }]);
    // A reading of the workspace with holes: the page's own facts stay as they were, the holes a failure beside them.
    const ws: OneScreenRead = { ...PROFILE_1440, pad: 28, workspace: true, scrollers: 0, margins: [20], holes: ["section[champion-pools].rounded-card: 290px between"] };
    const read = oneScreenVerdicts({ page: "profile", size: "1440 × 900", read: ws });
    expect(read.find((v) => v.name.includes("fit, don't fill"))).toMatchObject({ status: "FAIL", detail: { holes: ["section[champion-pools].rounded-card: 290px between"] } });
    expect(read.filter((v) => v.status === "FAIL").map((v) => v.name)).toEqual(["1440 × 900: fit, don't fill: no card, panel or window holds an empty band over 3rem"]);
    // Each reason the check knows has its sentence (the registry fits() and the Production check share).
    expect(Object.keys(FILL_REASONS)).toEqual(["equal-row", "centred", "canvas", "docked-panel", "panes"]);
  });

  it("fails a board below the window, or a page without one it promises", () => {
    const below = { ...LEADERBOARDS_1440, height: 1051, boxes: [box("form-board", 124, 659), box("records-multikills", 124, 659), box("records-book", 675, 931), box("records-milestones", 675, 931)] };
    const [fact] = oneScreenVerdicts({ page: "leaderboards", size: "1440 × 900", read: below });
    expect(fact!.status).toBe("FAIL");
    expect(fact!.detail).toMatchObject({ below: ["Season records 931px", "Milestones 931px"] });
    const missing = { ...LEADERBOARDS_1440, boxes: LEADERBOARDS_1440.boxes.map((b) => (b.id === "records-milestones" ? { id: b.id, present: false } : b)) };
    expect(oneScreenVerdicts({ page: "leaderboards", size: "1440 × 900", read: missing })[0]!.status).toBe("FAIL");
    expect(oneScreenVerdicts({ page: "profile", size: "1440 × 900", read: { ...PROFILE_1440, boxes: PROFILE_1440.boxes.filter((b) => b.id !== "champion-pools") } })[0]!.status).toBe("FAIL");
  });

  it("fails a name broken inside a word (counts only, never the words); reads no tiles on Leaderboards since they went", () => {
    const broken = oneScreenVerdicts({ page: "leaderboards", size: "1440 × 900", read: { ...LEADERBOARDS_1440, words: { broken: 1, tiles: 0, oneLine: 0 } } });
    expect(statuses(broken)).toEqual(["PASS", "PASS", "PASS", "FAIL", "PASS"]);
    expect(broken[3]!.detail).toEqual({ broken: 1, tiles: 0, oneLine: 0 });
    expect(oneScreenInput("leaderboards").whole).toEqual({ root: "leaderboards", tiles: null });
    expect(oneScreenInput("profile").whole).toBeNull();
  });

  it("fails rows folded away (with a Show all or without: Leaderboards folds nothing since 25 Nov 2026), or a Show all where every row shows", () => {
    const silent = { ...LEADERBOARDS_1440, folds: [{ board: "records-multikills", present: true, total: 7, shown: 4, button: false, words: null }] };
    expect(statuses(oneScreenVerdicts({ page: "leaderboards", size: "1440 × 900", read: silent }))).toEqual(["PASS", "FAIL", "PASS", "PASS"]);
    const wrong = { ...LEADERBOARDS_1440, folds: [{ board: "records-multikills", present: true, total: 7, shown: 4, button: true, words: "Show all 7 · , 2 more of the multikill ranking" }] };
    expect(statuses(oneScreenVerdicts({ page: "leaderboards", size: "1440 × 900", read: wrong }))).toEqual(["PASS", "FAIL", "PASS", "PASS"]);
    const extra = { ...LEADERBOARDS_1440, folds: [{ board: "records-milestones", present: true, total: 4, shown: 4, button: true, words: "Show all 4 · , 0 more of the milestones" }] };
    expect(statuses(oneScreenVerdicts({ page: "leaderboards", size: "1440 × 900", read: extra }))).toEqual(["PASS", "FAIL", "PASS", "PASS"]);
  });

  it("reads each board's room under its last line on Leaderboards only; the rows' cap is the page's (3.5rem)", () => {
    expect(oneScreenInput("leaderboards").fills!.map(([id]) => id)).toEqual(["form-board", "records-multikills", "records-book", "records-milestones"]);
    expect(oneScreenInput("leaderboards").fills!.find(([id]) => id === "records-multikills")![2]).toBe("[data-testid=multikill-foot]");
    expect(oneScreenInput("profile").fills).toBeNull();
    expect(FILL_ROW_MAX_REM).toBe(3.5);
    expect(FILL_SPARE_MAX).toBe(24);
  });

  it("fails a blank band in a board whose rows could still grow, and a legend apart from the last row; passes the rest under rows grown to their cap", () => {
    const spare = LEADERBOARDS_1440.spare!;
    const banded = { ...LEADERBOARDS_1440, spare: spare.map((b) => (b.board === "records-multikills" ? { ...b, spare: 95, footGap: 1 } : b)) };
    const v = oneScreenVerdicts({ page: "leaderboards", size: "1920 × 1080", read: banded });
    expect(statuses(v)).toEqual(["PASS", "PASS", "PASS", "PASS", "FAIL"]);
    expect(v[4]!.detail).toMatchObject({ banded: ["Multikills 95px"], footApart: [] });
    // The review's band itself: the room above the legend rather than under it.
    const apart = { ...LEADERBOARDS_1440, spare: spare.map((b) => (b.board === "records-multikills" ? { ...b, footGap: 94 } : b)) };
    expect(oneScreenVerdicts({ page: "leaderboards", size: "1920 × 1080", read: apart })[4]!).toMatchObject({ status: "FAIL", detail: { footApart: ["Multikills 94px"] } });
    // Three ranked multikill players beside eight Recent form rows: the rows grown to their cap, the rest under the legend. Passes.
    const few = { ...LEADERBOARDS_1440, spare: spare.map((b) => (b.board === "records-multikills" ? { ...b, rows: 3, spare: 140, grown: true } : b)) };
    expect(oneScreenVerdicts({ page: "leaderboards", size: "1920 × 1080", read: few })[4]!.status).toBe("PASS");
    // A board in pages (10 Dec 2026: the multikills' rows of two-line names at 1366 × 768): less than its tallest row free above its
    // pager's footer is no band (whole rows a page); a row's room or more is.
    const paged = (room: number) => ({ ...LEADERBOARDS_1440, spare: spare.map((b) => (b.board === "records-multikills" ? { ...b, rows: 3, spare: 76, paged: true, room, row: 58 } : b)) });
    expect(oneScreenVerdicts({ page: "leaderboards", size: "1366 × 768", read: paged(40) })[4]!.status).toBe("PASS");
    expect(oneScreenVerdicts({ page: "leaderboards", size: "1366 × 768", read: paged(60) })[4]!).toMatchObject({ status: "FAIL", detail: { banded: ["Multikills 76px"] } });
    // An empty board (it says so in a line) and a board not drawn are left to the other facts.
    const empty = { ...LEADERBOARDS_1440, spare: spare.map((b) => (b.board === "records-multikills" ? { board: b.board, present: true, rows: 0 } : b.board === "records-milestones" ? { board: b.board, present: false } : b)) };
    expect(oneScreenVerdicts({ page: "leaderboards", size: "1920 × 1080", read: empty })[4]!.status).toBe("PASS");
    // The profile reads no spare room.
    expect(oneScreenVerdicts({ page: "profile", size: "1440 × 900", read: PROFILE_1440 }).map((x) => x.name).some((n) => /blank band/.test(n))).toBe(false);
  });
});

describe("a workspace page's paged lists in the Production check (workspaceRegionVerdicts)", () => {
  const settled = { region: "together", per: 3, page: 1, pages: 2, total: 6 };
  const status = (regions: Parameters<typeof workspaceRegionVerdicts>[0]["regions"]) => workspaceRegionVerdicts({ kind: "desktop", name: "Team Matches", regions }).map((v) => v.status);

  it("passes lists drawn at their page size whose pages hold every row", () => {
    expect(status([settled, { region: "games", per: 4, page: 3, pages: 52, total: 208 }])).toEqual(["PASS", "PASS"]);
  });

  it("names a list still on its way to the window's page size (no data-per yet) as its own fact, not pages worked out from NaN", () => {
    // Production's timing: the budget's page not yet arrived when the page was read (a fresh context, no page-size cookie).
    const waiting = { region: "together", per: NaN, page: 1, pages: NaN, total: 6 };
    const [settles, pages] = workspaceRegionVerdicts({ kind: "desktop", name: "Team Matches", regions: [waiting] });
    expect(settles!.status).toBe("FAIL");
    expect(settles!.detail).toEqual({ regions: 1, unsettled: ["together"] });
    expect(pages!.status).toBe("WARN");
    // One settled beside one not: the settled one's pages are still checked.
    expect(status([settled, waiting])).toEqual(["FAIL", "PASS"]);
  });

  it("fails pages that do not hold every row, and a page with no paged list drawn", () => {
    expect(status([{ ...settled, pages: 1 }])).toEqual(["PASS", "FAIL"]);
    expect(status([])).toEqual(["FAIL", "FAIL"]);
  });
});
