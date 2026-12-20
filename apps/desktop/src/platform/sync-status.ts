/*
  The sync's status (client.md 3.7; docs/2.0/decisions/0022-connectivity-required.md, decision 2):
  what each failure of a sync request means, the status a run keeps, and the line a window shows.

  - classify: one reply of a sync route, the shell's refusal, the gate's own limit, a write guard's
    refusal or a breaker, read as 3.7's table reads it: a failure kind, or a stop, with what the
    start shows for it (3.9's table).
  - recordFailure and recordApplied: the status, failure by failure. A network failure (nothing
    sent, or no answer) reads as `notApplied` only once the server has answered since the failures
    began: the refresh (native.ts, X13) and the action call (server-actions.ts, 9v) note each answer
    with noteServerAnswered(), and that note is the only way. Three faults in a row stop with
    `fault`.
  - summarizeSync: ADR 0022's message for the kind, then the copy's time, then the next attempt.

  The action call's JSON 500s (`failed`, `unanswerable`) never reach this status: they keep their
  own messages (server-actions.ts) and only note that the server answered (premise 3). No string
  here names the product (Q4; client.md §4, P12), and nothing here is stored.
*/
import { formatTimeOfDay } from "@/lib/format";

/**
 * The longest wait put before a member, in milliseconds (8 minutes): every `wait` a refusal carries
 * is capped at it (mutant 11). It is protocol.ts's MAX_VISIBLE_WAIT_MS (9h), which this module reads
 * once 9h is on its branch.
 */
export const MAX_WAIT_MS = 480_000;
/** At start, a 429 `slow-down` whose wait ends within this is waited out; a longer one reads as no answer (client.md 3.9). */
export const START_WAIT_MS = 15_000;
/** Faults in a row that stop the runner with `fault` (client.md 3.7). */
export const FAULTS_TO_STOP = 3;

export type FailureKind = "noConnection" | "noAnswer" | "notServer" | "notApplied" | "ahead";
/** Why no connection was made, as far as the app can tell without probing another host. */
export type FailureHint = "captivePortal" | "clock";
/** `locked` comes from the shell (client.md 3.8); `retrying`: a failure since the last applied pull. */
export type ConnectionState = "connected" | "retrying" | "locked";
export type SyncStop = "update" | "signedOut" | "accountEnded" | "setup" | "protectionChanged" | "breaker" | "memoryBreaker" | "fault";
export type SyncReason = "gate" | "idle" | "busy" | "return" | "activate" | "online" | "tryAgain" | "page" | "write" | "refill";
/** What the start shows for a failure (client.md 3.9's table): the start screen's kinds, and a wait. */
export type AtStart =
  | "connectionNeeded"
  | "wait"
  | "fault"
  | "serverUpdating"
  | "updateNeeded"
  | "signedOut"
  | "accountEnded"
  | "setupOnWebsite"
  | "protectionChangedAtStart"
  | "memoryBreaker";

/** What came back from one sync request, or what stopped it, as the transport and the runner see it. */
export type SyncOutcome =
  /** The shell refused or failed the request (native.ts's NativeError): its kind, and its detail. */
  | { native: string; detail?: string }
  /** An answer that is not the endpoint's 200: its status, its JSON body (null when none), and whether it ended the stored session (the relay's `ended`). */
  | { status: number; body: unknown; ended?: boolean }
  /** The gate's own limit (15 s a request at start) passed first: the late answer is dropped. */
  | { limit: true }
  /** The copy's write guard refused the answer: `unread` or `stale`, a failed pull; `latched`, the protection changed. */
  | { guard: "unread" | "stale" | "latched" }
  /** A breaker opened: three floor or foreign resyncs in 24 hours, or a third memory loss in 10 minutes. */
  | { breaker: "resync" | "memory" };

/** One request's failure, as client.md 3.7's table reads it. */
export interface SyncFailure {
  /** The kind the status shows; null for a stop. */
  kind: FailureKind | null;
  stop: SyncStop | null;
  hint?: FailureHint;
  /** Nothing was sent, or nothing came back in time: `notApplied` once the server has answered since the failures began. */
  network?: boolean;
  /** The request was refused as malformed or not allowed: three in a row stop with `fault`. */
  fault?: boolean;
  /** The answer, or the request, was too large: the runner halves its limit (client.md 3.6). */
  tooLarge?: boolean;
  /** The server's wait before the next attempt, in milliseconds, capped at MAX_WAIT_MS. */
  waitMs?: number;
  /** The drive's protection changed: the copy is latched (encryption-gate.md §5.4). */
  latch?: boolean;
  atStart: AtStart;
  /** For Copy details: the answer's status and its refusal's code; null when none came back. Never the body. */
  status: number | null;
  code: string | null;
}

/** The failures since the last applied pull. */
export interface StatusFailure {
  kind: FailureKind;
  hint?: FailureHint;
  /** When the failures began. */
  since: number;
  fault?: boolean;
  /** Faults in a row, this one included. */
  faults: number;
  /** The server's answers noted (noteServerAnswered) when the failures began. */
  answers: number;
}

export interface SyncStatus {
  connection: ConnectionState;
  /** The shell's wall time of the last applied pull. */
  lastAppliedAt: number | null;
  failure: StatusFailure | null;
  nextAttemptAt: number | null;
  stop: SyncStop | null;
  running: null | { reason: SyncReason; since: number; progress?: { tables: number; done: number } };
  /** The check's 200 and a whole first run (client.md 3.9). */
  checkedThisSession: boolean;
  /** serverTime (ms) of the last whole catch-up (client.md 3.11). */
  caughtUpAt: number | null;
  /** caughtUpAt set; no `pending`, `more` or refill; counts matched; not locked. */
  current: boolean;
  store: "disk" | "memory";
}

/** The refusals' codes on the wire, kebab-case (the kickoff answers' §5.1): protocol.ts's SYNC_ERRORS (9h). */
const CODE = {
  badRequest: "bad-request",
  tooLarge: "too-large",
  signedOut: "signed-out",
  accountEnded: "account-ended",
  browser: "browser",
  setup: "setup",
  certification: "certification",
  protocol: "protocol",
  ahead: "ahead",
  slowDown: "slow-down",
  allowance: "allowance",
  answerTooLarge: "answer-too-large",
  failed: "failed",
  unavailable: "unavailable",
} as const;

let answers = 0;

/** The server answered something of this PC's (any answer of the refresh or the action call, its JSON 500s included): from now on a network failure reads as a pull not applied. */
export function noteServerAnswered(): void {
  answers += 1;
}

/** How many answers have been noted in this page. */
export function serverAnswers(): number {
  return answers;
}

type Parts = Omit<SyncFailure, "kind" | "stop" | "atStart" | "status" | "code">;

function failed(kind: FailureKind, atStart: AtStart, parts: Parts = {}): SyncFailure {
  return { kind, stop: null, ...parts, atStart, status: null, code: null };
}

function stopped(stop: SyncStop, atStart: AtStart, parts: Parts = {}): SyncFailure {
  return { kind: null, stop, ...parts, atStart, status: null, code: null };
}

const FAULT: Parts = { fault: true };

/** The refusal's code: the endpoint's JSON refusal (`{ok: false, error}`), or null. */
function refusalCode(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const { ok, error } = body as { ok?: unknown; error?: unknown };
  return ok === false && typeof error === "string" ? error : null;
}

/** A refusal's `wait` (seconds), in milliseconds and capped at MAX_WAIT_MS; undefined when it gives none that can be used. */
function waitOf(body: unknown): number | undefined {
  const wait = typeof body === "object" && body !== null ? (body as { wait?: unknown }).wait : undefined;
  if (typeof wait !== "number" || !Number.isFinite(wait) || wait < 0) return undefined;
  return Math.min(MAX_WAIT_MS, Math.round(wait * 1000));
}

function fromNative(kind: string, detail: string | undefined): SyncFailure {
  switch (kind) {
    case "unreachable":
      return failed("noConnection", "connectionNeeded", { network: true, hint: detail === "certificateDate" ? "clock" : "captivePortal" });
    case "noAnswer":
      return failed("noAnswer", "connectionNeeded", { network: true });
    // A 200 that is not JSON: not the endpoint's answer.
    case "badResponse":
      return failed("notServer", "connectionNeeded");
    // Over the shell's cap: halved by the runner, then a fault (client.md 3.6).
    case "tooLarge":
      return failed("notApplied", "fault", { ...FAULT, tooLarge: true });
    case "signedOut":
      return stopped("signedOut", "signedOut");
    case "protectionChanged":
      return stopped("protectionChanged", "protectionChangedAtStart", { latch: true });
    case "protectionUnread":
    // An identity change restarts the app: this page goes with it.
    case "restarting":
      return failed("notApplied", "connectionNeeded");
    // A request the shell would not send: this page's fault, never the server's.
    default:
      return failed("notApplied", "fault", FAULT);
  }
}

function fromAnswer(status: number, body: unknown, ended: boolean): SyncFailure {
  const code = refusalCode(body);
  const failure = ((): SyncFailure => {
    if (status === 426) return stopped("update", "updateNeeded");
    if (status === 401) {
      // Sent with a session a sign-in has since replaced: nothing ended, and the next run sends the new one.
      if (!ended) return failed("notApplied", "connectionNeeded");
      // The exact string the shell matches for its K3 removal (commands.rs, `account_ended`).
      return code === CODE.accountEnded ? stopped("accountEnded", "accountEnded") : stopped("signedOut", "signedOut");
    }
    if (status === 400) return failed("notApplied", "fault", FAULT);
    if (status === 413) return failed("notApplied", "fault", { ...FAULT, tooLarge: true });
    // Anything else that is not the endpoint's JSON refusal: a hosting page, a proxy's, a 200 without `ok` and `protocol`.
    if (code === null) return failed("notServer", "connectionNeeded");
    if (status === 409 && code === CODE.ahead) return failed("ahead", "serverUpdating");
    if (status === 409 && code === CODE.protocol) return stopped("update", "updateNeeded");
    if (status === 403 && code === CODE.setup) return stopped("setup", "setupOnWebsite");
    if (status === 429) {
      if (code === CODE.slowDown) {
        const waitMs = waitOf(body);
        if (waitMs === undefined) return failed("notApplied", "connectionNeeded");
        return failed("notApplied", waitMs <= START_WAIT_MS ? "wait" : "connectionNeeded", { waitMs });
      }
      // `allowance`, and any other: the next attempt after the longest wait.
      return failed("notApplied", "connectionNeeded", { waitMs: MAX_WAIT_MS });
    }
    if (status >= 500) {
      if (code === CODE.failed) return failed("notApplied", "connectionNeeded");
      if (code === CODE.answerTooLarge) return failed("notApplied", "connectionNeeded", { tooLarge: true });
      // `unavailable`, and a code the endpoint never sends.
      return failed("notServer", "connectionNeeded");
    }
    // 403 `browser` or `certification`, and the endpoint's refusals this build does not know.
    if (status >= 400) return failed("notApplied", "fault", FAULT);
    return failed("notServer", "connectionNeeded");
  })();
  return { ...failure, status, code };
}

/** One sync request's failure, by client.md 3.7's table. */
export function classify(outcome: SyncOutcome): SyncFailure {
  if ("native" in outcome) return fromNative(outcome.native, outcome.detail);
  if ("limit" in outcome) return failed("noAnswer", "connectionNeeded", { network: true });
  if ("guard" in outcome) return outcome.guard === "latched" ? stopped("protectionChanged", "protectionChangedAtStart", { latch: true }) : failed("notApplied", "connectionNeeded");
  if ("breaker" in outcome) return outcome.breaker === "resync" ? stopped("breaker", "fault") : stopped("memoryBreaker", "memoryBreaker");
  return fromAnswer(outcome.status, outcome.body, outcome.ended !== false);
}

/** The status as a page starts: no pull applied, so the window is locked until the shell says otherwise (client.md 3.8). */
export function initialSyncStatus(store: "disk" | "memory"): SyncStatus {
  return {
    connection: "locked",
    lastAppliedAt: null,
    failure: null,
    nextAttemptAt: null,
    stop: null,
    running: null,
    checkedThisSession: false,
    caughtUpAt: null,
    current: false,
    store,
  };
}

/**
 * The status after `failure`, at `now`, with the next attempt at `next` (the cadence's, 9v), or
 * later if the server's wait ends later. A stop stays until its own way out (Try again, a sign-in,
 * an update), with no next attempt.
 */
export function recordFailure(status: SyncStatus, failure: SyncFailure, now: number, next: number | null = null): SyncStatus {
  if (failure.stop !== null || failure.kind === null) {
    return { ...status, stop: failure.stop ?? status.stop, nextAttemptAt: null, current: false };
  }
  const previous = status.failure;
  const since = previous?.since ?? now;
  const answered = previous?.answers ?? answers;
  const kind: FailureKind = failure.network === true && answers > answered ? "notApplied" : failure.kind;
  const faults = failure.fault === true ? (previous?.faults ?? 0) + 1 : 0;
  const recorded: StatusFailure = {
    kind,
    ...(kind === "noConnection" && failure.hint !== undefined ? { hint: failure.hint } : {}),
    since,
    ...(failure.fault === true ? { fault: true } : {}),
    faults,
    answers: answered,
  };
  if (faults >= FAULTS_TO_STOP) return { ...status, connection: kept(status), failure: recorded, nextAttemptAt: null, stop: "fault", current: false };
  const waited = failure.waitMs === undefined ? null : now + failure.waitMs;
  const nextAttemptAt = waited === null ? next : next === null ? waited : Math.max(next, waited);
  return { ...status, connection: kept(status), failure: recorded, nextAttemptAt, current: false };
}

function kept(status: SyncStatus): ConnectionState {
  return status.connection === "locked" ? "locked" : "retrying";
}

/** The status once a pull is applied, at the shell's wall time `lastAppliedAt`: the failures are over. */
export function recordApplied(status: SyncStatus, lastAppliedAt: number): SyncStatus {
  return { ...status, connection: "connected", lastAppliedAt, failure: null, nextAttemptAt: null };
}

/** ADR 0022's messages (0022:193-201). */
const KIND_LINE: Readonly<Record<FailureKind, string>> = {
  noConnection: "No connection to the server.",
  noAnswer: "The server did not answer in time. Check your connection; if it works, the server may be down.",
  notServer: "The server is not answering properly; your internet connection is working.",
  notApplied: "The server is answering, but this PC's copy could not be brought up to date.",
  ahead: "The server is being updated.",
};

const HINT_LINE: Readonly<Record<FailureHint, string>> = {
  captivePortal: "If this network asks you to sign in, as in a hotel or café, open a web browser first.",
  clock: "Check this PC's date and time.",
};

/** The stops the banner says itself (client.md 3.9's texts); the others have their own screens: sign-in, the update, the website's setup, the protection's line (8u). */
const STOP_LINE: Readonly<Partial<Record<SyncStop, string>>> = {
  fault: "The server refused this PC's request.",
  breaker: "This PC's copy could not be kept in step with the server. Try again.",
  memoryBreaker: "This PC's copy had to be downloaded again three times in ten minutes. Try again to download it.",
};

/** A wait in words: seconds under a minute, else minutes, rounded up. */
function inWords(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  return seconds <= 60 ? `${seconds} s` : `${Math.ceil(seconds / 60)} min`;
}

/**
 * The status line at `now` (client.md 3.7): the kind's message, the copy's time while a copy is shown,
 * and the next attempt while it is to come. Null with no failure and no stop, and for a stop that
 * another screen shows.
 */
export function summarizeSync(status: SyncStatus, now: number): string | null {
  if (status.stop !== null) return STOP_LINE[status.stop] ?? null;
  const failure = status.failure;
  if (failure === null) return null;
  const parts = [KIND_LINE[failure.kind]];
  if (failure.kind === "noConnection") parts.push(HINT_LINE[failure.hint ?? "captivePortal"]);
  if (status.lastAppliedAt !== null && status.connection !== "locked") parts.push(`Showing this PC's copy from ${formatTimeOfDay(status.lastAppliedAt)}.`);
  if (status.nextAttemptAt !== null && status.nextAttemptAt > now) parts.push(`Trying again in ${inWords(status.nextAttemptAt - now)}.`);
  return parts.join(" ");
}
