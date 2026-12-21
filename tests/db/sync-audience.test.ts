import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { sql, type SQL } from "drizzle-orm";
import { testDb } from "./helpers";
import { createDb, type DbHandle } from "@/server/db/create";
import type { Db } from "@/server/db/types";
import { canViewPlayerStats, hasPermission, isAdmin, type Capability, type Permission, type Session } from "@/server/auth/permissions";
import { mayOpenProfile } from "@/server/auth/profile-access";
import { needsSetup } from "@/server/auth/session-record";
import { gameAudience } from "@/server/players/game-audience";
import { eraseSubject } from "@/server/privacy/erasure";
import { getCurrentLineup, getOrCreateTeam, listPlayers } from "@/server/repositories/team";
import { syncScope } from "@/server/sync/scope";
import { standInKey, standIns } from "@/server/sync/stand-in";
import { RANKED_YEAR_START } from "@/domain/ranked-year";
import { isShownPublicly } from "@/domain/social-links";
import { copyWrite } from "@/sync/apply";
import { REPLICATED, type ColumnRule, type RowRule, type TableRule } from "@/sync/catalogue";
import type { ScopeView } from "@/sync/protocol";
import { redactRow, type Row } from "@/sync/redact";
import { columnEnforcement, jsReduced, rowCondition } from "@/sync/rules";

/*
  P2 and P13 (docs/2.0/design/phase-9/catalogue-privacy.md §4; PLAN-phase9 9c): each viewer's copy holds
  exactly the rows and columns the web shows them, the bookmarks included.

  The oracle is written here from the website's own page gates, never from src/server/sync/scope.ts:
  - the members the Team, Players and Leaderboards pages list (listPlayers), the lineup they show
    (getCurrentLineup), the profiles that open (mayOpenProfile, behind view-players), whose statistics
    show (canViewPlayerStats), and the members a profile's games name with their linked Riot ID
    (gameAudience), in the games the copy holds (from two days before the ranked year's start);
  - each table's rows and columns as catalogue-privacy.md §3.4 states them for those audiences, written
    out here column by column, so that flipping any rule of src/sync/catalogue.ts changes what the
    server sends and fails the check (the mutation check, last).

  Eleven viewers: an administrator; a standard member; view-team only; view-players only; statistics
  only; view-matches only; view-matches with statistics; no rights; a personal-use member; a member
  with no rights who played with teammates (co-played games); a member still in first-time setup. And
  the Owner, the only account whose own role is not "player". The current lineup keeps an archived
  player and a personal-use player. Each step changes the server (a grant, an archive and a restore,
  a move to personal use, an account moved to another player, a new co-played game, a revoke, an
  erasure), and after each one:
  - the scope syncScope sends (protocol 2's ScopeView) holds the oracle's sets;
  - the server's half: what the server sends each viewer of each table (the catalogue's row rule over
    the scope, redactRow, the stand-ins) equals the oracle's rows, value for value;
  - the device's half: a copy that holds what the server sent is left unchanged by the device's own
    enforcement with the same scope; and a copy of the step before, enforced with the new scope,
    holds no row the viewer may no longer hold and no value the new scope withholds (it can only
    delete or blank: a row the server changed is the pull's to correct).

  Every value is synthetic and random per run: no real name, Riot ID or PUUID. Failures name a viewer,
  a table, a column and counts, never a value.
*/

const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];
const ident = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const tableSql = (name: string): SQL => sql.raw(`public.${ident(name)}`);
const list = (ids: readonly string[]): SQL => sql`(SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)`;
const sorted = (values: Iterable<string>): string[] => [...new Set(values)].sort();
type Executor = Pick<Db, "execute">;

const DAY = 86_400_000;
/** The copy's games: from two days before heldFrom, the ranked year's start (catalogue §3.7). */
const GAMES_FROM = RANKED_YEAR_START - 2 * DAY;
const EPOCH = "1970-01-01T00:00:00.000Z";
const RATES = "multikill-champion-rates";
/** The app_settings keys a copy holds (catalogue §3.4's table); the multikill rates only with statistics. */
const SETTINGS: readonly string[] = ["branding", "resources", "riot_assets", "riot_build_data", "riot_shard_names", "champion_abilities", RATES];
/** The rights a ScopeView lists, in their frozen order (protocol 2). */
const SCOPE_RIGHT_NAMES: readonly Permission[] = ["view-team", "view-players", "view-teammate-stats", "view-matches", "manage-lineup", "manage-players", "manage-matches"];
const RANK = ["tier", "division", "league_points", "ranked_wins", "ranked_losses", "rank_updated_at", "rank_queue"];
const PROFILE_COLUMNS = ["primary_role", "secondary_role", "featured_champion_id", "featured_skin_num", "card_accent", "card_style", "card_banner_version"];
const STAND_IN = /^~1\.[A-Za-z0-9_-]{22}$/;

/** A table's rows as JSON objects (as the server reads them), in key order. */
async function read(db: Executor, rule: TableRule, where: SQL = sql`true`): Promise<Row[]> {
  const order = sql.raw(rule.key.map((c) => `t.${ident(c)}`).join(", "));
  return rowsOf<{ r: Row }>(await db.execute(sql`SELECT to_jsonb(t) AS r FROM ${tableSql(rule.table)} AS t WHERE ${where} ORDER BY ${order}`)).map((x) => x.r);
}

/** Rows into a table, each column typed by the table's own row type. */
async function write(db: Executor, table: string, rows: readonly Row[]): Promise<void> {
  if (!rows.length) return;
  const names = sql.raw(Object.keys(rows[0]!).map(ident).join(", "));
  await db.execute(sql`INSERT INTO ${tableSql(table)} (${names}) SELECT ${names} FROM json_populate_recordset(NULL::${tableSql(table)}, ${JSON.stringify(rows)}::json)`);
}

/* ---------- The fixture: one team, seventeen players, synthetic and random per run ---------- */

const NAMES = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliet", "kilo", "lima", "mike", "november", "oscar", "xray", "zulu"] as const;
type Name = (typeof NAMES)[number];
/** A player without an account: an archived substitute. */
const NO_USER: readonly Name[] = ["mike"];
const P = Object.fromEntries(NAMES.map((n) => [n, randomUUID()])) as Record<Name, string>;
const U = Object.fromEntries([...NAMES, "none"].map((n) => [n, randomUUID()])) as Record<Name | "none", string>;
/** One Riot account per player, alpha's second (moved to delta later), bravo's demo account (no PUUID) and an opponent's. */
const ACCOUNTS = [...NAMES, "alpha2", "bravoDemo", "opponent"] as const;
type AccountName = (typeof ACCOUNTS)[number];
const A = Object.fromEntries(ACCOUNTS.map((n) => [n, randomUUID()])) as Record<AccountName, string>;
const PUUID = Object.fromEntries(ACCOUNTS.map((n) => [n, randomBytes(58).toString("base64url")])) as Record<AccountName, string>;
const TEAM = randomUUID();
const OTHER_TEAM = randomUUID();
const LINEUP = { current: randomUUID(), old: randomUUID() };
const PRESET = randomUUID();
const CHAMPIONS = ["AudienceChampionA", "AudienceChampionB"];
const at = (month: number, day: number, minute = 0) => new Date(Date.UTC(2026, month, day, 12, minute)).toISOString();
const match = (n: number) => `EUW1_73${String(n).padStart(8, "0")}`;

interface Game {
  n: number;
  at: number;
  accounts: AccountName[];
  strangers: number;
}
/**
 * The games, by the accounts in them (all on one side) and strangers. M6 is from before the copy's games
 * window. M10 has a member of another team in it, whom a member's games never name.
 */
const GAMES: Game[] = [
  { n: 1, at: Date.UTC(2026, 10, 5), accounts: ["alpha", "bravo"], strangers: 1 },
  { n: 2, at: Date.UTC(2026, 10, 6), accounts: ["juliet", "bravo", "xray", "kilo", "india"], strangers: 1 },
  { n: 3, at: Date.UTC(2026, 10, 7), accounts: ["hotel"], strangers: 2 },
  { n: 4, at: Date.UTC(2026, 10, 8), accounts: ["india", "alpha2"], strangers: 1 },
  { n: 5, at: Date.UTC(2026, 10, 9), accounts: ["kilo"], strangers: 1 },
  { n: 6, at: Date.UTC(2025, 11, 20), accounts: ["juliet", "charlie"], strangers: 1 },
  { n: 7, at: Date.UTC(2026, 10, 10), accounts: ["echo", "delta"], strangers: 1 },
  { n: 8, at: Date.UTC(2026, 10, 11), accounts: ["november", "juliet"], strangers: 1 },
  { n: 9, at: Date.UTC(2026, 10, 12), accounts: ["xray"], strangers: 1 },
  { n: 10, at: Date.UTC(2026, 10, 13), accounts: ["bravo", "zulu"], strangers: 1 },
  { n: 11, at: Date.UTC(2026, 10, 14), accounts: ["zulu"], strangers: 1 },
  { n: 13, at: Date.UTC(2026, 10, 15), accounts: ["foxtrot", "golf"], strangers: 1 },
];
/** The co-played game stored at the step "a new co-played game". */
const NEW_GAME: Game = { n: 12, at: Date.UTC(2026, 10, 20), accounts: ["hotel", "charlie"], strangers: 1 };

/** The bookmarks (P13), by the game and who shared it (null: a mark on a game, no sharer). */
const BOOKMARKS = {
  /** M1, alpha and bravo together; made by alpha. */
  pair: { id: randomUUID(), match: 1, player: null, by: "alpha" },
  /** bravo's share of a game alone. */
  bravoShare: { id: randomUUID(), match: 10, player: "bravo", by: "bravo" },
  /** An archived player's share of a game alone: never shown. */
  archivedShare: { id: randomUUID(), match: 5, player: "kilo", by: "kilo" },
  /** xray's share of M2, which juliet and bravo also played. */
  xrayTogether: { id: randomUUID(), match: 2, player: "xray", by: "xray" },
  /** xray's share of a game alone. */
  xrayAlone: { id: randomUUID(), match: 9, player: "xray", by: "xray" },
  /** A personal-use player's share: never shown. */
  personalShare: { id: randomUUID(), match: 4, player: "india", by: "india" },
  /** A mark on M12 before it is stored; made by hotel. */
  later: { id: randomUUID(), match: 12, player: null, by: "hotel" },
  /** A mark on M7 (echo and delta together), made by golf. */
  golfMark: { id: randomUUID(), match: 7, player: null, by: "golf" },
} as const satisfies Record<string, { id: string; match: number; player: Name | null; by: Name }>;
type BookmarkName = keyof typeof BOOKMARKS;

const session = (name: Name, fields: Partial<Session> = {}): Session => ({ userId: U[name], role: "player", label: "Audience test", playerId: P[name], username: null, hasPassword: true, mustChangePassword: false, setupComplete: true, teamMember: true, admin: false, ...fields });
const only = (...capabilities: Capability[]) => ({ capabilities });

/** The eleven viewers and the Owner as they start; the grant and revoke steps change their sessions. */
const START = {
  admin: session("oscar", { admin: true }),
  owner: session("bravo", { role: "owner" }),
  standard: session("alpha"),
  teamOnly: session("charlie", only("view-team")),
  playersOnly: session("delta", only("view-players")),
  statsOnly: session("echo", only("view-teammate-stats")),
  matchesOnly: session("foxtrot", only("view-matches")),
  matchesStats: session("golf", only("view-matches", "view-teammate-stats", "manage-matches")),
  noRights: session("hotel", only()),
  personal: session("india", { teamMember: false }),
  restricted: session("juliet", only("edit-own-profile", "manage-own-riot-accounts")),
  setup: session("lima", { setupComplete: false }),
} satisfies Record<string, Session>;
type Viewer = keyof typeof START;
const VIEWERS = Object.keys(START) as Viewer[];

/* ---------- The oracle's sets, from the page gates ---------- */

interface Gates {
  /** The team the pages show (getOrCreateTeam). */
  team: string;
  userId: string;
  self: string | null;
  admin: boolean;
  rights: Permission[];
  roster: string[];
  kept: string[];
  directory: string[];
  stats: string[];
  coPlayers: string[];
  linked: string[];
  accounts: string[];
  coAccounts: string[];
  /** Every slot of the current lineup (the Team, Players and Leaderboards pages). */
  LU: boolean;
  /** The substitutes (the Team page). */
  T: boolean;
  /** The bookmarks (Team → Matches, which needs the statistics as well). */
  M: boolean;
  /** The multikill rates (the Leaderboards' Multikills board). */
  statsHolder: boolean;
  /** Accounts the viewer's games name with their linked Riot ID (gameAudience), whether or not CA lists them. */
  named: string[];
}

/** What the website shows this session, from its pages' own gates; null when it shows nothing but setup. */
async function pageGates(db: Db, viewer: Session): Promise<Gates | null> {
  // requirePageAccess sends a session in first-time setup to /welcome, and no other page opens.
  if (!viewer.userId || viewer.certification === true || needsSetup(viewer)) return null;
  const team = (await getOrCreateTeam(db)).id;
  const players = rowsOf<{ id: string }>(await db.execute(sql`SELECT id::text AS id FROM players ORDER BY id`)).map((r) => r.id);
  const accounts = rowsOf<{ id: string; player: string; puuid: string | null }>(
    await db.execute(sql`SELECT id::text AS id, player_id::text AS player, puuid FROM riot_accounts WHERE owner_type = 'player' AND player_id IS NOT NULL ORDER BY id`),
  );
  const admin = isAdmin(viewer);
  const has = (p: Permission) => hasPermission(viewer, p);
  const self = viewer.playerId && players.includes(viewer.playerId) ? viewer.playerId : null;
  const own = self ? [self] : [];
  // Team (view-team), Players (view-players) and Leaderboards (view-teammate-stats) list the current members and show the lineup.
  const lists = has("view-team") || has("view-players") || has("view-teammate-stats");
  const roster = lists ? (await listPlayers(db, team)).map((p) => p.id) : [];
  // The lineup keeps its archived and personal-use players visible (getActiveLineupProfiles keeps them).
  const slots = lists ? Object.values((await getCurrentLineup(db, team)).slots).filter((id): id is string => !!id) : [];
  const kept = slots.filter((id) => !roster.includes(id));
  // A profile opens with the Players directory's right, for the profiles mayOpenProfile allows.
  const directory: string[] = [];
  if (has("view-players")) for (const id of players) if (await mayOpenProfile(db, viewer, id)) directory.push(id);
  // Statistics show on the pages that list or open a profile, for whom canViewPlayerStats allows.
  const stats = sorted([...roster, ...directory, ...own]).filter((id) => canViewPlayerStats(viewer, id));
  const accountsOf = (ids: readonly string[]) => accounts.filter((a) => ids.includes(a.player)).map((a) => a.id);
  // The games of each profile whose games the viewer opens, in the copy's window: the members they name.
  const named = new Set<string>();
  for (const player of stats) {
    const mine = accounts.filter((a) => a.player === player);
    if (!mine.length) continue;
    const games = rowsOf<{ participants: Array<{ puuid?: string | null }> | string }>(
      await db.execute(sql`SELECT d.participants FROM match_details d WHERE d.match_id IN (SELECT am.match_id FROM account_matches am WHERE am.account_id IN ${list(mine.map((a) => a.id))} AND am.game_creation >= ${GAMES_FROM}::bigint)`),
    );
    for (const game of games) {
      const participants = typeof game.participants === "string" ? (JSON.parse(game.participants) as Array<{ puuid?: string | null }>) : game.participants;
      const puuids = participants.map((p) => p.puuid).filter((p): p is string => typeof p === "string" && p !== "");
      const audience = await gameAudience(db, { playerId: player, ownPuuids: mine.map((a) => a.puuid) }, puuids, (id) => canViewPlayerStats(viewer, id), { admin });
      for (const puuid of audience.members.keys()) for (const a of accounts) if (a.puuid === puuid) named.add(a.id);
    }
  }
  // CA is listed only for viewers whose directory does not already hold every member (catalogue §3.2).
  const coAccounts = !admin && !has("view-players") ? sorted(named) : [];
  const shown = new Set([...roster, ...kept, ...directory, ...own]);
  const coPlayers = sorted(accounts.filter((a) => coAccounts.includes(a.id) && !shown.has(a.player)).map((a) => a.player));
  return {
    team,
    userId: viewer.userId,
    self,
    admin,
    rights: SCOPE_RIGHT_NAMES.filter(has),
    roster: sorted(roster),
    kept: sorted(kept),
    directory: sorted(directory),
    stats,
    coPlayers,
    linked: sorted(accountsOf(sorted([...directory, ...stats, ...own]))),
    accounts: sorted(accountsOf(stats)),
    coAccounts,
    LU: lists,
    T: has("view-team"),
    M: has("view-matches") && has("view-teammate-stats"),
    statsHolder: has("view-teammate-stats"),
    named: sorted(named),
  };
}

/* ---------- The oracle's rows: catalogue §3.4, table by table, for the gates above ---------- */

/** What a row rule reads besides the row: the lineups, the accounts and their games (the server's, or a copy's). */
interface Data {
  lineups: Row[];
  accounts: Row[];
  games: Row[];
}
const dataOf = (tables: ReadonlyMap<string, Row[]>): Data => ({ lineups: tables.get("lineups") ?? [], accounts: tables.get("riot_accounts") ?? [], games: tables.get("account_matches") ?? [] });
const inList = (ids: readonly string[], value: unknown): boolean => typeof value === "string" && ids.includes(value);
const profileSet = (g: Gates): string[] => [...g.roster, ...g.kept, ...g.directory, ...(g.self ? [g.self] : [])];
const isCurrentLineup = (data: Data, id: unknown) => data.lineups.some((l) => l.id === id && l.is_current === true);

/** Played together (Team → Matches; played-together.ts): two members' player accounts in the game, with a champion. */
function playedTogether(data: Data, matchId: unknown, members: readonly string[]): boolean {
  const owner = new Map(data.accounts.filter((a) => a.owner_type === "player").map((a) => [a.id, a.player_id]));
  const who = new Set(data.games.filter((m) => m.match_id === matchId && m.champion_id !== null).map((m) => owner.get(m.account_id)));
  return [...who].filter((p) => inList(members, p)).length >= 2;
}

/** Whether the viewer's pages show this row (catalogue §3.4's row rules, over the gates). */
function rowShown(table: string, row: Row, g: Gates, data: Data): boolean {
  switch (table) {
    case "teams":
    case "patches":
    case "champions":
    case "champion_skins":
      return true;
    case "players":
      return inList(profileSet(g), row.id) || inList(g.coPlayers, row.id);
    case "users":
      return row.player_id !== null && inList(profileSet(g), row.player_id);
    case "player_champion_pools":
    case "player_role_pools":
      return inList(profileSet(g), row.player_id);
    case "riot_accounts":
      return row.owner_type === "player" && (inList(g.linked, row.id) || inList(g.coAccounts, row.id));
    case "account_matches":
    case "account_mastery":
    case "account_champion_history":
    case "rank_snapshots":
      return inList(g.accounts, row.account_id);
    case "lineups":
      return row.is_current === true;
    case "lineup_slots":
      return isCurrentLineup(data, row.lineup_id) && (g.LU || (g.self !== null && row.player_id === g.self));
    case "lineup_substitutes":
      return g.T && isCurrentLineup(data, row.lineup_id) && inList(g.roster, row.player_id);
    case "app_settings":
      return SETTINGS.includes(String(row.key)) && (row.key !== RATES || g.statsHolder);
    case "team_bookmarks":
      return g.M && (inList(g.roster, row.player_id) || playedTogether(data, row.riot_match_id, g.roster));
    case "brand_assets":
      return !String(row.kind).endsWith("@web");
  }
  throw new Error(`The oracle has no row rule for ${table}`);
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The links shown publicly, NULL when none is (the profile header; domain/social-links). */
function publicLinks(value: unknown): unknown {
  if (!isObject(value)) return null;
  const kept = Object.entries(value).filter(([, link]) => isObject(link) && isShownPublicly(link));
  return kept.length ? Object.fromEntries(kept) : null;
}

/** A season's history collection as the account panels read it: one total offset, done when every queue is. */
function backfillSummary(value: unknown): unknown {
  if (!isObject(value)) return null;
  const queues = isObject(value.queues) ? Object.values(value.queues).filter(isObject) : [];
  const out: Record<string, unknown> = {
    season: value.season ?? null,
    startedAt: value.startedAt ?? null,
    completedAt: value.completedAt ?? null,
    queues: { all: { offset: queues.reduce((n, q) => n + (typeof q.offset === "number" ? q.offset : 0), 0), done: queues.every((q) => q.done === true) } },
  };
  if ("previous" in value) out.previous = isObject(value.previous) ? { season: value.previous.season ?? null, completedAt: value.previous.completedAt ?? null, queues: {} } : null;
  return out;
}

/** The multikill rates as the Multikills board reads them: no erasure marks, no match counts, `own` within St. */
function ratesFor(value: unknown, stats: readonly string[]): unknown {
  if (!isObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === "clearedAt" || key === "generation") continue;
    if (key !== "seasons" || !isObject(entry)) {
      out[key] = entry;
      continue;
    }
    out.seasons = Object.fromEntries(
      Object.entries(entry).map(([season, rates]) => {
        if (!isObject(rates)) return [season, rates];
        const kept: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(rates)) {
          if (k === "matches") continue;
          kept[k] = k === "own" && isObject(v) ? Object.fromEntries(Object.entries(v).filter(([player]) => stats.includes(player))) : v;
        }
        return [season, kept];
      }),
    );
  }
  return out;
}

/**
 * The row as the viewer's pages show it (catalogue §3.4's column rules). "server": from the stored row,
 * PUUIDs as their stand-ins; "device": from a row a copy holds, whose PUUIDs must already be stand-ins.
 */
function shownRow(table: string, row: Row, g: Gates, mode: { standIn: (puuid: string) => string } | "device"): Row {
  const out: Row = { ...row };
  const own = g.self !== null && row.player_id === g.self;
  switch (table) {
    case "players": {
      const profile = inList(profileSet(g), row.id);
      if (!profile) {
        for (const c of PROFILE_COLUMNS) out[c] = null;
        Object.assign(out, { additional_roles: [], group: "main", sort_order: 0, created_at: EPOCH, updated_at: EPOCH });
      }
      const self = g.self !== null && row.id === g.self;
      if (!self) out.riot_id = null;
      out.social_links = self ? row.social_links : inList([...g.roster, ...g.kept, ...g.directory], row.id) ? publicLinks(row.social_links) : null;
      Object.assign(out, { notes: "", public_profile: false, public_name: null });
      break;
    }
    case "users":
      if (!own) Object.assign(out, { setup_completed_at: row.setup_completed_at === null ? null : EPOCH, username: `@${String(row.id)}`, display_name: "", role: "player", is_admin: false });
      Object.assign(out, {
        password_hash: null,
        must_change_password: false,
        temporary_password_expires_at: null,
        last_login_at: null,
        setup_progress: null,
        permission_preset_id: null,
        custom_capabilities: null,
        access_groups: [],
        draft_lead: false,
        created_at: EPOCH,
        updated_at: EPOCH,
        certification: null,
      });
      break;
    case "riot_accounts": {
      const linked = inList(g.linked, row.id);
      if (mode === "device") out.puuid = row.puuid === null || row.puuid === "" || (typeof row.puuid === "string" && STAND_IN.test(row.puuid)) ? row.puuid : null;
      else out.puuid = typeof row.puuid === "string" && row.puuid !== "" ? mode.standIn(row.puuid) : row.puuid;
      if (!(inList(g.directory, row.player_id) || own || inList(g.coAccounts, row.id))) Object.assign(out, { game_name: `~${String(row.id)}`, tag_line: "" });
      if (!linked) {
        out.label = row.label === "demo" ? "demo" : "alt";
        out.sync_status = row.sync_status === "demo" ? "demo" : "never";
        Object.assign(out, { sort_order: null, role: null, created_at: EPOCH, resolve_attempts: 0, last_sync_at: null, sync_cursor: null });
      }
      if (!(inList(g.directory, row.player_id) || own)) out.sync_error = null;
      out.history_backfill = linked ? backfillSummary(row.history_backfill) : null;
      if (!inList(g.accounts, row.id)) for (const c of RANK) out[c] = null;
      Object.assign(out, { puuid_resolved_at: null, riot_id_checked_at: null, updated_at: EPOCH });
      break;
    }
    case "app_settings":
      if (row.key === RATES) Object.assign(out, { value: ratesFor(row.value, g.stats), updated_at: EPOCH });
      break;
    case "team_bookmarks":
      if (row.created_by_user_id !== g.userId) out.created_by_user_id = null;
      out.note = "";
      break;
    case "brand_assets":
      Object.assign(out, { content_type: "", data: "\\x", width: null, height: null });
      break;
  }
  return out;
}

/** The oracle's rows of every table for this viewer, from the stored rows. */
function expectedRows(raw: ReadonlyMap<string, Row[]>, g: Gates | null, standIn: (puuid: string) => string): Map<string, Row[]> {
  const data = dataOf(raw);
  return new Map(REPLICATED.map((rule) => [rule.table, g ? (raw.get(rule.table) ?? []).filter((r) => rowShown(rule.table, r, g, data)).map((r) => shownRow(rule.table, r, g, { standIn })) : []]));
}

/* ---------- Comparison: values in one form, differences as counts ---------- */

const TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.(\d+))?(?:Z|[+-]\d{2}(?::?\d{2})?)$/;
/** Times as their instant (to the microsecond), whatever zone or precision the text has. */
function norm(value: unknown): unknown {
  if (typeof value === "string") {
    const m = TIME.exec(value);
    return m ? `time:${Date.parse(value.replace(" ", "T"))}.${(m[1] ?? "").padEnd(6, "0").slice(3, 6)}` : value;
  }
  if (Array.isArray(value)) return value.map(norm);
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, norm(v)]));
  return value;
}
const keyOf = (rule: TableRule, row: Row) => JSON.stringify(rule.key.map((c) => norm(row[c])));
const byKey = (rule: TableRule, rows: readonly Row[]) => new Map(rows.map((r) => [keyOf(rule, r), norm(r) as Row]));

/** How two sets of a table's rows differ, as counts by column; empty when they are equal. */
function differences(label: string, rule: TableRule, actual: readonly Row[], expected: readonly Row[]): string[] {
  const have = byKey(rule, actual);
  const want = byKey(rule, expected);
  const out: string[] = [];
  const extra = [...have.keys()].filter((k) => !want.has(k)).length;
  const missing = [...want.keys()].filter((k) => !have.has(k)).length;
  if (extra) out.push(`${label} ${rule.table}: ${extra} rows not expected`);
  if (missing) out.push(`${label} ${rule.table}: ${missing} rows missing`);
  const columns = new Map<string, number>();
  for (const [k, row] of have) {
    const other = want.get(k);
    if (!other) continue;
    for (const c of new Set([...Object.keys(row), ...Object.keys(other)])) if (!isDeepStrictEqual(row[c], other[c])) columns.set(c, (columns.get(c) ?? 0) + 1);
  }
  for (const [c, n] of columns) out.push(`${label} ${rule.table}.${c}: ${n} rows differ`);
  return out;
}

const VIEW_FIELDS = ["userId", "self", "admin", "rights", "roster", "kept", "directory", "stats", "coPlayers", "linked", "accounts", "coAccounts"] as const;

/* ---------- The mutation check: each rule of the catalogue flipped ---------- */

interface Mutant {
  label: string;
  table: string;
  /** Whether the row rule changed (the rows are read again), or a column rule (the same rows, redacted again). */
  rows: boolean;
  rule: TableRule;
}

function mutants(): Mutant[] {
  const out: Mutant[] = [];
  for (const rule of REPLICATED) {
    for (const [column, r] of Object.entries(rule.columns)) {
      const flips: Array<[string, ColumnRule]> = [];
      switch (r.kind) {
        case "send":
          flips.push(["send → never", { kind: "never" }]);
          break;
        case "never":
          flips.push(["never → send", { kind: "send" }]);
          break;
        case "to":
          flips.push(["to → send", { kind: "send" }], ["to → never", { kind: "never", fallback: r.else }]);
          if (r.sets.length > 1) for (const set of r.sets) flips.push([`to without ${set}`, { ...r, sets: r.sets.filter((s) => s !== set) }]);
          break;
        case "standIn":
          flips.push(["stand-in → send", { kind: "send" }]);
          break;
        case "reduce":
          flips.push([`${r.fn} → send`, { kind: "send" }], [`${r.fn} → never`, { kind: "never", fallback: r.else }]);
          break;
      }
      for (const [what, flipped] of flips) out.push({ label: `${rule.table}.${column}: ${what}`, table: rule.table, rows: false, rule: { ...rule, columns: { ...rule.columns, [column]: flipped } } });
    }
    const rows: RowRule = rule.rows;
    const flip = (what: string, next: RowRule) => out.push({ label: `${rule.table} rows: ${what}`, table: rule.table, rows: true, rule: { ...rule, rows: next } });
    flip(rows.viewers === "S" ? "viewers S → M" : `viewers ${rows.viewers} → S`, { ...rows, viewers: rows.viewers === "S" ? "M" : "S" });
    if (rows.sets) {
      for (const set of rows.sets) flip(`without ${set}`, { ...rows, sets: rows.sets.filter((s) => s !== set) });
      const { sets: _sets, ...every } = rows;
      flip("no sets", every);
    }
    if (rows.all) {
      const { all: _all, ...rest } = rows;
      flip("no all", rest);
    }
    if (rows.filter) {
      const { filter: _filter, ...rest } = rows;
      flip("no filter", rest);
    }
    if (rows.gates) {
      const { gates: _gates, ...rest } = rows;
      flip("no gates", rest);
    }
    if (rows.together) {
      const { together: _together, ...rest } = rows;
      flip("no together", rest);
    }
  }
  return out;
}

/**
 * Flips no fixture can tell apart from the rule, each with why it gives the same rows and values.
 * Everything else must fail the check in at least one step.
 */
const EQUIVALENT: Readonly<Record<string, string>> = {
  // players_group_retired_other (migration 0031) holds every group at 'main', the fallback.
  "players.group: to → send": "group is always 'main'",
  "players.group: to → never": "group is always 'main'",
  "players.group: to without R": "group is always 'main'",
  "players.group: to without K": "group is always 'main'",
  "players.group: to without D": "group is always 'main'",
  "players.group: to without self": "group is always 'main'",
  // The sets test player_id: a user with none is in no set.
  "users rows: no filter": "a NULL player_id is in no set",
  // L and CA list player-owned accounts only (scope.ts), so an opponent's account is in neither.
  "riot_accounts rows: no filter": "L and CA hold only player-owned accounts",
};

/* ---------- The test ---------- */

interface Seen {
  view: ScopeView | null;
  gates: Gates | null;
  /** What the server sent, and the rows its row rule passed before redaction (for the column flips). */
  served: Map<string, Row[]>;
  passed: Map<string, Row[]>;
  expected: Map<string, Row[]>;
}

interface Step {
  name: string;
  raw: Map<string, Row[]>;
  seen: Map<Viewer, Seen>;
}

describe("the audience sets (P2, P13)", () => {
  let server: DbHandle;
  let copy: DbHandle;
  const viewers: Record<Viewer, Session> = { ...START };
  const key = standInKey(`audience-${randomBytes(24).toString("hex")}`);
  const made = standIns(key);
  const steps: Step[] = [];
  const pending = new Map(mutants().map((m) => [m.label, m]));

  interface Column {
    table_name: string;
    column_name: string;
    udt_name: string;
  }
  let columns: Column[] = [];
  let enums = new Map<string, string[]>();
  let foreignKeys = new Set<string>();
  let serial = 0;

  /** A value for a column the fixture does not set: never NULL, distinct per row, of the column's type. */
  function filler(column: Column): unknown {
    const n = ++serial;
    switch (column.udt_name) {
      case "uuid":
        return randomUUID();
      case "text":
        return `${column.column_name}-${n}`;
      case "int2":
      case "int4":
      case "int8":
        return n;
      case "float8":
        return n + 0.5;
      case "bool":
        return true;
      case "timestamptz":
        return at(9, 1, n);
      case "jsonb":
        return { fixture: n };
      case "bytea":
        return "\\x0102";
    }
    const labels = enums.get(column.udt_name);
    if (labels?.length) return labels[0];
    throw new Error(`No fixture value for ${column.table_name}.${column.column_name} (${column.udt_name})`);
  }

  /** The fixture's rows into the server, every column the row leaves out filled (a foreign key: left NULL). */
  async function seed(table: string, rows: Row[]): Promise<void> {
    for (const row of rows) {
      const full: Row = { ...row };
      for (const column of columns.filter((c) => c.table_name === table)) if (!(column.column_name in full) && !foreignKeys.has(`${table}.${column.column_name}`)) full[column.column_name] = filler(column);
      await write(server.db, table, [full]);
    }
  }

  const participant = (account: AccountName | null, stranger: string | null) => ({ puuid: account ? PUUID[account] : stranger, name: null, teamId: 100, championId: CHAMPIONS[0], championKey: 1, kills: 2, deaths: 1, assists: 3 });
  async function storeGame(game: Game): Promise<void> {
    const strangers = Array.from({ length: game.strangers }, () => randomBytes(58).toString("base64url"));
    await seed("match_details", [
      { match_id: match(game.n), platform: "euw1", queue_id: 420, game_creation: game.at, teams: [], participants: [...game.accounts.map((a) => participant(a, null)), ...strangers.map((s) => participant(null, s))] },
    ]);
    await seed(
      "account_matches",
      game.accounts.map((a, i) => ({ account_id: A[a], match_id: match(game.n), game_creation: game.at, queue_id: 420, champion_id: CHAMPIONS[i % 2], team_id: 100 })),
    );
  }

  /** What the server sends this viewer: the rows its row rule passes, redacted, with stand-ins. */
  async function serve(view: ScopeView | null, rule: TableRule): Promise<{ passed: Row[]; served: Row[] }> {
    const passed = view ? await read(server.db, rule, rowCondition(rule, view)) : [];
    const served = passed.map((row) => {
      const out = redactRow(rule, row, { sets: view!, standIn: made });
      if (!out) throw new Error(`${rule.table}: a fixture row refused`);
      return out;
    });
    return { passed, served };
  }

  /** A copy that holds these rows, as the device writes them. */
  async function fill(rows: ReadonlyMap<string, Row[]>): Promise<void> {
    await copyWrite(copy.db, async (tx) => {
      await tx.execute(sql.raw(`TRUNCATE ${REPLICATED.map((r) => `public.${ident(r.table)}`).join(", ")} CASCADE`));
      for (const rule of REPLICATED) await write(tx, rule.table, rows.get(rule.table) ?? []);
    });
  }

  /** The device's enforcement over what it holds with a scope (catalogue §3.8): row rules children first, then each column rule, then the reductions it applies in JS. */
  async function enforce(sets: ScopeView): Promise<void> {
    await copyWrite(copy.db, async (tx) => {
      for (const rule of [...REPLICATED].reverse()) await tx.execute(sql`DELETE FROM ${tableSql(rule.table)} AS t WHERE NOT ${rowCondition(rule, sets)}`);
      for (const rule of REPLICATED) {
        for (const statement of columnEnforcement(rule, sets)) await tx.execute(statement);
        const reduced = jsReduced(rule);
        if (!reduced.length) continue;
        const set = sql.raw(reduced.map((c) => `${ident(c)} = r.${ident(c)}`).join(", "));
        const matchKey = sql.raw(rule.key.map((c) => `t.${ident(c)} = r.${ident(c)}`).join(" AND "));
        for (const row of await read(tx, rule)) {
          const out = redactRow(rule, row, { sets });
          if (!out) throw new Error(`${rule.table}: a held row was refused`);
          await tx.execute(sql`UPDATE ${tableSql(rule.table)} AS t SET ${set} FROM json_populate_record(NULL::${tableSql(rule.table)}, ${JSON.stringify(out)}::json) AS r WHERE ${matchKey}`);
        }
      }
    });
  }

  async function held(): Promise<Map<string, Row[]>> {
    const out = new Map<string, Row[]>();
    for (const rule of REPLICATED) out.set(rule.table, await read(copy.db, rule));
    return out;
  }

  /** Each of the catalogue's flips still standing, tried on what this step sent: a flip that changes any viewer's rows is caught. */
  async function tryMutants(step: Step): Promise<void> {
    for (const [label, mutant] of [...pending]) {
      for (const viewer of VIEWERS) {
        const seen = step.seen.get(viewer)!;
        if (!seen.view) continue;
        const rows = mutant.rows ? await read(server.db, mutant.rule, rowCondition(mutant.rule, seen.view)) : seen.passed.get(mutant.table)!;
        const out = rows.map((row) => redactRow(mutant.rule, row, { sets: seen.view!, standIn: made }));
        if (out.some((r) => r === null) || differences("", mutant.rule, out as Row[], seen.expected.get(mutant.table)!).length) {
          pending.delete(label);
          break;
        }
      }
    }
  }

  /** One step: every viewer's scope, what the server sends them and what their copy keeps, against the oracle. */
  async function check(name: string): Promise<Step> {
    const problems: string[] = [];
    const raw = new Map<string, Row[]>();
    for (const rule of REPLICATED) raw.set(rule.table, await read(server.db, rule));
    const step: Step = { name, raw, seen: new Map() };
    const before = steps[steps.length - 1];

    for (const viewer of VIEWERS) {
      const view = await syncScope(server.db, viewers[viewer]);
      const gates = await pageGates(server.db, viewers[viewer]);
      const seen: Seen = { view, gates, served: new Map(), passed: new Map(), expected: expectedRows(raw, gates, made) };
      step.seen.set(viewer, seen);
      if (!gates || !view) {
        if (!!gates !== !!view) problems.push(`${viewer}: a scope ${view ? "sent" : "refused"} where the pages ${gates ? "open" : "do not"}`);
      } else {
        for (const field of VIEW_FIELDS) if (!isDeepStrictEqual(view[field], gates[field])) problems.push(`${viewer}: the scope's ${field} differs from the pages'`);
        if (!/^[A-Za-z0-9_-]{22}$/.test(view.digest)) problems.push(`${viewer}: the digest is not 22 base64url characters`);
        // With view-players or as an administrator, CA is not listed: L must already hold every account the games name.
        if (gates.named.some((a) => !gates.linked.includes(a) && !gates.coAccounts.includes(a))) problems.push(`${viewer}: a named account is neither linked nor listed in CA`);
      }
      for (const rule of REPLICATED) {
        const { passed, served } = await serve(view, rule);
        seen.passed.set(rule.table, passed);
        seen.served.set(rule.table, served);
        problems.push(...differences(`${viewer} (sent)`, rule, served, seen.expected.get(rule.table)!));
      }

      // The digest moves with the scope and only with it.
      const last = before?.seen.get(viewer)?.view;
      if (view && last && (last.digest === view.digest) !== VIEW_FIELDS.every((f) => isDeepStrictEqual(last[f], view[f]))) problems.push(`${viewer}: the digest and the scope disagree on whether it changed`);

      if (!view || !gates) continue;
      // The device, holding what it was sent, changes nothing when it enforces the same scope.
      await fill(seen.served);
      await enforce(view);
      const kept = await held();
      for (const rule of REPLICATED) problems.push(...differences(`${viewer} (held, same scope)`, rule, kept.get(rule.table)!, seen.served.get(rule.table)!));

      // The device, holding the step before's copy, narrows it in place with the new scope.
      const old = before?.seen.get(viewer);
      if (!old?.view) continue;
      await fill(old.served);
      await enforce(view);
      const narrowed = await held();
      const data = dataOf(narrowed);
      for (const rule of REPLICATED) {
        const expectedKeys = new Set(seen.expected.get(rule.table)!.map((r) => keyOf(rule, r)));
        const was = byKey(rule, before!.raw.get(rule.table)!);
        const now = byKey(rule, raw.get(rule.table)!);
        let outside = 0;
        let notAllowed = 0;
        let withheld = 0;
        for (const row of narrowed.get(rule.table)!) {
          const k = keyOf(rule, row);
          // A row the server changed or deleted since is the pull's to correct; any other must be one the viewer still holds.
          const changed = !now.has(k) || !isDeepStrictEqual(was.get(k), now.get(k));
          if (!expectedKeys.has(k) && !changed) outside++;
          if (!rowShown(rule.table, row, gates, data)) notAllowed++;
          if (!isDeepStrictEqual(norm(shownRow(rule.table, row, gates, "device")), norm(row))) withheld++;
        }
        if (outside) problems.push(`${viewer} (held, narrowed from ${before!.name}) ${rule.table}: ${outside} rows the viewer no longer holds`);
        if (notAllowed) problems.push(`${viewer} (held, narrowed from ${before!.name}) ${rule.table}: ${notAllowed} rows outside the new sets`);
        if (withheld) problems.push(`${viewer} (held, narrowed from ${before!.name}) ${rule.table}: ${withheld} rows with a value the new scope withholds`);
      }
    }
    await tryMutants(step);
    steps.push(step);
    expect(problems).toEqual([]);
    return step;
  }

  /** The labels of the bookmarks a viewer was sent at a step. */
  const bookmarks = (step: Step, viewer: Viewer): BookmarkName[] =>
    step.seen
      .get(viewer)!
      .served.get("team_bookmarks")!
      .map((r) => (Object.keys(BOOKMARKS) as BookmarkName[]).find((b) => BOOKMARKS[b].id === r.id)!)
      .sort();
  const sentIds = (step: Step, viewer: Viewer, table: string, column = "id") => step.seen.get(viewer)!.served.get(table)!.map((r) => String(r[column]));
  const ownKeys = (step: Step, viewer: Viewer): string[] | null => {
    const rates = step.seen.get(viewer)!.served.get("app_settings")!.find((r) => r.key === RATES);
    if (!rates) return null;
    const season = ((rates.value as { seasons?: Record<string, { own?: Record<string, unknown> }> }).seasons ?? {})["2026"];
    return season?.own ? Object.keys(season.own).sort() : [];
  };
  const names = (ids: readonly string[]) => ids.map((id) => NAMES.find((n) => P[n] === id) ?? "?").sort();

  // The device's copy is PGlite, whatever the server is. (Its own hook: each hook's time limit is its own.)
  beforeAll(async () => {
    copy = await createDb({ mode: "pglite-memory" });
  });
  beforeAll(async () => {
    server = await testDb();
    const db = server.db;
    columns = rowsOf<Column>(await db.execute(sql`SELECT table_name, column_name, udt_name FROM information_schema.columns WHERE table_schema = current_schema() ORDER BY table_name, ordinal_position`));
    enums = new Map(
      rowsOf<{ name: string; labels: string }>(
        await db.execute(sql`SELECT t.typname AS name, string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) AS labels FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid GROUP BY 1`),
      ).map((r) => [r.name, r.labels.split(",")]),
    );
    foreignKeys = new Set(
      rowsOf<{ k: string }>(
        await db.execute(sql`
          SELECT c.relname || '.' || a.attname AS k FROM pg_constraint k
          JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace s ON s.oid = c.relnamespace
          JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
          WHERE k.contype = 'f' AND s.nspname = current_schema()`),
      ).map((r) => r.k),
    );

    const links = { youtube: { value: "fixture-youtube", public: true }, twitch: { value: "fixture-twitch", public: false }, discord: { value: "fixture-discord", show: "public" } };
    const backfill = { season: 2026, startedAt: at(9, 2), completedAt: null, queues: { "420": { offset: 40, done: false }, "440": { offset: 15, done: true } }, previous: { season: 2025, completedAt: at(9, 1), queues: { "420": { offset: 90, done: true } } } };

    await seed("teams", [
      { id: TEAM, name: "Audience team", created_at: at(0, 1) },
      { id: OTHER_TEAM, name: "Audience other team", created_at: at(0, 2) },
    ]);
    await seed("patches", [
      { id: "16.20", is_current: false },
      { id: "16.21", is_current: true },
    ]);
    await seed("champions", CHAMPIONS.map((id) => ({ id })));
    await seed("champion_skins", [
      { champion_id: CHAMPIONS[0], num: 0 },
      { champion_id: CHAMPIONS[0], num: 1 },
    ]);
    await seed("permission_presets", [{ id: PRESET }]);
    const archived = new Set<Name>(["kilo", "mike"]);
    const personal = new Set<Name>(["india"]);
    await seed(
      "players",
      NAMES.map((n, i) => ({
        id: P[n],
        team_id: n === "zulu" ? OTHER_TEAM : TEAM,
        display_name: `Audience ${n}`,
        primary_role: "TOP",
        secondary_role: "JUNGLE",
        additional_roles: ["SUPPORT"],
        group: "main",
        sort_order: i + 1,
        archived_at: archived.has(n) ? at(9, 3) : null,
        team_member: !personal.has(n),
        social_links: links,
      })),
    );
    await seed("users", [
      ...NAMES.filter((n) => !NO_USER.includes(n)).map((n, i) => ({
        id: U[n],
        player_id: P[n],
        username: `audience-${n}-${randomBytes(4).toString("hex")}`,
        display_name: `Audience user ${n}`,
        role: n === "bravo" ? "owner" : "player",
        is_admin: n === "oscar",
        is_active: true,
        setup_completed_at: n === "lima" ? null : at(9, 4),
        certification: i % 2 ? false : null,
        permission_preset_id: i % 3 ? PRESET : null,
      })),
      { id: U.none, player_id: null, username: `audience-none-${randomBytes(4).toString("hex")}`, display_name: "Audience user none", role: "player", is_admin: false, certification: false },
    ]);
    await seed("player_champion_pools", [
      { player_id: P.alpha, slot: "primary", champion_id: CHAMPIONS[0] },
      { player_id: P.kilo, slot: "primary", champion_id: CHAMPIONS[1] },
      { player_id: P.india, slot: "secondary", champion_id: CHAMPIONS[0] },
      { player_id: P.juliet, slot: "primary", champion_id: CHAMPIONS[1] },
      { player_id: P.mike, slot: "primary", champion_id: CHAMPIONS[0] },
      { player_id: P.zulu, slot: "primary", champion_id: CHAMPIONS[0] },
    ]);
    await seed("player_role_pools", [
      { player_id: P.alpha, role: "MID", champion_id: CHAMPIONS[0] },
      { player_id: P.india, role: "ADC", champion_id: CHAMPIONS[1] },
      { player_id: P.november, role: "SUPPORT", champion_id: CHAMPIONS[0] },
      { player_id: P.kilo, role: "TOP", champion_id: CHAMPIONS[1] },
      { player_id: P.zulu, role: "JUNGLE", champion_id: CHAMPIONS[0] },
    ]);
    const owner = (a: AccountName): Name => (a === "alpha2" ? "alpha" : a === "bravoDemo" ? "bravo" : (a as Name));
    await seed(
      "riot_accounts",
      ACCOUNTS.map((a, i) => ({
        id: A[a],
        owner_type: a === "opponent" ? "opponent" : "player",
        player_id: a === "opponent" ? null : P[owner(a)],
        game_name: `Audience${i}`,
        tag_line: "TEST",
        platform: "euw1",
        puuid: a === "bravoDemo" ? null : PUUID[a],
        label: a === "alpha2" ? "alt" : a === "bravoDemo" ? "demo" : "main",
        sync_status: a === "bravoDemo" ? "demo" : "ok",
        history_backfill: a === "opponent" ? null : backfill,
        tier: "GOLD",
      })),
    );
    for (const game of GAMES) await storeGame(game);
    const masteryOf = ["alpha", "kilo", "india", "november", "zulu", "juliet", "xray"] as const;
    await seed("account_mastery", masteryOf.map((a) => ({ account_id: A[a], champion_id: CHAMPIONS[0] })));
    await seed("account_champion_history", masteryOf.map((a) => ({ account_id: A[a], champion_id: CHAMPIONS[1] })));
    await seed("rank_snapshots", masteryOf.map((a) => ({ account_id: A[a] })));
    await seed("lineups", [
      { id: LINEUP.current, team_id: TEAM, is_current: true },
      { id: LINEUP.old, team_id: TEAM, is_current: false },
    ]);
    await seed("lineup_slots", [
      { lineup_id: LINEUP.current, role: "TOP", player_id: P.alpha },
      { lineup_id: LINEUP.current, role: "JUNGLE", player_id: P.bravo },
      { lineup_id: LINEUP.current, role: "MID", player_id: P.kilo },
      { lineup_id: LINEUP.current, role: "ADC", player_id: P.india },
      { lineup_id: LINEUP.current, role: "SUPPORT", player_id: P.xray },
      { lineup_id: LINEUP.old, role: "TOP", player_id: P.hotel },
      { lineup_id: LINEUP.old, role: "JUNGLE", player_id: P.golf },
    ]);
    await seed("lineup_substitutes", [
      { lineup_id: LINEUP.current, role: "TOP", player_id: P.charlie },
      { lineup_id: LINEUP.current, role: "JUNGLE", player_id: P.mike },
      { lineup_id: LINEUP.current, role: "MID", player_id: P.juliet },
      { lineup_id: LINEUP.old, role: "SUPPORT", player_id: P.echo },
    ]);
    // Worked out with alpha, bravo, xray and kilo (archived since), with the marks of two earlier erasures.
    const own = (games: number) => [["TOP", CHAMPIONS[0], games, 1]];
    const rates = {
      format: 2,
      seasons: {
        "2026": {
          format: 2,
          season: 2026,
          computedAt: at(9, 8),
          rows: [["ALL", CHAMPIONS[0], 40, 6, 150]],
          own: { [P.alpha]: own(4), [P.bravo]: own(3), [P.xray]: own(2), [P.kilo]: own(1) },
          matches: { [P.alpha]: 4, [P.bravo]: 3, [P.xray]: 2, [P.kilo]: 1 },
        },
      },
      clearedAt: at(9, 9),
      generation: 2,
    };
    await seed("app_settings", [
      { key: "branding", value: { productName: "Audience" } },
      { key: "resources", value: { links: [] } },
      { key: RATES, value: rates, updated_at: at(9, 9) },
      { key: "riot-credential", value: { marker: randomBytes(12).toString("hex") } },
      { key: "ability_range_review", value: { reviewed: 1 } },
    ]);
    await seed(
      "team_bookmarks",
      Object.values(BOOKMARKS).map((b) => ({ id: b.id, team_id: TEAM, riot_match_id: match(b.match), player_id: b.player ? P[b.player] : null, created_by_user_id: U[b.by] })),
    );
    await seed("brand_assets", [
      { kind: "logo", content_type: "image/png", data: "\\x89504e47" },
      { kind: "logo@web", content_type: "image/png", data: "\\x89504e47" },
      { kind: "icon", content_type: "image/png", data: "\\x89504e47" },
    ]);
  });
  afterAll(async () => {
    await server?.close();
    await copy?.close();
  });

  it("holds exactly what each viewer's pages show, after the first sync", async () => {
    const step = await check("the first sync");
    // The same facts stated directly, besides the oracle.
    const s = (v: Viewer) => step.seen.get(v)!.view;
    expect(s("setup")).toBeNull();
    // The over-share fix: view-matches alone opens no profile. foxtrot holds their own profile, and golf
    // only as their one game together names them (C), with the profile's own fields blanked.
    expect(s("matchesOnly")).toMatchObject({ roster: [], kept: [], directory: [], stats: [P.foxtrot], coPlayers: [P.golf] });
    expect(names(sentIds(step, "matchesOnly", "players"))).toEqual(["foxtrot", "golf"]);
    expect(step.seen.get("matchesOnly")!.served.get("players")!.find((r) => r.id === P.golf)).toMatchObject({ primary_role: null, social_links: null, created_at: EPOCH });
    // K: the archived and the personal-use players the lineup keeps, as profile rows only, never their accounts or statistics.
    expect(names(s("teamOnly")!.kept)).toEqual(["india", "kilo"]);
    expect(sentIds(step, "teamOnly", "riot_accounts")).toEqual([A.charlie]);
    expect(names(s("statsOnly")!.kept)).toEqual(["india", "kilo"]);
    expect(sentIds(step, "statsOnly", "riot_accounts")).not.toEqual(expect.arrayContaining([A.kilo]));
    expect(sentIds(step, "statsOnly", "riot_accounts")).not.toEqual(expect.arrayContaining([A.india]));
    // CA and C: the restricted member's games name bravo, xray and november (kilo is archived, india personal-use, M6 too old).
    expect(names(s("restricted")!.coPlayers)).toEqual(["bravo", "november", "xray"]);
    expect(s("personal")).toMatchObject({ roster: [], kept: [], directory: [], coAccounts: [], coPlayers: [] });
    // P13: the marks on games two members played, and current members' shares.
    for (const v of ["admin", "standard", "matchesStats"] as const) expect(bookmarks(step, v)).toEqual(["bravoShare", "golfMark", "pair", "xrayAlone", "xrayTogether"]);
    for (const v of ["teamOnly", "playersOnly", "statsOnly", "matchesOnly", "noRights", "personal", "restricted"] as const) expect(bookmarks(step, v)).toEqual([]);
    // The bookmark's maker only to themselves.
    expect(step.seen.get("standard")!.served.get("team_bookmarks")!.find((r) => r.id === BOOKMARKS.pair.id)!.created_by_user_id).toBe(U.alpha);
    expect(step.seen.get("matchesStats")!.served.get("team_bookmarks")!.find((r) => r.id === BOOKMARKS.pair.id)!.created_by_user_id).toBeNull();
  });

  it("after a grant: the statistics to a view-team member, the directory to a view-matches member", async () => {
    viewers.teamOnly = { ...viewers.teamOnly, capabilities: ["view-team", "view-teammate-stats"] };
    viewers.matchesOnly = { ...viewers.matchesOnly, capabilities: ["view-matches", "view-players"] };
    const step = await check("a grant");
    expect(step.seen.get("teamOnly")!.view!.coAccounts.length).toBeGreaterThan(0);
    expect(step.seen.get("matchesOnly")!.view).toMatchObject({ coAccounts: [], coPlayers: [] });
    expect(ownKeys(step, "teamOnly")).toEqual(names([P.alpha, P.bravo, P.xray]).map((n) => P[n as Name]).sort());
  });

  it("Multikill own keys follow St", async () => {
    // xray, in the rates, is archived with no new computation.
    await server.db.execute(sql`UPDATE players SET archived_at = now() WHERE id = ${P.xray}::uuid`);
    const archived = await check("xray archived");
    // The statistics-only member's St is the roster: no key for xray, nor for kilo (archived before).
    expect(ownKeys(archived, "statsOnly")).toEqual(sorted([P.alpha, P.bravo]));
    // The standard member opens archived profiles (D), so their St keeps both.
    expect(ownKeys(archived, "standard")).toEqual(sorted([P.alpha, P.bravo, P.xray, P.kilo]));
    for (const v of ["statsOnly", "standard", "admin", "matchesStats"] as const) {
      const value = archived.seen.get(v)!.served.get("app_settings")!.find((r) => r.key === RATES)!;
      expect(Object.keys(value.value as object).sort(), v).toEqual(["format", "seasons"]);
      expect(Object.keys((value.value as { seasons: Record<string, object> }).seasons["2026"]!), v).not.toContain("matches");
      expect(value.updated_at, v).toBe(EPOCH);
    }
    // P13: the archived sharer's share of a game alone goes; their share of a game two members played stays.
    expect(bookmarks(archived, "standard")).toEqual(["bravoShare", "golfMark", "pair", "xrayTogether"]);
    expect(names(archived.seen.get("restricted")!.view!.coPlayers)).toEqual(["bravo", "november"]);

    // xray is restored, with the stored rates unchanged: the statistics-only member's next pull brings the key back.
    await server.db.execute(sql`UPDATE players SET archived_at = NULL WHERE id = ${P.xray}::uuid`);
    const restored = await check("xray restored");
    expect(ownKeys(restored, "statsOnly")).toEqual(sorted([P.alpha, P.bravo, P.xray]));
    expect(bookmarks(restored, "standard")).toEqual(["bravoShare", "golfMark", "pair", "xrayAlone", "xrayTogether"]);
  });

  it("after a move to personal use: the lineup keeps the player's profile, and their shares and games together leave Team → Matches", async () => {
    await server.db.execute(sql`UPDATE players SET team_member = false WHERE id = ${P.bravo}::uuid`);
    // The Owner's session reads the membership as every session does (an Owner stays an administrator).
    viewers.owner = { ...viewers.owner, teamMember: false };
    const step = await check("bravo moved to personal use");
    expect(names(step.seen.get("teamOnly")!.view!.kept)).toEqual(["bravo", "india", "kilo"]);
    expect(bookmarks(step, "standard")).toEqual(["golfMark", "xrayAlone", "xrayTogether"]);
    expect(ownKeys(step, "statsOnly")).toEqual(sorted([P.alpha, P.xray]));
    expect(names(step.seen.get("restricted")!.view!.coPlayers)).toEqual(["november", "xray"]);
  });

  it("after an account moves to another player", async () => {
    await server.db.execute(sql`UPDATE riot_accounts SET player_id = ${P.delta}::uuid WHERE id = ${A.alpha2}::uuid`);
    const step = await check("alpha's second account moved to delta");
    expect(step.seen.get("playersOnly")!.view!.accounts).toEqual(sorted([A.delta, A.alpha2]));
    expect(step.seen.get("standard")!.served.get("riot_accounts")!.find((r) => r.id === A.alpha2)).toMatchObject({ player_id: P.delta });
  });

  it("after a new co-played game: the restricted member's games name the other member, and the bookmark on it shows", async () => {
    await storeGame(NEW_GAME);
    const step = await check("a new co-played game");
    expect(names(step.seen.get("noRights")!.view!.coPlayers)).toEqual(["charlie"]);
    expect(bookmarks(step, "standard")).toEqual(["golfMark", "later", "xrayAlone", "xrayTogether"]);
  });

  it("after a revoke: the directory, the statistics and the administrator's access", async () => {
    viewers.matchesOnly = { ...viewers.matchesOnly, capabilities: ["view-matches"] };
    viewers.matchesStats = { ...viewers.matchesStats, capabilities: ["view-matches", "manage-matches"] };
    viewers.admin = { ...viewers.admin, admin: false };
    await server.db.execute(sql`UPDATE users SET is_admin = false WHERE id = ${U.oscar}::uuid`);
    const step = await check("a revoke");
    expect(bookmarks(step, "matchesStats")).toEqual([]);
    expect(ownKeys(step, "matchesStats")).toBeNull();
    // The former administrator no longer opens the personal-use profile (D), nor holds its accounts;
    // its profile row stays as the lineup keeps it (K), as the Team page still shows it.
    expect(step.seen.get("admin")!.view).toMatchObject({ admin: false });
    expect(step.seen.get("admin")!.view!.directory).not.toContain(P.india);
    expect(step.seen.get("admin")!.view!.kept).toContain(P.india);
    expect(sentIds(step, "admin", "riot_accounts")).not.toContain(A.india);
  });

  it("after an erasure", async () => {
    await eraseSubject(server.db, U.bravo, { playerId: P.november });
    const step = await check("november erased");
    expect(names(step.seen.get("restricted")!.view!.coPlayers)).toEqual(["xray"]);
    for (const v of VIEWERS) expect(sentIds(step, v, "players")).not.toContain(P.november);
    // The rates were cleared by the erasure: its time and count never reach a copy.
    const rates = step.seen.get("statsOnly")!.served.get("app_settings")!.find((r) => r.key === RATES)!;
    expect(Object.keys(rates.value as object)).not.toContain("clearedAt");
    expect(rates.updated_at).toBe(EPOCH);
  });

  it("fails for every rule of the catalogue flipped, but those no data can tell apart", () => {
    expect(steps.length).toBe(9);
    expect(Object.fromEntries([...pending.keys()].map((label) => [label, EQUIVALENT[label] ?? "not caught"]))).toEqual(EQUIVALENT);
  });
});
