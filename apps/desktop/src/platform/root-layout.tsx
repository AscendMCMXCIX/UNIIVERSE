/*
  The desktop's root layout, in place of src/app/layout.tsx. The document itself (<html>, <head>,
  <body>, the Inter font, the early input scripts) comes from index.html; this renders what the web
  root renders inside <body>: the page, the toasts and the old-storage clean-up, and the desktop's own
  display of the certification account's refusals (action-refusals.tsx, 8v). The web root's
  service worker, install prompt and new-version reload are browser-deployment concerns: the desktop
  is installed, renders from its own database for speed (it requires the connection, ADR 0022), and
  is updated by the Microsoft Store (its own updater is off in Store builds, ADR 0021).
*/
import type { ReactNode } from "react";
import { fallbackProductName } from "@/lib/fallback-name";
import { getBranding } from "@/server/repositories/branding";
import { Toaster } from "@/components/ui/toast";
import { LegacyStorageCleanup } from "@/components/legacy-storage";
import { ActionRefusals } from "./action-refusals";
import { getAppDb } from "./bootstrap";

export default function DesktopRootLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <Toaster />
      <LegacyStorageCleanup />
      <ActionRefusals />
    </>
  );
}

/**
 * Every window title ends with the app's own name (Admin → Branding), as on the web; the
 * installation's name while Branding cannot be read, as when nobody is signed in (Q2, Q4).
 */
export async function rootMetadata(): Promise<{ title: { default: string; template: string } }> {
  let name: string;
  try {
    name = (await getBranding(await getAppDb())).productName;
  } catch {
    // The window still gets a title when the database cannot be read.
    name = fallbackProductName();
  }
  return { title: { default: name, template: `%s · ${name}` } };
}
