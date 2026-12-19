import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEMO_MEMBER_PLAYER } from "@/server/auth/demo-viewer";
import * as schema from "@/server/db/schema";
import type { Db } from "@/server/db/types";
import { findUserByUsername } from "@/server/repositories/users";
import { prepareLocalDatabase } from "./db-prepare";
import { NOTICE_KEY } from "./web-folder";

/*
  The release start, run for real on a local copy that holds the accounts an address could name:
  start.ts on the release inputs (start-inputs.ts), with the real session state, server facts and
  database handle, on a stand-in shell whose status is a live record, checked, with no facts (8s).
  Whatever ?as=, ?store=, ?riot= or ?zone= say, the session is the status's alone, never one the
  address names, the server's facts stay unknown (so no time zone either) and the local copy on disk
  is what opens.

  e2e/release.spec.ts runs the built release flavor on a new copy, and a new copy is empty: an
  address naming an account would find none, so that check cannot tell a start that honours ?as=
  or ?riot= from one that ignores them (review R1, finding F1). Here the copy holds the accounts,
  and the page's address can be read as a module would read it: location, window.location,
  self.location, globalThis.location and document's. The control shows the check can see what it
  looks for: given the same copy and address, the test flavor's inputs (src/testing/start-inputs.ts),
  which do honour the address, sign an account in and set the facts.

  Stood in for: the copy's storage (an in-memory PGlite, readied as the database worker readies the
  local copy: db-prepare.ts, and reported ready as the worker reports it), the app's private file
  system that holds the copy's directory and its seal (the release start reads where the copy stands
  from them: copy-files.ts, currentCopy), localStorage (the recovery log), and the first page and its
  render, which are the router's (the browser tests run them). Which modules may read the address at
  all, and that only the start sets the session and the facts, are held by start-inputs.test.ts.
*/

const { copy } = vi.hoisted(() => ({ copy: { client: null as unknown } }));
vi.mock(import("./local-db"), async (importOriginal) => ({ ...(await importOriginal()), openLocalDatabase: vi.fn(async () => ({ client: copy.client, report: { type: "uniiverse:db-ready", mode: "open", applied: [], checkMs: 1 } }) as never) }));
vi.mock("../router/app", () => ({ navTimings: [], DesktopApp: function DesktopApp() {}, prepareInitial: async () => ({}) }));
vi.mock("./root-layout", () => ({ default: function RootLayout() {}, rootMetadata: async () => ({}) }));
vi.mock("react-dom/client", () => ({ createRoot: () => ({ render: () => {} }) }));

const { openLocalDatabase } = await import("./local-db");
const { start } = await import("./start");
const { desktopSession, getAuthState, getSession, setDesktopSession } = await import("./session-state");
const { serverFacts, setServerFacts } = await import("./server-facts");
const { riotKeyConfigured } = await import("./riot-configured");
const { publicRiotDataAllowed } = await import("./public-access");
const { timeZoneSetting } = await import("./time-zone-setting");

/** The accounts the copy holds, as the first sync would bring them: the owner, the demo's member (on its player profile) and another member. */
const ACCOUNTS = ["local-owner", "member", "teammate"] as const;
/** A test's time limit: the first ones load modules, which a slower machine (the Windows runner) takes longer over. */
const SLOW = 30_000;

/** Addresses a start could be given: each names an account the copy holds, a store and the server's facts. */
const ADDRESSES = ["/team?as=local-owner", "/team?as=member&store=memory&riot=on&zone=America/New_York", "/?as=teammate&store=mirror&riot=on", "/team?as=LOCAL-OWNER&riot=on", "/team?zone=Pacific/Kiritimati"];

/** The record's account: the status names it, and the copy's seal. */
const ACCOUNT = "1f2e3d4c-5b6a-4978-8a9b-0c1d2e3f4a5b";
/** The session the status brings: none of the accounts an address names. */
const SNAPSHOT = { userId: ACCOUNT, role: "player", label: "Status", playerId: null, username: null, hasPassword: true, mustChangePassword: false, setupComplete: true };

/** The copy's seal, as a release build writes it: the copy was made empty, at this build's schema, for the record's account. */
const SEAL = { format: 1, copyId: "the-copy", createdAt: "2026-12-10T12:00:00.000Z", createdBy: "empty", pgMajor: 19, app: "2.0.0-test", account: ACCOUNT };

/** The stand-in shell's status: a live record whose drive is confirmed (copy "disk"), checked when asked with refresh, and no facts. */
const status = (refresh: boolean) => ({ server: "https://server.invalid", updates: false, state: "live", userId: ACCOUNT, signedInAt: 1, expiresAt: 2, snapshot: SNAPSHOT, copy: "disk", ...(refresh ? { refreshed: true } : {}) });

/**
 * The app's private file system beside this copy: the copy's directory, uniiverse-copy, and its seal,
 * uniiverse-copy.json, so the release start finds the copy sealed and opens it. Records what the start
 * asks it for.
 */
const opfsRoot = {
  asked: [] as string[],
  async getDirectoryHandle(name: string) {
    opfsRoot.asked.push(`getDirectoryHandle ${name}`);
    if (name !== "uniiverse-copy") throw new DOMException(`${name} is not in the private file system`, "NotFoundError");
    return {};
  },
  async getFileHandle(name: string) {
    opfsRoot.asked.push(`getFileHandle ${name}`);
    if (name !== "uniiverse-copy.json") throw new DOMException(`${name} is not in the private file system`, "NotFoundError");
    return { getFile: async () => ({ text: async () => JSON.stringify(SEAL) }) };
  },
  async removeEntry(name: string) {
    opfsRoot.asked.push(`removeEntry ${name}`);
  },
};

/**
 * The page at an address, every way a module could read it there: location, window.location,
 * self.location, globalThis.location, history and document's address properties. Its navigator
 * holds the private file system above. The window and the document take listeners, as a page's do:
 * the start watches the session once the app is mounted (session-watch.ts, 8v).
 */
function openAt(address: string): void {
  const url = new URL(address, "https://tauri.localhost");
  const events = new EventTarget();
  const listeners = { addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events) };
  const document = { location: url, URL: url.href, documentURI: url.href, baseURI: url.href, referrer: "", visibilityState: "visible", ...listeners, getElementById: (id: string) => (id === "app" ? { id } : null), body: { textContent: "" } };
  const internals = {
    invoke: async (command: string, args: { refresh?: boolean }) => {
      if (command !== "session_status") throw `Command ${command} not allowed by ACL`;
      return status(args.refresh === true);
    },
  };
  const page = { location: url, history: { length: 1, state: null }, document, __TAURI_INTERNALS__: internals, ...listeners };
  vi.stubGlobal("location", url);
  vi.stubGlobal("history", page.history);
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", page);
  vi.stubGlobal("self", page);
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => opfsRoot, estimate: async () => ({}), persist: async () => false }, userAgent: "a web view" });
  vi.stubGlobal("Worker", class {});
  // The encryption notice was shown in this web folder already (row 13 would show it first).
  const items = new Map<string, string>([[NOTICE_KEY, "shown"]]);
  vi.stubGlobal("localStorage", { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value) });
}

let db: Db;

beforeAll(async () => {
  // The copy as the worker readies it (migrated, then read-only), with what a sync would have stored,
  // written as the sync writes (BEGIN READ WRITE).
  const client = new PGlite();
  await prepareLocalDatabase(client);
  await client.exec("BEGIN READ WRITE");
  await client.query("INSERT INTO teams (name) VALUES ('The team')");
  await client.query("INSERT INTO players (team_id, display_name) SELECT id, $1 FROM teams", [DEMO_MEMBER_PLAYER]);
  await client.query("INSERT INTO users (username, display_name, role, is_admin, setup_completed_at) VALUES ($1, 'Owner', 'owner', true, now())", [ACCOUNTS[0]]);
  await client.query("INSERT INTO users (username, display_name, role, player_id, setup_completed_at) SELECT $1, 'Member', 'player', id, now() FROM players", [ACCOUNTS[1]]);
  await client.query("INSERT INTO users (username, display_name, role, setup_completed_at) VALUES ($1, 'Teammate', 'player', now())", [ACCOUNTS[2]]);
  await client.exec("COMMIT");
  copy.client = client;
  db = drizzle(client as never, { schema }) as unknown as Db;
}, 120_000);
afterAll(async () => {
  await (copy.client as PGlite | null)?.close();
});

beforeEach(() => {
  setDesktopSession(null);
  setServerFacts(null);
  vi.mocked(openLocalDatabase).mockClear();
  opfsRoot.asked.length = 0;
});
afterEach(() => vi.unstubAllGlobals());

describe("the copy and the address the release start is given", () => {
  it("the copy holds every account the addresses name, each active", async () => {
    for (const username of ACCOUNTS) expect((await findUserByUsername(db, username))?.isActive, username).toBe(true);
  }, SLOW);

  it("the test flavor's inputs, which honour the address, sign an account in and set the server's facts there: the check below can see what it looks for", async () => {
    openAt("/team?as=member&store=memory&riot=on");
    const { startInputs: honouring } = await import("../testing/start-inputs");
    const factsAt = async () => ((await honouring.sessionStatus({ refresh: false })) as { facts?: unknown }).facts;
    expect(await honouring.session!(db)).toMatchObject({ role: "player", label: DEMO_MEMBER_PLAYER });
    expect(await factsAt()).toEqual({ riotConfigured: true, publicRiotData: false });
    openAt("/team?as=member&store=memory&riot=on&zone=America/New_York");
    expect(await factsAt()).toEqual({ riotConfigured: true, publicRiotData: false, timeZone: "America/New_York" });
    openAt("/team?zone=Pacific/Kiritimati");
    expect(await factsAt()).toEqual({ riotConfigured: false, publicRiotData: false, timeZone: "Pacific/Kiritimati" });
    openAt(`/team?as=${ACCOUNTS[2]}`);
    expect(await honouring.session!(db)).toMatchObject({ username: ACCOUNTS[2], role: "player" });
  }, SLOW);
});

describe("the release start, whatever the address says", () => {
  it.each(ADDRESSES)("%s: opens the local copy, signs in the status's session alone and knows nothing of the server", async (address) => {
    openAt(address);
    await start();

    // The local copy, read from its directory and its seal and opened as it is on disk in the release
    // build's worker (start-inputs.ts): no store, image or test migration the address names.
    // Twice: the start's own reading of the seal, for its decision (8s), then the copy's lifecycle's.
    expect(opfsRoot.asked).toEqual(["getDirectoryHandle uniiverse-copy", "getFileHandle uniiverse-copy.json", "getDirectoryHandle uniiverse-copy", "getFileHandle uniiverse-copy.json"]);
    expect(vi.mocked(openLocalDatabase).mock.calls).toStrictEqual([[expect.any(Function), { mode: "open", name: "uniiverse-copy" }, { onStage: expect.any(Function), onRuntime: expect.any(Function) }]]);
    expect(desktopSession()).toEqual(SNAPSHOT);
    expect(await getSession()).toEqual(SNAPSHOT);
    expect((await getAuthState(db)).session).toEqual(SNAPSHOT);
    expect(serverFacts()).toBeNull();
    expect(riotKeyConfigured()).toBe(false);
    expect(publicRiotDataAllowed()).toBe(false);
    expect(timeZoneSetting()).toBeUndefined();
  }, SLOW);
});
