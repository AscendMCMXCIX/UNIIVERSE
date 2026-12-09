import { runDesktopActionCall } from "@/server/desktop/action-call";

/*
  The desktop's action call (src/server/desktop/action-call.ts; docs/2.0/decisions/0012-desktop-action-call.md).
  POST only, from the desktop's native side with its bearer token; no cookie is read.
*/

// As long as an action may run on the web (src/app/layout.tsx).
export const maxDuration = 300;

export function POST(request: Request): Promise<Response> {
  return runDesktopActionCall(request);
}
