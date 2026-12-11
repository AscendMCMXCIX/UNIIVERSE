import { runDesktopSessionCall } from "@/server/desktop/session-call";
import { cardBannerImageResponse } from "@/server/member-image-response";

export const dynamic = "force-dynamic";

/*
  A player's card banner, for the desktop: the shell's image cache asks for it with the device's
  bearer token, and keeps it in the session's own folder (apps/desktop/src-tauri/src/images/). The
  member is the one the token names (src/server/desktop/session-call.ts), and no cookie is read.
  The banner, and who may see it, are the web's route's own (src/server/member-image-response.ts),
  so the device sees exactly what a browser signed in as the same member sees. GET only.

  Every refusal is its status alone, with an empty body: 401 (no bearer token, or no live session
  for it), 404 (no such banner, or not this member's to see) or 503 (a deployment missing its
  production setup, or a server that cannot answer: its database failing in the session's lookup
  or as the banner is read, logged by its code alone). The shell never shows a refusal: it answers
  the page with its own, and the banner's fallback shows.
*/

const refused = (status: number) => new Response(null, { status });

export async function GET(request: Request, { params }: { params: Promise<{ playerId: string }> }) {
  const { playerId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(playerId)) return refused(404);
  return runDesktopSessionCall(
    request,
    async (db, session) => {
      const answer = await cardBannerImageResponse(db, session, playerId, request);
      return answer.ok ? answer : refused(answer.status);
    },
    refused,
    "[desktop image] the request stopped before its banner",
  );
}
