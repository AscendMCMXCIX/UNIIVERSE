import type { z } from "zod";
import { DEFAULT_RATE_LIMITS, parseRateLimits, processRiotLimiters, RateLimiterPool, sameLimits, type Limiter } from "./rate-limiter";
import { accountSchema, activeRegionSchema, championMasterySchema, ladderEntriesSchema, leagueEntriesSchema, matchIdsSchema, matchSchema, matchTimelineSchema, platformStatusSchema, type ChampionMastery, type LadderEntry, type LeagueEntry, type RiotAccount, type RiotMatch, type RiotMatchTimeline } from "./schemas";
import { accountRegionFor, DEFAULT_RIOT_PLATFORM, parsePlatforms as parsePlatformList, regionFor as regionForPlatform, type RiotRegion } from "@/domain/riot-platforms";
import { GLOBAL_BUILDS_REGISTERED } from "@/server/global-builds/switch";
import { APEX_TIERS, isFrameTier, LADDER_DIVISIONS, type LadderDivision, type LadderTier } from "@/domain/global-builds";

export type Region = RiotRegion;

/** Regional routing host for a platform (see src/domain/riot-platforms.ts for the registry). */
export function regionFor(platform: string): Region {
  return regionForPlatform(platform);
}

/** RIOT_PLATFORMS parser (list, "all" or regional shorthands); defaults to the OCE server. */
export function parsePlatforms(spec: string | undefined, fallback: string[] = [DEFAULT_RIOT_PLATFORM]): string[] {
  return parsePlatformList(spec, fallback);
}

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

export interface RiotClientOptions {
  apiKey: string;
  /** Tests: one limiter shared by every host. Production uses a per-host pool (Riot counts limits per host). */
  limiter?: Limiter;
  /** Per-host limits; defaults to RIOT_RATE_LIMITS or the development-key limits. */
  limiters?: RateLimiterPool;
  /** Share of the key's rate limits this client may use (default 1; background collection 0.8). */
  limitShare?: number;
  /** Never wait for the rate limits: a request with no free slot within `limitShare` fails at once (429). */
  noWait?: boolean;
  /** With `limiters`: still follow the limits Riot reports (the shared process pool does). */
  adoptReportedLimits?: boolean;
  fetchImpl?: typeof fetch;
  maxRetries?: number;
  timeoutMs?: number;
  /**
   * When the caller's work must end (ms since the epoch, as Date.now()). No request starts after
   * it, and none waits past it for the rate limits or a 429's Retry-After: such a request fails at
   * once with RiotDeadlineError. A request that met a network error or a 5xx and cannot be tried
   * again in time (its back-off, or the wait for the rate limits after it, would end past the
   * deadline, or the deadline has passed) throws that error instead. A request already sent can
   * still take up to `timeoutMs` beyond it (its answer's body included), so work bound by a
   * deadline ends by the deadline plus one request's timeout.
   * Every caller with a time budget (a job, a refresh) sets it; without one, requests wait.
   */
  deadline?: number;
  /** Base URL template; `{host}` is replaced by the platform/region host. Overridable for tests. */
  baseUrl?: string;
  sleep?: (ms: number) => Promise<void>;
  /** Clock the deadline is read with; tests pass the one their limiter and `sleep` use. */
  now?: () => number;
}

/**
 * Minimal Riot Games API client: typed, validated, rate-limited, with Retry-After and exponential
 * backoff handling. The key never leaves the server.
 */
export class RiotApiClient {
  private readonly sharedLimiter: Limiter | null;
  public readonly limiters: RateLimiterPool;
  private readonly fetchImpl: typeof fetch;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly baseUrl: string;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly limitShare: number;
  /** See RiotClientOptions.deadline. */
  public readonly deadline: number | undefined;
  public requestCount = 0;
  /** Requests per host, for job summaries (which regions consumed the budget). */
  public readonly requestsByHost = new Map<string, number>();
  /** Set when the configured key does not have the shape Riot issues; appended to failure messages. */
  public keyWarning: string | undefined;
  /** Last characters of the key in use, so an operator can tell which key a deployment carries. */
  public keyFingerprint: string | undefined;
  /**
   * The application limits Riot last stated for this key (X-App-Rate-Limit, e.g. "20:1,100:120"),
   * read even when RIOT_RATE_LIMITS pins the limiter. Not a secret: it tells the key's tier.
   */
  public reportedAppLimits: string | undefined;

  /** Limits pinned by RIOT_RATE_LIMITS (or a test) are never replaced by the response headers. */
  private readonly pinnedLimits: boolean;

  constructor(private readonly options: RiotClientOptions) {
    this.sharedLimiter = options.limiter ?? null;
    this.pinnedLimits = (!!options.limiters && !options.adoptReportedLimits) || !!options.limiter || !!process.env.RIOT_RATE_LIMITS;
    this.limiters = options.limiters ?? new RateLimiterPool(parseRateLimits(process.env.RIOT_RATE_LIMITS));
    this.limitShare = options.limitShare ?? 1;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.maxRetries = options.maxRetries ?? 4;
    this.timeoutMs = options.timeoutMs ?? RIOT_REQUEST_TIMEOUT_MS;
    this.baseUrl = options.baseUrl ?? "https://{host}.api.riotgames.com";
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = options.now ?? (() => Date.now());
    this.deadline = options.deadline;
  }

  /** Whether waiting `ms` from now still ends by the deadline (always, without one). */
  private canWait(ms: number): boolean {
    return this.deadline === undefined || this.now() + ms <= this.deadline;
  }

  private url(host: string, path: string): string {
    // The host part of Riot's addresses is a routing value ("oc1", "asia"). Anything else could
    // move the request, and the API key in its header, to another server.
    if (!/^[a-z0-9]{2,12}$/i.test(host)) throw new RiotApiError(`Not a Riot routing value: "${host.slice(0, 20)}"`, 0, false);
    return `${this.baseUrl.replace("{host}", host)}${path}`;
  }

  private limiterFor(host: string): Limiter {
    return this.sharedLimiter ?? this.limiters.for(host);
  }

  async get<T>(host: string, path: string, schema: z.ZodType<T>): Promise<T> {
    let attempt = 0;
    // The network error or 5xx this request last met, if any. When the deadline then leaves no
    // time to try again, that failure is the answer, not a stop for time: Riot did fail.
    let failure: RiotApiError | null = null;
    const limiter = this.limiterFor(host);
    const route = routeLabel(path);
    for (;;) {
      // Once the deadline has passed, no request starts (the limiter would still give a free slot):
      // whatever holds an account for this run lets go of it by the deadline plus one timeout.
      if (this.deadline !== undefined && this.now() >= this.deadline) throw failure ?? new RiotDeadlineError(host, "starting another request");
      // With a deadline, the wait for a slot (a 429's Retry-After included: it pauses the limiter)
      // is not started when it would end after the deadline.
      if (this.options.noWait && limiter.tryAcquire) {
        if (!limiter.tryAcquire(this.limitShare)) throw new RiotApiError(`No room in the rate limits for ${route} now`, 429, true);
      } else if (!(await limiter.acquire(this.limitShare, this.deadline))) throw failure ?? new RiotDeadlineError(host, "waiting for Riot's rate limits");
      this.requestCount += 1;
      this.requestsByHost.set(host, (this.requestsByHost.get(host) ?? 0) + 1);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      let res: Response;
      // A successful answer's body is read under the same timeout as the request: a body that
      // trickles in is abandoned like a request that hangs, so a request takes at most `timeoutMs`.
      let text: string | null = null;
      try {
        res = await this.fetchImpl(this.url(host, path), { headers: { "X-Riot-Token": this.options.apiKey }, signal: controller.signal });
        if (res.ok) text = await res.text();
      } catch (err) {
        clearTimeout(timer);
        failure = new RiotApiError(`Network error calling ${route}: ${(err as Error).message}`, 0, true);
        // Out of retries, or no time left to back off before one: the failure itself is the answer.
        // It is Riot (or the network) failing, not the run running out of time, so callers record
        // it as such (an account waits as pending, the key's status says Riot is unavailable).
        if (attempt++ >= this.maxRetries || !this.canWait(500 * 2 ** attempt)) throw failure;
        await this.sleep(500 * 2 ** attempt);
        continue;
      }
      clearTimeout(timer);
      // Riot states this key's application limits on every response; follow them (unless pinned).
      const reported = res.headers.get("x-app-rate-limit");
      if (reported) {
        this.reportedAppLimits = reported;
        if (!this.pinnedLimits) this.limiters.adopt(parseRateLimits(reported, []));
      }

      if (res.status === 429) {
        // Riot answered: an earlier failure in this request is no longer the reason it may not be
        // tried again in time. If the Retry-After leaves no time, that is a stop for time.
        failure = null;
        const retryAfter = Number(res.headers.get("retry-after") ?? "2");
        limiter.pause(Number.isFinite(retryAfter) ? retryAfter : 2);
        if (attempt++ >= this.maxRetries) throw new RiotApiError(`Rate limited on ${route}`, 429, true);
        continue;
      }
      if (res.status >= 500) {
        // As above: a failing Riot is reported as failing, even when there is no time left to retry.
        failure = new RiotApiError(`Riot API ${res.status} on ${route}`, res.status, true);
        if (attempt++ >= this.maxRetries || !this.canWait(500 * 2 ** attempt)) throw failure;
        await this.sleep(500 * 2 ** attempt);
        continue;
      }
      if (!res.ok) {
        throw new RiotApiError(`Riot API ${res.status} on ${route}`, res.status, false);
      }
      let json: unknown;
      try {
        json = JSON.parse(text ?? "");
      } catch (err) {
        // A body that is not JSON (a proxy's error page in place of Riot's answer): a failed
        // request like a network error, retried the same way, never a crash in the caller.
        failure = new RiotApiError(`Unreadable answer from ${route}: ${(err as Error).message}`, 0, true);
        if (attempt++ >= this.maxRetries || !this.canWait(500 * 2 ** attempt)) throw failure;
        await this.sleep(500 * 2 ** attempt);
        continue;
      }
      const parsed = schema.safeParse(json);
      if (!parsed.success) throw new RiotApiError(`Unexpected response shape on ${route}: ${parsed.error.issues[0]?.message ?? "schema mismatch"}`, res.status, false);
      return parsed.data;
    }
  }

  /** Cheapest authenticated call there is: used to check whether the key is accepted at all. */
  platformStatus(platform: string): Promise<{ id: string }> {
    return this.get(platform, `/lol/status/v4/platform-data`, platformStatusSchema);
  }

  /**
   * Match ids, newest first; `start` pages further back through the list. Filtered by `queue` (one
   * queue id) or `type` (Riot's match types), or both (Riot applies both). With neither, Ranked
   * Solo/Duo (420) as always; `queue: null` asks for no queue filter (with a `type`, every queue of
   * that type: the global builds' lists, docs/GLOBAL_BUILDS.md).
   */
  matchIdsByPuuid(platform: string, puuid: string, options: { startTime?: number; endTime?: number; queue?: number | null; type?: MatchListType; count?: number; start?: number } = {}): Promise<string[]> {
    const params = new URLSearchParams();
    if (options.startTime) params.set("startTime", String(Math.floor(options.startTime)));
    if (options.endTime) params.set("endTime", String(Math.floor(options.endTime)));
    const queue = options.queue === undefined ? (options.type ? null : 420) : options.queue;
    if (queue !== null) params.set("queue", String(queue));
    if (options.type) {
      if (!["ranked", "normal", "tourney", "tutorial"].includes(options.type)) return Promise.reject(new RiotApiError("Not a match-list type", 0, false));
      params.set("type", options.type);
    }
    params.set("count", String(options.count ?? 100));
    if (options.start) params.set("start", String(options.start));
    return this.get(regionFor(platform), `/lol/match/v5/matches/by-puuid/${encodeURIComponent(puuid)}/ids?${params.toString()}`, matchIdsSchema);
  }

  match(platform: string, matchId: string): Promise<RiotMatch> {
    return this.get(regionFor(platform), `/lol/match/v5/matches/${encodeURIComponent(matchId)}`, matchSchema);
  }

  /** The match's timeline: who bought what and when, and the order skills were levelled. */
  matchTimeline(platform: string, matchId: string): Promise<RiotMatchTimeline> {
    return this.get(regionFor(platform), `/lol/match/v5/matches/${encodeURIComponent(matchId)}/timeline`, matchTimelineSchema);
  }

  /** Riot ID (gameName#tagLine) → account. Names are sent exactly as entered (full Unicode). */
  accountByRiotId(platform: string, gameName: string, tagLine: string): Promise<RiotAccount> {
    return this.get(accountRegionFor(platform), `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`, accountSchema);
  }

  /** PUUID → current Riot ID (follows renames made outside UNIIVERSE). */
  accountByPuuid(platform: string, puuid: string): Promise<RiotAccount> {
    return this.get(accountRegionFor(platform), `/riot/account/v1/accounts/by-puuid/${encodeURIComponent(puuid)}`, accountSchema);
  }

  /**
   * The platform (game server) a PUUID actively plays League on, from Riot's own records. Any
   * regional host answers for any account; the caller's platform only picks the host to ask.
   */
  async activePlatformByPuuid(platformHint: string, puuid: string): Promise<string | null> {
    const r = await this.get(accountRegionFor(platformHint), `/riot/account/v1/region/by-game/lol/by-puuid/${encodeURIComponent(puuid)}`, activeRegionSchema);
    return r.region ?? null;
  }

  championMasteries(platform: string, puuid: string): Promise<ChampionMastery[]> {
    return this.get(platform, `/lol/champion-mastery/v4/champion-masteries/by-puuid/${encodeURIComponent(puuid)}`, championMasterySchema);
  }

  leagueEntriesByPuuid(platform: string, puuid: string): Promise<LeagueEntry[]> {
    return this.get(platform, `/lol/league/v4/entries/by-puuid/${encodeURIComponent(puuid)}`, leagueEntriesSchema);
  }

  /**
   * One page of a Ranked Solo/Duo ladder (LEAGUE-EXP-V4 entries; pages from 1, an empty page past
   * the last): the sampling frame of Champion Intel's global builds (docs/GLOBAL_BUILDS.md). PENDING
   * REGISTRATION: while GLOBAL_BUILDS_REGISTERED is false it refuses before sending or counting any
   * request (src/server/riot/api/endpoints.test.ts lists it as pending, not registered). The tier,
   * division and page are checked against the ladder's own values, so nothing else can reach the path,
   * and the tier against the frame's (FRAME_TIERS): the registration says "from Diamond IV to
   * Challenger", so a tier below the floor is refused before any request too.
   */
  ladderEntries(platform: string, tier: LadderTier, division: LadderDivision, page: number): Promise<LadderEntry[]> {
    if (!GLOBAL_BUILDS_REGISTERED) return Promise.reject(new RiotNotRegisteredError("LEAGUE-EXP-V4 entries"));
    if (!isFrameTier(tier) || !(LADDER_DIVISIONS as readonly string[]).includes(division) || ((APEX_TIERS as readonly string[]).includes(tier) && division !== "I")) return Promise.reject(new RiotApiError("Not a ladder tier and division of the frame", 0, false));
    if (!Number.isInteger(page) || page < 1 || page > 100_000) return Promise.reject(new RiotApiError("Not a ladder page", 0, false));
    return this.get(platform, `/lol/league-exp/v4/entries/RANKED_SOLO_5x5/${tier}/${division}?page=${page}`, ladderEntriesSchema);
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

/** Trims whitespace and stray quotes that sometimes come along when a key is pasted into a dashboard. */
export function normaliseRiotKey(raw: string | undefined): string | null {
  const key = (raw ?? "").trim().replace(/^["']+|["']+$/g, "").trim();
  return key || null;
}

export const RIOT_KEY_PATTERN = /^RGAPI-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Riot keys (development, personal and production alike) are "RGAPI-" followed by a UUID. */
export function riotKeyWarning(key: string): string | undefined {
  return RIOT_KEY_PATTERN.test(key) ? undefined : "RIOT_API_KEY does not look like a Riot key (expected RGAPI-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx); check the value in the host's environment variables.";
}

/**
 * The key's tier from the application limits Riot states for it. Development and Personal keys
 * share Riot's default limits (20 per second, 100 per 2 minutes), so only expiry tells those two
 * apart (a Development key stops working 24 hours after it is issued); a Production key has more.
 */
export function riotKeyTier(reported: string | undefined): "development or personal" | "production" | "unknown" {
  if (!reported) return "unknown";
  const limits = parseRateLimits(reported, []);
  if (!limits.length) return "unknown";
  if (sameLimits(limits, DEFAULT_RATE_LIMITS)) return "development or personal";
  return limits.some((l) => l.requests / l.seconds > 20) ? "production" : "unknown";
}

/** The key's last four characters, enough to tell which key a deployment is using without revealing it. */
export function riotKeyFingerprint(key: string): string {
  return `…${key.slice(-4)}`;
}

export function createRiotClient(overrides: Pick<RiotClientOptions, "maxRetries" | "timeoutMs" | "limitShare" | "noWait" | "deadline"> = {}): RiotApiClient | null {
  const apiKey = normaliseRiotKey(process.env.RIOT_API_KEY);
  if (!apiKey) return null;
  // Every client in the process shares one limiter pool, as Riot counts the key as a whole.
  const client = new RiotApiClient({ apiKey, ...overrides, limiters: processRiotLimiters(), adoptReportedLimits: true });
  client.keyWarning = riotKeyWarning(apiKey);
  client.keyFingerprint = riotKeyFingerprint(apiKey);
  return client;
}
