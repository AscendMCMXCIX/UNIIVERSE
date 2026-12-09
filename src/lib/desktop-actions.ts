/*
  The server actions the desktop may call (docs/2.0/decisions/0012-desktop-action-call.md).

  On the desktop every server action runs on the server: the desktop's build turns each export of
  a "use server" module into a call to POST /api/desktop/actions/run, and the server runs the
  action named here, with the desktop's session, its own guard and its own input checks. Only the
  actions listed in DESKTOP_ACTIONS can be called that way: the 82 the interface calls
  (docs/2.0/FEATURE_PARITY.md, "Writes") less the three that start a browser session, 79. Every other
  export of a "use server" module is in NOT_ON_DESKTOP with the reason. src/lib/desktop-actions.test.ts
  fails when an action is in neither list, when the interface calls an action the list lacks, or
  when a listed action takes or returns a value the wire cannot carry (src/lib/action-wire.ts).

  Each entry carries the action's offline class from the write inventory, which the outbox
  (docs/2.0/SYNC.md §9, phase 12) settles:
    - O: personal; may queue offline in the outbox;
    - Q: may queue only if the server checks the row's version on replay;
    - N: needs the server at the time (Riot, passwords, sessions, files, admin);
    - R: a read, run on the server.
  `consequential` marks the inventory's †: refused offline with the input kept, whatever the class.
  `stores` marks the reads that may store what Riot returns on the server (the game window's
  details, timeline and ranks, phase 10): their answers carry the sync cursor, as a write's do
  (mayWrite). The outbox queues O actions only for the caller's own profile: setCardStyleAction and
  reorderAccountsAction also let an editor change another member's, which queues as Q (phase 12).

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

export type OfflineClass = "O" | "Q" | "N" | "R";

export interface DesktopAction {
  readonly module: ActionModule;
  readonly offline: OfflineClass;
  readonly consequential?: true;
  readonly stores?: true;
}

export const DESKTOP_ACTIONS = {
  // account.ts
  changeUsernameAction: { module: "account", offline: "Q" },
  changeDisplayNameAction: { module: "account", offline: "Q" },
  ownSocialLinksAction: { module: "account", offline: "R" },
  saveSocialLinksAction: { module: "account", offline: "O" },
  uploadAvatarAction: { module: "account", offline: "Q" },
  removeAvatarAction: { module: "account", offline: "Q" },
  signOutOtherDevicesAction: { module: "account", offline: "N" },
  // accounts.ts
  addPlayerAccountAction: { module: "accounts", offline: "N" },
  changeRiotIdAction: { module: "accounts", offline: "N" },
  removePlayerAccountAction: { module: "accounts", offline: "Q", consequential: true },
  setMainAccountAction: { module: "accounts", offline: "Q", consequential: true },
  reorderAccountsAction: { module: "accounts", offline: "O" },
  syncPlayerAccountAction: { module: "accounts", offline: "N" },
  retryPendingAccountsAction: { module: "accounts", offline: "N" },
  checkRiotKeyAction: { module: "accounts", offline: "N" },
  // audit.ts
  loadOlderAuditAction: { module: "audit", offline: "R" },
  personActivityAction: { module: "audit", offline: "R" },
  // auth.ts
  saveSetupProgressAction: { module: "auth", offline: "O" },
  setPermanentPasswordAction: { module: "auth", offline: "N" },
  finishSetupAction: { module: "auth", offline: "Q" },
  // branding.ts
  saveBrandingAction: { module: "branding", offline: "Q", consequential: true },
  resetBrandingAction: { module: "branding", offline: "Q", consequential: true },
  finishBrandUploadAction: { module: "branding", offline: "N" },
  removeBrandAssetAction: { module: "branding", offline: "N" },
  // champion-preview.ts
  getChampionPreviewAction: { module: "champion-preview", offline: "R" },
  getPairingGamesAction: { module: "champion-preview", offline: "R" },
  // match-history.ts
  getMatchDetailAction: { module: "match-history", offline: "R", stores: true },
  getMatchTimelineAction: { module: "match-history", offline: "R", stores: true },
  getMatchGroupsAction: { module: "match-history", offline: "R" },
  getMatchMeetingsAction: { module: "match-history", offline: "R" },
  getMatchRanksAction: { module: "match-history", offline: "R", stores: true },
  refreshMatchesAction: { module: "match-history", offline: "N" },
  catchUpFiguresAction: { module: "match-history", offline: "N" },
  // matches.ts
  setTeamBookmarkAction: { module: "matches", offline: "O" },
  // member-admin.ts
  setMemberDisplayNameAction: { module: "member-admin", offline: "N" },
  setMemberUsernameAction: { module: "member-admin", offline: "N" },
  signOutEverywhereAction: { module: "member-admin", offline: "N" },
  moderatePictureAction: { module: "member-admin", offline: "N" },
  moderateSocialLinkAction: { module: "member-admin", offline: "N" },
  saveAccessAction: { module: "member-admin", offline: "N" },
  // player-peek.ts
  getPlayerPeekAction: { module: "player-peek", offline: "R" },
  // players.ts
  archivePlayerAction: { module: "players", offline: "Q", consequential: true },
  setLineupSlotAction: { module: "players", offline: "Q", consequential: true },
  setLineupSubstituteAction: { module: "players", offline: "Q", consequential: true },
  // A teammate's profile (someone with edit-players saving another player's) is consequential; the outbox decides per call (phase 12).
  saveProfilePatchAction: { module: "players", offline: "O" },
  setCardStyleAction: { module: "players", offline: "O" },
  uploadCardBannerAction: { module: "players", offline: "Q" },
  removeCardBannerAction: { module: "players", offline: "Q" },
  listChampionSkinsAction: { module: "players", offline: "R" },
  cardPreviewFiguresAction: { module: "players", offline: "R" },
  // privacy.ts
  previewErasureAction: { module: "privacy", offline: "R" },
  previewFormerErasureAction: { module: "privacy", offline: "R" },
  eraseAction: { module: "privacy", offline: "N" },
  eraseFormerAction: { module: "privacy", offline: "N" },
  releaseErasureAction: { module: "privacy", offline: "N" },
  reconcileErasuresAction: { module: "privacy", offline: "N" },
  exportErasuresAction: { module: "privacy", offline: "N" },
  importErasuresAction: { module: "privacy", offline: "N" },
  // resources.ts
  addResourceAction: { module: "resources", offline: "Q", consequential: true },
  updateResourceAction: { module: "resources", offline: "Q", consequential: true },
  setResourceHiddenAction: { module: "resources", offline: "Q", consequential: true },
  moveResourceAction: { module: "resources", offline: "Q", consequential: true },
  removeResourceAction: { module: "resources", offline: "Q", consequential: true },
  restoreResourceDefaultsAction: { module: "resources", offline: "Q", consequential: true },
  // settings.ts
  runJobAction: { module: "settings", offline: "N" },
  saveScheduleAction: { module: "settings", offline: "N" },
  demoDataAction: { module: "settings", offline: "N" },
  // users.ts
  verifyRiotIdAction: { module: "users", offline: "N" },
  createPlayerAccountAction: { module: "users", offline: "N" },
  resetPasswordAction: { module: "users", offline: "N" },
  withdrawTemporaryPasswordAction: { module: "users", offline: "N" },
  setAccountActiveAction: { module: "users", offline: "N" },
  reactivateWithTemporaryPasswordAction: { module: "users", offline: "N" },
  deleteAccountAction: { module: "users", offline: "N" },
  deleteProfileAction: { module: "users", offline: "N" },
  changeOwnPasswordAction: { module: "users", offline: "N" },
  completeProfileAction: { module: "users", offline: "N" },
  savePermissionPresetAction: { module: "users", offline: "N" },
  deletePermissionPresetAction: { module: "users", offline: "N" },
} as const satisfies Record<string, DesktopAction>;

export type DesktopActionName = keyof typeof DESKTOP_ACTIONS;

/** Whether an action may change rows on the server, so its answer carries the sync cursor: every class but a read, and the reads that store Riot's answers. */
export function mayWrite(entry: DesktopAction): boolean {
  return entry.offline !== "R" || entry.stores === true;
}

/** The desktop's entry for an exported action name, or null: never a property of Object.prototype. */
export function desktopAction(name: string): DesktopAction | null {
  return Object.hasOwn(DESKTOP_ACTIONS, name) ? DESKTOP_ACTIONS[name as DesktopActionName] : null;
}

const NO_COMPONENT = "No component calls it (docs/2.0/FEATURE_PARITY.md, \"Writes\").";
const ACCESS_DIALOG = "No component calls it: administrators save access through saveAccessAction.";

/** Every other export of a "use server" module, by exported name, with why the desktop does not call it. */
export const NOT_ON_DESKTOP: Readonly<Record<string, string>> = {
  loginAction: "Starts a browser session (a cookie). The desktop signs in through its shell's sign_in, which keeps its own session's token in the operating system's store (ADR 0006).",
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
};
