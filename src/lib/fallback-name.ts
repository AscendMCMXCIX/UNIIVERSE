import { DEFAULT_BRANDING, parseBranding, type Branding } from "@/domain/branding";
import { PLATFORM } from "@/lib/platform";

/*
  The names shown where Branding cannot be read (the database is unreachable, or, on the desktop,
  nobody is signed in, so its copy refuses every read): the website's neutral "Team Hub", and on the
  desktop the installation's name, which its build writes in (owner questions Q2 and Q4; the desktop's
  build/installation-name.ts). A signed-out desktop's sign-in and privacy notice therefore name the
  installation, never the neutral fallback. Once Branding can be read, its own names apply on both.
*/

/** The installation's name: defined by the desktop's build alone (apps/desktop/vite.config.ts), and read only there. */
declare const __UNIIVERSE_INSTALLATION_NAME__: string;

/** Branding as it stands when it cannot be read: the defaults, named for the installation on the desktop, within Branding's own limits. */
export function fallbackBranding(): Branding {
  if (PLATFORM !== "desktop") return DEFAULT_BRANDING;
  const name = __UNIIVERSE_INSTALLATION_NAME__;
  return parseBranding({ productName: name, teamName: name, shortName: name });
}

/** The app's name when Branding cannot be read. */
export function fallbackProductName(): string {
  return fallbackBranding().productName;
}
