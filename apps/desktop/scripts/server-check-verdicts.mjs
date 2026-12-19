// @ts-check
/*
  The server check's verdicts that are worked out from what it read (scripts/server-check.mjs;
  PLAN-phase8 8w): the harness's six kinds of synthetic account, and SC15-SC17, the certification
  account's (ADR 0021's D2; 8z, src/server/auth/certification-account.ts). Pure functions of what the
  check read, so that scripts/server-check-verdicts.test.ts proves each one fails on each way the
  server could answer otherwise. Each gives its outcome and a detail of counts, statuses, error codes
  and booleans: never a token, a password, a username or a row's values.

  - SC15: a sign-in in an open window answers 200 with certification: the documented keys, a token of
    the desktop's shape, the account's fixed session (session-record.ts: the four views of
    CERTIFICATION_RIGHTS, no administrator, no profile, no password), the session paths' plain
    headers, and a desktop row. Its refresh answers it too (the prelude lets the refresh through,
    session-endpoints.ts), so that SC17's account-ended is the close's doing.
  - SC16: a write, a storing read and a plain read (sc16Calls, by the catalogue's kinds and marks)
    each answer 403 {ok: false, error: "certification"} (the action call refuses the account before
    it decodes the arguments, action-call.ts); a member's picture and card banner each answer an
    empty 403 (the picture routes); the account's row (a fingerprint, compared and never printed) and
    every table's row count are unchanged; no answer sets a cookie.
  - SC17: the harness closes the window by SQL as 8z's "Switch off now" does (local-server.mjs,
    closeSyntheticWindow): the one session ended and noted, the account inactive, no window left. The
    refresh with SC15's token then answers 401 account-ended (sessions.ts, accountEnded), and the
    window's old password gets a wrong password's answer exactly: the same status, body and header
    names (the generic refusal, sign-in.ts).
*/

/** The certification account's refusal at the action call (action-call.ts). */
const REFUSAL = JSON.stringify({ ok: false, error: "certification" });
/** The keys of the desktop sign-in's answer (session-endpoints.ts). */
const SIGN_IN_KEYS = "expiresAt,facts,ok,serverTime,session,token";
/** A desktop token (src/server/auth/token-shape.ts). */
const DESKTOP_TOKEN = /^d1\.[A-Za-z0-9_-]{43}$/;

/** @param {unknown} value */
const keysOf = (value) => (value && typeof value === "object" ? Object.keys(value).sort().join(",") : "");
/** Whether two lists hold the same entries, in any order. @param {unknown} a @param {readonly string[]} b */
const sameEntries = (a, b) => Array.isArray(a) && a.length === b.length && [...a].sort().join(",") === [...b].sort().join(",");

/**
 * The harness's kinds as the database stores them (server-check.mjs, storedKinds): each member a
 * player with a profile and the website's password hash, its flags its kind's, and no window; the
 * certification account a player with no profile and no password_hash, marked, active, with one open
 * window of 7 days whose hash is the website's.
 * @param {ReadonlyArray<{ id: string, kind: string }>} members
 * @param {ReadonlyArray<import("./server-check-verdicts.d.mts").KindRow>} rows
 * @param {Readonly<Record<string, Readonly<{ active: boolean, temporary: boolean, setUp: boolean, admin: boolean, certification: boolean }>>>} kinds
 */
export function kindsVerdict(members, rows, kinds) {
  const detail = members.map((member) => {
    const row = rows.find((r) => r.id === member.id);
    const shape = kinds[member.kind];
    if (!row || !shape) return { kind: member.kind, found: !!row, known: !!shape, ok: false };
    const stored = { active: row.active, temporary: row.must_change === true && row.expires_ahead === true, setUp: row.set_up, admin: row.admin, certification: row.certification };
    const asKind = JSON.stringify(stored) === JSON.stringify({ active: shape.active, temporary: shape.temporary, setUp: shape.setUp, admin: shape.admin, certification: shape.certification });
    const consistent = row.must_change === row.expires_ahead;
    const account = shape.certification
      ? { profile: row.profile === false, password: row.no_hash === true, window: row.windows === 1 && row.window_hashed === true && row.open === true && row.week === true }
      : { profile: row.profile === true, password: row.hashed === true, window: row.windows === 0 };
    const ok = asKind && consistent && row.player === true && account.profile && account.password && account.window;
    return { kind: member.kind, found: true, asKind, consistent, player: row.player === true, ...account, ok };
  });
  return { ok: detail.length === members.length && members.length > 0 && detail.every((d) => d.ok), detail };
}

/**
 * SC15: the certification account's sign-in in an open window, and its refresh.
 * @param {import("./server-check-verdicts.d.mts").Sc15Seen} seen
 */
export function sc15Verdict({ signIn, refresh, accountId, rowClient, rights }) {
  const body = signIn.body;
  const session = body?.session;
  const shape = {
    status: signIn.status === 200 && body?.ok === true,
    keys: keysOf(body) === SIGN_IN_KEYS,
    token: typeof body?.token === "string" && DESKTOP_TOKEN.test(body.token),
    account: session?.userId === accountId,
    certification: session?.certification === true,
    views: sameEntries(session?.capabilities, rights),
    notAdmin: session?.admin === false,
    noProfile: session?.playerId === null,
    noPassword: session?.hasPassword === false,
    headers: signIn.plain === true,
    row: rowClient === "desktop",
    refresh: refresh.status === 200 && refresh.body?.ok === true && refresh.body?.session?.userId === accountId && refresh.body?.session?.certification === true && refresh.plain === true,
  };
  return { ok: Object.values(shape).every(Boolean), detail: shape };
}

/**
 * SC16's three calls with the certification account's bearer: a write, a storing read (one that may
 * store what Riot returns, `stores` in src/lib/desktop-actions.ts) and a plain read. The storing read
 * names a member's profile, `playerId`, and a made-up game: the call is refused before its arguments
 * are read.
 * @param {string} playerId
 */
export function sc16Calls(playerId) {
  return [
    { what: "a write", action: "changeDisplayNameAction", args: ["Check Certification Renamed"] },
    { what: "a storing read", action: "getMatchDetailAction", args: [playerId, "EUW1_1000000000"] },
    { what: "a plain read", action: "ownSocialLinksAction", args: [] },
  ];
}

/**
 * SC16: what the certification account cannot do, and that nothing changed.
 * @param {import("./server-check-verdicts.d.mts").Sc16Seen} seen
 */
export function sc16Verdict({ calls, pictures, row, counts }) {
  const named = calls.map((call) => call.what);
  const refused = calls.map((call) => ({ what: call.what, status: call.status, refused: call.status === 403 && JSON.stringify(call.body) === REFUSAL }));
  const shown = pictures.map((picture) => ({ what: picture.what, status: picture.status, empty: picture.status === 403 && picture.length === 0 }));
  const tables = Object.keys(counts.before);
  const changed = [...new Set([...tables, ...Object.keys(counts.after)])].filter((name) => counts.before[name] !== counts.after[name]).sort();
  const detail = {
    calls: refused,
    every: ["a write", "a storing read", "a plain read"].every((what) => named.includes(what)),
    pictures: shown,
    rowUnchanged: row.before !== null && row.before === row.after,
    tables: tables.length,
    changed,
    noCookie: [...calls, ...pictures].every((answer) => answer.cookie === false),
  };
  const ok = detail.every && refused.every((call) => call.refused) && shown.length > 0 && shown.every((picture) => picture.empty) && detail.rowUnchanged && tables.length > 0 && changed.length === 0 && detail.noCookie;
  return { ok, detail };
}

/**
 * SC17: after the harness closed the window.
 * @param {import("./server-check-verdicts.d.mts").Sc17Seen} seen
 */
export function sc17Verdict({ close, after, refresh, old, wrong }) {
  const generic = wrong.status === 401 && wrong.body?.ok === false && wrong.body?.error === "credentials";
  const shape = {
    closed: close.closed === true && close.ended === 1,
    off: after.active === false && after.windows === 0,
    ended: after.sessions === 0 && after.noted === 1,
    refresh: refresh.status === 401 && refresh.body?.ok === false && refresh.body?.error === "account-ended",
    generic,
    sameAsWrong: generic && old.status === wrong.status && old.text === wrong.text && old.names === wrong.names,
  };
  return { ok: Object.values(shape).every(Boolean), detail: { ...shape, refreshStatus: refresh.status, refreshError: refresh.body?.error ?? null, oldStatus: old.status, oldError: old.body?.error ?? null } };
}
