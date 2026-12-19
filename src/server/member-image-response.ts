import { eq } from "drizzle-orm";
import { mayOpenProfile } from "@/server/auth/profile-access";
import type { Session } from "@/server/auth/session";
import { servedAvatar } from "@/server/avatars/served-avatar";
import { users } from "@/server/db/schema";
import type { Db } from "@/server/db/types";
import { getCardBanner } from "@/server/repositories/card-banners";

/*
  Members' pictures as served, once a route knows who is asking: the web's routes with the
  browser's session cookie (src/app/api/avatars/[userId] and src/app/api/card-banners/[playerId])
  and the desktop's with the device's bearer token (src/app/api/desktop/images/, through
  src/server/desktop/session-call.ts). Who may see a picture, and how it is sent, is written once
  for both clients. Members only: the public pages serve their players' pictures from
  /api/public/, by player id, under their own rule (src/server/public/image-response.ts).
  The certification account (auth/certification-account.ts; PLAN-phase8 8z) sees no member's picture
  or banner, its own included: an empty 404 here, behind the desktop prelude's own empty 403.
*/

/** The certification account's answer, for every picture and banner: an empty 404. */
const NOT_FOR_CERTIFICATION = () => new Response(null, { status: 404 });

/**
 * A member's profile picture, for a signed-in viewer. The picture of a personal-use player's
 * account only for that account and administrators (mayOpenProfile on its player: "not found" to
 * anyone else, as their profile is). The URL carries a version, so a browser may keep it for a
 * year and a new upload simply changes the URL. What is served is the screen-sized copy, kept in
 * the data cache (server/avatars/served-avatar.ts), so a browser that has not cached it costs no
 * picture read.
 */
export async function avatarImageResponse(db: Db, session: Session, userId: string, request: Request): Promise<Response> {
  if (session.certification === true) return NOT_FOR_CERTIFICATION();
  if (session.userId !== userId) {
    const [owner] = await db.select({ playerId: users.playerId }).from(users).where(eq(users.id, userId));
    if (owner?.playerId && !(await mayOpenProfile(db, session, owner.playerId))) return new Response("Not found", { status: 404 });
  }
  const avatar = await servedAvatar(db, userId);
  if (!avatar) return new Response("Not found", { status: 404 });
  const versioned = new URL(request.url).searchParams.has("v");
  return new Response(new Uint8Array(avatar.data), {
    headers: {
      "Content-Type": avatar.contentType,
      "Content-Length": String(avatar.data.length),
      "Cache-Control": versioned ? "private, max-age=31536000, immutable" : "private, no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}

/**
 * A player's card banner (Player Card Studio), for a signed-in viewer: a personal-use player's
 * only for that player and administrators (mayOpenProfile: "not found" to anyone else, as their
 * profile is). The URL carries a version, so a browser may keep it for a year and a new upload
 * changes the URL. Served as an image with a policy that forbids everything else.
 */
export async function cardBannerImageResponse(db: Db, session: Session, playerId: string, request: Request): Promise<Response> {
  if (session.certification === true) return NOT_FOR_CERTIFICATION();
  if (!(await mayOpenProfile(db, session, playerId))) return new Response("Not found", { status: 404 });
  const banner = await getCardBanner(db, playerId);
  if (!banner) return new Response("Not found", { status: 404 });
  const versioned = new URL(request.url).searchParams.has("v");
  return new Response(new Uint8Array(banner.data), {
    headers: {
      "Content-Type": banner.contentType,
      "Content-Length": String(banner.data.length),
      "Cache-Control": versioned ? "private, max-age=31536000, immutable" : "private, no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
