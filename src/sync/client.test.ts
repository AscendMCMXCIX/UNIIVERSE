import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { heldScope, pageScopeTag, tablesDigestOf } from "./client";
import type { ScopeView } from "./protocol";

/*
  The runner core's pure parts (PLAN-phase9 9s; client.md 3.11; server.md §3.4): the pages' scope
  tag, the tables digest a pull sends, and what the copy holds in full of a scope that changed. The
  runner itself runs against a copy in tests/db/sync-client-apply.test.ts.
*/

const scope = (fields: Partial<ScopeView>): ScopeView => ({
  userId: "u1",
  self: "p1",
  admin: false,
  rights: ["view-team"],
  roster: ["p1", "p2"],
  kept: [],
  directory: ["p1", "p2"],
  stats: ["p1", "p2"],
  coPlayers: [],
  linked: ["a1", "a2"],
  accounts: ["a1", "a2"],
  coAccounts: [],
  digest: "d1",
  ...fields,
});

describe("pageScopeTag", () => {
  it("is base64url(sha256(\"uniiverse:sync-page:v1\" ‖ scopeDigest ‖ tableDigest)), its first 22 characters", async () => {
    for (const [s, t] of [
      ["d1", "t1"],
      ["", ""],
      ["Ab_-9", "é"],
    ]) {
      const expected = createHash("sha256").update(`uniiverse:sync-page:v1${s}${t}`, "utf8").digest("base64url").slice(0, 22);
      expect(await pageScopeTag(s!, t!)).toBe(expected);
    }
    expect(await pageScopeTag("d1", "t1")).not.toBe(await pageScopeTag("d1", "t2"));
  });
});

describe("tablesDigestOf", () => {
  it("depends on the server's digests only, in any order, leaving out the tables its build lacks", async () => {
    const a = await tablesDigestOf({ players: { server: "s1", client: "c1" }, teams: { server: "s2", client: "c2" }, gone: { server: null, client: "c3" } });
    expect(await tablesDigestOf({ teams: { server: "s2", client: "x" }, players: { server: "s1", client: "y" } })).toBe(a);
    expect(await tablesDigestOf({ players: { server: "s1", client: "c1" }, teams: { server: "s3", client: "c2" } })).not.toBe(a);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe("heldScope", () => {
  it("is the next scope itself when it takes nothing the held one lacks", () => {
    const next = scope({ roster: ["p1"], stats: ["p1"], digest: "d2" });
    expect(heldScope(scope({}), next)).toBe(next);
    expect(heldScope(scope({ admin: true }), scope({ admin: false, digest: "d2" })).digest).toBe("d2");
  });

  it("holds only what both hold, with digest \"\" so the next pull is sent the scope again, when the scope grows", () => {
    const held = heldScope(scope({}), scope({ roster: ["p1", "p3"], linked: ["a1", "a3"], digest: "d2" }));
    expect(held).toMatchObject({ roster: ["p1"], linked: ["a1"], stats: ["p1", "p2"], digest: "" });
    expect(heldScope(scope({ admin: false }), scope({ admin: true, digest: "d2" }))).toMatchObject({ admin: false, digest: "" });
    expect(heldScope(scope({ rights: [] }), scope({ digest: "d2" }))).toMatchObject({ rights: [], digest: "" });
  });

  it("keeps the viewer's own player only while it is unchanged, and nothing of another viewer's scope", () => {
    expect(heldScope(scope({}), scope({ self: "p3", directory: ["p1", "p2", "p3"], digest: "d2" })).self).toBeNull();
    const other = heldScope(scope({}), scope({ userId: "u2", digest: "d2" }));
    expect(other).toMatchObject({ userId: "u2", self: null, roster: [], linked: [], digest: "" });
    expect(heldScope(null, scope({}))).toMatchObject({ roster: [], digest: "" });
  });
});
