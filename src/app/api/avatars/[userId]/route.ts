import { getAppDb } from "@/server/bootstrap";
import { getAuthState } from "@/server/auth/session";
import { avatarImageResponse } from "@/server/member-image-response";

export const dynamic = "force-dynamic";

/**
 * A member's profile picture, with the browser's session cookie. Members only (the public pages
 * serve their players' pictures from /api/public/avatars, by player id). Who may see it, and how
 * it is sent, is shared with the desktop's route (src/server/member-image-response.ts): the
 * picture of a personal-use player's account only for that account and administrators, and the
 * screen-sized copy with a versioned URL the browser may keep for a year.
 */
export async function GET(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return new Response("Not found", { status: 404 });
  const db = await getAppDb();
  const auth = await getAuthState(db);
  if (!auth.session) return new Response("Sign in required", { status: 401 });
  return avatarImageResponse(db, auth.session, userId, request);
}
