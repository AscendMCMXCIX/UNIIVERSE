import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addressReads, valueImports } from "../../build/source-scan.ts";
import { loadDocument, toSignIn } from "./document";

/*
  Whole-document loads (document.ts; PLAN-phase8 8r, desktop-session §3.7): what must leave nothing
  of the page behind (a sign-in, a session that ended, a refresh that changed who is signed in) loads
  a new document in place of this one, through location.replace, so the page's history keeps no
  entry to go back to. A path goes through the web's own rule for where to return after signing in
  (src/lib/return-path.ts, safeReturnPath): a path that would leave the app loads "/". The sign-in is
  loaded with the page to return to (session-gate.ts, signInPath).
*/

/** The window's address as the stand-in gives it, and the documents it was asked to load. */
function addressAt(path: string) {
  const url = new URL(`tauri://localhost${path}`);
  const loaded: string[] = [];
  vi.stubGlobal("window", { location: { pathname: url.pathname, search: url.search, replace: (to: string) => void loaded.push(to) } });
  return loaded;
}

/** Whether a promise has settled after the tasks already queued have run. */
async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  promise.then(
    () => (done = true),
    () => (done = true),
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  return done;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("loading a document", () => {
  it("replaces the page with the path asked for, and never resolves: the page is going away", async () => {
    const loaded = addressAt("/team");
    const going = loadDocument("/players/abc/matches?season=16#game-3");
    expect(loaded).toEqual(["/players/abc/matches?season=16#game-3"]);
    expect(await settled(going)).toBe(false);
  });

  it("loads the start page for any path that would leave the app, as the web's sign-in does", () => {
    for (const path of ["https://evil.example/", "//evil.example", "/\\evil.example", "/\t/evil.example", "javascript:alert(1)", "team", ""]) {
      const loaded = addressAt("/team");
      void loadDocument(path);
      expect(loaded, JSON.stringify(path)).toEqual(["/"]);
    }
  });

  it("resolves a path's dot segments before loading it", () => {
    const loaded = addressAt("/team");
    void loadDocument("/overview/../team?x=1");
    expect(loaded).toEqual(["/team?x=1"]);
  });
});

describe("loading the sign-in", () => {
  it("returns to the page it was asked from, with its query", async () => {
    const loaded = addressAt("/players/abc?season=16");
    const going = toSignIn();
    expect(loaded).toEqual(["/login?next=%2Fplayers%2Fabc%3Fseason%3D16"]);
    expect(await settled(going)).toBe(false);
  });

  it("from the start page, asks for nothing to return to", () => {
    const loaded = addressAt("/");
    void toSignIn();
    expect(loaded).toEqual(["/login"]);
  });

  it("from the sign-in itself, keeps the page it already returns to, and never nests a sign-in in a sign-in", () => {
    const loaded = addressAt("/login?next=%2Fteam");
    void toSignIn();
    expect(loaded).toEqual(["/login?next=%2Fteam"]);
  });
});

describe("the module itself", () => {
  const source = readFileSync(new URL("./document.ts", import.meta.url), "utf8");

  it("loads only the web's rule for a path to return to and the gate's sign-in path", () => {
    expect(valueImports(source).sort()).toEqual(["./session-gate", "@/lib/return-path"]);
  });

  it("reads the address through the window, as the router does (it is the router's: start-inputs.test.ts)", () => {
    expect(addressReads(source).length).toBeGreaterThan(0);
  });
});
