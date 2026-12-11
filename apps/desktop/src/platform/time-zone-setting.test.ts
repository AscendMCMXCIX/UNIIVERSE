import { afterEach, describe, expect, it, vi } from "vitest";
import { readServerFacts, setServerFacts } from "./server-facts";
import { timeZoneSetting } from "./time-zone-setting";

/*
  The desktop's time zone setting (time-zone-setting.ts, swapped in for src/lib/time-zone-setting.ts):
  the zone the server said its pages use, or none until it has said. The web's own format.ts runs
  on it here as the desktop build runs it (the swap is stood in for by a mock of the web module), so
  a zone that arrives, changes or goes applies from the next date written, by format.ts's one rule.
*/

vi.mock("../../../../src/lib/time-zone-setting", async () => await import("./time-zone-setting"));
const { displayTimeZone, formatDateTime } = await import("@/lib/format");

/** An instant that is still 9 March in New York and already 10 March in Sydney and in UTC. */
const INSTANT = "2026-03-10T03:30:00.000Z";

const facts = (timeZone?: string) => ({ riotConfigured: false, publicRiotData: false, ...(timeZone === undefined ? {} : { timeZone }) });

afterEach(() => setServerFacts(null));

describe("the desktop's time zone setting", () => {
  it("is the zone the server said", () => {
    setServerFacts(facts("America/New_York"));
    expect(timeZoneSetting()).toBe("America/New_York");
    setServerFacts(facts("Etc/GMT+10"));
    expect(timeZoneSetting()).toBe("Etc/GMT+10");
  });

  it("is none when the server's facts hold no zone, or before the server has said", () => {
    setServerFacts(facts());
    expect(timeZoneSetting()).toBeUndefined();
    setServerFacts(null);
    expect(timeZoneSetting()).toBeUndefined();
  });

  it("never reads the device's own environment", () => {
    vi.stubEnv("NEXT_PUBLIC_UNIIVERSE_TIME_ZONE", "Europe/London");
    try {
      expect(timeZoneSetting()).toBeUndefined();
      setServerFacts(facts("America/New_York"));
      expect(timeZoneSetting()).toBe("America/New_York");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("the web's format.ts on the desktop", () => {
  it("writes dates in the default zone until the server has said, then in the server's zone, with no reload", () => {
    expect(displayTimeZone()).toBe("Australia/Sydney");
    expect(formatDateTime(INSTANT)).toBe("10 Mar 2026, 2:30 pm");
    setServerFacts(facts("America/New_York"));
    expect(displayTimeZone()).toBe("America/New_York");
    expect(formatDateTime(INSTANT)).toBe("9 Mar 2026, 11:30 pm");
    // Signed out: the facts are cleared, and the default zone applies again.
    setServerFacts(null);
    expect(displayTimeZone()).toBe("Australia/Sydney");
  });

  it("writes in a UTC offset the server sends, with either minus, once read as the server's word (readServerFacts)", () => {
    // U+2212 MINUS SIGN, as offsets are written in print: the server's Intl takes it, and so does the device's.
    for (const timeZone of ["-05:00", "\u221205:00"]) {
      setServerFacts(readServerFacts(facts(timeZone)));
      expect(formatDateTime(INSTANT), timeZone).toBe("9 Mar 2026, 10:30 pm");
    }
  });

  it("applies its own rule to the server's word: a zone this runtime does not know gives UTC", () => {
    setServerFacts(facts("Not/AZone"));
    expect(displayTimeZone()).toBe("UTC");
    expect(formatDateTime(INSTANT)).toBe("10 Mar 2026, 3:30 am");
  });
});
