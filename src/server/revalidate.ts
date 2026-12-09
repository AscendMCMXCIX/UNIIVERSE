import { revalidatePath as nextRevalidatePath } from "next/cache";
import { desktopRequest } from "@/server/auth/desktop-request";

/*
  next/cache's revalidatePath, for the server actions. On the web, Next refreshes the page an
  action was called from when the action revalidated (its x-action-revalidated answer). The
  desktop's action call does the same (docs/2.0/decisions/0012-desktop-action-call.md), so for a
  desktop request this notes that the action revalidated. Either way Next's own revalidation runs:
  the web's cached pages are refreshed whichever client made the change.

  The server actions import revalidatePath from here, not from next/cache
  (src/server/revalidate.test.ts).
*/
export function revalidatePath(originalPath: string, type?: "layout" | "page"): void {
  const desktop = desktopRequest();
  if (desktop) desktop.revalidated = true;
  nextRevalidatePath(originalPath, type);
}
