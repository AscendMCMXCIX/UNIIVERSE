import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CHAMPIONS_PER_PAGE, wsTierClass as championsTier } from "@/components/players/all-champions";
import { WS_CARD_FILL, WS_CARD_SURFACE, WS_COLUMN, WS_FOOT, WS_FOOT_PINNED, WorkspaceCard, WorkspaceFoot, WorkspaceSection, workspaceMarks, wsTierClass } from "./workspace";

/*
  The workspace's shared parts (ui/workspace.tsx; docs/RESPONSIVE.md, "One-screen desktop pages"):
  the marks a page reads from the gate, the section, card and footer as markup (node, no browser:
  the server's render, where the CSS gate decides and the section carries data-workspace), and the
  first paint's tiers, the same classes as All Champions' own.
*/

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const read = (...p: string[]) => readFileSync(join(process.cwd(), ...p), "utf8");

describe("workspaceMarks", () => {
  it("marks the section while the gate may hold (the first paint, then a window that holds it) and pages only once known", () => {
    expect(workspaceMarks(null, null, null)).toMatchObject({ ws: null, workspace: true, paged: false, short: false, shortNarrow: false, attrs: { "data-workspace": "" } });
    expect(workspaceMarks(true, false, false)).toMatchObject({ workspace: true, paged: true, attrs: { "data-workspace": "" } });
    expect(workspaceMarks(false, false, false)).toMatchObject({ workspace: false, paged: false, attrs: {} });
  });

  it("adds the short form's marks only where the page asks for them and they apply", () => {
    // Asked for: marked where the page's own rem is short, in the workspace only.
    expect(workspaceMarks(true, true, true, { short: true, shortNarrow: true }).attrs).toEqual({ "data-workspace": "", "data-ws-short": "", "data-ws-short-narrow": "" });
    expect(workspaceMarks(null, null, null, { short: true, shortNarrow: true }).attrs).toEqual({ "data-workspace": "" });
    expect(workspaceMarks(false, true, true, { short: true, shortNarrow: true }).attrs).toEqual({});
    // Not asked for: never marked (a page that writes no ws-short: class is unaffected by the short form).
    expect(workspaceMarks(true, true, true).attrs).toEqual({ "data-workspace": "" });
    expect(workspaceMarks(true, true, true)).toMatchObject({ short: false, shortNarrow: false });
  });

  it("keeps a page in the flow where it is not enabled, whatever the window", () => {
    expect(workspaceMarks(true, true, true, { enabled: false, short: true })).toMatchObject({ ws: false, workspace: false, paged: false, short: false, attrs: {} });
    expect(workspaceMarks(null, null, null, { enabled: false })).toMatchObject({ workspace: false, attrs: {} });
  });
});

describe("WS_COLUMN", () => {
  it("is the profile column's own classes (every wrapper between the frame and a section takes them)", () => {
    expect(WS_COLUMN).toBe("ws-host:flex ws-host:w-full ws-host:flex-1 ws-host:flex-col");
    expect(read("src", "components", "players", "profile-sections.tsx")).toContain(WS_COLUMN);
  });

  it("lives in a module a server component can import (no \"use client\": the admin layout and pages' roots read the string)", () => {
    expect(read("src", "components", "ui", "workspace-classes.ts")).not.toMatch(/^\s*["']use client["']/m);
  });
});

describe("WorkspaceSection", () => {
  it("is a container named ws (never All Champions' `section`), marked data-workspace on the server's render, its parts by a gap in the workspace", () => {
    const out = html(h(WorkspaceSection, { labelledBy: "t", testId: "s" }, h("h2", { id: "t" }, "Title")));
    expect(out).toMatch(/^<section class="@container\/ws space-y-3 ws:flex ws:flex-1 ws:flex-col ws:gap-3 ws:space-y-0" aria-labelledby="t" data-testid="s" data-workspace="">/);
    expect(out).not.toContain("@container/section");
  });

  it("takes a page's own marks, its tag and its name", () => {
    const out = html(h(WorkspaceSection, { as: "div", label: "Settings", marks: workspaceMarks(false, null, null) }, "x"));
    expect(out).toBe('<div class="@container/ws space-y-3 ws:flex ws:flex-1 ws:flex-col ws:gap-3 ws:space-y-0" aria-label="Settings">x</div>');
    expect(html(h(WorkspaceSection, { enabled: false }, "x"))).not.toContain("data-workspace");
  });
});

describe("the section's and the card's elements", () => {
  it("are never a main: every workspace section is inside the shell's <main id=\"content\"> (a second main fails axe's landmark rules)", () => {
    // A type error, not a runtime one: the compiler refuses "main" (pnpm verify's typecheck runs this file).
    // @ts-expect-error "main" is not one of the section's elements
    expect(html(h(WorkspaceSection, { as: "main", label: "x" }))).toContain("<main");
    // @ts-expect-error "main" is not one of the card's elements
    expect(html(h(WorkspaceCard, { as: "main" }))).toContain("<main");
    expect(html(h(WorkspaceSection, { as: "article", label: "x" }))).toContain("<article");
  });
});

describe("WorkspaceCard and WorkspaceFoot", () => {
  it("a card is as tall as what it holds (data-ws-card, never flex-1: fit, don't fill), its surface unless bare, a paged list's region attributes passed through", () => {
    expect(WS_CARD_FILL).toBe("ws:flex ws:flex-col");
    expect(WS_CARD_FILL).not.toMatch(/flex-1|h-full|self-stretch/);
    const out = html(h(WorkspaceCard, { testId: "c", "data-ws-region": "list", "data-per": 7 } as never, "rows"));
    expect(out).toBe(`<div class="relative min-w-0 ${WS_CARD_SURFACE} ${WS_CARD_FILL}" data-ws-card="" data-testid="c" data-ws-region="list" data-per="7">rows</div>`);
    expect(html(h(WorkspaceCard, { bare: true, as: "aside" }))).toBe(`<aside class="relative min-w-0 ${WS_CARD_FILL}" data-ws-card=""></aside>`);
  });

  it("a footer is drawn in the workspace only, right under its rows (data-ws-foot), or pinned to its card's foot where asked (data-ws-pinned: an equal-height layout)", () => {
    expect(WS_FOOT).toBe("hidden min-h-11 items-center gap-3 border-t border-border/70 px-3 ws:flex");
    expect(html(h(WorkspaceFoot, { testId: "f", className: "@min-[76rem]:px-4" }, "pager"))).toBe(`<div class="${WS_FOOT} @min-[76rem]:px-4" data-ws-foot="" data-testid="f">pager</div>`);
    expect(html(h(WorkspaceFoot, { testId: "f", pinned: true }, "pager"))).toBe(`<div class="${WS_FOOT} ${WS_FOOT_PINNED}" data-ws-foot="" data-ws-pinned="" data-testid="f">pager</div>`);
    expect(WS_FOOT_PINNED).toBe("mt-auto");
  });
});

describe("wsTierClass", () => {
  it("draws the first paint's rows by the window's height tiers; All Champions' first page is its ten rows at every height (1 Dec 2026)", () => {
    const ten = { gate: CHAMPIONS_PER_PAGE, mid: CHAMPIONS_PER_PAGE, tall: CHAMPIONS_PER_PAGE };
    for (let i = 0; i < 14; i++) expect(wsTierClass(i, ten), `row ${i}`).toBe(championsTier(i));
    expect([9, 10].map(championsTier)).toEqual([undefined, "ws:hidden"]);
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => wsTierClass(i, { gate: 2, mid: 4, tall: 6 }))).toEqual([undefined, undefined, "ws:board-below-mid:hidden", "ws:board-below-mid:hidden", "ws:board-below-tall:hidden", "ws:board-below-tall:hidden", "ws:hidden"]);
  });
});
