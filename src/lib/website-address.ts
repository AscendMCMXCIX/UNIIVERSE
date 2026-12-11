/*
  The website's address, where the pages name it for people to open: the account details an
  administrator copies for a new member (src/components/admin/account-actions.tsx) say where to sign
  in. On the website it is the page's own origin. The desktop's build swaps this module for
  apps/desktop/src/platform/website-address.ts: the app's pages have an origin of their own
  (tauri://localhost, or https://tauri.localhost on Windows) that no browser can open, so it names
  the website the app talks to instead.
*/

/** The website's origin, such as "https://uniiverse.example". In the browser only. */
export function websiteAddress(): string {
  return window.location.origin;
}
