/*
  The server actions the desktop may call (docs/2.0/decisions/0012-desktop-action-call.md).

  On the desktop every server action runs on the server: the desktop's build turns each export of
  a "use server" module into a call to POST /api/desktop/actions/run, and the server runs the
  action named here, with the desktop's session, its own guard and its own input checks. Only the
  actions listed in DESKTOP_ACTIONS can be called that way: the 82 the interface calls
  (docs/2.0/FEATURE_PARITY.md, "Writes") less the three that start a browser session, 79. Of those
  three, the sign-in is done on the device (NATIVE_ON_DESKTOP: the desktop build runs the desktop's
  own function in its place, PLAN-phase8 8t); every other export of a "use server" module is in
  NOT_ON_DESKTOP, each with the reason, the four of the certification account's panel among them,
  which the interface calls on the website alone (its component draws them there alone; the test
  lists them, WEBSITE_ONLY). src/lib/desktop-actions.test.ts fails when an action is in none of the
  three lists or in two, when the interface calls an action the list lacks, or when a listed action
  takes or returns a value the wire cannot carry (src/lib/action-wire.ts).

  Each entry says whether the action is a read or a write (docs/2.0/FEATURE_PARITY.md, "Writes").
  The desktop requires the connection and queues nothing: a write runs on the server when it is
  made, or is refused with its input kept (docs/2.0/decisions/0022-connectivity-required.md).
  `consequential` marks the inventory's †: a write that another member's change can make stale,
  which its shared action guards with the value the page saw, for both clients (phase 10).
  `stores` marks the reads that may store what Riot returns on the server (the game window's
  details, timeline and ranks, phase 10): their answers carry the sync cursor, as a write's do
  (mayWrite).

  This module is data only, with no imports: the desktop's browser code and the server both read it.
*/

/** The "use server" modules in src/server/actions, by file name. */
export type ActionModule =
  | "account"
  | "accounts"
  | "audit"
  | "auth"
  | "branding"
  | "champion-preview"
  | "match-history"
  | "matches"
  | "member-admin"
  | "player-peek"
  | "players"
  | "privacy"
  | "recovery"
  | "resources"
  | "settings"
  | "users";

export type ActionKind = "read" | "write";

export interface DesktopAction {
  readonly module: ActionModule;
  readonly kind: ActionKind;
  readonly consequential?: true;
  readonly stores?: true;
}

export const DESKTOP_ACTIONS = {
  // account.ts
  changeUsernameAction: { module: "account", kind: "write" },
  changeDisplayNameAction: { module: "account", kind: "write" },
  ownSocialLinksAction: { module: "account", kind: "read" },
  saveSocialLinksAction: { module: "account", kind: "write" },
  uploadAvatarAction: { module: "account", kind: "write" },
  removeAvatarAction: { module: "account", kind: "write" },
  signOutOtherDevicesAction: { module: "account", kind: "write" },
  // accounts.ts
  addPlayerAccountAction: { module: "accounts", kind: "write" },
  changeRiotIdAction: { module: "accounts", kind: "write" },
  removePlayerAccountAction: { module: "accounts", kind: "write", consequential: true },
  setMainAccountAction: { module: "accounts", kind: "write", consequential: true },
  reorderAccountsAction: { module: "accounts", kind: "write" },
  syncPlayerAccountAction: { module: "accounts", kind: "write" },
  retryPendingAccountsAction: { module: "accounts", kind: "write" },
  checkRiotKeyAction: { module: "accounts", kind: "write" },
  // audit.ts
  loadOlderAuditAction: { module: "audit", kind: "read" },
  personActivityAction: { module: "audit", kind: "read" },
  // auth.ts
  saveSetupProgressAction: { module: "auth", kind: "write" },
  setPermanentPasswordAction: { module: "auth", kind: "write" },
  finishSetupAction: { module: "auth", kind: "write" },
  // branding.ts
  saveBrandingAction: { module: "branding", kind: "write", consequential: true },
  resetBrandingAction: { module: "branding", kind: "write", consequential: true },
  finishBrandUploadAction: { module: "branding", kind: "write" },
  removeBrandAssetAction: { module: "branding", kind: "write" },
  // champion-preview.ts
  getChampionPreviewAction: { module: "champion-preview", kind: "read" },
  getPairingGamesAction: { module: "champion-preview", kind: "read" },
  // match-history.ts
  getMatchDetailAction: { module: "match-history", kind: "read", stores: true },
  getMatchTimelineAction: { module: "match-history", kind: "read", stores: true },
  getMatchGroupsAction: { module: "match-history", kind: "read" },
  getMatchMeetingsAction: { module: "match-history", kind: "read" },
  getMatchRanksAction: { module: "match-history", kind: "read", stores: true },
  refreshMatchesAction: { module: "match-history", kind: "write" },
  catchUpFiguresAction: { module: "match-history", kind: "write" },
  // matches.ts
  setTeamBookmarkAction: { module: "matches", kind: "write" },
  // member-admin.ts
  setMemberDisplayNameAction: { module: "member-admin", kind: "write" },
  setMemberUsernameAction: { module: "member-admin", kind: "write" },
  signOutEverywhereAction: { module: "member-admin", kind: "write" },
  moderatePictureAction: { module: "member-admin", kind: "write" },
  moderateSocialLinkAction: { module: "member-admin", kind: "write" },
  saveAccessAction: { module: "member-admin", kind: "write" },
  // player-peek.ts
  getPlayerPeekAction: { module: "player-peek", kind: "read" },
  // players.ts
  archivePlayerAction: { module: "players", kind: "write", consequential: true },
  setLineupSlotAction: { module: "players", kind: "write", consequential: true },
  setLineupSubstituteAction: { module: "players", kind: "write", consequential: true },
  // A teammate's profile (someone with edit-players saving another player's) is consequential: its version guards it (src/server/actions/players.ts).
  saveProfilePatchAction: { module: "players", kind: "write" },
  setCardStyleAction: { module: "players", kind: "write" },
  uploadCardBannerAction: { module: "players", kind: "write" },
  removeCardBannerAction: { module: "players", kind: "write" },
  listChampionSkinsAction: { module: "players", kind: "read" },
  cardPreviewFiguresAction: { module: "players", kind: "read" },
  // privacy.ts
  previewErasureAction: { module: "privacy", kind: "read" },
  previewFormerErasureAction: { module: "privacy", kind: "read" },
  eraseAction: { module: "privacy", kind: "write" },
  eraseFormerAction: { module: "privacy", kind: "write" },
  releaseErasureAction: { module: "privacy", kind: "write" },
  reconcileErasuresAction: { module: "privacy", kind: "write" },
  exportErasuresAction: { module: "privacy", kind: "write" },
  importErasuresAction: { module: "privacy", kind: "write" },
  // resources.ts
  addResourceAction: { module: "resources", kind: "write", consequential: true },
  updateResourceAction: { module: "resources", kind: "write", consequential: true },
  setResourceHiddenAction: { module: "resources", kind: "write", consequential: true },
  moveResourceAction: { module: "resources", kind: "write", consequential: true },
  removeResourceAction: { module: "resources", kind: "write", consequential: true },
  restoreResourceDefaultsAction: { module: "resources", kind: "write", consequential: true },
  // settings.ts
  runJobAction: { module: "settings", kind: "write" },
  saveScheduleAction: { module: "settings", kind: "write" },
  demoDataAction: { module: "settings", kind: "write" },
  // users.ts
  verifyRiotIdAction: { module: "users", kind: "write" },
  createPlayerAccountAction: { module: "users", kind: "write" },
  resetPasswordAction: { module: "users", kind: "write" },
  withdrawTemporaryPasswordAction: { module: "users", kind: "write" },
  setAccountActiveAction: { module: "users", kind: "write" },
  reactivateWithTemporaryPasswordAction: { module: "users", kind: "write" },
  deleteAccountAction: { module: "users", kind: "write" },
  deleteProfileAction: { module: "users", kind: "write" },
  changeOwnPasswordAction: { module: "users", kind: "write" },
  completeProfileAction: { module: "users", kind: "write" },
  savePermissionPresetAction: { module: "users", kind: "write" },
  deletePermissionPresetAction: { module: "users", kind: "write" },
} as const satisfies Record<string, DesktopAction>;

export type DesktopActionName = keyof typeof DESKTOP_ACTIONS;

/** Whether an action may change rows on the server, so its answer carries the sync cursor: every write, and the reads that store Riot's answers. */
export function mayWrite(entry: DesktopAction): boolean {
  return entry.kind === "write" || entry.stores === true;
}

/** The desktop's entry for an exported action name, or null: never a property of Object.prototype. */
export function desktopAction(name: string): DesktopAction | null {
  return Object.hasOwn(DESKTOP_ACTIONS, name) ? DESKTOP_ACTIONS[name as DesktopActionName] : null;
}

const NO_COMPONENT = "No component calls it (docs/2.0/FEATURE_PARITY.md, \"Writes\").";
const CERTIFICATION_PANEL = "Owner only; it shows the certification password, which never crosses the action call.";
const ACCESS_DIALOG = "No component calls it: administrators save access through saveAccessAction.";

/**
 * The exports of a "use server" module the desktop does on the device instead, by exported name, with
 * why: the desktop's build runs the desktop's own function in the action's place
 * (apps/desktop/src/platform/server-actions.ts, onDevice), never the server's action.
 */
export const NATIVE_ON_DESKTOP: Readonly<Record<string, string>> = {
  loginAction: "Signs in through the shell's sign_in, which keeps the token in Credential Manager (ADR 0006); the web's form and messages are unchanged.",
};

/** Every other export of a "use server" module, by exported name, with why the desktop does not call it. */
export const NOT_ON_DESKTOP: Readonly<Record<string, string>> = {
  setupOwnerAction: "Creates a new deployment's first Owner and starts a browser session: web only (docs/2.0/FEATURE_PARITY.md, /setup).",
  recoveryAction: "The Owner's recovery with the deployment's setup key, which starts a browser session: web only (docs/2.0/FEATURE_PARITY.md, /recover).",
  logoutAction: "No component calls it: the website signs out through /api/auth/logout, the desktop through its shell's sign_out.",
  uploadBrandAssetAction: "No component calls it: brand images upload through /api/branding/upload.",
  currentSessionAction: NO_COMPONENT,
  listErasuresAction: NO_COMPONENT,
  recoveryAvailable: NO_COMPONENT,
  getManagedResourcesAction: NO_COMPONENT,
  setTeamMemberAction: NO_COMPONENT,
  setAdministratorAction: ACCESS_DIALOG,
  setAccountRoleAction: ACCESS_DIALOG,
  setUserPermissionsAction: ACCESS_DIALOG,
  setAccessLevelAction: ACCESS_DIALOG,
  setAccessGroupsAction: ACCESS_DIALOG,
  // The certification account's panel (Admin → People; ADR 0021's D2): the website's alone. Its
  // component draws the controls on the web only (PLATFORM), so the desktop never calls them, and
  // the desktop build's stub of each refuses without a request (src/lib/desktop-actions.test.ts, WEBSITE_ONLY).
  createCertificationAccountAction: CERTIFICATION_PANEL,
  openCertificationWindowAction: CERTIFICATION_PANEL,
  extendCertificationWindowAction: CERTIFICATION_PANEL,
  closeCertificationWindowAction: CERTIFICATION_PANEL,
};
