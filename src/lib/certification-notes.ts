/*
  The text for Partner Center's "Notes for certification" (ADR 0021's D2; ADR 0030). The design's
  §9.1 wrote it; docs/2.0/CERTIFICATION.md gives it to the Owner under "The notes for certification",
  and certification-notes.test.ts holds the two equal. Microsoft's testers read it, and sign in to
  the desktop app with the details at its end.

  Shared because the Owner's panel fills it in the browser, once, when the certification account is
  switched on (Admin → People): the date, the username and the window's password go into their
  places, and "Changes in this release" stays for the Owner to complete in Partner Center. It holds
  no secret: the password reaches the browser in the panel's answer alone and is never stored. A
  draft until phase 16 checks every screen and message it names against the built app, and its
  length against the field's limit (the notes are about 1,900 characters with their places). What
  it says the app shows about the PC's drive, apps/desktop/src/platform/device-advice.test.ts holds
  to the app's own screens (RV-X-B1).

  No imports: the panel's browser code and the server both read it.
*/

/** The places CERTIFICATION_NOTES holds, each filled once by fillCertificationNotes. */
export const CERTIFICATION_NOTE_PLACES = { date: "<date>", username: "<username>", password: "<password>" } as const;

/** The notes, with their places: <date>, <username> and <password>. "<one line>" is the Owner's to complete. */
export const CERTIFICATION_NOTES = `Notes written on <date>. Changes in this release: <one line>.

UNIIVERSE is a private app for one amateur League of Legends team. It needs an internet connection.

Sign-in: use the username and password at the end of these notes. They belong to a restricted account made only for Microsoft Store certification. It works in this desktop app, not on the website, and only while this certification is under way. Paste the password exactly, dashes included. A sign-in lasts 24 hours; then sign in again with the same details. After several wrong attempts, sign-in pauses for up to 15 minutes.

If the app confirms that the PC's drive is encrypted, it first shows "Your team's data on this PC": choose Continue. It then keeps a copy of its data on the drive. If it cannot confirm the encryption, there is no such screen: it keeps its data in memory only, so each start takes a little longer.

What you will see: the team's real League of Legends data from Riot Games' API: games, ranks, champion statistics, leaderboards and the team's lineup. To protect the members' privacy, their names and Riot IDs are replaced by labels such as "Player K7Q2", pictures are not shown, dates have no times, and some figures (League Points, win and loss counts, mastery points) show "Not shown to this account". Of other players, only the lane opponent's champion is shown.

What this account cannot do: it can only view. Saving a change shows "This account can only view. Nothing was changed." Opening a game's details, a player's quick view, a champion preview, possible groups, players met or a card preview, and the refresh and sync buttons, show "This isn't available to this account." No administrator functions are available. The account has no player profile, so My Profile is empty.

If the app cannot reach our server for 10 minutes, it locks; reconnect and choose Try again.

Username: <username>
Password: <password>`;

/**
 * The notes with the date, the username and the password in their places, filled in that order: the
 * date and the username are the panel's own, and the password, last, is never read for a place.
 */
export function fillCertificationNotes(values: { date: string; username: string; password: string }): string {
  let text = CERTIFICATION_NOTES;
  for (const key of ["date", "username", "password"] as const) text = text.split(CERTIFICATION_NOTE_PLACES[key]).join(values[key]);
  return text;
}
