/*
  The desktop's answer to src/lib/website-address.ts, which the desktop build swaps for this module.
  The app's pages have an origin of their own (tauri://localhost, or https://tauri.localhost on
  Windows) that no browser can open, so where a page names the website for people to open (the
  account details an administrator copies for a new member), it names the website the app talks to:
  the server's public origin, which the build writes in (__UNIIVERSE_SERVER_ORIGIN__, from
  UNIIVERSE_SERVER_ORIGIN, the value the shell is built with: build/server-origin.ts).
*/
import type * as Web from "../../../../src/lib/website-address";
import type * as Self from "./website-address";

/*
  Declared here as well as in build-constants.d.ts, as src/lib/fallback-name.ts declares its own:
  the root's type-check reaches this module without the desktop's declarations (the desktop's action
  client, which tests/db/desktop-action-client.test.ts imports, does sign-ins through sign-in.ts,
  whose document loads name the website through the session gate). The build's define writes the
  value in either way (vite.config.ts).
*/
declare const __UNIIVERSE_SERVER_ORIGIN__: string;

export function websiteAddress(): string {
  return __UNIIVERSE_SERVER_ORIGIN__;
}

/** The same exports as the web module, checked when the desktop is type-checked. */
type Provides<T extends typeof Web> = T;
export type ProvidesWebExports = Provides<typeof Self>;
