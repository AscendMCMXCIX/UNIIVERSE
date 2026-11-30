/*
  The one-screen workspace's class strings (ui/workspace.tsx; docs/RESPONSIVE.md, "One-screen desktop
  pages"), in a module without "use client": a server component (the admin layout, an admin page's root,
  Settings' page) reads them as strings. ui/workspace.tsx re-exports them for client components; from
  a client module a server component would get a client reference in place of the string.
*/

/** The classes of every element between the shell's frame and a workspace section: a flex column the section fills, as wide as the frame. */
export const WS_COLUMN = "ws-host:flex ws-host:w-full ws-host:flex-1 ws-host:flex-col";

/** A workspace section's own classes: its parts 12px apart (space-y in the flow, a gap in the workspace's flex column). */
export const WS_SECTION = "@container/ws space-y-3 ws:flex ws:flex-1 ws:flex-col ws:gap-3 ws:space-y-0";
/** A workspace card's surface (the flow's card, unchanged). */
export const WS_CARD_SURFACE = "rounded-card border border-border bg-surface panel-depth";
/**
 * A workspace card's layout in the workspace: a flex column as tall as what it holds (fit, don't fill: the owner's request of
 * 30 Nov 2026). The window's height is the limit its paged lists are measured against (useRowBudget), never a height to
 * reach: a card holding three rows is three rows tall, and the page's background shows under it.
 */
export const WS_CARD_FILL = "ws:flex ws:flex-col";
/** A workspace card's footer: drawn in the workspace only, right under what the card holds, 44px tall. */
export const WS_FOOT = "hidden min-h-11 items-center gap-3 border-t border-border/70 px-3 ws:flex";
/**
 * A footer pinned to its card's foot (WorkspaceFoot `pinned`): only where an equal-height layout makes the card taller than
 * its content on purpose (data-ws-fill: Leaderboards' boards of one row, All Champions' panes), so the footers of the cards
 * side by side keep one baseline. Its list's measure reads it (data-ws-pinned: useRowBudget's footer at the card's foot).
 */
export const WS_FOOT_PINNED = "mt-auto";
