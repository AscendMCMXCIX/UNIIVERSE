import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { canEditPlayer, canManageRiotAccounts } from "@/server/auth/permissions";
import { sessionFromUser } from "@/server/auth/session-record";
import { CERTIFICATION_NOTES } from "./certification-notes";

/*
  docs/2.0/CERTIFICATION.md gives the Owner the text for Partner Center's "Notes for certification"
  (ADR 0021's D2; ADR 0030), under its heading "The notes for certification", in a text block. The
  Owner's panel copies the same text from CERTIFICATION_NOTES, with its places filled. This holds
  the two equal, places included, so the document never shows notes the panel does not copy. Both
  stay a draft until phase 16 checks them against the built app.
*/

const ROOT = path.resolve(__dirname, "../..");
const DOCUMENT = "docs/2.0/CERTIFICATION.md";
const HEADING = "## The notes for certification";

/** The first text block after `marker` in `doc`, its lines as written; "" when there is none. */
function textBlockAfter(doc: string, marker: string): string {
  const from = doc.indexOf(marker);
  if (from < 0) return "";
  return /^```text\n([\s\S]*?)\n```$/m.exec(doc.slice(from))?.[1] ?? "";
}

describe("the notes for certification in docs/2.0/CERTIFICATION.md", () => {
  it("are CERTIFICATION_NOTES exactly, as the Owner's panel copies them", () => {
    const file = path.join(ROOT, DOCUMENT);
    expect(existsSync(file), DOCUMENT).toBe(true);
    expect(textBlockAfter(readFileSync(file, "utf8"), HEADING)).toBe(CERTIFICATION_NOTES);
  });
});

describe("what the notes say the certification account is shown", () => {
  // The controls a tester is never offered, so the notes cannot send one to look for them (RV-X-BR1):
  // the profile's Refresh goes to the player's own session or to one that may manage Riot accounts
  // (profile-sections.tsx, refreshFor); Retry sync needs the accounts panel's editable, which is
  // canManageRiotAccounts; Customise profile card, the card preview's one caller, needs canEditPlayer,
  // the viewer's own roster card, or /welcome/personalise, which sends a session with no player away.
  it("name no control the account is not offered: Refresh, Retry sync and the card preview", () => {
    const session = sessionFromUser({ id: "c", role: "player", displayName: "Certification", playerId: null, username: "certification", hasPassword: false, mustChangePassword: false, setupCompletedAt: new Date(), certification: true });
    expect(session.playerId).toBeNull();
    for (const playerId of ["", "00000000-0000-4000-8000-000000000000"]) {
      expect(canManageRiotAccounts(session, playerId), "Refresh and Retry sync: if the account may now manage Riot accounts, the notes can name them").toBe(false);
      expect(canEditPlayer(session, playerId), "Customise profile card: if the account may now edit a player, the notes can name its preview").toBe(false);
    }
    expect(CERTIFICATION_NOTES).not.toMatch(/\brefresh\b|\bretry sync\b|\bsync buttons?\b|\bcard preview\b|\bcustomi[sz]e\b/i);
  });
});
