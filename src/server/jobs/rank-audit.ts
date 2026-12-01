import { and, eq, gte, inArray, or, sql } from "drizzle-orm";
import { defineJob } from "./registry";
import { accountMatches, jobRuns, rankSnapshots } from "@/server/db/schema";
import { listPlayers, getOrCreateTeam } from "@/server/repositories/team";
import { listAccountsForPlayers } from "@/server/accounts/repository";
import { attributeLp, isCountedGame, mergeReadings, storedCountAt, type LpRecord, type QueueGame, type RankReadingRow } from "@/domain/lp-attribution";
import { RANKED_YEAR_START, RANKED_YEARS, rankedSeasonName, rankedSeasonOfPatch, rankedYearOfPatch, visualReset, YEAR_RESET_LEAD_DAYS } from "@/domain/ranked-year";
import { rankLabel, type RankQueue } from "@/domain/rank-progress";
import { rankTimeline } from "@/domain/rank-timeline";
import { seasonLabel } from "@/domain/season";
import { canonicalPatch } from "@/domain/patch";

/*
  Read-only audit of ranked history for the ranked years (from 8 January 2026; domain/ranked-year):
  for every linked account of the team's players and each ranked queue, Riot's own count of each
  year's games against the stored games, the stored rank readings and what lies between them, the
  ladder each account is on now (opened by its own reset reading near a year's start, or by date),
  and how many games have an LP change recorded under domain/lp-attribution's rules (with a few
  recent examples to check by hand). Also how many accounts a new year's reset has reached (counts
  only, and whether that year's first day is still an estimate), when each season's first patch
  first appears in the stored games,
  the account syncs and the rank changes of each of the last 21 days, and the year's games and
  rank changes week by week. A stored reading is a row of rank_snapshots, one per rank change (an
  unchanged reading only confirms the last row), so every count of readings here counts changes,
  never how often ranks were read (for that: Data jobs rank-schedule-status, the schedule's runs
  and calls).
  Accounts appear as P1/A1 (player 1, account 1) only: no names, Riot IDs or PUUIDs. Changes
  nothing.
*/

const QUEUE_ID: Record<RankQueue, number> = { solo: 420, flex: 440 };
const DAY = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const iso = (ms: number | null | undefined) => (ms == null ? null : new Date(ms).toISOString());
/** Monday (UTC) of the week a moment falls in. */
const weekOf = (ms: number) => {
  const d = new Date(ms);
  const day = (d.getUTCDay() + 6) % 7;
  return isoDay(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
};
const median = (xs: number[]) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};
const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];

function lpTally(records: Iterable<LpRecord>) {
  const out: Record<string, number> = {};
  for (const r of records) {
    const key = r.kind === "none" ? `none:${r.reason}` : r.kind;
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

defineJob({
  key: "rank-audit",
  kind: "check",
  description: "Read-only: the ranked years' rank history per account and queue (Riot's game count against the stored games, the rows stored without a length or a champion by kind, the stored readings (one per rank change) and the gaps between them, the ladder each account is on now, the games with a recorded LP change and why the others have none), how many accounts a new year's reset has reached, the seasons' first patches, the account syncs and rank changes per day, and the games and rank changes by week. Accounts as P1/A1 only. Changes nothing.",
  defaultIntervalMinutes: null,
  allowConcurrent: true,
  run: async (ctx) => {
    const db = ctx.db;
    const now = Date.now();
    const team = await getOrCreateTeam(db);
    const players = await listPlayers(db, team.id, { includeArchived: true });
    const accounts = (await listAccountsForPlayers(db, players.map((p) => p.id))).filter((a) => a.ownerType === "player");
    const ids = accounts.map((a) => a.id);
    const playerNo = new Map(players.map((p, i) => [p.id, i + 1]));
    const accountNo = new Map<string, string>();
    for (const p of players) accounts.filter((a) => a.playerId === p.id).forEach((a, i) => accountNo.set(a.id, `P${playerNo.get(p.id)}/A${i + 1}`));

    const [snapshots, games] = ids.length
      ? await Promise.all([
          db.select().from(rankSnapshots).where(inArray(rankSnapshots.accountId, ids)),
          db
            .select({ accountId: accountMatches.accountId, matchId: accountMatches.matchId, gameCreation: accountMatches.gameCreation, gameDuration: accountMatches.gameDuration, queueId: accountMatches.queueId, win: accountMatches.win, patch: accountMatches.patch, championId: accountMatches.championId })
            .from(accountMatches)
            // Also the rows with no start time: a listed game Riot refused for good is recorded that way (accounts/sync).
            .where(and(inArray(accountMatches.accountId, ids), inArray(accountMatches.queueId, [420, 440]), or(gte(accountMatches.gameCreation, RANKED_YEAR_START - 7 * DAY), eq(accountMatches.gameCreation, 0)))),
        ])
      : [[], []];
    // The ranked years' games: those on a 16.x or 17.x patch (a game of December 2025 is not one).
    const yearGames = games.filter((g) => (g.patch ? rankedYearOfPatch(g.patch) !== null : g.gameCreation >= RANKED_YEAR_START));
    // The years begun, or within the reset's lead of their (estimated) first day.
    const yearsBegun = RANKED_YEARS.filter((y) => y.from - YEAR_RESET_LEAD_DAYS * DAY <= now);

    const perAccount = accounts.map((a) => {
      const queues = Object.fromEntries(
        (["solo", "flex"] as const).map((queue) => {
          const rows: RankReadingRow[] = snapshots
            .filter((s) => s.accountId === a.id && s.queue === queue)
            .map((s) => ({ tier: s.tier, division: s.division, leaguePoints: s.leaguePoints, wins: s.wins, losses: s.losses, capturedAt: s.capturedAt.getTime(), confirmedAt: s.confirmedAt?.getTime() ?? null }));
          const list: Array<QueueGame & { patch: string | null }> = yearGames
            .filter((g) => g.accountId === a.id && g.queueId === QUEUE_ID[queue])
            .map((g) => ({ matchId: g.matchId, createdAt: g.gameCreation, durationS: g.gameDuration, win: g.win, patch: g.patch }))
            .sort((x, y) => x.createdAt - y.createdAt);
          const readings = mergeReadings(rows);
          const lp = attributeLp(rows, list);
          const first = readings[0] ?? null;
          const countedGames = list.filter(isCountedGame);
          // Riot's count of the year's games at the first reading, against the stored games ended by then.
          const firstYear = rankedYearOfPatch(list.find((g) => g.patch)?.patch) ?? RANKED_YEARS[0]!;
          const check = first && first.wins !== null && first.losses !== null ? { riotCount: first.wins + first.losses, ...storedCountAt(first.capturedAt, list.filter((g) => !g.patch || rankedYearOfPatch(g.patch) === firstYear)) } : null;
          // The ladder the account is on now (domain/rank-timeline ladderOf), and on a later year's
          // ladder Riot's count at its first reading against that year's stored games.
          const timeline = rankTimeline(
            snapshots.filter((s) => s.accountId === a.id && s.queue === queue).map((s) => ({ queue, tier: s.tier, division: s.division, leaguePoints: s.leaguePoints, wins: s.wins, losses: s.losses, capturedAt: s.capturedAt.getTime(), confirmedAt: s.confirmedAt?.getTime() ?? null })),
            now,
          );
          const ladder = timeline.ladder;
          const ladderFirst = timeline.readings[0] ?? null;
          const ladderCheck =
            ladder.year !== RANKED_YEARS[0] && ladderFirst && ladderFirst.wins !== null && ladderFirst.losses !== null
              ? { riotCount: ladderFirst.wins + ladderFirst.losses, ...storedCountAt(ladderFirst.from, list.filter((g) => rankedYearOfPatch(g.patch) === ladder.year)) }
              : null;
          // The queue's rows without a champion, which no page counts. A listed game Riot refused
          // for good is recorded with no start time (refusedForGood), so it is on no page and in no
          // count here. Every other row the sync stores without a champion (a remake, a game whose
          // champion was still unknown three days after it, a game whose record does not name the
          // account) has no length either: it is counted in withoutLength below, never here.
          // championUnknownWithLength counts rows with a counted length and no champion, which no
          // version of the sync has stored, so only rows written some other way.
          const withoutChampion = {
            refusedForGood: games.filter((g) => g.accountId === a.id && g.queueId === QUEUE_ID[queue] && Number(g.gameCreation) === 0).length,
            championUnknownWithLength: yearGames.filter((g) => g.accountId === a.id && g.queueId === QUEUE_ID[queue] && g.championId === null && isCountedGame({ matchId: g.matchId, createdAt: g.gameCreation, durationS: g.gameDuration, win: g.win })).length,
          };
          const gaps: Record<string, number> = { "0 games": 0, "1 game": 0, "2 games": 0, "3-5 games": 0, "6+ games": 0, reset: 0 };
          const minutes: number[] = [];
          for (let i = 1; i < readings.length; i++) {
            const p = readings[i - 1]!;
            const r = readings[i]!;
            minutes.push(Math.round((r.capturedAt - p.capturedAt) / 60_000));
            if (p.wins === null || r.wins === null || p.losses === null || r.losses === null) continue;
            const d = r.wins + r.losses - (p.wins + p.losses);
            // A year's visual reset to Iron that keeps the count is a reset too, as the LP marks read it (domain/ranked-year visualReset).
            const key = d < 0 || visualReset(p, r, r.capturedAt) ? "reset" : d === 0 ? "0 games" : d === 1 ? "1 game" : d === 2 ? "2 games" : d <= 5 ? "3-5 games" : "6+ games";
            gaps[key]! += 1;
          }
          const bySeason: Record<string, number> = {};
          for (const g of countedGames) {
            const season = rankedSeasonOfPatch(g.patch);
            const s = season ? rankedSeasonName(season) : "unknown patch";
            bySeason[s] = (bySeason[s] ?? 0) + 1;
          }
          const samples = countedGames
            .map((g) => ({ g, r: lp.get(g.matchId)! }))
            .filter(({ r }) => r.kind !== "none")
            .slice(-5)
            .map(({ g, r }) => {
              if (r.kind === "none") return null;
              const end = g.createdAt + (g.durationS ?? 0) * 1000;
              return {
                day: isoDay(g.createdAt),
                result: g.win ? "W" : "L",
                change: r.kind === "lp" ? `${r.delta > 0 ? "+" : ""}${r.delta} LP` : r.kind,
                before: `${r.before.label} ${r.before.leaguePoints} LP`,
                after: `${r.after.label} ${r.after.leaguePoints} LP`,
                beforeReadMinutesBeforeCreation: Math.round((g.createdAt - r.before.at) / 60_000),
                afterReadMinutesAfterEnd: Math.round((r.after.at - end) / 60_000),
              };
            });
          const last = readings.at(-1) ?? null;
          return [
            queue,
            {
              games: countedGames.length,
              // Rows with a stored length under five minutes, which Riot does not count. The sync
              // stores a remake without a length (withoutLength), so only rows written some other
              // way are counted here.
              remakesWithLength: list.filter((g) => g.durationS !== null && !isCountedGame(g)).length,
              // Rows with no stored length. The sync stores three kinds this way, with the start
              // time and the queue only: a remake, a game whose champion was still unknown three
              // days after it (five minutes or more, so Riot counts it) and a game whose record does
              // not name the account. Which is which is not stored, so where Riot's count exceeds
              // the stored games, these rows may be the difference.
              withoutLength: list.filter((g) => g.durationS === null).length,
              firstGame: iso(countedGames[0]?.createdAt),
              lastGame: iso(countedGames.at(-1)?.createdAt),
              bySeason,
              // Stored readings: one row per rank change, so changes, not how often the rank was read.
              readings: rows.length,
              distinctReadings: readings.length,
              firstReading: iso(first?.capturedAt),
              firstRank: first ? (first.tier ? `${rankLabel(first.tier, first.division)} ${first.leaguePoints} LP` : "Unranked") : null,
              lastReading: iso(last?.capturedAt),
              lastRank: last ? (last.tier ? `${rankLabel(last.tier, last.division)} ${last.leaguePoints} LP` : "Unranked") : null,
              riotCountCheck: check ? { ...check, agrees: check.riotCount >= check.certain && check.riotCount <= check.possible } : null,
              ladder: { year: ladder.year.year, opened: ladder.opened, since: readings.length ? isoDay(ladder.from) : null, riotCountCheck: ladderCheck ? { ...ladderCheck, agrees: ladderCheck.riotCount >= ladderCheck.certain && ladderCheck.riotCount <= ladderCheck.possible } : null },
              withoutChampion,
              gamesBetweenReadings: gaps,
              medianMinutesBetweenReadings: median(minutes),
              lp: lpTally(countedGames.map((g) => lp.get(g.matchId)!)),
              samples: samples.filter(Boolean),
            },
          ];
        }),
      );
      return { account: accountNo.get(a.id) ?? "?", label: a.label, platform: a.platform, seasonHistory: a.historyBackfill ? { season: seasonLabel(a.historyBackfill.season), complete: !!a.historyBackfill.completedAt } : null, queues };
    });

    // When each season's first patch first appears among the stored games (all queues): a check of
    // Riot's dates, the 2027 estimate's too. Games store the client's version as written ("26.9" or
    // "16.9" for the same patch): both are asked.
    const allSeasons = yearsBegun.flatMap((y) => y.seasons);
    const patchNames = allSeasons.flatMap((s) => [s.firstPatch, s.firstPatch.replace(/^(\d+)\./, (_, major: string) => `${Number(major) + 10}.`)]);
    const firstOnPatch = rowsOf<{ patch: string; first: number | string }>(
      await db.execute(sql`SELECT patch, min(game_creation) AS first FROM account_matches WHERE patch IN (${sql.join(patchNames.map((p) => sql`${p}`), sql`, `)}) GROUP BY patch`),
    );
    const seasons = allSeasons.map((s) => {
      const firsts = firstOnPatch.filter((r) => canonicalPatch(r.patch) === s.firstPatch).map((r) => Number(r.first));
      return { season: rankedSeasonName(s), from: isoDay(s.from), firstPatch: s.firstPatch, firstStoredGameOnPatch: firsts.length ? iso(Math.min(...firsts)) : null };
    });
    // How far each later year's reset has reached: the account queues on its ladder, by what opened
    // it, and those still on the year before (no reset reading yet). Counts only.
    const ladders = perAccount.flatMap((a) => Object.values(a.queues).filter((q) => q.readings > 0).map((q) => q.ladder));
    const yearStarts = yearsBegun.slice(1).map((y) => ({
      year: y.year,
      from: isoDay(y.from),
      fromConfirmed: y.confirmed,
      resetReadings: ladders.filter((l) => l.year === y.year && l.opened === "reset").length,
      openedByDate: ladders.filter((l) => l.year === y.year && l.opened === "date").length,
      stillOnEarlierYear: ladders.filter((l) => l.year < y.year).length,
    }));

    // The team's ranked games and rank changes (stored readings) by week, from the week of 8 January 2026.
    const weeks = new Map<string, { solo: number; flex: number; soloReadings: number; flexReadings: number }>();
    for (let w = Date.parse(`${weekOf(RANKED_YEAR_START)}T00:00:00Z`); w <= now; w += 7 * DAY) weeks.set(isoDay(w), { solo: 0, flex: 0, soloReadings: 0, flexReadings: 0 });
    for (const g of yearGames) {
      if (!isCountedGame({ matchId: g.matchId, createdAt: g.gameCreation, durationS: g.gameDuration, win: g.win })) continue;
      const row = weeks.get(weekOf(g.gameCreation));
      if (row) row[g.queueId === 420 ? "solo" : "flex"] += 1;
    }
    for (const s of snapshots) {
      const row = weeks.get(weekOf(s.capturedAt.getTime()));
      if (row) row[s.queue === "solo" ? "soloReadings" : "flexReadings"] += 1;
    }

    // The last 21 days, day by day: the account-sync runs by trigger, and the rank changes recorded
    // (stored readings). Not how often ranks were read: an unchanged reading adds no row.
    const since = new Date(now - 21 * DAY);
    const syncRuns = await db.select({ startedAt: jobRuns.startedAt, trigger: jobRuns.trigger }).from(jobRuns).where(and(eq(jobRuns.job, "account-sync"), gte(jobRuns.startedAt, since)));
    const cadence = new Map<string, { syncRuns: number; byTrigger: Record<string, number>; readings: number }>();
    for (let d = Date.parse(`${isoDay(since.getTime())}T00:00:00Z`); d <= now; d += DAY) cadence.set(isoDay(d), { syncRuns: 0, byTrigger: {}, readings: 0 });
    for (const r of syncRuns) {
      const row = cadence.get(isoDay(r.startedAt.getTime()));
      if (!row) continue;
      row.syncRuns += 1;
      row.byTrigger[r.trigger] = (row.byTrigger[r.trigger] ?? 0) + 1;
    }
    for (const s of snapshots) {
      const row = cadence.get(isoDay(s.capturedAt.getTime()));
      if (row) row.readings += 1;
    }

    const allLp = perAccount.flatMap((a) => Object.values(a.queues).map((q) => q.lp));
    const totals: Record<string, number> = {};
    for (const t of allLp) for (const [k, v] of Object.entries(t)) totals[k] = (totals[k] ?? 0) + v;
    const firstReading = snapshots.reduce<number | null>((m, s) => (m === null || s.capturedAt.getTime() < m ? s.capturedAt.getTime() : m), null);
    ctx.log(`rank-audit: ${accounts.length} accounts, ${yearGames.length} ranked rows of the ranked years stored, ${snapshots.length} stored rank readings (one per change) since ${iso(firstReading) ?? "never"}; LP recorded for ${totals.lp ?? 0} games`);
    return {
      ok: true,
      summary: {
        year: { from: isoDay(RANKED_YEAR_START), seasons },
        yearStarts,
        firstReading: iso(firstReading),
        accounts: perAccount,
        lpTotals: totals,
        weeks: [...weeks].map(([week, v]) => ({ week, ...v })),
        cadence: [...cadence].map(([day, v]) => ({ day, ...v })),
      },
    };
  },
});
