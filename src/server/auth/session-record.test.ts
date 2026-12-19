import { describe, expect, it, vi } from "vitest";

/*
  The session sessionFromUser builds (session-record.ts), for the certification account above all
  (ADR 0021's D2; docs/2.0/PLAN.md, phase 8, 8z): a fixed session, whatever its users row says. The
  four views and nothing else, no player profile, never an administrator or the Owner, and the
  Owner's guard refuses it. Pure, with the session's source mocked for the guard.
*/

const state = vi.hoisted(() => ({ session: null as unknown }));
vi.mock("./session-state", () => ({ getSession: async () => state.session }));

import { sessionFromUser } from "./session-record";
import { CAPABILITY_KEYS, CERTIFICATION_RIGHTS, hasPermission, isAdmin, isOwner, type Capability } from "./permissions";
import { NotAuthorizedError, requireOwner, requireSession } from "./guards";

/** An account as getUser reads it, with only the fields sessionFromUser takes. */
const account = {
  id: "u-1",
  role: "player" as const,
  displayName: "Certification",
  playerId: null,
  username: "certification",
  hasPassword: false,
  mustChangePassword: false,
  setupCompletedAt: new Date("2026-12-01T00:00:00Z"),
  capabilities: ["view-team"] as Capability[],
  avatarVersion: null,
  teamMember: true,
  isAdmin: false,
};

describe("sessionFromUser", () => {
  it("builds a member's session from the account, as before", () => {
    const member = sessionFromUser({ ...account, username: "member", displayName: "Member", certification: false });
    expect(member).toEqual({ userId: "u-1", role: "player", label: "Member", playerId: null, username: "member", hasPassword: false, mustChangePassword: false, setupComplete: true, capabilities: ["view-team"], avatarVersion: null, teamMember: true, admin: false });
    expect("certification" in member).toBe(false);
  });

  it("builds the certification account's fixed session: the four views, no profile, no administrator", () => {
    const session = sessionFromUser({ ...account, certification: true });
    expect(session).toEqual({ userId: "u-1", role: "player", label: "Certification", playerId: null, username: "certification", hasPassword: false, mustChangePassword: false, setupComplete: true, capabilities: [...CERTIFICATION_RIGHTS], avatarVersion: null, teamMember: true, admin: false, certification: true });
  });

  it("keeps it fixed whatever the row says: a role, an administrator flag, capabilities, a profile, a picture or an unfinished setup", () => {
    const forged = sessionFromUser({ ...account, certification: true, role: "owner", isAdmin: true, capabilities: [...CAPABILITY_KEYS], playerId: "p-1", avatarVersion: 3, teamMember: false, setupCompletedAt: null, mustChangePassword: true, hasPassword: true });
    expect(forged).toEqual(sessionFromUser({ ...account, certification: true }));
    for (const c of CAPABILITY_KEYS) expect(hasPermission(forged, c), c).toBe(CERTIFICATION_RIGHTS.includes(c));
    expect(hasPermission(forged, "manage-users")).toBe(false);
    expect(isAdmin(forged)).toBe(false);
    expect(isOwner(forged)).toBe(false);
  });
});

describe("the Owner's guard", () => {
  it("refuses the certification account's session, with role owner and admin true forged on it", async () => {
    const session = { ...sessionFromUser({ ...account, certification: true }), role: "owner" as const, admin: true };
    state.session = session;
    await expect(requireSession()).resolves.toEqual(session);
    await expect(requireOwner()).rejects.toThrow(NotAuthorizedError);
    await expect(requireOwner()).rejects.toThrow("Only the Owner can do that.");
    // The same session without the mark is the Owner's.
    state.session = { ...session, certification: undefined };
    await expect(requireOwner()).resolves.toBeTruthy();
  });
});
