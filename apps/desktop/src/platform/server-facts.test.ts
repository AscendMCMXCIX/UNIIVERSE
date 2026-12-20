import { afterEach, describe, expect, it, vi } from "vitest";
import { readServerFacts, serverFacts, setServerFacts } from "./server-facts";
import { defaultPlatform, riotKeyConfigured } from "./riot-configured";
import { publicRiotDataAllowed } from "./public-access";
import { PLATFORM } from "./platform";

/*
  What the web reads from the server's environment, the desktop reads from what the server said
  (server-facts.ts): whether it holds a Riot key, whether its public pages may show Riot data, and
  the server the sign-up region selector starts on. Until it has said, both switches are off and the
  platform is the web's default, oc1. What the server sends is read strictly (readServerFacts): the two
  switches are required, the optional facts are kept only in their shape, and nothing else is copied.
  And the build's platform flag says "desktop".
*/

describe("what the server sent, as the device reads it", () => {
  const BASE = { riotConfigured: true, publicRiotData: false };

  it("keeps the whole shape", () => {
    expect(readServerFacts({ riotConfigured: true, publicRiotData: true, timeZone: "Europe/London", defaultRiotPlatform: "euw1" })).toStrictEqual({
      riotConfigured: true,
      publicRiotData: true,
      timeZone: "Europe/London",
      defaultRiotPlatform: "euw1",
    });
  });

  it("reads an older server's two switches alone, with no optional fact", () => {
    expect(readServerFacts({ riotConfigured: false, publicRiotData: true })).toStrictEqual({ riotConfigured: false, publicRiotData: true });
  });

  it("is null, the server has not said, without both switches as booleans or for anything but a plain object", () => {
    for (const raw of [
      { riotConfigured: "true", publicRiotData: false },
      { riotConfigured: true, publicRiotData: 1 },
      { riotConfigured: true },
      { publicRiotData: false, timeZone: "UTC" },
      {},
      null,
      undefined,
      "facts",
      42,
      true,
      [true, false],
      Object.assign([], BASE),
      new (class Facts {
        riotConfigured = true;
        publicRiotData = false;
      })(),
      new Date(0),
    ]) {
      expect(readServerFacts(raw), JSON.stringify(raw) ?? String(raw)).toBeNull();
    }
    // A JSON body is a plain object, and so is one made without a prototype.
    expect(readServerFacts(JSON.parse('{"riotConfigured":true,"publicRiotData":false}'))).toStrictEqual(BASE);
    expect(readServerFacts(Object.assign(Object.create(null), BASE))).toStrictEqual(BASE);
  });

  it("drops a time zone that is not in a zone name's or a UTC offset's shape", () => {
    const names = ["../x", "<b>", "Europe/London ", " UTC", "Europe//London", "Europe/", "/UTC", "1UTC", "A/B/C/D", "Europe\\London", "Europe/Lon don", "", `A${"b".repeat(64)}`];
    const offsets = ["+5:30", "+05:3", "05:30", "+05:30:00", "+05:30Z", "++05", "+", "-", "+053", "UTC+05:30", "+05/30"];
    // Signs that look like a minus or a plus but are none Intl takes: en dash, small and fullwidth hyphen-minus, fullwidth plus.
    offsets.push("\u201305:00", "\uFE6305:00", "\uFF0D05:00", "\uFF0B05:00");
    for (const timeZone of [...names, ...offsets, 42, null, true, ["UTC"], { name: "UTC" }]) {
      expect(readServerFacts({ ...BASE, timeZone }), JSON.stringify(timeZone)).toStrictEqual(BASE);
    }
  });

  it("keeps a time zone in a zone name's or a UTC offset's shape, of up to 64 characters, whether this runtime knows it or not", () => {
    const names = ["UTC", "Etc/GMT+10", "Etc/GMT-14", "America/Argentina/Buenos_Aires", "America/Port-au-Prince", "Australia/Sydney", "EST5EDT", "Not/AZone", "europe/london", "US/Eastern", `A${"b".repeat(63)}`];
    // An offset's minus may be U+2212 MINUS SIGN, as offsets are written in print: Intl takes it.
    for (const timeZone of [...names, "+05:30", "-03:00", "-0300", "+10", "\u221205:00", "\u22120530", "\u221205"]) {
      expect(readServerFacts({ ...BASE, timeZone }), timeZone).toStrictEqual({ ...BASE, timeZone });
    }
  });

  it("keeps every zone name this runtime knows, so no zone the server can resolve is dropped", () => {
    const zones = Intl.supportedValuesOf("timeZone");
    expect(zones.length).toBeGreaterThan(300);
    expect(zones.filter((timeZone) => readServerFacts({ ...BASE, timeZone })?.timeZone !== timeZone)).toEqual([]);
  });

  it("keeps whatever else the server's Intl takes as a zone, which format.ts sends as written: other spellings, older names, UTC offsets with any sign it takes", () => {
    const takes = (timeZone: string) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone });
        return true;
      } catch {
        return false;
      }
    };
    const candidates = ["europe/london", "AUSTRALIA/SYDNEY", "US/Eastern", "Asia/Calcutta", "GMT0", "Etc/UTC", "Zulu", "+05:30", "-0930", "+14", "-12:00", "\u221205:00", "\u22120530"];
    const taken = candidates.filter(takes);
    // At least the spellings and older names; Node 22's Intl takes the offsets too, with U+2212 MINUS SIGN as their minus as well.
    expect(taken.length).toBeGreaterThanOrEqual(7);
    expect(taken.filter((timeZone) => readServerFacts({ ...BASE, timeZone })?.timeZone !== timeZone)).toEqual([]);
    // An offset's sign, tried as every Unicode dash and mathematical symbol: whichever the server's Intl takes is kept.
    const signs = Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code)).filter((c) => /^[\p{Pd}\p{Sm}]$/u.test(c));
    expect(signs.length).toBeGreaterThan(900);
    const offsets = signs.map((sign) => `${sign}05:00`).filter(takes);
    expect(offsets.filter((timeZone) => readServerFacts({ ...BASE, timeZone })?.timeZone !== timeZone)).toEqual([]);
  });

  it("reads what the server's own producer sends, unchanged, all but the change log's retention, which is the shell's alone (src/server/desktop/server-facts.ts; docs/2.0/PLAN.md, phase 8, K4)", async () => {
    const { desktopServerFacts } = await import("@/server/desktop/server-facts");
    const cases: Record<string, string | undefined>[] = [
      { RIOT_API_KEY: "RGAPI-00000000-0000-0000-0000-000000000000", UNIIVERSE_PUBLIC_RIOT_DATA: "true", NEXT_PUBLIC_UNIIVERSE_TIME_ZONE: "America/Port-au-Prince", RIOT_DEFAULT_PLATFORM: "EUW1" },
      { RIOT_API_KEY: undefined, UNIIVERSE_PUBLIC_RIOT_DATA: undefined, NEXT_PUBLIC_UNIIVERSE_TIME_ZONE: undefined, RIOT_DEFAULT_PLATFORM: undefined },
      { RIOT_API_KEY: "", UNIIVERSE_PUBLIC_RIOT_DATA: "false", NEXT_PUBLIC_UNIIVERSE_TIME_ZONE: "Not/AZone", RIOT_DEFAULT_PLATFORM: "xx" },
      // An offset copied with a typographic minus: the server's Intl takes it, and format.ts sends it trimmed, as written.
      { RIOT_API_KEY: undefined, UNIIVERSE_PUBLIC_RIOT_DATA: undefined, NEXT_PUBLIC_UNIIVERSE_TIME_ZONE: " \u22120530 ", RIOT_DEFAULT_PLATFORM: undefined },
    ];
    try {
      for (const values of cases) {
        for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value);
        const sent = desktopServerFacts();
        // The shell reads the retention from the sign-in's answer and the refresh into its own record; the page never needs it.
        const { changeLogRetentionDays, ...forThePage } = sent;
        expect(changeLogRetentionDays, JSON.stringify(sent)).toBe(30);
        expect(readServerFacts(JSON.parse(JSON.stringify(sent))), JSON.stringify(sent)).toStrictEqual(forThePage);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("gives the device's swaps the answers the server's own rules give (src/server/riot/configured.ts)", async () => {
    const { desktopServerFacts } = await import("@/server/desktop/server-facts");
    const web = await import("@/server/riot/configured");
    const cases: Record<string, string | undefined>[] = [
      { RIOT_API_KEY: "RGAPI-00000000-0000-0000-0000-000000000000", RIOT_DEFAULT_PLATFORM: " EUW1 " },
      { RIOT_API_KEY: undefined, RIOT_DEFAULT_PLATFORM: "kr" },
      { RIOT_API_KEY: "  ", RIOT_DEFAULT_PLATFORM: "xx" },
      { RIOT_API_KEY: undefined, RIOT_DEFAULT_PLATFORM: undefined },
    ];
    try {
      for (const values of cases) {
        for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value);
        setServerFacts(readServerFacts(JSON.parse(JSON.stringify(desktopServerFacts()))));
        expect(riotKeyConfigured(), JSON.stringify(values)).toBe(web.riotKeyConfigured());
        expect(defaultPlatform(), JSON.stringify(values)).toBe(web.defaultPlatform());
      }
    } finally {
      vi.unstubAllEnvs();
      setServerFacts(null);
    }
  });

  it("keeps a default platform only if it is a Riot platform, as its id", () => {
    expect(readServerFacts({ ...BASE, defaultRiotPlatform: "euw1" })).toStrictEqual({ ...BASE, defaultRiotPlatform: "euw1" });
    expect(readServerFacts({ ...BASE, defaultRiotPlatform: "KR" })).toStrictEqual({ ...BASE, defaultRiotPlatform: "kr" });
    for (const defaultRiotPlatform of ["xx", "europe", " euw1", "euw1 ", "", 1, null, ["euw1"]]) {
      expect(readServerFacts({ ...BASE, defaultRiotPlatform }), JSON.stringify(defaultRiotPlatform)).toStrictEqual(BASE);
    }
  });

  it("copies no field it does not know", () => {
    // As a JSON body would carry them: "__proto__" is then a field of its own, not the prototype.
    const raw: unknown = JSON.parse('{"riotConfigured":true,"publicRiotData":false,"timeZone":"UTC","minimumVersion":"9.9.9","note":"x","__proto__":{"polluted":true}}');
    const read = readServerFacts(raw);
    expect(read).toStrictEqual({ ...BASE, timeZone: "UTC" });
    expect(Object.keys(read!).sort()).toEqual(["publicRiotData", "riotConfigured", "timeZone"]);
    expect(Object.getPrototypeOf(read)).toBe(Object.prototype);
    // Neither copied as a field nor reached through the prototype.
    expect("polluted" in read!).toBe(false);
  });
});

describe("the server's facts on the device", () => {
  afterEach(() => {
    setServerFacts(null);
  });

  it("are unknown, and so off, until the server has said", () => {
    expect(serverFacts()).toBeNull();
    expect(riotKeyConfigured()).toBe(false);
    expect(publicRiotDataAllowed()).toBe(false);
    expect(defaultPlatform()).toBe("oc1");
  });

  it("give the server's default platform, and oc1 when it named none or no Riot platform", () => {
    setServerFacts({ riotConfigured: false, publicRiotData: false, defaultRiotPlatform: "euw1" });
    expect(defaultPlatform()).toBe("euw1");
    setServerFacts({ riotConfigured: true, publicRiotData: true });
    expect(defaultPlatform()).toBe("oc1");
    // Facts are read with readServerFacts before they are set; the swap holds to the rule even for
    // facts that were not.
    setServerFacts({ riotConfigured: false, publicRiotData: false, defaultRiotPlatform: "KR" });
    expect(defaultPlatform()).toBe("kr");
    setServerFacts({ riotConfigured: false, publicRiotData: false, defaultRiotPlatform: "xx" });
    expect(defaultPlatform()).toBe("oc1");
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
    // So does the default platform: neither the process's environment nor one passed as the web's
    // defaultPlatform(env) takes it.
    try {
      vi.stubEnv("RIOT_DEFAULT_PLATFORM", "euw1");
      expect(defaultPlatform()).toBe("oc1");
      expect((defaultPlatform as (env?: Record<string, string>) => string)({ RIOT_DEFAULT_PLATFORM: "na1" })).toBe("oc1");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("forget what the server said when cleared (sign-out)", () => {
    setServerFacts({ riotConfigured: true, publicRiotData: true, defaultRiotPlatform: "euw1" });
    setServerFacts(null);
    expect(riotKeyConfigured()).toBe(false);
    expect(publicRiotDataAllowed()).toBe(false);
    expect(defaultPlatform()).toBe("oc1");
  });
});

describe("the platform flag", () => {
  it("is the desktop's in the desktop's module", () => {
    expect(PLATFORM).toBe("desktop");
  });
});
