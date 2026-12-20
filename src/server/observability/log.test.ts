import { afterEach, describe, expect, it, vi } from "vitest";
import { redact, Timings } from "./log";

describe("structured logging", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("redacts secrets by key and by shape, keeps ordinary fields", () => {
    const out = redact({ username: "Ascend", password: "hunter2", RIOT_API_KEY: "RGAPI-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", nested: { session: "s1.xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", note: "fine" }, url: "postgres://u:p@host/db", jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig" }) as Record<string, unknown>;
    expect(out.username).toBe("Ascend");
    expect(out.password).toBe("[redacted]");
    expect(out.RIOT_API_KEY).toBe("[redacted]");
    expect((out.nested as Record<string, unknown>).session).toBe("[redacted]");
    expect((out.nested as Record<string, unknown>).note).toBe("fine");
    expect(out.url).toBe("[redacted]");
    expect(out.jwt).toBe("[redacted]");
  });

  it("redacts both kinds of session token by shape, under any key: the website's s1. and the desktop's d1.", () => {
    const desktop = `d1.${"A".repeat(43)}`;
    const web = `s1.${"b".repeat(43)}`;
    const out = redact({ value: desktop, other: web, list: [desktop, "d1.short", "fine"], text: `${desktop} trailing` }) as Record<string, unknown>;
    expect(out.value).toBe("[redacted]");
    expect(out.other).toBe("[redacted]");
    // A value of a token's shape goes; a prefix too short to be one stays, as before.
    expect(out.list).toEqual(["[redacted]", "d1.short", "fine"]);
    expect(out.text).toBe("[redacted]");
  });

  it("redacts a token anywhere in a text or an error, the error's stack included, and keeps the rest (RV-S3-B1)", () => {
    const desktop = `d1.${"A".repeat(43)}`;
    const out = JSON.stringify(redact({ header: `Bearer ${desktop}`, error: new Error(`lookup failed for ${desktop}`), lead: new Error(desktop) }));
    expect(out).not.toContain(desktop);
    const parsed = JSON.parse(out) as Record<string, Record<string, string> | string>;
    // Only the token goes: the rest of the text stays readable.
    expect(parsed.header).toBe("Bearer [redacted]");
    const error = parsed.error as Record<string, string>;
    expect(error.message).toBe("lookup failed for [redacted]");
    // Outside production the stack is kept for debugging: its first line from the redacted message, then its frames.
    expect(error.stack!.split("\n")[0]).toBe("Error: lookup failed for [redacted]");
    expect(error.stack).toMatch(/\n\s+at /);
    const lead = parsed.lead as Record<string, string>;
    expect(lead.message).toBe("[redacted]");
    expect(lead.stack!.split("\n")[0]).toBe("Error: [redacted]");
  });

  it("redacts every secret shape anywhere, on any line of an error's message, and drops the stack in production", () => {
    const web = `s1.${"b".repeat(43)}`;
    const riot = "RGAPI-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl";
    const url = "postgres://u:p4ss@db.example.test:5432/app";
    const out = redact({
      note: `key ${riot} refused`,
      link: `connect to ${url} failed`,
      auth: `Bearer ${jwt}`,
      list: [`cookie=${web}; Path=/`],
      error: new Error(`first line\nsecond line with ${web}\nthird with ${url}`),
    }) as Record<string, unknown>;
    const text = JSON.stringify(out);
    for (const secret of [web, riot, jwt, url, "p4ss"]) expect(text).not.toContain(secret);
    expect(out.note).toBe("key [redacted] refused");
    expect(out.link).toBe("connect to [redacted] failed");
    expect(out.auth).toBe("Bearer [redacted]");
    expect(out.list).toEqual(["cookie=[redacted]; Path=/"]);
    const error = out.error as Record<string, string>;
    expect(error.message).toBe("first line\nsecond line with [redacted]\nthird with [redacted]");
    expect(error.stack!.startsWith("Error: first line\nsecond line with [redacted]\nthird with [redacted]\n")).toBe(true);
    // Ordinary text, a prefix too short to be a token and a long text stay as before.
    expect(redact("d1.short and s1.tiny")).toBe("d1.short and s1.tiny");
    expect(redact("x".repeat(2100))).toBe(`${"x".repeat(2000)}…`);

    vi.stubEnv("NODE_ENV", "production");
    const inProduction = redact(new Error(`lookup failed for ${web}`)) as Record<string, unknown>;
    expect(inProduction).toEqual({ name: "Error", message: "lookup failed for [redacted]", stack: undefined });
  });

  it("redacts a token on a message line that starts like a stack frame", () => {
    const web = `s1.${"b".repeat(43)}`;
    const out = JSON.stringify(redact({ error: new Error(`refresh failed\nat noon for ${web}`) }));
    expect(out).not.toContain(web);
  });

  it("redacts a long value in time linear in its length (no backtracking on a long run)", () => {
    const long = "eyJ".repeat(40_000); // 120,000 characters, one run of the token alphabet with no dot
    const started = performance.now();
    const out = redact({ text: long, error: new Error(long) }) as { text: string; error: { message: string } };
    expect(performance.now() - started).toBeLessThan(1000);
    expect(out.text.length).toBeLessThanOrEqual(2001);
    expect(out.error.message.length).toBeLessThanOrEqual(2001);
  });

  it("sums timings per step and reports a total", () => {
    const t = new Timings();
    t.add("db", 12.3);
    t.add("db", 7.7);
    t.add("engine", 100);
    const s = t.summary();
    expect(s.db).toBe(20);
    expect(s.engine).toBe(100);
    expect(s.total).toBeGreaterThanOrEqual(0);
  });
});
