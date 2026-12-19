/*
  The test flavor's start inputs (vite.config.ts: vite build --mode desktop-test, vite preview
  --mode desktop-test and the development server). The build swaps src/platform/start-inputs.ts for
  this module in that flavor only, so the browser tests and the test shell run the release build's
  own start (src/platform/start.ts) on these inputs, and the release build holds none of them:
    - the copy: the release build's local copy and its lifecycle (copy-lifecycle.ts), started
      from the web app's synthetic demo database, whose image (test-data/, served at
      /demo-db.tar.gz by build/demo-image.ts) is fetched only when a copy is made, in the test
      flavor's database worker (db.worker.ts here), which also applies the test migrations
      ?migrations= asks for (test-migrations.ts), to the copy and the control check alike.
      ?migrations=upto:<n> makes the copy an older release would have made: empty, as a release
      build makes one, at that release's schema (the image is this build's, whose ledger an older
      list would refuse).
      ?store=memory asks for the copy in memory instead (copy-store.ts decides), made from the
      image and prepared on this thread, as a web view without the private file system needs (the
      native check's test mode on WebKitGTK); ?migrations= does not apply to it;
      ?prototype=image or ?prototype=initdb asks for the memory-only prototype's copy instead
      (prototype-hook.ts and memory-prototype.ts, PLAN-phase8 8ac): in memory, made from the empty-schema image or by
      initdb, with PGlite's defaults or ?settings=lean (lever 1), filled with the synthetic data at
      production's volume that its driver hands the page (scripts/memory-prototype.mjs), and signed
      in as the member that data was served to;
    - the session status (8s): a stand-in shell's, live for the demo account, with the copy on the
      disk (copy "disk"), or in memory for ?store=memory and ?prototype=, and the check always answered. The
      encryption notice is taken as shown, so a start opens the copy at once, unless ?notice=show;
      sign-out does nothing here (the release build's start calls native's);
    - who is signed in: ?as=<username>, the local owner by default; ?as=member is the web demo's
      member (src/server/auth/demo-viewer.ts), read from the copy (the session hook);
    - what the server says: ?riot=on stands for a server that holds a Riot API key, and
      ?zone=<name> for one whose pages write dates in that time zone; both come with the status, and
      the start reads them as the server's own answer is (start-status.ts, readServerFacts), so a zone
      in no zone's shape is dropped;
    - the hooks that the browser tests, the native check and the performance checks read:
      __desktopPrototype (with ?prototype= only: the prototype's times, its feed, pulls and
      readings), __desktopDb (the database client, once open), __desktopBoot (once the first page is rendered:
      the start's timings, and its copy: existing, created, applied, checkMs, repaired and copyId,
      and after a replacement rebuildMs, how long its steps took: copy-lifecycle.ts, RebuildTimes),
      __desktopNavTimings and __desktopRouter (the router's timings and the mounted router, from the
      moment this module loads).

  A replacement's own imports are never swapped (build/platform-swap.ts), so this module imports no
  module the desktop replaces (build/config.test.ts).
*/
import { PGlite, type PGliteInterface } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { sessionFromUser } from "@/server/auth/session-record";
import type { Session } from "@/server/auth/permissions";
import { players, users } from "@/server/db/schema";
import type { Db } from "@/server/db/types";
import type { CopyMeta, OpenedDatabase } from "../platform/copy-lifecycle";
import { CopyOpenError, dbFailure, dbReady, type DbStage } from "../platform/db-messages";
import { NOTICE_KEY } from "../platform/web-folder";
import type * as Release from "../platform/start-inputs";
import type { StartInputs } from "../platform/start-inputs";
import { navTimings } from "../router/app";
import { prototypeHook, prototypeSettings, prototypeWay } from "./prototype-hook";
import { currentRouter } from "../router/context";
import type * as Self from "./start-inputs";
import { parseMigrations } from "./test-migrations";

const param = (name: string) => new URLSearchParams(window.location.search).get(name);

/** The test flavor's database worker: the release worker's body, with the test migrations. */
const startWorker = () => new Worker(new URL("./db.worker.ts", import.meta.url), { type: "module", name: "uniiverse-db" });

async function fetchSeed(): Promise<Blob> {
  const response = await fetch("/demo-db.tar.gz");
  if (!response.ok) throw new Error(`demo database not found (${response.status})`);
  return response.blob();
}

/**
 * The copy in memory (?store=memory), on this thread: PGlite's worker needs the Web Locks API, which
 * WebKitGTK lacks. Made from the image and prepared as a database being made (db-prepare.ts), its
 * failure reported as the worker reports one, for the lifecycle to classify.
 */
async function openMemory(meta: CopyMeta, onStage: (stage: DbStage) => void): Promise<OpenedDatabase<PGliteInterface>> {
  onStage("creating");
  let memory: PGlite | undefined;
  try {
    memory = new PGlite(meta.seed ? { loadDataDir: meta.seed } : {});
    const { prepareLocalDatabase } = await import("../platform/db-prepare");
    return { client: memory, report: dbReady("create", await prepareLocalDatabase(memory, { sealed: false })) };
  } catch (error) {
    await memory?.close().catch(() => {});
    throw new CopyOpenError(dbFailure(error, "create"));
  }
}

/** The memory-only prototype of this page, once its start has asked for its copy (?prototype=). */
let prototype: ReturnType<typeof prototypeHook> | null = null;

/** The prototype's copy: in memory, made and filled once its driver has handed the page the data (memory-prototype.ts). */
async function openPrototypeMemory(_meta: CopyMeta, onStage: (stage: DbStage) => void): Promise<OpenedDatabase<PGliteInterface>> {
  onStage("creating");
  try {
    const opened = await prototype!.open();
    return { client: opened.client, report: dbReady("create", { applied: opened.applied, checkMs: opened.checkMs }) };
  } catch (error) {
    throw new CopyOpenError(dbFailure(error, "create"));
  }
}

/** As the member the prototype's data was served to (scripts/make-scale-data.ts): the account linked to the demo's member player. */
async function prototypeMember(db: Db): Promise<Session | null> {
  const { DEMO_MEMBER_PLAYER } = await import("@/server/auth/demo-viewer");
  const [player] = await db.select({ id: players.id }).from(players).where(eq(players.displayName, DEMO_MEMBER_PLAYER)).limit(1);
  const [user] = player ? await db.select({ id: users.id, username: users.username }).from(users).where(eq(users.playerId, player.id)).limit(1) : [];
  return player && user
    ? { userId: user.id, role: "player", label: DEMO_MEMBER_PLAYER, playerId: player.id, username: user.username, hasPassword: true, mustChangePassword: false, setupComplete: true, avatarVersion: null, teamMember: true, admin: false }
    : null;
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

/*
  The stand-in status (8s): a live record for one demo account, whatever ?as= asks, so the demo
  copy's seal names the same account at every start; checked at once, as a server that answers
  would. Its copy mode is the disk, as native's is on a PC whose drive is confirmed encrypted, and
  memory with ?store=memory or ?prototype=, whose copies are in memory. The session the pages see is ?as='s (session below), once the copy is
  open. ?zone= and ?riot=on stand for the server's facts, read as the server's own are.
*/
export const DEMO_ACCOUNT = "00000000-0000-4000-8000-00000000de30";
const DEMO_SNAPSHOT: Session = { userId: DEMO_ACCOUNT, role: "owner", label: "Demo", playerId: null, username: null, hasPassword: true, mustChangePassword: false, setupComplete: true };

/** The facts the stand-in server gives: none unless ?riot=on or ?zone= asks. */
function demoFacts(): Record<string, unknown> | undefined {
  const riot = param("riot") === "on";
  const zone = param("zone");
  if (!riot && zone === null) return undefined;
  return { riotConfigured: riot, publicRiotData: false, ...(zone === null ? {} : { timeZone: zone }) };
}

export const startInputs: StartInputs = {
  copy() {
    const way = prototypeWay(param("prototype"));
    if (way) {
      prototype = prototypeHook(way, prototypeSettings(param("settings")));
      (window as unknown as { __desktopPrototype: unknown }).__desktopPrototype = prototype.hook;
      return { release: false, startWorker, store: "memory" as const, openMemory: openPrototypeMemory };
    }
    const migrations = parseMigrations(param("migrations"));
    // An older release's copy (upto) is made empty: the image holds every migration of this build.
    const image = migrations?.upto === undefined ? { image: fetchSeed } : {};
    return { release: false, startWorker, ...image, ...(migrations ? { migrations } : {}), ...(param("store") === "memory" ? { store: "memory" as const } : {}), openMemory };
  },

  async sessionStatus({ refresh }) {
    // In memory for ?store=memory and for the memory-only prototype (?prototype=), whose copy is in memory.
    const memory = param("store") === "memory" || prototypeWay(param("prototype")) !== null;
    // The encryption notice (row 13) was shown in this web folder, as on a PC the member uses
    // already: the browser tests start from fresh profiles. ?notice=show leaves it to be shown.
    // Memory shows no notice and keeps nothing in the folder, so nothing is written for it.
    if (!memory && param("notice") !== "show") localStorage.setItem(NOTICE_KEY, "shown");
    const facts = demoFacts();
    const now = Date.now();
    return {
      server: "",
      updates: false,
      state: "live",
      userId: DEMO_ACCOUNT,
      signedInAt: now,
      expiresAt: now + 30 * 24 * 60 * 60 * 1000,
      snapshot: DEMO_SNAPSHOT,
      ...(facts ? { facts } : {}),
      copy: memory ? "memory" : "disk",
      ...(refresh ? { refreshed: true } : {}),
    };
  },

  // Nothing to forget: the stand-in status keeps its record.
  signOut: async () => ({ restarting: false }),

  async session(db) {
    if (prototype) return prototypeMember(db);
    const as = param("as") ?? "local-owner";
    if (as === "member") return demoMember(db);
    const { findUserByUsername, getUser } = await import("@/server/repositories/users");
    const row = await findUserByUsername(db, as);
    const user = row ? await getUser(db, row.id) : null;
    return user && user.isActive ? sessionFromUser(user) : null;
  },

  opened(client) {
    (window as unknown as { __desktopDb: unknown }).__desktopDb = client;
  },

  started({ marks, copy }) {
    prototype?.rendered();
    // existing: whether the copy on disk was there before this start (1) or made by it (0); unset in memory.
    // rebuildMs: only after a replacement.
    const { store, created, applied, checkMs, repaired, copyId, rebuildMs } = copy;
    (window as unknown as { __desktopBoot: unknown }).__desktopBoot = { ...(store === "opfs" ? { existing: created ? 0 : 1 } : {}), ...marks, store, created, applied, checkMs, repaired: repaired ?? null, copyId: copyId ?? null, ...(rebuildMs ? { rebuildMs } : {}) };
  },
};

(window as unknown as { __desktopNavTimings: typeof navTimings }).__desktopNavTimings = navTimings;
Object.defineProperty(window, "__desktopRouter", { get: () => currentRouter() ?? undefined, configurable: true });

/** The same exports as the release inputs it replaces, checked when the desktop is type-checked. */
type Provides<T extends typeof Release> = T;
export type ProvidesReleaseExports = Provides<typeof Self>;
