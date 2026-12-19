import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { displayNameProblem, DISPLAY_NAME_MAX } from "@/domain/display-name";
import { USERNAME_PATTERN, validateUsername } from "@/server/repositories/users";
import { CAPABILITY_KEYS, type AccessRole } from "./permissions";
import { sessionFromUser } from "./session-record";

/*
  The session snapshot's budget (PLAN-phase8.md K16; desktop-session §3.18, item 8). The desktop
  keeps the server's session snapshot in its credential (apps/desktop/src-tauri/src/session.rs),
  and keeps null instead when the record would not fit. The server promises that the largest
  session it can give, for any account the schema allows, takes at most SNAPSHOT_BUDGET_BYTES,
  read here from session.rs: no member's own data leaves their desktop without a snapshot.
*/

const root = process.cwd();
const sessionRs = readFileSync(join(root, "apps/desktop/src-tauri/src/session.rs"), "utf8");
const budget = Number(/pub const SNAPSHOT_BUDGET_BYTES: usize = ([\d_]+);/.exec(sessionRs)?.[1]?.replaceAll("_", ""));

/** Every role, held complete by the type: a new role fails to compile here until it is listed. */
const ROLES: Record<AccessRole, true> = { owner: true, coach: true, player: true };
const longest = (values: readonly string[]) => values.reduce((a, b) => (Buffer.byteLength(b) > Buffer.byteLength(a) ? b : a));

/** A letter of four bytes in UTF-8 (U+1D54F), the most a code point takes. */
const WIDE_LETTER = "\u{1D54F}";
/** A letter of three bytes (U+4E2D), the most a UTF-16 unit takes: usernames count UTF-16 units. */
const BMP_LETTER = "\u4E2D";

const UUID = "3f2a6c1e-9b4d-4e8f-a1b2-c3d4e5f60718";

describe("the session snapshot's budget", () => {
  it("is read from the shell's session.rs", () => {
    expect(budget).toBe(1_300);
  });

  it("holds the largest session the schema allows", () => {
    const label = WIDE_LETTER.repeat(DISPLAY_NAME_MAX);
    const username = BMP_LETTER.repeat(32);
    const role = longest(Object.keys(ROLES)) as AccessRole;
    // The fixture is the largest each field may be, or the test would prove nothing.
    expect(displayNameProblem(label)).toBeNull();
    expect(displayNameProblem(label + WIDE_LETTER)).not.toBeNull();
    expect(validateUsername(username)).toBeNull();
    expect(USERNAME_PATTERN.test(username)).toBe(true);
    expect(validateUsername(username + BMP_LETTER)).not.toBeNull();
    const session = sessionFromUser({
      id: UUID,
      role,
      displayName: label,
      playerId: UUID,
      username,
      // false is longer than true, as JSON.
      hasPassword: false,
      mustChangePassword: false,
      setupCompletedAt: null,
      // Every capability, administrators' included: more than any account holds.
      capabilities: [...CAPABILITY_KEYS],
      // A PostgreSQL integer's longest text.
      avatarVersion: -2_147_483_648,
      teamMember: false,
      isAdmin: false,
    });
    // Every field the snapshot has is the one measured here: a new one fails this until it is.
    expect(Object.keys(session).sort()).toEqual(["admin", "avatarVersion", "capabilities", "hasPassword", "label", "mustChangePassword", "playerId", "role", "setupComplete", "teamMember", "userId", "username"]);
    expect(session.admin).toBe(false);
    const bytes = Buffer.byteLength(JSON.stringify(session), "utf8");
    expect(bytes).toBeLessThanOrEqual(budget);
  });
});
