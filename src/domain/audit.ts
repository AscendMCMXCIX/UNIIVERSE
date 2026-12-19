/*
  The admin and security actions UNIIVERSE records (server/audit/log.ts) and how Admin Mode →
  Audit Logs names and groups them. A new recorded action gets its label and its category here.
*/

export const AUDIT_ACTIONS = {
  "owner.setup": "Created the Owner account",
  "owner.recover": "Recovered Owner access with the setup key",
  "account.create": "Created an account",
  "account.password-reset": "Issued a temporary password",
  "account.password-withdrawn": "Withdrew an account's password",
  "account.activate": "Reactivated an account",
  "account.deactivate": "Deactivated an account",
  "account.delete": "Deleted an account",
  "account.role": "Changed an account's role",
  "account.access": "Changed an account's access level",
  "account.groups": "Changed an account's extra access",
  "account.permissions": "Changed an account's permissions",
  "account.team-member": "Changed team membership",
  "account.admin-grant": "Granted administrator access",
  "account.admin-revoke": "Removed administrator access",
  "account.display-name": "Changed a member's display name",
  "account.username": "Changed a member's username",
  "self.username": "Changed their own username",
  "self.display-name": "Changed their own display name",
  "self.picture": "Changed their own picture",
  "self.picture-remove": "Removed their own picture",
  "account.sign-out-everywhere": "Signed an account out everywhere",
  "account.picture-replace": "Replaced a member's picture",
  "account.picture-remove": "Removed a member's picture",
  "account.link-hide": "Hid a member's public link",
  "account.link-remove": "Removed a member's link",
  "certification.created": "Created the certification account",
  "certification.opened": "Switched the certification account on",
  "certification.extended": "Extended the certification account's window",
  "certification.closed": "Switched the certification account off",
  "riot.link": "Linked a member's Riot account",
  "riot.unlink": "Unlinked a member's Riot account",
  "riot.replace": "Changed a member's Riot account",
  "riot.main": "Changed a member's Main Riot account",
  "profile.delete": "Deleted a player profile",
  "profile.archive": "Archived a player profile",
  "profile.restore": "Restored a player profile",
  "profile.edit": "Changed a member's roles or champion pools",
  "password.change": "Changed their own password",
  "preset.save": "Saved an access level",
  "preset.delete": "Deleted an access level",
  "branding.save": "Changed branding",
  "branding.reset": "Reset branding",
  "branding.asset": "Uploaded a branding image",
  "branding.asset-remove": "Removed a branding image",
  // Earlier entries only: the public page's own settings panel was removed (20 Oct 2026).
  "branding.public-site": "Changed the public page",
  "resources.add": "Added a resource",
  "resources.edit": "Changed a resource",
  "resources.remove": "Removed a resource",
  "resources.restore": "Restored removed default resources",
  // Earlier entries only: Matchup notes retired 1 Dec 2026.
  "matchup-note.create": "Wrote a matchup note draft",
  "matchup-note.update": "Changed a matchup note draft",
  "matchup-note.publish": "Published a matchup note",
  "matchup-note.confirm": "Confirmed a matchup note for a new patch",
  "matchup-note.unpublish": "Unpublished a matchup note",
  "matchup-note.retire": "Retired a matchup note",
  "matchup-note.delete-draft": "Deleted a matchup note draft",
  // Earlier entries only: Clash Scout was retired (23 Oct 2026).
  "clash.scout-delete": "Deleted a Clash scout",
  "privacy.erase": "Permanently erased a person's personal data",
  "privacy.release": "Released an erased person's Riot accounts",
  "privacy.reconcile": "Re-applied erasure records",
  "privacy.export": "Exported the erasure records",
  "privacy.import": "Imported erasure records",
  "jobs.schedule": "Changed job schedules",
  "jobs.run": "Ran a background job",
  "demo.data": "Changed demo data",
} as const;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

/** The Audit Logs filter: every recorded action belongs to exactly one category. */
export const AUDIT_CATEGORIES = {
  access: { label: "Access & permissions", actions: ["account.role", "account.access", "account.groups", "account.permissions", "account.admin-grant", "account.admin-revoke", "preset.save", "preset.delete"] },
  accounts: { label: "Accounts & passwords", actions: ["owner.setup", "owner.recover", "account.create", "account.password-reset", "account.password-withdrawn", "account.activate", "account.deactivate", "account.delete", "account.team-member", "account.display-name", "account.username", "account.sign-out-everywhere", "account.picture-replace", "account.picture-remove", "account.link-hide", "account.link-remove", "certification.created", "certification.opened", "certification.extended", "certification.closed", "riot.link", "riot.unlink", "riot.replace", "riot.main", "profile.delete", "profile.archive", "profile.restore", "profile.edit", "password.change", "self.username", "self.display-name", "self.picture", "self.picture-remove"] },
  settings: { label: "Platform settings", actions: ["branding.save", "branding.reset", "branding.asset", "branding.asset-remove", "branding.public-site", "resources.add", "resources.edit", "resources.remove", "resources.restore", "matchup-note.create", "matchup-note.update", "matchup-note.publish", "matchup-note.confirm", "matchup-note.unpublish", "matchup-note.retire", "matchup-note.delete-draft"] },
  data: { label: "Data & jobs", actions: ["clash.scout-delete", "jobs.schedule", "jobs.run", "demo.data"] },
  privacy: { label: "Personal data", actions: ["privacy.erase", "privacy.release", "privacy.reconcile", "privacy.export", "privacy.import"] },
} as const satisfies Record<string, { label: string; actions: readonly AuditAction[] }>;

export type AuditCategory = keyof typeof AUDIT_CATEGORIES;

export function isAuditCategory(value: unknown): value is AuditCategory {
  return typeof value === "string" && Object.hasOwn(AUDIT_CATEGORIES, value);
}

export function auditLabel(action: string): string {
  return (AUDIT_ACTIONS as Record<string, string>)[action] ?? action;
}
