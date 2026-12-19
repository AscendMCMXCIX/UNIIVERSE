import { NextResponse, type NextRequest } from "next/server";
import { missingProductionSetup, requiresAccounts } from "@/server/auth/mode";
import { desktopBearer, looksLikeSessionToken } from "@/server/auth/token-shape";
import { fromBrowser } from "@/server/desktop/browser";
import { desktopVersionRefused } from "@/server/desktop/client-version";
import { legacyMatchupRedirect } from "@/components/champion-lookup/address";

/** Matchup Intel's old address (its own page retired 23 Nov 2026; its band in Champion Intel's Compare removed 1 Dec 2026), whose every link leads to Champion Intel. */
const MATCHUP_INTEL_PATH = "/resources/matchups";

/**
 * Route protection (Next.js proxy; runs before any page and cannot query the database).
 * Whenever accounts are required (see `auth/mode.ts`) every app page needs a valid session
 * cookie; the login page itself decides whether to show the owner setup instead. Locally the
 * server layout handles the open mode.
 */
// The public pages (/public, /api/public) are open to everyone (no switch): server/public decides,
// field by field, what they serve; branding images are shown on the sign-in page. /api/jobs and
// /api/global-builds (the global builds' collector on GitHub's runner, which has no session) check
// their own `Authorization: Bearer $CRON_SECRET` and refuse every request without it.
const PUBLIC_PATHS = ["/login", "/setup", "/recover", "/privacy", "/invite", "/api/health", "/api/jobs", "/api/global-builds", "/api/auth", "/api/branding", "/public", "/api/public"];

// The desktop app's endpoints authenticate with the device's desktop session token ("d1.":
// auth/token-shape.ts), sent as a bearer header, and never with a cookie
// (docs/2.0/decisions/0012-desktop-action-call.md). As with the cookie below, the proxy checks only
// its shape; the handler checks it against the database, and answers for itself while the
// production setup is missing (503, so the device keeps its token). Sign-in, a POST to exactly
// DESKTOP_SIGN_IN, is the one request without one. Browsers never reach these endpoints.
const DESKTOP_API = "/api/desktop";
const DESKTOP_SIGN_IN = "/api/desktop/session";

function isPublic(pathname: string): boolean {
  // "/" decides on the server: the app for members, the public team page or sign-in for visitors.
  // /riot.txt (public/riot.txt) is the code Riot's Developer Portal fetches, signed out, to check
  // that the product's address is ours.
  return pathname === "/" || PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`)) || pathname.startsWith("/_next") || pathname === "/favicon.ico" || pathname === "/manifest.webmanifest" || pathname === "/sw.js" || pathname === "/offline.html" || pathname.startsWith("/icons") || pathname.startsWith("/brand") || pathname === "/riot.txt";
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // Matchup Intel's old links: one permanent redirect to Champion Intel, carrying both champions
  // (`champion`, `vs`; one of them alone, or `vs2`, `ally`; the old lane `role` is dropped:
  // legacyMatchupRedirect), answered here as an
  // HTTP 308 before any page renders, so no page streams a client-side redirect. Champion Intel
  // checks who may open it, signed out included (this proxy again, on /lookup).
  if (pathname === MATCHUP_INTEL_PATH) {
    const sp: Record<string, string[]> = {};
    for (const [k, v] of request.nextUrl.searchParams) (sp[k] ??= []).push(v);
    return NextResponse.redirect(new URL(legacyMatchupRedirect(sp), request.url), 308);
  }
  if (isPublic(pathname)) return NextResponse.next();

  // A desktop below the minimum version is turned away before anything else is asked of it, in
  // every mode and whether it sends a token or not (src/server/desktop/client-version.ts). This only
  // adds a refusal: whatever the check cannot read (no agent, a browser's, an unreadable version)
  // passes on to the rules below, unchanged. The answer is a contract with installed desktops: 426
  // and this body, never a version. It carries no Upgrade header, which RFC 9110 pairs with 426 but
  // HTTP/2 forbids; the body is what the desktop reads. 426 is no 401, so the device keeps its token.
  if (desktopVersionRefused(request.method, pathname, request.headers.get("user-agent"))) {
    return NextResponse.json({ ok: false, error: "outdated" }, { status: 426, headers: { "cache-control": "no-store" } });
  }

  const desktop = pathname === DESKTOP_API || pathname.startsWith(`${DESKTOP_API}/`);
  // A browser (an Origin or Sec-Fetch-Site header, which only browsers send: desktop/browser.ts) is
  // refused on every desktop path, in every mode. Next checks Origin for server actions only, never
  // for route handlers, so a hostile page could otherwise make its visitors' browsers call these
  // endpoints. No CORS header either, so a browser's preflight fails too.
  if (desktop && fromBrowser(request.headers)) {
    return NextResponse.json({ ok: false, error: "browser" }, { status: 403, headers: { "cache-control": "no-store" } });
  }

  if (!requiresAccounts()) return NextResponse.next();
  if (desktop) {
    if (request.method === "POST" && pathname === DESKTOP_SIGN_IN) return NextResponse.next();
    return desktopBearer(request.headers.get("authorization")) ? NextResponse.next() : NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  if (missingProductionSetup().length > 0) return NextResponse.redirect(new URL("/setup", request.url));

  // Opaque server-side session tokens are validated against the database (including the
  // 24-hour limit) by the app layout and the API handlers; the proxy cannot query it. The cookie
  // holds a website session's token: a desktop session's never passes here.
  const token = request.cookies.get("uniiverse_session")?.value;
  if (looksLikeSessionToken(token)) return NextResponse.next();
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  const login = new URL("/login", request.url);
  login.searchParams.set("next", pathname);
  return NextResponse.redirect(login);
}

/*
  Where the proxy runs. On Vercel it is a function of its own (Routing Middleware), invoked, and billed
  in Active CPU, for every address it matches, before the page or file. It is left out where it would
  only pass the request on: the start page "/" (it decides on the server), and the public files and
  metadata images that need no session (the service worker, the offline page, the manifest, Riot's
  ownership file, the app's icons). Opening the app at "/" then starts no proxy before its redirect,
  and the browser's icon and service-worker checks start no function. The icons were also redirected
  to sign-in for a visitor until then, since isPublic does not name them. Every other address,
  "/riot.txt/x" included, still passes through it (src/proxy.test.ts, "the proxy's matcher").
*/
export const config = {
  // Each skipped name is anchored, and /icons/ only to a file name ending in .png: a path shaped like a traversal or an encoded
  // dot segment (/icons/%2e%2e/team, /favicon.ico/x) is never skipped, whatever normalises it later (the review of 30 Nov 2026).
  matcher: ["/((?!_next/static|_next/image|favicon\\.ico$|sw\\.js$|offline\\.html$|manifest\\.webmanifest$|riot\\.txt$|icons/(?:[\\w-]+/)*[\\w-]+\\.png$|icon\\.png$|apple-icon\\.png$).+)"],
};
