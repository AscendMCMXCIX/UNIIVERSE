import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inspect } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CERTIFICATION_DISPLAY_NAME, CERTIFICATION_PASSWORD_ALPHABET, CERTIFICATION_USERNAME, WINDOW_DAYS } from "@/server/auth/certification-account";
import { SESSION_MAX_AGE_MS } from "@/server/auth/config";
import { verifyPassword } from "@/server/auth/password";
import { EMBEDDED_MIGRATIONS } from "@/server/db/migrations.generated";
import { USERNAME_PATTERN } from "@/server/repositories/users";
import { expectSameList } from "../build/migration-checks";
import {
  CERTIFICATION_ACCOUNT,
  closeSyntheticWindow,
  createSyntheticMember,
  databaseHostProblem,
  endLaunched,
  hashPasswordLikeTheApp,
  launchProcess,
  ledgerAgainst,
  listenHostProblem,
  MEMBER_KINDS,
  MIGRATIONS,
  NEXT_BIN,
  printableOutput,
  ROOT,
  serverEnvironment,
  serverLaunch,
  startLocalServer,
  startRecordingProxy,
  win32Tool,
  type Launched,
  type RecordedRequest,
  WITHHELD_PATH,
} from "./local-server.mjs";
import { runWin32Tool } from "./native-check-win32.mjs";

/*
  The harness for the website's production build (scripts/local-server.mjs; PLAN-phase8 8b, K9),
  without a database: what it refuses before it connects, the password hash it writes, how it starts
  `next start` (Node itself, with no shell), the synthetic members it makes, the recording proxy, the
  ledger it compares, the server output it prints, and how it ends the server's processes (Linux:
  the process group; Windows: by id and creation time, through the native check's Win32 tool, which
  this test builds there). The harness against a real server and database is the server check
  (scripts/server-check.mjs), run by hand in the container and by the Desktop workflow's dispatch
  with local_server ticked.
*/

const windows = process.platform === "win32";
const here = dirname(fileURLToPath(import.meta.url));
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("which database and which address the harness accepts", () => {
  it("takes a database on loopback only, or the CI service by its name in a GitHub Actions job", () => {
    for (const url of [
      "postgres://uniiverse:uniiverse@127.0.0.1:5432/uniiverse",
      "postgresql://u:p@localhost/db",
      "postgres://u:p@[::1]:5432/db",
      "postgres://u:p@127.4.5.6:5432/db",
      "postgres://u:p@LOCALHOST:5432/db?sslmode=disable",
    ])
      expect(databaseHostProblem(url, {}), url).toBeNull();
    expect(databaseHostProblem("postgres://u:p@postgres:5432/db", { GITHUB_ACTIONS: "true" })).toBeNull();
  });

  it("refuses any other host, a URL it cannot read and a URL that names several hosts or none, and says so without the URL", () => {
    const refused = [
      "postgres://user:hunter2@db.example.com:5432/db",
      "postgres://user:hunter2@aws-0-eu-west-2.pooler.supabase.com:6543/postgres",
      "postgres://user:hunter2@10.0.0.5:5432/db",
      "postgres://user:hunter2@192.168.1.2/db",
      "postgres://user:hunter2@0.0.0.0/db",
      "postgres://user:hunter2@127.0.0.1.example.com/db",
      "postgres://user:hunter2@[::ffff:127.0.0.1]/db",
      "postgres://user:hunter2@localhost.:5432/db",
      // Several hosts, which postgres.js would try in turn; and none, where it would read PGHOST.
      "postgres://user:hunter2@127.0.0.1:5432,db.example.com:5432/db",
      // Several hosts as postgres.js reads them, though a URL parser sees loopback: postgres.js takes the
      // hosts after the first "@" and up to the first "/" or "?", reading past a "#" (its parseUrl).
      "postgres://user:hunter2@x,db.example.com:5432@127.0.0.1/db",
      "postgres://user:hunter2@127.0.0.1#,db.example.com/db",
      "postgres://user:hunter2@/db",
      "postgres:///db",
      // Not a PostgreSQL URL, or not a URL.
      "mysql://user:hunter2@127.0.0.1/db",
      "127.0.0.1:5432",
      "",
    ];
    for (const url of refused) {
      const problem = databaseHostProblem(url, {});
      expect(problem, url).toMatch(/^the database URL /);
      expect(problem, url).not.toContain("hunter2");
      expect(problem, url).not.toMatch(/example\.com|supabase|10\.0\.0\.5|192\.168/);
    }
    // The CI service's name only inside a GitHub Actions job.
    expect(databaseHostProblem("postgres://u:p@postgres:5432/db", {})).toMatch(/^the database URL /);
    expect(databaseHostProblem("postgres://u:p@postgres:5432/db", { GITHUB_ACTIONS: "false" })).toMatch(/^the database URL /);
  });

  it("serves on a loopback address only", () => {
    for (const host of ["127.0.0.1", "::1", "localhost"]) expect(listenHostProblem(host), host).toBeNull();
    for (const host of ["0.0.0.0", "::", "192.168.1.2", "example.com", ""]) expect(listenHostProblem(host), host).toMatch(/^the server's address /);
  });

  it("refuses before anything connects or starts: another database host, another address, the proxy on the server's own port", async () => {
    const started = Date.now();
    // example.invalid never resolves (RFC 6761): a refusal that came from trying to connect would take a lookup first.
    await expect(startLocalServer({ databaseUrl: "postgres://user:hunter2@db.example.invalid:5432/db", port: 3999 })).rejects.toThrow(/^the database URL /);
    await expect(startLocalServer({ databaseUrl: "postgres://u:p@127.0.0.1:1/db", port: 3999, host: "0.0.0.0" })).rejects.toThrow(/^the server's address /);
    await expect(startLocalServer({ databaseUrl: "postgres://u:p@127.0.0.1:1/db", port: 3000, record: true })).rejects.toThrow(/the recording proxy's port/);
    await expect(startLocalServer({ databaseUrl: "postgres://u:p@127.0.0.1:1/db", port: 0 })).rejects.toThrow(/a port of its own/);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("the password hash the harness writes", () => {
  it("is the website's own format (password.ts): scrypt, N = 16384, a 16-byte salt and a 64-byte key, in base64url", async () => {
    const password = "a password made for this test";
    const stored = await hashPasswordLikeTheApp(password);
    const [scheme, cost, salt, key] = stored.split("$");
    expect(stored).toMatch(/^scrypt\$16384\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{86}$/);
    expect([scheme, cost]).toEqual(["scrypt", "16384"]);
    expect(Buffer.from(salt!, "base64url")).toHaveLength(16);
    expect(Buffer.from(key!, "base64url")).toHaveLength(64);
    // The website's own check takes it, and refuses another password.
    expect(await verifyPassword(password, stored)).toBe(true);
    expect(await verifyPassword(`${password}.`, stored)).toBe(false);
    // A salt of its own each time.
    expect(await hashPasswordLikeTheApp(password)).not.toBe(stored);
  });

  it("normalises the password to NFKC first, as the website does", async () => {
    // U+FB01 (the "fi" ligature) and U+2460 (a circled one) are "fi" and "1" under NFKC.
    const stored = await hashPasswordLikeTheApp("ofﬁce ①");
    expect(await verifyPassword("office 1", stored)).toBe(true);
    expect(await verifyPassword("ofﬁce ①", stored)).toBe(true);
  });
});

describe("how the harness starts next start", () => {
  it("runs Next's own script with Node itself: no shell, no .cmd file, hidden on Windows, its own process group elsewhere", () => {
    const env = { A: "1" };
    const linux = serverLaunch({ host: "127.0.0.1", port: 3456, env, platform: "linux" });
    expect(linux.command).toBe(process.execPath);
    expect(linux.command).not.toMatch(/\.(cmd|bat|ps1|sh)$/i);
    expect(linux.args).toEqual([NEXT_BIN, "start", "-H", "127.0.0.1", "-p", "3456"]);
    expect(NEXT_BIN).toMatch(/[\\/]next[\\/]dist[\\/]bin[\\/]next$/);
    expect(linux.options).toEqual({ cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: true });
    expect(Object.keys(linux.options)).not.toContain("shell");
    const onWindows = serverLaunch({ host: "127.0.0.1", port: 3456, env, platform: "win32" });
    expect(onWindows.command).toBe(process.execPath);
    expect(onWindows.options).toEqual({ ...linux.options, detached: false });
  });

  it("hands each argument over as it is: nothing reads it as a shell would", async () => {
    const folder = mkdtempSync(join(tmpdir(), "local-server-args-"));
    try {
      const script = join(folder, "argv.cjs");
      writeFileSync(script, "process.stdout.write(JSON.stringify(process.argv.slice(2)));\n");
      const tricky = ["a && echo injected", "$(echo no)", "%PATH%", "`x`", 'say "hi"', "semi;colon", "pipe|line", "back\\slash\\"];
      let output = "";
      const launched = launchProcess({ command: process.execPath, args: [script, ...tricky], options: { cwd: folder, env: process.env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: !windows } }, { output: (chunk: string) => (output += chunk) });
      await launched.exited;
      expect(JSON.parse(output)).toEqual(tricky);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("gives the server a production environment of its own: accounts required, its database, a random secret, no Riot key, none of the check's database URLs", () => {
    const base = { PATH: "/bin", CHECK_DATABASE_URL: "postgres://u:p@127.0.0.1/admin", TEST_DATABASE_URL: "postgres://u:p@127.0.0.1/t", DATABASE_URL: "postgres://u:p@127.0.0.1/other", RIOT_API_KEY: "RGAPI-not-a-key" };
    const env = serverEnvironment(base, { databaseUrl: "postgres://u:p@127.0.0.1/run", secret: "s".repeat(48), extra: { EXTRA: "yes" } });
    expect(env).toEqual({
      PATH: "/bin",
      NODE_ENV: "production",
      UNIIVERSE_REQUIRE_AUTH: "true",
      DATABASE_URL: "postgres://u:p@127.0.0.1/run",
      UNIIVERSE_AUTH_SECRET: "s".repeat(48),
      UNIIVERSE_SEED_DEMO: "false",
      UNIIVERSE_JOB_LOGS: "silent",
      RIOT_API_KEY: "",
      NEXT_TELEMETRY_DISABLED: "1",
      EXTRA: "yes",
    });
  });

  it("starts nothing through a shell anywhere in its source", () => {
    const source = readFileSync(join(here, "local-server.mjs"), "utf8");
    expect(source).not.toMatch(/\bshell\s*:/);
    expect(source).not.toMatch(/\bexec(Sync|File|FileSync)?\s*\(/);
    // One way to start a process, the launch's own command, arguments and options.
    expect(source.match(/\bspawn(Sync)?\s*\(/g)).toEqual(["spawn("]);
    expect(source).toContain("spawn(command, args, options)");
  });
});

/** A stand-in for postgres.js's sql tag: each query's text (its parts joined by $) and values, with rows by what it asks. */
function fakeSql(rows: (text: string) => Array<Record<string, unknown>>) {
  const calls: Array<{ text: string; values: unknown[] }> = [];
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("$").replace(/\s+/g, " ").trim();
    calls.push({ text, values });
    return Promise.resolve(rows(text));
  };
  return { sql, calls };
}

describe("the synthetic members", () => {
  const rows = (text: string) =>
    text.startsWith("SELECT id FROM teams") ? [] : text.startsWith("INSERT INTO teams") ? [{ id: "team-id" }] : text.startsWith("INSERT INTO players") ? [{ id: "player-id" }] : text.startsWith("INSERT INTO users") ? [{ id: "user-id" }] : [];
  /** The kinds that are members of the team: each but the certification account (8z), which has no profile. */
  const MEMBERS = ["normal", "temporary", "unfinished", "inactive", "administrator"] as const;

  it("has six kinds: the four of 8b, an administrator and the certification account (8w)", () => {
    expect(Object.keys(MEMBER_KINDS)).toEqual([...MEMBERS, "certification"]);
    expect(MEMBER_KINDS.administrator).toEqual({ active: true, temporary: false, setUp: true, admin: true, certification: false });
    expect(MEMBER_KINDS.certification).toEqual({ active: true, temporary: false, setUp: true, admin: false, certification: true });
    for (const kind of MEMBERS) expect(MEMBER_KINDS[kind].certification, kind).toBe(false);
  });

  it("makes each member kind a player with a profile, as the website makes one, the administrator with is_admin, and each with a password of its own", async () => {
    const seen = new Set<string>();
    for (const kind of MEMBERS) {
      const { sql, calls } = fakeSql(rows);
      const member = await createSyntheticMember(sql, { kind });
      expect(member).toMatchObject({ id: "user-id", playerId: "player-id", kind });
      // A team when there is none (the website's getOrCreateTeam), the profile, then the account.
      expect(calls.map((c) => c.text.split(" (")[0]!.split(" VALUES")[0])).toEqual(["SELECT id FROM teams ORDER BY created_at, id LIMIT 1", "INSERT INTO teams", "INSERT INTO players", "INSERT INTO users"]);
      const users = calls[3]!;
      expect(users.text).toBe(
        "INSERT INTO users (username, display_name, password_hash, role, player_id, is_active, must_change_password, temporary_password_expires_at, setup_completed_at, is_admin) VALUES ($, $, $, 'player', $, $, $, $, $, $) RETURNING id",
      );
      const [username, displayName, hash, playerId, active, temporary, expires, setUp, admin] = users.values as [string, string, string, string, boolean, boolean, Date | null, Date | null, boolean];
      expect(username).toBe(member.username);
      expect(displayName).toBe(member.username);
      expect(username).toMatch(USERNAME_PATTERN);
      expect(playerId).toBe("player-id");
      expect(calls[2]!.values).toEqual(["team-id", member.username]);
      // The kind's account, as the website stores it: never the certification account's mark (NULL for every other account, migration 0077).
      const shape = MEMBER_KINDS[kind];
      expect({ active, temporary, setUp: setUp !== null, admin, certification: false }).toEqual(shape);
      expect(users.text).not.toContain("certification");
      if (shape.temporary) {
        // A temporary password lasts TEMPORARY_PASSWORD_DAYS, 7 (src/server/repositories/users.ts).
        expect(Math.abs(expires!.getTime() - (Date.now() + 7 * 86_400_000))).toBeLessThan(60_000);
      } else expect(expires).toBeNull();
      // The stored hash is the password's, in the website's format; the password itself is in no query.
      expect(await verifyPassword(member.password, hash)).toBe(true);
      for (const call of calls) {
        expect(call.text).not.toContain(member.password);
        expect(call.values).not.toContain(member.password);
      }
      seen.add(member.username).add(member.password);
    }
    // A username and a password of their own for each.
    expect(seen.size).toBe(2 * MEMBERS.length);
  });

  it("makes the certification account as 8z's module does, switched on: one statement, the account and an open window of 7 days by the database's clock, with the window's password random per run, in the module's format, as its hash alone", async () => {
    const passwords = new Set<string>();
    for (let run = 0; run < 3; run += 1) {
      const { sql, calls } = fakeSql((text) => (text.startsWith("WITH account AS") ? [{ id: "certification-id" }] : []));
      const member = await createSyntheticMember(sql, { kind: "certification" });
      expect(member).toMatchObject({ id: "certification-id", playerId: null, kind: "certification" });
      // No team and no profile: the account is no member's (users_certification_plain).
      expect(calls).toHaveLength(1);
      const [made] = calls;
      expect(made!.text).toBe(
        [
          "WITH account AS ( INSERT INTO users (username, display_name, password_hash, role, player_id, is_active, must_change_password, temporary_password_expires_at, setup_completed_at, permission_preset_id, custom_capabilities, access_groups, is_admin, certification)",
          "VALUES ($, $, NULL, 'player', NULL, true, false, NULL, now(), NULL, '[]'::jsonb, '[]'::jsonb, false, true) RETURNING id ),",
          "opened AS ( INSERT INTO certification_windows (user_id, password_hash, opened_at, ends_at) SELECT id, $, now(), now() + $::double precision * interval '1 day' FROM account )",
          "SELECT id FROM account",
        ].join(" "),
      );
      const [username, displayName, hash, days] = made!.values as [string, string, string, number];
      expect({ username, displayName, days }).toEqual({ username: CERTIFICATION_USERNAME, displayName: CERTIFICATION_DISPLAY_NAME, days: WINDOW_DAYS });
      expect(member.username).toBe(CERTIFICATION_USERNAME);
      // XXXXX-XXXXX-XXXXX-XXXXX from the module's alphabet (certificationPassword), checked against the window's hash, in the website's format.
      const letter = `[${CERTIFICATION_PASSWORD_ALPHABET}]`;
      expect(member.password).toMatch(new RegExp(`^${letter}{5}-${letter}{5}-${letter}{5}-${letter}{5}$`));
      expect(hash).toMatch(/^scrypt\$16384\$/);
      expect(await verifyPassword(member.password, hash)).toBe(true);
      expect(made!.text).not.toContain(member.password);
      expect(made!.values).not.toContain(member.password);
      for (const printed of [JSON.stringify(member), inspect(member), String(Object.keys(member)), `${member}`]) expect(printed).not.toContain(member.password);
      passwords.add(member.password);
    }
    expect(passwords.size).toBe(3);
  });

  it("names the certification account and its window as 8z's module does (src/server/auth/certification-account.ts)", () => {
    expect(CERTIFICATION_ACCOUNT).toEqual({ username: CERTIFICATION_USERNAME, displayName: CERTIFICATION_DISPLAY_NAME, windowDays: WINDOW_DAYS, alphabet: CERTIFICATION_PASSWORD_ALPHABET, sessionMaxAgeMs: SESSION_MAX_AGE_MS });
  });

  it("uses the team there is, and keeps the username and the password out of anything that prints the member", async () => {
    const { sql, calls } = fakeSql((text) => (text.startsWith("SELECT id FROM teams") ? [{ id: "existing-team" }] : rows(text)));
    const member = await createSyntheticMember(sql, { kind: "normal" });
    expect(calls.map((c) => c.text.split(" ")[0])).toEqual(["SELECT", "INSERT", "INSERT"]);
    expect(calls[1]!.values[0]).toBe("existing-team");
    expect(member.username.length).toBeGreaterThan(8);
    expect(member.password.length).toBeGreaterThanOrEqual(24);
    for (const printed of [JSON.stringify(member), inspect(member), String(Object.keys(member)), `${member}`]) {
      expect(printed).not.toContain(member.username);
      expect(printed).not.toContain(member.password);
    }
  });

  it("refuses a kind it does not know", async () => {
    const { sql, calls } = fakeSql(rows);
    await expect(createSyntheticMember(sql, { kind: "owner" as never })).rejects.toThrow(/no synthetic member of kind "owner"/);
    expect(calls).toEqual([]);
  });
});

/** The fake sql tag with postgres.js's begin: the transaction's queries are marked as its own. */
function fakeSqlWithBegin(rows: (text: string) => Array<Record<string, unknown>>) {
  const outside = fakeSql(rows);
  const inside = fakeSql(rows);
  const sql = Object.assign(outside.sql, { begin: async <T,>(work: (tx: typeof inside.sql) => Promise<T>) => work(inside.sql) });
  return { sql, outside: outside.calls, inside: inside.calls };
}

describe("the certification window's close by SQL (8w; 8z's Switch off now)", () => {
  const LOCK = "SELECT id, is_active AS active FROM users WHERE certification = true FOR NO KEY UPDATE";
  const WINDOWS = "SELECT count(*)::int AS n FROM certification_windows WHERE user_id = $";
  const ENDED = [
    "WITH gone AS ( DELETE FROM sessions WHERE user_id = $ RETURNING token_hash, user_id, client, created_at, expires_at ),",
    "noted AS ( INSERT INTO ended_desktop_sessions (token_hash, user_id, ended_at) SELECT token_hash, user_id, least(expires_at, created_at + $::double precision * interval '1 millisecond') FROM gone WHERE client = 'desktop' ON CONFLICT (token_hash) DO NOTHING )",
    "SELECT count(*)::int AS deleted FROM gone",
  ].join(" ");

  it("does what closeCertificationWindow does, in one transaction: the account's row locked first; the account inactive; its sessions deleted, each desktop one noted with the end of its 24 hours; the window's row deleted", async () => {
    const { sql, outside, inside } = fakeSqlWithBegin((text) =>
      text === LOCK ? [{ id: "certification-id", active: true }] : text === WINDOWS ? [{ n: 1 }] : text.startsWith("WITH gone AS") ? [{ deleted: 2 }] : [],
    );
    expect(await closeSyntheticWindow(sql)).toEqual({ closed: true, ended: 2 });
    expect(outside).toEqual([]);
    expect(inside.map((call) => call.text)).toEqual([LOCK, WINDOWS, "UPDATE users SET is_active = false, updated_at = now() WHERE id = $", ENDED, "DELETE FROM certification_windows WHERE user_id = $"]);
    expect(inside.slice(1).map((call) => call.values)).toEqual([["certification-id"], ["certification-id"], ["certification-id", SESSION_MAX_AGE_MS], ["certification-id"]]);
  });

  it("closes an account left active with no window, and changes nothing when there is no account, or one already off", async () => {
    const active = fakeSqlWithBegin((text) => (text === LOCK ? [{ id: "certification-id", active: true }] : text === WINDOWS ? [{ n: 0 }] : text.startsWith("WITH gone AS") ? [{ deleted: 0 }] : []));
    expect(await closeSyntheticWindow(active.sql)).toEqual({ closed: true, ended: 0 });
    const none = fakeSqlWithBegin(() => []);
    expect(await closeSyntheticWindow(none.sql)).toEqual({ closed: false, ended: 0 });
    expect(none.inside.map((call) => call.text)).toEqual([LOCK]);
    const off = fakeSqlWithBegin((text) => (text === LOCK ? [{ id: "certification-id", active: false }] : text === WINDOWS ? [{ n: 0 }] : []));
    expect(await closeSyntheticWindow(off.sql)).toEqual({ closed: false, ended: 0 });
    expect(off.inside.map((call) => call.text)).toEqual([LOCK, WINDOWS]);
  });
});

describe("the recording proxy", () => {
  let upstream: Server;
  let upstreamPort = 0;
  const received: Array<{ method: string; url: string; rawHeaders: string[]; body: string }> = [];
  beforeAll(async () => {
    upstream = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        received.push({ method: req.method!, url: req.url!, rawHeaders: [...req.rawHeaders], body });
        res.writeHead(req.url!.startsWith("/missing") ? 404 : 200, { "Content-Type": "text/plain", "X-Upstream": "yes", "Set-Cookie": "a=b" });
        res.end(`answer to ${req.method} ${body.length}`);
      });
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    upstreamPort = (upstream.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((resolve) => upstream.close(() => resolve())));

  /** One request through Node's own client, with exactly these raw headers. */
  function send(port: number, method: string, path: string, rawHeaders: string[], body = "") {
    return new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
      const req = httpRequest({ host: "127.0.0.1", port, method, path, headers: rawHeaders, setHost: false, agent: false }, (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: text }));
      });
      req.on("error", reject);
      req.end(body);
    });
  }

  it("passes each request through as it came, adding no header, and records only its method, its path without the query, the header names, the status and two booleans", async () => {
    const proxy = await startRecordingProxy({ host: "127.0.0.1", port: 0, upstream: { host: "127.0.0.1", port: upstreamPort } });
    try {
      received.length = 0;
      const sent = ["Host", `127.0.0.1:${proxy.port}`, "Authorization", "Bearer d1.not-a-real-token", "X-Custom", "one", "Connection", "keep-alive", "Content-Type", "application/json", "Content-Length", "13"];
      const answer = await send(proxy.port, "POST", "/api/desktop/actions/run?token=secret&x=1", sent, '{"action":"x"}'.slice(0, 13));
      expect(answer.status).toBe(200);
      expect(answer.body).toBe("answer to POST 13");
      expect(answer.headers["x-upstream"]).toBe("yes");
      // The server got the request exactly as the client sent it: no X-Forwarded-For or any other header added.
      expect(received).toEqual([{ method: "POST", url: "/api/desktop/actions/run?token=secret&x=1", rawHeaders: sent, body: '{"action":"x"}'.slice(0, 13) }]);
      await send(proxy.port, "GET", "/missing/page?q=1#frag", ["Host", "127.0.0.1", "Connection", "keep-alive"]);
      // Through fetch too (undici's own headers), as the native check's requests and the web view's go.
      const viaFetch = await fetch(`${proxy.origin}/api/health?probe=1`, { headers: { cookie: "uniiverse_session=not-real" } });
      expect(viaFetch.status).toBe(200);
      const records = proxy.requests();
      expect(records).toEqual([
        { method: "POST", path: "/api/desktop/actions/run", requestHeaders: ["host", "authorization", "x-custom", "connection", "content-type", "content-length"], responseHeaders: expect.arrayContaining(["content-type", "x-upstream", "set-cookie"]), status: 200, desktopAgent: false, tokenInTarget: false },
        { method: "GET", path: "/missing/page", requestHeaders: ["host", "connection"], responseHeaders: expect.arrayContaining(["content-type"]), status: 404, desktopAgent: false, tokenInTarget: false },
        { method: "GET", path: "/api/health", requestHeaders: expect.arrayContaining(["host", "cookie"]), responseHeaders: expect.arrayContaining(["x-upstream"]), status: 200, desktopAgent: false, tokenInTarget: false },
      ]);
      // Names only: no value of any header, no query, anywhere in what it recorded.
      const recorded = JSON.stringify(records);
      for (const value of ["d1.not-a-real-token", "secret", "one", "uniiverse_session", "not-real", "a=b", "probe"]) expect(recorded).not.toContain(value);
      // What fetch sent reached the server as it was sent: the proxy added nothing.
      const fetched = received.at(-1)!;
      expect(fetched.rawHeaders.filter((_, i) => i % 2 === 0).map((name) => name.toLowerCase())).toEqual(records[2]!.requestHeaders);
      expect(fetched.rawHeaders.map((h) => h.toLowerCase())).not.toContain("x-forwarded-for");
      // Each call gives a copy.
      proxy.requests().pop();
      expect(proxy.requests()).toHaveLength(3);
    } finally {
      await proxy.close();
    }
  });

  it("records whether each request's agent is the desktop's and whether its target holds a desktop token's shape, as two booleans and no value, and withholds a path that holds one (R3, LM5)", async () => {
    const proxy = await startRecordingProxy({ host: "127.0.0.1", port: 0, upstream: { host: "127.0.0.1", port: upstreamPort } });
    try {
      // A made-up string of the token's shape (d1. and 43 base64url characters): no session's.
      const shape = `d1.${"Qw".repeat(10)}_${"x9".repeat(10)}-Z`;
      expect(shape).toMatch(/^d1\.[A-Za-z0-9_-]{43}$/);
      const percent = [...shape].map((c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`).join("");
      const base64url = Buffer.from(`token=${shape}`).toString("base64url");
      const agent = (value: string | null) => (value === null ? [] : ["User-Agent", value]);
      const cases: Array<[string, string | null, string, boolean, boolean]> = [
        // [target, agent, the path recorded, desktopAgent, tokenInTarget]
        ["/api/desktop/images/avatars/0f8c1d2e-1234-4567-89ab-cdef01234567?v=3", "UNIIVERSE-Desktop/2.0.0-alpha.0", "/api/desktop/images/avatars/0f8c1d2e-1234-4567-89ab-cdef01234567", true, false],
        ["/api/desktop/session", "UNIIVERSE-Desktop/2.0.0 (Windows NT 10.0; Win64; x64)", "/api/desktop/session", true, false],
        // In the path, as text or percent-encoded: the path is withheld, so the recording never holds it.
        [`/api/desktop/images/${shape}`, "UNIIVERSE-Desktop/2.0.0", WITHHELD_PATH, true, true],
        [`/api/desktop/images/${percent}/x`, "UNIIVERSE-Desktop/2.0.0", WITHHELD_PATH, true, true],
        // In the query, in each form: the path, which holds none, is kept.
        [`/api/health?t=${shape}`, "Mozilla/5.0 UNIIVERSE-Desktop/1.0.0", "/api/health", false, true],
        [`/api/health?t=${percent}`, "UNIIVERSE-Desktop/2.0", "/api/health", false, true],
        [`/api/branding/logo?x=${base64url}`, null, "/api/branding/logo", false, true],
        // A leading space is no part of a header's value (HTTP strips it), so these differ in the value itself.
        ["/api/branding/logo?v=7", "UNIIVERSE-Desktop/02.0.0", "/api/branding/logo", false, false],
        ["/api/branding/logo?v=8", "uniiverse-desktop/2.0.0", "/api/branding/logo", false, false],
      ];
      for (const [target, value] of cases) await send(proxy.port, "GET", target, ["Host", "127.0.0.1", ...agent(value)]);
      const records = proxy.requests();
      expect(records.map((record) => [record.path, record.desktopAgent, record.tokenInTarget])).toEqual(cases.map(([, , path, desktop, token]) => [path, desktop, token]));
      expect(records.map((record) => record.requestHeaders.includes("user-agent"))).toEqual(cases.map(([, value]) => value !== null));
      // Every request still reached the server as it was sent.
      expect(received.slice(-cases.length).map((request) => request.url)).toEqual(cases.map(([target]) => target));
      // Booleans only: neither the shape, in any form, nor an agent's value is in what it recorded.
      const recorded = JSON.stringify(records);
      for (const value of [shape, percent, base64url, "Mozilla", "UNIIVERSE-Desktop", "Windows NT"]) expect(recorded).not.toContain(value);
      expect(WITHHELD_PATH.startsWith("/")).toBe(false);
    } finally {
      await proxy.close();
    }
  });

  it("keeps one recording across its stops: started again on the same port and records, it goes on from where it stopped, and while it is stopped nothing listens there (LM18, 8v)", async () => {
    const records: RecordedRequest[] = [];
    const first = await startRecordingProxy({ host: "127.0.0.1", port: 0, upstream: { host: "127.0.0.1", port: upstreamPort }, records });
    const port = first.port;
    await send(port, "GET", "/api/health", ["Host", "127.0.0.1"]);
    await first.close();
    // Stopped: the port refuses the connection, as a stopped server's address does, and nothing is recorded.
    await expect(fetch(`http://127.0.0.1:${port}/api/desktop/session`)).rejects.toThrow();
    expect(records.map((record) => record.path)).toEqual(["/api/health"]);
    const again = await startRecordingProxy({ host: "127.0.0.1", port, upstream: { host: "127.0.0.1", port: upstreamPort }, records });
    try {
      expect(again.port).toBe(port);
      await send(port, "POST", "/api/desktop/session", ["Host", "127.0.0.1", "Content-Length", "0"]);
      expect(again.requests().map((record) => [record.method, record.path, record.status])).toEqual([
        ["GET", "/api/health", 200],
        ["POST", "/api/desktop/session", 200],
      ]);
      expect(records).toHaveLength(2);
    } finally {
      await again.close();
    }
  });

  it("outlives a client that closes its connection before the server answers (LM15's interrupted sign-outs): the server's late answer goes nowhere, nothing is thrown, and the next request goes through", async () => {
    // A server that answers /held only once released, after the client has gone, and writes its answer
    // even then: it reaches no one (that the proxy ends the server's side is the next test's).
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let arrived = () => {};
    const reached = new Promise<void>((resolve) => (arrived = resolve));
    const slow = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        const answer = () => {
          res.writeHead(200, { "Content-Type": "text/plain" });
          res.end(req.url === "/held" ? "late" : "on time");
        };
        if (req.url !== "/held") return answer();
        arrived();
        void held.then(answer);
      });
    });
    await new Promise<void>((resolve) => slow.listen(0, "127.0.0.1", resolve));
    const slowPort = (slow.address() as AddressInfo).port;
    const proxy = await startRecordingProxy({ host: "127.0.0.1", port: 0, upstream: { host: "127.0.0.1", port: slowPort } });
    const thrown: unknown[] = [];
    const caught = (error: unknown) => thrown.push(error);
    process.on("uncaughtException", caught);
    try {
      // The whole request sent, then the client gone before the answer, as an app ended mid-request is.
      const client = httpRequest({ host: "127.0.0.1", port: proxy.port, method: "POST", path: "/held", agent: false });
      client.on("error", () => undefined);
      client.end("x");
      await reached;
      client.destroy();
      await new Promise((resolve) => setTimeout(resolve, 300));
      release();
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(thrown.map((error) => (error instanceof Error ? error.message : String(error)))).toEqual([]);
      const next = await send(proxy.port, "GET", "/after", ["Host", `127.0.0.1:${proxy.port}`]);
      expect(next).toMatchObject({ status: 200, body: "on time" });
      // /held has no status: no answer came back before the client left.
      expect(proxy.requests().map((r) => [r.method, r.path, r.status])).toEqual([
        ["POST", "/held", null],
        ["GET", "/after", 200],
      ]);
    } finally {
      process.off("uncaughtException", caught);
      await proxy.close();
      await new Promise<void>((resolve) => slow.close(() => resolve()));
    }
  });

  it("answers nothing itself: when the server does not answer, the client's connection is closed, and the request is recorded with no status", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const downPort = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const proxy = await startRecordingProxy({ host: "127.0.0.1", port: 0, upstream: { host: "127.0.0.1", port: downPort } });
    try {
      await expect(fetch(`${proxy.origin}/api/desktop/session/end`, { method: "POST" })).rejects.toThrow();
      expect(proxy.requests()).toEqual([{ method: "POST", path: "/api/desktop/session/end", requestHeaders: expect.any(Array), responseHeaders: [], status: null, desktopAgent: false, tokenInTarget: false }]);
    } finally {
      await proxy.close();
    }
  });

  // Desktop run 50537823650 (Node 24 on the Windows runner): LM15 ends the app mid-request, the
  // server's answer came back to a client that had gone, and Node 24's pipeline threw
  // ERR_STREAM_UNABLE_TO_PIPE out of the proxy's handler, which ended local mode B.
  it("ends the server's side when the client leaves before the answer, as a client's own connection would (an app ended mid-request: LM15), throws nothing, and goes on serving", async () => {
    let arrived!: () => void;
    const reached = new Promise<void>((resolve) => (arrived = resolve));
    let answer!: () => void;
    const answerNow = new Promise<void>((resolve) => (answer = resolve));
    let ended!: (how: "left" | "finished") => void;
    const serverSide = new Promise<"left" | "finished">((resolve) => (ended = resolve));
    const slow = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.once("close", () => ended(res.writableFinished ? "finished" : "left"));
        arrived();
        // It answers when the test says so, on a connection the proxy has not closed.
        void answerNow.then(() => {
          if (res.destroyed) return;
          res.writeHead(200, { "Content-Type": "text/plain" });
          res.end("late");
        });
      });
    });
    await new Promise<void>((resolve) => slow.listen(0, "127.0.0.1", resolve));
    const proxy = await startRecordingProxy({ host: "127.0.0.1", port: 0, upstream: { host: "127.0.0.1", port: (slow.address() as AddressInfo).port } });
    const uncaught: unknown[] = [];
    const onUncaught = (error: unknown) => void uncaught.push(error);
    process.on("uncaughtException", onUncaught);
    try {
      const client = httpRequest({ host: "127.0.0.1", port: proxy.port, method: "POST", path: "/api/desktop/session/end", headers: { "Content-Length": "0" }, agent: false });
      client.on("error", () => undefined);
      client.end();
      await reached;
      // The app's process ended: its connection reset, as TerminateProcess leaves it.
      client.socket!.resetAndDestroy();
      const told = await Promise.race([serverSide, new Promise<"not told">((resolve) => setTimeout(() => resolve("not told"), 2000))]);
      answer();
      await new Promise((resolve) => setTimeout(resolve, 300));
      const after = await send(proxy.port, "GET", "/api/health", ["Host", "127.0.0.1"]);
      expect({ told, uncaught: uncaught.map((error) => (error as NodeJS.ErrnoException).code ?? String(error)), after: after.status }).toEqual({ told: "left", uncaught: [], after: 200 });
      // The request is recorded, with no status: no answer came back before the client left.
      expect(proxy.requests().map((record) => [record.method, record.path, record.status])).toEqual([
        ["POST", "/api/desktop/session/end", null],
        ["GET", "/api/health", 200],
      ]);
    } finally {
      process.off("uncaughtException", onUncaught);
      await proxy.close();
      await new Promise<void>((resolve) => slow.close(() => resolve()));
    }
  });
});

describe("the ledger and the server's output", () => {
  it("holds the checkout's migrations, the website's embedded list, by idx and hash", () => {
    expectSameList(MIGRATIONS, EMBEDDED_MIGRATIONS, "the harness's migrations (drizzle/)");
  });

  it("compares a ledger with them by tag and file hash, and gives only counts and idx numbers", () => {
    const list = [
      { idx: 0, tag: "0000_a", hash: "h0", statements: [] },
      { idx: 1, tag: "0001_b", hash: "h1", statements: [] },
      { idx: 3, tag: "0003_c", hash: "h3", statements: [] },
    ];
    expect(ledgerAgainst([{ tag: "0000_a", hash: "h0" }, { tag: "0001_b", hash: "h1" }, { tag: "0003_c", hash: "h3" }], list)).toEqual({ migrations: 3, recorded: 3, pending: [], changed: [], unknown: 0 });
    expect(ledgerAgainst([{ tag: "0003_c", hash: "other" }, { tag: "0009_z", hash: "h9" }], list)).toEqual({ migrations: 3, recorded: 2, pending: [0, 1], changed: [3], unknown: 1 });
    expect(JSON.stringify(ledgerAgainst([{ tag: "0009_z", hash: "h9" }], list))).not.toMatch(/000\d_/);
  });

  it("prints the server's output with no migration's tag or statement in it, and log lines as their level and event", () => {
    // Made-up migrations: a failure here prints none of the checkout's tags (ADR 0026).
    const list = [
      { idx: 0, tag: "0000_made_up_first" },
      { idx: 1, tag: "0001_made_up_second" },
      { idx: 2, tag: "0001_made_up_second_longer" },
    ];
    const output = [
      "   ▲ Next.js 16.4.6",
      "   - Local:        http://127.0.0.1:3299",
      " ✓ Ready in 412ms (applying 0001_made_up_second)",
      " applying 0001_made_up_second_longer",
      `Error: Failed query: CREATE TABLE "x" (`,
      `  "id" uuid -- from 0000_made_up_first`,
      ");",
      "params: ",
      "    at runMigrations (src/server/db/migrator.ts:91:7)",
      JSON.stringify({ t: "2026-12-12T00:00:00.000Z", level: "error", event: "health.failed", error: { name: "DrizzleQueryError", message: "Failed query: INSERT INTO uniiverse_migrations (tag) VALUES ('0000_made_up_first')" } }),
      "Error: listen EADDRINUSE: address already in use 127.0.0.1:3299",
      "",
    ].join("\n");
    const printed = printableOutput(output, list);
    expect(printed).not.toMatch(/made_up/);
    expect(printed).not.toMatch(/CREATE TABLE|INSERT INTO|"id" uuid/);
    expect(printed).toContain("▲ Next.js 16.4.6");
    expect(printed).toContain("(applying [migration 1])");
    // A tag that holds another is replaced whole.
    expect(printed).toContain(" applying [migration 2]");
    expect(printed).toContain("Error: Failed query: [a statement, not printed]");
    expect(printed).toContain("at runMigrations (src/server/db/migrator.ts:91:7)");
    expect(printed).toContain("[log] error health.failed (DrizzleQueryError)");
    expect(printed).toContain("Error: listen EADDRINUSE: address already in use 127.0.0.1:3299");
    // By default, the checkout's own migrations: compared as booleans and idx numbers, so a failure prints no tag.
    const leaked = MIGRATIONS.filter(({ tag }) => printableOutput(`applying ${tag} now`).includes(tag)).map(({ idx }) => idx);
    expect(leaked, "the checkout's migrations whose tag was printed, by idx").toEqual([]);
    const misnamed = MIGRATIONS.filter(({ tag, idx }) => !printableOutput(`applying ${tag} now`).endsWith(`applying [migration ${idx}] now`)).map(({ idx }) => idx);
    expect(misnamed, "the checkout's migrations not named by their own idx").toEqual([]);
    // A database error as Node prints one (its properties): none of the statement it names, nor its detail, is printed.
    const inspected = printableOutput(
      [
        "PostgresError: duplicate key value violates unique constraint",
        "    at ErrorResponse (node_modules/postgres/src/connection.js:794:26) {",
        "  severity_local: 'ERROR',",
        "  detail: 'Key (username)=(someone) already exists.',",
        `  where: 'SQL statement "UPDATE users SET role = 'owner' WHERE username = 'someone'"',`,
        "  internal_query: 'SELECT 1 FROM users WHERE username = someone',",
        "  hint: 'UPDATE users ...',",
        "  code: '23505'",
        "}",
      ].join("\n"),
    );
    expect(inspected).not.toMatch(/someone|UPDATE users|SELECT 1 FROM/);
    expect(inspected).toContain("PostgresError: duplicate key value violates unique constraint");
    expect(inspected).toContain("  code: '23505'");
    // A statement with no params line after it: the rest is left out, never printed.
    const cut = printableOutput(`ok\nFailed query: SELECT secret_column\nFROM t\nmore of it`);
    expect(cut).toBe("ok\nFailed query: [a statement, not printed]");
    // Only the last lines, and a bounded length.
    const long = printableOutput(Array.from({ length: 500 }, (_, i) => `line ${i} ${"x".repeat(50)}`).join("\n"));
    expect(long.split("\n").length).toBeLessThanOrEqual(40);
    expect(long.length).toBeLessThanOrEqual(4000);
    expect(long).toContain("line 499");
  });
});

/** Writes a stand-in server into `folder`: it starts a child of its own, both write their ids, and both run until ended. */
function standIn(folder: string) {
  const child = join(folder, "child.cjs");
  const parent = join(folder, "parent.cjs");
  writeFileSync(child, `require("node:fs").writeFileSync(process.argv[2], String(process.pid)); setInterval(() => {}, 1000);\n`);
  writeFileSync(
    parent,
    [
      `const { spawn } = require("node:child_process");`,
      `const fs = require("node:fs");`,
      `fs.writeFileSync(process.argv[2], String(process.pid));`,
      `spawn(process.execPath, [${JSON.stringify(child)}, process.argv[3]], { stdio: "ignore", windowsHide: true });`,
      `process.stdout.write("started\\n");`,
      `setInterval(() => {}, 1000);`,
      "",
    ].join("\n"),
  );
  return { parent, parentId: join(folder, "parent.pid"), childId: join(folder, "child.pid") };
}
/** The launch of the stand-in, as the harness launches the server. */
function launchStandIn(folder: string) {
  const files = standIn(folder);
  const launched = launchProcess({ command: process.execPath, args: [files.parent, files.parentId, files.childId], options: { cwd: folder, env: process.env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: !windows } });
  return { launched, ...files };
}
/** Polls until `read` gives a value, 20 s at most. */
async function until<T>(read: () => T | null): Promise<T> {
  const by = Date.now() + 20_000;
  for (;;) {
    const value = read();
    if (value !== null) return value;
    if (Date.now() > by) throw new Error("waited 20 s");
    await sleep(50);
  }
}
const readId = (file: string) => {
  try {
    const text = readFileSync(file, "utf8");
    return text ? Number(text) : null;
  } catch {
    return null;
  }
};

describe.skipIf(windows)("how the harness ends the server's processes (Linux: its process group)", () => {
  /** Whether a process runs (a zombie, which has ended and waits to be reaped, does not). */
  function alive(pid: number): boolean {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      return !["Z", "X"].includes(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[0]!);
    } catch {
      return false;
    }
  }

  it("ends the server and every process it started, and waits for the server's exit", async () => {
    const folder = mkdtempSync(join(tmpdir(), "local-server-tree-"));
    try {
      const { launched, parentId, childId } = launchStandIn(folder);
      const [parent, child] = [await until(() => readId(parentId)), await until(() => readId(childId))];
      expect(parent).toBe(launched.child.pid);
      expect([alive(parent), alive(child)]).toEqual([true, true]);
      const notes: string[] = [];
      await endLaunched(launched, { within: 5000, note: (line: string) => notes.push(line) });
      expect(launched.child.exitCode !== null || launched.child.signalCode !== null).toBe(true);
      await until(() => (alive(child) ? null : true));
      expect([alive(parent), alive(child)]).toEqual([false, false]);
      // Ending it again, once it has gone, does nothing.
      await endLaunched(launched, { within: 1000, note: (line: string) => notes.push(line) });
      expect(notes).toEqual([]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }, 30_000);

  it("ends a server that ignores SIGTERM, after the wait", async () => {
    const folder = mkdtempSync(join(tmpdir(), "local-server-stubborn-"));
    try {
      const script = join(folder, "stubborn.cjs");
      writeFileSync(script, `process.on("SIGTERM", () => {}); process.stdout.write("up\\n"); setInterval(() => {}, 1000);\n`);
      let output = "";
      const launched: Launched = launchProcess({ command: process.execPath, args: [script], options: { cwd: folder, env: process.env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: true } }, { output: (chunk: string) => (output += chunk) });
      await until(() => (output.includes("up") ? true : null));
      const started = Date.now();
      await endLaunched(launched, { within: 500, note: () => {} });
      expect(launched.child.signalCode).toBe("SIGKILL");
      expect(Date.now() - started).toBeLessThan(5000);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }, 30_000);
});

describe.skipIf(!windows)("how the harness ends the server's processes (Windows: by id and creation time, the native check's Win32 tool)", () => {
  let tool = "";
  beforeAll(async () => {
    const built = await win32Tool();
    if (!built.tool) throw new Error(String(built.problem));
    tool = built.tool;
  }, 240_000);

  it("names the server by its id and creation time as it starts, then ends it and the process it started, and only those", async () => {
    // By its long path (the runner's temporary folder is reached by an 8.3 name).
    const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "local-server-tree-")));
    try {
      const { launched, parentId, childId } = launchStandIn(folder);
      const root = await launched.root;
      expect(root).toMatchObject({ pid: launched.child.pid, created: expect.stringMatching(/^\d{17,}$/) });
      const [parent, child] = [await until(() => readId(parentId)), await until(() => readId(childId))];
      expect(parent).toBe(launched.child.pid);
      const snapshot = (await runWin32Tool(tool, ["snapshot", process.execPath])) as Array<{ pid: number; parent: number; created: string | null }>;
      const ids = snapshot.filter((p) => p.pid === parent || p.pid === child).map((p) => `${p.pid}:${p.created}`);
      expect(ids).toHaveLength(2);
      const notes: string[] = [];
      await endLaunched(launched, { within: 10_000, note: (line: string) => notes.push(line) });
      expect(await runWin32Tool(tool, ["wait-exit", 5000, ...ids])).toMatchObject({ exited: true, running: [] });
      expect(launched.child.exitCode).not.toBeNull();
      // This test's own process (node.exe too) was not among them.
      expect(process.pid).not.toBe(parent);
      expect(notes).toEqual([]);
    } finally {
      rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }, 60_000);
});

// The harness's one shell-free launch on this system, with a stand-in that only prints its arguments: Node runs a script path that holds spaces.
describe("a launch whose script path holds a space", () => {
  it("runs it", () => {
    const folder = mkdtempSync(join(tmpdir(), "local server space-"));
    try {
      const script = join(folder, "with space.cjs");
      writeFileSync(script, "process.stdout.write('ran');\n");
      const result = spawnSync(process.execPath, [script], { encoding: "utf8", windowsHide: true });
      expect(result.stdout).toBe("ran");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
