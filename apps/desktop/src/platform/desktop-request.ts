/*
  A desktop request is the server's: a request from the desktop client, served with its bearer token
  (src/server/auth/desktop-request.ts, on Node's AsyncLocalStorage). Nothing in the desktop serves
  one, so this stands in for that module there: there is never a desktop request in the desktop
  itself. The modules that ask today (server actions, src/server/revalidate.ts, the web's session
  state) are stubbed or swapped in the desktop's build; this answers any module that asks later,
  without Node's AsyncLocalStorage.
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
