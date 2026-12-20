import { describe, expect, it } from "vitest";
import { readSession } from "./session-snapshot";

/* The server's session snapshot, read strictly (session-snapshot.ts): what does not parse is K1's row 8. */

const SESSION = { userId: "7f1c1b5e-2f4a-4d55-9a53-0e6f2a1d9c10", role: "player", label: "A", playerId: "p-1", username: "u", hasPassword: true, mustChangePassword: false, setupComplete: true };

describe("the session snapshot", () => {
  it("reads the web's Session, keeping the optional fields it knows and dropping the rest", () => {
    expect(readSession(SESSION)).toEqual(SESSION);
    expect(readSession({ ...SESSION, capabilities: ["view-team", "not-a-capability", 3], avatarVersion: 4, teamMember: false, admin: true, extra: "dropped" })).toEqual({
      ...SESSION,
      capabilities: ["view-team"],
      avatarVersion: 4,
      teamMember: false,
      admin: true,
    });
    expect(readSession({ ...SESSION, playerId: null, username: null, avatarVersion: null, localDev: false })).toEqual({ ...SESSION, playerId: null, username: null, avatarVersion: null });
  });

  it("refuses anything that is not that shape: no guessing", () => {
    const refused = [
      null,
      "session",
      [SESSION],
      { ...SESSION, userId: "" },
      { ...SESSION, userId: null },
      { ...SESSION, role: "member" },
      { ...SESSION, label: undefined },
      { ...SESSION, playerId: 1 },
      { ...SESSION, username: undefined },
      { ...SESSION, hasPassword: "yes" },
      { ...SESSION, mustChangePassword: undefined },
      { ...SESSION, setupComplete: 1 },
      { ...SESSION, capabilities: "view-team" },
      { ...SESSION, avatarVersion: Number.NaN },
      { ...SESSION, teamMember: "no" },
      { ...SESSION, admin: 1 },
      // Never on a deployment.
      { ...SESSION, localDev: true },
    ];
    for (const raw of refused) expect(readSession(raw), JSON.stringify(raw)).toBeNull();
  });
});
