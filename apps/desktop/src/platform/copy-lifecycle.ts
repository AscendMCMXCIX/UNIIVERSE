/*
  The local copy's lifecycle, on the window's side: what a start does with the copy it finds, and
  with a copy that cannot be opened. It runs before the app renders, so nothing is ever rebuilt
  under a rendered app. Where the copy is kept, on disk or in memory, is decided before it runs
  (copy-store.ts) and given to it (CopyDeps.store); the rest of this concerns the copy on disk.

  What it holds to:
    - the copy holds nothing the server does not have (its session is read-only, and no change
      waits on the device: ADR 0022), so a damaged copy is deleted and rebuilt from the server, and
      no work is lost; deleteCopy touches exactly the copy's two entries (copy-files.ts);
    - before any deletion, a control check passes in the same start: a database at this build's
      schema, made on disk in a directory of its own (CONTROL_NAME) as a copy is made, then opened
      again as a sealed copy is opened, and removed. It proves this build can make the copy it is
      about to make and open it again, so a build or a web view that cannot open copies never deletes
      a good one (M1-LC-1). The one exception is a directory never sealed, which is removed and made
      again silently;
    - a busy copy, a full disk, a lack of memory, storage that cannot be read, an unsupported web
      view, an opening that hangs, a broken build and a control check that fails never delete
      anything;
    - at most one rebuild per start; and once two rebuilds began in the last 24 hours, the member's
      Repairs counted with the rest (the recovery log), a start no longer rebuilds by itself: it
      stops at the limit. The member's Repair goes past these limits, never past the control check,
      and counts in its turn (M1-LC-2);
    - the seal is written last, once the worker reports the new copy ready and checked, so a copy cut
      short is never taken for a complete one.
  Every dependency is given (CopyDeps): the window passes the OPFS root, its workers and
  localStorage; the tests pass Node stand-ins and real PGlite.
*/
import { BUSY_RETRY_DELAYS_MS, COPY_FORMAT, COPY_PG_MAJOR, CopyBusyError, CopyStorageError, currentCopy, deleteCopy, removeControl, writeSeal, type CopyRoot, type CopyState, type Seal } from "./copy-files";
import type { CopyStore } from "./copy-store";
import type { CopyStage, Verdict } from "./db-check";
import { CopyOpenError, CopyStuckError, WorkerLoadError, type DbReady, type DbStage } from "./db-messages";
import type { MigrationRequest } from "./db-worker-body";
import type { RecoveryLogStore } from "./recovery-log";

/** Where a failure was met: a stage of the worker's start, or a step of the window's own. */
export type FailureStage = CopyStage | "load" | "watchdog" | "seal" | "delete";

/** A failure as classify reads it: the worker's report (db-messages.ts, DbFailure), or the window's own. */
export interface CopyFailure {
  stage: FailureStage;
  name?: string;
  code?: string;
  routine?: string;
  hint?: string;
  tag?: string;
  verdict?: Verdict;
  message: string;
}

export type Classification = "unsupported" | "busy" | "storage-full" | "resources" | "stuck" | "storage-unavailable" | "app-broken" | "incompatible" | "damaged" | "cannot-upgrade" | "unknown";

/** The private file system's refusals that say its files cannot be reached, not that they are damaged. */
const STORAGE_REFUSALS = new Set(["NotReadableError", "SecurityError", "NotAllowedError", "UnknownError", "InvalidStateError", "AbortError"]);

/**
 * What a failure means for the copy, by the first row that matches (the local copy's lifecycle,
 * section 5):
 *    1. unsupported: stage features; a WebAssembly CompileError or LinkError;
 *    2. busy: NoModificationAllowedError, at any stage;
 *    3. storage-full: 53100, QuotaExceededError, the hint "Check free disk space.", "File too large"
 *       or "No space left on device"; or any failure to open (the watchdog's included: it watches
 *       the opening), create, migrate or run the control check (which makes a database on disk)
 *       while the storage estimate is low (`estimateLow`, under 64 MiB free);
 *    4. resources: 53200, 53000, a RangeError about memory;
 *    5. stuck: the watchdog;
 *    6. storage-unavailable: NotReadableError, SecurityError, NotAllowedError, UnknownError,
 *       InvalidStateError or AbortError; a seal that cannot be read or written (stage seal);
 *       SQLSTATE class 58 while creating;
 *    7. app-broken: any other failure of the control check; the worker's script not loading; any
 *       other failure while creating (`creating`), which is never rebuilt;
 *    8. incompatible: the precheck's verdict incompatible;
 *    9. damaged, on a sealed copy: the precheck's verdict damaged; any postcheck failure; at the
 *       open stage a SyntaxError (a state line PGlite cannot read), a NotFoundError (a file gone) or
 *       "PGlite failed to initialize properly"; in the precheck or the migrations, SQLSTATE class
 *       XX or 58 (a full disk was row 3);
 *   10. cannot-upgrade: anything else in the migrations of a sealed copy;
 *   11. unknown: anything else.
 * Rows 8 and 9's other signals are read before any worker starts, by openCopy: the seal's format,
 * major and origin (currentCopy) and the recovery log's damaged mark.
 */
export function classify(failure: CopyFailure, { creating, estimateLow }: { creating: boolean; estimateLow: boolean }): Classification {
  const { stage, name, code, hint, verdict, message } = failure;
  if (stage === "features" || name === "CompileError" || name === "LinkError") return "unsupported";
  if (name === "NoModificationAllowedError") return "busy";
  if (code === "53100" || name === "QuotaExceededError" || hint === "Check free disk space." || /File too large|No space left on device/.test(message)) return "storage-full";
  if (estimateLow && (stage === "open" || stage === "watchdog" || stage === "create" || stage === "migrate" || stage === "control")) return "storage-full";
  if (code === "53200" || code === "53000" || (name === "RangeError" && /memory/i.test(message))) return "resources";
  if (stage === "watchdog") return "stuck";
  if ((name !== undefined && STORAGE_REFUSALS.has(name)) || stage === "seal" || (creating && code?.startsWith("58") === true)) return "storage-unavailable";
  if (stage === "control" || stage === "load" || creating) return "app-broken";
  if (verdict?.kind === "incompatible") return "incompatible";
  if (verdict?.kind === "damaged" || stage === "postcheck") return "damaged";
  if (stage === "open" && (name === "SyntaxError" || name === "NotFoundError" || message.includes("PGlite failed to initialize properly"))) return "damaged";
  if ((stage === "precheck" || stage === "migrate") && code !== undefined && /^(XX|58)/.test(code)) return "damaged";
  if (stage === "migrate") return "cannot-upgrade";
  return "unknown";
}

/** How a start ended without a copy: what the start screen says, and which actions it offers. */
/**
 * Why a start stopped. "foreign": the copy on disk is sealed for another account, or for none (8s;
 * PLAN-phase8 K1, kept as defence in depth inside a web folder), and the start neither opens nor
 * deletes it: the start shows its session screen, foreignCopy, with Sign out on this PC.
 */
export type StopReason = "unsupported" | "busy" | "storage-full" | "resources" | "stuck" | "storage-unavailable" | "app-broken" | "limit" | "unknown" | "foreign";

/**
 * What the start did with the copy on disk before it stopped, which decides what the start screen may
 * say of the copy (start-screen-model.ts, screenFor): that it "has not been changed" only when it was
 * kept (7O-UNCHANGED).
 *   - "kept": the start found a copy (sealed, or made by another version) and deleted none of it;
 *   - "removed": the start deleted the copy it found, or an unfinished one, or set out to (a deletion
 *     that stops part way says so in its own reason), and made no new copy;
 *   - "none": the start found no copy on disk: a first start, a copy kept in memory, a web view
 *     without the private file system, or a root it could not read.
 */
export type StopCopy = "kept" | "removed" | "none";

/** The start stopped: nothing more is deleted or made, and the reason says why. */
export class CopyStop extends Error {
  override readonly name = "CopyStop";
  constructor(
    readonly reason: StopReason,
    /** What was met, when something was. */
    readonly failure: CopyFailure | null,
    /** The sealed copy the start was on, for Repair; null when there was none. */
    readonly copyId: string | null,
    /** What the start did with the copy on disk before it stopped. */
    readonly copy: StopCopy,
    options?: ErrorOptions,
  ) {
    super(failure ? `The local copy could not be opened (${reason}): ${failure.message}` : `The local copy could not be opened (${reason})`, options);
  }
}

/** Why a start replaced the copy. */
export type RebuildKind = "member" | "damaged" | "incompatible" | "cannot-upgrade";

/**
 * What a start tells the window as it goes, for the start screen's line: the worker's stages
 * (opening, creating, updating), and the start's own when it replaces the copy, with why. An
 * unfinished directory is finished without a word: its new copy is only "creating".
 */
export type StartStage = DbStage | { replacing: RebuildKind };

/** What openCopy asks a worker for: the copy as it is, or a new one. */
export interface CopyMeta {
  mode: "open" | "create";
  /** Where the copy is kept (copy-store.ts). A copy in memory is always made ("create"). */
  store: CopyStore;
  /** The image a new copy starts from (test builds). */
  seed?: Blob;
  /** Test builds only: the migrations ?migrations= asks for, the same for the copy and the control check. */
  migrations?: MigrationRequest;
}

/** A database a worker reported ready, and its report. */
export interface OpenedDatabase<C> {
  client: C;
  report: DbReady;
}

export interface CopyDeps<C extends { close(): Promise<void> }> {
  /** Where the copy is kept for this start: the answer of copy-store.ts, chosen once, by the start. */
  store: CopyStore;
  /** Whether this web view has what the copy on disk needs: the private file system and module workers. The worker checks the rest. */
  supported: boolean;
  /** The private file system's root. */
  root(): Promise<CopyRoot>;
  /** Starts a worker on the copy; resolves once it is ready, else throws CopyOpenError, WorkerLoadError or CopyStuckError, its worker stopped. */
  open(meta: CopyMeta, onStage: (stage: DbStage) => void): Promise<OpenedDatabase<C>>;
  /**
   * The control check: a worker in control mode, which makes its database in the control check's
   * directory (CONTROL_NAME) and opens it again, closed once ready. Throws as open does.
   */
  control(meta: { migrations?: MigrationRequest }): Promise<void>;
  log: RecoveryLogStore;
  now(): number;
  sleep(ms: number): Promise<void>;
  /** navigator.storage.estimate(). */
  estimate(): Promise<{ quota?: number; usage?: number }>;
  /** A release build: a new copy is empty, and a copy made from an image is incompatible. */
  release: boolean;
  /** Test builds: the image a new copy starts from, fetched only when one is made. */
  image?(): Promise<Blob>;
  migrations?: MigrationRequest;
  newCopyId(): string;
  /** The app's version, for the seal. */
  app: string;
  /**
   * The account this start opens the copy for: the record's (start-decision.ts, row 14). A copy on
   * disk sealed for another account, or for none, is refused (CopyStop "foreign") and never opened or
   * deleted; a copy made is sealed with it.
   */
  account: string;
  /** Told each stage as the start reaches it (StartStage): the workers' own, and "replacing" as a rebuild begins. */
  onStage(stage: StartStage): void;
  /** navigator.storage.persist(), asked once a copy is made on disk, never for one in memory: its answer goes only into the details. */
  persist?(): Promise<boolean>;
  /** Told where the copy on disk stood before this start touched it (currentCopy), for the start screen's details. */
  found?(state: CopyState): void;
}

/**
 * How long each step of a rebuild took, in ms by CopyDeps.now (the window's clock): the test flavor's
 * boot record carries it, so the lifecycle spec's log shows where a replacement's time goes. Only a
 * rebuild that made its new copy reports it, and nothing of it reaches the page or the member.
 */
export interface RebuildTimes {
  /** The control check: its directory cleared, its database made and opened again, the directory removed. */
  control: number;
  /** The rebuild counted in the recovery log, then the old copy deleted (deleteCopy). */
  remove: number;
  /** The new copy: its image fetched (test builds), made and checked by its worker, sealed, and persist() asked; a busy worker's one more try, with its unsealed directory removed first, is counted in it. */
  create: number;
}

/** The copy on disk, open and checked. */
export interface OpenedCopy<C> extends OpenedDatabase<C> {
  store: "opfs";
  seal: Seal;
  /** Set when this start replaced the copy, with why. */
  repaired?: RebuildKind;
  /** Set with `repaired`, by the rebuild alone: how long its steps took. */
  rebuildMs?: RebuildTimes;
  /** navigator.storage.persist()'s answer, when this start made the copy. */
  persisted?: boolean;
}

/** The copy in memory, made and checked at this start: never sealed, never kept, never rebuilt. */
export interface MemoryCopy<C> extends OpenedDatabase<C> {
  store: "memory";
}

/** Less free storage than this, and a failure to open, create or migrate is a full disk. */
export const LOW_STORAGE_BYTES = 64 * 1024 * 1024;
/**
 * Rebuilds in 24 hours, the member's Repairs counted with the rest (recovery-log.ts), after which a
 * start no longer rebuilds by itself and stops at the limit; the member's Repair is not held to it,
 * and is counted in its turn.
 */
export const MAX_AUTO_REBUILDS_24H = 2;

const nameOf = (error: unknown): string | undefined => {
  const name = typeof error === "object" && error !== null ? (error as { name?: unknown }).name : undefined;
  return typeof name === "string" ? name : undefined;
};

/** A thrown error as classify reads it; `stage` is the window's step, when the error does not say. */
export function failureOf(error: unknown, stage: FailureStage): CopyFailure {
  if (error instanceof CopyOpenError) {
    const { type: _type, ...failure } = error.failure;
    return failure;
  }
  if (error instanceof WorkerLoadError) return { stage: "load", message: error.message };
  if (error instanceof CopyStuckError) return { stage: "watchdog", message: error.message };
  const named = error instanceof CopyBusyError || error instanceof CopyStorageError ? error.cause : error;
  const name = nameOf(named);
  return { stage, ...(name ? { name } : {}), message: error instanceof Error ? error.message : String(error) };
}

/** The stop for a classification that does not rebuild. */
function stopFor(outcome: Classification): StopReason {
  return outcome === "incompatible" || outcome === "damaged" || outcome === "cannot-upgrade" ? "unknown" : outcome;
}

/**
 * Makes the copy in memory (CopyDeps.store "memory"): from the image in a test build, empty at this
 * build's schema in a release one. Nothing on disk is read, written or deleted, nothing is logged,
 * and persist() is not asked: there is nothing to keep. A failure stops the start as a failure while
 * creating does (app-broken, unless it says more), and is never retried.
 */
async function openInMemory<C extends { close(): Promise<void> }>(deps: CopyDeps<C>, withMigrations: <M extends object>(meta: M) => M & { migrations?: MigrationRequest }): Promise<MemoryCopy<C>> {
  try {
    const seed = deps.release ? undefined : await deps.image?.();
    const opened = await deps.open(withMigrations({ mode: "create" as const, store: "memory" as const, ...(seed ? { seed } : {}) }), deps.onStage);
    return { ...opened, store: "memory" };
  } catch (error) {
    const failure = failureOf(error, "create");
    throw new CopyStop(stopFor(classify(failure, { creating: true, estimateLow: false })), failure, null, "none", { cause: error });
  }
}

/**
 * Opens the local copy for this start, or stops with the reason (CopyStop). In memory, it makes one
 * (openInMemory). On disk:
 *   - a sealed copy is opened, a busy one asked for again after 500, 1000 and 1500 ms with a fresh
 *     worker (BUSY_RETRY_DELAYS_MS); one the member asked to repair, or marked damaged while the app
 *     ran, is rebuilt;
 *   - a directory never sealed is removed, and a copy made, silently and outside the limits;
 *   - an incompatible copy is rebuilt, unless its seal, of this format, names another account or
 *     none: that one is refused as a sealed one is ("foreign"); with none, a copy is made;
 *   - a copy that fails its opening is rebuilt when it is damaged, incompatible or cannot be
 *     upgraded, and the start stops on anything else.
 * A rebuild runs within the limits (unless the member asked), then tells the window it is replacing
 * the copy, then runs the control check (controlCheck: its directory cleared before it and removed
 * after it), then writes the log, then deletes the copy (deleteCopy), then makes a new one, and
 * reports how long the check, the deletion and the making took (rebuildMs). A start rebuilds at
 * most once: each path reaches a rebuild once, and the copy a rebuild makes is never rebuilt in its
 * turn (a failure while creating stops the start).
 */
export function openCopy<C extends { close(): Promise<void> }>(deps: CopyDeps<C> & { store: "opfs" }): Promise<OpenedCopy<C>>;
export function openCopy<C extends { close(): Promise<void> }>(deps: CopyDeps<C>): Promise<OpenedCopy<C> | MemoryCopy<C>>;
export async function openCopy<C extends { close(): Promise<void> }>(deps: CopyDeps<C>): Promise<OpenedCopy<C> | MemoryCopy<C>> {
  const withMigrations = <M extends object>(meta: M): M & { migrations?: MigrationRequest } => (deps.migrations ? { ...meta, migrations: deps.migrations } : meta);
  if (deps.store === "memory") return openInMemory(deps, withMigrations);
  if (!deps.supported) throw new CopyStop("unsupported", null, null, "none");
  let root: CopyRoot;
  let state: CopyState;
  try {
    root = await deps.root();
    state = await currentCopy(root, { release: deps.release });
  } catch (error) {
    throw new CopyStop("storage-unavailable", failureOf(error, "seal"), null, "none", { cause: error });
  }
  deps.found?.(state);
  const log = deps.log.read();

  const lowStorage = async (): Promise<boolean> => {
    try {
      const { quota, usage } = await deps.estimate();
      return quota !== undefined && usage !== undefined && quota - usage < LOW_STORAGE_BYTES;
    } catch {
      return false;
    }
  };

  const remove = async (copyId: string | null): Promise<void> => {
    try {
      await deleteCopy(root, { sleep: deps.sleep });
    } catch (error) {
      // Busy once the seal is gone (it goes first): the next start finishes the deletion as an incomplete copy.
      throw new CopyStop(error instanceof CopyBusyError ? "busy" : "storage-unavailable", failureOf(error, "delete"), copyId, "removed", { cause: error });
    }
  };

  /** Makes a new copy; `before` is what the start had done with the copy it found: removed it, or found none. */
  const create = async (before: "removed" | "none", retried = false): Promise<OpenedCopy<C>> => {
    let opened: OpenedDatabase<C> | undefined;
    let step: FailureStage = "create";
    try {
      const seed = deps.release ? undefined : await deps.image?.();
      opened = await deps.open(withMigrations({ mode: "create" as const, store: "opfs" as const, ...(seed ? { seed } : {}) }), deps.onStage);
      // Last: only a copy the worker reported ready and checked is ever sealed.
      step = "seal";
      const seal: Seal = { format: COPY_FORMAT, copyId: deps.newCopyId(), createdAt: new Date(deps.now()).toISOString(), createdBy: seed ? "image" : "empty", pgMajor: COPY_PG_MAJOR, app: deps.app, account: deps.account };
      await writeSeal(root, seal);
      deps.log.keepMarksFor(seal.copyId);
      const persisted = deps.persist ? await deps.persist().catch(() => undefined) : undefined;
      return { ...opened, store: "opfs", seal, ...(persisted === undefined ? {} : { persisted }) };
    } catch (error) {
      await opened?.client.close().catch(() => {});
      // A seal that cannot be written leaves the copy unfinished, for the next start to remove.
      const failure = failureOf(error, step);
      const outcome = classify(failure, { creating: true, estimateLow: await lowStorage() });
      // A worker that had not yet let go of the files: the unsealed directory goes, then one more try.
      if (outcome === "busy" && !retried) {
        await remove(null);
        return create(before, true);
      }
      throw new CopyStop(stopFor(outcome), failure, null, before, { cause: error });
    }
  };

  /**
   * The control check, before a rebuild deletes anything (CopyDeps.control): a database made at this
   * build's schema in a directory of its own (CONTROL_NAME), then opened again. A directory an
   * earlier check left is removed first, so the check always makes its database from nothing; its
   * directory is removed after it, whatever it found, and one still held then is removed by the next
   * check. A failure stops the start with the copy kept, for what it was (classify): a full disk, a
   * held file, storage that cannot be read, a web view that cannot run the database; anything else is
   * a broken build.
   */
  const controlCheck = async (copyId: string | null): Promise<void> => {
    try {
      await removeControl(root, { sleep: deps.sleep });
    } catch (error) {
      throw new CopyStop(error instanceof CopyBusyError ? "busy" : "storage-unavailable", failureOf(error, "delete"), copyId, "kept", { cause: error });
    }
    try {
      await deps.control(withMigrations({}));
    } catch (error) {
      const failure = failureOf(error, "control");
      throw new CopyStop(stopFor(classify(failure, { creating: true, estimateLow: await lowStorage() })), failure, copyId, "kept", { cause: error });
    } finally {
      await removeControl(root, { sleep: deps.sleep }).catch(() => {});
    }
  };

  const rebuild = async (kind: RebuildKind, copyId: string | null, met: CopyFailure | null): Promise<OpenedCopy<C>> => {
    if (kind !== "member" && deps.log.read().rebuilds.length >= MAX_AUTO_REBUILDS_24H) throw new CopyStop("limit", met, copyId, "kept");
    deps.onStage({ replacing: kind });
    // The clock is only read between the steps: a step that fails stops the start as it always did, and no time is reported.
    const began = deps.now();
    await controlCheck(copyId);
    const checked = deps.now();
    // Counted before the deletion starts, so a rebuild cut short still counts.
    deps.log.recordRebuild();
    await remove(copyId);
    const removed = deps.now();
    const made = await create("removed");
    return { ...made, repaired: kind, rebuildMs: { control: checked - began, remove: removed - checked, create: deps.now() - removed } };
  };

  const openSealed = async (seal: Seal): Promise<OpenedCopy<C>> => {
    for (let attempt = 0; ; attempt++) {
      try {
        const opened = await deps.open(withMigrations({ mode: "open" as const, store: "opfs" as const }), deps.onStage);
        deps.log.keepMarksFor(seal.copyId);
        return { ...opened, store: "opfs", seal };
      } catch (error) {
        const failure = failureOf(error, "open");
        const outcome = classify(failure, { creating: false, estimateLow: await lowStorage() });
        if (outcome === "busy") {
          const delay = BUSY_RETRY_DELAYS_MS[attempt];
          if (delay === undefined) throw new CopyStop("busy", failure, seal.copyId, "kept", { cause: error });
          await deps.sleep(delay);
          continue;
        }
        if (outcome === "incompatible" || outcome === "damaged" || outcome === "cannot-upgrade") return rebuild(outcome, seal.copyId, failure);
        throw new CopyStop(stopFor(outcome), failure, seal.copyId, "kept", { cause: error });
      }
    }
  };

  switch (state.state) {
    case "sealed": {
      const { seal } = state;
      // Another account's copy, or none's, before anything else: not opened, not repaired, not deleted.
      if (seal.account !== deps.account) throw new CopyStop("foreign", null, null, "kept");
      if (log.repair?.copyId === seal.copyId) {
        deps.log.clearRepair();
        return rebuild("member", seal.copyId, null);
      }
      if (log.damaged?.copyId === seal.copyId) return rebuild("damaged", seal.copyId, null);
      return openSealed(seal);
    }
    case "incomplete":
      await remove(null);
      return create("removed");
    case "incompatible": {
      // A seal of this format names its account even when this build cannot open the copy: another
      // account's, or none's, is refused as a sealed one is, before anything else (RV-P-1). Only
      // another format's seal, whose account cannot be read, is rebuilt whoever it was made for.
      if (state.reason !== "format" && state.account !== deps.account) throw new CopyStop("foreign", null, null, "kept");
      const copyId = state.copyId ?? null;
      if (copyId !== null && log.repair?.copyId === copyId) {
        deps.log.clearRepair();
        return rebuild("member", copyId, null);
      }
      return rebuild("incompatible", copyId, null);
    }
    case "none":
      return create("none");
  }
}
