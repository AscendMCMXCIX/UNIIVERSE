/*
  The desktop's start, the same in both flavors (vite.config.ts): open the local database and make
  it the app's, set who is signed in and what the server has said, then render the first page.
  What it starts from comes from src/platform/start-inputs.ts: in the release build, the local copy
  with nobody signed in. The test flavor swaps in src/testing/start-inputs.ts (the demo database,
  the address parameters and the test hooks), so the browser tests run this same sequence.
  It reads nothing from the address or from the window itself (start-inputs.test.ts).
*/
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { DesktopApp, prepareInitial } from "../router/app";
import { reportCaught } from "../router/boundaries";
import { setDbHandle } from "./db-client";
import { openDesktopDb } from "./db-create";
import DesktopRootLayout, { rootMetadata } from "./root-layout";
import { setServerFacts } from "./server-facts";
import { setDesktopSession } from "./session-state";
import { startInputs } from "./start-inputs";

export async function start(): Promise<void> {
  const begun = performance.now();
  /** Milliseconds from the start: the client open (with any image it fetched), the app's handle, the first page prepared. */
  const marks: Record<string, number> = {};
  const client = await startInputs.openDatabase();
  marks.fetched = performance.now() - begun;
  startInputs.opened?.(client);
  const handle = openDesktopDb(client, { description: "Local database" });
  setDbHandle(handle);
  const { db } = await handle;
  marks.opened = performance.now() - begun;

  setDesktopSession(await startInputs.session(db));
  const facts = startInputs.serverFacts();
  if (facts) setServerFacts(facts);

  const initial = await prepareInitial();
  marks.prepared = performance.now() - begun;
  // What a boundary catches is logged once, by reportCaught; React's defaults stay for the rest.
  createRoot(document.getElementById("app")!, { onCaughtError: reportCaught }).render(createElement(DesktopApp, { RootLayout: DesktopRootLayout, initial, rootMetadata }));
  startInputs.started?.(marks);
}

/** What the window shows when the start fails: the reason, in place of the page. */
export function showStartFailure(error: unknown): void {
  console.error("[desktop] start failed:", error);
  document.body.textContent = `UNIIVERSE could not start: ${error instanceof Error ? error.message : String(error)}`;
}
