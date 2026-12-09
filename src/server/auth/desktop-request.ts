import { AsyncLocalStorage } from "node:async_hooks";
import type { Session } from "./permissions";

/*
  A request from the desktop client (docs/2.0/decisions/0012-desktop-action-call.md). The desktop endpoints
  under src/app/api/desktop/ run their work inside runAsDesktopRequest with the request's bearer
  token. While one runs, auth/session-state.ts resolves the session from that token alone and never
  reads a cookie, so:
    - a browser's cookie session can never be used through a desktop endpoint (the token is not
      sent by a browser on its own, so no other site can make a request with it);
    - the local-development owner and the demo viewer never apply to a desktop request;
    - every guard (auth/guards.ts) and every server action runs unchanged, with the desktop's
      session as the web's runs with the cookie's.

  The session is looked up once per request and kept for the rest of it, as React's cache keeps
  the cookie session for a page render.
*/

export interface DesktopRequest {
  token: string | null;
  session?: Promise<Session | null>;
  /** An action revalidated a page (src/server/revalidate.ts): the desktop refreshes the page it shows, as Next does. */
  revalidated?: boolean;
}

const storage = new AsyncLocalStorage<DesktopRequest>();

/** Runs `work` as a desktop request carrying `token` (null when the request had none or a malformed one). */
export function runAsDesktopRequest<T>(token: string | null, work: () => Promise<T>): Promise<T> {
  return storage.run({ token }, work);
}

/** The desktop request being served, if any. */
export function desktopRequest(): DesktopRequest | undefined {
  return storage.getStore();
}

/** The token from an Authorization header ("Bearer <token>"), or null. */
export function bearerToken(authorization: string | null | undefined): string | null {
  const match = /^Bearer ([A-Za-z0-9._~+/=-]{1,512})$/.exec(authorization ?? "");
  return match ? match[1]! : null;
}
