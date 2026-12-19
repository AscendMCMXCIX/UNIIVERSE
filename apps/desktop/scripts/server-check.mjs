/*
  The server check (PLAN-phase8 8b; its SC1 is phase 7's checks): the desktop's endpoints in a
  production build of the website, as it is deployed: `next start` with accounts required, on
  PostgreSQL, behind the website's own proxy (src/proxy.ts), started by the harness
  (scripts/local-server.mjs) on a database of the run's own. The endpoint's tests
  (tests/db/desktop-actions.test.ts) call its handler directly; this sends the same calls over HTTP,
  so the proxy, Next's request handling and the bundled action modules are all in the path
  (docs/2.0/decisions/0012-desktop-action-call.md, docs/2.0/TESTING.md). That includes the proxy's
  minimum desktop version (src/server/desktop/client-version.ts): an app older than it gets the 426
  installed desktops rely on, and the current app is let through.

  The harness's own checks come first: the server migrated its database as this checkout's
  migrations (compared by idx and hash); the six synthetic accounts are stored as their kinds (the
  five members, and the certification account switched on: 8w), and the inactive one is the
  website's deactivated account. Then SC1, phase 7's checks, through the
  harness's recording proxy, as the native check's local mode is to go (8c). Then the harness again:
  the proxy passed every request through and recorded its status and nothing of its values; next
  start answers again after a restart; and its stop ends its processes and drops the run's database.

  The order: the harness's checks, SC1–SC11, SC15–SC17, the harness's recording and restart, then
  SC13 and SC14, the throttle and the password-change limit, last (P8-ATK-6), and SC12 on
  everything the server printed, after them all. SC2 is 8d's (migration 0077 applied), SC3–SC5
  8e's (the two kinds of token, browsers refused, "Sign out of other devices"), SC6–SC9, SC12 and
  SC13 8g's (the desktop's sign-in, its refusals, the refresh, the sign-out; the server's output
  holds no token, password or username; the throttle), SC10, SC11 and SC14 8h's (a password change
  through the action call; a deactivation between two calls, through SQL and by an administrator;
  the password-change limit), and SC4 covers the session's paths since 8g. A member's desktop
  sessions are opened through the sign-in (POST /api/desktop/session), as the shell opens them; a
  website session for its cookie, and the rows a check makes by hand (SC3's, and the inactive
  member's, which cannot sign in), are written with SQL, as are SC11's deactivation through SQL and
  its administrator (a normal member made one: is_admin).

  SC15–SC17 are the certification account's (ADR 0021's D2; 8z), written in 8w, on the harness's
  certification kind: the account as 8z's module makes it, switched on by SQL in its format, with a
  window's password random per run. SC15, its sign-in in the open window answers 200 with
  certification (and so does its refresh); SC16, a write, a storing read and a plain read each answer
  403 certification, a member's picture and card banner an empty 403, and the account's row and every
  table's row count are unchanged; SC17, once the harness has closed the window by SQL as the Owner's
  "Switch off now" does, the refresh answers account-ended and the window's old password gets the
  generic refusal, a wrong password's answer exactly. Their verdicts are
  scripts/server-check-verdicts.mjs's, which its unit test holds to each way the server could
  answer otherwise. The whole check with them passed on Windows, 60 of 60 against next start on the
  image's PostgreSQL 17.12, in Desktop runs 50537823650 and 50546160029 (19 Dec 2026, at 87d9156
  and a34be94), and in the development container on PostgreSQL 16.15.

  Each check's requests carry an x-forwarded-for of their own from 198.51.100.0/24 (TEST-NET-2,
  RFC 5737): next start keeps the one a client sends, and the website's throttles key on it, so no
  check's attempts count against another's.

  Needs the website built (`pnpm build`) and a PostgreSQL server on loopback whose role may create
  databases: CHECK_DATABASE_URL, the local development server by default; on Windows the image's
  PostgreSQL 17 (the Desktop workflow's steps run by hand with local_server ticked). CHECK_PORT is
  next start's port (3299 by default); the recording proxy listens on the port after it. Nothing
  else is touched. It prints counts and booleans, and never a database URL, a username, a password,
  a token, a migration's tag or statement (ADR 0026), or the server's output as it was: the members
  are synthetic, their usernames and passwords random per run, and whatever it prints passes through
  hide(), which replaces each of them. The certification account's username is the module's own,
  "certification", which the server's answers name as an error code: its password is hidden, and its
  username, which is no secret, is not.

  Run from the repository root:
    node --no-warnings apps/desktop/scripts/server-check.mjs
  (--no-warnings: Node's notes that it strips the types of the website's .ts modules it imports)
  It exits 1 when any check fails.
*/
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import postgres from "postgres";
import sharp from "sharp";
import { decodeWire, encodeWire } from "../../../src/lib/action-wire.ts";
import { CERTIFICATION_RIGHTS } from "../../../src/server/auth/permissions.ts";
import { CERTIFICATION_ACCOUNT, MEMBER_KINDS, closeSyntheticWindow, createSyntheticMember, printableOutput, startLocalServer } from "./local-server.mjs";
import { kindsVerdict, sc15Verdict, sc16Calls, sc16Verdict, sc17Verdict } from "./server-check-verdicts.mjs";

const BASE = process.env.CHECK_DATABASE_URL ?? "postgres://uniiverse:uniiverse@127.0.0.1:5432/uniiverse";
const PORT = Number(process.env.CHECK_PORT ?? 3299);
/** The app's version (apps/desktop/package.json, the shell's single source), as its User-Agent names it. */
const DESKTOP_VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
/** The shell's User-Agent (src-tauri/src/server.rs) for a version. */
const agent = (version) => ({ "user-agent": `UNIIVERSE-Desktop/${version}` });
/** The app's version without build metadata: what a desktop session's row keeps of the shell's agent (session-endpoints.ts, storedDesktopAgent). */
const STORED_AGENT = `UNIIVERSE-Desktop/${DESKTOP_VERSION.split("+")[0]}`;
/** The shell's agent with build metadata and a comment after it, neither of which the row keeps (SC6). */
const SHELL_AGENT = { "user-agent": `${STORED_AGENT}+check.6 (Windows NT 10.0; Win64; x64) WebView2/131` };
/** Each check's own address, from TEST-NET-2: SC<n> takes 198.51.100.<n>, the harness's checks 198.51.100.100. */
const ADDRESS = {
  harness: "198.51.100.100",
  SC1: "198.51.100.1",
  SC3: "198.51.100.3",
  SC4: "198.51.100.4",
  SC5: "198.51.100.5",
  SC6: "198.51.100.6",
  SC7: "198.51.100.7",
  SC8: "198.51.100.8",
  SC9: "198.51.100.9",
  SC10: "198.51.100.10",
  SC11: "198.51.100.11",
  SC13: "198.51.100.13",
  SC14: "198.51.100.14",
  SC15: "198.51.100.15",
  SC16: "198.51.100.16",
  SC17: "198.51.100.17",
};
/** A desktop token anywhere in a text (src/server/auth/token-shape.ts). */
const DESKTOP_TOKEN_TEXT = /d1\.[A-Za-z0-9_-]{43}/;
const DAY_MS = 24 * 3_600_000;
/** The display name SC1's write gives the member. */
const RENAMED = "Check Member Renamed";

/** What is never printed: the run's tokens, passwords and usernames, and the database URL. */
const hidden = new Set([BASE]);
/** A wrong password, random per run: never a member's. */
const WRONG = randomBytes(18).toString("base64url");
hidden.add(WRONG);
/** A text as it may be printed: each of the run's secrets in it replaced. */
const hide = (text) =>
  [...hidden]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .reduce((done, secret) => done.split(secret).join("[hidden]"), String(text));

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(hide(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n      ${detail}`}`));
}

/** A token's hash as the website stores it (src/server/auth/sessions.ts). */
const hashOf = (token) => createHash("sha256").update(token).digest("hex");
/** A token of a kind (src/server/auth/token-shape.ts): "d1." or "s1.", then 43 base64url characters; never printed. */
function tokenOf(kind) {
  const token = `${kind}.${randomBytes(32).toString("base64url")}`;
  hidden.add(token);
  return token;
}

/**
 * One session row as the website stores it: its token's hash, never the token. `client` "desktop" is a
 * desktop session ("d1."), null a website session ("s1."), as src/server/auth/sessions.ts writes them.
 */
async function rowFor(sql, userId, client) {
  const token = tokenOf(client === "desktop" ? "d1" : "s1");
  const tokenHash = hashOf(token);
  await sql`INSERT INTO sessions (user_id, token_hash, expires_at, client) VALUES (${userId}, ${tokenHash}, now() + interval '1 hour', ${client})`;
  return { token, tokenHash, bearer: { authorization: `Bearer ${token}` } };
}

/**
 * A member signed in on a device, through the desktop's sign-in as the shell signs in, and in a
 * browser: the device's desktop session, whose bearer token opens the desktop's endpoints (`bearer`,
 * its row `tokenHash`, its end `expiresAt`), and a website session written with SQL, whose cookie
 * opens the website's own routes and never the desktop's (`cookie`, its row `webTokenHash`).
 */
async function sessionFor(sql, client, member) {
  const signedIn = await client.signIn(member);
  if (signedIn.status !== 200 || typeof signedIn.body?.token !== "string") throw new Error(`a check's sign-in answered ${signedIn.status}`);
  const token = signedIn.body.token;
  const web = await rowFor(sql, member.id, null);
  return { tokenHash: hashOf(token), bearer: { authorization: `Bearer ${token}` }, expiresAt: signedIn.body.expiresAt, cookie: { cookie: `uniiverse_session=${web.token}` }, webTokenHash: web.tokenHash };
}

/** Every request's status, in the order the checks sent them, to compare with what the recording proxy recorded. */
const sent = [];

/**
 * Requests as the shell sends them, from one check's own address, to `origin`, never following a
 * redirect. Each answer's status is kept, in order (`sent`). A desktop token an answer carries is
 * hidden as it is read, before anything can print it.
 */
function clientOf(origin, address) {
  async function request(path, init = {}) {
    const response = await fetch(`${origin}${path}`, { ...init, headers: { "x-forwarded-for": address, ...init.headers }, redirect: "manual", signal: AbortSignal.timeout(60_000) });
    sent.push(response.status);
    return response;
  }
  /** An answer read as JSON: its status, its body (or what of it could not be read), its text and its headers. */
  async function json(response) {
    const text = await response.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = { unreadable: text.slice(0, 200) };
    }
    if (typeof body?.token === "string") hidden.add(body.token);
    return { status: response.status, body, text, headers: response.headers, setCookie: response.headers.get("set-cookie"), cacheControl: response.headers.get("cache-control"), upgrade: response.headers.get("upgrade") };
  }
  /** One call: the action's exported name and its arguments through the wire. */
  const call = async (action, args, headers = {}) => json(await request("/api/desktop/actions/run", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ action, args: encodeWire(args) }) }));
  /** A picture as the shell's image cache asks for one (apps/desktop/src-tauri/src/images/): a GET with these headers. */
  async function picture(path, headers = {}) {
    const response = await request(path, { headers });
    return { status: response.status, type: response.headers.get("content-type") ?? "", bytes: Buffer.from(await response.arrayBuffer()), setCookie: response.headers.get("set-cookie") };
  }
  /** Any other request (a page, a browser's preflight): its status, its answer's headers and its body as text. */
  async function send(method, path, headers = {}) {
    const response = await request(path, { method, headers });
    return { status: response.status, headers: response.headers, text: await response.text() };
  }
  /** A POST to the sign-in as the shell sends one (src-tauri/src/server.rs, sign_in): JSON, the app's agent, and `body` as given. */
  const postSignIn = async (body, headers = {}) => json(await request("/api/desktop/session", { method: "POST", headers: { "content-type": "application/json", ...agent(DESKTOP_VERSION), ...headers }, body }));
  /** The sign-in with `who`'s username and password. */
  const signIn = (who, headers = {}) => postSignIn(JSON.stringify({ username: who.username, password: who.password }), headers);
  /** The refresh: GET /api/desktop/session with the app's agent and these headers. */
  const refresh = async (headers = {}) => json(await request("/api/desktop/session", { headers: { ...agent(DESKTOP_VERSION), ...headers } }));
  /** The sign-out as the shell sends it (server.rs, sign_out): POST with no body. */
  const signOut = async (headers = {}) => json(await request("/api/desktop/session/end", { method: "POST", headers: { ...agent(DESKTOP_VERSION), ...headers } }));
  return { call, picture, send, postSignIn, signIn, refresh, signOut };
}

/**
 * A synthetic account of `kind`, its password hidden before anything can print it, and its username
 * too, unless it is the certification account's: the module's own name, which the server's answers
 * name as an error code (403 certification), and no secret.
 */
async function syntheticMember(sql, kind) {
  const member = await createSyntheticMember(sql, { kind });
  if (member.kind !== "certification") hidden.add(member.username);
  hidden.add(member.password);
  return member;
}

/** Whether the bytes are a PNG or a WebP image: a stored PNG is served as itself or as its screen-sized copy. */
function isImage(bytes) {
  const png = bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const webp = bytes.length > 12 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP";
  return png || webp;
}

/** SC1: phase 7's checks, for `member` with `session`, through `client`. */
async function sc1({ sql, client, member, session }) {
  const { call, picture } = client;
  const { bearer, cookie } = session;
  const write = await call("changeDisplayNameAction", [RENAMED], bearer);
  const result = write.status === 200 && write.body.ok ? decodeWire(write.body.result) : null;
  const [{ display_name: stored }] = await sql`SELECT display_name FROM users WHERE id = ${member.id}`;
  check(
    "SC1 a write runs with the device's bearer token, through the proxy, and answers its result, a refresh and a cursor",
    result?.ok === true && result.data?.displayName === RENAMED && stored === RENAMED && write.body.refresh === true && typeof write.body.cursor === "string",
    JSON.stringify({ status: write.status, body: write.body, renamed: stored === RENAMED }),
  );

  const read = await call("ownSocialLinksAction", [], bearer);
  check("SC1 a read answers without a cursor", read.status === 200 && read.body.ok === true && !("cursor" in read.body), JSON.stringify(read));

  const none = await call("ownSocialLinksAction", []);
  check("SC1 without a bearer token the proxy refuses, before the handler", none.status === 401 && none.body.error === "Unauthorised", JSON.stringify(none));

  const withCookie = await call("ownSocialLinksAction", [], cookie);
  check("SC1 the member's website session's cookie does not open the endpoint", withCookie.status === 401, JSON.stringify(withCookie));

  const unknown = await call("loginAction", [], bearer);
  check("SC1 an action outside the catalogue is not found, and nothing runs", unknown.status === 404 && unknown.body.error === "unknown-action", JSON.stringify(unknown));

  // The minimum desktop version, in the proxy before the bearer check: an app below it is told so,
  // with the answer installed desktops rely on, whether or not it holds a session.
  const outdatedBody = (answer) => JSON.stringify(answer.body) === JSON.stringify({ ok: false, error: "outdated" });
  const old = await call("ownSocialLinksAction", [], { ...bearer, ...agent("1.0.0") });
  check(
    'SC1 an app below the minimum version gets 426 {ok:false,error:"outdated"}, not to be stored, with no Upgrade header',
    old.status === 426 && outdatedBody(old) && old.cacheControl === "no-store" && old.upgrade === null,
    JSON.stringify(old),
  );
  const oldSignedOut = await call("ownSocialLinksAction", [], agent("1.0.0"));
  check("SC1 and so does one with no session: the version is checked before the bearer", oldSignedOut.status === 426 && outdatedBody(oldSignedOut), JSON.stringify(oldSignedOut));
  const current = await call("ownSocialLinksAction", [], { ...bearer, ...agent(DESKTOP_VERSION) });
  check(`SC1 the current app (UNIIVERSE-Desktop/${DESKTOP_VERSION}) runs its call as before`, current.status === 200 && current.body.ok === true && !("cursor" in current.body), JSON.stringify(current));

  const answers = [write, read, none, withCookie, unknown, old, oldSignedOut, current];
  check("SC1 no answer sets a cookie", answers.every((a) => a.setCookie === null), JSON.stringify(answers.map((a) => a.setCookie)));

  // The members' pictures for the desktop (src/app/api/desktop/images/), against the web's own route with the session's cookie,
  // and branding, which the shell fetches with no credentials. The check writes one made-up picture and one made-up logo.
  const png = await sharp({ create: { width: 320, height: 320, channels: 3, background: { r: 30, g: 60, b: 220 } } }).png().toBuffer();
  await sql`INSERT INTO user_avatars (user_id, content_type, data) VALUES (${member.id}, 'image/png', ${png})`;
  await sql`INSERT INTO brand_assets (kind, content_type, data, width, height) VALUES ('logo', 'image/png', ${png}, 320, 320)`;
  const avatarPath = `/api/desktop/images/avatars/${member.id}?v=1`;
  const avatar = await picture(avatarPath, bearer);
  const webAvatar = await picture(`/api/avatars/${member.id}?v=1`, cookie);
  check(
    "SC1 a member's picture answers the device's bearer token with image bytes, the web's route's own for the member's website session",
    avatar.status === 200 && /^image\/(png|webp)$/.test(avatar.type) && isImage(avatar.bytes) && webAvatar.status === 200 && avatar.type === webAvatar.type && avatar.bytes.equals(webAvatar.bytes),
    JSON.stringify({ status: avatar.status, type: avatar.type, length: avatar.bytes.length, web: { status: webAvatar.status, type: webAvatar.type, length: webAvatar.bytes.length } }),
  );
  const noBearer = await picture(avatarPath);
  check("SC1 without a bearer token the proxy refuses a member's picture, before the handler", noBearer.status === 401, JSON.stringify({ status: noBearer.status, type: noBearer.type }));
  const cookiePicture = await picture(avatarPath, cookie);
  check("SC1 the member's website session's cookie does not open a member's picture", cookiePicture.status === 401, JSON.stringify({ status: cookiePicture.status, type: cookiePicture.type }));
  const logo = await picture("/api/branding/logo?v=1");
  check("SC1 branding answers with no credentials at all", logo.status === 200 && logo.type === "image/png" && logo.bytes.equals(png), JSON.stringify({ status: logo.status, type: logo.type, length: logo.bytes.length }));
  const pictures = [avatar, webAvatar, noBearer, cookiePicture, logo];
  check("SC1 no picture's answer sets a cookie", pictures.every((a) => a.setCookie === null), JSON.stringify(pictures.map((a) => a.setCookie)));

  // Revoked as the server revokes one (src/server/auth/sessions.ts): its row is deleted.
  await sql`DELETE FROM sessions WHERE token_hash = ${session.tokenHash}`;
  const revoked = await call("ownSocialLinksAction", [], bearer);
  check("SC1 a revoked session is signed out by the handler", revoked.status === 401 && revoked.body.error === "signed-out", JSON.stringify(revoked));
  const revokedPicture = await picture(avatarPath, bearer);
  check("SC1 a revoked session is signed out of a member's picture by the handler, with an empty answer", revokedPicture.status === 401 && revokedPicture.bytes.length === 0, JSON.stringify({ status: revokedPicture.status, length: revokedPicture.bytes.length }));
}

/** SC2 (8d): the server applied 0077 itself: sessions.client is nullable text, and the ledger records 0077 once. Counts and booleans only (ADR 0026). */
async function sc2({ sql }) {
  const [column] = await sql`SELECT data_type = 'text' AS text, is_nullable = 'YES' AS nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sessions' AND column_name = 'client'`;
  const [{ recorded }] = await sql`SELECT count(*)::int AS recorded FROM uniiverse_migrations WHERE left(tag, 5) = '0077_'`;
  check(
    "SC2 the server applied 0077: sessions.client is nullable text, and the ledger records 0077 once",
    column?.text === true && column?.nullable === true && recorded === 1,
    JSON.stringify({ column: !!column, text: column?.text === true, nullable: column?.nullable === true, recorded }),
  );
}

/**
 * SC3 (8e): the two kinds of token never overlap (server.md P2). The proxy reads the bearer's shape: a
 * website session's token is refused there. The handler reads the row's kind: a "d1." token whose row is
 * a website session's (made by hand: no code writes one) is signed out. And a "d1." token in the
 * website's cookie is sent to sign in, as no cookie at all is.
 */
async function sc3({ sql, client, member }) {
  const { call, picture, send } = client;
  const web = await rowFor(sql, member.id, null);
  const webBearer = await call("ownSocialLinksAction", [], web.bearer);
  const webBearerPicture = await picture(`/api/desktop/images/avatars/${member.id}?v=1`, web.bearer);
  check(
    "SC3 a website session's token as the bearer gets 401 at the proxy, before the handler, on the action call and a member's picture",
    webBearer.status === 401 && webBearer.body.error === "Unauthorised" && webBearerPicture.status === 401 && webBearerPicture.bytes.toString("utf8") === JSON.stringify({ error: "Unauthorised" }),
    JSON.stringify({ action: { status: webBearer.status, error: webBearer.body.error }, picture: { status: webBearerPicture.status, length: webBearerPicture.bytes.length } }),
  );

  const device = await rowFor(sql, member.id, "desktop");
  const accepted = await call("ownSocialLinksAction", [], device.bearer);
  check("SC3 a desktop row's token, written with SQL, is accepted", accepted.status === 200 && accepted.body.ok === true, JSON.stringify({ status: accepted.status, ok: accepted.body.ok }));

  const crossed = tokenOf("d1");
  await sql`INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (${member.id}, ${hashOf(crossed)}, now() + interval '1 hour')`;
  const crossedAnswer = await call("ownSocialLinksAction", [], { authorization: `Bearer ${crossed}` });
  check(
    "SC3 a d1. token whose row has client NULL passes the proxy and gets 401 signed-out from the handler",
    crossedAnswer.status === 401 && crossedAnswer.body.error === "signed-out",
    JSON.stringify({ status: crossedAnswer.status, error: crossedAnswer.body.error }),
  );

  const toLogin = (answer) => [302, 303, 307, 308].includes(answer.status) && new URL(answer.headers.get("location") ?? "/", "http://check.invalid").pathname === "/login";
  const desktopCookie = await send("GET", "/overview", { cookie: `uniiverse_session=${device.token}` });
  const webCookie = await send("GET", "/overview", { cookie: `uniiverse_session=${web.token}` });
  check(
    "SC3 a d1. token as the website's cookie is sent to /login by the proxy; the member's website session's is not",
    toLogin(desktopCookie) && !toLogin(webCookie),
    JSON.stringify({ desktop: { status: desktopCookie.status, login: toLogin(desktopCookie) }, web: { status: webCookie.status, login: toLogin(webCookie) } }),
  );
  // The desktop's paths' answers, for the check that none sets a cookie (the website's page may).
  return [webBearer, webBearerPicture, accepted, crossedAnswer];
}

/**
 * SC4 (8e, and 8g's session paths): a browser never reaches the desktop's endpoints (server.md P8): an
 * Origin (another site's, the website's own, or "null") or a Sec-Fetch-Site header gets 403, the
 * device's own bearer token, or the member's own password at the sign-in, notwithstanding, and a
 * browser's preflight gets no CORS header. Sec-Fetch-Mode alone says nothing about a browser (Node's
 * fetch sends it), so it passes.
 */
async function sc4({ sql, client, member, session, websiteOrigin }) {
  const { call, picture, send } = client;
  const avatarPath = `/api/desktop/images/avatars/${member.id}?v=1`;
  const browsers = {
    "another site's Origin": { origin: "https://example.com" },
    "the website's own Origin": { origin: websiteOrigin },
    "Origin null": { origin: "null" },
    "Sec-Fetch-Site cross-site": { "sec-fetch-site": "cross-site" },
    "Sec-Fetch-Site same-origin": { "sec-fetch-site": "same-origin" },
  };
  const answers = [];
  const refused = [];
  for (const [what, headers] of Object.entries(browsers)) {
    const action = await call("ownSocialLinksAction", [], { ...session.bearer, ...headers });
    const image = await picture(avatarPath, { ...session.bearer, ...headers });
    answers.push(action, image);
    refused.push({ what, action: action.status === 403 && action.body.error === "browser", picture: image.status === 403 });
  }
  check(
    "SC4 an Origin (another site's, the website's own, null) or a Sec-Fetch-Site header gets 403 on the action call and a member's picture, with the device's bearer token",
    refused.every((r) => r.action && r.picture),
    JSON.stringify(refused),
  );

  // The session's paths (8g): the sign-in with the member's own username and password, the refresh and
  // the sign-out with the device's bearer token. None opens or ends a session.
  const countRows = async () => (await sql`SELECT count(*)::int AS n FROM sessions WHERE user_id = ${member.id}`)[0].n;
  const rowsBefore = await countRows();
  const sessionRefused = [];
  const browserRefusal = (answer) => answer.status === 403 && answer.body?.error === "browser";
  for (const [what, headers] of Object.entries(browsers)) {
    const signIn = await client.signIn(member, headers);
    const refreshed = await client.refresh({ ...session.bearer, ...headers });
    const ended = await client.signOut({ ...session.bearer, ...headers });
    answers.push(signIn, refreshed, ended);
    sessionRefused.push({ what, signIn: browserRefusal(signIn), refresh: browserRefusal(refreshed), end: browserRefusal(ended) });
  }
  const rowsAfter = await countRows();
  check(
    "SC4 and on the session's paths: the sign-in with the member's own password, the refresh and the sign-out with the device's bearer token each get 403, and no session is opened or ended",
    sessionRefused.every((r) => r.signIn && r.refresh && r.end) && rowsAfter === rowsBefore,
    JSON.stringify({ refused: sessionRefused, rows: rowsAfter - rowsBefore }),
  );

  const modeAction = await call("ownSocialLinksAction", [], { ...session.bearer, "sec-fetch-mode": "cors" });
  const modePicture = await picture(avatarPath, { ...session.bearer, "sec-fetch-mode": "no-cors" });
  const modeRefresh = await client.refresh({ ...session.bearer, "sec-fetch-mode": "cors" });
  check(
    "SC4 Sec-Fetch-Mode alone passes, on the action call, a member's picture and the refresh",
    modeAction.status === 200 && modeAction.body.ok === true && modePicture.status === 200 && modeRefresh.status === 200,
    JSON.stringify({ action: modeAction.status, picture: modePicture.status, refresh: modeRefresh.status }),
  );

  const preflights = [];
  for (const [path, method] of [["/api/desktop/actions/run", "POST"], ["/api/desktop/session", "POST"], ["/api/desktop/session", "GET"], ["/api/desktop/session/end", "POST"]]) {
    const preflight = await send("OPTIONS", path, { origin: "https://example.com", "access-control-request-method": method, "access-control-request-headers": "authorization, content-type" });
    preflights.push({ path, method, status: preflight.status, cors: [...preflight.headers.keys()].filter((name) => name.startsWith("access-control-")), setCookie: preflight.headers.get("set-cookie") });
  }
  check(
    "SC4 a browser's preflight (OPTIONS with an Origin) gets 403 and no access-control-* header, on the action call and the session's paths",
    preflights.every((p) => p.status === 403 && p.cors.length === 0),
    JSON.stringify(preflights.map(({ path, method, status, cors }) => ({ path, method, status, cors }))),
  );
  return [...answers, modeAction, modePicture, modeRefresh, ...preflights];
}

/**
 * SC5 (8e): "Sign out of other devices", through the action call, keeps the calling device's desktop row
 * and deletes the member's other sessions of both kinds, counted by client; the other desktop row leaves
 * a note with the account's id (PLAN-phase8 K3), and its device is signed out (the account is active, so
 * not account-ended).
 */
async function sc5({ sql, client, member }) {
  // Two devices signed in through the sign-in, and the member's website session.
  const caller = await sessionFor(sql, client, member);
  const otherSignIn = await client.signIn(member);
  const other = { tokenHash: hashOf(String(otherSignIn.body?.token)), bearer: { authorization: `Bearer ${otherSignIn.body?.token}` } };
  const web = { tokenHash: caller.webTokenHash };
  const counted = async () => {
    const rows = await sql`SELECT count(*) FILTER (WHERE client = 'desktop')::int AS desktop, count(*) FILTER (WHERE client IS NULL)::int AS web FROM sessions WHERE user_id = ${member.id}`;
    return { desktop: rows[0].desktop, web: rows[0].web };
  };
  const before = await counted();
  const answer = await client.call("signOutOtherDevicesAction", [], caller.bearer);
  const result = answer.status === 200 && answer.body.ok ? decodeWire(answer.body.result) : null;
  const after = await counted();
  const [{ kept }] = await sql`SELECT count(*)::int AS kept FROM sessions WHERE token_hash = ${caller.tokenHash}`;
  const [{ noted }] = await sql`SELECT count(*)::int AS noted FROM ended_desktop_sessions WHERE token_hash = ${other.tokenHash} AND user_id = ${member.id}`;
  const [{ webNoted }] = await sql`SELECT count(*)::int AS "webNoted" FROM ended_desktop_sessions WHERE token_hash = ${web.tokenHash}`;
  check(
    "SC5 Sign out of other devices, through the action call, keeps the caller's desktop row and deletes the second desktop row and the web row (counted by client), noting the desktop one",
    result?.ok === true && before.desktop === 2 && before.web === 1 && after.desktop === 1 && after.web === 0 && kept === 1 && noted === 1 && webNoted === 0,
    JSON.stringify({ status: answer.status, ok: result?.ok, before, after, kept, noted, webNoted }),
  );
  const still = await client.call("ownSocialLinksAction", [], caller.bearer);
  const signedOut = await client.call("ownSocialLinksAction", [], other.bearer);
  check(
    "SC5 the calling device still answers; the other device is signed out, not told its account ended",
    still.status === 200 && still.body.ok === true && signedOut.status === 401 && signedOut.body.error === "signed-out",
    JSON.stringify({ caller: still.status, other: { status: signedOut.status, error: signedOut.body.error } }),
  );
}

/** What an answer on the session's paths carries besides its body: JSON, kept by no cache, no cookie, no CORS header. */
function headersOf(answer) {
  return {
    json: (answer.headers.get("content-type") ?? "").startsWith("application/json"),
    noStore: answer.cacheControl === "no-store",
    pragma: answer.headers.get("pragma") === "no-cache",
    noCookie: answer.setCookie === null,
    noCors: ![...answer.headers.keys()].some((name) => name.startsWith("access-control-")),
  };
}
const plainHeaders = (answer) => Object.values(headersOf(answer)).every(Boolean);
/** An answer's header names, sorted, without the date: what two answers' headers are compared by. */
const headerNames = (answer) => [...answer.headers.keys()].filter((name) => name !== "date").sort().join(",");
const countOf = async (rows) => (await rows)[0].n;

/**
 * SC6 (8g): the desktop's sign-in, as the shell signs in. 200 with the documented keys: a token of the
 * desktop's shape (hidden as it is read), the member's session, the server's five facts (the change
 * log's retention among them, PLAN-phase8 K4), and the server's time and the session's end in whole
 * milliseconds, 24 hours apart; JSON kept by no cache, no cookie, no CORS header. Its row is a desktop
 * row with the agent as the row keeps it (the shell's product and version, without build metadata or
 * anything after it), ending when the answer says. A temporary password and an unfinished setup sign
 * in too, and the session says so.
 */
async function sc6({ sql, client, members }) {
  const { normal, temporary, unfinished } = members;
  const answer = await client.signIn(normal, SHELL_AGENT);
  const { body } = answer;
  const token = typeof body?.token === "string" ? body.token : "";
  const [row] = token ? await sql`SELECT client, user_agent, (extract(epoch FROM expires_at) * 1000)::bigint AS ends FROM sessions WHERE token_hash = ${hashOf(token)}` : [];
  const timed = Number.isInteger(body?.serverTime) && Number.isInteger(body?.expiresAt);
  const shape = {
    status: answer.status === 200 && body?.ok === true,
    keys: Object.keys(body ?? {}).sort().join(",") === "expiresAt,facts,ok,serverTime,session,token",
    token: /^d1\.[A-Za-z0-9_-]{43}$/.test(token),
    member: body?.session?.userId === normal.id && body?.session?.username === normal.username,
    ready: body?.session?.mustChangePassword === false && body?.session?.setupComplete === true,
    facts: Object.keys(body?.facts ?? {}).sort().join(",") === "changeLogRetentionDays,defaultRiotPlatform,publicRiotData,riotConfigured,timeZone" && body?.facts?.changeLogRetentionDays === 30,
    times: timed && Math.abs(body.expiresAt - body.serverTime - DAY_MS) <= 1000 && Math.abs(body.serverTime - Date.now()) <= 120_000,
    row: row?.client === "desktop" && row?.user_agent === STORED_AGENT && Number(row?.ends) === body?.expiresAt,
    headers: plainHeaders(answer),
  };
  check(
    "SC6 the sign-in answers 200: the documented keys, a token of the desktop's shape, the member's session, the five facts, and its end 24 hours after the server's time, in milliseconds; no-store, Pragma, no cookie, no CORS header; the row is a desktop row with the stored agent, ending then",
    Object.values(shape).every(Boolean),
    JSON.stringify({ shape, headers: headersOf(answer) }),
  );

  const temporaryAnswer = await client.signIn(temporary);
  const unfinishedAnswer = await client.signIn(unfinished);
  check(
    "SC6 a temporary password signs in, and its session must change it; an unfinished setup signs in, and its session is not set up",
    temporaryAnswer.status === 200 && temporaryAnswer.body?.session?.mustChangePassword === true && unfinishedAnswer.status === 200 && unfinishedAnswer.body?.session?.mustChangePassword === false && unfinishedAnswer.body?.session?.setupComplete === false,
    JSON.stringify({ temporary: { status: temporaryAnswer.status, mustChange: temporaryAnswer.body?.session?.mustChangePassword }, unfinished: { status: unfinishedAnswer.status, setUp: unfinishedAnswer.body?.session?.setupComplete } }),
  );
  return { token, expiresAt: body?.expiresAt, answers: [answer, temporaryAnswer, unfinishedAnswer] };
}

/**
 * SC7 (8g): the sign-in's refusals. A wrong password gets 401 credentials, and the throttle counts it
 * (two auth_failures rows: the username's at the address, and the address's). An Authorization or a
 * Cookie header gets 400 bad-request, a media type other than JSON 415, a body over 4 KiB 413, a body
 * that is not JSON 400: none counted, none opening a session. An inactive member's own password and an
 * unknown username get the wrong password's answer exactly (server.md P6).
 */
async function sc7({ sql, client, member, inactive }) {
  const failures = () => countOf(sql`SELECT count(*)::int AS n FROM auth_failures`);
  const sessionsOf = () => countOf(sql`SELECT count(*)::int AS n FROM sessions WHERE user_id = ${member.id}`);
  const sessionsBefore = await sessionsOf();
  const before = await failures();
  const wrong = await client.signIn({ username: member.username, password: WRONG });
  const counted = (await failures()) - before;
  check(
    "SC7 a wrong password gets 401 credentials, and the throttle counts it: two auth_failures rows",
    wrong.status === 401 && wrong.body?.ok === false && wrong.body?.error === "credentials" && typeof wrong.body?.message === "string" && plainHeaders(wrong) && counted === 2,
    JSON.stringify({ status: wrong.status, error: wrong.body?.error, headers: headersOf(wrong), counted }),
  );

  const credentials = JSON.stringify({ username: member.username, password: member.password });
  const afterWrong = await failures();
  const refusals = [
    ["an Authorization header", await client.postSignIn(credentials, { authorization: "Bearer x" }), 400, "bad-request"],
    ["a Cookie header", await client.postSignIn(credentials, { cookie: "uniiverse_session=x" }), 400, "bad-request"],
    ["text/plain", await client.postSignIn(credentials, { "content-type": "text/plain" }), 415, "bad-request"],
    ["a body over 4 KiB", await client.postSignIn(JSON.stringify({ username: member.username, password: member.password, padding: "x".repeat(4096) })), 413, "too-large"],
    ["a body that is not JSON", await client.postSignIn("{"), 400, "bad-request"],
  ];
  const outcomes = refusals.map(([what, answer, status, error]) => ({ what, status: answer.status, refused: answer.status === status && answer.body?.ok === false && answer.body?.error === error && plainHeaders(answer) }));
  const uncounted = (await failures()) === afterWrong;
  const unopened = (await sessionsOf()) === sessionsBefore;
  check(
    "SC7 an Authorization or a Cookie header gets 400, text/plain 415, a body over 4 KiB 413, a body that is not JSON 400; none writes an auth_failures row or opens a session",
    outcomes.every((o) => o.refused) && uncounted && unopened,
    JSON.stringify({ outcomes, uncounted, unopened }),
  );

  const unknownName = `member-${randomBytes(6).toString("hex")}`;
  hidden.add(unknownName);
  const inactiveAnswer = await client.signIn(inactive);
  const unknownAnswer = await client.signIn({ username: unknownName, password: WRONG });
  const same = (answer) => answer.status === wrong.status && answer.text === wrong.text && headerNames(answer) === headerNames(wrong);
  const noneOpened = (await sessionsOf()) === sessionsBefore;
  check(
    "SC7 an inactive member's own password and an unknown username get the wrong password's answer: the same status, body and headers; and no session was opened",
    same(inactiveAnswer) && same(unknownAnswer) && noneOpened,
    JSON.stringify({ inactive: { status: inactiveAnswer.status, same: same(inactiveAnswer) }, unknown: { status: unknownAnswer.status, same: same(unknownAnswer) }, noneOpened }),
  );
  return [wrong, ...refusals.map(([, answer]) => answer), inactiveAnswer, unknownAnswer];
}

/**
 * SC8 (8g): the refresh. With SC6's token it answers 200: the member's session, the facts, the
 * server's time and the session's end, which has not moved (there is no renewal), and never a token.
 * An outdated app signs in (the sign-in is exempt from the minimum version, so the app can be told it
 * is outdated once it holds a session), but its refresh gets the 426.
 */
async function sc8({ client, member, signedIn }) {
  const answer = await client.refresh({ authorization: `Bearer ${signedIn.token}` });
  const { body } = answer;
  const shape = {
    status: answer.status === 200 && body?.ok === true,
    keys: Object.keys(body ?? {}).sort().join(",") === "expiresAt,facts,ok,serverTime,session",
    member: body?.session?.userId === member.id,
    facts: body?.facts?.changeLogRetentionDays === 30,
    unmoved: Number.isInteger(body?.expiresAt) && body.expiresAt === signedIn.expiresAt && Number.isInteger(body?.serverTime),
    noToken: !DESKTOP_TOKEN_TEXT.test(answer.text),
    headers: plainHeaders(answer),
  };
  check(
    "SC8 the refresh answers 200 with no token: the member's session, the facts, the server's time and the session's end, unmoved since the sign-in",
    Object.values(shape).every(Boolean),
    JSON.stringify({ shape, headers: headersOf(answer) }),
  );

  const old = agent("1.0.0");
  const oldSignIn = await client.signIn(member, old);
  const oldRefresh = await client.refresh({ authorization: `Bearer ${oldSignIn.body?.token}`, ...old });
  check(
    'SC8 an outdated app signs in (200), but its refresh gets 426 {ok:false,error:"outdated"}',
    oldSignIn.status === 200 && typeof oldSignIn.body?.token === "string" && oldRefresh.status === 426 && JSON.stringify(oldRefresh.body) === JSON.stringify({ ok: false, error: "outdated" }),
    JSON.stringify({ signIn: oldSignIn.status, refresh: oldRefresh.status, body: oldRefresh.body }),
  );
  return [answer, oldSignIn, oldRefresh];
}

/**
 * SC9 (8g): the sign-out. A device signs in, refreshes and signs out: 200 { ok: true }, its row gone and
 * no note left (the PC ended the session itself: it is never told its account ended). Its bearer token
 * then gets 401 signed-out, at the refresh and the action call, and a repeat of the sign-out gets 200
 * again, as the shell repeats one that never reached the server.
 */
async function sc9({ sql, client, member }) {
  const signedIn = await client.signIn(member);
  const token = String(signedIn.body?.token);
  const bearer = { authorization: `Bearer ${token}` };
  const refreshed = await client.refresh(bearer);
  const ended = await client.signOut(bearer);
  const rows = await countOf(sql`SELECT count(*)::int AS n FROM sessions WHERE token_hash = ${hashOf(token)}`);
  const noted = await countOf(sql`SELECT count(*)::int AS n FROM ended_desktop_sessions WHERE token_hash = ${hashOf(token)}`);
  const endedOk = (answer) => answer.status === 200 && JSON.stringify(answer.body) === JSON.stringify({ ok: true }) && plainHeaders(answer);
  check(
    "SC9 the sign-out answers 200 {ok:true}: the session's row is gone, and no note is left",
    signedIn.status === 200 && refreshed.status === 200 && endedOk(ended) && rows === 0 && noted === 0,
    JSON.stringify({ signIn: signedIn.status, refresh: refreshed.status, end: ended.status, body: ended.body, rows, noted }),
  );
  const afterRefresh = await client.refresh(bearer);
  const afterAction = await client.call("ownSocialLinksAction", [], bearer);
  check(
    "SC9 then the device's bearer token gets 401 signed-out, at the refresh and the action call",
    afterRefresh.status === 401 && afterRefresh.body?.error === "signed-out" && afterAction.status === 401 && afterAction.body?.error === "signed-out",
    JSON.stringify({ refresh: { status: afterRefresh.status, error: afterRefresh.body?.error }, action: { status: afterAction.status, error: afterAction.body?.error } }),
  );
  const again = await client.signOut(bearer);
  check("SC9 a repeat of the sign-out answers 200 {ok:true}", endedOk(again), JSON.stringify({ status: again.status, body: again.body }));
  return [signedIn, refreshed, ended, afterRefresh, afterAction, again];
}

/** A desktop session opened through the sign-in: its bearer token and its row's hash (the token itself is hidden as it is read). */
async function desktopSession(client, member) {
  const signedIn = await client.signIn(member);
  if (signedIn.status !== 200 || typeof signedIn.body?.token !== "string") throw new Error(`a check's sign-in answered ${signedIn.status}`);
  return { tokenHash: hashOf(signedIn.body.token), bearer: { authorization: `Bearer ${signedIn.body.token}` } };
}
/** An action call's result as the action returned it, or null for a call refused before the action. */
const resultOf = (answer) => (answer.status === 200 && answer.body?.ok === true ? decodeWire(answer.body.result) : null);
/** A password, random per run, hidden before anything can print it. */
function newPassword() {
  const password = randomBytes(18).toString("base64url");
  hidden.add(password);
  return password;
}

/**
 * SC10 (8h): a password change through the action call, with desktop session A (server.md §3.13; the
 * keep-fix, PLAN-phase8 8e). A stays; the member's other desktop session B and the website session
 * end, B noted with the account's id (K3), and neither A nor the website session noted, all by their
 * rows' hashes. A answers on; B is signed out, not told its account ended (the account is active).
 * The new password signs in, and the old one gets 401 credentials.
 */
async function sc10({ sql, client, member }) {
  const a = await sessionFor(sql, client, member);
  const b = await desktopSession(client, member);
  const next = newPassword();
  const answer = await client.call("changeOwnPasswordAction", [{ current: member.password, next, confirm: next }], a.bearer);
  const result = resultOf(answer);
  const rowsOf = (hash) => countOf(sql`SELECT count(*)::int AS n FROM sessions WHERE token_hash = ${hash}`);
  const notesOf = (hash) => countOf(sql`SELECT count(*)::int AS n FROM ended_desktop_sessions WHERE token_hash = ${hash}`);
  const rows = { a: await rowsOf(a.tokenHash), b: await rowsOf(b.tokenHash), web: await rowsOf(a.webTokenHash), member: await countOf(sql`SELECT count(*)::int AS n FROM sessions WHERE user_id = ${member.id}`) };
  const notes = {
    a: await notesOf(a.tokenHash),
    b: await countOf(sql`SELECT count(*)::int AS n FROM ended_desktop_sessions WHERE token_hash = ${b.tokenHash} AND user_id = ${member.id}`),
    web: await notesOf(a.webTokenHash),
  };
  check(
    "SC10 a password change through the action call with desktop session A keeps A, and ends desktop session B and the website session (by their rows' hashes); B is noted with the account's id, A and the website session are not",
    result?.ok === true && rows.a === 1 && rows.b === 0 && rows.web === 0 && rows.member === 1 && notes.a === 0 && notes.b === 1 && notes.web === 0,
    JSON.stringify({ status: answer.status, ok: result?.ok ?? null, rows, notes }),
  );

  const kept = await client.call("ownSocialLinksAction", [], a.bearer);
  const keptRefresh = await client.refresh(a.bearer);
  const endedRefresh = await client.refresh(b.bearer);
  const endedAction = await client.call("ownSocialLinksAction", [], b.bearer);
  const endedPicture = await client.picture(`/api/desktop/images/avatars/${member.id}?v=1`, b.bearer);
  check(
    "SC10 then A answers, at the action call and the refresh; B gets 401 signed-out at the refresh and the action call, and an empty 401 for a member's picture",
    kept.status === 200 && kept.body.ok === true && keptRefresh.status === 200 && endedRefresh.status === 401 && endedRefresh.body?.error === "signed-out" && endedAction.status === 401 && endedAction.body?.error === "signed-out" && endedPicture.status === 401 && endedPicture.bytes.length === 0,
    JSON.stringify({ a: { action: kept.status, refresh: keptRefresh.status }, b: { refresh: endedRefresh.status, error: endedRefresh.body?.error, action: endedAction.status, actionError: endedAction.body?.error, picture: endedPicture.status, length: endedPicture.bytes.length } }),
  );

  const withNew = await client.signIn({ username: member.username, password: next });
  const withOld = await client.signIn(member);
  check(
    "SC10 the new password signs in (200), and the old one gets 401 credentials",
    withNew.status === 200 && typeof withNew.body?.token === "string" && withOld.status === 401 && withOld.body?.error === "credentials",
    JSON.stringify({ new: withNew.status, old: { status: withOld.status, error: withOld.body?.error } }),
  );
  return [answer, kept, keptRefresh, endedRefresh, endedAction, endedPicture, withNew, withOld];
}

/**
 * SC11 (8h): a deactivation between two calls (server.md P4, §3.13), on members of its own. Through
 * SQL, as an operator might: the account's is_active is read on every request, so the device's next
 * call gets 401 at once, signed out (an SQL change writes no note), and its row is left as it was.
 * Through the application, as an administrator deactivates an account (setAccountActiveAction, through
 * the action call with the administrator's own desktop session): the account's sessions of both kinds
 * end in the same transaction, the desktop one noted with the account's id and the website one not,
 * so the device's next call is told its account ended (PLAN-phase8 K3), at the action call and the
 * refresh, and a member's picture gets an empty 401. The administrator is a normal member made one
 * with SQL (is_admin), as Admin's "administrator" switch stores it.
 */
async function sc11({ sql, client, bySql, byAdmin, administrator }) {
  const avatarOf = (member) => `/api/desktop/images/avatars/${member.id}?v=1`;
  const first = await desktopSession(client, bySql);
  const before = await client.call("ownSocialLinksAction", [], first.bearer);
  await sql`UPDATE users SET is_active = false WHERE id = ${bySql.id}`;
  const action = await client.call("ownSocialLinksAction", [], first.bearer);
  const refreshed = await client.refresh(first.bearer);
  const picture = await client.picture(avatarOf(bySql), first.bearer);
  const left = await countOf(sql`SELECT count(*)::int AS n FROM sessions WHERE token_hash = ${first.tokenHash}`);
  const noted = await countOf(sql`SELECT count(*)::int AS n FROM ended_desktop_sessions WHERE token_hash = ${first.tokenHash}`);
  check(
    "SC11 a deactivation through SQL between two calls: the first answers 200, the next gets 401 signed-out at once, at the action call and the refresh, and an empty 401 for a member's picture; the row is left, and nothing is noted",
    before.status === 200 && before.body.ok === true && action.status === 401 && action.body?.error === "signed-out" && refreshed.status === 401 && refreshed.body?.error === "signed-out" && picture.status === 401 && picture.bytes.length === 0 && left === 1 && noted === 0,
    JSON.stringify({ before: before.status, action: { status: action.status, error: action.body?.error }, refresh: { status: refreshed.status, error: refreshed.body?.error }, picture: { status: picture.status, length: picture.bytes.length }, left, noted }),
  );

  await sql`UPDATE users SET is_admin = true WHERE id = ${administrator.id}`;
  const admin = await desktopSession(client, administrator);
  const member = await sessionFor(sql, client, byAdmin);
  const live = await client.call("ownSocialLinksAction", [], member.bearer);
  const answer = await client.call("setAccountActiveAction", [byAdmin.id, false], admin.bearer);
  const result = resultOf(answer);
  const [{ active }] = await sql`SELECT is_active AS active FROM users WHERE id = ${byAdmin.id}`;
  const rows = await countOf(sql`SELECT count(*)::int AS n FROM sessions WHERE user_id = ${byAdmin.id}`);
  const desktopNoted = await countOf(sql`SELECT count(*)::int AS n FROM ended_desktop_sessions WHERE token_hash = ${member.tokenHash} AND user_id = ${byAdmin.id}`);
  const webNoted = await countOf(sql`SELECT count(*)::int AS n FROM ended_desktop_sessions WHERE token_hash = ${member.webTokenHash}`);
  check(
    "SC11 an administrator's deactivation through the action call, between two of the member's calls: the account is inactive, its desktop and website sessions are gone, and the desktop one is noted with the account's id, the website one not",
    live.status === 200 && live.body.ok === true && result?.ok === true && active === false && rows === 0 && desktopNoted === 1 && webNoted === 0,
    JSON.stringify({ live: live.status, status: answer.status, ok: result?.ok ?? null, active, rows, desktopNoted, webNoted }),
  );
  const endedAction = await client.call("ownSocialLinksAction", [], member.bearer);
  const endedRefresh = await client.refresh(member.bearer);
  const endedPicture = await client.picture(avatarOf(byAdmin), member.bearer);
  check(
    "SC11 then the member's device is told its account ended: 401 account-ended at the action call and the refresh, and an empty 401 for a member's picture",
    endedAction.status === 401 && endedAction.body?.error === "account-ended" && endedRefresh.status === 401 && endedRefresh.body?.error === "account-ended" && endedPicture.status === 401 && endedPicture.bytes.length === 0,
    JSON.stringify({ action: { status: endedAction.status, error: endedAction.body?.error }, refresh: { status: endedRefresh.status, error: endedRefresh.body?.error }, picture: { status: endedPicture.status, length: endedPicture.bytes.length } }),
  );
  return [before, action, refreshed, picture, live, answer, endedAction, endedRefresh, endedPicture];
}

/** A sign-in's Retry-After header, as text ("" when there is none). */
const retryAfter = (answer) => answer.headers.get("retry-after") ?? "";
/** A sign-in refused by the throttle: 429 throttled, with a Retry-After in whole seconds, within the 15 minutes, that the body repeats, and the session paths' plain headers. */
const throttled = (answer) =>
  answer.status === 429 && answer.body?.ok === false && answer.body?.error === "throttled" && typeof answer.body?.message === "string" && /^[1-9][0-9]*$/.test(retryAfter(answer)) && Number(retryAfter(answer)) === answer.body?.retryAfter && answer.body.retryAfter <= 900 && plainHeaders(answer);

/**
 * SC13 (8g), with SC14 the last checks before the output's search: the sign-in's throttle, the
 * website's own (src/server/auth/throttle.ts), on a member and an address of its own. 8 wrong
 * passwords get 401 credentials; the 9th attempt gets 429 throttled, with a Retry-After in whole
 * seconds, within the 15 minutes, that the body repeats; and the right password then gets 429 too,
 * opening nothing.
 */
async function sc13({ sql, client, member }) {
  const wrongs = [];
  for (let attempt = 0; attempt < 8; attempt += 1) wrongs.push(await client.signIn({ username: member.username, password: WRONG }));
  const ninth = await client.signIn({ username: member.username, password: WRONG });
  const right = await client.signIn(member);
  const rows = await countOf(sql`SELECT count(*)::int AS n FROM sessions WHERE user_id = ${member.id}`);
  check(
    "SC13 8 wrong passwords from one address get 401 credentials; the 9th attempt gets 429 throttled, with a Retry-After in seconds, within 15 minutes, that the body repeats",
    wrongs.every((answer) => answer.status === 401 && answer.body?.error === "credentials") && throttled(ninth),
    JSON.stringify({ wrong: wrongs.map((answer) => answer.status), ninth: { status: ninth.status, error: ninth.body?.error, retryAfter: retryAfter(ninth) } }),
  );
  check("SC13 the right password then gets 429 too, and no session is opened", throttled(right) && rows === 0, JSON.stringify({ status: right.status, error: right.body?.error, rows }));
  return [...wrongs, ninth, right];
}

/**
 * SC14 (8h), last before the output's search: the password-change limit (server.md P15, §3.14;
 * PLAN-phase8 8f). Checking the current password draws on the sign-in's budget, the account's at the
 * address and the address's, so the two entrances share one: on a member and an address of its own,
 * signed in first, 4 wrong passwords at the sign-in (401 credentials) and 4 wrong current passwords at
 * the password change (each refused as incorrect) leave the 9th attempt refused on either entrance,
 * the right password notwithstanding. The password change answers the throttle's "Too many failed
 * attempts" and changes nothing; the sign-in gets 429 throttled and opens nothing.
 */
async function sc14({ sql, client, member }) {
  const device = await desktopSession(client, member);
  const passwordHash = async () => (await sql`SELECT password_hash AS hash FROM users WHERE id = ${member.id}`)[0].hash;
  const sessionsOf = () => countOf(sql`SELECT count(*)::int AS n FROM sessions WHERE user_id = ${member.id}`);
  const hashBefore = await passwordHash();
  const sessionsBefore = await sessionsOf();
  const next = newPassword();
  const change = (current) => client.call("changeOwnPasswordAction", [{ current, next, confirm: next }], device.bearer);

  const wrongSignIns = [];
  for (let attempt = 0; attempt < 4; attempt += 1) wrongSignIns.push(await client.signIn({ username: member.username, password: WRONG }));
  const wrongChanges = [];
  for (let attempt = 0; attempt < 4; attempt += 1) wrongChanges.push(await change(WRONG));
  check(
    "SC14 4 wrong passwords at the sign-in get 401 credentials, and 4 wrong current passwords at the password change, through the action call, are each refused as incorrect",
    wrongSignIns.every((answer) => answer.status === 401 && answer.body?.error === "credentials") && wrongChanges.every((answer) => resultOf(answer)?.ok === false && resultOf(answer)?.error === "Current password is incorrect."),
    JSON.stringify({ signIn: wrongSignIns.map((answer) => answer.status), change: wrongChanges.map((answer) => ({ status: answer.status, ok: resultOf(answer)?.ok ?? null, error: resultOf(answer)?.error ?? null })) }),
  );

  const ninthChange = await change(member.password);
  const ninthResult = resultOf(ninthChange);
  const ninthSignIn = await client.signIn(member);
  const unchanged = (await passwordHash()) === hashBefore;
  const sessionsAfter = await sessionsOf();
  check(
    "SC14 then the 9th attempt is refused on either entrance, with the right password: the password change answers the throttle's refusal and changes nothing, and the sign-in gets 429 throttled and opens no session",
    ninthResult?.ok === false && /^Too many failed attempts\./.test(String(ninthResult?.error)) && unchanged && throttled(ninthSignIn) && sessionsAfter === sessionsBefore,
    JSON.stringify({ change: { status: ninthChange.status, ok: ninthResult?.ok ?? null, throttled: /^Too many failed attempts\./.test(String(ninthResult?.error)) }, unchanged, signIn: { status: ninthSignIn.status, error: ninthSignIn.body?.error, retryAfter: retryAfter(ninthSignIn) }, sessions: sessionsAfter - sessionsBefore }),
  );
  return [...wrongSignIns, ...wrongChanges, ninthChange, ninthSignIn];
}

/**
 * The synthetic accounts as the database stores them (server-check-verdicts.d.mts, KindRow): each kind's
 * flags, the profile, the password hash (the website's format, or none), and the certification window:
 * how many, its hash's format, open by the database's clock, and its length the module's.
 */
async function storedKinds(sql, members) {
  return sql`
    SELECT u.id, u.is_active AS active, u.must_change_password AS must_change, coalesce(u.temporary_password_expires_at > now(), false) AS expires_ahead,
      u.setup_completed_at IS NOT NULL AS set_up, u.role = 'player' AS player, p.id IS NOT NULL AS profile, u.password_hash LIKE 'scrypt$16384$%' AS hashed,
      u.password_hash IS NULL AS no_hash, u.is_admin AS admin, coalesce(u.certification, false) AS certification,
      (SELECT count(*)::int FROM certification_windows w WHERE w.user_id = u.id) AS windows,
      (SELECT w.password_hash LIKE 'scrypt$16384$%' FROM certification_windows w WHERE w.user_id = u.id) AS window_hashed,
      coalesce((SELECT w.ends_at > now() FROM certification_windows w WHERE w.user_id = u.id), false) AS open,
      coalesce((SELECT w.ends_at = w.opened_at + ${CERTIFICATION_ACCOUNT.windowDays}::double precision * interval '1 day' FROM certification_windows w WHERE w.user_id = u.id), false) AS week
    FROM users u LEFT JOIN players p ON p.id = u.player_id WHERE u.id = ANY(${members.map((m) => m.id)}::uuid[])`;
}

/** Every table's row count in the run's database (its public schema), by the table's name: what SC16 compares before and after. */
async function rowCounts(sql) {
  const rows = await sql`
    SELECT table_name AS name, (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text::int AS n
    FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`;
  return Object.fromEntries(rows.map((row) => [row.name, row.n]));
}

/** The session paths' answer as the verdicts read it: its status, its body, and whether its headers are the plain ones. */
const sessionAnswer = (answer) => ({ status: answer.status, body: answer.body, plain: plainHeaders(answer) });

/**
 * SC15 (8z): the certification account's sign-in in an open window answers 200 with certification:
 * the documented keys, a token of the desktop's shape (hidden as it is read), the account's fixed
 * session (the four views, no administrator, no profile, no password), the plain headers, and a
 * desktop row; and its refresh answers it too, so that SC17's account-ended is the close's doing.
 * Gives the session, for SC16 and SC17.
 */
async function sc15({ sql, client, account }) {
  const signIn = await client.signIn(account);
  const token = typeof signIn.body?.token === "string" ? signIn.body.token : "";
  const [row] = token ? await sql`SELECT client FROM sessions WHERE token_hash = ${hashOf(token)}` : [];
  const bearer = { authorization: `Bearer ${token}` };
  const refresh = await client.refresh(bearer);
  const verdict = sc15Verdict({ signIn: sessionAnswer(signIn), refresh: sessionAnswer(refresh), accountId: account.id, rowClient: row?.client ?? null, rights: CERTIFICATION_RIGHTS });
  check(
    "SC15 the certification account's sign-in in an open window answers 200 with certification: the documented keys, a desktop token, the account's fixed session (the four views, no administrator, no profile, no password), plain headers and a desktop row; its refresh answers it too",
    verdict.ok,
    JSON.stringify(verdict.detail),
  );
  return { tokenHash: token ? hashOf(token) : null, bearer, answers: [signIn, refresh] };
}

/**
 * SC16 (8z): with SC15's session, a write, a storing read and a plain read (sc16Calls) each answer 403
 * {ok:false,error:"certification"}; `member`'s picture (SC1 stored one) and card banner each answer an
 * empty 403; the account's row (a fingerprint, compared and never printed) and every table's row count
 * are unchanged; and no answer sets a cookie.
 */
async function sc16({ sql, client, account, member, session }) {
  const rowOf = async () => (await sql`SELECT md5(to_jsonb(u)::text) AS row FROM users u WHERE u.id = ${account.id}`)[0]?.row ?? null;
  const before = { row: await rowOf(), counts: await rowCounts(sql) };
  const answers = [];
  const calls = [];
  for (const call of sc16Calls(member.playerId)) {
    const answer = await client.call(call.action, call.args, session.bearer);
    answers.push(answer);
    calls.push({ what: call.what, status: answer.status, body: answer.body, cookie: answer.setCookie !== null });
  }
  const pictures = [];
  for (const [what, path] of [
    ["a member's picture", `/api/desktop/images/avatars/${member.id}?v=1`],
    ["a member's card banner", `/api/desktop/images/card-banners/${member.playerId}?v=1`],
  ]) {
    const answer = await client.picture(path, session.bearer);
    answers.push(answer);
    pictures.push({ what, status: answer.status, length: answer.bytes.length, cookie: answer.setCookie !== null });
  }
  const after = { row: await rowOf(), counts: await rowCounts(sql) };
  const verdict = sc16Verdict({ calls, pictures, row: { before: before.row, after: after.row }, counts: { before: before.counts, after: after.counts } });
  check(
    "SC16 the certification account's write, storing read and plain read each answer 403 certification, a member's picture and card banner an empty 403; the account's row and every table's row count are unchanged, and no answer sets a cookie",
    verdict.ok,
    JSON.stringify(verdict.detail),
  );
  return answers;
}

/**
 * SC17 (8z): the harness closes the window by SQL as the Owner's "Switch off now" does
 * (closeSyntheticWindow): SC15's session ends, noted with the account's id, the account is inactive
 * and its window gone. Then the refresh with SC15's token answers 401 account-ended, and the window's
 * old password gets a wrong password's answer exactly: the same status, body and header names.
 */
async function sc17({ sql, client, account, signedIn }) {
  const close = await closeSyntheticWindow(sql);
  const [after] = await sql`
    SELECT u.is_active AS active,
      (SELECT count(*)::int FROM certification_windows w WHERE w.user_id = u.id) AS windows,
      (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id) AS sessions,
      (SELECT count(*)::int FROM ended_desktop_sessions e WHERE e.token_hash = ${signedIn.tokenHash ?? ""} AND e.user_id = u.id) AS noted
    FROM users u WHERE u.id = ${account.id}`;
  const refresh = await client.refresh(signedIn.bearer);
  const old = await client.signIn(account);
  const wrong = await client.signIn({ username: account.username, password: WRONG });
  const signInSeen = (answer) => ({ status: answer.status, body: answer.body, text: answer.text, names: headerNames(answer) });
  const verdict = sc17Verdict({ close, after: after ?? { active: null, windows: null, sessions: null, noted: null }, refresh: { status: refresh.status, body: refresh.body }, old: signInSeen(old), wrong: signInSeen(wrong) });
  check(
    "SC17 once the harness closed the window (SC15's session ended and noted, the account off, its window gone), the refresh answers 401 account-ended and the old password gets the generic refusal, a wrong password's answer exactly",
    verdict.ok,
    JSON.stringify(verdict.detail),
  );
  return [refresh, old, wrong];
}

const notes = [];
let server = null;
let stopping = null;
const stop = () => (stopping ??= server ? server.stop() : Promise.resolve());
// Interrupted (Ctrl+C, or the step's limit): the server is ended and the run's database dropped first.
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => void stop().finally(() => process.exit(130)));

try {
  server = await startLocalServer({ databaseUrl: BASE, port: PORT, record: { port: PORT + 1 }, note: (line) => notes.push(line) });
  console.log(`PostgreSQL ${server.version}; next start behind the harness's recording proxy, on a database of the run's own`);
  const { sql, ledger } = server;

  check(
    `harness: the server migrated its database as this checkout's migrations, compared by idx and hash (${ledger.recorded} of ${ledger.migrations} recorded)`,
    ledger.migrations > 0 && ledger.recorded === ledger.migrations && ledger.pending.length === 0 && ledger.changed.length === 0 && ledger.unknown === 0,
    JSON.stringify(ledger),
  );

  const members = [];
  for (const kind of Object.keys(MEMBER_KINDS)) members.push(await syntheticMember(sql, kind));
  const kinds = kindsVerdict(members, await storedKinds(sql, members), MEMBER_KINDS);
  check(
    `harness: the six synthetic accounts are stored as their kinds (${Object.keys(MEMBER_KINDS).join(", ")}): each member a player with a profile and the website's password hash, the administrator with is_admin; the certification account with neither, switched on, its window open for 7 days and hashed as the website hashes`,
    kinds.ok,
    JSON.stringify(kinds.detail),
  );

  const byKind = Object.fromEntries(members.map((member) => [member.kind, member]));
  const harness = clientOf(server.origin, ADDRESS.harness);
  // The inactive member cannot sign in, so its desktop row is written by hand.
  const inactiveSession = await rowFor(sql, byKind.inactive.id, "desktop");
  const deactivated = await harness.call("ownSocialLinksAction", [], inactiveSession.bearer);
  check("harness: the inactive member is the website's deactivated account: its session is signed out at the action call", deactivated.status === 401 && deactivated.body.error === "signed-out", JSON.stringify(deactivated));

  // SC1, for the normal member; SC2–SC5 (8d, 8e); SC6–SC9 (8g); SC10 and SC11 (8h); SC15–SC17 (8z,
  // the certification account's). (SC13 and SC14, the throttle and the password-change limit, last;
  // then SC12, the search of the server's output.)
  const normal = byKind.normal;
  const sc1Client = clientOf(server.origin, ADDRESS.SC1);
  await sc1({ sql, client: sc1Client, member: normal, session: await sessionFor(sql, sc1Client, normal) });
  await sc2({ sql });
  const sc3Answers = await sc3({ sql, client: clientOf(server.origin, ADDRESS.SC3), member: normal });
  const sc4Client = clientOf(server.origin, ADDRESS.SC4);
  const sc4Answers = await sc4({ sql, client: sc4Client, member: normal, session: await sessionFor(sql, sc4Client, normal), websiteOrigin: server.origin });
  const desktopAnswers = [...sc3Answers, ...sc4Answers];
  check("SC3 and SC4: no answer on the desktop's paths sets a cookie", desktopAnswers.every((a) => a.setCookie === null), JSON.stringify(desktopAnswers.map((a) => a.setCookie !== null)));
  // SC5 on a member of its own, so its counts are its sessions alone.
  await sc5({ sql, client: clientOf(server.origin, ADDRESS.SC5), member: await syntheticMember(sql, "normal") });

  const signedIn = await sc6({ sql, client: clientOf(server.origin, ADDRESS.SC6), members: byKind });
  const sc7Answers = await sc7({ sql, client: clientOf(server.origin, ADDRESS.SC7), member: normal, inactive: byKind.inactive });
  const sc8Answers = await sc8({ client: clientOf(server.origin, ADDRESS.SC8), member: normal, signedIn });
  const sc9Answers = await sc9({ sql, client: clientOf(server.origin, ADDRESS.SC9), member: normal });
  const sessionAnswers = [...signedIn.answers, ...sc7Answers, ...sc8Answers, ...sc9Answers];
  const crossing = sessionAnswers.map((a) => ({ cookie: a.setCookie !== null, cors: !headersOf(a).noCors }));
  check("SC6 to SC9: no answer on the session's paths sets a cookie or carries an access-control-* header", crossing.every((a) => !a.cookie && !a.cors), JSON.stringify(crossing));

  // SC10 and SC11 on members of their own, so their counts are those members' sessions alone.
  const sc10Answers = await sc10({ sql, client: clientOf(server.origin, ADDRESS.SC10), member: await syntheticMember(sql, "normal") });
  const sc11Answers = await sc11({
    sql,
    client: clientOf(server.origin, ADDRESS.SC11),
    bySql: await syntheticMember(sql, "normal"),
    byAdmin: await syntheticMember(sql, "normal"),
    administrator: await syntheticMember(sql, "normal"),
  });

  // SC15–SC17 (8z), on the certification account the harness switched on: its sign-in, what it cannot
  // do (against the normal member's picture, which SC1 stored), and the window's close.
  const certification = byKind.certification;
  const sc15Session = await sc15({ sql, client: clientOf(server.origin, ADDRESS.SC15), account: certification });
  const sc16Answers = await sc16({ sql, client: clientOf(server.origin, ADDRESS.SC16), account: certification, member: normal, session: sc15Session });
  const sc17Answers = await sc17({ sql, client: clientOf(server.origin, ADDRESS.SC17), account: certification, signedIn: sc15Session });

  // What the recording proxy kept of every request so far: its status, and names, never a value.
  const records = server.requests();
  const sentStatuses = [...sent];
  const recorded = JSON.stringify(records);
  check(
    `harness: the recording proxy passed each of the ${sentStatuses.length} requests through and recorded its status, the paths without their query, and header names only`,
    records.length === sentStatuses.length &&
      JSON.stringify(records.map((r) => r.status)) === JSON.stringify(sentStatuses) &&
      records.every((r) => r.requestHeaders.includes("x-forwarded-for") && !r.path.includes("?")) &&
      ![...hidden].some((secret) => recorded.includes(secret)) &&
      !recorded.includes("198.51.100."),
    JSON.stringify({ recorded: records.length, sent: sentStatuses.length, statuses: records.map((r) => r.status), expected: sentStatuses }),
  );

  // A restart: the same port and database, behind the same proxy.
  const kept = await sessionFor(sql, harness, normal);
  await server.restart();
  const before = server.requests().length;
  const again = await harness.call("ownSocialLinksAction", [], kept.bearer);
  check(
    "harness: after a restart next start answers again on the same port and database, behind the same proxy: a session made before it still answers",
    again.status === 200 && again.body.ok === true && server.requests().length === before + 1 && server.requests().at(-1)?.status === 200,
    JSON.stringify({ status: again.status, ok: again.body?.ok }),
  );

  // SC13 and SC14, the throttle and the password-change limit, last, each on a member and an address of its own.
  await sc13({ sql, client: clientOf(server.origin, ADDRESS.SC13), member: await syntheticMember(sql, "normal") });
  const sc14Answers = await sc14({ sql, client: clientOf(server.origin, ADDRESS.SC14), member: await syntheticMember(sql, "normal") });
  const revocationAnswers = [...sc10Answers, ...sc11Answers, ...sc14Answers, ...sc15Session.answers, ...sc16Answers, ...sc17Answers];
  check("SC10, SC11, SC14 and SC15 to SC17: no answer sets a cookie", revocationAnswers.every((a) => a.setCookie === null), JSON.stringify(revocationAnswers.map((a) => a.setCookie !== null)));

  // SC12 on everything the server printed, from its start to here.
  const output = server.output();
  const clean = ![...hidden].some((secret) => output.includes(secret));
  check(
    "SC12 the server's output, kept for the leak search, holds none of the run's tokens (each sign-in's among them), passwords or usernames, and nothing of a desktop token's shape",
    output.includes("Next.js") && clean && !DESKTOP_TOKEN_TEXT.test(output),
    JSON.stringify({ kept: output.includes("Next.js"), clean, noDesktopToken: !DESKTOP_TOKEN_TEXT.test(output) }),
  );
} catch (error) {
  check("the check ran to the end", false, error instanceof Error ? error.message : String(error));
} finally {
  const started = server;
  const failedSoFar = results.some((r) => !r.ok);
  if (started && failedSoFar) console.log(hide(`\nWhat the server printed (no migration's tag or statement; log lines as their event only):\n${printableOutput(started.output())}\n`));
  await stop().catch((error) => notes.push(`the harness's stop failed: ${error instanceof Error ? error.message : String(error)}`));
  if (started) {
    // Its processes ended, its proxy closed and the run's database dropped.
    const admin = postgres(BASE, { max: 1, onnotice: () => {}, connect_timeout: 15 });
    const [{ left }] = await admin`SELECT count(*)::int AS left FROM pg_database WHERE datname = ${started.database}`;
    await admin.end({ timeout: 5 });
    const refused = (origin) => fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(10_000) }).then(
      () => false,
      () => true,
    );
    const [serverGone, proxyGone] = [await refused(started.serverOrigin), await refused(started.origin)];
    check(
      "harness: its stop ended the server's processes with none left, closed the proxy and dropped the run's database",
      left === 0 && serverGone && proxyGone && notes.length === 0,
      JSON.stringify({ dropped: left === 0, serverGone, proxyGone, notes }),
    );
  }
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- Server check: ${results.length - failed} passed, ${failed} failed${server ? ` (PostgreSQL ${server.version})` : ""}\n`);
process.exit(failed ? 1 : 0);
