/**
 * Authentication: the one module pages, loaders, actions and routes import it from.
 *
 *   - auth/session-state.ts: where the current session comes from. On the server, the web's
 *     cookie or a desktop request's bearer token (auth/desktop-request.ts); in the desktop build,
 *     the desktop's snapshot of its member (apps/desktop/src/platform/session-state.ts, which
 *     replaces that one module).
 *   - auth/guards.ts: the guards (requireSession, requirePermission and the rest), shared by both
 *     clients, so a rule is written once.
 *   - auth/session-record.ts: a session from an account, and whether it still needs setup.
 */
export type { AuthMode, AuthState } from "./session-state";
export { SESSION_COOKIE, GUEST_COOKIE, isProductionDeployment, missingProductionSetup, signIn, signInChecked, signOut, clearSessionCookie, sessionForToken, currentSessionToken, getAuthState, ensureLocalOwnerAccount, getSession, authMode } from "./session-state";
export { NotAuthorizedError, isOwner, requireSession, requireSessionForSetup, requireTeamMember, requirePermission, requireOwner, requireRiotAccountEditor, requirePlayerEditor, requireOpenableProfile } from "./guards";
export { sessionFromUser, needsSetup } from "./session-record";
export type { AccessRole, Session } from "./permissions";
export { hasPermission, canEditPlayer, isAdmin, describeAccess, ROLE_LABELS_USER } from "./permissions";
