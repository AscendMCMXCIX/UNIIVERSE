import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { REPLICATED } from "./catalogue";
import { catalogueGrowth, heldScope, pageScopeTag, tablesDigestOf } from "./client";
import type { ScopeView } from "./protocol";

/*
  The runner core's pure parts (PLAN-phase9 9s; client.md 3.11; server.md §3.4): the pages' scope
  tag, the tables digest a pull sends, what the copy holds in full of a scope that changed, and the
  growth reads the catalogue's rules ask for when it grows (catalogueGrowth). The runner itself runs
  against a copy in tests/db/sync-client-apply.test.ts.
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

describe("catalogueGrowth", () => {
  const PLAYER_TABLES = ["players", "users", "player_champion_pools", "player_role_pools"];
  const owned = (tables: readonly string[], ids: string[]) => tables.map((table) => ({ table, owners: ids }));

  it("reads again by owner the rows of a player who joined a set the rules test on the owner column, and whole a table that tests the set on another column (catalogue §3.8, Growth reads)", () => {
    const rights: ScopeView["rights"] = ["view-team", "view-players"];
    const growth = catalogueGrowth(scope({ rights }), scope({ rights, roster: ["p1", "p2", "p3"], directory: ["p1", "p2", "p3"], digest: "d2" }));
    // riot_accounts tests D on its player column for game_name, tag_line and sync_error, but its rows are owned by account.
    expect(growth).toEqual({ tables: ["riot_accounts"], owners: owned([...PLAYER_TABLES, "lineup_substitutes"], ["p3"]) });
  });

  it("reads an account that joined CA by owner, on the account column its row rule and game_name's rule test (catalogue §3.2)", () => {
    expect(catalogueGrowth(scope({}), scope({ coAccounts: ["a9"], digest: "d2" }))).toEqual({ tables: [], owners: [{ table: "riot_accounts", owners: ["a9"] }] });
  });

  it("reads the multikill rates' row again, with app_settings whole, when St grows for a stats holder, and not for a viewer who holds no statistics (catalogue §3.4, Widening)", () => {
    const rights: ScopeView["rights"] = ["view-team", "view-teammate-stats"];
    expect(catalogueGrowth(scope({ rights }), scope({ rights, stats: ["p1", "p2", "p3"], digest: "d2" }))).toEqual({ tables: ["app_settings"], owners: [] });
    expect(catalogueGrowth(scope({}), scope({ stats: ["p1", "p2", "p3"], digest: "d2" }))).toEqual({ tables: [], owners: [] });
  });

  it("reads whole a table whose viewer set or gate the viewer newly holds, and two members' games whole when R grows (team_bookmarks' together)", () => {
    const rights: ScopeView["rights"] = ["view-team", "view-matches", "view-teammate-stats"];
    expect(catalogueGrowth(scope({}), scope({ rights, digest: "d2" }))).toEqual({ tables: ["app_settings", "team_bookmarks"], owners: [] });
    expect(catalogueGrowth(scope({ rights }), scope({ rights, roster: ["p1", "p2", "p3"], digest: "d2" }))).toEqual({
      tables: ["team_bookmarks"],
      owners: owned([...PLAYER_TABLES, "lineup_substitutes"], ["p3"]),
    });
  });

  it("reads every table the next scope lets the viewer hold whole for a new viewer, in the catalogue's order", () => {
    const every = REPLICATED.map((rule) => rule.table).filter((table) => table !== "team_bookmarks");
    expect(catalogueGrowth(null, scope({}))).toEqual({ tables: every, owners: [] });
    expect(catalogueGrowth(scope({}), scope({ userId: "u2", digest: "d2" }))).toEqual({ tables: every, owners: [] });
  });

  it("reads nothing when nothing grew, or when the scope only shrank", () => {
    expect(catalogueGrowth(scope({}), scope({ digest: "d2" }))).toEqual({ tables: [], owners: [] });
    expect(catalogueGrowth(scope({}), scope({ roster: ["p1"], stats: ["p1"], linked: ["a1"], accounts: ["a1"], digest: "d2" }))).toEqual({ tables: [], owners: [] });
  });
});
