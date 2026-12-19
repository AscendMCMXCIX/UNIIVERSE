/*
  The spec files that run on the desktop project only: every test in them skips on a phone and a
  tablet (a desktop window's pages, the one-screen workspace, Admin Mode, the Studio, a test that
  sets its own sizes). playwright.config.ts leaves them out of the phone and tablet projects.

  Why: CI splits the browser suite into four shards by the number of tests, and a test that skips
  at once counts as much as one that runs for a minute. With these files' 280 phone and 280 tablet
  placeholders counted, the shard of desktop specs ran past its 45-minute limit while another
  finished in 10 (PR #356, 28 Nov 2026; docs/CI_USAGE.md). Leaving them out removes no check: those
  tests never ran on a phone or a tablet.

  A spec listed here runs on the desktop project alone. To give one of its tests a phone or tablet
  run, take the file out of this list. src/app/e2e-projects.test.ts checks that every file listed
  still exists and still says it is for the desktop.
*/
export const DESKTOP_ONLY_SPECS: readonly string[] = [
  "account-privacy.spec.ts",
  "admin-branding.spec.ts",
  "admin-previews.spec.ts",
  "admin-safety.spec.ts",
  "admin.spec.ts",
  "all-champions-workspace.spec.ts",
  "audit-workspace.spec.ts",
  "auto-update.spec.ts",
  "bookmarks.spec.ts",
  "card-layout.spec.ts",
  "card-names.spec.ts",
  "card-studio.spec.ts",
  "certification-account.spec.ts",
  "champion-intel-workspace.spec.ts",
  "demo-viewer.spec.ts",
  "design-parity.spec.ts",
  "desktop-frame.spec.ts",
  "erasure.spec.ts",
  "field-metrics.spec.ts",
  "flex-refresh.spec.ts",
  "hydration.spec.ts",
  "install-app.spec.ts",
  "leaderboards-full-roster.spec.ts",
  "leaderboards-new-season.spec.ts",
  "matches-workspace.spec.ts",
  "offline-recovery.spec.ts",
  "one-screen-dash.spec.ts",
  "one-screen.spec.ts",
  "page-error.spec.ts",
  "people-workspace.spec.ts",
  "permission-boundaries.spec.ts",
  "profile-sync.spec.ts",
  "pwa.spec.ts",
  "seasons.spec.ts",
  "section-tabs-scrollbar.spec.ts",
  "security-headers.spec.ts",
  "settings-workspace.spec.ts",
  "sidebar-motion.spec.ts",
  "studio-previews.spec.ts",
  "studio-touch.spec.ts",
  "system-health-workspace.spec.ts",
  "team-logo.spec.ts",
  "team.spec.ts",
  "white-label.spec.ts",
  "workspace-helper.spec.ts",
];

/** The phone and tablet projects' testIgnore: the WebKit spec and the desktop-only specs. */
export const notOnTouchProjects: RegExp[] = [/webkit\.spec\.ts/, ...DESKTOP_ONLY_SPECS.map((f) => new RegExp(`(^|/)${f.replace(/[.]/g, "\\.")}$`))];
