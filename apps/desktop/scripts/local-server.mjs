// @ts-check
/*
  One harness for the website's production build on this machine (PLAN-phase8 8b, applying K9).
  The server check (scripts/server-check.mjs) runs on it, by hand in the development container and
  on Windows in the Desktop workflow's run by hand with local_server ticked; the native check's
  local mode is to run on it too (8c). Its unit test is scripts/local-server.test.ts.

  startLocalServer({ databaseUrl, port, host, record }):
  - refuses, before anything connects or starts, a database whose host is not this machine's
    loopback address (127.0.0.0/8, ::1 or localhost) or, inside a GitHub Actions job, the CI
    service by its name; a URL naming no host (postgres.js would take PGHOST) or several (it would
    try each); and an address to serve on that is not loopback. So it never reaches the production
    database, nor any database but this machine's or the job's own;
  - creates a database of the run's own on that server, its name random per run, so that runs can
    go on side by side, and starts the website's production build on it: Node itself running
    Next's own script, `<node> <next>/dist/bin/next start -H <host> -p <port>`, with no shell and
    no .cmd file (Node's documentation: a .cmd file needs one), hidden on Windows, leading a process
    group of its own elsewhere. Its environment is a production one of its own: accounts required,
    as the website is deployed (UNIIVERSE_REQUIRE_AUTH), its database, a secret random per run, no
    Riot key, no demo data, and none of the check's own database URLs;
  - waits for it to answer. Its first answer migrates its database (the server applies every
    pending migration when it first opens it, src/server/db/migrator.ts); the harness then compares
    the database's ledger with this checkout's migrations (drizzle/), by tag and file hash, and
    `ledger` gives counts and idx numbers only;
  - with `record`, puts a pass-through proxy on 127.0.0.1:3000, the WebDriver build's own server
    (record: true, or { port }), in front of next start on `port`. For each request it records the
    method, the path without its query, the request's header names, the answer's header names,
    the status and two booleans (whether its User-Agent is the desktop's, `UNIIVERSE-Desktop/<version>`
    first as the server reads it, and whether its target, path or query, holds a desktop token's
    shape in any of its forms: R3, LM5), and nothing else: no header's value. It adds no header (no X-Forwarded-For, which
    next start would keep and the sign-in throttle keys on: P8-ATK-6) and answers nothing itself:
    when the server does not answer, the client's connection is closed, as a stopped server's is.

  It gives back { origin, serverOrigin, database, version, sql, ledger, output(), requests(),
  restart(), halt(), resume(), stop() }. `origin` is where requests go: the proxy's with record, else the server's.
  `sql` is a connection to the run's database, for the checks' own rows. output() is everything the
  server printed, kept for the leak search and never printed whole (printableOutput is what may be
  printed). restart() ends the server and starts it again on the same database and port. halt()
  stops the server as a member's PC meets a stopped one (LM14, 8p; LM18, 8v): the proxy closed, so
  nothing listens at `origin`, and next start ended; the database stays. resume() starts both
  again, on the same ports and database, and the recording goes on where it stopped. stop() ends
  it, drops its database and closes every connection; a second stop() does nothing more.

  The server's processes end as the native check ends the app's (scripts/native-check-win32.mjs).
  On Windows, by id and creation time through the check's Win32 tool, which the harness builds once
  with the .NET Framework's csc.exe: the server is named by its id and creation time as it starts,
  while the harness still holds it, so that its id cannot have passed on; at the end a snapshot
  gives what it started (processTree), and the tool ends each process still running as itself that
  runs Node. Elsewhere, its process group: SIGTERM, then SIGKILL after a wait.

  createSyntheticMember(sql, { kind }) makes an account of one of six kinds. Five are members, made as
  the website makes one, a player with a profile on the team: normal; temporary (signed in with a
  temporary password, which must be replaced, 7 days left); unfinished (first-time setup not
  finished); inactive (deactivated); administrator (is_admin, 8w). Each has a username and a password
  random per run. The sixth, certification (8w), is the certification account (ADR 0021's D2, 8z),
  switched on as 8z's module does it, by SQL in its format (src/server/auth/certification-account.ts;
  migration 0077): the account, with the module's username and no profile or password_hash, and an
  open window of 7 days whose password is random per run, in the module's format, stored as its hash.
  There is one per database. closeSyntheticWindow(sql) closes its window as the Owner's "Switch off
  now" does (SC17, LM22). The six kinds, SC15–SC17 and LM22 passed on Windows in Desktop runs
  50537823650 (the server check) and 50546160029 (both, at a34be94), against the image's PostgreSQL
  17.12. Every password, and each member's username, is kept in memory, left out of
  anything that prints the account (JSON, inspect) and never printed. hashPasswordLikeTheApp hashes
  as the website does (src/server/auth/password.ts): scrypt, N = 16384, a 16-byte salt and a 64-byte
  key in base64url, the password normalised to NFKC.

  What the harness prints is counts and booleans: never a database URL, a username, a password, a
  token, a migration's tag or statement (ADR 0026: CI's logs are public), or the server's output as
  it was. printableOutput gives the server's output with each migration's tag replaced by its idx,
  a failed query's statement and a database error's statement details left out, and the server's
  log lines as their level and event only.

  Evidence (Tested on Windows): Desktop run 48914236729, dispatched with local_server at b00bab2 on
  windows-2025 (image win25-vs2026 20261207.335.1), on the runner with Defender's real-time
  protection off. The server check passed, 23 of 23, against next start on the image's PostgreSQL
  17.12: the 76 migrations applied and compared by idx and hash, the four kinds, the deactivated
  account, SC1 (15 requests through the recording proxy), the recording, a restart on the same port
  and database, the leak search, and the stop (no process left, the proxy closed, the database
  dropped). This test's Windows case passed there too (the stand-in server and the process it
  started, named by id and creation time and ended by the Win32 tool, nothing else). The steps
  took 3 s (PostgreSQL's start), 47 s (pnpm build) and 16 s (the server check). Tested in an
  isolated environment: the same check, 23 of 23, on PostgreSQL 16.15 in the development container.
*/
import { spawn } from "node:child_process";
import { randomBytes, randomInt, scrypt } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { createRequire } from "node:module";
import { isIPv4 } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { embeddedMigrations } from "../../../scripts/migrations-embedding.ts";
import { desktopVersion } from "../../../src/server/desktop/client-version.ts";
import { tokenFormsInText } from "./native-check-scan.mjs";
import { buildWin32Tool, describeEnd, endProcessTree, identity, processTree, runWin32Tool } from "./native-check-win32.mjs";

/** The repository's root, where the website's production build (.next) is. */
export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
/** Next's own command-line script, which next start is: run with Node itself, never through a shell or a .cmd file. */
export const NEXT_BIN = createRequire(join(ROOT, "package.json")).resolve("next/dist/bin/next");
/** This checkout's migrations (drizzle/), each with its idx, tag and file hash: what the server is to have applied (scripts/migrations-embedding.ts, the website's own rule). */
export const MIGRATIONS = embeddedMigrations(join(ROOT, "drizzle"));
/** The WebDriver build's own server (native-check.mjs's default), where the recording proxy listens. */
export const RECORD_PORT = 3000;
/** How long the server may take to answer once started: its first answer migrates its database. */
export const SERVER_ANSWERS_WITHIN = 180_000;
/** How long the server's processes have to exit once ended. */
export const ENDED_WITHIN = 10_000;
/** The CI service's name (ci.yml's services: postgres), by which a job in a container reaches it; a job on the runner reaches it on loopback. */
const CI_SERVICE = "postgres";
/** How long a temporary password lasts (TEMPORARY_PASSWORD_DAYS, src/server/repositories/users.ts). */
const TEMPORARY_PASSWORD_DAYS = 7;
/**
 * The certification account as 8z's module names it and its window (src/server/auth/certification-account.ts:
 * CERTIFICATION_USERNAME, CERTIFICATION_DISPLAY_NAME, WINDOW_DAYS, CERTIFICATION_PASSWORD_ALPHABET), and a
 * desktop session's 24 hours (SESSION_MAX_AGE_MS, src/server/auth/config.ts), which a closed window's notes end
 * at. The harness cannot import the website's modules (their imports are the website's own aliases): its unit
 * test holds each value to theirs.
 */
export const CERTIFICATION_ACCOUNT = Object.freeze({
  username: "certification",
  displayName: "Certification",
  windowDays: 7,
  alphabet: "23456789ABCDEFGHJKLMNPQRSTUVWXYZ",
  sessionMaxAgeMs: 24 * 3_600_000,
});
/** The check's own database URLs, which the server is never given. */
const CHECK_URLS = ["CHECK_DATABASE_URL", "TEST_DATABASE_URL"];

const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errorText = (/** @type {unknown} */ error) => (error instanceof Error ? error.message : String(error));

// ---- What the harness accepts ----
/**
 * Why the harness refuses the database `databaseUrl` names, or null when it takes it: a PostgreSQL
 * URL naming one host, on loopback (127.0.0.0/8, ::1, localhost), or, inside a GitHub Actions job,
 * the CI service by its name. The reason never repeats the URL, its host or its password.
 * @param {string} databaseUrl
 * @param {Record<string, string | undefined>} [env]
 * @returns {string | null}
 */
export function databaseHostProblem(databaseUrl, env = process.env) {
  const refused = (/** @type {string} */ why) =>
    `the database URL ${why}: the harness takes a database on this machine's loopback address (127.0.0.0/8, ::1 or localhost) or, in a GitHub Actions job, the CI service, and no other (it never reaches the production database)`;
  if (typeof databaseUrl !== "string" || !/^postgres(ql)?:\/\//i.test(databaseUrl)) return refused("is not a postgres:// URL");
  // The hosts as postgres.js reads them (its parseUrl): after the first "@", up to the first "/" or
  // "?" (a "#" does not end them), percent-decoded; several if a comma is among them, which it tries
  // in turn, whatever a URL parser makes of the rest.
  const authority = databaseUrl.slice(databaseUrl.indexOf("://") + 3).split(/[?/]/, 1)[0] ?? "";
  let driverHosts;
  try {
    driverHosts = decodeURIComponent(authority.slice(authority.indexOf("@") + 1));
  } catch {
    return refused("cannot be read");
  }
  if (driverHosts.includes(",")) return refused("names several hosts");
  let url;
  try {
    url = new URL(databaseUrl);
  } catch {
    return refused("cannot be read");
  }
  const host = url.hostname.replace(/^\[(.*)\]$/, "$1").toLowerCase();
  if (!host) return refused("names no host");
  if (host === "localhost" || host === "::1" || (isIPv4(host) && host.startsWith("127."))) return null;
  if (host === CI_SERVICE && env.GITHUB_ACTIONS === "true") return null;
  return refused("names another host");
}

/**
 * Why the harness refuses to serve on `host`, or null: the website's build is for this machine's checks, on loopback only.
 * @param {string} host
 */
export function listenHostProblem(host) {
  return host === "127.0.0.1" || host === "::1" || host === "localhost" ? null : "the server's address must be a loopback one (127.0.0.1, ::1 or localhost): the website's build serves this machine's checks only";
}

// ---- How next start is started ----
/**
 * The server's environment: `base` (the harness's own) without the check's database URLs, and a
 * production deployment's settings of its own, then `extra`.
 * @param {Record<string, string | undefined>} base
 * @param {{ databaseUrl: string, secret: string, extra?: Record<string, string> }} options
 */
export function serverEnvironment(base, { databaseUrl, secret, extra = {} }) {
  const env = { ...base };
  for (const key of CHECK_URLS) delete env[key];
  return {
    ...env,
    NODE_ENV: "production",
    UNIIVERSE_REQUIRE_AUTH: "true",
    DATABASE_URL: databaseUrl,
    UNIIVERSE_AUTH_SECRET: secret,
    UNIIVERSE_SEED_DEMO: "false",
    UNIIVERSE_JOB_LOGS: "silent",
    RIOT_API_KEY: "",
    NEXT_TELEMETRY_DISABLED: "1",
    ...extra,
  };
}

/**
 * How next start is started: Node itself running Next's own script, in the repository's root, with
 * its output piped to the harness; hidden on Windows, and leading its own process group elsewhere
 * (detached), so that its processes can be ended together.
 * @param {{ host: string, port: number, env: Record<string, string | undefined>, platform?: string }} options
 */
export function serverLaunch({ host, port, env, platform = process.platform }) {
  return {
    command: process.execPath,
    args: [NEXT_BIN, "start", "-H", host, "-p", String(port)],
    options: { cwd: ROOT, env, stdio: /** @type {["ignore", "pipe", "pipe"]} */ (["ignore", "pipe", "pipe"]), windowsHide: true, detached: platform !== "win32" },
  };
}

/** @type {Promise<{ tool: string | null, problem: string | null }> | null} */
let toolOnce = null;
/** The tool once built, or why it was not. @type {{ tool: string | null, problem: string | null } | null} */
let builtTool = null;
/**
 * The native check's Win32 tool (scripts/native-check-win32.cs), built once per process into a
 * folder of its own, removed as the process exits. Windows only. Building it takes csc.exe some
 * seconds, during which nothing else runs: startLocalServer builds it before it starts the server.
 */
export function win32Tool() {
  toolOnce ??= new Promise((resolve) => {
    const folder = mkdtempSync(join(tmpdir(), "uniiverse-local-server-"));
    process.once("exit", () => rmSync(folder, { recursive: true, force: true }));
    builtTool = buildWin32Tool(folder);
    resolve(builtTool);
  });
  return toolOnce;
}

/**
 * Process `pid`, which runs `command`, named by its id and creation time; null if the tool is not
 * built yet (a launch never waits for its build) or cannot name it. Asked while the harness holds
 * the process (Node keeps its handle until it has seen it exit), so its id cannot have passed on.
 * @param {string} command
 * @param {number | undefined} pid
 * @returns {Promise<{ pid: number, created: string } | null>}
 */
async function identifyOnWindows(command, pid) {
  const tool = builtTool?.tool;
  if (!tool || !pid) return null;
  try {
    const processes = /** @type {Array<{ pid: number, created: string | null }>} */ (await runWin32Tool(tool, ["processes", command]));
    const found = processes.find((process) => process.pid === pid);
    return found?.created ? { pid, created: found.created } : null;
  } catch {
    return null;
  }
}

/**
 * Starts `command` with `args` and `options`, as spawn has them (with no shell), handing what it
 * prints to `output`. On Windows the process is named by its id and creation time at once (`root`).
 * @param {{ command: string, args: string[], options: import("node:child_process").SpawnOptions }} launch
 * @param {{ output?: (chunk: string) => void, windows?: boolean }} [handlers]
 */
export function launchProcess({ command, args, options }, { output = () => {}, windows = process.platform === "win32" } = {}) {
  const child = spawn(command, args, options);
  child.stdout?.on("data", (chunk) => output(String(chunk)));
  child.stderr?.on("data", (chunk) => output(String(chunk)));
  /** @type {{ exit: { code: number | null, signal: NodeJS.Signals | null, error?: Error } | null }} */
  const state = { exit: null };
  /** @type {Promise<{ code: number | null, signal: NodeJS.Signals | null, error?: Error }>} */
  const exited = new Promise((resolve) => {
    child.once("exit", (code, signal) => resolve((state.exit = { code, signal })));
    child.once("error", (error) => resolve((state.exit = { code: null, signal: null, error })));
  });
  const root = windows ? identifyOnWindows(command, child.pid) : Promise.resolve(null);
  return { child, command, exited, root, windows, state };
}

/** @param {number | undefined} pid @param {NodeJS.Signals} signal */
function signalGroup(pid, signal) {
  if (!pid) return;
  try {
    process.kill(-pid, signal);
  } catch {
    // The group has gone.
  }
}

/**
 * Ends what `launched` started, then waits for its exit. On Windows: each process of its tree still
 * running as itself that runs its command (a snapshot, processTree, the tool's end, as the native
 * check ends the app), or, where the tool was not built or could not name it, taskkill's tree while
 * the harness still holds it. A process of another image in the tree, the console host Windows
 * gives a console program (conhost.exe), is left: it ends with the console once the processes it
 * serves have. Elsewhere: its process group, SIGTERM, then after `within` ms SIGKILL while the
 * server still runs (once it has exited and Node has reaped it, nothing more is sent: its group's
 * id may pass on; next start starts no process that would outlive it). `note` hears of anything it
 * could not end.
 * @param {ReturnType<typeof launchProcess>} launched
 * @param {{ within?: number, note?: (line: string) => void }} [options]
 */
export async function endLaunched(launched, { within = ENDED_WITHIN, note = () => {} } = {}) {
  const { child, command } = launched;
  const running = () => child.exitCode === null && child.signalCode === null && launched.state.exit === null;
  if (!launched.windows) {
    if (!running()) return;
    signalGroup(child.pid, "SIGTERM");
    await Promise.race([launched.exited, sleep(within)]);
    if (!running()) return;
    signalGroup(child.pid, "SIGKILL");
    await Promise.race([launched.exited, sleep(5000)]);
    if (running()) note(`the server's process ${child.pid} still ran 5 s after SIGKILL`);
    return;
  }
  const root = await launched.root;
  const tool = builtTool?.tool ?? null;
  if (root && tool) {
    try {
      const snapshot = /** @type {import("./native-check-win32.mjs").SnapshotProcess[]} */ (await runWin32Tool(tool, ["snapshot", command]));
      const members = processTree(snapshot, [root]).filter((process) => process.build);
      if (members.length) {
        const result = /** @type {import("./native-check-win32.mjs").EndResult} */ (await runWin32Tool(tool, ["end", command, within, ...members.map(identity)], { timeout: within + 15_000 }));
        if (result.refused.length || result.survived.length) note(`the server's processes: ${describeEnd(result)}`);
      }
    } catch (error) {
      note(`the server's processes could not be ended by id and creation time (${errorText(error)}): taskkill's tree instead`);
      if (running()) endProcessTree(child.pid, true);
    }
  } else if (running()) {
    const why = tool ? "the Win32 tool did not find it as it started" : (builtTool?.problem ?? "the Win32 tool was not built before it started");
    note(`the server was not named by its id and creation time (${why}): taskkill's tree instead`);
    endProcessTree(child.pid, true);
  }
  await Promise.race([launched.exited, sleep(5000)]);
  if (running()) note(`the server's process ${child.pid} still ran 5 s after it was ended`);
}

// ---- The server's output, the ledger ----
/**
 * A log line of the server's (src/server/observability/log.ts: one JSON object a line) as its level
 * and event, and its error's name; null for any other line.
 * @param {string} line
 */
function logLine(line) {
  const text = line.trim();
  if (!text.startsWith("{")) return null;
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || typeof value.event !== "string") return null;
    const error = value.error && typeof value.error === "object" && typeof value.error.name === "string" ? ` (${value.error.name})` : "";
    return `[log] ${typeof value.level === "string" ? value.level : "?"} ${value.event}${error}`;
  } catch {
    return null;
  }
}

/**
 * The properties of a database error, as Node prints one, that can hold a statement or a row's
 * values: PostgreSQL's where (the statement a DO block ran), internal_query, detail ("Key
 * (username)=(…)") and hint, and the driver's query and parameters.
 */
const STATEMENT_DETAIL = /^\s*(where|internal_query|query|parameters|params|detail|hint)\s*:/i;

/**
 * The server's output as it may be printed (in a public log): its last `lines` lines, at most
 * `length` characters, each migration's tag replaced by its idx, a failed query's statement left out
 * (up to drizzle's "params:" line after it, or to the end), a database error's properties that can
 * hold a statement or a row's values left out, and each log line as its level and event.
 * @param {string} text
 * @param {ReadonlyArray<{ idx: number, tag: string }>} [migrations]
 * @param {{ lines?: number, length?: number }} [limits]
 */
export function printableOutput(text, migrations = MIGRATIONS, { lines = 40, length = 4000 } = {}) {
  const tags = [...migrations].sort((a, b) => b.tag.length - a.tag.length);
  const redacted = (/** @type {string} */ line) => tags.reduce((done, { tag, idx }) => done.split(tag).join(`[migration ${idx}]`), line);
  /** @type {string[]} */
  const out = [];
  let inStatement = false;
  for (const raw of String(text).split(/\r?\n/)) {
    if (inStatement) {
      if (/^\s*params:/.test(raw)) inStatement = false;
      continue;
    }
    if (STATEMENT_DETAIL.test(raw)) continue;
    const logged = logLine(raw);
    if (logged) {
      out.push(redacted(logged));
      continue;
    }
    let line = raw;
    const failed = line.indexOf("Failed query");
    if (failed >= 0) {
      inStatement = !/\bparams:/.test(line.slice(failed));
      line = `${line.slice(0, failed)}Failed query: [a statement, not printed]`;
    }
    out.push(redacted(line));
  }
  return out.slice(-lines).join("\n").slice(-length);
}

/**
 * A database's ledger against this checkout's migrations, by tag and file hash: how many there are
 * and how many it records, the idx numbers of those it lacks or whose hash differs, and how many
 * tags it records that the checkout does not have. Counts and idx numbers only, never a tag.
 * @param {ReadonlyArray<{ tag: string, hash: string }>} rows
 * @param {ReadonlyArray<{ idx: number, tag: string, hash: string }>} [migrations]
 */
export function ledgerAgainst(rows, migrations = MIGRATIONS) {
  const recorded = new Map(rows.map((row) => [row.tag, row.hash]));
  const known = new Set(migrations.map((m) => m.tag));
  return {
    migrations: migrations.length,
    recorded: rows.length,
    pending: migrations.filter((m) => !recorded.has(m.tag)).map((m) => m.idx),
    changed: migrations.filter((m) => recorded.has(m.tag) && recorded.get(m.tag) !== m.hash).map((m) => m.idx),
    unknown: rows.filter((row) => !known.has(row.tag)).length,
  };
}

// ---- Synthetic members ----
/**
 * Hashes `password` as the website does (src/server/auth/password.ts hashPassword): scrypt of its
 * NFKC form, N = 16384, a random 16-byte salt and a 64-byte key, as scrypt$16384$<salt>$<key> in base64url.
 * @param {string} password
 * @returns {Promise<string>}
 */
export function hashPasswordLikeTheApp(password) {
  const salt = randomBytes(16);
  return new Promise((resolve, reject) =>
    scrypt(password.normalize("NFKC"), salt, 64, { N: 16384 }, (error, key) => (error ? reject(error) : resolve(`scrypt$16384$${salt.toString("base64url")}$${key.toString("base64url")}`))),
  );
}

/**
 * The six kinds of synthetic account (PLAN-phase8 K9; 8w adds the last two), as the website stores each:
 * active (is_active), signed in with a temporary password that must be replaced (must_change_password,
 * its expiry ahead), first-time setup finished (setup_completed_at), an administrator (is_admin, as
 * Admin's "administrator" switch stores it), and the certification account (users.certification, 8z).
 */
export const MEMBER_KINDS = Object.freeze({
  normal: Object.freeze({ active: true, temporary: false, setUp: true, admin: false, certification: false }),
  temporary: Object.freeze({ active: true, temporary: true, setUp: true, admin: false, certification: false }),
  unfinished: Object.freeze({ active: true, temporary: false, setUp: false, admin: false, certification: false }),
  inactive: Object.freeze({ active: false, temporary: false, setUp: true, admin: false, certification: false }),
  administrator: Object.freeze({ active: true, temporary: false, setUp: true, admin: true, certification: false }),
  certification: Object.freeze({ active: true, temporary: false, setUp: true, admin: false, certification: true }),
});

/** The member `member`, its username and password kept out of anything that prints it (not enumerable). */
function keptOutOfSight(member, username, password) {
  Object.defineProperties(member, { username: { value: username, enumerable: false }, password: { value: password, enumerable: false } });
  return member;
}

/**
 * A certification window's password as 8z's module makes one (certificationPassword): 20 characters from
 * its alphabet, in four groups of five joined by dashes (XXXXX-XXXXX-XXXXX-XXXXX), from node:crypto's
 * randomInt.
 */
function certificationPassword() {
  const { alphabet } = CERTIFICATION_ACCOUNT;
  const groups = [];
  for (let g = 0; g < 4; g += 1) {
    let group = "";
    for (let i = 0; i < 5; i += 1) group += alphabet[randomInt(alphabet.length)];
    groups.push(group);
  }
  return groups.join("-");
}

/**
 * The certification account (8z), switched on: created as createCertificationAccount creates it and
 * given a window as openCertificationWindow opens one, in one statement. The account is the module's
 * row (its username and display name, a player with no profile, no password_hash, no preset, no rights
 * or groups of its own, setup complete, never an administrator: users_certification_plain), active and
 * marked; the window holds the hash of a password made for it, opened now and ending 7 days after by
 * the database's clock. The password is random per run, in the module's format, and reaches the
 * database only as its hash. One per database (users_one_certification_idx refuses a second). The
 * harness writes no activity-log row: the module's records are the Owner's actions, and none is taken.
 * @param {(strings: TemplateStringsArray, ...values: unknown[]) => Promise<Array<Record<string, any>>>} sql
 */
async function certificationAccount(sql) {
  const { username, displayName, windowDays } = CERTIFICATION_ACCOUNT;
  const password = certificationPassword();
  const hash = await hashPasswordLikeTheApp(password);
  const [user] = await sql`WITH account AS (
      INSERT INTO users (username, display_name, password_hash, role, player_id, is_active, must_change_password, temporary_password_expires_at, setup_completed_at, permission_preset_id, custom_capabilities, access_groups, is_admin, certification)
      VALUES (${username}, ${displayName}, NULL, 'player', NULL, true, false, NULL, now(), NULL, '[]'::jsonb, '[]'::jsonb, false, true) RETURNING id
    ),
    opened AS (
      INSERT INTO certification_windows (user_id, password_hash, opened_at, ends_at) SELECT id, ${hash}, now(), now() + ${windowDays}::double precision * interval '1 day' FROM account
    )
    SELECT id FROM account`;
  return keptOutOfSight({ id: String(user?.id), playerId: null, kind: "certification" }, username, password);
}

/**
 * Makes a synthetic account of `kind` with `sql` (postgres.js's tag on the run's database). A member
 * (each kind but certification) is made as the website makes a player account: on the team (the first,
 * as getOrCreateTeam takes it, or a new one when there is none), with a profile, role player; the
 * administrator with is_admin. Its username and password are random per run; the password reaches the
 * database only as its hash. The certification kind is the certification account, switched on
 * (certificationAccount): its username is the module's, and its password its window's, random per run.
 * Both are kept on the account out of sight of anything that prints it (not enumerable), to be used and
 * never printed.
 * @param {(strings: TemplateStringsArray, ...values: unknown[]) => Promise<Array<Record<string, any>>>} sql
 * @param {{ kind?: keyof typeof MEMBER_KINDS }} [options]
 * @returns {Promise<{ id: string, playerId: string | null, kind: keyof typeof MEMBER_KINDS, readonly username: string, readonly password: string }>}
 */
export async function createSyntheticMember(sql, { kind = "normal" } = {}) {
  const shape = Object.hasOwn(MEMBER_KINDS, kind) ? MEMBER_KINDS[kind] : null;
  if (!shape) throw new Error(`no synthetic member of kind "${kind}": the kinds are ${Object.keys(MEMBER_KINDS).join(", ")}`);
  if (shape.certification) return /** @type {any} */ (certificationAccount(sql));
  const username = `member-${randomBytes(6).toString("hex")}`;
  const password = randomBytes(18).toString("base64url");
  const hash = await hashPasswordLikeTheApp(password);
  const [team] = await sql`SELECT id FROM teams ORDER BY created_at, id LIMIT 1`;
  const teamId = team?.id ?? (await sql`INSERT INTO teams (name) VALUES ('UNIIVERSE') RETURNING id`)[0]?.id;
  const [player] = await sql`INSERT INTO players (team_id, display_name) VALUES (${teamId}, ${username}) RETURNING id`;
  const expires = shape.temporary ? new Date(Date.now() + TEMPORARY_PASSWORD_DAYS * 86_400_000) : null;
  const [user] = await sql`INSERT INTO users (username, display_name, password_hash, role, player_id, is_active, must_change_password, temporary_password_expires_at, setup_completed_at, is_admin)
    VALUES (${username}, ${username}, ${hash}, 'player', ${player?.id}, ${shape.active}, ${shape.temporary}, ${expires}, ${shape.setUp ? new Date() : null}, ${shape.admin}) RETURNING id`;
  return /** @type {any} */ (keptOutOfSight({ id: String(user?.id), playerId: String(player?.id), kind }, username, password));
}

/**
 * Closes the certification account's window by SQL, as 8z's "Switch off now" does
 * (closeCertificationWindow, reason owner), in one transaction: the account's row locked first (FOR
 * NO KEY UPDATE, the lock and the order every path that ends an account's sessions takes: RV-S3-C2);
 * nothing changes when there is no account, or it is off already (no window, inactive); else the
 * account inactive, every session of it deleted with each desktop one noted with the account's id and
 * the end of its 24 hours (sessions.ts, deleteNoting), so its PCs are told account-ended, and the
 * window's row deleted, its password's hash with it. No activity-log row, as at its making. Returns
 * whether it closed, and how many sessions ended.
 * @param {((strings: TemplateStringsArray, ...values: unknown[]) => Promise<Array<Record<string, any>>>) & { begin: <T>(work: (tx: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<Array<Record<string, any>>>) => Promise<T>) => Promise<T> }} sql
 * @returns {Promise<{ closed: boolean, ended: number }>}
 */
export async function closeSyntheticWindow(sql) {
  return sql.begin(async (tx) => {
    const [account] = await tx`SELECT id, is_active AS active FROM users WHERE certification = true FOR NO KEY UPDATE`;
    if (!account) return { closed: false, ended: 0 };
    const [{ n: windows }] = await tx`SELECT count(*)::int AS n FROM certification_windows WHERE user_id = ${account.id}`;
    if (!windows && !account.active) return { closed: false, ended: 0 };
    await tx`UPDATE users SET is_active = false, updated_at = now() WHERE id = ${account.id}`;
    const [{ deleted }] = await tx`WITH gone AS (
        DELETE FROM sessions WHERE user_id = ${account.id}
        RETURNING token_hash, user_id, client, created_at, expires_at
      ),
      noted AS (
        INSERT INTO ended_desktop_sessions (token_hash, user_id, ended_at)
        SELECT token_hash, user_id, least(expires_at, created_at + ${CERTIFICATION_ACCOUNT.sessionMaxAgeMs}::double precision * interval '1 millisecond') FROM gone WHERE client = 'desktop'
        ON CONFLICT (token_hash) DO NOTHING
      )
      SELECT count(*)::int AS deleted FROM gone`;
    await tx`DELETE FROM certification_windows WHERE user_id = ${account.id}`;
    return { closed: true, ended: Number(deleted) };
  });
}

// ---- The recording proxy ----
/** @typedef {{ method: string, path: string, requestHeaders: string[], responseHeaders: string[], status: number | null, desktopAgent: boolean, tokenInTarget: boolean }} Recorded */
/**
 * What the recording keeps as the path of a request whose path holds a desktop token's shape, in
 * place of the path, so the recording, and anything printed from it, never holds a token (R3: the
 * check then fails on `tokenInTarget`). It starts with no "/", so no check takes it for a path.
 */
export const WITHHELD_PATH = "(withheld: the path holds a token's shape)";
/** @param {string[]} raw a message's raw headers @returns {string[]} their names, in order, in lower case */
const namesOf = (raw) => raw.filter((_, i) => i % 2 === 0).map((name) => name.toLowerCase());
/** @param {string} target a request's target @returns {string} its path, without the query */
function pathOf(target) {
  if (target.startsWith("/")) return target.split(/[?#]/, 1)[0] ?? "";
  try {
    return new URL(target).pathname;
  } catch {
    return target.split(/[?#]/, 1)[0] ?? "";
  }
}
/** @param {string} host @param {number} port */
const originOf = (host, port) => `http://${host.includes(":") ? `[${host}]` : host}:${port}`;

/**
 * A pass-through proxy on `host`:`port` in front of `upstream` (P8-ATK-6): each request goes on as
 * it came, its raw headers and body as they are, with no header added; each answer comes back as
 * the server gave it. It records only the method, the path without its query, the request's and
 * the answer's header names, two booleans (`desktopAgent`: the User-Agent starts with the desktop's
 * product token and a version, as src/server/desktop/client-version.ts reads it; `tokenInTarget`:
 * the request's whole target, its query included, holds a desktop token's shape as text,
 * percent-encoded or in base64, as native-check-scan.mjs finds it; a path that holds one is
 * recorded as WITHHELD_PATH) and the status (null when the server gave no answer: the client's
 * connection is then closed, and nothing is answered in the server's place; null too when the
 * client left before the answer came back: the server's side is then ended, as the client's own
 * connection to it would have been). `records`, when given,
 * is where it records: a proxy started again on the same port with them goes on where the one
 * before it stopped (the harness's halt and resume, LM18).
 * @param {{ host?: string, port?: number, upstream: { host: string, port: number }, records?: Array<Recorded> }} options
 */
export async function startRecordingProxy({ host = "127.0.0.1", port = RECORD_PORT, upstream, records = [] }) {
  const server = createServer((request, response) => {
    const agent = request.headers["user-agent"];
    const target = request.url ?? "";
    const path = pathOf(target);
    /** @type {Recorded} */
    const entry = {
      method: request.method ?? "",
      path: tokenFormsInText(path).length > 0 ? WITHHELD_PATH : path,
      requestHeaders: namesOf(request.rawHeaders),
      responseHeaders: [],
      status: null,
      desktopAgent: desktopVersion(typeof agent === "string" ? agent : null) !== null,
      tokenInTarget: tokenFormsInText(target).length > 0,
    };
    records.push(entry);
    response.sendDate = false;
    const forward = httpRequest({ host: upstream.host, port: upstream.port, method: request.method, path: request.url, headers: request.rawHeaders, setHost: false, agent: false });
    // Either side failing, or the client leaving, ends both: the client's connection is closed, never answered in the server's place.
    const failed = (/** @type {Error | null | undefined} */ error) => {
      if (error) request.socket.destroy();
    };
    // The client leaving before its answer is whole (an app ended mid-request: LM15) ends the server's
    // side too, as the client's own connection to the server would, and an answer that comes back
    // after it goes nowhere: Node 24's pipeline throws when its destination is already destroyed
    // (Desktop run 50537823650, where that ended local mode B).
    response.once("close", () => {
      if (!response.writableFinished) forward.destroy();
    });
    forward.once("response", (answer) => {
      if (response.destroyed) {
        answer.destroy();
        return;
      }
      entry.status = answer.statusCode ?? null;
      entry.responseHeaders = namesOf(answer.rawHeaders);
      response.writeHead(answer.statusCode ?? 502, answer.statusMessage, answer.rawHeaders);
      pipeline(answer, response, failed);
    });
    pipeline(request, forward, failed);
  });
  server.on("clientError", (_error, socket) => socket.destroy());
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve(undefined);
    });
  });
  const listening = /** @type {import("node:net").AddressInfo} */ (server.address()).port;
  return {
    origin: originOf(host, listening),
    port: listening,
    requests: () => records.map((record) => ({ ...record, requestHeaders: [...record.requestHeaders], responseHeaders: [...record.responseHeaders] })),
    close: () =>
      /** @type {Promise<void>} */ (
        new Promise((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        })
      ),
  };
}

// ---- The server ----
/**
 * Waits for the server at `origin` to answer its health route (its first answer migrates its
 * database), `within` ms at most; fails, with what it printed as it may be printed, if it stops first.
 * @param {string} origin
 * @param {ReturnType<typeof launchProcess>} launched
 * @param {() => string} output
 * @param {number} within
 */
async function waitForServer(origin, launched, output, within) {
  const by = Date.now() + within;
  const said = () => `what it printed (no migration's tag or statement, log lines as their event):\n${printableOutput(output())}`;
  while (Date.now() < by) {
    const exit = launched.state.exit;
    if (exit) throw new Error(`the server stopped before it answered (${exit.error ? exit.error.message : `exit ${exit.code ?? exit.signal}`}); ${said()}`);
    try {
      const answer = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(10_000) });
      await answer.arrayBuffer().catch(() => undefined);
      if (answer.status < 500) return;
    } catch {
      // Not listening yet.
    }
    await sleep(500);
  }
  throw new Error(`the server did not answer within ${within / 1000} s; ${said()}`);
}

/**
 * The website's production build on a database of the run's own (see the header).
 * @param {{ databaseUrl: string, port: number, host?: string, record?: boolean | { port?: number } | null, env?: Record<string, string>, note?: (line: string) => void, within?: number }} options
 */
export async function startLocalServer({ databaseUrl, port, host = "127.0.0.1", record = null, env = {}, note = () => {}, within = SERVER_ANSWERS_WITHIN }) {
  const refusal = databaseHostProblem(databaseUrl) ?? listenHostProblem(host);
  if (refusal) throw new Error(refusal);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`the server needs a port of its own (1 to 65535), not ${port}`);
  const recordPort = record ? (record === true ? RECORD_PORT : (record.port ?? RECORD_PORT)) : null;
  if (recordPort === port) throw new Error(`the recording proxy's port (${recordPort}) is the server's own: next start needs another`);
  // On Windows the tool is built first, so that the server is named by its id and creation time as it starts.
  if (process.platform === "win32") await win32Tool();

  const name = `uniiverse_local_${randomBytes(6).toString("hex")}`;
  const admin = postgres(databaseUrl, { max: 1, onnotice: () => {}, connect_timeout: 15 });
  /** @type {import("postgres").Sql | null} */
  let sql = null;
  /** @type {ReturnType<typeof launchProcess> | null} */
  let launched = null;
  /** @type {Awaited<ReturnType<typeof startRecordingProxy>> | null} */
  let proxy = null;
  /** The recording, kept across the proxy's stops (halt and resume). */
  /** @type {Array<Recorded>} */
  const recorded = [];
  let created = false;
  /** @type {string[]} */
  const chunks = [];
  const output = () => chunks.join("");
  const serverOrigin = originOf(host, port);
  const close = async () => {
    if (proxy) await proxy.close().catch(() => undefined);
    if (launched) await endLaunched(launched, { note });
    if (sql) await sql.end({ timeout: 5 }).catch(() => undefined);
    if (created) await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`).catch((error) => note(`the run's database was not dropped: ${errorText(error)}`));
    await admin.end({ timeout: 5 }).catch(() => undefined);
  };
  try {
    const [row] = await admin`SHOW server_version`;
    const version = String(row?.server_version ?? "").split(" ")[0] ?? "";
    await admin.unsafe(`CREATE DATABASE "${name}"`);
    created = true;
    const url = new URL(databaseUrl);
    url.pathname = `/${name}`;
    const own = postgres(url.toString(), { max: 1, onnotice: () => {}, connect_timeout: 15 });
    sql = own;
    const launch = serverLaunch({ host, port, env: serverEnvironment(process.env, { databaseUrl: url.toString(), secret: randomBytes(24).toString("hex"), extra: env }) });
    const start = async () => {
      const started = launchProcess(launch, { output: (chunk) => chunks.push(chunk) });
      launched = started;
      await waitForServer(serverOrigin, started, output, within);
    };
    await start();
    const ledger = ledgerAgainst(/** @type {Array<{ tag: string, hash: string }>} */ (await own`SELECT tag, hash FROM uniiverse_migrations`));
    const record = async () => {
      if (recordPort !== null) proxy = await startRecordingProxy({ host, port: recordPort, upstream: { host, port }, records: recorded });
    };
    await record();
    const origin = proxy ? proxy.origin : serverOrigin;
    /** @type {Promise<void> | null} */
    let stopped = null;
    return {
      origin,
      serverOrigin,
      database: name,
      version,
      sql: own,
      ledger,
      output,
      requests: () => recorded.map((entry) => ({ ...entry, requestHeaders: [...entry.requestHeaders], responseHeaders: [...entry.responseHeaders] })),
      restart: async () => {
        if (launched) await endLaunched(launched, { note });
        chunks.push("\n[the harness restarted the server]\n");
        await start();
      },
      // A stopped server, as a member's PC meets one (LM14, LM18): nothing listens at `origin` (the proxy closed too) or at the server's own port; the database stays.
      halt: async () => {
        if (proxy) await proxy.close();
        proxy = null;
        if (launched) await endLaunched(launched, { note });
        launched = null;
        chunks.push("\n[the harness stopped the server]\n");
      },
      // Back after halt: the server on the same port and database, then the proxy on its port, recording on.
      resume: async () => {
        chunks.push("\n[the harness started the server again]\n");
        if (!launched) await start();
        if (!proxy) await record();
      },
      stop: () => (stopped ??= close()),
    };
  } catch (error) {
    await close();
    throw error;
  }
}
