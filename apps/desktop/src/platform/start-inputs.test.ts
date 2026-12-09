import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/server/db/types";
import { pageReads, valueImports } from "../../build/source-scan.ts";

/*
  The release build's start inputs (start-inputs.ts), which src/platform/start.ts runs on: the local
  copy, opened empty, with nobody signed in and nothing known of the server. The test flavor swaps
  them for src/testing/start-inputs.ts (vite.config.ts), so the release build holds no demo
  database, no address parameter and no test hook. The release flavor itself is tested in
  e2e/release.spec.ts.
*/

const client = { kind: "the local copy's client" };
vi.mock(import("./local-db"), async (importOriginal) => ({ ...(await importOriginal()), openLocalDatabase: vi.fn(async () => client as never) }));

const { openLocalDatabase } = await import("./local-db");
const { startInputs } = await import("./start-inputs");

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");

describe("the release build's start inputs", () => {
  beforeEach(() => vi.mocked(openLocalDatabase).mockClear());

  it("open the local copy, uniiverse, on disk (ahp), with no image to start from", async () => {
    expect(await startInputs.openDatabase()).toBe(client);
    expect(vi.mocked(openLocalDatabase).mock.calls).toStrictEqual([[{ name: "uniiverse", backend: "ahp" }]]);
  });

  it("sign nobody in", async () => {
    expect(await startInputs.session({} as Db)).toBeNull();
  });

  it("know nothing the server has said", () => {
    expect(startInputs.serverFacts()).toBeNull();
  });

  it("set no hook: neither opened nor started is there", () => {
    expect(Object.keys(startInputs).sort()).toEqual(["openDatabase", "serverFacts", "session"]);
  });
});

describe("the start's own source", () => {
  it.each(["start.ts", "start-inputs.ts"])("%s reads nothing from the address or the window, and names no test hook", (file) => {
    expect(pageReads(read(file))).toEqual([]);
  });

  it("the release inputs import only ./local-db: not PGlite on this thread, not db-prepare", () => {
    const loaded = valueImports(read("start-inputs.ts"));
    expect(loaded).toEqual(["./local-db"]);
  });

  it("the start takes its inputs from ./start-inputs, the module the test flavor swaps", () => {
    expect(valueImports(read("start.ts"))).toContain("./start-inputs");
  });
});
