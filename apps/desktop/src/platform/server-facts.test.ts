import { afterEach, describe, expect, it } from "vitest";
import { serverFacts, setServerFacts } from "./server-facts";
import { riotKeyConfigured } from "./riot-configured";
import { publicRiotDataAllowed } from "./public-access";
import { PLATFORM } from "./platform";

/*
  What the web reads from the server's environment, the desktop reads from what the server said
  (server-facts.ts): whether it holds a Riot key, and whether its public pages may show Riot data.
  Until it has said, both are off. And the build's platform flag says "desktop".
*/

describe("the server's facts on the device", () => {
  afterEach(() => {
    setServerFacts(null);
  });

  it("are unknown, and so off, until the server has said", () => {
    expect(serverFacts()).toBeNull();
    expect(riotKeyConfigured()).toBe(false);
    expect(publicRiotDataAllowed()).toBe(false);
  });

  it("answer as the server said, each on its own", () => {
    setServerFacts({ riotConfigured: true, publicRiotData: false });
    expect(riotKeyConfigured()).toBe(true);
    expect(publicRiotDataAllowed()).toBe(false);
    setServerFacts({ riotConfigured: false, publicRiotData: true });
    expect(riotKeyConfigured()).toBe(false);
    expect(publicRiotDataAllowed()).toBe(true);
  });

  it("never read the device's own environment", () => {
    // The web's module reads UNIIVERSE_PUBLIC_RIOT_DATA from the environment it is given; the
    // device's ignores it, and the key is never in the device's environment at all.
    expect(publicRiotDataAllowed({ UNIIVERSE_PUBLIC_RIOT_DATA: "true" })).toBe(false);
    setServerFacts({ riotConfigured: false, publicRiotData: false });
    expect(publicRiotDataAllowed({ UNIIVERSE_PUBLIC_RIOT_DATA: "true" })).toBe(false);
  });

  it("forget what the server said when cleared (sign-out)", () => {
    setServerFacts({ riotConfigured: true, publicRiotData: true });
    setServerFacts(null);
    expect(riotKeyConfigured()).toBe(false);
    expect(publicRiotDataAllowed()).toBe(false);
  });
});

describe("the platform flag", () => {
  it("is the desktop's in the desktop's module", () => {
    expect(PLATFORM).toBe("desktop");
  });
});
