/*
  The certification account's refusal, shown (8v; ADR 0021's D2). The server refuses every action of
  the account that can only view with 403 "certification" (8z), and the action call rejects with its
  own failure (server-actions.ts), whose message is all the member sees: "This account can only view.
  Nothing was changed." for a write, "This isn't available to this account." for a read, naming no
  product and no member. Most of the web's components await their actions without catching what
  they throw, so the refusal would end as a rejection nobody handled, shown nowhere: here the
  desktop's root layout shows its message as an error toast, once, and the page stays as it was, its
  fields as typed. Every other rejection is left as it was. The refresh store (refresh-store.ts)
  catches its own, and says to try again in a few minutes; the account is offered neither the
  profile's Refresh nor Retry sync (profile-sections.tsx's refreshFor, the accounts panel's
  editable: RV-X-B4). Phase 10 shows refused reads in place (certification-account.md §4).
*/
import { useEffect } from "react";
import { toast } from "@/components/ui/toast";
import { markClient } from "./client-marker";
import { DesktopActionError } from "./server-actions";

/** The message a rejection nobody handled shows: the certification account's refusal alone; null for anything else. */
export function refusalMessage(reason: unknown): string | null {
  return reason instanceof DesktopActionError && reason.failure === "certification" ? reason.message : null;
}

/** Shows the certification account's refusals while the app is mounted. */
export function ActionRefusals(): null {
  useEffect(() => {
    const shown = (event: PromiseRejectionEvent) => {
      const message = refusalMessage(event.reason);
      if (message === null) return;
      // Shown to the member: not an error of the page for the console to report.
      event.preventDefault();
      toast.error(message);
    };
    window.addEventListener("unhandledrejection", shown);
    return () => window.removeEventListener("unhandledrejection", shown);
  }, []);
  return null;
}

// A client component, as the web's "use client" modules are: the root layout's children pass through
// the router's resolver (src/router/resolve.tsx), which calls every component function not registered
// as a client component, and the build registers only the web's src/ and the shims
// (build/client-boundaries.ts). Called there, its hook would run as the router's own.
markClient(ActionRefusals);
