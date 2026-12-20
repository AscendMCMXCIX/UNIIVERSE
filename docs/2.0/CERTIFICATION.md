# The certification account, and the notes for each Store submission

Microsoft's testers sign in to the desktop app with one restricted account while a release is in Store certification ([ADR 0021](decisions/0021-owner-decisions-11-december.md), D2; [ADR 0030](decisions/0030-desktop-sign-in-and-sessions.md)). This page is for the Owner: the account as built, the checklist for each release, and the text for Partner Center's "Notes for certification".

Written on 20 Dec 2026, as built at `55b5b82` (phase 8). **The notes are a draft** until phase 16 checks every screen and message they name against the built app, and their length against the field's limit (the notes are about 1,900 characters with their places).

## The account as built (phase 8)

- **One account,** `certification`, shown as "Certification". It has no rights of its own: its rights are fixed in code (the four views, never an administrator), and it has no player profile or picture. Migration 0077 keeps it plain, and keeps it the only one.
- **On the desktop only.** The website's sign-in treats it as an inactive account. The desktop's sign-in checks its password only against an open window.
- **A window.** "Switch on for certification" opens a window of 7 days, timed by the database's clock, with a new random password. The password has 20 characters from 32 that cannot be mistaken for one another, in four groups of five joined by dashes (100 bits). It is shown once, in the notes. Between windows the account is inactive and has no password.
  - "Extend by 7 days" keeps the password, up to 21 days from the opening.
  - "Switch off now" ends the password at once, and signs out every desktop app signed in with it: each removes the account's data at its next contact (`account-ended`, ADR 0030).
  - At the end time the server refuses the account at once, and the daily housekeeping closes the window.
  - Switching on again gives a new password, and a PC still holding a session from an earlier window is told `account-ended`.
- **View only.** The desktop's action call refuses every action for the account, and the members' picture routes give it an empty refusal. A change that reached the server would answer "This account can only view. Nothing was changed."
- **The panel** is in Admin → People → Certification account. Only the Owner switches it, and only on the website: the desktop app says it is switched there. It shows "Off", "On until <date and time>, <n> hours left", or "Ended <date>: closing at the next housekeeping". It shows no count of sessions (`docs/PRIVACY.md`). Each change is in the activity log, never with the password.
- **In production** only after D8's "go" (phase 18), migration 0077 and the 2.0 deploy. The Owner then presses "Create the certification account". It starts switched off. No migration, script or job creates it.
- **What the testers will see** is built in phases 9 and 10: labels in place of names and Riot IDs, no pictures, dates without times, the figures the notes name shown as "Not shown to this account", nothing of the other players in the members' games but the lane opponent's champion, and refused views shown in place. Phases 8 and 9 give the account no game details or champion builds; phase 10 may allow the builds.

### Its limits

- **Labels are not anonymity.** With deliberate work, a tester could find a member's Riot account from the tiers and game records shown. A tester who also reads the public team page could match the lineup's labels to names by role. P8-C, part 1, puts this to the owner (`DECISION_REGISTER.md`).
- **Two windows' copies** can be matched through their identical game rows.
- **A check after publication** finds the account switched off. P8-C, part 2, asks whether to accept that with step 8 below.
- **A PC that never connects again** keeps a hidden copy of what the account could see, as for any member (Q1a).
- **A change made directly in the database** is outside these guards, as for every account.

## The Owner's checklist for each release

1. In Partner Center, upload the packages and wait until they pass validation.
2. **Immediately before pressing Submit:** Admin → People → Certification account → "Switch on for certification".
3. "Copy the notes", paste them into the submission's "Notes for certification", and complete the line "Changes in this release". Nowhere else. If the computer keeps a clipboard history, clear it.
4. Submit.
5. If the submission is still in certification a day before the end time the panel shows, press "Extend by 7 days" (21 days at most in all).
6. When the result arrives (pass or fail): "Switch off now". It also switches off by itself at the end time.
7. For a resubmission: switch on again (a new password), and paste the new notes into that submission.
8. If Microsoft writes about the published app (a Partner Center notification or an email to the developer account) and needs to test it: switch on (a new password), and answer as the notice directs, for example with a new submission whose notes carry it. Switch off once it is settled (P8-C, part 2).
9. Check that the listing's screenshots show demo data only (`docs/RIOT_COMPLIANCE.md`, the Store listing's screenshots).

There is no step before a rollback: version 1.0 can never sign the account in.

## The notes for certification

The panel fills in `<date>`, `<username>` and `<password>` when the account is switched on (`src/lib/certification-notes.ts`), and the Owner completes `<one line>` in Partner Center. The password is in no file. A test holds this text equal to the panel's (`src/lib/certification-notes.test.ts`).

The first submission waits for D8 at phase 18. A submission before phase 10 would also have to say that champion builds show "This isn't available to this account."

```text
Notes written on <date>. Changes in this release: <one line>.

UNIIVERSE is a private app for one amateur League of Legends team. It needs an internet connection.

Sign-in: use the username and password at the end of these notes. They belong to a restricted account made only for Microsoft Store certification. It works in this desktop app, not on the website, and only while this certification is under way. Paste the password exactly, dashes included. A sign-in lasts 24 hours; then sign in again with the same details. After several wrong attempts, sign-in pauses for up to 15 minutes.

If the app confirms that the PC's drive is encrypted, it first shows "Your team's data on this PC": choose Continue. It then keeps a copy of its data on the drive. If it cannot confirm the encryption, there is no such screen: it keeps its data in memory only, so each start takes a little longer.

What you will see: the team's real League of Legends data from Riot Games' API: games, ranks, champion statistics, leaderboards and the team's lineup. To protect the members' privacy, their names and Riot IDs are replaced by labels such as "Player K7Q2", pictures are not shown, dates have no times, and some figures (League Points, win and loss counts, mastery points) show "Not shown to this account". Of other players, only the lane opponent's champion is shown.

What this account cannot do: it can only view. Saving a change shows "This account can only view. Nothing was changed." Opening a game's details, a player's quick view, a champion preview, possible groups, players met or a card preview, and the refresh and sync buttons, show "This isn't available to this account." No administrator functions are available. The account has no player profile, so My Profile is empty.

If the app cannot reach our server for 10 minutes, it locks; reconnect and choose Try again.

Username: <username>
Password: <password>
```

## What Microsoft's policies ask of it

Microsoft Store Policies, version 7.20:

- **10.3.1:** "If your product requires login credentials, provide us with a working demo account using the Notes for certification field." The window, with its extension, keeps the account working for the whole review, and that field is the password's only channel.
- **10.3.2:** "If your product requires access to a server, the server must be functional to verify that it's working correctly." The window opens only on a working production server, after D8.
- **10.5.2 and 10.5.3** (personal information): the testers get no name, Riot ID or picture. Labelled game data can still count as personal information under 10.5's definition; P8-C asks the owner.

## How far it is verified

Levels as in `docs/2.0/PLAN.md` §1.

- **Tested locally** (8z): `tests/db/certification-account.test.ts` on PostgreSQL 16, the panel's unit tests and `e2e/certification-account.spec.ts`.
- **Tested in an isolated environment:** SC15 to SC17, the account's sign-in, its refusals and its window's close, against `next start` on the Windows runner's PostgreSQL 17 (run 50546160029).
- **Tested on Windows:** LM22, the account signed in through the desktop's form, refused a save, and removed from the PC after its window closed (run 50546160029).
- **Not yet:** the notes against the built app (phase 16); production (phase 18).
