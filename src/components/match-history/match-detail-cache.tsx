"use client";

import * as React from "react";
import { getMatchDetailAction, getMatchGroupsAction, getMatchMeetingsAction, getMatchRanksAction, getMatchTimelineAction, type MatchMeetingsResult } from "@/server/actions/match-history";
import type { MatchDetailResult, MatchRanksResult } from "@/server/players/match-history";
import type { MatchGroupsResult } from "@/server/matches/possible-groups";
import type { MatchTimelineResult } from "@/server/accounts/match-timeline";

/** Matches kept per list (a page of Match History is at most 25). */
const LIMIT = 30;

/**
 * Match details one list has already loaded, so a match opened again (or one prefetched as the
 * pointer went down on it) shows at once. The cache belongs to that list: it goes with it (another
 * account, another filter) and is replaced when the list's data is drawn again as it was (a refresh
 * after a bookmark); the same list at another page size or page keeps it (match-history/pager.ts,
 * keepsLoadedDetails: the workspace's page-size write with a game open asks for nothing again).
 * Nothing is stored in the browser. Only complete results are kept, and every load
 * is still checked by the server.
 */
export interface MatchDetailCache {
  load(playerId: string, matchId: string): Promise<MatchDetailResult>;
  /** The match's possible groups (loaded after its details, kept the same way). */
  groups(playerId: string, matchId: string): Promise<MatchGroupsResult>;
  /** The match's rank checks (after its details); a check left incomplete is asked again next time. */
  ranks(playerId: string, matchId: string): Promise<MatchRanksResult>;
  /** The match's timeline figures (build, lane at 10:00 and 15:00, the bot lane, gold difference), as the game opens. */
  timeline(playerId: string, matchId: string): Promise<MatchTimelineResult>;
  /** The match's players met in the player's other games of the list's season, game mode and account (after its details). */
  meetings(playerId: string, matchId: string, scope: MeetingScope): Promise<MatchMeetingsResult>;
}

/** The season, game mode and account Encounters counts in (the list's own). */
export interface MeetingScope {
  season: number;
  mode: string;
  accountId: string | null;
}

function memo<A extends [playerId: string, matchId: string, ...rest: unknown[]], T extends { status: string }>(fetch: (...args: A) => Promise<T>, complete: (r: T) => boolean = (r) => r.status === "ok") {
  const entries = new Map<string, Promise<T>>();
  return (...args: A): Promise<T> => {
    const key = JSON.stringify(args);
    const hit = entries.get(key);
    if (hit) {
      entries.delete(key);
      entries.set(key, hit);
      return hit;
    }
    const loading = fetch(...args).then(
      (r) => {
        if (!complete(r)) entries.delete(key);
        return r;
      },
      (e: unknown) => {
        entries.delete(key);
        throw e;
      },
    );
    entries.set(key, loading);
    while (entries.size > LIMIT) entries.delete(entries.keys().next().value!);
    return loading;
  };
}

/** `onRanks`: told of every match's rank results as they arrive, so the list can show ranks the window checked. */
export function createMatchDetailCache({ onRanks }: { onRanks?: (matchId: string, result: MatchRanksResult) => void } = {}): MatchDetailCache {
  const ranks = memo(getMatchRanksAction, (r) => r.status === "ok" && !r.check.failed && !r.check.skipped);
  return {
    load: memo(getMatchDetailAction),
    groups: memo(getMatchGroupsAction),
    // A timeline Riot does not provide (or cannot be asked for here) stays so for this page: only a passing error is asked again.
    timeline: memo(getMatchTimelineAction, (r) => r.status !== "error"),
    meetings: memo(getMatchMeetingsAction),
    ranks: (playerId, matchId) =>
      ranks(playerId, matchId).then((r) => {
        onRanks?.(matchId, r);
        return r;
      }),
  };
}

export const MatchDetailCacheContext = React.createContext<MatchDetailCache | null>(null);
