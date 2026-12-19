import { desktopSignOut } from "@/server/desktop/session-endpoints";

/*
  The desktop's sign-out (src/server/desktop/session-endpoints.ts; docs/2.0/PLAN.md, phase 8): ends
  the desktop session the bearer token names, live or not, and answers 200 whether or not one
  matched, so the shell can send it again. POST only, from the desktop's native side; no body is read
  and no cookie is read or set.
*/

export const dynamic = "force-dynamic";
export const maxDuration = 15;

export function POST(request: Request): Promise<Response> {
  return desktopSignOut(request);
}
