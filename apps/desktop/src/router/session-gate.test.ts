import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Session } from "@/server/auth/permissions";
import { DEFAULT_SERVER_ORIGIN } from "../../build/server-origin.ts";
import { valueImports } from "../../build/source-scan.ts";
import { gate, gateMode, signInPath, type GateMode } from "./session-gate";

/*
  The router's gate (session-gate.ts; PLAN-phase8 8r, desktop-session §3.10): which of the app's
  pages each session may open. Signed out, only the sign-in and the privacy notice render in the
  app; the website's own signed-out pages open in the system browser (Q2, Q3); "/" goes to the
  sign-in, and anything else to the sign-in with the page to return to. A temporary password allows
  the password step and the privacy notice. A live session gets the web's own redirects, which its
  pages make themselves. The website's address in the unit tests is the build's default
  (vitest.config.ts).
*/

/**
 * A location as the router keeps it (router/context.ts): the path, and the query without its "?", of
 * an address on the app's own origin (the router opens no other in place: link-target.ts, sameApp),
 * where a path may begin with "//".
 */
const at = (address: string) => {
  const url = new URL(`http://app.invalid${address}`);
  return { pathname: url.pathname, search: url.search.replace(/^\?/, "") };
};
const verdict = (address: string, mode: GateMode) => gate(at(address), mode);

const session = (over: Partial<Session> = {}): Session => ({ userId: "11111111-1111-4111-8111-111111111111", role: "player", label: "Member", playerId: "p-1", username: "member", hasPassword: true, mustChangePassword: false, setupComplete: true, ...over });

describe("signed out", () => {
  it("keeps the sign-in and the privacy notice in the app", () => {
    for (const address of ["/login", "/login?next=%2Fteam", "/privacy"]) expect(verdict(address, "signedOut"), address).toEqual({ kind: "page" });
  });

  it("opens the website's own signed-out pages in the system browser: the team page and what is under it, the recovery and the setup", () => {
    expect(verdict("/public", "signedOut")).toEqual({ kind: "website", href: `${DEFAULT_SERVER_ORIGIN}/public` });
    expect(verdict("/public/leaderboards", "signedOut")).toEqual({ kind: "website", href: `${DEFAULT_SERVER_ORIGIN}/public/leaderboards` });
    expect(verdict("/public?view=roster", "signedOut")).toEqual({ kind: "website", href: `${DEFAULT_SERVER_ORIGIN}/public?view=roster` });
    expect(verdict("/recover", "signedOut")).toEqual({ kind: "website", href: `${DEFAULT_SERVER_ORIGIN}/recover` });
    expect(verdict("/setup", "signedOut")).toEqual({ kind: "website", href: `${DEFAULT_SERVER_ORIGIN}/setup` });
  });

  it("sends the start page to the sign-in", () => {
    expect(verdict("/", "signedOut")).toEqual({ kind: "redirect", to: "/login" });
    expect(verdict("/?from=menu", "signedOut")).toEqual({ kind: "redirect", to: "/login" });
  });

  it("sends anything else to the sign-in, with the page to return to", () => {
    expect(verdict("/team", "signedOut")).toEqual({ kind: "redirect", to: "/login?next=%2Fteam" });
    expect(verdict("/players/abc/matches?season=16&mode=solo", "signedOut")).toEqual({ kind: "redirect", to: "/login?next=%2Fplayers%2Fabc%2Fmatches%3Fseason%3D16%26mode%3Dsolo" });
    for (const address of ["/welcome", "/admin", "/settings", "/invite/abc", "/publicity", "/public-x", "/privacy/x", "/login/x", "/recover/x", "/Public", "/not-a-page"]) {
      expect(verdict(address, "signedOut"), address).toEqual({ kind: "redirect", to: `/login?next=${encodeURIComponent(at(address).pathname)}` });
    }
  });
});

describe("a temporary password (passwordOnly)", () => {
  it("allows the password step and the privacy notice only", () => {
    for (const address of ["/welcome", "/welcome?back=1", "/privacy"]) expect(verdict(address, "passwordOnly"), address).toEqual({ kind: "page" });
  });

  it("sends everything else to the password step, the start page and the sign-in included", () => {
    for (const address of ["/", "/team", "/login", "/public", "/recover", "/setup", "/welcome/personalise", "/admin", "/players/abc"]) {
      expect(verdict(address, "passwordOnly"), address).toEqual({ kind: "redirect", to: "/welcome" });
    }
  });
});

describe("a live session", () => {
  it("gets the web's own redirects: the gate adds none, and the pages decide (a signed-in member on /login goes to /)", () => {
    for (const address of ["/", "/login", "/team", "/public", "/welcome", "/privacy", "/admin", "/players/abc?season=16", "/not-a-page"]) {
      expect(verdict(address, "live"), address).toEqual({ kind: "page" });
    }
  });
});

describe("the gate's rules together", () => {
  const ADDRESSES = ["/", "/login", "/login?next=%2Fteam", "/privacy", "/public", "/public/leaderboards", "/public//evil.example/x", "/public/%2F%2Fevil.example", "/recover", "/setup", "/welcome", "/welcome/personalise", "/team", "/players/abc?season=16", "/admin", "/invite/abc", "//evil.example/public"];
  const MODES: GateMode[] = ["signedOut", "passwordOnly", "live"];

  it("never loops: a page it sends a session to is one that session may open", () => {
    for (const mode of MODES) {
      for (const address of ADDRESSES) {
        const first = verdict(address, mode);
        if (first.kind === "redirect") expect(verdict(first.to, mode), `${mode} ${address} -> ${first.to}`).toEqual({ kind: "page" });
      }
    }
  });

  it("opens only the website's own address in the system browser, never the app's or another host", () => {
    for (const mode of MODES) {
      for (const address of ADDRESSES) {
        const result = verdict(address, mode);
        if (result.kind === "website") expect(new URL(result.href).origin).toBe(DEFAULT_SERVER_ORIGIN);
      }
    }
  });

  it("signed out, nothing but the sign-in and the privacy notice renders in the app", () => {
    const rendered = ADDRESSES.filter((address) => verdict(address, "signedOut").kind === "page").map((address) => at(address).pathname);
    expect([...new Set(rendered)].sort()).toEqual(["/login", "/privacy"]);
  });
});

describe("the mode a session gives", () => {
  it("is signed out with no session, passwordOnly with a temporary password, and live otherwise", () => {
    expect(gateMode(null)).toBe("signedOut");
    expect(gateMode(session({ mustChangePassword: true, setupComplete: false }))).toBe("passwordOnly");
    expect(gateMode(session())).toBe("live");
    // Unfinished setup with a permanent password: live; the start shows setupOnWebsite before any page (start-decision.ts, row 12).
    expect(gateMode(session({ setupComplete: false }))).toBe("live");
  });
});

describe("the sign-in's address", () => {
  it("returns to the page it was asked from, but for the start page, and never nests a sign-in in a sign-in", () => {
    expect(signInPath(at("/"))).toBe("/login");
    expect(signInPath(at("/team"))).toBe("/login?next=%2Fteam");
    expect(signInPath(at("/players/abc?season=16"))).toBe("/login?next=%2Fplayers%2Fabc%3Fseason%3D16");
    expect(signInPath(at("/login"))).toBe("/login");
    expect(signInPath(at("/login?next=%2Fteam"))).toBe("/login?next=%2Fteam");
  });
});

describe("the module itself", () => {
  it("reads the session it is given, and loads only the website's address: it never sets who is signed in", () => {
    const source = readFileSync(new URL("./session-gate.ts", import.meta.url), "utf8");
    expect(valueImports(source)).toEqual(["../platform/website-address"]);
  });
});
