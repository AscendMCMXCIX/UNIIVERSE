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
  migrations (compared by idx and hash); the four synthetic members are stored as their kinds, and
  the inactive one is the website's deactivated account. Then SC1, phase 7's checks, through the
  harness's recording proxy, as the native check's local mode is to go (8c). Then the harness again:
  the proxy passed every request through and recorded its status and nothing of its values; next
  start answers again after a restart; its output, kept for the leak search, holds none of the run's
  tokens, passwords or usernames; and its stop ends its processes and drops the run's database.

  The order: the harness's checks, SC1–SC12, SC15–SC17, then SC13 and SC14, the throttle and the
  password-change limit, last (P8-ATK-6; their checks come with 8e to 8z). SC2 is 8d's (migration
  0077 applied), SC3–SC5 8e's (the two kinds of token, browsers refused, "Sign out of other devices").
  Until 8g's sign-in makes them, a member's sessions are written with SQL: a desktop row ("d1.",
  client 'desktop') for the device's bearer token, and a website session ("s1.") for its cookie.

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
  hide(), which replaces each of them.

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
import { MEMBER_KINDS, createSyntheticMember, printableOutput, startLocalServer } from "./local-server.mjs";

const BASE = process.env.CHECK_DATABASE_URL ?? "postgres://uniiverse:uniiverse@127.0.0.1:5432/uniiverse";
const PORT = Number(process.env.CHECK_PORT ?? 3299);
/** The app's version (apps/desktop/package.json, the shell's single source), as its User-Agent names it. */
const DESKTOP_VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
/** The shell's User-Agent (src-tauri/src/server.rs) for a version. */
const agent = (version) => ({ "user-agent": `UNIIVERSE-Desktop/${version}` });
/** Each check's own address, from TEST-NET-2: SC<n> takes 198.51.100.<n>, the harness's checks 198.51.100.100. */
const ADDRESS = { harness: "198.51.100.100", SC1: "198.51.100.1", SC3: "198.51.100.3", SC4: "198.51.100.4", SC5: "198.51.100.5" };
/** The display name SC1's write gives the member. */
const RENAMED = "Check Member Renamed";

/** What is never printed: the run's tokens, passwords and usernames, and the database URL. */
const hidden = new Set([BASE]);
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
 * A member signed in on a device and in a browser: the device's desktop row, whose bearer token opens
 * the desktop's endpoints (`bearer`, its row `tokenHash`), and a website session, whose cookie opens
 * the website's own routes and never the desktop's (`cookie`).
 */
async function sessionFor(sql, userId) {
  const device = await rowFor(sql, userId, "desktop");
  const web = await rowFor(sql, userId, null);
  return { tokenHash: device.tokenHash, bearer: device.bearer, cookie: { cookie: `uniiverse_session=${web.token}` } };
}

/**
 * Requests as the shell sends them, from one check's own address, to `origin`. Each answer's status
 * is kept, in order (`statuses`), to compare with what the recording proxy recorded.
 */
function clientOf(origin, address) {
  const statuses = [];
  /** One call: the action's exported name and its arguments through the wire. */
  async function call(action, args, headers = {}) {
    const response = await fetch(`${origin}/api/desktop/actions/run`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": address, ...headers },
      body: JSON.stringify({ action, args: encodeWire(args) }),
      redirect: "manual",
      signal: AbortSignal.timeout(60_000),
    });
    statuses.push(response.status);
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
    const response = await fetch(`${origin}${path}`, { headers: { "x-forwarded-for": address, ...headers }, redirect: "manual", signal: AbortSignal.timeout(60_000) });
    statuses.push(response.status);
    return { status: response.status, type: response.headers.get("content-type") ?? "", bytes: Buffer.from(await response.arrayBuffer()), setCookie: response.headers.get("set-cookie") };
  }
  /** Any other request (a page, a browser's preflight): its status, its answer's headers and its body as text. */
  async function send(method, path, headers = {}) {
    const response = await fetch(`${origin}${path}`, { method, headers: { "x-forwarded-for": address, ...headers }, redirect: "manual", signal: AbortSignal.timeout(60_000) });
    statuses.push(response.status);
    return { status: response.status, headers: response.headers, text: await response.text() };
  }
  return { call, picture, send, statuses };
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
 * SC4 (8e): a browser never reaches the desktop's endpoints (server.md P8): an Origin (another site's,
 * the website's own, or "null") or a Sec-Fetch-Site header gets 403, the device's own bearer token
 * notwithstanding, and a browser's preflight gets no CORS header. Sec-Fetch-Mode alone says nothing
 * about a browser (Node's fetch sends it), so it passes.
 */
async function sc4({ client, member, session, websiteOrigin }) {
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

  const modeAction = await call("ownSocialLinksAction", [], { ...session.bearer, "sec-fetch-mode": "cors" });
  const modePicture = await picture(avatarPath, { ...session.bearer, "sec-fetch-mode": "no-cors" });
  check("SC4 Sec-Fetch-Mode alone passes, on the action call and a member's picture", modeAction.status === 200 && modeAction.body.ok === true && modePicture.status === 200, JSON.stringify({ action: modeAction.status, picture: modePicture.status }));

  const preflight = await send("OPTIONS", "/api/desktop/actions/run", { origin: "https://example.com", "access-control-request-method": "POST", "access-control-request-headers": "authorization, content-type" });
  const cors = [...preflight.headers.keys()].filter((name) => name.startsWith("access-control-"));
  check("SC4 a browser's preflight (OPTIONS with an Origin) gets 403 and no access-control-* header", preflight.status === 403 && cors.length === 0, JSON.stringify({ status: preflight.status, cors }));
  return [...answers, modeAction, modePicture, { setCookie: preflight.headers.get("set-cookie") }];
}

/**
 * SC5 (8e): "Sign out of other devices", through the action call, keeps the calling device's desktop row
 * and deletes the member's other sessions of both kinds, counted by client; the other desktop row leaves
 * a note with the account's id (PLAN-phase8 K3), and its device is signed out (the account is active, so
 * not account-ended).
 */
async function sc5({ sql, client, member }) {
  const caller = await rowFor(sql, member.id, "desktop");
  const other = await rowFor(sql, member.id, "desktop");
  const web = await rowFor(sql, member.id, null);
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

/** The four synthetic members as the database stores them: each kind's flags, a player with a profile, its password as the website's hash. */
async function storedKinds(sql, members) {
  const rows = await sql`
    SELECT u.id, u.is_active AS active, u.must_change_password AS must_change, coalesce(u.temporary_password_expires_at > now(), false) AS expires_ahead,
      u.setup_completed_at IS NOT NULL AS set_up, u.role = 'player' AS player, p.id IS NOT NULL AS profile, u.password_hash LIKE 'scrypt$16384$%' AS hashed
    FROM users u LEFT JOIN players p ON p.id = u.player_id WHERE u.id = ANY(${members.map((m) => m.id)}::uuid[])`;
  return members.map((member) => {
    const row = rows.find((r) => r.id === member.id);
    return { kind: member.kind, found: !!row, active: row?.active, temporary: !!row?.must_change && !!row?.expires_ahead, consistent: row?.must_change === row?.expires_ahead, setUp: row?.set_up, player: row?.player, profile: row?.profile, hashed: row?.hashed };
  });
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
  for (const kind of Object.keys(MEMBER_KINDS)) {
    const member = await createSyntheticMember(sql, { kind });
    hidden.add(member.username);
    hidden.add(member.password);
    members.push(member);
  }
  const kinds = await storedKinds(sql, members);
  check(
    `harness: the four synthetic members are stored as their kinds (${Object.keys(MEMBER_KINDS).join(", ")}), each a player with a profile and the website's password hash`,
    kinds.every((k) => k.found && k.consistent && k.player && k.profile && k.hashed && JSON.stringify({ active: k.active, temporary: k.temporary, setUp: k.setUp }) === JSON.stringify(MEMBER_KINDS[k.kind])),
    JSON.stringify(kinds),
  );

  const harness = clientOf(server.origin, ADDRESS.harness);
  const inactive = members.find((m) => m.kind === "inactive");
  const inactiveSession = await sessionFor(sql, inactive.id);
  const deactivated = await harness.call("ownSocialLinksAction", [], inactiveSession.bearer);
  check("harness: the inactive member is the website's deactivated account: its session is signed out at the action call", deactivated.status === 401 && deactivated.body.error === "signed-out", JSON.stringify(deactivated));

  // SC1, for the normal member; SC2–SC5 (8d, 8e). (SC6–SC12 and SC15–SC17 come with 8f to 8z; SC13 and SC14, the throttles, last.)
  const normal = members.find((m) => m.kind === "normal");
  const sc1Client = clientOf(server.origin, ADDRESS.SC1);
  await sc1({ sql, client: sc1Client, member: normal, session: await sessionFor(sql, normal.id) });
  await sc2({ sql });
  const sc3Client = clientOf(server.origin, ADDRESS.SC3);
  const sc3Answers = await sc3({ sql, client: sc3Client, member: normal });
  const sc4Client = clientOf(server.origin, ADDRESS.SC4);
  const sc4Answers = await sc4({ client: sc4Client, member: normal, session: await sessionFor(sql, normal.id), websiteOrigin: server.origin });
  const desktopAnswers = [...sc3Answers, ...sc4Answers];
  check("SC3 and SC4: no answer on the desktop's paths sets a cookie", desktopAnswers.every((a) => a.setCookie === null), JSON.stringify(desktopAnswers.map((a) => a.setCookie !== null)));
  // SC5 on a member of its own, so its counts are its sessions alone.
  const signingOut = await createSyntheticMember(sql, { kind: "normal" });
  hidden.add(signingOut.username);
  hidden.add(signingOut.password);
  const sc5Client = clientOf(server.origin, ADDRESS.SC5);
  await sc5({ sql, client: sc5Client, member: signingOut });

  // What the recording proxy kept of every request so far: its status, and names, never a value.
  const records = server.requests();
  const sentStatuses = [...harness.statuses, ...sc1Client.statuses, ...sc3Client.statuses, ...sc4Client.statuses, ...sc5Client.statuses];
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
  const kept = await sessionFor(sql, normal.id);
  await server.restart();
  const before = server.requests().length;
  const again = await harness.call("ownSocialLinksAction", [], kept.bearer);
  check(
    "harness: after a restart next start answers again on the same port and database, behind the same proxy: a session made before it still answers",
    again.status === 200 && again.body.ok === true && server.requests().length === before + 1 && server.requests().at(-1)?.status === 200,
    JSON.stringify({ status: again.status, ok: again.body?.ok }),
  );

  const output = server.output();
  check(
    "harness: the server's output, kept for the leak search, holds none of the run's tokens, passwords or usernames",
    output.includes("Next.js") && ![...hidden].some((secret) => output.includes(secret)),
    JSON.stringify({ kept: output.includes("Next.js"), clean: ![...hidden].some((secret) => output.includes(secret)) }),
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
