import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { Toaster } from "@/components/ui/toast";
import { DEFAULT_BRANDING } from "@/domain/branding";
import { getAppDb } from "@/server/bootstrap";
import { getBranding } from "@/server/repositories/branding";
import { ServiceWorker } from "@/components/service-worker";
import { LegacyStorageCleanup } from "@/components/legacy-storage";
import { NewVersionReload } from "@/components/new-version";
import { CAPTURE_INSTALL_SCRIPT } from "@/components/install/capture-script";
import { CAPTURE_IMAGE_ERRORS_SCRIPT } from "@/components/ui/image-errors";
import { EARLY_TAPS_SCRIPT } from "@/components/early-taps";
import { INPUT_KIND_SCRIPT } from "@/components/ui/input-kind";
import { LAUNCH_FRAME_SCRIPT } from "@/components/launch-frame";

/*
  Inter, served with the app and preloaded with the page. Until it arrives the text is drawn in a
  fallback sized to Inter's own measurements, so a name or heading does not change its line breaks
  (and move the page) when the font swaps in. The Latin set covers the interface and almost every
  name; other scripts are drawn by that fallback.
*/
const inter = localFont({
  src: "../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  weight: "100 900",
  display: "swap",
  variable: "--font-inter",
});

/*
  Every page shares one server function on Vercel, which groups pages by their settings. The member
  and admin layouts need 300 s for the background refresh a visit may start; with the default here,
  "/" and the public pages were a separate function. Opening the app ("/", which redirects to the
  member's start page) then started two functions one after the other, and on a site opened a few
  times a day both were often cold. With the same limit everywhere, the redirect lands on the
  function "/" just started. A limit, not a cost: a page is billed for the time it actually runs
  (docs/PERFORMANCE.md, "The start page's two functions").
*/
export const maxDuration = 300;

/** Every tab title ends with the app's own name (Admin → Branding). */
export async function generateMetadata(): Promise<Metadata> {
  let name = DEFAULT_BRANDING.productName;
  let shortName = DEFAULT_BRANDING.shortName;
  // The build prerenders the not-found page without a database: it keeps the neutral name.
  if (process.env.NEXT_PHASE !== PHASE_PRODUCTION_BUILD) {
    try {
      const branding = await getBranding(await getAppDb());
      name = branding.productName;
      shortName = branding.shortName || branding.productName;
    } catch {
      // A page must still render when the database is unreachable.
    }
  }
  return {
    title: { default: name, template: `%s · ${name}` },
    description: "Player-centred League of Legends team platform",
    // Installed on a phone's home screen, it opens full screen like an app (manifest.ts sets the
    // rest). The name under its icon on iPhone and iPad: the manifest's short name, as on Android.
    appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: shortName },
  };
}

export const viewport: Viewport = {
  themeColor: "#0a0b12",
  width: "device-width",
  initialScale: 1,
  // Lets the shell draw under the notch and home indicator; safe-area insets pad the bars.
  viewportFit: "cover",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`h-full ${inter.variable}`}>
      <head>
        {/* First on the page: the installed app on an iPhone gets its screen's height and remembered
            safe areas before the first frame is drawn (launch-frame.ts); the browser can offer to install before the app's code loads, an
            image that fails while the page loads is noted before any image can fail, a tap on the
            avatar, the account menu or the sidebar's collapse control before the
            code has run is kept and applied once it runs (early-taps.ts), and whether the reader
            taps or types is known from the first input on (input-kind.ts: where a window puts the
            focus as it opens). Inline scripts are allowed: the pages' Content-Security-Policy keeps
            'unsafe-inline' in script-src until a nonce-based policy (next.config.ts). */}
        <script dangerouslySetInnerHTML={{ __html: LAUNCH_FRAME_SCRIPT + CAPTURE_INSTALL_SCRIPT + CAPTURE_IMAGE_ERRORS_SCRIPT + EARLY_TAPS_SCRIPT + INPUT_KIND_SCRIPT }} />
      </head>
      <body className="min-h-full bg-bg text-fg">
        {children}
        <Toaster />
        <ServiceWorker />
        <LegacyStorageCleanup />
        {/* A page open across a deploy reloads itself when the server no longer knows its actions. */}
        <NewVersionReload />
      </body>
    </html>
  );
}
