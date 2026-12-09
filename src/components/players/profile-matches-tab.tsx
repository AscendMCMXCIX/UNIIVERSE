import type { Db } from "@/server/db/types";
import type { Session } from "@/server/auth/permissions";
import { canViewPlayerStats, hasPermission, isAdmin } from "@/server/auth/permissions";
import { isSeasonMode } from "@/domain/season-stats";
import { legalRolesFor, poolFor } from "@/domain/roster";
import { getMatchHistory } from "@/server/players/match-history";
import { MatchHistoryView } from "@/components/match-history/match-history-view";
import { EncountersView, type EncountersData } from "@/components/match-history/encounters-view";
import { loadEncounterFocus, loadEncounterPage, loadGamesBySeason, modeCounts } from "@/server/players/encounters";
import { encounterListChoice, readEncounterFocus, type EncounterFocus } from "@/domain/encounters";
import { currentSeason } from "@/server/accounts/sync";
import { type ProfileHeaderData } from "@/server/players/profile-header";
import { listAccountsForPlayer } from "@/server/accounts/repository";
import { getMatchSyncStatus } from "@/server/accounts/refresh";
import { dataStatus } from "@/domain/data-status";
import { describeAccountSync } from "@/domain/account-status";
import { chooseSeason, offeredSeasons } from "@/domain/season";
import { championMap, IdentitySync, refreshFor } from "./profile-sections";
import { cookies } from "next/headers";
import { LIST_PER_COOKIES, readListPer, type PagedListName } from "@/lib/list-per";
import { rowsPerPageCap } from "@/server/demo/test-hooks";
import { riotKeyConfigured } from "@/server/riot/configured";

/**
 * A server-paged list's page size: the address's, else the list's cookie (the one-screen workspace's last
 * row budget: lib/list-per.ts), else the default; and where it came from (the workspace's first paint
 * shows its height tiers only for the default). The demo's test cap (rowsPerPageCap) goes with it.
 */
async function listPer(search: MatchSearch, list: PagedListName): Promise<{ per: number | undefined; perFrom: "address" | "cookie" | "default"; cap: number | null }> {
  const jar = await cookies();
  const cap = rowsPerPageCap(jar);
  const asked = Number(search.per) || undefined;
  if (asked) return { per: asked, perFrom: "address", cap };
  const kept = readListPer(jar.get(LIST_PER_COOKIES[list])?.value);
  return kept ? { per: kept, perFrom: "cookie", cap } : { per: undefined, perFrom: "default", cap };
}

/**
 * The game a link opens, for the page that holds it (getMatchHistory's openMatch), where the page size is the workspace's:
 * the address's or the list's cookie (the workspace's last budget). With neither, the server's default (the flow's, and a
 * first visit's before the workspace has measured) keeps its first page: the flow's rule, a link to a game on another page
 * opening the match window, stands; the workspace then writes its budget with no page, and the server finds the game's.
 */
function workspaceMatch(search: MatchSearch, sized: { perFrom: "address" | "cookie" | "default" }): string | null {
  return sized.perFrom !== "default" && typeof search.match === "string" && search.match ? search.match : null;
}

/* The player profile's Match History tab (components/players/profile-sections.tsx has the frame shared by every tab). */

export interface MatchSearch {
  season?: string;
  mode?: string;
  role?: string;
  scope?: string;
  champion?: string;
  account?: string;
  page?: string;
  per?: string;
  /** The game open (the match window, or under its card): a link to it opens with the list on its page in the workspace (getMatchHistory's openMatch). */
  match?: string;
  /** "encounters": the players met in the games, with their own choices (domain/encounters encounterListChoice). */
  view?: string;
  /** In Encounters, one player's games (domain/encounters readEncounterFocus): their key, and a side. */
  met?: string;
  side?: string;
  rel?: string;
  min?: string;
  sort?: string;
  q?: string;
  limit?: string;
  /** Encounters' workspace pages (domain/encounters encounterListChoice): the page and its size. */
  epage?: string;
  eper?: string;
  /** Match History's own Refine choices (domain/history-refine readRefine). */
  result?: string;
  patch?: string;
  from?: string;
  to?: string;
  with?: string;
  against?: string;
  hl?: string;
  group?: string;
}

/** Match History: the player's stored Riot games, a page at a time, or the players met in them (Encounters); details open on top. */
export async function ProfileMatchesTab(props: { db: Db; header: ProfileHeaderData; session: Session | null; basePath: string; search: MatchSearch }) {
  return (
    <>
      <IdentitySync header={props.header} session={props.session} />
      <ProfileMatchesTabBody {...props} />
    </>
  );
}

async function ProfileMatchesTabBody({ db, header, session, basePath, search }: { db: Db; header: ProfileHeaderData; session: Session | null; basePath: string; search: MatchSearch }) {
  const player = header.player;
  const self = session?.playerId === player.id;
  if (!self && !hasPermission(session, "view-teammate-stats")) return <p className="rounded-panel border border-border bg-surface p-4 text-sm text-fg-muted">Teammates&apos; match histories are not part of your access.</p>;
  if (search.view === "encounters") {
    const focus = readEncounterFocus(search);
    return focus ? <ProfileEncounterGamesBody db={db} header={header} session={session} basePath={basePath} search={search} focus={focus} /> : <ProfileEncountersBody db={db} header={header} session={session} basePath={basePath} search={search} />;
  }
  const sized = await listPer(search, search.group === "sessions" ? "sessions" : "games");
  const [data, championsById, syncStatus, accounts] = await Promise.all([
    getMatchHistory(db, player.id, { season: Number(search.season) || null, mode: isSeasonMode(search.mode) ? search.mode : "all", role: search.role ?? null, scope: search.scope ?? null, championId: search.champion ?? null, accountId: search.account ?? null, page: Number(search.page) || undefined, per: sized.per, openMatch: workspaceMatch(search, sized), refine: { result: search.result, patch: search.patch, from: search.from, to: search.to, with: search.with, against: search.against, hl: search.hl, group: search.group } }, (r) => (legalRolesFor(player).includes(r) ? poolFor(player, r) : []), (id) => canViewPlayerStats(session, id), { admin: isAdmin(session) }),
    championMap(db),
    getMatchSyncStatus(db, player.id),
    listAccountsForPlayer(db, player.id),
  ]);
  return <MatchHistoryView data={data} championsById={championsById} basePath={`${basePath}/matches`} playerId={player.id} playerName={player.displayName} status={gamesStatus(accounts, syncStatus, data)} refresh={refreshFor(session, player.id, syncStatus)} perFrom={sized.perFrom} cap={sized.cap} />;
}

/**
 * The games list's data status: the accounts' syncs, the games on the page whose items are still
 * being collected, and those whose stored record holds no items (their cards draw no build, so the
 * page says it once instead of every card showing empty slots).
 */
function gamesStatus(accounts: Awaited<ReturnType<typeof listAccountsForPlayer>>, sync: Awaited<ReturnType<typeof getMatchSyncStatus>>, page: { missingOnPage: number; unrecordedOnPage: number } = { missingOnPage: 0, unrecordedOnPage: 0 }) {
  const riotConfigured = riotKeyConfigured();
  const { missingOnPage, unrecordedOnPage } = page;
  return dataStatus({
    accounts: accounts.map((a) => describeAccountSync({ syncStatus: a.syncStatus, syncError: a.syncError, lastSyncAt: a.lastSyncAt, puuid: a.puuid, resolveAttempts: a.resolveAttempts, history: a.historyBackfill, riotConfigured })),
    checkedAt: sync.checkedAt,
    attemptedAt: sync.attemptedAt,
    newestGameAt: sync.newestGameAt,
    notes: [
      ...(missingOnPage > 0 ? [{ label: `Items and runes of ${missingOnPage} older game${missingOnPage === 1 ? "" : "s"} on this page are still being collected`, detail: "The account sync adds them; their results already count." }] : []),
      ...(unrecordedOnPage > 0 ? [{ label: `Items of ${unrecordedOnPage} game${unrecordedOnPage === 1 ? "" : "s"} on this page were not recorded`, detail: "Their stored records hold no items, so their cards show no build; their results and figures still count." }] : []),
    ],
  });
}

/**
 * Match History → Encounters → one player: their games, as Match History lists games (the same
 * cards, breakdown and match window), in the season, game mode and account Encounters counted
 * them in, all of them or one side's, with their records above. The player is named by the list's
 * opaque key, never by account; every game comes from the player's own stored games, so this shows
 * nothing the list did not already count.
 */
async function ProfileEncounterGamesBody({ db, header, session, basePath, search, focus }: { db: Db; header: ProfileHeaderData; session: Session | null; basePath: string; search: MatchSearch; focus: EncounterFocus }) {
  const player = header.player;
  const [accounts, syncStatus, seasonNow, championsById] = await Promise.all([listAccountsForPlayer(db, player.id), getMatchSyncStatus(db, player.id), currentSeason(db), championMap(db)]);
  const ids = accounts.map((a) => a.id);
  const accountId = search.account && ids.includes(search.account) ? search.account : null;
  const bySeason = await loadGamesBySeason(db, ids, accountId);
  const season = chooseSeason(search.season, offeredSeasons(seasonNow, bySeason.map((r) => r.season)), seasonNow);
  const mode = isSeasonMode(search.mode) ? search.mode : "all";
  const met = await loadEncounterFocus(db, { accountIds: accountId ? [accountId] : ids, season, mode }, focus);
  const sized = await listPer(search, "met");
  const data = await getMatchHistory(db, player.id, { season, mode, accountId, page: Number(search.page) || undefined, per: sized.per, onlyMatchIds: met.matchIds, openMatch: workspaceMatch(search, sized) }, (r) => (legalRolesFor(player).includes(r) ? poolFor(player, r) : []), (id) => canViewPlayerStats(session, id), { admin: isAdmin(session) });
  const encounter = { focus, list: encounterListChoice(search), summary: met.summary, renamed: met.renamed, opgg: met.opgg };
  return <MatchHistoryView data={data} championsById={championsById} basePath={`${basePath}/matches`} playerId={player.id} playerName={player.displayName} status={gamesStatus(accounts, syncStatus, data)} refresh={refreshFor(session, player.id, syncStatus)} encounter={encounter} perFrom={sized.perFrom} cap={sized.cap} />;
}

/**
 * Match History → Encounters: the players met in the player's games with the same season, game mode
 * and account choice as the games list. Two narrow reads, both counted in the database: the games
 * per season and queue (the choices), then one page of players (server/players/encounters).
 */
async function ProfileEncountersBody({ db, header, session, basePath, search }: { db: Db; header: ProfileHeaderData; session: Session | null; basePath: string; search: MatchSearch }) {
  const player = header.player;
  const [accounts, sync] = await Promise.all([listAccountsForPlayer(db, player.id), getMatchSyncStatus(db, player.id)]);
  const ids = accounts.map((a) => a.id);
  const accountId = search.account && ids.includes(search.account) ? search.account : null;
  const [bySeason, seasonNow] = await Promise.all([loadGamesBySeason(db, ids, accountId), currentSeason(db)]);
  const seasons = offeredSeasons(seasonNow, bySeason.map((r) => r.season));
  const season = chooseSeason(search.season, seasons, seasonNow);
  const mode = isSeasonMode(search.mode) ? search.mode : "all";
  // The workspace's page size: the address's, else the list's cookie (its last row budget, for the first paint; the flow,
  // which shows the first 25 and Show more, drops it once it knows: EncountersView).
  const jar = await cookies();
  const asked = encounterListChoice(search);
  const kept = asked.per === null && !search.limit ? readListPer(jar.get(LIST_PER_COOKIES.encounters)?.value) : null;
  const sized = kept ? { ...asked, per: kept } : asked;
  const scopeOf = { accountIds: accountId ? [accountId] : ids, season, mode };
  let page = await loadEncounterPage(db, scopeOf, sized);
  // A page past the list's end (an old address, a list that shrank): its last page.
  const last = sized.per ? Math.max(1, Math.ceil(page.total / sized.per)) : 1;
  const choice = sized.per && sized.page > last ? { ...sized, page: last } : sized;
  if (choice !== sized) page = await loadEncounterPage(db, scopeOf, choice);
  const data: EncountersData = {
    filter: { season, mode, role: null, scope: "all", championId: null, accountId },
    seasons,
    currentSeason: seasonNow,
    accountOptions: accounts.length > 1 ? accounts.map((a) => ({ id: a.id, riotId: a.riotId, label: a.label })) : [],
    accountsLinked: accounts.length,
    modes: modeCounts(bySeason, { season, mode, account: !!accountId }),
    choice,
    page,
    perFrom: asked.per !== null ? "address" : kept ? "cookie" : "default",
    cap: rowsPerPageCap(jar),
  };
  // The games list's status and Refresh: the players met come from the same games.
  return <EncountersView data={data} basePath={`${basePath}/matches`} status={gamesStatus(accounts, sync)} refresh={refreshFor(session, player.id, sync)} />;
}
