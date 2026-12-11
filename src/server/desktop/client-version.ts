/*
  The desktop's minimum version. Installed desktops and the server update separately, so a server
  that retires an action's old shape (docs/2.0/decisions/0012-desktop-action-call.md) or a sync
  protocol (docs/2.0/SYNC.md §14) needs a way to turn away the desktops that still speak it: this.
  The proxy (src/proxy.ts) asks desktopVersionRefused() about every request it does not pass on as
  public, before the accounts check and the desktop's bearer check, and answers a desktop below the
  minimum with 426 { ok: false, error: "outdated" }, which the desktop is to show as the action
  call's "outdated" message.

  It is about compatibility, never authorization. It only ever adds a refusal, and it lets through
  whatever it cannot read: no User-Agent, a browser's, another program's, a version that is not
  SemVer. The rules after it then decide exactly as they did before, so a slip in reading an agent
  can never turn every desktop away, and nothing refused today is let through. Three requests are
  never refused here, whatever the version, so an outdated desktop can still sign in, sign out and
  check for its update (DESKTOP_VERSION_EXEMPT); the rules after the gate still apply to them. Each
  is the shell's own request, matched exactly.

  MIN_DESKTOP_VERSION changes only in a reviewed server change, and only once a release at or above
  it has been published. The answer is a contract with installed desktops: its status and its body
  never change, and it names no version.

  This module imports nothing: the proxy loads it, ahead of every page and route it matches.
*/

/** The oldest desktop the server answers. "2.0.0-alpha.0" is the first version, so nothing is refused yet. */
export const MIN_DESKTOP_VERSION = "2.0.0-alpha.0";

/** The product token the desktop's shell puts first in its User-Agent: `UNIIVERSE-Desktop/<version>`. */
export const DESKTOP_AGENT = "UNIIVERSE-Desktop";

/** The desktop's endpoints: the only paths the gate looks at. */
const DESKTOP_API = "/api/desktop";

/**
 * A version as SemVer 2.0.0 writes it, without its build metadata, which precedence ignores. Each
 * number is kept as its digits (no leading zeros), so a number of any length compares exactly.
 */
export interface Version {
  readonly core: readonly [string, string, string];
  readonly prerelease: readonly string[];
}

const NUMBER = "0|[1-9][0-9]*";
const PRERELEASE_IDENTIFIER = `(?:${NUMBER}|[0-9]*[A-Za-z-][0-9A-Za-z-]*)`;
const BUILD_IDENTIFIER = "[0-9A-Za-z-]+";
const SEMVER = new RegExp(`^(${NUMBER})\\.(${NUMBER})\\.(${NUMBER})(?:-(${PRERELEASE_IDENTIFIER}(?:\\.${PRERELEASE_IDENTIFIER})*))?(?:\\+${BUILD_IDENTIFIER}(?:\\.${BUILD_IDENTIFIER})*)?$`);
const DIGITS = /^[0-9]+$/;

/**
 * A SemVer 2.0.0 version: three numbers without leading zeros, then optional pre-release
 * identifiers (numbers without leading zeros, or letters, digits and hyphens), then optional build
 * metadata; at most 64 characters. Null for anything else.
 */
export function parseVersion(text: string): Version | null {
  if (typeof text !== "string" || text.length > 64) return null;
  const match = SEMVER.exec(text);
  if (!match) return null;
  return { core: [match[1]!, match[2]!, match[3]!], prerelease: match[4] === undefined ? [] : match[4].split(".") };
}

/** Two numbers written without leading zeros: the longer is the larger; of equal length, the first digit that differs decides. */
function compareNumbers(a: string, b: string): number {
  if (a.length !== b.length) return a.length < b.length ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Two pre-release identifiers: numbers by value, below any other identifier; the others in ASCII order. */
function compareIdentifiers(a: string, b: string): number {
  const aNumber = DIGITS.test(a);
  const bNumber = DIGITS.test(b);
  if (aNumber && bNumber) return compareNumbers(a, b);
  if (aNumber !== bNumber) return aNumber ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Precedence as SemVer 2.0.0 §11 orders it: -1 when `a` comes before `b`, 1 after, 0 when equal (build metadata never counts). */
export function compareVersions(a: Version, b: Version): -1 | 0 | 1 {
  for (let i = 0; i < 3; i++) {
    const order = compareNumbers(a.core[i]!, b.core[i]!);
    if (order !== 0) return order < 0 ? -1 : 1;
  }
  // A pre-release comes before its release.
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    if (a.prerelease.length === b.prerelease.length) return 0;
    return a.prerelease.length === 0 ? 1 : -1;
  }
  const shared = Math.min(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < shared; i++) {
    const order = compareIdentifiers(a.prerelease[i]!, b.prerelease[i]!);
    if (order !== 0) return order < 0 ? -1 : 1;
  }
  // Equal as far as the shorter goes: the longer comes after.
  if (a.prerelease.length === b.prerelease.length) return 0;
  return a.prerelease.length < b.prerelease.length ? -1 : 1;
}

/**
 * The desktop's version, from the product token its shell puts first in the User-Agent
 * (`UNIIVERSE-Desktop/2.0.0`); whatever follows a space or a tab (a comment, another product) is
 * ignored. Null when the agent does not start with that token or its version is not SemVer.
 */
export function desktopVersion(userAgent: string | null | undefined): Version | null {
  const prefix = `${DESKTOP_AGENT}/`;
  if (typeof userAgent !== "string" || !userAgent.startsWith(prefix)) return null;
  const rest = userAgent.slice(prefix.length);
  const end = rest.search(/[ \t]/);
  return parseVersion(end === -1 ? rest : rest.slice(0, end));
}

/**
 * The requests the gate never refuses, whatever the version, each the shell's own
 * (apps/desktop/src-tauri/src): sign-in and sign-out (server.rs, sign_in and sign_out), and the
 * update check (updates.rs, endpoint), which the updater plugin sends with GET and its own agent.
 * Each `{{name}}` stands for exactly one path segment, which the updater fills in; everything else
 * must match exactly, so nothing under, beside or longer than these paths is exempt. The rules after
 * the gate still apply to them. src/server/desktop/client-version.test.ts reads them from the
 * shell's sources.
 */
export const DESKTOP_VERSION_EXEMPT: readonly { readonly method: "GET" | "POST"; readonly path: string }[] = [
  { method: "POST", path: "/api/desktop/session" },
  { method: "POST", path: "/api/desktop/session/end" },
  { method: "GET", path: "/api/desktop/update/{{target}}/{{arch}}/{{current_version}}" },
];

const PLACEHOLDER = /^\{\{[a-z_]+\}\}$/;

function exempt(method: string, pathname: string): boolean {
  const segments = pathname.split("/");
  return DESKTOP_VERSION_EXEMPT.some(({ method: allowed, path }) => {
    const pattern = path.split("/");
    return allowed === method && pattern.length === segments.length && pattern.every((part, i) => (PLACEHOLDER.test(part) ? segments[i] !== "" : part === segments[i]));
  });
}

/**
 * Whether the server turns this request away as coming from a desktop below the minimum: only a
 * request under /api/desktop, other than the exempt ones, from an agent whose version can be read
 * and is below `minimum`. Anything else (another path, no agent, an unreadable one, a minimum that
 * does not parse) is never refused here, and passes on to the rules that follow.
 */
export function desktopVersionRefused(method: string, pathname: string, userAgent: string | null | undefined, minimum: string = MIN_DESKTOP_VERSION): boolean {
  if (pathname !== DESKTOP_API && !pathname.startsWith(`${DESKTOP_API}/`)) return false;
  if (exempt(method, pathname)) return false;
  const version = desktopVersion(userAgent);
  const floor = parseVersion(minimum);
  return version !== null && floor !== null && compareVersions(version, floor) < 0;
}
