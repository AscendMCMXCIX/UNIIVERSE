/**
 * Match History's pager, as data: which pages it offers and how it folds on a narrow phone. Shared
 * since 27 Nov 2026 (ui/pager-data.ts, the component `Pager` in ui/pager.tsx); re-exported here so Match
 * History's imports and its tests stand.
 */
import { budgetPageOf } from "@/lib/list-per";

export { pageList, pagerFold, pagerItems, pagerRem, widestItems, type PagerItem } from "@/components/ui/pager-data";

/**
 * The page of `per` cards a new budget shows (pure, for its unit test): the one holding the game open (`open`, where it is on
 * the page shown), else, with no game open, the one holding the page's first card, as usePagedList does for another budget
 * (ui/row-budget.ts). Null while the game open is not on the page shown (a link to a game on another page): the page is left
 * out of the address, and the server takes the one holding it (lib/list-per.ts, budgetPageOf and pageHolding).
 */
export function budgetPage(page: { page: number; per: number; rows: ReadonlyArray<{ matchId: string }> }, open: string | null, per: number): number | null {
  return budgetPageOf({ offset: (page.page - 1) * page.per, ids: page.rows.map((r) => r.matchId) }, open, per);
}

/** The address's query as a set of keys and values, in no order (two queries that say the same thing compare equal). */
function sortedQuery(search: string): string {
  const q = new URLSearchParams(search);
  q.sort();
  return q.toString();
}

/**
 * The one-screen workspace's page-size write (pure, for its unit test; match-history-view.tsx): the `per` and `page` the
 * address gets for the row budget (`perPage`), `page` null to leave it out (the server then takes the page holding the game
 * the address names: budgetPage), or null when nothing is to be written. Each write is a server render of the list (Vercel
 * Active CPU, docs/HOSTING_USAGE.md), so it goes out only when it changes something:
 * - never before the budget is known, for an empty list, or where the server already drew the budget's size (`page.per`) and no
 *   game a link opened is off the page (`stray`);
 * - never where the address already says what it would write (`search`: the window's address now): the server has that page
 *   on its way, or drew it already;
 * - never a size already written while the game open now has been open (`gameOpen`, `writtenWhileOpen`): the window's reader
 *   resizing to a new size gets it (one render for the size the window comes to rest at), but a budget that comes back to a
 *   size it had, or flips between two, waits until the game is closed rather than draw the list again and again behind it.
 */
export function pageSizeWrite(o: {
  perPage: number | null;
  page: { page: number; per: number; total: number; rows: ReadonlyArray<{ matchId: string }> };
  /** The game the address names (?match=), if any. */
  match: string | null;
  /** A game a link opened that is not on the page shown, where the server has not looked for its page. */
  stray: boolean;
  /** The window's address now (its query). */
  search: string;
  /** A game is open (in the game window, or under its card). */
  gameOpen: boolean;
  /** The page sizes written while that game has been open. */
  writtenWhileOpen: readonly number[];
}): { per: string; page: string | null } | null {
  const { perPage, page } = o;
  if (perPage === null || page.total === 0) return null;
  if (perPage === page.per && !o.stray) return null;
  if (o.gameOpen && o.writtenWhileOpen.includes(perPage)) return null;
  const to = budgetPage(page, o.match, perPage);
  const write = { per: String(perPage), page: to === null ? null : String(to) };
  const next = new URLSearchParams(o.search);
  next.set("per", write.per);
  if (write.page === null) next.delete("page");
  else next.set("page", write.page);
  return sortedQuery(next.toString()) === sortedQuery(o.search) ? null : write;
}

/** What says which list a page of Match History belongs to (MatchHistoryPage's own fields), for keepsLoadedDetails. */
export interface ListSlice {
  page: number;
  per: number;
  total: number;
  filter: unknown;
  refine: unknown;
}

/**
 * Whether a list's new page of data keeps the game details it has loaded (pure, for its unit test; MatchDetailCache in
 * match-detail-cache.tsx): the same list (its filter, Refine's choices and its games) at another page size or another page:
 * the workspace's page-size write, a step of the game window across a page's end, the pager. A game's details do not
 * depend on the page it is listed on, so a game open while the list behind it is sliced again asks for nothing again (its
 * details, timeline, groups, ranks and meetings: five server calls). The same page again (a refresh: a bookmark, a Riot
 * refresh) or another list starts them afresh, as before.
 */
export function keepsLoadedDetails(was: ListSlice, now: ListSlice): boolean {
  if (was.page === now.page && was.per === now.per) return false;
  return was.total === now.total && JSON.stringify(was.filter) === JSON.stringify(now.filter) && JSON.stringify(was.refine) === JSON.stringify(now.refine);
}
