import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DESKTOP_ACTIONS, type DesktopActionName } from "@/lib/desktop-actions";
import { CERTIFICATION_RIGHTS } from "@/server/auth/permissions";
import { MEMBER_KINDS, type MemberKind } from "./local-server.mjs";
import { kindsVerdict, sc15Verdict, sc16Calls, sc16Verdict, sc17Verdict, type KindRow } from "./server-check-verdicts.mjs";

/*
  The server check's verdicts that are worked out from what it read (scripts/server-check-verdicts.mjs;
  PLAN-phase8 8w): the harness's six kinds, and SC15-SC17, the certification account's (8z). Each
  passes on what the server is to answer and fails on each way it could answer otherwise. The server
  check itself runs against next start (scripts/server-check.mjs), by hand in the container and by
  the Desktop workflow's dispatch with local_server ticked.
*/

const TOKEN = `d1.${"A".repeat(43)}`;

/** A synthetic member's row as the server check reads it, stored as its kind. */
function rowOf(id: string, kind: MemberKind): KindRow {
  const shape = MEMBER_KINDS[kind];
  return {
    id,
    active: shape.active,
    must_change: shape.temporary,
    expires_ahead: shape.temporary,
    set_up: shape.setUp,
    player: true,
    profile: !shape.certification,
    hashed: shape.certification ? null : true,
    no_hash: shape.certification,
    admin: shape.admin,
    certification: shape.certification,
    windows: shape.certification ? 1 : 0,
    window_hashed: shape.certification ? true : null,
    open: shape.certification,
    week: shape.certification,
  };
}

describe("the harness's six kinds, as the database stores them", () => {
  const members = (Object.keys(MEMBER_KINDS) as MemberKind[]).map((kind, at) => ({ id: `id-${at}`, kind }));
  const rows = members.map((member) => rowOf(member.id, member.kind));
  /** The rows with the member of `kind`'s changed by `change`. */
  const changed = (kind: MemberKind, change: Partial<KindRow>) => rows.map((row, at) => (members[at]!.kind === kind ? { ...row, ...change } : row));

  it("passes when each is stored as its kind: the members players with a profile and the website's hash, the certification account with neither and an open window of 7 days", () => {
    const verdict = kindsVerdict(members, rows, MEMBER_KINDS);
    expect(verdict.ok, JSON.stringify(verdict.detail)).toBe(true);
    expect(verdict.detail.map((d) => d.kind)).toEqual(Object.keys(MEMBER_KINDS));
  });

  it("fails on an administrator without is_admin, a member with the mark, or one not found", () => {
    expect(kindsVerdict(members, changed("administrator", { admin: false }), MEMBER_KINDS).ok).toBe(false);
    expect(kindsVerdict(members, changed("normal", { admin: true }), MEMBER_KINDS).ok).toBe(false);
    expect(kindsVerdict(members, changed("normal", { certification: true }), MEMBER_KINDS).ok).toBe(false);
    expect(kindsVerdict(members, rows.slice(1), MEMBER_KINDS).ok).toBe(false);
    expect(kindsVerdict(members, changed("temporary", { expires_ahead: false }), MEMBER_KINDS).ok).toBe(false);
  });

  it("is where both harnesses get their administrators: SC11's and local mode's 8p administrator are the administrator kind, never a normal member given is_admin by SQL (8w)", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const serverCheck = readFileSync(join(here, "server-check.mjs"), "utf8");
    const nativeCheck = readFileSync(join(here, "native-check.mjs"), "utf8");
    for (const script of [serverCheck, nativeCheck]) expect(script).not.toMatch(/SET\s+is_admin\s*=\s*true/i);
    expect(serverCheck).toContain('administrator: await syntheticMember(sql, "administrator"),');
    expect(nativeCheck).toContain('members.admin = await createSyntheticMember(local.sql, { kind: "administrator" });');
  });

  it("fails on a member without a profile or the website's hash, or with a window", () => {
    expect(kindsVerdict(members, changed("normal", { profile: false }), MEMBER_KINDS).ok).toBe(false);
    expect(kindsVerdict(members, changed("inactive", { hashed: false }), MEMBER_KINDS).ok).toBe(false);
    expect(kindsVerdict(members, changed("administrator", { windows: 1 }), MEMBER_KINDS).ok).toBe(false);
  });

  it("fails on a certification account with a profile, a password of its own, or a window that is missing, closed, not of 7 days or not hashed as the website hashes", () => {
    for (const change of [{ profile: true }, { no_hash: false, hashed: true }, { windows: 0 }, { open: false }, { week: false }, { window_hashed: false }, { active: false }, { player: false }] as Array<Partial<KindRow>>) {
      expect(kindsVerdict(members, changed("certification", change), MEMBER_KINDS).ok, JSON.stringify(change)).toBe(false);
    }
  });
});

/** An answer as the server check reads one: its status, its body, and whether its headers are the session paths' plain ones. */
const signInAnswer = (session: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  status: 200,
  plain: true,
  body: {
    ok: true,
    token: TOKEN,
    session: { userId: "certification-id", role: "player", playerId: null, hasPassword: false, capabilities: [...CERTIFICATION_RIGHTS], admin: false, certification: true, ...session },
    facts: {},
    serverTime: 1,
    expiresAt: 2,
    ...extra,
  },
});
const refreshAnswer = (session: Record<string, unknown> = {}) => ({ status: 200, plain: true, body: { ok: true, session: { userId: "certification-id", certification: true, ...session }, facts: {}, serverTime: 1, expiresAt: 2 } });

describe("SC15: the certification account's sign-in in an open window", () => {
  const seen = { signIn: signInAnswer(), refresh: refreshAnswer(), accountId: "certification-id", rowClient: "desktop", rights: CERTIFICATION_RIGHTS };

  it("passes on 200 with certification: the documented keys, a desktop token, the account's fixed session (the four views, no administrator, no profile, no password), plain headers, a desktop row, and a refresh that answers it too", () => {
    const verdict = sc15Verdict(seen);
    expect(verdict.ok, JSON.stringify(verdict.detail)).toBe(true);
  });

  it("fails on a refusal, or a session that is not the certification account's fixed one", () => {
    expect(sc15Verdict({ ...seen, signIn: { status: 401, plain: true, body: { ok: false, error: "credentials" } } as never }).ok).toBe(false);
    expect(sc15Verdict({ ...seen, signIn: signInAnswer({ certification: false }) }).ok).toBe(false);
    expect(sc15Verdict({ ...seen, signIn: signInAnswer({ certification: undefined }) }).ok).toBe(false);
    expect(sc15Verdict({ ...seen, signIn: signInAnswer({ admin: true }) }).ok).toBe(false);
    expect(sc15Verdict({ ...seen, signIn: signInAnswer({ capabilities: [...CERTIFICATION_RIGHTS, "manage-team"] }) }).ok).toBe(false);
    expect(sc15Verdict({ ...seen, signIn: signInAnswer({ capabilities: CERTIFICATION_RIGHTS.slice(1) }) }).ok).toBe(false);
    expect(sc15Verdict({ ...seen, signIn: signInAnswer({ playerId: "player-id" }) }).ok).toBe(false);
    expect(sc15Verdict({ ...seen, signIn: signInAnswer({ userId: "another-id" }) }).ok).toBe(false);
  });

  it("fails on another shape of answer, headers that are not plain, a row that is not a desktop one, or a refresh that does not answer", () => {
    expect(sc15Verdict({ ...seen, signIn: signInAnswer({}, { token: "s1.x" }) }).ok).toBe(false);
    expect(sc15Verdict({ ...seen, signIn: signInAnswer({}, { cookie: "x" }) }).ok).toBe(false);
    expect(sc15Verdict({ ...seen, signIn: { ...signInAnswer(), plain: false } }).ok).toBe(false);
    expect(sc15Verdict({ ...seen, rowClient: null }).ok).toBe(false);
    expect(sc15Verdict({ ...seen, refresh: { status: 403, plain: true, body: { ok: false, error: "certification" } } as never }).ok).toBe(false);
    expect(sc15Verdict({ ...seen, refresh: refreshAnswer({ certification: false }) }).ok).toBe(false);
  });
});

describe("SC16: what the certification account cannot do", () => {
  const refused = { status: 403, body: { ok: false, error: "certification" }, cookie: false };
  const calls = sc16Calls("player-id").map((call) => ({ what: call.what, ...refused }));
  const pictures = [
    { what: "a member's picture", status: 403, length: 0, cookie: false },
    { what: "a member's card banner", status: 403, length: 0, cookie: false },
  ];
  const counts = { sessions: 3, users: 9, user_avatars: 1 };
  const seen = { calls, pictures, row: { before: "same", after: "same" }, counts: { before: counts, after: { ...counts } } };

  it("calls a write, a storing read and a plain read, as the catalogue marks them (src/lib/desktop-actions.ts)", () => {
    const named = sc16Calls("player-id");
    expect(named.map((call) => call.what)).toEqual(["a write", "a storing read", "a plain read"]);
    const [write, storing, plain] = named.map((call) => DESKTOP_ACTIONS[call.action as DesktopActionName]);
    expect(write).toMatchObject({ kind: "write" });
    expect(storing).toMatchObject({ kind: "read", stores: true });
    expect(plain).toMatchObject({ kind: "read" });
    expect(plain).not.toHaveProperty("stores");
    // The storing read names the member's profile (getMatchDetailAction's player id).
    expect(named[1]!.args[0]).toBe("player-id");
  });

  it("passes when each call answers 403 certification, each picture an empty 403, and nothing changed", () => {
    const verdict = sc16Verdict(seen);
    expect(verdict.ok, JSON.stringify(verdict.detail)).toBe(true);
  });

  it("fails on a call that runs, or is refused with anything but certification", () => {
    for (const answer of [
      { status: 200, body: { ok: true, result: null } },
      { status: 403, body: { ok: false, error: "browser" } },
      { status: 401, body: { ok: false, error: "signed-out" } },
      { status: 403, body: { ok: false, error: "certification", message: "x" } },
    ]) {
      for (let at = 0; at < calls.length; at += 1) {
        const one = calls.map((call, index) => (index === at ? { ...call, ...answer } : call));
        expect(sc16Verdict({ ...seen, calls: one }).ok, `${calls[at]!.what}: ${JSON.stringify(answer)}`).toBe(false);
      }
    }
    expect(sc16Verdict({ ...seen, calls: calls.slice(0, 2) }).ok).toBe(false);
  });

  it("fails on a picture served or refused with a body, on a changed account row or row count, and on a cookie", () => {
    expect(sc16Verdict({ ...seen, pictures: [{ ...pictures[0]!, status: 200, length: 5 }, pictures[1]!] }).ok).toBe(false);
    expect(sc16Verdict({ ...seen, pictures: [{ ...pictures[0]!, length: 2 }, pictures[1]!] }).ok).toBe(false);
    expect(sc16Verdict({ ...seen, pictures: [] }).ok).toBe(false);
    expect(sc16Verdict({ ...seen, row: { before: "same", after: "other" } }).ok).toBe(false);
    expect(sc16Verdict({ ...seen, row: { before: null, after: null } }).ok).toBe(false);
    const grown = sc16Verdict({ ...seen, counts: { before: counts, after: { ...counts, user_avatars: 2 } } });
    expect(grown.ok).toBe(false);
    expect(grown.detail.changed).toEqual(["user_avatars"]);
    expect(sc16Verdict({ ...seen, counts: { before: counts, after: { sessions: 3, users: 9 } } }).ok).toBe(false);
    expect(sc16Verdict({ ...seen, counts: { before: {}, after: {} } }).ok).toBe(false);
    expect(sc16Verdict({ ...seen, calls: [{ ...calls[0]!, cookie: true }, ...calls.slice(1)] }).ok).toBe(false);
    expect(sc16Verdict({ ...seen, pictures: [{ ...pictures[0]!, cookie: true }, pictures[1]!] }).ok).toBe(false);
  });
});

describe("SC17: after the harness closes the window", () => {
  const body = { ok: false, error: "credentials", message: "That username and password did not match." };
  const generic = { status: 401, body, text: JSON.stringify(body), names: "cache-control,content-type,pragma" };
  const seen = {
    close: { closed: true, ended: 1 },
    after: { active: false, windows: 0, sessions: 0, noted: 1 },
    refresh: { status: 401, body: { ok: false, error: "account-ended" } },
    old: { ...generic },
    wrong: { ...generic },
  };

  it("passes when the close ended the one session, noted, and switched the account off; the refresh answers account-ended; and the old password gets a wrong password's answer", () => {
    const verdict = sc17Verdict(seen);
    expect(verdict.ok, JSON.stringify(verdict.detail)).toBe(true);
  });

  it("fails when the close did not close, left the account on, its window, a session or no note", () => {
    for (const close of [{ closed: false, ended: 0 }, { closed: true, ended: 0 }, { closed: true, ended: 2 }]) expect(sc17Verdict({ ...seen, close }).ok, JSON.stringify(close)).toBe(false);
    for (const change of [{ active: true }, { windows: 1 }, { sessions: 1 }, { noted: 0 }]) expect(sc17Verdict({ ...seen, after: { ...seen.after, ...change } }).ok, JSON.stringify(change)).toBe(false);
  });

  it("fails when the refresh answers anything but account-ended", () => {
    for (const refresh of [
      { status: 401, body: { ok: false, error: "signed-out" } },
      { status: 200, body: { ok: true } },
      { status: 403, body: { ok: false, error: "certification" } },
    ])
      expect(sc17Verdict({ ...seen, refresh }).ok, JSON.stringify(refresh)).toBe(false);
  });

  it("fails when the old password signs in, or is refused other than a wrong password is", () => {
    expect(sc17Verdict({ ...seen, old: { ...generic, status: 200, body: { ok: true } as never, text: "{}" } }).ok).toBe(false);
    expect(sc17Verdict({ ...seen, old: { ...generic, text: '{"ok":false,"error":"credentials","window":"closed"}' } }).ok).toBe(false);
    expect(sc17Verdict({ ...seen, old: { ...generic, names: "cache-control,content-type,pragma,retry-after" } }).ok).toBe(false);
    expect(sc17Verdict({ ...seen, old: { ...generic, status: 429, body: { ok: false, error: "throttled" } as never } }).ok).toBe(false);
    // The control: the wrong password's own answer is the generic refusal.
    expect(sc17Verdict({ ...seen, wrong: { ...generic, status: 400, body: { ok: false, error: "bad-request" } as never }, old: { ...generic, status: 400, body: { ok: false, error: "bad-request" } as never } }).ok).toBe(false);
  });
});
