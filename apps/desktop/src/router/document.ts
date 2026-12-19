import { safeReturnPath } from "@/lib/return-path";
import { signInPath } from "./session-gate";

/*
  Whole-document loads (PLAN-phase8 8r; desktop-session §3.7). What must leave nothing of the page
  behind, a sign-in, a session that ended or a refresh that brought another session, loads a new
  document in this one's place, and so passes the start's gate again (start-decision.ts). It goes
  through location.replace, so the history keeps no entry to go back to, and the path through the
  web's own rule for where to return after signing in (src/lib/return-path.ts): a path that would
  leave the app loads the start page. Like the rest of the router, this module may read the address
  (platform/start-inputs.test.ts).
*/

/** Loads the path as a new document. It never resolves: the page is going away. */
export function loadDocument(path: string): Promise<never> {
  window.location.replace(safeReturnPath(path));
  return new Promise<never>(() => {});
}

/** Loads the sign-in, with the page this one is on to return to (session-gate.ts, signInPath). */
export function toSignIn(): Promise<never> {
  const { pathname, search } = window.location;
  return loadDocument(signInPath({ pathname, search: search.replace(/^\?/, "") }));
}
