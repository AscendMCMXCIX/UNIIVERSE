/*
  What the desktop starts from (src/platform/start.ts runs the start itself): in the release build,
  native's session status and the local copy as it is on this computer.
    - Who is signed in (8s): native's session status (native.ts, session_status), read once, then
      asked again with the check (`refresh`, ADR 0022 decision 1) when the record is live. The start
      reads it strictly (start-status.ts) and decides from it (start-decision.ts, K1); the snapshot
      it brings is the session the app's pages see, and its facts the server's (server-facts.ts).
    - Sign out on this PC: native's sign_out, which forgets the session on this PC before anything
      touches the network.
    - The copy: on disk when the status says "disk", else in memory (copy-store.ts; K17), opened by
      its lifecycle (copy-lifecycle.ts) in the release build's database worker (db.worker.ts: this
      build's migrations alone). A sealed copy is checked and brought up to this version; without
      one, an empty copy is made at this version's schema, and one that cannot be opened is rebuilt
      or stops the start with its reason. Its data arrives through the sync service, from the
      server (docs/2.0/SYNC.md).
    - No hooks: nothing is set on the window for a script or a test to read.
  It reads nothing from the address or from the window (start-inputs.test.ts). Its imports are the
  copy's types and ./native, the shell's commands, for the status and the sign-out (8s).

  The test flavor (vite.config.ts) swaps this module for src/testing/start-inputs.ts, which carries
  a stand-in status for the demo account, the demo image, its own database worker (with the test
  migrations), the memory store, the address parameters and the test hooks, so the release build
  holds none of them while the browser tests run the same start.
*/
import type { PGliteInterface } from "@electric-sql/pglite";
import type { Session } from "@/server/auth/permissions";
import type { Db } from "@/server/db/types";
import type { RebuildKind, RebuildTimes } from "./copy-lifecycle";
import type { CopyStore } from "./copy-store";
import type { CopyInputs } from "./copy-window";
import { sessionStatus, signOut } from "./native";

/** What a start that rendered its first page tells the inputs. */
export interface StartReport {
  /** Milliseconds from the start: fetched (the copy open, with any image it fetched), opened (the app's handle), prepared (the first page). */
  marks: Readonly<Record<string, number>>;
  /** The copy the app runs on. */
  copy: {
    store: CopyStore;
    /** Made at this start (a first start, a rebuild, an unfinished copy finished, or memory). */
    created: boolean;
    /** The migrations applied at this start. */
    applied: readonly string[];
    /** How long the opening check took (ms). */
    checkMs: number;
    /** The copy on disk's id (its seal). */
    copyId?: string;
    /** Why this start replaced the copy, when it did. */
    repaired?: RebuildKind;
    /** How long the replacement's steps took, when this start replaced the copy: for the test flavor's boot record alone. */
    rebuildMs?: RebuildTimes;
  };
}

export interface StartInputs {
  /** The copy's inputs: this flavor's worker, and in test builds its image, migrations and store. */
  copy(): CopyInputs;
  /** Native's session status (native.ts, SessionStatus), as it came: start-status.ts reads it. With `refresh`, the check. */
  sessionStatus(options: { refresh: boolean }): Promise<unknown>;
  /** Sign out on this PC: native's sign_out, before anything touches the network. */
  signOut(): Promise<{ restarting: boolean }>;
  /** Test builds: the session the app's pages see once the copy is open, in place of the status's snapshot. */
  session?(db: Db): Promise<Session | null>;
  /** Told the client as soon as it is open. */
  opened?(client: PGliteInterface): void;
  /** Told the start's timings and its copy once the first page is rendered. */
  started?(report: StartReport): void;
}

/** The release build's database worker. */
const startWorker = () => new Worker(new URL("./db.worker.ts", import.meta.url), { type: "module", name: "uniiverse-db" });

export const startInputs: StartInputs = {
  copy: () => ({ release: true, startWorker }),
  sessionStatus: (options) => sessionStatus(options),
  signOut: async () => ({ restarting: (await signOut()).restarting === true }),
};
