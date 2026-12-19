import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DESKTOP_TOKEN_PREFIX, SESSION_TOKEN_PREFIX, desktopBearer, looksLikeDesktopToken, looksLikeSessionToken, tokenClient } from "./token-shape";

/*
  The two kinds of session token (PLAN-phase8 8e; the server design §3.1): "s1." for the website,
  exactly today's rule, and "d1." for the desktop, an exact shape. The kind is read from the token
  before any query, and the proxy loads this module, so it imports nothing.
*/

const desktopToken = () => `${DESKTOP_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
const webToken = () => `${SESSION_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;

describe("the token kinds", () => {
  it("are told apart by their prefix: a web token is the website's, a desktop token the desktop's, and nothing is both", () => {
    expect(SESSION_TOKEN_PREFIX).toBe("s1.");
    expect(DESKTOP_TOKEN_PREFIX).toBe("d1.");
    for (let i = 0; i < 200; i++) {
      const web = webToken();
      const desktop = desktopToken();
      expect(desktop).toMatch(/^d1\.[A-Za-z0-9_-]{43}$/);
      expect(tokenClient(web)).toBe("web");
      expect(tokenClient(desktop)).toBe("desktop");
      expect(looksLikeSessionToken(desktop)).toBe(false);
      expect(looksLikeDesktopToken(web)).toBe(false);
    }
  });

  it("keeps the website's rule as it was: s1. and at least 40 characters", () => {
    expect(looksLikeSessionToken(`s1.${"x".repeat(37)}`)).toBe(true);
    expect(looksLikeSessionToken(`s1.${"x".repeat(36)}`)).toBe(false);
    // The web's rule is a prefix and a length, not a shape: what it accepted, it still accepts.
    expect(looksLikeSessionToken(`s1.${"x".repeat(40)} with a space`)).toBe(true);
    for (const value of [null, undefined, "", "s1.", "S1.xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", `d1.${"x".repeat(43)}`]) expect(looksLikeSessionToken(value)).toBe(false);
  });

  it("takes a desktop token in its exact shape only", () => {
    const good = `d1.${"A".repeat(20)}${"z_-09".repeat(4)}abc`;
    expect(good).toHaveLength(46);
    expect(looksLikeDesktopToken(good)).toBe(true);
    for (const value of [
      null,
      undefined,
      "",
      "d1.",
      `d1.${"x".repeat(42)}`,
      `d1.${"x".repeat(44)}`,
      `D1.${"x".repeat(43)}`,
      `d2.${"x".repeat(43)}`,
      `d1.${"x".repeat(42)}=`,
      `d1.${"x".repeat(42)}+`,
      `d1.${"x".repeat(42)}/`,
      `d1.${"x".repeat(42)}.`,
      ` d1.${"x".repeat(43)}`,
      `d1.${"x".repeat(43)} `,
      `d1.${"x".repeat(43)}\n`,
    ]) {
      expect(looksLikeDesktopToken(value), JSON.stringify(value)).toBe(false);
      expect(tokenClient(value), JSON.stringify(value)).toBeNull();
    }
  });

  it("reads a desktop bearer only as the shell sends it: Bearer, one space, a desktop token", () => {
    const token = desktopToken();
    expect(desktopBearer(`Bearer ${token}`)).toBe(token);
    for (const value of [
      null,
      undefined,
      "",
      "Bearer",
      "Bearer ",
      token,
      `bearer ${token}`,
      `BEARER ${token}`,
      `Bearer  ${token}`,
      ` Bearer ${token}`,
      `Bearer ${token} `,
      `Bearer ${token}\n`,
      `Bearer ${token} extra`,
      `Basic ${token}`,
      `Bearer ${webToken()}`,
      `Bearer s1.${"x".repeat(40)}`,
      "Bearer abc",
      `Bearer ${"a".repeat(513)}`,
      `Bearer ${token},Bearer ${token}`,
    ]) {
      expect(desktopBearer(value), JSON.stringify(value)).toBeNull();
    }
  });

  it("imports nothing, so the proxy can load it", () => {
    const source = readFileSync(new URL("./token-shape.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/\brequire\(/);
  });
});
