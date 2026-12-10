/*
  What the desktop starts from (src/platform/start.ts runs the start itself): in the release build,
  the local copy as it is on this computer, with nobody signed in.
    - The database: the local copy (LOCAL_DATABASE_NAME), opened empty the first time. Its data
      arrives through the sync service, from the server (docs/2.0/SYNC.md).
    - Who is signed in: nobody. The session is the server's to give: phase 8 adds the sign-in and
      the session snapshot (docs/2.0/PLAN.md).
    - What the server says about itself: unknown until it has said (src/platform/server-facts.ts).
    - No hooks: nothing is set on the window for a script or a test to read.
  It reads nothing from the address or from the window (start-inputs.test.ts).

  The test flavor (vite.config.ts) swaps this module for src/testing/start-inputs.ts, which carries
  the demo database, the address parameters and the test hooks, so the release build holds none of
  them while the browser tests run the same start.
*/
import type { PGliteInterface } from "@electric-sql/pglite";
import type { Session } from "@/server/auth/permissions";
import type { Db } from "@/server/db/types";
import { LOCAL_DATABASE_NAME, openLocalDatabase } from "./local-db";
import type { ServerFacts } from "./server-facts";

export interface StartInputs {
  /** The database client, once its database is ready to answer. */
  openDatabase(): Promise<PGliteInterface>;
  /** Who is signed in, from the opened database; null for nobody. */
  session(db: Db): Promise<Session | null>;
  /** What the server has said about itself; null while unknown. */
  serverFacts(): ServerFacts | null;
  /** Told the client as soon as it is open. */
  opened?(client: PGliteInterface): void;
  /** Told the start's timings once the first page is rendered: fetched, opened and prepared, in ms. */
  started?(marks: Readonly<Record<string, number>>): void;
}

export const startInputs: StartInputs = {
  openDatabase: () => openLocalDatabase({ name: LOCAL_DATABASE_NAME, backend: "ahp" }),
  session: async () => null,
  serverFacts: () => null,
};
