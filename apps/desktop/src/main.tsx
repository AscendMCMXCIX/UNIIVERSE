import "./platform/globals";
import "./styles.css";
import { createRoot } from "react-dom/client";
import { PGlite, type PGliteInterface } from "@electric-sql/pglite";
import { openDesktopDb } from "./platform/db-create";
import { localDatabaseExists, openLocalDatabase } from "./platform/local-db";
import { setDbHandle } from "./platform/db-client";
import { setDesktopSession } from "./platform/session-state";
import { setServerFacts } from "./platform/server-facts";
import { sessionFromUser } from "@/server/auth/session-record";
import DesktopRootLayout, { rootMetadata } from "./platform/root-layout";
import { DesktopApp, prepareInitial } from "./router/app";

/*
  Feasibility prototype P1 (docs/2.0/PLAN.md): the web app's pages rendered by the desktop renderer
  from a local PGlite database. The data here is the web app's own synthetic demo database
  (apps/desktop/scripts/make-demo-db.ts), loaded from a file served beside the app; the real client
  fills its database through the sync service and signs in through the server.
*/
async function start(): Promise<void> {
  const started = performance.now();
  const marks: Record<string, number> = {};
  const fetchSeed = async () => {
    const response = await fetch("/demo-db.tar.gz");
    if (!response.ok) throw new Error(`demo database not found (${response.status})`);
    return response.blob();
  };
  // P2: the database in its worker, on disk (OPFS); ?store=memory keeps P1's in-memory copy.
  const store = new URLSearchParams(window.location.search).get("store") ?? "opfs";
  let client: PGliteInterface;
  if (store === "memory") {
    const memory = new PGlite({ loadDataDir: await fetchSeed() });
    await (await import("./platform/db-prepare")).prepareLocalDatabase(memory);
    client = memory;
  } else {
    const backend = store === "mirror" ? "mirror" : "ahp";
    const name = `uniiverse-prototype-${backend}`;
    const exists = await localDatabaseExists(name);
    marks.existing = exists ? 1 : 0;
    client = await openLocalDatabase({ name, backend, seed: exists ? undefined : await fetchSeed() });
  }
  marks.fetched = performance.now() - started;
  (window as unknown as { __desktopDb: PGliteInterface }).__desktopDb = client;
  const handle = openDesktopDb(client, { description: "Local database (prototype: synthetic demo data)" });
  setDbHandle(handle);
  const { db } = await handle;
  marks.opened = performance.now() - started;

  const { findUserByUsername, getUser } = await import("@/server/repositories/users");
  const as = new URLSearchParams(window.location.search).get("as") ?? "local-owner";
  if (as === "member") {
    // As the web demo's "member" viewer (src/server/auth/demo-viewer.ts): a Standard Player whose
    // profile is the demo's ADC, on the local owner's account row.
    const [{ DEMO_MEMBER_PLAYER }, { players }, { eq }] = await Promise.all([import("@/server/auth/demo-viewer"), import("@/server/db/schema"), import("drizzle-orm")]);
    const owner = await findUserByUsername(db, "local-owner");
    const [player] = await db.select({ id: players.id }).from(players).where(eq(players.displayName, DEMO_MEMBER_PLAYER)).limit(1);
    setDesktopSession(owner && player ? { userId: owner.id, role: "player", label: DEMO_MEMBER_PLAYER, playerId: player.id, username: owner.username, hasPassword: true, mustChangePassword: false, setupComplete: true, avatarVersion: null, teamMember: true, admin: false } : null);
  } else {
    const row = await findUserByUsername(db, as);
    const user = row ? await getUser(db, row.id) : null;
    setDesktopSession(user && user.isActive ? sessionFromUser(user) : null);
  }

  // What the server would say about itself (server-facts.ts): unknown, so off, until it has said.
  // The prototype has no server; ?riot=on stands for one that holds a Riot API key.
  if (new URLSearchParams(window.location.search).get("riot") === "on") setServerFacts({ riotConfigured: true, publicRiotData: false });

  const initial = await prepareInitial();
  marks.prepared = performance.now() - started;
  createRoot(document.getElementById("app")!).render(<DesktopApp RootLayout={DesktopRootLayout} initial={initial} rootMetadata={rootMetadata} />);
  (window as unknown as { __desktopBoot: unknown }).__desktopBoot = marks;
}

start().catch((error: unknown) => {
  console.error("[desktop] start failed:", error);
  document.body.textContent = `UNIIVERSE could not start: ${error instanceof Error ? error.message : String(error)}`;
});
