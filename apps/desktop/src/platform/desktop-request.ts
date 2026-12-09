/*
  A desktop request is the server's: a request from the desktop client, served with its bearer token
  (src/server/auth/desktop-request.ts, on Node's AsyncLocalStorage). Nothing in the desktop serves
  one, so this stands in for that module there: there is never a desktop request in the desktop
  itself. The web module is reached through src/server/revalidate.ts, when a build runs the server
  actions against the local copy (UNIIVERSE_DESKTOP_ACTIONS=local).
*/
import type * as Web from "../../../../src/server/auth/desktop-request";
import type * as Self from "./desktop-request";

export type { DesktopRequest } from "../../../../src/server/auth/desktop-request";

export function runAsDesktopRequest<T>(_token: string | null, _work: () => Promise<T>): Promise<T> {
  return Promise.reject(new Error("UNIIVERSE desktop: desktop requests are served by the server"));
}

export function desktopRequest(): undefined {
  return undefined;
}

export function bearerToken(_authorization: string | null | undefined): null {
  return null;
}

/** The same exports as the web module, checked when the desktop is type-checked. */
type Provides<T extends typeof Web> = T;
export type ProvidesWebExports = Provides<typeof Self>;
