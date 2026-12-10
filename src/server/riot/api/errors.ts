/*
  What a failed Riot request is, and what it means for a run: the Riot client's errors (client.ts
  throws them, and re-exports this module) and the rules callers read them by. Kept apart from the
  client, which builds Riot's requests with the server's key, so a build without the client keeps
  them: the desktop's (apps/desktop/src/platform/riot-client.ts; ADR 0007).
*/

/** How long one Riot request may take before it is abandoned (and retried, when there is time). */
export const RIOT_REQUEST_TIMEOUT_MS = 15_000;

/**
 * A request's path with the identifiers it names elided (a PUUID, a Riot ID), so an error message
 * names nobody: the messages reach job logs, run summaries, the Data health page and the host's
 * logs, which no erasure reaches. A match id stays: it names no one.
 */
export function routeLabel(path: string): string {
  return path
    .replace(/\/by-puuid\/[^/?]+/g, "/by-puuid/…")
    .replace(/\/by-riot-id\/[^/?]+\/[^/?]+/g, "/by-riot-id/…")
    .replace(/\?.*$/, "");
}

export class RiotApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly retryable: boolean,
  ) {
    super(message);
    this.name = "RiotApiError";
  }
}

/**
 * A Riot request given up because of the caller's deadline (the client's `deadline`): it has
 * passed, or Riot's rate limits (a full window, or a 429's Retry-After) would have kept the request
 * waiting beyond it. It is a run out of time, not a failure: nothing is wrong with the key or the
 * account, so callers stop as they do when their time budget runs out and the next run carries
 * on; it is never recorded as a failed sync or as a problem with the key. Code that does not know
 * it sees a retryable 429, which is what leaves no time. (A retry after a network error or a 5xx
 * whose back-off would end past the deadline is not this error: the client throws the failure
 * itself, because Riot did fail.)
 */
export class RiotDeadlineError extends RiotApiError {
  constructor(host: string, waitingFor: string) {
    super(`Riot request to ${host} given up: ${waitingFor} would end after this run's deadline`, 429, true);
    this.name = "RiotDeadlineError";
  }
}

/**
 * A request this build may not make yet: its endpoint is pending Riot's registration (the ladder
 * pages of Champion Intel's global builds while GLOBAL_BUILDS_REGISTERED is false,
 * server/global-builds/switch.ts). Thrown before any request is sent or counted.
 */
export class RiotNotRegisteredError extends RiotApiError {
  constructor(what: string) {
    super(`${what} is not registered with Riot yet: this build makes no such request`, 0, false);
    this.name = "RiotNotRegisteredError";
  }
}

/** MATCH-V5's match-list types (its `type` filter). */
export type MatchListType = "ranked" | "normal" | "tourney" | "tutorial";

/** Plain-language cause of a failed Riot request, for job summaries and the Data health panel. */
export function explainRiotError(err: unknown): string {
  if (!(err instanceof RiotApiError)) return (err as Error)?.message ?? String(err);
  switch (err.status) {
    case 401:
      return "Riot API 401: Riot does not recognise the key that was sent. Compare the key in use (below) with the one shown on developer.riotgames.com; a changed variable applies only after a redeploy and must be set for the Production environment.";
    case 403:
      return "Riot API 403: the key was rejected. Development keys expire after 24 hours; regenerate it at developer.riotgames.com and update RIOT_API_KEY.";
    case 404:
      return "Riot API 404: nothing at that route; check RIOT_PLATFORMS (platform ids such as oc1, euw1, kr, na1, or \"all\").";
    case 429:
      return "Riot API 429: rate limited; the job slows down automatically.";
    case 0:
      return `Riot API unreachable: ${err.message}`;
    default:
      return err.message;
  }
}

/**
 * How a run that reads one record at a time (the figures and timeline backfills, the account
 * sync's catch-up of older games) treats a failed request for one record:
 * - "stop": the run must stop, because every further request would fail the same way: the key
 *   was refused (401, 403), the rate limit is full (429), Riot could not be reached (0) or the
 *   run's deadline passed (RiotDeadlineError);
 * - "unavailable": Riot no longer serves the record (404); it is marked so and never asked for again;
 * - "skip": this one record could not be read: Riot answers 5xx for some games for good (a
 *   corrupted game), or 400, or a body of an unexpected shape. The run goes on to the next record,
 *   so one unreadable game never holds up every game behind it (newest first, it would stop every
 *   run at the same place), and asks for it again on a later run. MAX_SKIPPED_RECORDS bounds how
 *   many such requests a run spends, so an outage that fails every record stops the run as before.
 */
export function recordFailure(err: unknown): "stop" | "unavailable" | "skip" {
  if (!(err instanceof RiotApiError) || err instanceof RiotDeadlineError) return "stop";
  if (err.status === 401 || err.status === 403 || err.status === 429 || err.status === 0) return "stop";
  if (err.status === 404) return "unavailable";
  return "skip";
}

/** Records a run skips before it stops (see recordFailure). */
export const MAX_SKIPPED_RECORDS = 3;
