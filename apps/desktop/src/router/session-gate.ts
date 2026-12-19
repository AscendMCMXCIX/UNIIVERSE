import type { Session } from "@/server/auth/permissions";
import { websiteAddress } from "../platform/website-address";
import type { Location } from "./context";

/*
  The router's gate (PLAN-phase8 8r; desktop-session §3.10): which of the app's pages a session may
  open, as a pure rule on the router's location. It reads the session the start set (start.ts) and
  never writes it. The router asks it when it navigates and when it prepares the first page, and
  carries out what it answers (8s puts it into router/app.tsx):
    - signed out (none or ended; Q2): only the sign-in and the privacy notice render in the app. The
      website's own signed-out pages open on the website, in the system browser: the team page and
      what is under it (/public), the owner's recovery (/recover) and a new deployment's first setup
      (/setup), which are web-only (Q3). The start page goes to the sign-in, and anything else to the
      sign-in with the page to return to;
    - a temporary password (passwordOnly): the password step (/welcome) and the privacy notice only;
      anything else goes to the password step;
    - a live session: the web's own redirects, which its pages make themselves (a signed-in member on
      /login goes to /). The gate adds none. Unfinished setup with a permanent password is live: the
      start shows setupOnWebsite before any page (start-decision.ts, row 12).
*/

export type GateMode = "signedOut" | "passwordOnly" | "live";

export type GateVerdict =
  /** The router opens the page asked for. */
  | { kind: "page" }
  /** The router opens this path of the app in its place. */
  | { kind: "redirect"; to: string }
  /** The system browser opens this address on the website, and the app stays where it is. */
  | { kind: "website"; href: string };

/** The mode a session gives: none is signed out, a temporary password allows only its own step, and any other is live. */
export function gateMode(session: Session | null): GateMode {
  if (!session) return "signedOut";
  return session.mustChangePassword ? "passwordOnly" : "live";
}

const SIGN_IN = "/login";
const PRIVACY = "/privacy";
const PASSWORD_STEP = "/welcome";

/** The website's own signed-out pages: the team page and what is under it, the owner's recovery, and a new deployment's first setup. */
function websitePage(pathname: string): boolean {
  return pathname === "/public" || pathname.startsWith("/public/") || pathname === "/recover" || pathname === "/setup";
}

/** The path with its query, as the router keeps them (router/context.ts). */
const pathWithQuery = ({ pathname, search }: Location): string => (search ? `${pathname}?${search}` : pathname);

/**
 * The sign-in, with the page to return to once signed in (the sign-in reads it through the web's own
 * rule, safeReturnPath: src/lib/return-path.ts): the path with its query. The start page asks for
 * none, since the sign-in returns there anyway, and the sign-in keeps its own address, so a sign-in
 * never returns to a sign-in.
 */
export function signInPath(location: Location): string {
  if (location.pathname === SIGN_IN) return pathWithQuery(location);
  if (location.pathname === "/") return SIGN_IN;
  return `${SIGN_IN}?next=${encodeURIComponent(pathWithQuery(location))}`;
}

export function gate(location: Location, mode: GateMode): GateVerdict {
  const { pathname } = location;
  if (mode === "live") return { kind: "page" };
  if (mode === "passwordOnly") return pathname === PASSWORD_STEP || pathname === PRIVACY ? { kind: "page" } : { kind: "redirect", to: PASSWORD_STEP };
  if (pathname === SIGN_IN || pathname === PRIVACY) return { kind: "page" };
  // The website's address followed by the path, joined as text and never resolved against it, so
  // whatever the path holds stays on the website's origin.
  if (websitePage(pathname)) return { kind: "website", href: `${websiteAddress()}${pathWithQuery(location)}` };
  return { kind: "redirect", to: signInPath(location) };
}
