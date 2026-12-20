/*
  What the start asks of the window itself (8s), kept out of start.ts, which reads nothing of the
  window (start-inputs.test.ts):
    - when to try the check again by itself: the window restored (shown again) and Windows' online
      event (ADR 0022 decision 1);
    - whether the web view knows of no network at all (navigator.onLine), for the reason a failed
      check shows when native gives none;
    - the website, opened in the system browser (the shell hands window.open there: links.rs);
    - the private file system taken away in Memory (opfs-guard.ts).
*/
import { hideOpfs } from "./opfs-guard";
import { websiteAddress } from "./website-address";

/** Calls `listener` when the window is shown again or Windows reports the network back; returns the unsubscribe. */
export function onRestoreOrOnline(listener: () => void): () => void {
  const visible = () => {
    if (document.visibilityState === "visible") listener();
  };
  document.addEventListener("visibilitychange", visible);
  window.addEventListener("online", listener);
  return () => {
    document.removeEventListener("visibilitychange", visible);
    window.removeEventListener("online", listener);
  };
}

/** False when the web view knows of no network at all. */
export function online(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

/** A page of the website (its start page unless `path` names another), in the system browser. */
export function openWebsite(path = "/"): void {
  window.open(`${websiteAddress()}${path}`, "_blank", "noopener,noreferrer");
}

/** Takes the private file system away from the window (Memory). */
export function hideWindowOpfs(): void {
  hideOpfs(globalThis as never);
}
