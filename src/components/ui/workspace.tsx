"use client";

import * as React from "react";
import { cn } from "@/lib/cn";
import { useWorkspace, useWorkspaceShort, useWorkspaceShortNarrow } from "./posture";
import { WS_CARD_FILL, WS_CARD_SURFACE, WS_FOOT, WS_FOOT_PINNED, WS_SECTION } from "./workspace-classes";

/*
  The one-screen workspace's shared parts (docs/RESPONSIVE.md, "One-screen desktop pages"; the owner's
  requirement of 27 and 28 Nov 2026: on a desktop window a page the reader works in is one screen).
  The gate is the platform's (globals.css, the `ws` and `ws-host` variants; ui/posture.ts, WS_QUERY
  and useWorkspace): a fine pointer, from 80rem wide, at least 41 of the page's own rem tall. A page
  opts in by marking its section [data-workspace]; outside the gate it is the flow, the page as it
  always was, the one thing that scrolls.

  The data contract every workspace page keeps (e2e/workspace.ts and the Production check read it):
    data-workspace     the section, while the gate may hold (the server's HTML and the hydration render,
                       where the CSS decides), and not once the page knows it does not;
    data-ws-card       a card in the workspace, as tall as what it holds (its bottom held above #content's
                       padding: the window's height is its limit, never its height);
    data-ws-foot       a card's footer (the range and the pager), right under its rows: a paged card ends at
                       least 12px above its limit (the guard, 1rem);
    data-ws-pinned     a footer pinned to its card's foot, in an equal-height layout only (data-ws-fill);
    data-ws-held       a paged list held to its tallest page (more than one page, and only where held taller than its
                       rows), so its pager stays put; a workspace window's grow-only hold (read with it let go);
    data-ws-loading    a loading placeholder, never recorded by a workspace window's grow-only hold;
    data-ws-fill       an element taller than its content on purpose, with its reason (FILL_REASONS in
                       scripts/one-screen-facts.mjs; the hole check reads every other card and panel);
    data-ws-row        a measured row (useRowBudget's default selector);
    data-ws-region     a paged list's region, with data-per, data-page, data-pages and data-total.

  Every wrapper between the shell's frame and the section carries WS_COLUMN (risk 2 of the design: a
  wrapper left a block keeps the section from filling the frame, and an @container wrapper with
  mx-auto shrinks to 0px wide in the flex frame: /settings went from 1115 to 3714px tall).

  The section is a container named `ws` (@container/ws), never `section`: that name is All Champions'
  own, and the short form's narrow blocks in globals.css read it. The short form (ws-short:) is opt-in
  per page: a page that writes none of its classes is unaffected, and its section marks
  [data-ws-short] only where it asks for it.
*/

// The class constants live in a module without "use client" (workspace-classes.ts), so a server component (the admin
// layout, Settings) reads their strings: a client module's exports are references there, not values.
export { WS_CARD_FILL, WS_CARD_SURFACE, WS_COLUMN, WS_FOOT, WS_FOOT_PINNED, WS_SECTION } from "./workspace-classes";

/** What a workspace page reads of the gate (useWorkspaceMarks). */
export interface WorkspaceMarks {
  /** null on the server and while hydrating (the CSS gate decides the first paint); then whether the window holds the workspace. */
  ws: boolean | null;
  /** The section is marked [data-workspace]: the gate may hold (ws !== false). */
  workspace: boolean;
  /** The lists measure their pages: the gate holds, known once hydrated (ws === true). */
  paged: boolean;
  /** The short form applies, by the page's own rem (asked for with `short`). */
  short: boolean;
  /** The narrow section's short form applies, by the page's own rem (asked for with `shortNarrow`). */
  shortNarrow: boolean;
  /** The section's data attributes: data-workspace, and data-ws-short / data-ws-short-narrow where asked for and they apply. */
  attrs: WorkspaceAttrs;
}

export interface WorkspaceAttrs {
  "data-workspace"?: "";
  "data-ws-short"?: "";
  "data-ws-short-narrow"?: "";
}

/** The marks for these posture readings (pure: useWorkspaceMarks' arithmetic, for its unit test). */
export function workspaceMarks(ws: boolean | null, shortNow: boolean | null, shortNarrowNow: boolean | null, o: { short?: boolean; shortNarrow?: boolean; enabled?: boolean } = {}): WorkspaceMarks {
  const { short: askShort = false, shortNarrow: askNarrow = false, enabled = true } = o;
  const workspace = enabled && ws !== false;
  const paged = enabled && ws === true;
  const short = workspace && askShort && shortNow === true;
  const shortNarrow = workspace && askNarrow && shortNarrowNow === true;
  const attrs: WorkspaceAttrs = {};
  if (workspace) attrs["data-workspace"] = "";
  if (short) attrs["data-ws-short"] = "";
  if (shortNarrow) attrs["data-ws-short-narrow"] = "";
  return { ws: enabled ? ws : false, workspace, paged, short, shortNarrow, attrs };
}

/**
 * The gate as a page reads it: `workspace` marks the section (ws !== false), `paged` measures its lists
 * (ws === true), and `attrs` are the section's data attributes. `short` and `shortNarrow` opt in to the
 * short form's marks (the CSS bands decide the first paint; once hydrated the page adds the marks where
 * its own rem is short and the CSS cannot tell: a larger browser text size). `enabled: false` keeps the
 * page in the flow whatever the window (a state with nothing to fit).
 */
export function useWorkspaceMarks(o: { short?: boolean; shortNarrow?: boolean; enabled?: boolean } = {}): WorkspaceMarks {
  const ws = useWorkspace();
  const short = useWorkspaceShort();
  const shortNarrow = useWorkspaceShortNarrow();
  const { short: askShort, shortNarrow: askNarrow, enabled } = o;
  return React.useMemo(() => workspaceMarks(ws, short, shortNarrow, { short: askShort, shortNarrow: askNarrow, enabled }), [ws, short, shortNarrow, askShort, askNarrow, enabled]);
}

const MarksContext = React.createContext<WorkspaceMarks | null>(null);

/** The nearest WorkspaceSection's marks (null outside one): its lists read `paged` from here. */
export function useWorkspaceSection(): WorkspaceMarks | null {
  return React.useContext(MarksContext);
}

/** Gives a section's marks to what it holds (WorkspaceSection and SectionedWorkspace do): usePagedRows and usePagedGrid read `paged` from it. */
export function WorkspaceMarksProvider({ marks, children }: { marks: WorkspaceMarks; children?: React.ReactNode }) {
  return <MarksContext.Provider value={marks}>{children}</MarksContext.Provider>;
}

/** A section's element: never "main" (every workspace section is inside the shell's <main id="content">: a second main fails axe's landmark-no-duplicate-main and landmark-main-is-top-level). */
type Tag = "section" | "div" | "article";

/**
 * A workspace page's section: in the workspace the flex remainder of the shell's window-tall column
 * (its parts 12px apart by a gap, so a closed or top-layer dialog never shortens the frame by a
 * margin); in the flow a block with its parts 12px apart, as before. A container named `ws`.
 * `marks`: the page's own useWorkspaceMarks (it reads `paged` too); else the section reads the gate
 * itself, with `short`, `shortNarrow` and `enabled` as useWorkspaceMarks takes them.
 */
export function WorkspaceSection({
  as = "section",
  labelledBy,
  label,
  testId,
  marks: given,
  short,
  shortNarrow,
  enabled,
  className,
  ref,
  children,
}: {
  as?: Tag;
  /** The id of the section's heading (aria-labelledby). */
  labelledBy?: string;
  /** Or its name (aria-label), where it has no heading. */
  label?: string;
  testId?: string;
  marks?: WorkspaceMarks;
  short?: boolean;
  shortNarrow?: boolean;
  enabled?: boolean;
  className?: string;
  ref?: React.Ref<HTMLElement>;
  children?: React.ReactNode;
}) {
  const own = useWorkspaceMarks({ short, shortNarrow, enabled });
  const marks = given ?? own;
  const Element = as as React.ElementType;
  return (
    <MarksContext.Provider value={marks}>
      <Element ref={ref} className={cn(WS_SECTION, className)} aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : label} data-testid={testId} {...marks.attrs}>
        {children}
      </Element>
    </MarksContext.Provider>
  );
}

/**
 * A card in the workspace (data-ws-card: the tests hold its bottom above #content's padding), as tall as
 * what it holds: its paged list shows the rows that fit the window, and the card ends under them (fit,
 * don't fill). `bare` drops the surface (a list that is not in a card of its own). Other props (a paged
 * list's region attributes, its id, data-ws-fill where an equal-height layout stretches it on purpose)
 * go on the element.
 */
export function WorkspaceCard({ as = "div", bare = false, testId, className, ref, children, ...rest }: { as?: Tag | "aside" | "form" | "fieldset"; bare?: boolean; testId?: string; className?: string; ref?: React.Ref<HTMLElement>; children?: React.ReactNode } & Omit<React.HTMLAttributes<HTMLElement>, "className" | "children">) {
  const Element = as as React.ElementType;
  return (
    <Element ref={ref} className={cn("relative min-w-0", !bare && WS_CARD_SURFACE, WS_CARD_FILL, className)} data-ws-card="" data-testid={testId} {...rest}>
      {children}
    </Element>
  );
}

/**
 * A card's footer in the workspace (data-ws-foot): its range and pager (PagedFooter), drawn in the workspace only, right under
 * the card's rows. `pinned` keeps it at the card's foot (data-ws-pinned): only in an equal-height layout, where the card is taller
 * than its rows on purpose (Leaderboards' boards of a grid row), so the footers beside each other keep one baseline.
 */
export function WorkspaceFoot({ testId, className, pinned = false, ref, children }: { testId?: string; className?: string; pinned?: boolean; ref?: React.Ref<HTMLDivElement>; children?: React.ReactNode }) {
  return (
    <div ref={ref} className={cn(WS_FOOT, pinned && WS_FOOT_PINNED, className)} data-ws-foot="" data-ws-pinned={pinned ? "" : undefined} data-testid={testId}>
      {children}
    </div>
  );
}

/**
 * The first paint's rows in tiers of the window's height (the server's HTML and the hydration render,
 * before the page can measure): a row past `tiers.tall` is hidden in the workspace, past `tiers.mid`
 * under board-at-tall, past `tiers.gate` under board-at-mid (globals.css, board-*). Each page proves its
 * tiers from its own chrome (one row fewer than fit the tier's smallest window in every band), so
 * hydration only adds rows below them. All Champions' are { gate: 3, mid: 7, tall: 9 }.
 */
export function wsTierClass(i: number, tiers: { gate: number; mid: number; tall: number }): string | undefined {
  if (i >= tiers.tall) return "ws:hidden";
  if (i >= tiers.mid) return "ws:board-below-tall:hidden";
  if (i >= tiers.gate) return "ws:board-below-mid:hidden";
  return undefined;
}
