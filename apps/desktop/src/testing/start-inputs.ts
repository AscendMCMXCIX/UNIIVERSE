/*
  The test flavor's start inputs (vite.config.ts: vite build --mode desktop-test, vite preview
  --mode desktop-test and the development server). The build swaps src/platform/start-inputs.ts for
  this module in that flavor only, so the browser tests and the test shell run the release build's
  own start (src/platform/start.ts) on these inputs, and the release build holds none of them:
    - the database: the web app's synthetic demo database, from its image (test-data/, served at
      /demo-db.tar.gz by build/demo-image.ts), copied into the origin-private file system on the
      first start and opened on the next, in the test flavor's database worker (db.worker.ts here),
      which also applies the test migrations ?migrations= asks for (test-migrations.ts).
      ?store=memory keeps the copy in memory instead (prepared on this thread);
    - who is signed in: ?as=<username>, the local owner by default; ?as=member is the web demo's
      member (src/server/auth/demo-viewer.ts);
    - what the server says: ?riot=on stands for a server that holds a Riot API key, and
      ?zone=<name> for one whose pages write dates in that time zone; both are read as the server's
      own answer is (readServerFacts), so a zone in no zone's shape is dropped;
    - the hooks that the browser tests, the native check and the performance checks read:
      __desktopDb (the database client, once open), __desktopBoot (the start's timings, once the
      first page is rendered), __desktopNavTimings and __desktopRouter (the router's timings and the
      mounted router, from the moment this module loads).

  A replacement's own imports are never swapped (build/platform-swap.ts), so this module imports no
  module the desktop replaces (build/config.test.ts).
*/
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { sessionFromUser } from "@/server/auth/session-record";
import type { Session } from "@/server/auth/permissions";
import { players } from "@/server/db/schema";
import type { Db } from "@/server/db/types";
import { copyOnDisk } from "../platform/copy-files";
import { openLocalDatabase } from "../platform/local-db";
import { readServerFacts } from "../platform/server-facts";
import type * as Release from "../platform/start-inputs";
import type { StartInputs } from "../platform/start-inputs";
import { navTimings } from "../router/app";
import { currentRouter } from "../router/context";
import type * as Self from "./start-inputs";
import { parseMigrations } from "./test-migrations";

const param = (name: string) => new URLSearchParams(window.location.search).get(name);

/** The test flavor's database worker: the release worker's body, with the test migrations. */
const startWorker = () => new Worker(new URL("./db.worker.ts", import.meta.url), { type: "module", name: "uniiverse-db" });

/** The test flavor's copy, never the release build's: a test build sharing a profile leaves the release copy alone. */
const TEST_COPY = "uniiverse-prototype-ahp";

/** Whether the on-disk copy was there before this start (1) or made from the image (0); unset for ?store=memory. */
let existing: number | undefined;

async function fetchSeed(): Promise<Blob> {
  const response = await fetch("/demo-db.tar.gz");
  if (!response.ok) throw new Error(`demo database not found (${response.status})`);
  return response.blob();
}

/** As the web demo's "member" viewer: a Standard Player whose profile is the demo's ADC, on the local owner's account row. */
async function demoMember(db: Db): Promise<Session | null> {
  const [{ findUserByUsername }, { DEMO_MEMBER_PLAYER }] = await Promise.all([import("@/server/repositories/users"), import("@/server/auth/demo-viewer")]);
  const owner = await findUserByUsername(db, "local-owner");
  const [player] = await db.select({ id: players.id }).from(players).where(eq(players.displayName, DEMO_MEMBER_PLAYER)).limit(1);
  return owner && player
    ? { userId: owner.id, role: "player", label: DEMO_MEMBER_PLAYER, playerId: player.id, username: owner.username, hasPassword: true, mustChangePassword: false, setupComplete: true, avatarVersion: null, teamMember: true, admin: false }
    : null;
}

export const startInputs: StartInputs = {
  async openDatabase() {
    if (param("store") === "memory") {
      const memory = new PGlite({ loadDataDir: await fetchSeed() });
      await (await import("../platform/db-prepare")).prepareLocalDatabase(memory);
      return memory;
    }
    const migrations = parseMigrations(param("migrations"));
    const exists = await copyOnDisk(await navigator.storage.getDirectory(), TEST_COPY);
    existing = exists ? 1 : 0;
    return openLocalDatabase(startWorker, { mode: exists ? "open" : "create", name: TEST_COPY, ...(exists ? {} : { seed: await fetchSeed() }), ...(migrations ? { migrations } : {}) });
  },

  async session(db) {
    const as = param("as") ?? "local-owner";
    if (as === "member") return demoMember(db);
    const { findUserByUsername, getUser } = await import("@/server/repositories/users");
    const row = await findUserByUsername(db, as);
    const user = row ? await getUser(db, row.id) : null;
    return user && user.isActive ? sessionFromUser(user) : null;
  },

  // The prototype has no server; ?riot=on stands for one that holds a Riot API key, and ?zone= for
  // the time zone its pages use. Neither: the server has not said.
  serverFacts() {
    const riot = param("riot") === "on";
    const zone = param("zone");
    if (!riot && zone === null) return null;
    return readServerFacts({ riotConfigured: riot, publicRiotData: false, ...(zone === null ? {} : { timeZone: zone }) });
  },

  opened(client) {
    (window as unknown as { __desktopDb: unknown }).__desktopDb = client;
  },

  started(marks) {
    (window as unknown as { __desktopBoot: unknown }).__desktopBoot = existing === undefined ? { ...marks } : { existing, ...marks };
  },
};

(window as unknown as { __desktopNavTimings: typeof navTimings }).__desktopNavTimings = navTimings;
Object.defineProperty(window, "__desktopRouter", { get: () => currentRouter() ?? undefined, configurable: true });

/** The same exports as the release inputs it replaces, checked when the desktop is type-checked. */
type Provides<T extends typeof Release> = T;
export type ProvidesReleaseExports = Provides<typeof Self>;
