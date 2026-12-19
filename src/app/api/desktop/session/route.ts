import { desktopSessionSnapshot, desktopSignIn } from "@/server/desktop/session-endpoints";

/*
  The desktop's session (src/server/desktop/session-endpoints.ts; docs/2.0/PLAN.md, phase 8): POST
  signs in with a member's username and password and answers the desktop session's token once; GET
  answers the member's snapshot again for the session the bearer token names. From the desktop's
  native side only: a browser is refused, and no cookie is read or set.
*/

export const dynamic = "force-dynamic";
// A sign-in waits 400 ms on a refusal and checks one password: far less than this.
export const maxDuration = 15;

export function POST(request: Request): Promise<Response> {
  return desktopSignIn(request);
}

export function GET(request: Request): Promise<Response> {
  return desktopSessionSnapshot(request);
}
