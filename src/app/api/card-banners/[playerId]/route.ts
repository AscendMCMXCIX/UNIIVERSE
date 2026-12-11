import { getAppDb } from "@/server/bootstrap";
import { getAuthState } from "@/server/auth/session";
import { cardBannerImageResponse } from "@/server/member-image-response";

export const dynamic = "force-dynamic";

/**
 * A player's card banner (Player Card Studio), with the browser's session cookie. Members only,
 * like profile pictures. Who may see it, and how it is sent, is shared with the desktop's route
 * (src/server/member-image-response.ts): a personal-use player's only for that player and
 * administrators, with a versioned URL the browser may keep for a year.
 */
export async function GET(request: Request, { params }: { params: Promise<{ playerId: string }> }) {
  const { playerId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(playerId)) return new Response("Not found", { status: 404 });
  const db = await getAppDb();
  const auth = await getAuthState(db);
  if (!auth.session) return new Response("Sign in required", { status: 401 });
  return cardBannerImageResponse(db, auth.session, playerId, request);
}
