import type { NextConfig } from "next";

/*
  PGlite (about 19 MB of WASM and data) is only loaded when no DATABASE_URL is set: local
  development, the in-memory demo and the browser tests. A build that has a DATABASE_URL (Vercel
  production, and any preview given one) connects to Postgres and can never reach that code, so its
  functions leave PGlite out. Without this, all 67 server routes carried their own copy: about
  1.3 GB of the 1.5 GB traced per deployment.
*/
const usesPostgres = !!process.env.DATABASE_URL;

// Sent with every response: pages may be framed only by UNIIVERSE itself (the admin preview
// studio frames its own pages), content types are never guessed, and the browser's camera,
// microphone, location, payment and USB features stay off. HSTS is set by Vercel.
const SECURITY_HEADERS = [
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
];
/*
  Pages only, enforced since stage 2 of docs/OWNER_ACTIONS.md item 21 (sent report-only in stage 1,
  with no violation in CI's full suite, WebKit included, or in the Production check): everything
  comes from UNIIVERSE itself except the images of Riot's Data Dragon (champion, item, rune and spell
  icons; DDRAGON_BASE_URL when another is set, beside the default some modules name directly) and
  CommunityDragon (role icons, rank crests). Forms post back to UNIIVERSE, plugins never load, pages
  are framed only by UNIIVERSE (the admin preview studio frames its own pages), and, on Vercel, any
  http:// address a page names is fetched over https (servedOverHttps, below). Inline scripts and
  styles stay allowed: Next's own inline scripts and the layout's early script need them until a
  nonce-based policy (a later option). No report-uri: nothing collects reports; the browser tests fail on any violation (e2e/test.ts) and
  the Production check counts one as a console error (scripts/live-check.mjs). frame-ancestors stays
  before form-action: Data jobs' "web" check reads them in that order (.github/workflows/data-jobs.yml).
  API routes are left out because Next keeps a header set here over the same header set by a route,
  and the routes serving stored images send their own stricter policy (SVG logos are sandboxed).
*/
const DATA_DRAGON = "https://ddragon.leagueoflegends.com";
// Every outside host here is named in the privacy notice's services list (docs/PRIVACY.md, "Changing the notice").
const imageOrigins = [...new Set([DATA_DRAGON, originOf(process.env.DDRAGON_BASE_URL), "https://raw.communitydragon.org"].filter((o): o is string => !!o))];
const PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${imageOrigins.join(" ")}`,
  "font-src 'self'",
  "connect-src 'self'",
  "media-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-src 'self'",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  ...(servedOverHttps() ? ["upgrade-insecure-requests"] : []),
].join("; ");

/*
  A build on Vercel (VERCEL=1 at build time, as at run time) is only ever served over https, so its
  policy also has the browser fetch any http:// address a page names over https. Other builds (CI's,
  `pnpm start`) are served over plain http and leave it out: WebKit applies it to the loopback address
  too and turns every link and form on http://127.0.0.1 into https, which nothing there answers
  (Chromium exempts the loopback address). The Production check asserts it on production.
*/
function servedOverHttps(): boolean {
  return process.env.VERCEL === "1";
}

function originOf(url: string | undefined): string | null {
  try {
    return url ? new URL(url).origin : null;
  } catch {
    return null;
  }
}

// Ranked Development (formerly Solo Queue Blocks and the Ranked Improvement journal) is retired:
// its addresses, with anything below them, lead to My Profile's Overview instead of a missing page.
// Temporary redirects, so the addresses stay free for other use. Its stored records are kept
// (docs/RANKED_DEVELOPMENT.md).
const RETIRED_RANKED_DEVELOPMENT = ["/overview/development", "/overview/blocks", "/blocks", "/ranked"];

const nextConfig: NextConfig = {
  async redirects() {
    return RETIRED_RANKED_DEVELOPMENT.flatMap((source) => [
      { source, destination: "/overview", permanent: false },
      { source: `${source}/:rest*`, destination: "/overview", permanent: false },
    ]);
  },
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      { source: "/((?!api/).*)", headers: [{ key: "Content-Security-Policy", value: PAGE_CSP }] },
      // The service worker is checked for a new version on every visit, never kept from a cache.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
    ];
  },
  reactStrictMode: true,
  // Left out of every function: PGlite where the database is Postgres (production), and sharp's
  // musl build, which glibc servers (Vercel's) never load.
  outputFileTracingExcludes: {
    "*": [
      ...(usesPostgres ? ["node_modules/@electric-sql/pglite/**", "node_modules/.pnpm/@electric-sql+pglite@*/**"] : []),
      "node_modules/.pnpm/@img+sharp-libvips-linuxmusl-*/**",
      "node_modules/.pnpm/@img+sharp-linuxmusl-*/**",
    ],
  },
  // PGlite (embedded Postgres used in local/demo mode) ships WASM and must not be bundled; sharp
  // (branding images' web copies) is a native module.
  serverExternalPackages: ["@electric-sql/pglite", "postgres", "sharp"],
  images: {
    remotePatterns: [
      // Champion portraits are served straight from Riot's Data Dragon CDN. The version
      // segment is resolved at runtime from the synchronised patch, never hard-coded.
      { protocol: "https", hostname: "ddragon.leagueoflegends.com", pathname: "/cdn/**" },
    ],
  },
  typedRoutes: false,
  // Branding uploads (a GIF background up to 2 MB plus its still frame) travel as data URLs;
  // Vercel itself caps a request at 4.5 MB, which the branding limits stay under.
  experimental: { serverActions: { bodySizeLimit: "5mb" } },
};

export default nextConfig;
