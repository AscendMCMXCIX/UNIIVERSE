import { afterEach, describe, expect, it, vi } from "vitest";
import { CHANGE_LOG_RETENTION_DAYS } from "@/sync/protocol";
import { desktopServerFacts } from "./server-facts";

/*
  What the server tells an installed desktop about itself (server-facts.ts): the same answers its
  own pages get from its environment, each by the rule the pages use, so the desktop shows what the
  website shows. The device's side reads them in apps/desktop/src/platform/server-facts.ts.
*/

const KEY = "RGAPI-00000000-0000-0000-0000-000000000000";

afterEach(() => {
  vi.unstubAllEnvs();
});

/** The server's environment for one case: each name set, or unset where undefined. */
function environment(values: Record<string, string | undefined>): void {
  for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value);
}

describe("the server's facts for the desktop", () => {
  it("say whether the server holds a Riot key and whether its public pages show Riot data, each by its own rule", () => {
    environment({ RIOT_API_KEY: KEY, UNIIVERSE_PUBLIC_RIOT_DATA: undefined });
    expect(desktopServerFacts()).toMatchObject({ riotConfigured: true, publicRiotData: false });
    environment({ RIOT_API_KEY: '""', UNIIVERSE_PUBLIC_RIOT_DATA: " TRUE " });
    expect(desktopServerFacts()).toMatchObject({ riotConfigured: false, publicRiotData: true });
  });

  it("give the time zone the server's pages write dates in: the setting, UTC for a name the runtime does not know, Sydney when unset", () => {
    environment({ NEXT_PUBLIC_UNIIVERSE_TIME_ZONE: "Europe/London" });
    expect(desktopServerFacts().timeZone).toBe("Europe/London");
    environment({ NEXT_PUBLIC_UNIIVERSE_TIME_ZONE: "Not/AZone" });
    expect(desktopServerFacts().timeZone).toBe("UTC");
    environment({ NEXT_PUBLIC_UNIIVERSE_TIME_ZONE: undefined });
    expect(desktopServerFacts().timeZone).toBe("Australia/Sydney");
    environment({ NEXT_PUBLIC_UNIIVERSE_TIME_ZONE: "  " });
    expect(desktopServerFacts().timeZone).toBe("Australia/Sydney");
  });

  it("give the server the sign-up region selector starts on: the setting when it is a platform, oc1 otherwise", () => {
    environment({ RIOT_DEFAULT_PLATFORM: " EUW1 " });
    expect(desktopServerFacts().defaultRiotPlatform).toBe("euw1");
    environment({ RIOT_DEFAULT_PLATFORM: "xx" });
    expect(desktopServerFacts().defaultRiotPlatform).toBe("oc1");
    environment({ RIOT_DEFAULT_PLATFORM: undefined });
    expect(desktopServerFacts().defaultRiotPlatform).toBe("oc1");
  });

  it("give the days the server keeps its change log: the protocol's constant, whatever the environment (docs/2.0/PLAN.md, phase 8, K4)", () => {
    environment({ RIOT_API_KEY: undefined, UNIIVERSE_PUBLIC_RIOT_DATA: undefined, NEXT_PUBLIC_UNIIVERSE_TIME_ZONE: undefined, RIOT_DEFAULT_PLATFORM: undefined });
    expect(desktopServerFacts().changeLogRetentionDays).toBe(CHANGE_LOG_RETENTION_DAYS);
    expect(CHANGE_LOG_RETENTION_DAYS).toBe(30);
  });

  it("are exactly the five facts, and cross as JSON unchanged", () => {
    environment({ RIOT_API_KEY: KEY, UNIIVERSE_PUBLIC_RIOT_DATA: "true", NEXT_PUBLIC_UNIIVERSE_TIME_ZONE: "America/Argentina/Buenos_Aires", RIOT_DEFAULT_PLATFORM: "kr" });
    const facts = desktopServerFacts();
    expect(facts).toStrictEqual({ riotConfigured: true, publicRiotData: true, timeZone: "America/Argentina/Buenos_Aires", defaultRiotPlatform: "kr", changeLogRetentionDays: 30 });
    expect(JSON.parse(JSON.stringify(facts))).toStrictEqual(facts);
  });
});
