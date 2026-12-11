/*
  The desktop's endpoints in a production build of the website, as it is deployed: `next start`
  with accounts required, on PostgreSQL, behind the website's own proxy (src/proxy.ts). The
  endpoint's tests (tests/db/desktop-actions.test.ts) call its handler directly; this sends the
  same calls over HTTP, so the proxy, Next's request handling and the bundled action modules are
  all in the path (docs/2.0/decisions/0012-desktop-action-call.md, docs/2.0/TESTING.md). That
  includes the proxy's minimum desktop version (src/server/desktop/client-version.ts): an app older
  than it gets the 426 installed desktops rely on, and the current app is let through.

  Needs the website built (`pnpm build`) and a PostgreSQL server whose role may create databases
  (CHECK_DATABASE_URL; the local development server by default). It creates its own database,
  uniiverse_server_check, signs in nobody (it writes one account and one session straight into
  that database) and drops the database at the end. Nothing else is touched, and nothing it prints
  is personal: the account is made up for the check.

  Run from the repository root: node apps/desktop/scripts/server-check.mjs
  It exits 1 when any check fails.
*/
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import sharp from "sharp";
import { decodeWire, encodeWire } from "../../../src/lib/action-wire.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const BASE = process.env.CHECK_DATABASE_URL ?? "postgres://uniiverse:uniiverse@127.0.0.1:5432/uniiverse";
const NAME = "uniiverse_server_check";
const PORT = Number(process.env.CHECK_PORT ?? 3299);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const ENDPOINT = `${ORIGIN}/api/desktop/actions/run`;
/** The app's version (apps/desktop/package.json, the shell's single source), as its User-Agent names it. */
const DESKTOP_VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
/** The shell's User-Agent (src-tauri/src/server.rs) for a version. */
const agent = (version) => ({ "user-agent": `UNIIVERSE-Desktop/${version}` });

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n      ${detail}`}`);
}

/** One call as the shell sends it: the action's exported name and its arguments through the wire. */
async function call(action, args, headers = {}) {
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ action, args: encodeWire(args) }),
    redirect: "manual",
    signal: AbortSignal.timeout(60_000),
  });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = { unreadable: text.slice(0, 200) };
  }
  return { status: response.status, body, setCookie: response.headers.get("set-cookie"), cacheControl: response.headers.get("cache-control"), upgrade: response.headers.get("upgrade") };
}

/** A picture as the shell's image cache asks for one (apps/desktop/src-tauri/src/images/): a GET with these headers. */
async function picture(path, headers = {}) {
  const response = await fetch(`${ORIGIN}${path}`, { headers, redirect: "manual", signal: AbortSignal.timeout(60_000) });
  return { status: response.status, type: response.headers.get("content-type") ?? "", bytes: Buffer.from(await response.arrayBuffer()), setCookie: response.headers.get("set-cookie") };
}

/** Whether the bytes are a PNG or a WebP image: a stored PNG is served as itself or as its screen-sized copy. */
function isImage(bytes) {
  const png = bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const webp = bytes.length > 12 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP";
  return png || webp;
}

async function waitForServer(server, log) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`the server stopped (exit ${server.exitCode}):\n${log()}`);
    try {
      const response = await fetch(`${ORIGIN}/api/health`, { signal: AbortSignal.timeout(10_000) });
      if (response.status < 500) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`the server did not answer within two minutes:\n${log()}`);
}

const admin = postgres(BASE, { max: 1, onnotice: () => {} });
await admin.unsafe(`DROP DATABASE IF EXISTS "${NAME}" WITH (FORCE)`);
await admin.unsafe(`CREATE DATABASE "${NAME}"`);
const url = new URL(BASE);
url.pathname = `/${NAME}`;
const db = postgres(url.toString(), { max: 1, onnotice: () => {} });

let output = "";
const server = spawn("pnpm", ["start", "-p", String(PORT)], {
  cwd: ROOT,
  detached: true,
  stdio: ["ignore", "pipe", "pipe"],
  env: {
    ...process.env,
    NODE_ENV: "production",
    UNIIVERSE_REQUIRE_AUTH: "true",
    DATABASE_URL: url.toString(),
    UNIIVERSE_AUTH_SECRET: randomBytes(24).toString("hex"),
    UNIIVERSE_SEED_DEMO: "false",
    UNIIVERSE_JOB_LOGS: "silent",
    RIOT_API_KEY: "",
    NEXT_TELEMETRY_DISABLED: "1",
  },
});
server.stdout.on("data", (chunk) => (output += chunk));
server.stderr.on("data", (chunk) => (output += chunk));

try {
  await waitForServer(server, () => output.slice(-2000));
  // The server migrates its database when it first opens it; the health route does.
  const [{ ready }] = await db`SELECT to_regclass('public.sessions') IS NOT NULL AS ready`;
  if (!ready) throw new Error("the server did not create its tables");

  const [owner] = await db`INSERT INTO users (username, display_name, role, setup_completed_at) VALUES ('check-owner', 'Check Owner', 'owner', now()) RETURNING id`;
  const token = `s1.${randomBytes(32).toString("base64url")}`;
  const tokenHash = createHash("sha256").update(token).digest("hex");
  await db`INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (${owner.id}, ${tokenHash}, now() + interval '1 hour')`;
  const bearer = { authorization: `Bearer ${token}` };

  const write = await call("changeDisplayNameAction", ["Check Owner Renamed"], bearer);
  const result = write.status === 200 && write.body.ok ? decodeWire(write.body.result) : null;
  const [{ display_name: stored }] = await db`SELECT display_name FROM users WHERE id = ${owner.id}`;
  check(
    "a write runs with the device's bearer token, through the proxy, and answers its result, a refresh and a cursor",
    result?.ok === true && result.data?.displayName === "Check Owner Renamed" && stored === "Check Owner Renamed" && write.body.refresh === true && typeof write.body.cursor === "string",
    JSON.stringify({ status: write.status, body: write.body, stored }),
  );

  const read = await call("ownSocialLinksAction", [], bearer);
  check("a read answers without a cursor", read.status === 200 && read.body.ok === true && !("cursor" in read.body), JSON.stringify(read));

  const none = await call("ownSocialLinksAction", []);
  check("without a bearer token the proxy refuses, before the handler", none.status === 401 && none.body.error === "Unauthorised", JSON.stringify(none));

  const cookie = await call("ownSocialLinksAction", [], { cookie: `uniiverse_session=${token}` });
  check("the session's own cookie does not open the endpoint", cookie.status === 401, JSON.stringify(cookie));

  const unknown = await call("loginAction", [], bearer);
  check("an action outside the catalogue is not found, and nothing runs", unknown.status === 404 && unknown.body.error === "unknown-action", JSON.stringify(unknown));

  // The minimum desktop version, in the proxy before the bearer check: an app below it is told so,
  // with the answer installed desktops rely on, whether or not it holds a session.
  const outdatedBody = (answer) => JSON.stringify(answer.body) === JSON.stringify({ ok: false, error: "outdated" });
  const old = await call("ownSocialLinksAction", [], { ...bearer, ...agent("1.0.0") });
  check(
    "an app below the minimum version gets 426 {ok:false,error:\"outdated\"}, not to be stored, with no Upgrade header",
    old.status === 426 && outdatedBody(old) && old.cacheControl === "no-store" && old.upgrade === null,
    JSON.stringify(old),
  );
  const oldSignedOut = await call("ownSocialLinksAction", [], agent("1.0.0"));
  check("and so does one with no session: the version is checked before the bearer", oldSignedOut.status === 426 && outdatedBody(oldSignedOut), JSON.stringify(oldSignedOut));
  const current = await call("ownSocialLinksAction", [], { ...bearer, ...agent(DESKTOP_VERSION) });
  check(`the current app (UNIIVERSE-Desktop/${DESKTOP_VERSION}) runs its call as before`, current.status === 200 && current.body.ok === true && !("cursor" in current.body), JSON.stringify(current));

  const answers = [write, read, none, cookie, unknown, old, oldSignedOut, current];
  check("no answer sets a cookie", answers.every((a) => a.setCookie === null), JSON.stringify(answers.map((a) => a.setCookie)));

  // The members' pictures for the desktop (src/app/api/desktop/images/), against the web's own route with the session's cookie,
  // and branding, which the shell fetches with no credentials. The check writes one made-up picture and one made-up logo.
  const png = await sharp({ create: { width: 320, height: 320, channels: 3, background: { r: 30, g: 60, b: 220 } } }).png().toBuffer();
  await db`INSERT INTO user_avatars (user_id, content_type, data) VALUES (${owner.id}, 'image/png', ${png})`;
  await db`INSERT INTO brand_assets (kind, content_type, data, width, height) VALUES ('logo', 'image/png', ${png}, 320, 320)`;
  const avatarPath = `/api/desktop/images/avatars/${owner.id}?v=1`;
  const avatar = await picture(avatarPath, bearer);
  const webAvatar = await picture(`/api/avatars/${owner.id}?v=1`, { cookie: `uniiverse_session=${token}` });
  check(
    "a member's picture answers the device's bearer token with image bytes, the web's route's own for the same session",
    avatar.status === 200 && /^image\/(png|webp)$/.test(avatar.type) && isImage(avatar.bytes) && webAvatar.status === 200 && avatar.type === webAvatar.type && avatar.bytes.equals(webAvatar.bytes),
    JSON.stringify({ status: avatar.status, type: avatar.type, length: avatar.bytes.length, web: { status: webAvatar.status, type: webAvatar.type, length: webAvatar.bytes.length } }),
  );
  const noBearer = await picture(avatarPath);
  check("without a bearer token the proxy refuses a member's picture, before the handler", noBearer.status === 401, JSON.stringify({ status: noBearer.status, type: noBearer.type }));
  const cookiePicture = await picture(avatarPath, { cookie: `uniiverse_session=${token}` });
  check("the session's own cookie does not open a member's picture", cookiePicture.status === 401, JSON.stringify({ status: cookiePicture.status, type: cookiePicture.type }));
  const logo = await picture("/api/branding/logo?v=1");
  check("branding answers with no credentials at all", logo.status === 200 && logo.type === "image/png" && logo.bytes.equals(png), JSON.stringify({ status: logo.status, type: logo.type, length: logo.bytes.length }));
  const pictures = [avatar, webAvatar, noBearer, cookiePicture, logo];
  check("no picture's answer sets a cookie", pictures.every((a) => a.setCookie === null), JSON.stringify(pictures.map((a) => a.setCookie)));

  // Revoked as the server revokes one (src/server/auth/sessions.ts): its row is deleted.
  await db`DELETE FROM sessions WHERE token_hash = ${tokenHash}`;
  const revoked = await call("ownSocialLinksAction", [], bearer);
  check("a revoked session is signed out by the handler", revoked.status === 401 && revoked.body.error === "signed-out", JSON.stringify(revoked));
  const revokedPicture = await picture(avatarPath, bearer);
  check("a revoked session is signed out of a member's picture by the handler, with an empty answer", revokedPicture.status === 401 && revokedPicture.bytes.length === 0, JSON.stringify({ status: revokedPicture.status, length: revokedPicture.bytes.length }));
} catch (error) {
  check("the check ran to the end", false, error instanceof Error ? error.message : String(error));
} finally {
  try {
    process.kill(-server.pid, "SIGTERM");
  } catch {
    // Already stopped.
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await db.end({ timeout: 5 });
  await admin.unsafe(`DROP DATABASE IF EXISTS "${NAME}" WITH (FORCE)`);
  await admin.end({ timeout: 5 });
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
