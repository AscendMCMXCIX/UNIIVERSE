import { describe, expect, it } from "vitest";
import { heldScope, NOTHING_HELD, scopeGrowth } from "./apply";
import type { ScopeView } from "./protocol";

/*
  heldScope: what the copy holds in full once it is narrowed to the next scope. The client saves it
  before it narrows the copy (client.ts), so anything that leaves and returns around a sync that
  stops is read again in full (tests/db/sync-protocol.test.ts runs those cases end to end).
*/

const scope = (fields: Partial<ScopeView>): ScopeView => ({ self: "p1", admin: false, rights: ["view-team"], profile: ["p1", "p2"], stats: ["p1", "p2"], accounts: ["a1", "a2"], digest: "d1", ...fields });

describe("heldScope", () => {
  it("is the saved scope itself when the next takes nothing from it", () => {
    const held = scope({});
    expect(heldScope(held, held)).toBe(held);
    expect(heldScope(held, scope({ profile: ["p1", "p2", "p3"], accounts: ["a1", "a2", "a3"], rights: ["view-team", "manage-lineup"], admin: true, digest: "d2" }))).toBe(held);
  });

  it("keeps only what both scopes hold", () => {
    const held = scope({});
    expect(heldScope(held, scope({ profile: ["p1"], stats: ["p1"], accounts: ["a1"], rights: [], digest: "d2" }))).toEqual({ self: "p1", admin: false, rights: [], profile: ["p1"], stats: ["p1"], accounts: ["a1"], digest: "" });
    expect(heldScope(scope({ admin: true }), scope({ admin: false, digest: "d2" })).admin).toBe(false);
  });

  it("keeps the viewer's own player only while it is unchanged", () => {
    expect(heldScope(scope({}), scope({ self: null, digest: "d2" })).self).toBeNull();
    expect(heldScope(scope({}), scope({ self: "p2", digest: "d2" })).self).toBeNull();
  });

  it("makes the next pull read again whatever left: a player, their statistics, a right, the viewer's own rows", () => {
    const held = scope({});
    const away = heldScope(held, scope({ self: null, rights: [], profile: ["p1"], stats: [], accounts: [], digest: "d2" }));
    const growth = scopeGrowth(away, held);
    const owners = Object.fromEntries(growth.owners.map((g) => [g.table, g.owners.sort()]));
    expect(owners.players).toEqual(["p1", "p2"]);
    expect(owners.riot_accounts).toEqual(["p1", "p2"]);
    expect(owners.account_matches).toEqual(["a1", "a2"]);
    expect(growth.tables).toContain("lineups");
  });

  it("holds nothing that depends on the viewer when nothing is held", () => {
    const growth = scopeGrowth(NOTHING_HELD, scope({}));
    expect(growth.tables).toContain("lineups");
    expect(growth.tables).not.toContain("champions");
    expect(growth.owners.find((g) => g.table === "players")?.owners.sort()).toEqual(["p1", "p2"]);
  });
});
