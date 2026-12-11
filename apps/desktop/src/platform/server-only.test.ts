import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as webRegistry from "../../../../src/server/jobs/registry";
import * as webScheduler from "../../../../src/server/jobs/scheduler";
import * as webClient from "../../../../src/server/riot/api/client";
import * as webErrors from "../../../../src/server/riot/api/errors";
import * as webKey from "../../../../src/server/riot/api/key";
import * as webRouting from "../../../../src/server/riot/api/routing";
import { valueImports } from "../../build/source-scan.ts";
import * as jobs from "./jobs";
import * as riot from "./riot-client";
import { ServerOnlyError } from "./server-only";

/*
  The seams that leave server-only code out of the desktop (vite.config.ts, SWAPS): the Riot client
  (riot-client.ts, ADR 0007) and the jobs' index (jobs.ts). Each keeps every export of the web module
  it replaces, the same objects where the web's modules can be kept, and refuses the rest with
  ServerOnlyError. The desktop's type check holds the same of their types (ProvidesWebExports).
*/

const here = dirname(fileURLToPath(import.meta.url));

/** What a call that refuses throws. */
function refusal(run: () => unknown): ServerOnlyError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ServerOnlyError);
    return error as ServerOnlyError;
  }
  throw new Error("the call did not refuse");
}

/** The exports a seam answers itself: those that are not the web module's own objects. */
function ownAnswers(seam: Record<string, unknown>, web: Record<string, unknown>): string[] {
  return Object.keys(seam)
    .filter((name) => seam[name] !== web[name])
    .sort();
}

describe("ServerOnlyError", () => {
  it("says what is the server's, and the phase that brings the server's answer to the desktop, or none", () => {
    const later = new ServerOnlyError("the jobs run only on the server", 10);
    expect(later).toBeInstanceOf(Error);
    expect(later).toMatchObject({ name: "ServerOnlyError", what: "the jobs run only on the server", phase: 10, message: "Server only until phase 10: the jobs run only on the server." });
    const never = new ServerOnlyError("Riot's API is called only by the server", null);
    expect(never).toMatchObject({ name: "ServerOnlyError", phase: null, message: "Server only: Riot's API is called only by the server." });
  });
});

describe("the Riot client on the desktop (riot-client.ts)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("has every export of the web's client, and answers only the client's three itself", () => {
    expect(Object.keys(riot).sort()).toEqual(Object.keys(webClient).sort());
    expect(ownAnswers(riot, webClient)).toEqual(["RiotApiClient", "createRiotClient", "riotKeyTier"]);
  });

  it("keeps Riot's routing, its errors and the key's shape: the web's own modules, which the web's client re-exports", () => {
    const pure = { ...webRouting, ...webErrors, ...webKey } as Record<string, unknown>;
    // The client is those three modules and its own three exports, nothing else.
    expect(Object.keys(webClient).sort()).toEqual([...Object.keys(pure), "RiotApiClient", "createRiotClient", "riotKeyTier"].sort());
    for (const [name, value] of Object.entries(pure)) {
      expect((riot as Record<string, unknown>)[name], name).toBe(value);
      expect((webClient as Record<string, unknown>)[name], name).toBe(value);
    }
  });

  it("builds no client, even where the environment holds a key: the answer the web gives without one", () => {
    vi.stubEnv("RIOT_API_KEY", "RGAPI-00000000-0000-0000-0000-000000000000");
    expect(webClient.createRiotClient()).toBeInstanceOf(webClient.RiotApiClient);
    expect(riot.createRiotClient()).toBeNull();
    expect(riot.createRiotClient({ maxRetries: 0, deadline: Date.now() + 1000 })).toBeNull();
  });

  it("refuses to build a client or read a key's tier, for good: Riot is the server's alone", () => {
    const built = refusal(() => new riot.RiotApiClient({ apiKey: "RGAPI-00000000-0000-0000-0000-000000000000" }));
    expect(built.phase).toBeNull();
    expect(built.message).toBe("Server only: Riot's API is called only by the server, with the server's key.");
    expect(refusal(() => riot.riotKeyTier("20:1,100:120")).phase).toBeNull();
  });

  it("loads none of the client's code: it imports the client for its types alone", () => {
    const imports = valueImports(readFileSync(join(here, "riot-client.ts"), "utf8")).sort();
    expect(imports).toEqual(["../../../../src/server/riot/api/errors", "../../../../src/server/riot/api/key", "../../../../src/server/riot/api/routing", "./server-only"]);
  });

  it("keeps none of the client's calls: the modules it keeps send no key, name no API address and read no environment", () => {
    const riotApi = join(here, "..", "..", "..", "..", "src", "server", "riot", "api");
    const markers = ["X-Riot-Token", ".api.riotgames.com", "process.env"];
    // The client holds each, so a marker that changed its spelling there cannot pass here unseen.
    const client = readFileSync(join(riotApi, "client.ts"), "utf8");
    expect(markers.filter((marker) => !client.includes(marker))).toEqual([]);
    for (const kept of ["routing.ts", "errors.ts", "key.ts"]) {
      const text = readFileSync(join(riotApi, kept), "utf8");
      expect(markers.filter((marker) => text.includes(marker)), kept).toEqual([]);
    }
  });
});

describe("the jobs on the desktop (jobs.ts)", () => {
  const web = { ...webRegistry, ...webScheduler } as Record<string, unknown>;

  it("has every export of the web's index, its registry's and its scheduler's, and answers four itself", () => {
    expect(Object.keys(jobs).sort()).toEqual(Object.keys(web).sort());
    expect(ownAnswers(jobs, web)).toEqual(["getJob", "listJobs", "runJob", "runTick"]);
  });

  it("refuses to list, find or run a job, or run a tick, until the server's snapshot in phase 10", async () => {
    for (const error of [refusal(() => jobs.listJobs()), refusal(() => jobs.getJob("integrity"))]) {
      expect(error.phase).toBe(10);
      expect(error.message).toBe("Server only until phase 10: the jobs run only on the server; Admin → Data shows them from the server's snapshot.");
    }
    const db = {} as Parameters<typeof jobs.runJob>[0];
    await expect(jobs.runJob(db, "integrity", "test")).rejects.toMatchObject({ name: "ServerOnlyError", phase: 10 });
    await expect(jobs.runTick(db, "test")).rejects.toMatchObject({ name: "ServerOnlyError", phase: 10 });
  });

  it("loads no job: it imports the index for its types alone", () => {
    const imports = valueImports(readFileSync(join(here, "jobs.ts"), "utf8")).sort();
    expect(imports).toEqual(["../../../../src/server/jobs/registry", "../../../../src/server/jobs/scheduler", "./server-only"]);
  });
});
