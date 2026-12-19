/*
  Which client this build is (docs/2.0/PLAN.md, phase 6): the website, or the desktop app, whose
  build swaps this module for apps/desktop/src/platform/platform.ts. For the few places where the
  two differ:
    - the Install App entry, which the installed desktop app never shows;
    - the read paths that write on the web, which write nothing in the desktop's copy: its shared
      rows come from the server (docs/2.0/SYNC.md §1);
    - the name shown where Branding cannot be read: the installation's on the desktop, which reads
      none while signed out (src/lib/fallback-name.ts);
    - the certification account's switches in Admin → People, which the website alone draws: their
      actions are not on the desktop (src/components/admin/certification-account.tsx).
*/
export type Platform = "web" | "desktop";

export const PLATFORM: Platform = "web";
