import type { Db } from "@/server/db/types";
import {
  applyPull,
  applySnapshotPage,
  copyHoldsRows,
  countRows,
  emptyCopy,
  enforceCatalogue,
  narrow,
  NO_DROP,
  NO_SETS,
  swapRefill,
  verifyCopy,
  WriteRefused,
  type CopyRules,
  type WriteGuard,
  type WriteTarget,
} from "./apply";
import { holds, isPlayerSet, members, type AudienceSets, type IdSet, type ViewerSet } from "./audience";
import { REPLICATED, replicatedTable, type TableRule } from "./catalogue";
import { tableColumns } from "./columns";
import { tableDigest } from "./digest";
import {
  SYNC_PROTOCOL,
  type FullCause,
  type FullMark,
  type Known,
  type PullAnswer,
  type PullRequest,
  type SchemaMark,
  type ScopeView,
  type SnapshotAnswer,
  type SnapshotRequest,
  type StartAnswer,
  type StartRequest,
  type TableRows,
} from "./protocol";
import { rowOwner } from "./rules";
import { newState, readState, type SnapshotProgress, type StateIdentity, type SyncStateV2, type TableDigests } from "./state";

/*
  The runner's core (PLAN-phase9 9s; client.md 3.11; catalogue-privacy.md §3.8), with no transport
  of its own: the desktop's runner (sync-runner.ts, 9t) gives it the copy, the transport and the
  rules, and keeps the lock, the cadence, the status and the breakers' stops around it.

    run:      read the state; a copy on disk not yet verified in this process is verified first (K4);
              no state, an unreadable one, or no cursor yet: a full sync (resumed where it stopped);
              then pulls, each applied by W1, until the server has no more below its horizon. A pull
              sends back the scope digest, tablesDigest, keyId and heldFrom the server last gave,
              verbatim (client.md §11.2): the client never works out a value the server compares.
    a pull:   a resync answer empties the copy (W6) and syncs it in full again, unless it is the third
              in 24 hours (the breaker); a scope that grew is read again in full for what it added
              (growth reads, W2); a table whose digest changed, or that the server asks to reread, is
              narrowed at once and refilled: every page fetched first, then swapped in by W3 (F4).
    caught up: caughtUpAt is the serverTime of the last pull with nothing more, nothing pending, no
              refill left and every growth read done (F2); the shell's `applied` is reported only for
              a pull with nothing more.

  Every write is one of the paths of apply.ts, and none is open while a request is: the transport
  refuses to send while one is (copyWriteOpen). The rules are the catalogue's (CATALOGUE_RULES): the
  enforce that ends each path, the growth reads a grown scope needs, and the client's own digests.
  The held scope never claims more than the copy holds in full: before growth reads end it is the
  part of the new scope the old one held (heldScope), with digest "", so the next pull gets the scope
  again and the reads start over.
*/

/** Rows per snapshot page, and changes per pull; halved on an answer too large, at most three times, to at least 250 (client.md 3.6). */
export const SNAPSHOT_LIMIT = 1_000;
export const PULL_LIMIT = 2_000;
export const MIN_LIMIT = 250;
export const MAX_HALVINGS = 3;
/** Three floor or foreign resyncs in 24 hours stop the runner (client.md 3.11, the resync breaker). */
export const RESYNC_BREAKER = Object.freeze({ count: 3, windowMs: 24 * 60 * 60 * 1000 });
/** A page whose scope tag differs restarts a full sync, or waits for the next pull's scope; the third in a run ends it. */
export const MAX_TAG_MISMATCHES = 2;

/** The copy as the core needs it: sync-copy.ts's SyncCopy (9y) gives these. */
export interface RunCopy {
  store: "disk" | "memory";
  db: Db;
  guard: WriteGuard;
  /** The seal's copyId; null in Memory. */
  copyId: string | null;
  /** The server this copy syncs with. */
  serverOrigin: string;
  /** The build's newest embedded migration: every request's `schema`. */
  schema: SchemaMark;
  /** Whether verifyCopy has run in this process (a copy in memory needs none). */
  verified(): boolean;
  markVerified(): void;
}

/** An answer, its relay's disk mark, and the shell's stamp for `applied` (sync-transport.ts's SyncReply, 9aa). */
export interface PortReply<A> {
  answer: A;
  disk: boolean;
  stamp: number | null;
}

/** The three requests. A refusal throws; one with `tooLarge: true` (413, the server's byte guard, the native cap) halves the limit. */
export interface SyncPort {
  start(body: StartRequest): Promise<PortReply<StartAnswer>>;
  snapshot(body: SnapshotRequest): Promise<PortReply<SnapshotAnswer>>;
  pull(body: PullRequest): Promise<PortReply<PullAnswer>>;
}

/** What a scope added since the one held: whole tables, and owners per table, to read again in full (catalogue §3.8, "Growth reads"). */
export interface ScopeGrowth {
  tables: string[];
  owners: Array<{ table: string; owners: string[] }>;
}

/** The rules, as the runner needs them: the catalogue's own are CATALOGUE_RULES (PLAN-phase9 9b–9d); a test may give its own. */
export interface RunnerRules extends CopyRules {
  growth(held: ScopeView | null, next: ScopeView): ScopeGrowth;
  /** The client's own digest of each table it knows, from its rules and the copy's migrated columns (catalogue §3.8, "Digests"). */
  digests(db: Db): Promise<Record<string, string>>;
}

export interface RunOptions {
  /** The cause of a full sync this run starts, unless it resumes one or the state is unreadable ("rebuild"); a resync's is "resync". */
  full: FullMark;
  /** A background run hands back after this many pulls (client.md 3.11: 8); none for the gate. */
  maxPulls?: number;
  /** The digests of the session, facts and shell this document holds, in memory (client.md 3.12): replaced by each answer's. */
  known?: { current: Known };
  /** The shell's `applied`, called for a pull with nothing more, never for one with more (mutant 4). */
  applied?(stamp: number | null): void;
  /** Each start and pull answer, for its snapshot fields (sync-session.ts, 9w). */
  answered?(answer: StartAnswer | PullAnswer): void;
}

export type RunEnd =
  /** Caught up: caughtUpAt set from the last pull. */
  | "caughtUp"
  /** Applied, but not current: a pending answer, or a growth read or refill left for the next pull. */
  | "applied"
  /** A background run's pulls used up, with more to pull. */
  | "pulls"
  /** The third floor or foreign resync in 24 hours: nothing emptied; the runner stops until Try again. */
  | "breaker"
  /** The third scope-tag mismatch in the run. */
  | "notApplied"
  /** The state is another server's: phase 7's deleteCopy, not a sync. */
  | "foreign";

export interface RunReport {
  end: RunEnd;
  pulls: number;
  /** The cause of the full sync this run made or resumed. */
  full: FullCause | null;
  /** The tables verification found differing from their fingerprints. */
  stale: string[];
  refilled: string[];
  /** Growth pages read. */
  grown: number;
  /** PUUID-bearing values the stand-in check refused in this run's writes (catalogue §3.3): a server fault, counted. */
  refused: number;
  /** The state as last written. */
  state: SyncStateV2 | null;
}

const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

async function sha256Base64url(text: string): Promise<string> {
  const bytes = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const chars = [n >>> 18, (n >>> 12) & 63, (n >>> 6) & 63, n & 63].map((c) => BASE64URL[c]!);
    out += chars.slice(0, i + 2 < bytes.length ? 4 : i + 1 < bytes.length ? 3 : 2).join("");
  }
  return out;
}

/**
 * A snapshot page's scope tag (server.md §3.4): base64url(sha256("uniiverse:sync-page:v1" ‖
 * scopeDigest ‖ tableDigest)), its first 22 characters, over the strings' UTF-8. The server (9m)
 * computes the same; one shared function for both belongs in protocol.ts (K1).
 */
export async function pageScopeTag(scopeDigest: string, tableDigest: string): Promise<string> {
  return (await sha256Base64url(`uniiverse:sync-page:v1${scopeDigest}${tableDigest}`)).slice(0, 22);
}

const SETS = ["rights", "roster", "kept", "directory", "stats", "coPlayers", "linked", "accounts", "coAccounts"] as const;

/**
 * What the copy holds in full of `held` once narrowed to `next`: `next` itself when it takes nothing
 * that `held` lacks; otherwise what both hold (the viewer's own player only if unchanged), with
 * digest "", which no server scope has, so the next pull sends the scope again.
 */
export function heldScope(held: ScopeView | null, next: ScopeView): ScopeView {
  const sameViewer = held !== null && held.userId === next.userId;
  const within = (set: (typeof SETS)[number]) => {
    const had = new Set(sameViewer ? held[set] : []);
    return next[set].every((id) => had.has(id));
  };
  if (sameViewer && held.self === next.self && (held.admin || !next.admin) && SETS.every(within)) return next;
  const both = (set: (typeof SETS)[number]) => {
    const had = new Set(sameViewer ? held[set] : []);
    return next[set].filter((id) => had.has(id));
  };
  return {
    userId: next.userId,
    self: sameViewer && held.self === next.self ? next.self : null,
    admin: sameViewer && held.admin && next.admin,
    rights: both("rights") as ScopeView["rights"],
    roster: both("roster"),
    kept: both("kept"),
    directory: both("directory"),
    stats: both("stats"),
    coPlayers: both("coPlayers"),
    linked: both("linked"),
    accounts: both("accounts"),
    coAccounts: both("coAccounts"),
    digest: "",
  };
}

/** The ids `next` holds in a set that `held` did not. */
function joined(held: AudienceSets, next: AudienceSets, set: IdSet): string[] {
  const had = new Set(members(held, set));
  return members(next, set).filter((id) => !had.has(id));
}

/** The column a set is tested on (rules.ts inSets): a player set on the player column, an account set on the account column, "self" by user on the user column. */
function testedColumn(rule: TableRule, set: IdSet, by: "player" | "account" | "user"): string | undefined {
  if (set === "self" && by === "user") return rule.ids?.user;
  return isPlayerSet(set) ? rule.ids?.player : rule.ids?.account;
}

/** The sets a reduction reads (redact.ts), each tested as a `to` rule by player or account; multikillRates is apart (its row has no owner). */
const REDUCTION_SETS: Readonly<Record<"historyBackfill" | "setupDone" | "demoMark" | "publicLinks", readonly IdSet[]>> = Object.freeze({
  historyBackfill: ["L"],
  setupDone: ["self"],
  demoMark: ["L"],
  publicLinks: ["self", "R", "K", "D"],
});

/**
 * The growth reads a scope that grew needs (catalogue §3.8, "Growth reads"), from the catalogue's
 * rules: for each table `next` lets the viewer hold, every row whose owner joined a set that its row
 * rule or one of its column rules tests on the owner column, read with `owners`; the whole table when
 * a viewer set (the table's, its `all` or a gate's) newly holds, when a set that a rule tests on
 * another column grows, when `together`'s members grow, or for a new viewer. The multikill rates' row
 * has no owner: when St grows for a stats holder it is read again (catalogue §3.4, "Widening") with
 * app_settings whole, which holds a handful of keys, since protocol 2's snapshot has no key filter.
 * Reads come in the catalogue's order, parents first.
 */
export function catalogueGrowth(held: ScopeView | null, next: ScopeView): ScopeGrowth {
  const newViewer = held === null || held.userId !== next.userId;
  const before: AudienceSets = newViewer ? NO_SETS : held;
  const growth: ScopeGrowth = { tables: [], owners: [] };
  const newly = (set: ViewerSet) => holds(next, set) && !holds(before, set);
  for (const rule of REPLICATED) {
    const rows = rule.rows;
    if (!holds(next, rows.viewers)) continue;
    const owner = rows.sets ? rowOwner(rule) : null;
    const owners = new Set<string>();
    let whole = newViewer || newly(rows.viewers) || (rows.all !== undefined && newly(rows.all)) || (rows.gates ?? []).some((g) => newly(g.viewers));
    const tested = (sets: readonly IdSet[], by: "player" | "account" | "user") => {
      for (const set of sets) {
        // "self" by user is the viewer's user id, the same for every scope of one viewer.
        if (set === "self" && by === "user") continue;
        const ids = joined(before, next, set);
        if (!ids.length) continue;
        if (owner && testedColumn(rule, set, by) === owner.column) for (const id of ids) owners.add(id);
        else whole = true;
      }
    };
    // The row rule's sets (tested by player, as rowCondition does), unless `all` already gives the viewer every row.
    if (rows.sets && !(rows.all !== undefined && holds(next, rows.all))) tested(rows.sets, "player");
    if (rows.together && joined(before, next, rows.together.members).length) whole = true;
    for (const r of Object.values(rule.columns)) {
      if (r.kind === "to") tested(r.sets, r.by);
      else if (r.kind !== "reduce") continue;
      else if (r.fn !== "multikillRates") tested(REDUCTION_SETS[r.fn], "player");
      else if (holds(next, "statsHolder") && joined(before, next, "St").length) whole = true;
    }
    if (whole) growth.tables.push(rule.table);
    else if (owners.size) growth.owners.push({ table: rule.table, owners: [...owners].sort() });
  }
  return growth;
}

/**
 * The client's own digest of each replicated table: its rules and the copy's migrated columns
 * (catalogue §3.8, "Digests"; phase 7's contract). keyId and heldFrom are in the server's digests,
 * which the state tracks apart.
 */
export async function catalogueDigests(db: Db): Promise<Record<string, string>> {
  const digests: Record<string, string> = {};
  for (const rule of REPLICATED) digests[rule.table] = await tableDigest(rule, { columns: await tableColumns(db, rule.table) });
  return digests;
}

/** The catalogue's rules for the runner: apply.ts's enforce, the growth reads and the client's digests. */
export const CATALOGUE_RULES: RunnerRules = Object.freeze({ enforce: enforceCatalogue, growth: catalogueGrowth, digests: catalogueDigests });

const isTooLarge = (err: unknown): boolean => typeof err === "object" && err !== null && (err as { tooLarge?: unknown }).tooLarge === true;
const known = (table: string): boolean => replicatedTable(table) !== undefined;
const uniqueNames = (names: readonly string[]): string[] => [...new Set(names)];
const noGrowth = (growth: ScopeGrowth): boolean => growth.tables.length === 0 && growth.owners.length === 0;
const EMPTY_KNOWN: Known = Object.freeze({ session: "", facts: "", shell: "" });

/** Each table's digests from a start's `tables` and the client's own: every table the server sent, and every one the client knows. */
function tablesFrom(server: Record<string, string>, client: Record<string, string>): Record<string, TableDigests> {
  const tables: Record<string, TableDigests> = {};
  for (const [t, digest] of Object.entries(server)) tables[t] = { server: digest, client: client[t] ?? "" };
  for (const t of REPLICATED.map((r) => r.table)) if (!tables[t]) tables[t] = { server: null, client: client[t] ?? "" };
  return tables;
}

/** Runs the copy's sync once: verification, a full sync if needed, then pulls (client.md 3.11). */
export async function runSync(copy: RunCopy, port: SyncPort, rules: RunnerRules, options: RunOptions): Promise<RunReport> {
  return new Runner(copy, port, rules, options).run();
}

class Runner {
  private readonly target: WriteTarget;
  private readonly report: RunReport = { end: "applied", pulls: 0, full: null, stale: [], refilled: [], grown: 0, refused: 0, state: null };
  private readonly known: { current: Known };
  private mismatches = 0;
  private pullLimit = PULL_LIMIT;

  constructor(
    private readonly copy: RunCopy,
    private readonly port: SyncPort,
    private readonly rules: RunnerRules,
    private readonly options: RunOptions,
  ) {
    this.target = { db: copy.db, guard: copy.guard, rules, refused: () => void (this.report.refused += 1) };
    this.known = options.known ?? { current: { ...EMPTY_KNOWN } };
  }

  private identity(): StateIdentity {
    return { schemaLevel: `${this.copy.schema.idx}:${this.copy.schema.tag}`, serverOrigin: this.copy.serverOrigin, copyId: this.copy.copyId };
  }

  private end(end: RunEnd, state: SyncStateV2 | null): RunReport {
    this.report.end = end;
    this.report.state = state;
    return this.report;
  }

  /** False on the third scope-tag mismatch of the run, which ends it. */
  private mismatch(): boolean {
    this.mismatches += 1;
    return this.mismatches <= MAX_TAG_MISMATCHES;
  }

  /** A path, retried once on a stale permit with the same data held in memory (client.md 3.3). */
  private async write<T>(path: () => Promise<T>): Promise<T> {
    try {
      return await path();
    } catch (err) {
      if (err instanceof WriteRefused && err.why === "stale") return path();
      throw err;
    }
  }

  /** The state W6 writes: nothing held, the generation one more, the resyncs given. */
  private resetState(previous: SyncStateV2 | null, resyncs: number[]): SyncStateV2 {
    const fresh = newState(this.identity());
    return { ...fresh, client: { ...fresh.client, generation: previous ? previous.client.generation + 1 : 0, resyncs } };
  }

  async run(): Promise<RunReport> {
    const read = await readState(this.copy.db);
    let state: SyncStateV2 | null = read.state;
    if (state && state.serverOrigin !== this.copy.serverOrigin) return this.end("foreign", state);
    // K4: on disk, the fingerprints are checked before any other write of this process (mutant 16).
    if (this.copy.store === "disk" && !this.copy.verified()) {
      const verified = await verifyCopy(this.target, state);
      this.copy.markVerified();
      this.report.stale = verified.stale;
      if (verified.state) state = verified.state;
    }
    if (!state || state.cursor === null) {
      state = await this.fullSync(state, read.unreadable ? { cause: "rebuild" } : this.options.full);
      if (!state) return this.report;
    }
    state = await this.compareClientDigests(state);
    for (;;) {
      if (this.options.maxPulls !== undefined && this.report.pulls >= this.options.maxPulls) return this.end("pulls", state);
      const { reply, limit } = await this.halving(this.pullLimit, (limit) => this.port.pull(this.pullBody(state!, limit)));
      this.pullLimit = limit;
      this.report.pulls += 1;
      const a = reply.answer;
      this.known.current = { ...a.digests };
      this.options.answered?.(a);
      if (a.resync) {
        const recent = state.client.resyncs.filter((t) => a.serverTime - t < RESYNC_BREAKER.windowMs);
        if (recent.length + 1 >= RESYNC_BREAKER.count) return this.end("breaker", state);
        state = await emptyCopy(this.target, this.resetState(state, [...recent, a.serverTime]));
        const full = await this.fullSync(state, { cause: "resync" });
        if (!full) return this.report;
        state = full;
        continue;
      }
      const pulled = await this.applyAnswer(state, a, reply);
      state = pulled.state;
      if (pulled.growth && a.scope) {
        const grown = await this.readGrowth(state, a.scope, pulled.growth, reply.disk);
        if (!grown) return this.report;
        state = grown;
      }
      const refilled = await this.refill(state);
      if (!refilled) return this.report;
      state = refilled;
      // Settled: nothing more, nothing pending, no refill left and the scope held in full (F2; mutant 3).
      const settled = !a.more && !a.pending && state.refillPending.length === 0 && (a.scope === undefined || state.scope?.digest === a.scope.digest);
      if (settled && state.caughtUpAt === null) state = await this.write(() => applyPull(this.target, [reply.disk], this.pullWrite(this.caughtUp(state!, a.serverTime))));
      if (!a.more) {
        // Applied: W1 committed, or nothing to write (server.md:551). Never on more: true (mutant 4).
        this.options.applied?.(reply.stamp);
        return this.end(settled ? "caughtUp" : "applied", state);
      }
    }
  }

  private caughtUp(state: SyncStateV2, serverTime: number): SyncStateV2 {
    return { ...state, caughtUpAt: serverTime, client: { ...state.client, firstCaughtUpAt: state.client.firstCaughtUpAt ?? serverTime } };
  }

  private pullWrite(state: SyncStateV2) {
    return { state, changes: [], scope: state.scope, narrow: false, drop: NO_DROP, refill: [], emptied: [] };
  }

  /** What the copy holds, as the server last described it: every value sent back verbatim. */
  private pullBody(state: SyncStateV2, limit: number): PullRequest {
    return {
      protocol: SYNC_PROTOCOL,
      schema: this.copy.schema,
      cursor: state.cursor!,
      scopeDigest: state.scope?.digest ?? "",
      tablesDigest: state.client.tablesDigest ?? "",
      keyId: state.keyId ?? "",
      heldFrom: state.heldFrom ?? 0,
      known: { ...this.known.current },
      limit,
    };
  }

  /** Sends with `limit`, halving it on an answer too large, at most three times and to at least 250; then the refusal is the caller's. */
  private async halving<R>(limit: number, send: (limit: number) => Promise<R>): Promise<{ reply: R; limit: number }> {
    for (let halvings = 0; ; halvings += 1) {
      try {
        return { reply: await send(limit), limit };
      } catch (err) {
        if (!isTooLarge(err) || halvings >= MAX_HALVINGS) throw err;
        limit = Math.max(MIN_LIMIT, Math.floor(limit / 2));
      }
    }
  }

  /** The client's own digests against those recorded: a table whose rules changed in this build is narrowed and refilled (catalogue §3.8, step 1). */
  private async compareClientDigests(state: SyncStateV2): Promise<SyncStateV2> {
    const client = await this.rules.digests(this.copy.db);
    const changed = REPLICATED.map((t) => t.table).filter((t) => client[t] !== undefined && state.tables[t] && state.tables[t].server !== null && state.tables[t].client !== client[t]);
    return changed.length ? this.startRefill(state, changed) : state;
  }

  /** F4, step 2: at once, with no request, the tables narrowed in place, listed in refillPending, and caughtUpAt cleared (W5). */
  private async startRefill(state: SyncStateV2, tables: readonly string[]): Promise<SyncStateV2> {
    const next = { ...state, refillPending: uniqueNames([...state.refillPending, ...tables]), caughtUpAt: null };
    return this.write(() => narrow(this.target, { state: next, scope: state.scope, tables, drop: NO_DROP }));
  }

  /** W1 for one pull answer, or nothing at all for an `unchanged` one with the same cursor and nothing else new. */
  private async applyAnswer(state: SyncStateV2, a: PullAnswer, reply: PortReply<PullAnswer>): Promise<{ state: SyncStateV2; growth: ScopeGrowth | null }> {
    const scopeChanged = a.scope !== undefined && a.scope.digest !== state.scope?.digest;
    const tablesChanged = a.tables !== undefined && Object.entries(a.tables).some(([t, d]) => state.tables[t]?.server !== d);
    const asOf = a.asOf ?? state.asOf;
    const quiet =
      a.unchanged === true &&
      a.cursor === state.cursor &&
      !scopeChanged &&
      !tablesChanged &&
      !a.reread?.length &&
      a.keyId === state.keyId &&
      a.heldFrom === state.heldFrom &&
      a.tablesDigest === state.client.tablesDigest &&
      asOf === state.asOf;
    if (quiet) {
      // Applied with nothing to write. The counts are compared (F8): a table that differs is refilled.
      const counts = await countRows(this.copy.db);
      const differ = REPLICATED.map((t) => t.table).filter((t) => state.counts[t] !== undefined && state.counts[t] !== counts[t]);
      return { state: differ.length ? await this.startRefill(state, differ) : state, growth: null };
    }
    const next: SyncStateV2 = structuredClone(state);
    next.cursor = a.cursor;
    next.keyId = a.keyId;
    next.heldFrom = a.heldFrom;
    next.asOf = asOf;
    // Stored in the commit that records the answer's `tables`, and sent back verbatim by the next pull.
    next.client.tablesDigest = a.tablesDigest;
    let growth: ScopeGrowth | null = null;
    if (a.scope && scopeChanged) {
      const held = heldScope(state.scope, a.scope);
      const grown = this.rules.growth(held, a.scope);
      growth = noGrowth(grown) ? null : grown;
      // While a growth read is left the held scope's digest is "", so the next pull is sent the scope again.
      next.scope = growth ? { ...held, digest: "" } : a.scope;
    }
    // The server's digests: a changed one (or a reread) starts that table's refill; a table its build no longer has is emptied in place.
    const refill = (a.reread ?? []).filter(known);
    const emptied: string[] = [];
    if (a.tables) {
      for (const [t, digest] of Object.entries(a.tables)) {
        if (known(t) && state.tables[t]?.server !== digest) refill.push(t);
        next.tables[t] = { server: digest, client: state.tables[t]?.client ?? "" };
      }
      for (const [t, digests] of Object.entries(state.tables)) {
        if (a.tables[t] !== undefined || digests.server === null) continue;
        next.tables[t] = { server: null, client: digests.client };
        if (known(t)) emptied.push(t);
      }
    }
    next.refillPending = uniqueNames([...state.refillPending, ...refill]).filter((t) => !emptied.includes(t));
    const settled = !a.more && !a.pending && next.refillPending.length === 0 && !growth;
    next.caughtUpAt = refill.length || growth ? null : settled ? a.serverTime : state.caughtUpAt;
    if (settled) next.client.firstCaughtUpAt = next.client.firstCaughtUpAt ?? a.serverTime;
    const keyChanged = a.keyId !== state.keyId && state.keyId !== null;
    const written = await this.write(() =>
      applyPull(this.target, [reply.disk], {
        state: next,
        changes: a.changes ?? [],
        scope: a.scope ?? state.scope,
        narrow: scopeChanged,
        // Any change of the scope digest or of keyId drops every on-demand row (catalogue §3.6, items 3 and 4).
        drop: { games: a.games ?? [], ranks: a.ranks ?? [], all: scopeChanged || keyChanged },
        refill: uniqueNames(refill),
        emptied,
      }),
    );
    return { state: written, growth };
  }

  /** Every page of one table at the held cursor, with `refill: true`, held in memory; null when a page's scope tag differs. */
  private async fetchPages(state: SyncStateV2, table: string, scopeDigest: string, owners?: string[]): Promise<{ pages: TableRows[]; marks: boolean[] } | null> {
    const pages: TableRows[] = [];
    const marks: boolean[] = [];
    let after: string | undefined;
    let limit = SNAPSHOT_LIMIT;
    for (;;) {
      const body = (limit: number): SnapshotRequest => ({
        protocol: SYNC_PROTOCOL,
        schema: this.copy.schema,
        cursor: state.cursor!,
        table,
        ...(after === undefined ? {} : { after }),
        ...(owners ? { owners } : {}),
        refill: true,
        limit,
      });
      const sent = await this.halving(limit, (l) => this.port.snapshot(body(l)));
      limit = sent.limit;
      const page = sent.reply.answer;
      if (page.resync || page.scopeTag !== (await pageScopeTag(scopeDigest, state.tables[table]?.server ?? page.tableDigest))) return null;
      pages.push(page.rows);
      marks.push(sent.reply.disk);
      if (page.next === null) return { pages, marks };
      after = page.next;
    }
  }

  /**
   * Growth reads (F2): the rows the new scope added, read in full with `owners` (or whole tables),
   * each page by W2, parents first: a row rule that reads another table (two members' games) then
   * reads it grown. The scope is the server's only after the last one. A page under another scope
   * stops them: the next pull brings the scope, and they start over.
   */
  private async readGrowth(state: SyncStateV2, scope: ScopeView, growth: ScopeGrowth, disk: boolean): Promise<SyncStateV2 | null> {
    const order = (table: string) => REPLICATED.findIndex((r) => r.table === table);
    const reads = [...growth.tables.map((table) => ({ table, owners: undefined as string[] | undefined })), ...growth.owners.map((g) => ({ table: g.table, owners: g.owners }))]
      .filter((r) => known(r.table))
      .sort((a, b) => order(a.table) - order(b.table));
    for (const [i, read] of reads.entries()) {
      const fetched = await this.fetchPages(state, read.table, scope.digest, read.owners);
      if (!fetched) {
        if (this.mismatch()) return state;
        this.end("notApplied", state);
        return null;
      }
      for (const [p, rows] of fetched.pages.entries()) {
        const last = i === reads.length - 1 && p === fetched.pages.length - 1;
        const next = last ? { ...state, scope } : state;
        state = await this.write(() => applySnapshotPage(this.target, [fetched.marks[p]!], { state: next, table: read.table, rows, scope, analyze: false }));
        this.report.grown += 1;
      }
    }
    // Nothing this client knows to read: the scope is the server's, written with the pull's mark.
    if (!reads.length) state = await this.write(() => applyPull(this.target, [disk], this.pullWrite({ ...state, scope })));
    return state;
  }

  /** F4: each table in refillPending, every page fetched first, then swapped in one commit by W3. Waits while the held scope is not the server's. */
  private async refill(state: SyncStateV2): Promise<SyncStateV2 | null> {
    if (!state.refillPending.length) return state;
    const client = await this.rules.digests(this.copy.db);
    for (const table of [...state.refillPending]) {
      const scope = state.scope;
      if (!scope || scope.digest === "") break;
      const done = (s: SyncStateV2): SyncStateV2 => ({
        ...s,
        refillPending: s.refillPending.filter((t) => t !== table),
        tables: { ...s.tables, [table]: { server: s.tables[table]?.server ?? null, client: client[table] ?? "" } },
      });
      // A table the client does not know is dropped from the list; one the server's build no longer has is emptied in place.
      if (!known(table)) {
        state = await this.write(() => narrow(this.target, { state: done(state), scope, tables: [], drop: NO_DROP }));
        continue;
      }
      const fetched = state.tables[table]?.server === null ? { pages: [], marks: [] } : await this.fetchPages(state, table, scope.digest);
      if (!fetched) {
        if (this.mismatch()) break;
        this.end("notApplied", state);
        return null;
      }
      state = await this.write(() => swapRefill(this.target, fetched.marks, { state: done(state), table, pages: fetched.pages, scope }));
      this.report.refilled.push(table);
    }
    return state;
  }

  /**
   * A full sync (client.md 3.11): resumed from the state's progress, or else, after W6 when the copy
   * holds rows or state (F3), from a start; then each table the server and the client both have,
   * parents first, page by page through W2, until the last page sets the cursor. A page under
   * another scope or digest, or a resync, empties the copy and starts again, at most twice a run.
   */
  private async fullSync(state: SyncStateV2 | null, mark: FullMark): Promise<SyncStateV2 | null> {
    for (;;) {
      let progress: SnapshotProgress | null = state?.client.snapshot ?? null;
      let working: SyncStateV2;
      // The start's disk mark, with every write of a full sync started in this run: each writes the start's data
      // (its scope, ids, digests and cursor) beside its page. A resumed one's start was committed under its own mark.
      let startMarks: boolean[] = [];
      if (state && progress && state.cursor === null) {
        working = state;
      } else {
        const holds = state !== null && (state.cursor !== null || state.scope !== null || state.client.snapshot !== null);
        let base = state ?? newState(this.identity());
        if (holds || (await copyHoldsRows(this.copy.db))) base = await emptyCopy(this.target, this.resetState(state, state?.client.resyncs ?? []));
        const started = await this.port.start({ protocol: SYNC_PROTOCOL, schema: this.copy.schema, full: mark });
        const start = started.answer;
        startMarks = [started.disk];
        // The start answer carries the session, facts and shell: this document now holds those digests.
        this.known.current = { ...start.digests };
        this.options.answered?.(start);
        if (start.resync) {
          if (this.mismatch()) {
            state = base;
            continue;
          }
          this.end("notApplied", base);
          return null;
        }
        progress = { full: mark, cursor: start.cursor, scopeDigest: start.scope.digest, tablesDigest: start.tablesDigest, done: [], table: null, after: null, limit: SNAPSHOT_LIMIT };
        working = {
          ...base,
          schemaLevel: this.identity().schemaLevel,
          cursor: null,
          scope: start.scope,
          keyId: start.keyId,
          heldFrom: start.heldFrom,
          tables: tablesFrom(start.tables, await this.rules.digests(this.copy.db)),
          refillPending: [],
          caughtUpAt: null,
          asOf: start.asOf ?? null,
          // The start's tablesDigest stays in the progress until the copy holds its tables: the last write stores it.
          client: { ...base.client, snapshot: progress, tablesDigest: null },
        };
      }
      this.report.full = progress.full.cause;
      const order = REPLICATED.map((t) => t.table).filter((t) => working.tables[t]?.server != null && !progress!.done.includes(t));
      if (!order.length) {
        // Nothing to read: the start's state, cursor and tablesDigest, written with the start's mark (none when resumed).
        const ready = { ...working, cursor: progress.cursor, client: { ...working.client, snapshot: null, tablesDigest: progress.tablesDigest } };
        return this.write(() => applyPull(this.target, startMarks, this.pullWrite(ready)));
      }
      let restart = false;
      for (const table of order) {
        let after = progress.table === table ? progress.after : null;
        for (;;) {
          const request = (limit: number): SnapshotRequest => ({
            protocol: SYNC_PROTOCOL,
            schema: this.copy.schema,
            cursor: progress!.cursor,
            table,
            ...(after === null ? {} : { after }),
            full: progress!.full,
            limit,
          });
          const sent: { reply: PortReply<SnapshotAnswer>; limit: number } = await this.halving(progress.limit, (limit) => this.port.snapshot(request(limit)));
          const page: SnapshotAnswer = sent.reply.answer;
          const tableDigest = working.tables[table]!.server!;
          if (page.resync || page.tableDigest !== tableDigest || page.scopeTag !== (await pageScopeTag(progress.scopeDigest, tableDigest))) {
            if (!this.mismatch()) {
              this.end("notApplied", working);
              return null;
            }
            state = await emptyCopy(this.target, this.resetState(working, working.client.resyncs));
            restart = true;
            break;
          }
          const lastOfTable: boolean = page.next === null;
          const done: string[] = lastOfTable ? [...progress.done, table] : progress.done;
          const finished = lastOfTable && order.every((t) => done.includes(t));
          progress = { ...progress, done, table: lastOfTable ? null : table, after: page.next, limit: sent.limit };
          const next: SyncStateV2 = {
            ...working,
            cursor: finished ? progress.cursor : null,
            client: { ...working.client, snapshot: finished ? null : progress, tablesDigest: finished ? progress.tablesDigest : null },
          };
          working = await this.write(() => applySnapshotPage(this.target, [...startMarks, sent.reply.disk], { state: next, table, rows: page.rows, scope: working.scope, analyze: lastOfTable }));
          if (lastOfTable) break;
          after = page.next;
        }
        if (restart) break;
      }
      if (!restart) return working;
    }
  }
}
