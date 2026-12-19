/*
  What the database worker (db-worker-body.ts) tells the window that started it, beside PGlite's own
  messages, each with the guard the window reads it by:
    - uniiverse:db-stage, where the start is: opening, creating, then updating when a sealed copy has
      migrations to apply. The first is posted as the start begins.
    - uniiverse:db-ready: the database is checked, migrated and read-only, with the mode, the
      migrations applied now and how long the checks took.
    - uniiverse:db-failed: the start failed, with where (the stage), what the error was and the
      check's verdict. PGlite's worker tells no window that its start failed (0.6): each would wait
      for the database for ever.
    - uniiverse:db-runtime, after ready: damage, a full disk or a crash met while the app runs, once
      each. PGlite's worker passes the window only an error's message (0.6).

  A module of its own: the window imports it, and must not import the worker's modules (db-check.ts
  brings the migrations), whose code would then run in the window. It reads a StageError by its name
  and fields for that reason.
*/
import { messages } from "@electric-sql/pglite";
import type { CopyStage, Verdict } from "./db-check";

/** What the window says while the copy starts. */
export type DbStage = "opening" | "creating" | "updating";

/**
 * What the worker was asked to do (local-db.ts, LocalDbMeta). "memory" (8s; encryption-gate.md §3.5):
 * a database in PGlite's own memory file system, on a PC whose drive is not confirmed encrypted
 * (K17), with no seal and nothing of the private file system.
 */
export type DbMode = "open" | "create" | "control" | "memory";

export interface DbStageMessage {
  type: "uniiverse:db-stage";
  stage: DbStage;
}

export interface DbReady {
  type: "uniiverse:db-ready";
  mode: DbMode;
  /** The migrations applied in this start, in order. */
  applied: string[];
  /** How long the opening check took (ms). */
  checkMs: number;
}

/** The worker could not start or prepare the database. */
export interface DbFailure {
  type: "uniiverse:db-failed";
  stage: CopyStage;
  /** "DatabaseError" for the database's own errors; else the error's own name (a DOMException's, SyntaxError, TypeError…). */
  name?: string;
  /** The database's SQLSTATE, routine and hint. */
  code?: string;
  routine?: string;
  hint?: string;
  /** The migration that was running when a migration failed. */
  tag?: string;
  /** What the check decided, when it decided. */
  verdict?: Verdict;
  /** The innermost cause's message: the database's own reason, under the query wrapper's. */
  message: string;
}

export type DbRuntimeKind = "damaged" | "disk-full" | "crashed";

/** Met after ready, while the app runs (watched-pglite.ts, handle-watch.ts). */
export interface DbRuntime {
  type: "uniiverse:db-runtime";
  kind: DbRuntimeKind;
  code?: string;
  name?: string;
}

export const dbStage = (stage: DbStage): DbStageMessage => ({ type: "uniiverse:db-stage", stage });

export const dbReady = (mode: DbMode, { applied, checkMs }: { applied: string[]; checkMs: number }): DbReady => ({ type: "uniiverse:db-ready", mode, applied, checkMs });

/** An error's causes, outermost first: Drizzle wraps the database's error as "Failed query: …", and a StageError wraps that. */
function chain(error: unknown): unknown[] {
  const found = [error];
  let current = error;
  while (current instanceof Error && current.cause !== undefined && found.length < 16) {
    current = current.cause;
    found.push(current);
  }
  return found;
}

interface StageErrorFields {
  stage: CopyStage;
  verdict?: Verdict;
  tag?: string;
}

/** A StageError (db-check.ts), read by its name and fields. */
const isStageError = (error: unknown): error is Error & StageErrorFields => error instanceof Error && error.name === "StageError" && typeof (error as { stage?: unknown }).stage === "string";

const ownString = (error: unknown, key: string): string | undefined => {
  const value = typeof error === "object" && error !== null ? (error as Record<string, unknown>)[key] : undefined;
  return typeof value === "string" && value !== "" ? value : undefined;
};

/** The innermost Error of the chain, as before: its message is the database's own reason. */
function innermost(error: unknown): unknown {
  let current = error;
  while (current instanceof Error && current.cause instanceof Error) current = current.cause;
  return current;
}

/**
 * The errno of Emscripten's file system error (FS.ErrnoError), as PGlite's file system throws it
 * (0.6.1): not an Error, only a name and an errno, which String() would make "[object Object]".
 */
function errnoOf(error: unknown): number | undefined {
  const errno = ownString(error, "name") === "ErrnoError" ? (error as { errno?: unknown }).errno : undefined;
  return typeof errno === "number" ? errno : undefined;
}

/**
 * The failure as the window hears it. `stage` is where the worker was; a StageError in the chain
 * knows better (the precheck, a migration, the postcheck) and is read first, with its verdict and the
 * migration that was running.
 */
export function dbFailure(error: unknown, stage: CopyStage): DbFailure {
  const causes = chain(error);
  const staged = causes.filter(isStageError);
  // A file system error at the end of the chain is the reason, said by its errno.
  const errno = errnoOf(causes.at(-1));
  const inner = errno === undefined ? innermost(error) : causes.at(-1);
  const message = errno !== undefined ? `file system error ${errno}` : inner instanceof Error ? inner.message : String(inner);
  const failure: DbFailure = { type: "uniiverse:db-failed", stage: staged[0]?.stage ?? stage, message };
  const verdict = staged.find((e) => e.verdict)?.verdict;
  if (verdict) failure.verdict = { kind: verdict.kind, reason: verdict.reason };
  const tag = staged.find((e) => typeof e.tag === "string")?.tag;
  if (tag !== undefined) failure.tag = tag;
  if (inner instanceof messages.DatabaseError) {
    // Its own name is the protocol message's ("error"): never read alone.
    failure.name = "DatabaseError";
    for (const key of ["code", "routine", "hint"] as const) {
      const value = ownString(inner, key);
      if (value !== undefined) failure[key] = value;
    }
  } else {
    const name = ownString(inner, "name");
    if (name !== undefined) failure.name = name;
  }
  return failure;
}

const isObject = (data: unknown): data is Record<string, unknown> => typeof data === "object" && data !== null;
const optionalString = (value: unknown) => value === undefined || typeof value === "string";
const oneOf = <T extends string>(values: readonly T[], value: unknown): value is T => typeof value === "string" && (values as readonly string[]).includes(value);

const STAGES: readonly DbStage[] = ["opening", "creating", "updating"];
const MODES: readonly DbMode[] = ["open", "create", "control", "memory"];
const COPY_STAGES: readonly CopyStage[] = ["features", "open", "create", "precheck", "migrate", "postcheck", "control"];
const VERDICT_KINDS = ["damaged", "incompatible"] as const;
const VERDICT_REASONS = ["no-ledger", "newer-version", "changed-migration", "missing-table"] as const;
const RUNTIME_KINDS: readonly DbRuntimeKind[] = ["damaged", "disk-full", "crashed"];

export function isDbStage(data: unknown): data is DbStageMessage {
  return isObject(data) && data.type === "uniiverse:db-stage" && oneOf(STAGES, data.stage);
}

export function isDbReady(data: unknown): data is DbReady {
  return (
    isObject(data) &&
    data.type === "uniiverse:db-ready" &&
    oneOf(MODES, data.mode) &&
    Array.isArray(data.applied) &&
    data.applied.every((tag) => typeof tag === "string") &&
    typeof data.checkMs === "number" &&
    Number.isFinite(data.checkMs)
  );
}

export function isDbFailure(data: unknown): data is DbFailure {
  if (!isObject(data) || data.type !== "uniiverse:db-failed" || typeof data.message !== "string" || !oneOf(COPY_STAGES, data.stage)) return false;
  if (![data.name, data.code, data.routine, data.hint, data.tag].every(optionalString)) return false;
  const verdict = data.verdict;
  return verdict === undefined || (isObject(verdict) && oneOf(VERDICT_KINDS, verdict.kind) && oneOf(VERDICT_REASONS, verdict.reason));
}

export function isDbRuntime(data: unknown): data is DbRuntime {
  return isObject(data) && data.type === "uniiverse:db-runtime" && oneOf(RUNTIME_KINDS, data.kind) && optionalString(data.code) && optionalString(data.name);
}

/**
 * The worker reported that it could not start or prepare the copy: what the window throws with the
 * failure, for the copy's recovery to classify (copy-lifecycle.ts). Its message is the one the start
 * failure shows: "The local database could not be opened: <reason>".
 */
export class CopyOpenError extends Error {
  override readonly name = "CopyOpenError";
  constructor(readonly failure: DbFailure) {
    super(`The local database could not be opened: ${failure.message}`);
  }
}

/** The worker's script did not load (its error event): this build cannot run its database. */
export class WorkerLoadError extends Error {
  override readonly name = "WorkerLoadError";
}

/** The copy's opening went on for longer than the window waits (its watchdog): it stopped waiting. */
export class CopyStuckError extends Error {
  override readonly name = "CopyStuckError";
}

/**
 * A reporter that posts each kind of runtime message once for the worker's life: the runtime watch
 * and the handle watch share it, so a full disk is said once however many calls meet it.
 */
export function reportOnce(post: (message: DbRuntime) => void): (message: DbRuntime) => void {
  const said = new Set<DbRuntimeKind>();
  return (message) => {
    if (said.has(message.kind)) return;
    said.add(message.kind);
    post(message);
  };
}
