import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import type { VitalSummary } from "@/domain/web-vitals";
import type { VitalsReport } from "@/server/observability/web-vitals";
import { accountMatches, players, riotAccounts, users } from "@/server/db/schema";
import { elapsed } from "./log";
import { processEgress } from "@/server/db/egress";
import { getTeamRoster } from "@/server/team/roster";
import { invalidateLeaderboardCache, loadLeaderboardData, type LeaderboardData } from "@/server/leaderboards/service";
import { buildFormView, buildRecordsView, recordsSeason, type FormView, type RecordsView } from "@/server/leaderboards/recent-view";
import { explainMultikillBaseline, invalidateMultikillBaselineCache, loadMultikillBaseline, multikillStatementStats, type BaselinePlan, type BaselineStatementStats, type BaselineTiming } from "@/server/leaderboards/multikill-baseline";
import { invalidateMultikillCountingCache } from "@/server/accounts/multikill-counting";
import type { MultikillBaseline } from "@/domain/multikill-score";
import { invalidatePlayedTogetherCache, loadPlayedTogether, type PlayedTogether } from "@/server/matches/played-together";
import { getMatchGroups, type MatchGroupsResult } from "@/server/matches/possible-groups";
import { loadEncounterPage, loadGamesBySeason, loadMatchMeetings, type EncounterPage, type MatchMeeting } from "@/server/players/encounters";
import { historyMembers, memberGameCounts } from "@/server/players/history-members";
import { encounterListChoice } from "@/domain/encounters";
import { offeredCurrentSeason } from "@/domain/season";
import { currentSeason } from "@/server/accounts/sync";
import { getPlayerOverview } from "@/server/players/overview";
import { forgetMatchupLanes, getPlayerMatchups, type MatchupsData } from "@/server/players/matchups";
import { getChampionPreview, getPairingGames, type ChampionPreviewData, type PairingGamesData } from "@/server/players/champion-preview";
import { forgetAccountRows } from "@/server/accounts/account-rows";
import { readLaneGames } from "@/server/matchup/lane-query";
import { ROLES } from "@/domain/roles";

export interface ProbeStep {
  name: string;
  ms: number;
  /** Second run of the same step, when the step has a warm path (caches). */
  warmMs?: number;
  /** Database egress of the step in KB, estimated by the app (server/db/egress.ts); Postgres only. */
  kb?: number;
  warmKb?: number;
  note?: string;
  error?: string;
}

/** A step that has not answered after this long is reported as hung instead of stalling the probe. */
export const PROBE_STEP_TIMEOUT_MS = Number(
  process.env.UNIIVERSE_PROBE_STEP_TIMEOUT_MS ?? 25_000,
);

function withTimeout<T>(
  run: () => Promise<T>,
  ms: number,
  name: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new Error(
            `${name} did not answer within ${ms} ms (hung query or lost connection)`,
          ),
        ),
      ms,
    );
    run().then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

async function step(
  name: string,
  fn: () => Promise<unknown>,
  options: {
    warm?: boolean;
    note?: (r: unknown) => string;
    timeoutMs?: number;
  } = {},
): Promise<ProbeStep> {
  const start = performance.now();
  const timeoutMs = options.timeoutMs ?? PROBE_STEP_TIMEOUT_MS;
  const kbSince = (bytes: number) => Math.round((processEgress().bytes - bytes) / 102.4) / 10;
  try {
    const b1 = processEgress().bytes;
    const r = await withTimeout(fn, timeoutMs, name);
    const ms = elapsed(start);
    const out: ProbeStep = { name, ms, kb: kbSince(b1) };
    if (options.note) out.note = options.note(r);
    if (options.warm) {
      const s2 = performance.now();
      const b2 = processEgress().bytes;
      await withTimeout(fn, timeoutMs, `${name} (warm)`);
      out.warmMs = elapsed(s2);
      out.warmKb = kbSince(b2);
    }
    return out;
  } catch (err) {
    return { name, ms: elapsed(start), error: (err as Error).message };
  }
}

/**
 * Times the service calls behind the important pages and actions, inside the running
 * deployment, against the live database. Read-only: nothing is written except the job record.
 * Each step is the same function the page or action calls, so the numbers are what a user
 * waits for minus rendering and network.
 */
export async function runPerfProbe(
  db: Db,
): Promise<{ steps: ProbeStep[]; context: Record<string, unknown> }> {
  const { getCurrentPatch, listChampions } =
    await import("@/server/repositories/champions");
  const { getOrCreateTeam, listPlayers, getActiveLineupProfiles, getPlayer } =
    await import("@/server/repositories/team");
  const { getProficiencyLookup, invalidateProficiencyCache } =
    await import("@/server/proficiency/service");
  const { getDataHealth } = await import("@/server/ops/status");
  const { getRefreshStatuses } = await import("@/server/ops/refresh-status");
  const { getRiotCredentialStatus } = await import("@/server/riot/credential");
  const { invalidateCache } = await import("@/server/observability/cache");
  const { getPlayerDataReport } =
    await import("@/server/proficiency/provenance");
  const { findSession } = await import("@/server/auth/sessions");
  const { getUser } = await import("@/server/repositories/users");

  const steps: ProbeStep[] = [];
  // One hung step is the finding: the probe stops there so the answer arrives within a minute
  // instead of every later step waiting out its own timeout.
  const abort = new Error("probe aborted after a hung step");
  const push = (s: ProbeStep) => {
    steps.push(s);
    // Diagnostic steps (prefix "diag.") are allowed to hang: each one is a data point.
    if (s.error?.includes("did not answer") && !s.name.startsWith("diag."))
      throw abort;
  };
  const probe = async () => {
    push(
      await step("db.ping", () => db.execute(sql`select 1`), { warm: true }),
    );
    push(
      await step(
        "auth.sessionLookup(miss)",
        () =>
          findSession(
            db,
            "s1.probe-token-that-does-not-exist-0000000000000000",
          ),
        { warm: true },
      ),
    );
    const guarded = <T>(name: string, run: () => Promise<T>) =>
      withTimeout(run, PROBE_STEP_TIMEOUT_MS, name);
    const [owner] = await guarded("users.owner", () =>
      db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.role, "owner"))
        .limit(1),
    );
    if (owner)
      push(
        await step("auth.getUser", () => getUser(db, owner.id), { warm: true }),
      );
    push(
      await step("champions.currentPatch", () => getCurrentPatch(db), {
        warm: true,
      }),
    );
    push(
      await step("champions.list", () => listChampions(db), {
        warm: true,
        note: (r) => `${(r as unknown[]).length} champions`,
      }),
    );
    const team = await guarded("team.getOrCreateTeam", () =>
      getOrCreateTeam(db),
    );
    push(
      await step("team.listPlayers", () => listPlayers(db, team.id), {
        warm: true,
        note: (r) => `${(r as unknown[]).length} players`,
      }),
    );
    push(
      await step(
        "team.activeLineup",
        () => getActiveLineupProfiles(db, team.id),
        { warm: true },
      ),
    );
    // The parts of Data health one by one, so a hung query is named rather than the whole page.
    push(await step("health.refreshStatuses", () => getRefreshStatuses(db)));
    // Concurrency diagnostics (10 s each, never abort the probe). Found on 2026-10-13: queries
    // pipelined onto a busy connection never answered through the transaction pooler, so the
    // shared pool now goes through a gate (src/server/db/gate.ts). parallel(5) fills the pool,
    // parallel(8) must queue in the gate rather than hang; the separate client with max 8 shows
    // the host can open six connections at once.
    const DIAG_MS = 10_000;
    for (const n of [5, 8])
      push(
        await step(
          `diag.db.parallel(${n})`,
          () =>
            Promise.all(
              Array.from({ length: n }, () => db.execute(sql`select 1`)),
            ),
          { timeoutMs: DIAG_MS },
        ),
      );
    const databaseUrl = process.env.DATABASE_URL;
    if (databaseUrl) {
      const { default: postgres } = await import("postgres");
      const { sslOption } = await import("@/server/db/create");
      // max_pipeline 0 = never send a second query on a connection before the first answered (the
      // pool queues it instead); the pairs with and without it show whether pipelining through
      // the pooler is what hangs.
      for (const [max, parallel, pipeline] of [[8, 6, 100]] as const) {
        push(
          await step(
            `diag.pool(max=${max},pipeline=${pipeline}).parallel(${parallel})`,
            async () => {
              const options: Parameters<typeof postgres>[1] & {
                max_pipeline: number;
              } = {
                prepare: false,
                max,
                max_pipeline: pipeline,
                idle_timeout: 5,
                connect_timeout: 8,
                ssl: sslOption(databaseUrl),
                onnotice: () => {},
              };
              const client = postgres(databaseUrl, options);
              try {
                await Promise.all(
                  Array.from({ length: parallel }, () => client`select 1`),
                );
              } finally {
                void client.end({ timeout: 3 }).catch(() => {});
              }
            },
            { timeoutMs: DIAG_MS },
          ),
        );
      }
    }
    invalidateCache("riot-credential");
    push(await step("health.credential", () => getRiotCredentialStatus(db)));
    push(
      await step("health.accountsAggregate", () =>
        db.execute(
          sql`select max(last_sync_at), count(*), count(*) filter (where sync_status = 'ok') from riot_accounts where label <> 'demo'`,
        ),
      ),
    );
    push(
      await step("health.getDataHealth", () => getDataHealth(db), {
        warm: true,
      }),
    );
    const lineup = await guarded("team.activeLineup", () =>
      getActiveLineupProfiles(db, team.id),
    );
    if (lineup) {
      invalidateProficiencyCache();
      push(
        await step("proficiency.lookup(cold)", () =>
          getProficiencyLookup(
            db,
            lineup.players.map((p) => p.id),
          ),
        ),
      );
      push(
        await step("proficiency.lookup(warm)", () =>
          getProficiencyLookup(
            db,
            lineup.players.map((p) => p.id),
          ),
        ),
      );
    }
    // Team page cards (season figures in the lineup role, every pool champion), the designated substitutes included (the back of each card).
    push(
      await step("team.roster", () => getTeamRoster(db, team.id), {
        warm: true,
        note: (r) => {
          const slots = (r as { slots: Array<{ champions: unknown[]; substitute: unknown }> }).slots;
          return `${slots.map((s) => s.champions.length).join("/")} champions per card · ${slots.filter((s) => s.substitute).length} of 5 roles with a substitute`;
        },
      }),
    );
    // Team Leaderboards: stored games only (no Riot request). Cold reads the games, warm reuses
    // the cache; the notes are counts only, never names or values.
    invalidateLeaderboardCache();
    const board = await step("leaderboards.data", () => loadLeaderboardData(db, team.id), {
      warm: true,
      note: (r) => {
        const d = r as LeaderboardData;
        return `${d.players.length} players · ${d.games.length} games (${d.rawGames} stored rows) · ${d.games.filter((g) => g.teamKills !== null).length} with match details · ${d.games.filter((g) => g.extra).length} with extra figures`;
      },
    });
    push(board);
    if (!board.error) {
      const data = await loadLeaderboardData(db, team.id);
      // The page's two parts (docs/LEADERBOARDS_MODEL.md), each timed on its own though the page
      // builds both from one load: how full the Recent form board is on production data, and the
      // size of the season's records and achievements. Counts only.
      push(
        await step("leaderboards.recent-form", async () => buildFormView(data, null), {
          warm: true,
          note: (r) => {
            const f = r as FormView;
            // Active players only (a game and a successful sync in the last 30 days), full windows only (25 Nov 2026).
            return `${f.rows.length} full windows on ${new Set(f.rows.map((x) => x.place)).size} places · ${data.players.length} members`;
          },
        }),
      );
      // The multikill score's comparison: the other players in the season's stored records, as
      // aggregates (cold computes it with Riot's counting rule, as a fresh instance does after a
      // deploy; warm reuses its cache). Counts only. The cold time is split into its two parts, the
      // counting rule's reading and the comparison's statement, so a cold time above 500 ms says
      // which part to look at before anything changes (30 Nov 2026: 644.7 ms cold, its statement
      // 52.5 ms in the database; docs/PERFORMANCE.md, "On production").
      invalidateMultikillBaselineCache();
      invalidateMultikillCountingCache();
      const parts: BaselineTiming = {};
      const comparison = await step("leaderboards.multikill-baseline", () => loadMultikillBaseline(db, team.id, data, recordsSeason(data, {}), undefined, parts), {
        warm: true,
        note: (r) => {
          const b = r as MultikillBaseline;
          return `${b.all.games} comparison games · ${Object.keys(b.roles).length} roles · ${Object.keys(b.champions).length} role and champion groups · counting ${b.reading.shown ? b.reading.rule : "assumed nested"} · cold: counting rule ${parts.countingMs ?? "cached"} ms, statement ${parts.statementMs ?? "cached"} ms`;
        },
      });
      push(comparison);
      // The same statement under EXPLAIN (ANALYZE, BUFFERS): the pages it read, and that it reads
      // the players' counters (match_multikills), never the records (27 Nov 2026). Numbers and table names only.
      push(
        await step("leaderboards.multikill-statement", () => explainMultikillBaseline(db, data, recordsSeason(data, {})), {
          note: (r) => {
            const p = r as BaselinePlan;
            return `${p.executionMs} ms in the database · ${p.hit} pages from its cache · ${p.read} read · ${p.temp} temporary · reads ${p.relations.join(" and ") || "no table"} · ${p.scans.join(", ") || "no scan"}`;
          },
        }),
      );
      // Postgres's own figures for the same statement since its statistics were reset: the slowest run's server time and the
      // pages read from disk, so a cold step's time splits into the server's work and the trip to it (30 Nov 2026). Numbers only.
      push(
        await step("leaderboards.multikill-statistics", () => multikillStatementStats(db), {
          note: (r) => {
            const t = r as BaselineStatementStats | null;
            return t ? `${t.calls} runs · mean ${t.meanMs} ms · slowest ${t.maxMs} ms on the server · ${t.read} pages read from disk, ${t.hit} from its cache` : "statement statistics unavailable";
          },
        }),
      );
      const multikillBaseline = await loadMultikillBaseline(db, team.id, data, recordsSeason(data, {}));
      push(
        await step("leaderboards.records", async () => buildRecordsView(data, {}, null, { multikillBaseline }), {
          warm: true,
          note: (r) => {
            const v = r as RecordsView;
            return `${v.games} games this season · ${v.records.filter((x) => x.holder).length} of ${v.records.length} records held · ${v.multikills.rows.length} ranked on the multikill board · ${v.milestones.items.length + v.milestones.more} milestones`;
          },
        }),
      );
    }
    // The champion window (All Champions → a champion): the lineup's busiest champion over every
    // account and season, its lane over every opponent and its most played pairing. Stored games
    // only (no Riot request); the notes are counts only, never names or values.
    if (lineup?.players.length) {
      let busiest: { playerId: string; championId: string; games: number } | null = null;
      for (const pl of lineup.players) {
        const m = await getPlayerMatchups(db, pl.id, { account: "all", season: "all", mode: "all", champion: null, vs: null }).catch(() => null);
        const top = m?.champions[0];
        if (top && (!busiest || top.games > busiest.games)) busiest = { playerId: pl.id, championId: top.championId, games: top.games };
      }
      if (busiest) {
        const pick = busiest;
        push(
          await step("matchups.window", () => getPlayerMatchups(db, pick.playerId, { account: "all", season: "all", mode: "all", champion: pick.championId, vs: null, exact: true }), {
            warm: true,
            note: (r) => {
              const m = r as MatchupsData;
              return `${m.lane?.games ?? 0} lane games on one champion · ${m.lane?.timelines.frames ?? 0} with frames · ${m.opponents.length} opponents · pairing ${m.detail?.games ?? 0} games`;
            },
          }),
        );
        // All Champions' preview, the two actions' service calls (1 Dec 2026: a cold answer looked stuck): the same champion
        // in its player's lineup position, every account and season, then its most played opponent. Cold reads the stored rows
        // (forgotten first: a warm run re-runs the call, so forgetting inside it would make both runs cold); warm reuses them.
        // An action takes about this plus 3 round trips (2 for the session, 1 for mayOpenProfile) and any cold start
        // (docs/PERFORMANCE.md). Counts only, never a champion.
        const role = ROLES.find((r) => lineup.assignment[r] === pick.playerId);
        if (role) {
          const scope = { account: "all", season: "all", mode: "all", champion: pick.championId, role } as const;
          let top: string | null = null;
          forgetAccountRows(db);
          push(
            await step(
              "preview.champion",
              async () => {
                const p = await getChampionPreview(db, pick.playerId, scope);
                top = p.opponents[0]?.championId ?? null;
                return p;
              },
              {
                warm: true,
                note: (r) => {
                  const p = r as ChampionPreviewData;
                  return `${p.games} games in the position · ${p.known} with a lane opponent · ${p.opponents.length} opponents`;
                },
              },
            ),
          );
          const vs = top as string | null;
          if (vs) {
            forgetMatchupLanes(db);
            push(
              await step("preview.pairing", () => getPairingGames(db, pick.playerId, scope, vs), {
                warm: true,
                note: (r) => {
                  const p = r as PairingGamesData;
                  return `${p.games.length} games against the most played opponent · ${p.games.filter((g) => g.gold10 !== null).length} with the gold at 10:00`;
                },
              }),
            );
          }
        }
      }
    }
    // Matchup Intel's lane figures (docs/MATCHUP_INTEL.md): the one statement for a common pair, cold
    // (the database's own time: the band caches it for six hours in Next's data cache, which this job
    // does not read) and warm. Counts only: how many games the pair has.
    push(
      await step("matchup.lane-evidence", async () => readLaneGames(db, { lo: "Ahri", hi: "Zed", role: "MID", season: offeredCurrentSeason(await currentSeason(db)) }), {
        warm: true,
        note: (r) => `${(r as unknown[]).length} games of the pair (every draft queue) · ${(r as Array<{ t: unknown }>).filter((g) => g.t).length} with a timeline`,
      }),
    );
    // Played together (counts only).
    invalidatePlayedTogetherCache();
    push(
      await step("matches.playedTogether", () => loadPlayedTogether(db, team.id), {
        warm: true,
        note: (r) => {
          const t = r as PlayedTogether;
          return `${t.games.length} games together · ${t.games.filter((g) => g.members.length >= 3).length} with 3+ · ${t.unknownSide} side unknown`;
        },
      }),
    );
    // Possible groups for the newest stored game of a team member (one match window): the history
    // search itself, without its per-match cache.
    const [newest] = await db
      .select({ playerId: riotAccounts.playerId, matchId: accountMatches.matchId })
      .from(accountMatches)
      .innerJoin(riotAccounts, and(eq(riotAccounts.id, accountMatches.accountId), eq(riotAccounts.ownerType, "player")))
      .where(isNotNull(accountMatches.championId))
      .orderBy(desc(accountMatches.gameCreation))
      .limit(1);
    if (newest?.playerId) {
      const pick = { playerId: newest.playerId, matchId: newest.matchId };
      push(
        await step("matches.possibleGroups", () => getMatchGroups(db, pick.playerId, pick.matchId, { cache: false }), {
          warm: true,
          note: (r) => {
            const g = r as MatchGroupsResult;
            return g.status === "ok" ? `${g.gamesSearched} earlier stored games searched · ${g.teams.reduce((n, t) => n + t.groups.length, 0)} possible groups` : g.status;
          },
        }),
      );
    }
    // A profile's Encounters (counts only, never names) for the player with the most stored games:
    // the season choice's counts, then the default list and highlights of the current season.
    const [busiest] = await db
      .select({ playerId: riotAccounts.playerId })
      .from(accountMatches)
      .innerJoin(riotAccounts, and(eq(riotAccounts.id, accountMatches.accountId), eq(riotAccounts.ownerType, "player")))
      .where(isNotNull(accountMatches.championId))
      .groupBy(riotAccounts.playerId)
      .orderBy(desc(sql`count(*)`))
      .limit(1);
    if (busiest?.playerId) {
      const accountIds = (await db.select({ id: riotAccounts.id }).from(riotAccounts).where(eq(riotAccounts.playerId, busiest.playerId))).map((a) => a.id);
      const season = offeredCurrentSeason(await currentSeason(db));
      push(
        await step("profile.encounters", async () => ({ bySeason: await loadGamesBySeason(db, accountIds, null), page: await loadEncounterPage(db, { accountIds, season, mode: "all" }, encounterListChoice({})) }), {
          note: (r) => {
            const e = r as { bySeason: unknown[]; page: EncounterPage };
            return `${e.bySeason.length} season and queue counts · ${e.page.games} games this season · ${e.page.withPlayers} with players recorded · ${e.page.total} opponents met twice or more · ${e.page.insights.length} highlights`;
          },
        }),
      );
      // Match History's Refine: how many of the same player's games (every season: the largest
      // list it can be given) each other team member played with them and against them. Counts only.
      const matchIds = (await db.selectDistinct({ id: accountMatches.matchId }).from(accountMatches).where(and(inArray(accountMatches.accountId, accountIds), isNotNull(accountMatches.championId)))).map((r) => r.id);
      const [owner] = await db.select({ teamId: players.teamId }).from(players).where(eq(players.id, busiest.playerId));
      if (owner && matchIds.length) {
        const members = await historyMembers(db, owner.teamId, busiest.playerId);
        push(
          await step("profile.historyMembers", () => memberGameCounts(db, { accountIds, matchIds, members }), {
            note: (r) => {
              const counts = [...(r as Map<string, { with: number; against: number }>).values()];
              return `${matchIds.length} games · ${members.length} members with a linked account · ${counts.length} of them in these games · ${counts.reduce((n, c) => n + c.with + c.against, 0)} member placements`;
            },
          }),
        );
      }
      // A game's scoreboard: the players of the same player's newest game met in their other games
      // this season (through the participants' index, then only those players' games). Counts only.
      const [last] = await db.select({ matchId: accountMatches.matchId }).from(accountMatches).where(and(inArray(accountMatches.accountId, accountIds), isNotNull(accountMatches.championId))).orderBy(desc(accountMatches.gameCreation)).limit(1);
      if (last) {
        push(
          await step("profile.matchMeetings", () => loadMatchMeetings(db, { accountIds, season, mode: "all" }, last.matchId), {
            note: (r) => {
              const met = r as MatchMeeting[] | null;
              return met ? `${met.length} players of the newest game met in other games this season · ${met.reduce((n, m) => n + m.games, 0)} games with them` : "the newest game is not in the current season";
            },
          }),
        );
      }
    }
    const [anyPlayer] = await guarded("players.any", () =>
      db
        .select({ id: players.id })
        .from(players)
        .where(eq(players.teamId, team.id))
        .limit(1),
    ).catch(() => [] as Array<{ id: string }>);
    if (anyPlayer) {
      const player = await guarded("team.getPlayer", () =>
        getPlayer(db, anyPlayer.id),
      ).catch(() => null);
      if (player)
        push(
          await step(
            "player.overview",
            () => getPlayerOverview(db, player, { mode: "all", riotConfigured: !!process.env.RIOT_API_KEY }),
            {
              warm: true,
              note: (r) => {
                const o = r as { pool: { record: { games: number } }; allPerformance: { games: number; detailedGames: number } };
                return `${o.pool.record.games} pool games; ${o.allPerformance.detailedGames}/${o.allPerformance.games} season games with K/D/A`;
              },
            },
          ),
        );
      if (player)
        push(
          await step(
            "player.dataReport",
            () =>
              getPlayerDataReport(db, player, {
                riotConfigured: !!process.env.RIOT_API_KEY,
              }),
            {
              warm: true,
              note: (r) =>
                `${(r as { champions: unknown[] }).champions.length} champion rows`,
            },
          ),
        );
    }
  };
  try {
    await probe();
  } catch (err) {
    if (err !== abort) throw err;
  }
  const context = {
    region: process.env.VERCEL_REGION ?? null,
    commit: (process.env.VERCEL_GIT_COMMIT_SHA ?? "").slice(0, 7) || null,
    node: process.version,
    memoryMb: Math.round(process.memoryUsage().rss / 1048576),
    poolMax: Number(process.env.DATABASE_POOL_MAX ?? 5),
    aborted: steps.some((s) => s.error?.includes("did not answer")),
    fieldVitals: await fieldVitals(db),
  };
  return { steps, context };
}

/**
 * What members' browsers measured over the last 28 days (domain/web-vitals; Admin Mode → System
 * Health shows the same): each page group's loads and its 75th percentile LCP, INP, CLS and TTFB,
 * with the shares of good LCPs and TTFBs, and each device class's loads, LCP and TTFB. The same for
 * the last 7 days, so a run a week after a change reads only loads made since. Counts and bucket
 * bounds only: nothing about who loaded what. Two reads of a few hundred grouped rows; never fails
 * the probe.
 */
export async function fieldVitals(db: Db) {
  try {
    const { vitalsReport } = await import("@/server/observability/web-vitals");
    const [r, week] = await Promise.all([vitalsReport(db, 28), vitalsReport(db, 7)]);
    const p75 = (s: VitalSummary | null) => (s ? s.p75AtMost : null);
    const good = (s: VitalSummary | null) => (s ? Math.round(s.good * 100) / 100 : null);
    const all = Object.fromEntries(r.metrics.map((m) => [m.metric, m.all ? { count: m.all.count, p75AtMost: m.all.p75AtMost, good: good(m.all) } : null]));
    const pages = (report: VitalsReport) =>
      report.pages.map((p) => ({
        page: p.page,
        loads: p.loads,
        lcpP75: p75(p.LCP),
        lcpGood: good(p.LCP),
        inpP75: p75(p.INP),
        clsP75: p75(p.CLS),
        ttfbP75: p75(p.TTFB),
        ttfbGood: good(p.TTFB),
        // TTFB's parts: how many loads came through a redirect and what it cost, and the request's own time.
        redirectedLoads: p.REDIRECT?.count ?? 0,
        redirectP75: p75(p.REDIRECT),
        serverP75: p75(p.SERVER),
        devices: p.byDevice.map((d) => ({ device: d.device, loads: d.loads, lcpP75: p75(d.LCP), lcpGood: good(d.LCP), ttfbP75: p75(d.TTFB), redirectedLoads: d.REDIRECT?.count ?? 0, redirectP75: p75(d.REDIRECT), serverP75: p75(d.SERVER) })),
      }));
    return { since: r.since, all, pages: pages(r), last7: { since: week.since, pages: pages(week) } };
  } catch (err) {
    return { error: (err as Error).message };
  }
}
