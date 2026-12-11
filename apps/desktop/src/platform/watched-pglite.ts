/*
  The runtime watch, in the database worker: errors the database meets once the app runs, reported to
  the window (db-messages.ts, uniiverse:db-runtime), since PGlite's worker passes the window only an
  error's message (0.6.1), and the window must tell damage from a full disk from a crash:
    - disk-full: 53100, the hint "Check free disk space.", or "File too large" in the message (a full
      private file system reaches Postgres as EFBIG, "could not extend file");
    - damaged: XX001, XX002, 58P01 or 58030 (a bad page or index, a file gone, an I/O error);
    - crashed: an error that is not the database's (a WebAssembly abort, a TypeError).
  A full disk is looked for first, so it is never taken for damage, which would rebuild the copy: a
  full disk never deletes anything. Every other database error (a unique violation, a missing table,
  a write the read-only session refuses) is its caller's, as before.

  It overrides PGlite's two throwing paths, execProtocol and execProtocolStream: every query, exec
  and transaction goes through the second (BasePGlite), and the window's calls through the worker
  reach both. Silent until it is armed (after the start's own checks), it always rethrows the original
  error, and never deletes anything.
*/
import { messages, PGlite } from "@electric-sql/pglite";
import type { DbRuntime, DbRuntimeKind } from "./db-messages";

const DAMAGE = new Set(["XX001", "XX002", "58P01", "58030"]);

/** What a runtime error means for the copy, or null when it is the caller's alone. */
export function runtimeKind(error: unknown): DbRuntimeKind | null {
  if (!(error instanceof messages.DatabaseError)) return "crashed";
  if (error.code === "53100" || error.hint === "Check free disk space." || error.message.includes("File too large")) return "disk-full";
  if (error.code !== undefined && DAMAGE.has(error.code)) return "damaged";
  return null;
}

type Report = (message: DbRuntime) => void;

/** What the watch needs of its base: PGlite's two throwing paths. */
interface Throwing {
  execProtocol(...args: never[]): Promise<unknown>;
  execProtocolStream(...args: never[]): Promise<unknown>;
}

// A mixin's base must be constructible with any arguments (TypeScript's rule for mixins).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Base = abstract new (...args: any[]) => Throwing;

/** Adds the runtime watch to a PGlite class (a stand-in one in the unit tests). */
export function watched<B extends Base>(base: B) {
  abstract class Watched extends base {
    #report: Report | null = null;

    /** From now on, errors that matter are reported; the reporter says each kind once (reportOnce). */
    armRuntimeWatch(report: Report): void {
      this.#report = report;
    }

    #seen(error: unknown): void {
      const kind = this.#report ? runtimeKind(error) : null;
      if (!kind || !this.#report) return;
      const code = error instanceof messages.DatabaseError ? error.code : undefined;
      const name = error instanceof messages.DatabaseError ? "DatabaseError" : typeof (error as { name?: unknown } | null)?.name === "string" ? (error as { name: string }).name : undefined;
      this.#report({ type: "uniiverse:db-runtime", kind, ...(code ? { code } : {}), ...(name ? { name } : {}) });
    }

    override async execProtocol(...args: never[]): Promise<Awaited<ReturnType<Throwing["execProtocol"]>>> {
      try {
        return await super.execProtocol(...args);
      } catch (error) {
        this.#seen(error);
        throw error;
      }
    }

    override async execProtocolStream(...args: never[]): Promise<Awaited<ReturnType<Throwing["execProtocolStream"]>>> {
      try {
        return await super.execProtocolStream(...args);
      } catch (error) {
        this.#seen(error);
        throw error;
      }
    }
  }
  return Watched;
}

/** PGlite with the runtime watch: the copy's database in the worker (db-worker-body.ts). */
export class WatchedPGlite extends watched(PGlite) {}
