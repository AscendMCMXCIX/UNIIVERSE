import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { collectorGate, collectionVariableOn, GLOBAL_BUILDS_REGISTERED, globalBuildsCollection, ingestionGate } from "./switch";

/*
  The global builds' switches (docs/GLOBAL_BUILDS.md, "Switches"): all three required, none on in this
  build. The collector names every reason it is off; the app's ingestion gate opens only with the
  code switch on and never on the in-memory demo; /api/health's flag follows it.
*/

const ALL = { GLOBAL_BUILDS_COLLECTION: "on", RIOT_API_KEY: "RGAPI-test", APP_URL: "https://example.test", CRON_SECRET: "secret" } as unknown as NodeJS.ProcessEnv;

describe("the global builds' switches", () => {
  it("are off in this build: the code switch is false until the owner's enabling pull request", () => {
    expect(GLOBAL_BUILDS_REGISTERED).toBe(false);
    expect(collectorGate(ALL)).toEqual({ on: false, off: ["not-registered"] });
    expect(ingestionGate({} as NodeJS.ProcessEnv)).toEqual({ open: false, off: ["not-registered"] });
    expect(globalBuildsCollection(ALL)).toBe("off");
  });

  it("need every switch on the runner, and name every one that is missing", () => {
    expect(collectorGate(ALL, true)).toEqual({ on: true, off: [] });
    expect(collectorGate({} as NodeJS.ProcessEnv, false)).toEqual({ on: false, off: ["not-registered", "switch-off", "no-key", "no-app-url", "no-cron-secret"] });
    expect(collectorGate({ ...ALL, GLOBAL_BUILDS_COLLECTION: "ON" }, true).off).toEqual(["switch-off"]);
    expect(collectorGate({ ...ALL, GLOBAL_BUILDS_COLLECTION: "true" }, true).off).toEqual(["switch-off"]);
    expect(collectorGate({ ...ALL, RIOT_API_KEY: "" }, true).off).toEqual(["no-key"]);
    expect(collectionVariableOn({ GLOBAL_BUILDS_COLLECTION: "on" } as unknown as NodeJS.ProcessEnv)).toBe(true);
  });

  it("never take writes on the in-memory demo, and say 'on' to /api/health only when writes are taken", () => {
    expect(ingestionGate({} as NodeJS.ProcessEnv, true)).toEqual({ open: true, off: [] });
    expect(ingestionGate({ UNIIVERSE_DB_MODE: "memory" } as unknown as NodeJS.ProcessEnv, true)).toEqual({ open: false, off: ["demo"] });
    expect(globalBuildsCollection({} as NodeJS.ProcessEnv, true)).toBe("on");
    expect(globalBuildsCollection({ UNIIVERSE_DB_MODE: "memory" } as unknown as NodeJS.ProcessEnv, true)).toBe("off");
  });

  it("are documented as the design says", () => {
    const doc = readFileSync(path.join(__dirname, "../../../docs/GLOBAL_BUILDS.md"), "utf8");
    expect(doc).toContain("GLOBAL_BUILDS_REGISTERED = false");
    expect(doc).toContain("GLOBAL_BUILDS_COLLECTION=on");
  });

  it("can go on only in the same change that puts the privacy row live, and the key stays with main", () => {
    // The owner's condition of 1 Dec 2026: collection stays off until Riot compliance, the privacy approval
    // and the key are all done. The code switch and the notice's services sentence (docs/PRIVACY.md,
    // "Prepared, not active: global builds") must change together, so the switch cannot go on while the
    // notice still says nothing is collected, nor the sentence go live while nothing is.
    const root = path.join(__dirname, "../../..");
    const notice = readFileSync(path.join(root, "src/app/privacy/page.tsx"), "utf8");
    // No apostrophe in the needle: the page writes them as &apos; (react/no-unescaped-entities).
    expect(notice.includes("daily sample of ranked players")).toBe(GLOBAL_BUILDS_REGISTERED);
    // The audit of 1 Dec 2026: an ordinary repository secret reaches workflows on every branch. The job runs
    // only from main and inside the "global-builds" environment, which holds the key and only main may use.
    const workflow = readFileSync(path.join(root, ".github/workflows/global-builds.yml"), "utf8");
    expect(workflow).toContain("if: ${{ vars.GLOBAL_BUILDS_COLLECTION == 'on' && github.ref == 'refs/heads/main' }}");
    expect(workflow).toMatch(/^    environment: global-builds$/m);
    expect(workflow).toContain("RIOT_API_KEY: ${{ secrets.RIOT_API_KEY }}");
  });
});
