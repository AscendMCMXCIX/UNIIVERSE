import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config, proxy } from "./proxy";
import { MIN_DESKTOP_VERSION, desktopVersionRefused } from "./server/desktop/client-version";

const visit = (path: string) => proxy(new NextRequest(`https://team.example${path}`));

describe("route protection", () => {
  // As on Vercel: accounts required and set up, and no session cookie (a visitor or Riot's check).
  beforeEach(() => {
    vi.stubEnv("UNIIVERSE_REQUIRE_AUTH", "true");
    vi.stubEnv("DATABASE_URL", "postgres://x");
    vi.stubEnv("UNIIVERSE_AUTH_SECRET", "s");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("sends a visitor on a members' page to sign-in", async () => {
    const res = await visit("/team");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://team.example/login?next=%2Fteam");
  });
  // Changed on 1 Dec 2026 (Champion Intel holds abilities and builds only): both champions are carried, the old lane is dropped.
  it("answers Matchup Intel's old links with one permanent redirect to Champion Intel, carrying both champions without the lane, signed out too", async () => {
    for (const [path, to] of [
      ["/resources/matchups?champion=Riven&vs=Mordekaiser", "/lookup?champion=Riven&champion2=Mordekaiser"],
      ["/resources/matchups?role=top&champion=Riven&vs=Mordekaiser", "/lookup?champion=Riven&champion2=Mordekaiser"],
      ["/resources/matchups?role=top&champion=Riven", "/lookup?champion=Riven"],
      ["/resources/matchups?role=adc&ally=Lulu&vs2=Lux&ability=Lux.Q", "/lookup?champion=Lux"],
      ["/resources/matchups?ally=Lulu", "/lookup?champion=Lulu"],
      ["/resources/matchups", "/lookup"],
    ] as const) {
      const res = await visit(path);
      expect(res.status, path).toBe(308);
      expect(res.headers.get("location"), path).toBe(`https://team.example${to}`);
    }
    // Only that exact address: anything under it is an ordinary members' page.
    expect((await visit("/resources/matchups/x")).headers.get("location")).toBe("https://team.example/login?next=%2Fresources%2Fmatchups%2Fx");
  });
  it("serves Riot's ownership file to anyone, and only that exact address", async () => {
    expect((await visit("/riot.txt")).headers.get("x-middleware-next")).toBe("1");
    expect((await visit("/riot.txt/x")).status).toBe(307);
    expect((await visit("/riot.txtx")).status).toBe(307);
  });
  it("answers a visitor on a members' API route with 401, never a redirect, and passes a session-shaped cookie on to the handler", async () => {
    for (const path of ["/api/freshness?scope=team", "/api/mode?to=admin", "/api/avatars/00000000-0000-4000-8000-000000000000?v=1"]) {
      const res = await visit(path);
      expect(res.status).toBe(401);
      expect(res.headers.get("location")).toBeNull();
      expect(await res.json()).toEqual({ error: "Unauthorised" });
    }
    // The handlers check the session against the database (the live check sends a forged one); the jobs endpoint checks its own secret.
    const cookie = { headers: { cookie: `uniiverse_session=s1.${"x".repeat(40)}` } };
    expect((await proxy(new NextRequest("https://team.example/api/freshness?scope=team", cookie))).headers.get("x-middleware-next")).toBe("1");
    expect((await visit("/api/jobs/tick")).headers.get("x-middleware-next")).toBe("1");
  });
  // Added 30 Nov 2026 (the global builds): the collector on GitHub's runner sends only its Bearer CRON_SECRET, which the route checks itself (as /api/jobs).
  it("passes the global builds' ingestion route to its handler without a session, and only that route", async () => {
    for (const method of ["GET", "POST"]) {
      const res = await proxy(new NextRequest("https://team.example/api/global-builds", { method, headers: { authorization: "Bearer abc" } }));
      expect(res.headers.get("x-middleware-next"), method).toBe("1");
    }
    expect((await visit("/api/global-buildsx")).status).toBe(401);
    expect((await visit("/api/freshness?scope=team")).status).toBe(401);
  });
  // Added 9 Dec 2026 (UNIIVERSE 2.0, docs/2.0/decisions/0012-desktop-action-call.md): the desktop sends its session token as a
  // bearer header and has no cookie, so the proxy's cookie check refused every one of its calls, and the device then forgot its token.
  it("passes the desktop's endpoints to their handler on a session-shaped bearer token alone, and never on a cookie", async () => {
    const desktop = (path: string, headers: Record<string, string> = {}) => proxy(new NextRequest(`https://team.example${path}`, { method: "POST", headers }));
    const bearer = { authorization: `Bearer s1.${"x".repeat(40)}` };
    expect((await desktop("/api/desktop/actions/run", bearer)).headers.get("x-middleware-next")).toBe("1");
    const refused: Record<string, string>[] = [{}, { authorization: "Bearer abc" }, { authorization: `Basic s1.${"x".repeat(40)}` }, { cookie: `uniiverse_session=s1.${"x".repeat(40)}` }];
    for (const headers of refused) {
      const res = await desktop("/api/desktop/actions/run", headers);
      expect(res.status, JSON.stringify(headers)).toBe(401);
      expect(await res.json()).toEqual({ error: "Unauthorised" });
    }
    // Only that prefix: a near-miss is an ordinary members' route, which a bearer does not open.
    expect((await desktop("/api/desktopx", bearer)).status).toBe(401);
    // Without the production setup the handler answers 503 itself, so the device keeps its token: never a redirect to /setup.
    vi.stubEnv("UNIIVERSE_AUTH_SECRET", "");
    expect((await desktop("/api/desktop/actions/run", bearer)).headers.get("x-middleware-next")).toBe("1");
    expect((await desktop("/api/desktop/actions/run")).status).toBe(401);
    expect((await visit("/team")).headers.get("location")).toBe("https://team.example/setup");
  });
  // Added 10 Dec 2026 (UNIIVERSE 2.0, phase 7 images): the shell fetches members' pictures from /api/desktop/images/ with the device's bearer
  // token, and branding and the public pages' pictures from their public routes with no credentials at all.
  it("passes the desktop's member pictures on a session-shaped bearer token alone, and leaves branding and the public pictures open", async () => {
    const get = (path: string, headers: Record<string, string> = {}) => proxy(new NextRequest(`https://team.example${path}`, { headers }));
    const bearer = { authorization: `Bearer s1.${"x".repeat(40)}` };
    const id = "00000000-0000-4000-8000-000000000000";
    const matched = (path: string) => config.matcher.some((m) => new RegExp(`^${m}$`).test(path));
    for (const path of [`/api/desktop/images/avatars/${id}?v=1`, `/api/desktop/images/card-banners/${id}?v=1`]) {
      expect(matched(path.split("?")[0]!), path).toBe(true);
      expect((await get(path, bearer)).headers.get("x-middleware-next"), path).toBe("1");
      const refused: Record<string, string>[] = [{}, { authorization: "Bearer abc" }, { authorization: `Basic s1.${"x".repeat(40)}` }, { cookie: `uniiverse_session=s1.${"x".repeat(40)}` }];
      for (const headers of refused) {
        const res = await get(path, headers);
        expect(res.status, `${path} ${JSON.stringify(headers)}`).toBe(401);
        expect(await res.json()).toEqual({ error: "Unauthorised" });
      }
    }
    for (const path of ["/api/branding/logo?v=1", "/api/branding/background-static?v=1", `/api/public/avatars/${id}?v=1`, `/api/public/card-banners/${id}?v=1`]) {
      expect((await get(path)).headers.get("x-middleware-next"), path).toBe("1");
    }
  });
  it("keeps Riot's ownership file to the code alone (no newline, nothing else)", () => {
    expect(readFileSync("public/riot.txt", "utf8")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });
});

// Added 10 Dec 2026 (UNIIVERSE 2.0, phase 7): a desktop below the minimum version (src/server/desktop/client-version.ts) is turned
// away on the desktop's endpoints with 426 and one fixed body, in every mode and whether it sends a token or not. The gate only ever
// adds that refusal: an agent it cannot read, a current desktop, the exempt requests and every other path get today's answer.
describe("the desktop's minimum version", () => {
  const OLD = "UNIIVERSE-Desktop/1.0.0";
  const CURRENT = `UNIIVERSE-Desktop/${MIN_DESKTOP_VERSION}`;
  const ID = "00000000-0000-4000-8000-000000000000";
  const bearer = { authorization: `Bearer s1.${"x".repeat(40)}` };
  const MODES: Record<string, Record<string, string>> = {
    "accounts required": { UNIIVERSE_REQUIRE_AUTH: "true", DATABASE_URL: "postgres://x", UNIIVERSE_AUTH_SECRET: "s" },
    "accounts required, production setup missing": { UNIIVERSE_REQUIRE_AUTH: "true", DATABASE_URL: "postgres://x", UNIIVERSE_AUTH_SECRET: "" },
    "the open local mode": { UNIIVERSE_REQUIRE_AUTH: "false" },
  };
  const inMode = (mode: string) => {
    vi.unstubAllEnvs();
    vi.stubEnv("VERCEL", undefined);
    vi.stubEnv("UNIIVERSE_ACCESS_PASSWORD", undefined);
    for (const [name, value] of Object.entries(MODES[mode]!)) vi.stubEnv(name, value);
  };
  afterEach(() => vi.unstubAllEnvs());

  const send = (method: string, path: string, headers: Record<string, string> = {}) => proxy(new NextRequest(`https://team.example${path}`, { method, headers }));
  /** Everything the proxy decided: its status, its headers (passed on, redirected, cached) and its body. */
  const decision = async (res: Response) => ({ status: res.status, headers: [...res.headers].sort(), body: await res.text() });
  const tokens = [{}, bearer];
  const withToken = (token: object) => (token === bearer ? "with a token" : "without a token");

  it("turns an old desktop away with 426 and the contract's body, with a token or without, in every mode", async () => {
    expect(desktopVersionRefused("POST", "/api/desktop/actions/run", OLD)).toBe(true);
    const gated: [string, string][] = [
      ["POST", "/api/desktop/actions/run"],
      ["GET", "/api/desktop/sync/pull?cursor=1.0"],
      ["GET", `/api/desktop/images/avatars/${ID}?v=1`],
      ["GET", `/api/desktop/images/card-banners/${ID}?v=1`],
      ["GET", "/api/desktop/session"],
    ];
    for (const mode of Object.keys(MODES)) {
      inMode(mode);
      for (const [method, path] of gated) {
        for (const token of tokens) {
          const label = `${mode}: ${method} ${path}, ${withToken(token)}`;
          const res = await send(method, path, { ...token, "user-agent": OLD });
          expect(res.status, label).toBe(426);
          expect(res.headers.get("cache-control"), label).toBe("no-store");
          // RFC 9110 pairs 426 with an Upgrade header, which HTTP/2 forbids: the body is the whole answer.
          expect(res.headers.get("upgrade"), label).toBeNull();
          expect(res.headers.get("x-middleware-next"), label).toBeNull();
          // A contract with installed desktops: exactly this body, and no version in it or in any header.
          expect(await res.json(), label).toEqual({ ok: false, error: "outdated" });
          for (const [name, value] of res.headers) expect(value, `${label}: ${name}`).not.toMatch(/\d+\.\d+/);
        }
      }
    }
  });

  it("lets a current desktop meet today's rule (401 without a token, passed on with one), and an old one make the exempt requests", async () => {
    inMode("accounts required");
    for (const agent of [CURRENT, "UNIIVERSE-Desktop/99.0.0"]) {
      expect((await send("POST", "/api/desktop/actions/run", { ...bearer, "user-agent": agent })).headers.get("x-middleware-next"), agent).toBe("1");
      const res = await send("POST", "/api/desktop/actions/run", { "user-agent": agent });
      expect(res.status, agent).toBe(401);
      expect(await res.json(), agent).toEqual({ error: "Unauthorised" });
    }
    // Sign-in, sign-out and the update check: an old desktop's requests get exactly what they get without an agent.
    for (const mode of Object.keys(MODES)) {
      inMode(mode);
      for (const [method, path] of [["POST", "/api/desktop/session"], ["POST", "/api/desktop/session/end"], ["GET", "/api/desktop/update/windows/x86_64/1.0.0"]] as const) {
        for (const token of tokens) {
          const label = `${mode}: ${method} ${path}, ${withToken(token)}`;
          const today = await decision(await send(method, path, token));
          expect(today.status, label).not.toBe(426);
          expect(await decision(await send(method, path, { ...token, "user-agent": OLD })), label).toEqual(today);
        }
      }
    }
  });

  it("only ever adds that refusal: every other agent, request and mode gets exactly today's answer", async () => {
    const agents = [
      undefined,
      "",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0",
      "tauri-plugin-updater/2.14.1",
      "UNIIVERSE-Desktop/garbage",
      "UNIIVERSE-Desktop/1.0",
      "uniiverse-desktop/1.0.0",
      "Mozilla/5.0 UNIIVERSE-Desktop/1.0.0",
      CURRENT,
      "UNIIVERSE-Desktop/99.0.0",
      OLD,
    ];
    const gated = ["POST /api/desktop/actions/run", "GET /api/desktop/sync/pull", `GET /api/desktop/images/avatars/${ID}?v=1`];
    const others = [
      "POST /api/desktop/session",
      "POST /api/desktop/session/end",
      "GET /api/desktop/update/windows/x86_64/1.0.0",
      "POST /api/desktopx",
      "POST /api/desktop-x/actions/run",
      "GET /team",
      "GET /login",
      "GET /api/freshness?scope=team",
      "GET /api/public/team",
      "GET /api/jobs/tick",
      "GET /resources/matchups?champion=Riven",
    ];
    for (const mode of Object.keys(MODES)) {
      inMode(mode);
      for (const request of [...gated, ...others]) {
        const [method, path] = request.split(" ") as [string, string];
        for (const token of tokens) {
          const today = await decision(await send(method, path, token));
          for (const agent of agents) {
            const label = `${mode}: ${request}, ${withToken(token)}, agent ${JSON.stringify(agent)}`;
            const res = await send(method, path, agent === undefined ? token : { ...token, "user-agent": agent });
            if (agent === OLD && gated.includes(request)) expect(res.status, label).toBe(426);
            else expect(await decision(res), label).toEqual(today);
          }
        }
      }
    }
  });
});

// Added 30 Nov 2026 (Team Overview's first load): on Vercel the proxy is a function of its own, so it
// is left out where it would only pass the request on. The pattern itself is checked here; Next adds
// the transport forms (.rsc and the rest) to it at build time.
describe("the proxy's matcher", () => {
  const matches = (path: string) => config.matcher.some((m) => new RegExp(`^${m}$`).test(path));
  it("skips the start page and the public files and icons that need no session", () => {
    for (const path of ["/", "/sw.js", "/offline.html", "/manifest.webmanifest", "/riot.txt", "/icons/icon-192.png", "/icons/shortcuts/team.png", "/icon.png", "/apple-icon.png", "/favicon.ico", "/_next/static/chunks/a.js", "/_next/image"]) {
      expect(matches(path), path).toBe(false);
    }
  });
  it("still runs on every page, API route and anything else, near-misses of the skipped names included", () => {
    for (const path of ["/team", "/login", "/public", "/admin", "/api/freshness", "/api/jobs/tick", "/api/avatars/x", "/resources/matchups", "/riot.txt/x", "/riot.txtx", "/sw.jsx", "/icon.pngx", "/manifest.webmanifest/x", "/iconsx", "/brand/logo", "/favicon.ico/x", "/favicon.icox", "/icons/%2e%2e/team", "/icons/../team", "/icons/x/../../admin", "/icons/", "/icons/a.png/x"]) {
      expect(matches(path), path).toBe(true);
    }
  });
});
