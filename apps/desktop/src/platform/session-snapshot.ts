import { CAPABILITIES, type AccessRole, type Capability, type Session } from "@/server/auth/permissions";

/*
  The server's session snapshot as the start reads it (8s): native passes it on as the server sent
  it (src-tauri/src/commands.rs, granted: an object whose userId is a UUID), and the page reads it
  strictly, as the web's Session (src/server/auth/permissions.ts). A snapshot that does not parse is
  K1's row 8 (start-decision.ts), never a session with parts guessed:
    - the account's id: a non-empty string;
    - the role: owner, coach or player;
    - the label: a string; the player's id and the username: a string or null;
    - hasPassword, mustChangePassword and setupComplete: booleans;
    - capabilities, when sent: a list, of which only the web's own keys are kept;
    - avatarVersion, when sent: a finite number or null; teamMember and admin, when sent: booleans;
    - localDev: never on a deployment, so a snapshot that sets it does not parse.
  Fields the page does not know are dropped.
*/

const ROLES: ReadonlySet<string> = new Set<AccessRole>(["owner", "coach", "player"]);
const CAPABILITY_KEYS: ReadonlySet<string> = new Set(CAPABILITIES.map((capability) => capability.key));

const isStringOrNull = (value: unknown): value is string | null => value === null || typeof value === "string";

/** The snapshot as a Session, or null when it does not parse. */
export function readSession(raw: unknown): Session | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const fields = raw as Record<string, unknown>;
  const { userId, role, label, playerId, username, hasPassword, mustChangePassword, setupComplete } = fields;
  if (typeof userId !== "string" || userId.length === 0) return null;
  if (typeof role !== "string" || !ROLES.has(role)) return null;
  if (typeof label !== "string" || !isStringOrNull(playerId) || !isStringOrNull(username)) return null;
  if (typeof hasPassword !== "boolean" || typeof mustChangePassword !== "boolean" || typeof setupComplete !== "boolean") return null;
  if (fields.localDev !== undefined && fields.localDev !== false) return null;
  const session: Session = { userId, role: role as AccessRole, label, playerId, username, hasPassword, mustChangePassword, setupComplete };
  if (fields.capabilities !== undefined) {
    if (!Array.isArray(fields.capabilities)) return null;
    session.capabilities = fields.capabilities.filter((key): key is Capability => typeof key === "string" && CAPABILITY_KEYS.has(key));
  }
  if (fields.avatarVersion !== undefined) {
    const version = fields.avatarVersion;
    if (version !== null && (typeof version !== "number" || !Number.isFinite(version))) return null;
    session.avatarVersion = version;
  }
  for (const key of ["teamMember", "admin"] as const) {
    const value = fields[key];
    if (value === undefined) continue;
    if (typeof value !== "boolean") return null;
    session[key] = value;
  }
  return session;
}
