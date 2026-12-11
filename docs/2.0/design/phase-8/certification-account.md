# The certification account (ADR 0021's D2): design

**Status.** The final design, revised after two adversarial reviews on 11 Dec 2026 (§"Review (11 Dec 2026)"). Nothing in it is built or tested. It settles how UNIIVERSE 2.0 gives Microsoft's Store certification testers a restricted account, under the owner's decision of 11 Dec 2026 (`docs/2.0/decisions/0021-owner-decisions-11-december.md:28-33`). The exact texts for the phase 8 plan and the phase 9 brief are in §"To apply"; a later step applies them.

**Where things are cited.**
- Code: the phase 7 branch at c62be2b (`/home/user/uniiverse-p7`), as `file:line`.
- The phase 8 plan: `/home/user/p8-designs/PLAN-phase8.md` (`PLAN-phase8.md:line`, as of 11 Dec 2026, 1,377 lines).
- The phase 9 catalogue design: `/home/user/p9-designs/catalogue-privacy.md`.
- The phase 9 brief: the corrected brief of 11 Dec 2026 (premises 1–12).
- The Riot texts: `/home/user/uniiverse-riot/docs/RIOT_COMPLIANCE.md` (c005814).
- The Store policies: version 7.20, published 15 Sep 2026, effective 22 Oct 2026.

**The owner's words (binding).**
- "Yes, Microsoft's certification testers may use a restricted demo account, subject to appropriate privacy safeguards."
- "Ensure certification testers cannot access unnecessary personal information or administrative functionality."
- "Do not cache information that a user is not authorised to access."
- "Security-sensitive operations must remain subject to authoritative server validation."
- "Do not trust the desktop client as an authority for permissions."
- "Do not introduce speculative functionality or fabricate data."
- "Do not introduce paid services."
- Database changes are additive. No 2.0 code touches the production database; production changes go through D8 at phase 18.

## Summary (20 lines)

1. One `users` row, marked `certification`. A CHECK forbids it rights, a player, a preset, a group, a temporary password, any `users.password_hash` and the name `verify`; a unique index allows one. Table `certification_windows` holds an open window and its password hash (at most 21 days). Schema in 0077 (8d).
2. Its session is built in code with four view rights. `isAdmin`, `isOwner`, `capabilitiesOf` and `hasPermission` check the mark first. The admin guards refuse it. It can never be the verification account.
3. The Owner's web panel creates it, switches it on (a new 100-bit password, shown once inside notes ready to paste), extends a window by 7 days up to 21, and switches it off. The housekeeping closes an expired window.
4. The password exists only as the open window's hash. 1.0 can never sign the account in, a rollback needs no step, and closing a window deletes the password.
5. The website treats it as an inactive account. It signs in only in the desktop app, only during an open window. Each close ends every session, and `account-ended` clears the testers' PCs.
6. Default deny on the desktop: every route behind the prelude answers 403 `certification` unless it is allowlisted with a reason (the action call, the session refresh, phase 9's sync). Phase 8 refuses every action and every picture. `syncScope` is null for it. No Riot call is reachable.
7. Phase 9 sends only current members, under labels and pseudonyms that change each window. Every uuid is pseudonymised, the ScopeView's and the client's included (a foreign id gets 400). Cursors are sealed. No name, username, Riot ID, PUUID, match id, picture, note or administrator's free text reaches the device.
8. Precision cuts: LP and ranked wins and losses are NULL; mastery points are never shown; rank history is not sent; every time is cut to its day in the team's time zone. Pages show "Not shown to this account" for any figure that needs a cut value (phase 10).
9. The residual is stated, not hidden. Labels are not anonymity. With a free Riot developer key and deliberate work, a tester could find a member's Riot account from the tiers and game records shown. The public team page links lineup labels by role. Windows link through identical game rows.
10. Refused reads render in place with "This isn't available to this account." (game window, quick view, champion preview, post-game; phase 10). That also fixes the website's game window, which stays on its skeleton after a failed request today.
11. The Notes for certification now cover the labels, the missing pictures, every refused read, the encryption advice, 24-hour sign-ins, the throttle and the password's dashes. They stay a draft until phase 16 checks them against the built app.
12. The phase 8 plan: 8d gets the schema only. A new 8z (server lane, after 8h, wave 3) builds the rest. 8v gets the desktop message. 8w gets the harness kind, SC15–SC17 and LM22. RV-S3 gains a fourth skeptic.
13. The phase 9 brief: premise 13 is rewritten, and premise 12 exempts its map from "one check". A new rerun step 4a attacks the written map before plan:phase9.
14. SYNC.md:10 gains the exception (phase 9). The Riot note gains a condition; the text the owner pastes does not change.
15. Egress: a certification line of its own, outside ADR 0022's N (for example 30–48 MB a day). Certification days may cross the 96 MB alert line. The monthly allowance is not at risk.
16. Microsoft can test a published app again, and will then find the account off. The checklist has a step for it, and P8-C part 2 asks the owner.
17. Made-up data stays rejected. §10 says what Riot's "made-up data only" would change.
18. All 24 findings are settled: 22 accepted (CERT-1 made stricter), 2 accepted in a narrower form (CERT-7, C8), none rejected.
19. The owner gets one new non-blocking question, P8-C, with the recommended answers built until then. Every other owner item is already scheduled (D8, Q1a, the Partner Center checklist).
20. Effort: phase 8 about 5–7 agent-days, phase 9 3–5, phase 10 2.5–4, phases 14, 16 and 18 about 1–1.25 together. Nothing here is built or tested yet.

---

## 1. What the account is, and how the server recognises it

### 1.1 The decision

**One row in `users`, marked by a new column.**
- `users.certification boolean`: nullable, no default. It is true for this account and NULL for every other account.
- Username `certification`, display name `Certification`.
- Role `player`, `is_admin` false, no player profile, no preset, `custom_capabilities` `[]`, no access groups, no temporary password, and no `password_hash`, ever.
- It is created switched off: `is_active` false.

**A database constraint keeps it plain** (migration 0077, 8d; exact text in §"To apply", A5):

```sql
ALTER TABLE users ADD COLUMN certification boolean;
ALTER TABLE users ADD CONSTRAINT users_certification_plain CHECK (
  certification IS NOT TRUE OR (
    role = 'player' AND is_admin = false AND draft_lead = false
    AND player_id IS NULL AND permission_preset_id IS NULL
    AND custom_capabilities IS NOT NULL AND custom_capabilities = '[]'::jsonb
    AND access_groups = '[]'::jsonb
    AND must_change_password = false AND temporary_password_expires_at IS NULL
    AND password_hash IS NULL
    AND lower(username) <> 'verify'
  )
);
CREATE UNIQUE INDEX users_one_certification_idx ON users (certification) WHERE certification;
```

- `custom_capabilities IS NOT NULL` matters. A CHECK passes when its expression is NULL, so `custom_capabilities = '[]'` alone would let NULL through. NULL means "the preset's rights" (`src/server/repositories/users.ts:65`), which is Standard Player by default (`src/server/auth/permissions.ts:87`).
- The stored `[]` is deliberate. 2.0 never reads it for this account (below). 1.0's code would read it, after a rollback, and grant nothing.
- `password_hash IS NULL` keeps the password off the `users` row. 1.0's sign-in refuses an account without a hash (`authenticate`, `src/server/repositories/users.ts:176-190`), and any statement that sets one fails with 23514, a 1.0 administrator's reset included. So 1.0 can never sign this account in.
- The unique partial index allows at most one such account.

**A small table holds a window and its password:**

```sql
CREATE TABLE certification_windows (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  window_id uuid NOT NULL DEFAULT gen_random_uuid(),
  password_hash text NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz NOT NULL,
  CHECK (ends_at > opened_at AND ends_at <= opened_at + interval '21 days')
);
```

- A row exists from a window's opening until its close (by the Owner, by the housekeeping, or by the next switch-on). **A window is open while its row exists and `ends_at > now()`.** An ended row that is not yet closed is refused on every path (§2.4).
- `password_hash` is the window's password, hashed as `users.password_hash` is. Deleting the row withdraws the password.
- `window_id` names the window. Phase 9 derives the window's keys from it and the server's secret (§3.3). The table holds no key.
- The CHECK bounds every window to 21 days, even if code had a bug. Every window opens at 7 days (`now()` and `now() + interval '7 days'`, from the database's clock); "Extend" adds 7 days, to 21 at most (§2.3).
- It is never replicated (`NOT_REPLICATED`, kind `secret`).

**The code recognises it by the column only.**
- `isCertificationAccount(user)` is `user.certification === true`.
- `UserRecord` (`src/server/repositories/users.ts:8`) gains `certification` and `certificationWindow` (`{ windowId, endsAt, open } | null`), read with one LEFT JOIN in `getUser` (`:105`). `open` is `ends_at > now()`, computed by the database, so one clock decides. The window's password hash is never part of the record; only the sign-in core reads it (§2.5).

**Its session is fixed in code.**
- `sessionFromUser` (`src/server/auth/session-record.ts:10-12`) builds, for this account, a session whose role is `player`, `admin` false, `playerId` null, `teamMember` true and `capabilities` the four view rights below. It never reads the row's role, administrator flag, player or capabilities for it.
- `Session` (`src/server/auth/permissions.ts:6`) gains `certification?: true`.
- The four view rights (`CERTIFICATION_RIGHTS`): `view-team`, `view-players`, `view-teammate-stats`, `view-matches` (`permissions.ts:57-61`). They are what the Team, Players, profiles, Matches and Leaderboards pages need. Phase 9 narrows what each right reaches for this account (§3).
- `isAdmin` (`permissions.ts:154-156`) and `isOwner` (`:149-151`) return false for a certification session, before anything else.
- `capabilitiesOf` (`:159-163`) returns the four views for it, before anything else.
- `hasPermission` (`:165-171`) returns, for a certification session and before anything else, whether the permission is one of the four views. So the admin-only permissions (`:80`), every edit right and every management right are false, even for a forged session object that says `admin: true` or role `owner`. `requireOwner` (`src/server/auth/guards.ts:58-62`) therefore refuses it.

### 1.2 How it is kept from rights, a profile, or being the verification account

Four layers, each enough on its own for its own path:

1. **The database constraint.** Any statement that would make it an administrator or owner, link a player, give it a preset, a custom set, a group or a password on its `users` row, or name it `verify`, fails with 23514. That holds for every code path, a script, and 1.0's code.
2. **The admin guard.** `guardVerificationAccount` (`src/server/auth/account-admin.ts:160-162`) becomes `guardKeptAccount`, which also refuses this account, with "This is the certification account: manage it in its own panel. Nothing was changed." Its existing sites then cover both accounts:
   - `src/server/auth/account-admin.ts:213` (reactivate with a temporary password), `:269` (role), `:346` (reset password), `:367` (withdraw a password), `:395` (administrator);
   - `src/server/auth/member-admin.ts:32` and `:51` (renames), `:67` (sign out everywhere), `:76` (picture), `:142` (access);
   - `src/server/repositories/permissions.ts:91`, `:121`, `:150` (permissions, level, groups).
   - Added for this account only: `setAccountActive` (`account-admin.ts:187-200`), because only the panel switches it on and off.
   - The verification account's own-account guards also refuse it: `changeOwnPasswordAction` (`src/server/actions/users.ts:268`), `changeUsernameAction` and `changeDisplayNameAction` (`src/server/actions/account.ts:39`, `:56`), and erasure (`src/server/privacy/erasure.ts:533`: it holds no one's personal data; delete it instead). `completeProfileAction` (`users.ts:294-296`) is refused by `requireOwner`.
   - `deleteAccount` (`account-admin.ts:231-247`) stays allowed, as for the verification account. Its window row goes with it (cascade), and 8e's `endAccountSessions` ends its sessions.
3. **The session builder** ignores stored rights for it (§1.1).
4. **The permission checks** put the certification rule first (§1.1).

**Never the verification account.**
- The constraint refuses the name `verify` for a marked row.
- `isVerificationAccount` (`src/server/auth/verification-account.ts:20-22`) also requires `certification` to be not true.
- The verify job finds its account by username (`src/server/jobs/verify-account.ts:107`), so it can never adopt this one.
- The certification module creates only the username `certification`.

### 1.3 What follows the verification account's precedent, and what does not

| Point | Verification account (today) | Certification account | Why |
|---|---|---|---|
| Recognised by | the username `verify` and no player (`verification-account.ts:12, 20-22`) | the stored column, with a database constraint | A name can be changed or adopted by code that forgets the guard. The column and the constraint hold for every path, 1.0 included. |
| Admin changes | refused by `guardVerificationAccount` | refused by the same guard, renamed | Same reason: a friendly refusal, one list of sites |
| Off switch | deactivation (`verify-account.ts:140-146`; `docs/LIVE_VALIDATION.md`) | deactivation, and the window row's deletion, which takes the password | Same idea, made complete |
| Password | derived from a secret, never shown (`verify-account.ts:55-60`) | random per window, shown once to the Owner; its hash only in the window row | Testers must type it. It must reach Partner Center, so a person must see it once. 1.0 never sees it. |
| Keeper | a Data job (`verify-account.ts:197-208`) | the Owner's panel, and the daily housekeeping for expiry | No new job is allowed, and a job's output is public. |
| Signs in on | the website (the Production check) | the desktop app only | §5 |
| Listed in Admin | "kept automatically" (`account-admin.ts:337`) | a "Certification" badge, with Delete only | Same pattern |
| Erasure | refused (`erasure.ts:533`) | refused | It holds no one's personal data |

### 1.4 Alternatives rejected

- **Recognition by username alone, like `verify`.** Rejected: a rename by any unguarded path, or an account created under that name, changes who is restricted. With the column, a member named `certification` is just a member.
- **A preset or an access group called "Certification".** Rejected: presets and groups only add capabilities (`permissions.ts:90-95`). An administrator can move an account between them. Nothing stops a later grant.
- **A separate marker table with triggers.** Rejected: a CHECK on `users` is declarative, cheaper to review, and needs no trigger.
- **Storing the four view rights in `custom_capabilities`.** Rejected: 1.0 would grant them after a rollback, and an admin screen could edit them. The stored `[]` grants nothing anywhere.
- **The password on the `users` row** (the draft). Rejected (CERT-6, C6): 1.0 would accept it after a rollback, with no expiry, and an ended window would rely on 2.0's code alone to refuse it.
- **Reusing the verification account.** Rejected by ADR 0021:29. It also signs in on the website and sees real names.

---

## 2. Lifecycle

### 2.1 Who creates it, and when

- **Development and tests.** Tests create it through the module (`createCertificationAccount`), with a password random per run and never printed. The local-mode harness gets a `certification` kind for `createSyntheticMember` (8w). The demo data does not include it.
- **Production.** Only after D8's "go" at phase 18, migration 0077 and the 2.0 deploy. D8 lists the step: the Owner creates the account in Admin → People → Certification account. It starts switched off, with no window. No migration inserts it, and no script or job creates it (a migration is schema only; a job's output is public).

### 2.2 Switching it on: a certification window

The Owner presses "Switch on for certification" (web only, Owner only). One transaction:
1. Locks the account's row (`FOR UPDATE`).
2. If a window row exists and has ended, closes it first, as §2.4 does, with the reason `expired` (CERT-11). If a window is open, refuses: "It is already on until <date>. Switch it off first to get a new password."
3. Generates a password: 20 characters from a 32-character alphabet without look-alike characters, in four groups of five joined by dashes (`XXXXX-XXXXX-XXXXX-XXXXX`; 100 bits). A test checks that it passes `validatePasswordStrength`.
4. Clears the account id of its old ended-session notes (`detachEndedNotes`, phase 8's K3, PLAN-phase8.md:606). So a PC still holding a session from an earlier window is told `account-ended` and removes that copy, as a reactivation with a new temporary password does today.
5. Sets `is_active` true.
6. Inserts the window: a new `window_id`, the password's hash, and `opened_at` and `ends_at` (7 days later), both from the database's clock.
7. Records the audit event `certification.opened` with the end time. No password.

It returns `{ username, password, endsAt }` once. The page shows them in a dialog:
- the Notes for certification (§9.1), with the date, the username and the password filled in, and the line "Changes in this release:" for the Owner to complete;
- a "Copy the notes" button that copies the whole block, so the Owner pastes once;
- the sentence: "Paste it into Partner Center's Notes for certification, and nowhere else. If this computer keeps a clipboard history, clear it after pasting."

Closing the dialog drops it. The password is never put in the URL, the browser's storage or a log. The notes' text is a constant in a shared module (`CERTIFICATION_NOTES`, `src/lib/certification-notes.ts`), with places for the date, the username and the password; it holds no secret, and the dialog fills it in the Owner's browser. It equals `docs/2.0/CERTIFICATION.md`'s text (a test compares them).

**Why 7 days, with an extension.** ADR 0021:24 says a release may wait for certification "up to three business days". Seven days covers that across a weekend, with margin. The checklist switches the account on immediately before Submit, so the window starts with the review (C2). A slower review is covered by "Extend" (§2.3), without a new password or a resubmission. The end time also bounds how long the account stays on if the Owner forgets to switch it off.

### 2.3 Extending a window

"Extend by 7 days" (web only, Owner only), only while a window is open:
- `ends_at = least(ends_at + interval '7 days', opened_at + interval '21 days')`, in one statement on the locked row;
- the same password and the same `window_id`, so the testers' sign-in and copies are unchanged;
- refused when the window is already at 21 days ("It is already at the longest window, 21 days. Switch it off and on for a new one.") or has ended;
- audited as `certification.extended`, with the new end time.

The panel shows the end time and the hours left. The checklist asks for "Extend" a day before the end if the submission is still in certification (§2.6).

### 2.4 Switching it off, and what happens to live sessions

**By the Owner** ("Switch off now"), in one transaction:
1. Locks the row.
2. Sets `is_active` false.
3. Runs `endAccountSessions` (phase 8, PLAN-phase8.md:597): every session row goes, and each desktop row is noted.
4. Deletes the window row, and with it the password's hash. The password never works again.
5. Records `certification.closed`, with the reason (`owner`, `expired`, or `deleted`). It is idempotent.

**Automatically, at `ends_at`.**
- From `ends_at` on, the server treats the window as closed on every request. Sign-in gives the same refusal as an inactive account. A desktop token of the account is answered `account-ended` (a clause in 8e's `accountEnded`, added by 8z).
- The daily housekeeping (`src/server/jobs/integrity.ts`, the existing daily job) then runs the same close, with the reason `expired`. So does the next "Switch on" (§2.2). No new job, schedule or trigger.
- The panel shows such a row as "Ended <date>: closing at the next housekeeping", with "Switch off now".

**The website.** No web session can exist for this account (§5). If one were inserted by SQL, resolution would refuse it, and the close deletes it.

**The desktop.**
- A PC whose app is running is told at its next request: the refresh, the action call, a picture or (from phase 9) the pull. The answer is 401 `account-ended`. The PC removes the member's whole web folder (the copy, WebView2's storage, the stored route pattern) at the restart that follows (phase 8's K3; 8p, PLAN-phase8.md:873).
- If the app gets no answer, it locks within 10 minutes (ADR 0022, decision 2).
- A PC that is off is told at its next start with a connection, before anything shows (ADR 0022, decision 5).
- A PC that never connects again keeps a hidden copy, as for any member (Q1a). For this account, that copy holds only the projected scope (§3). On a PC without confirmed encryption the copy lived in memory only (D4).

**A rollback to 1.0 needs no step for this account** (CERT-6, C6). 1.0 can never sign it in: its `users.password_hash` is always NULL, and 1.0 never accepts a desktop token (`src/server/auth/sessions.ts:20-24` accepts `s1.` only). An open window simply stops mattering until 2.0 runs again. With the owner's approval, `DELETE FROM certification_windows` withdraws an open window's password.

### 2.5 The password

- **New for each window.** Every window has a new random password, and closing it withdraws the password. So the password is changed after each certification (ADR 0021:31) by construction, and between windows the account has none.
- **Its form.** `XXXXX-XXXXX-XXXXX-XXXXX`, stored and checked exactly as shown, dashes included. There is no normalisation for this account; the notes say "Paste the password exactly, dashes included" (C7).
- **Where it is checked.** Only in the desktop sign-in (8f's `createSessionForSignIn`, extended by 8z): it reads the window row `FOR SHARE` after the user's, and checks the password against the open window's hash, with the same hashing, throttle and timing as any sign-in. The website's sign-in never reads the window (§5).
- **Where it goes.** The Owner's browser, once, then Partner Center's "Notes for certification" (policy 10.3.1's channel, §9). Never the repository, an issue, a chat, an email, a note-taking app or a screenshot.
- **Where it never goes.**
  - The database holds only its hash, in the window row.
  - The audit events hold end times, not the password.
  - The server logs nothing about it. The panel's actions are web only (`NOT_ON_DESKTOP`, `src/lib/desktop-actions.ts:170-186`), so it never crosses the desktop's action call.
  - The panel's browser test runs with traces off, masks the field in any screenshot, and prints nothing (the repository and its CI artifacts are public).
  - The testers type or paste it into the desktop's sign-in form. Phase 8 already keeps it out of autofill (8m), out of the page's state (8t) and out of logs.
  - The clipboard: the copy button puts it there once; the dialog asks the Owner to clear a clipboard history after pasting.

### 2.6 The Owner's checklist for each release

1. In Partner Center, upload the packages and wait until they pass validation.
2. **Immediately before pressing Submit:** Admin → People → Certification account → "Switch on for certification".
3. "Copy the notes", paste them into the submission's "Notes for certification", and complete the line "Changes in this release". Nowhere else. If the computer keeps a clipboard history, clear it.
4. Submit.
5. If the submission is still in certification a day before the end time the panel shows, press "Extend by 7 days" (21 days at most in all).
6. When the result arrives (pass or fail): "Switch off now". It also switches off by itself at the end time.
7. For a resubmission: switch on again (a new password), and paste the new notes into that submission.
8. If Microsoft writes about the published app (a Partner Center notification or an email to the developer account) and needs to test it: switch on (a new password), and answer as the notice directs, for example with a new submission whose notes carry it. Switch off once it is settled (C3; P8-C part 2).
9. Check that the listing's screenshots show demo data only (`RIOT_COMPLIANCE.md:46`).

There is no step before a rollback (§2.4).

### 2.7 Alternatives rejected

- **A permanent account, deactivated between releases, keeping its password.** Rejected: ADR 0021:31 asks for a new password after each certification.
- **A password derived from a secret, like `verify`'s.** Rejected: someone must type it, so it must be shown. A derived one would be the same each window unless rotated by hand.
- **Showing the password in the desktop app.** Rejected: it would cross the action call and sit in WebView2's process. The website is enough, and only the Owner uses it.
- **Any administrator may switch it on.** Rejected: Partner Center is the Owner's (ADR 0021:35, :41). Fewer people see the password. Any administrator can still delete the account in an emergency.
- **A fixed 7-day window with no extension** (the draft). Rejected (C2): a slow review would force a resubmission, which restarts certification.
- **A shorter default, such as 5 days.** Not taken: with "Extend", 7 days covers ADR 0021:24's three business days across a weekend, and a shorter default would only make "Extend" routine.
- **Keeping the account on between certifications,** for Microsoft's later checks. Not taken: it would change ADR 0021:31 and the Riot texts. It is P8-C part 2's alternative, the owner's to choose.
- **Expiry only by the housekeeping.** Rejected: up to a day late. The request-time check closes it to the second; the housekeeping and the next switch-on tidy the row.

---

## 3. What it can read

### 3.1 The scope

The server computes it on every request (phase 9's `certificationScope`; the member path's `syncScope` is null for this account from 8z). In phase 9 terms (`catalogue-privacy.md` §3.2):
- **R:** current members only: `team_member` true and `archived_at` NULL (the Team page's rule).
- **D and St (directory, statistics):** R only. No archived member and no personal-use profile.
- **K (kept lineup players outside R):** none. A lineup slot whose player is outside R is left out.
- **L and SA (accounts):** the `player` accounts of R.
- **C and CA (co-players, co-accounts):** none. They exist only to name people in games' details, which this account does not get.
- **M (bookmarks):** none.
- **self:** none. **admin:** false. **rights:** the four views.

### 3.2 Every data family

"Labelled" means the server replaces the value before it leaves the server (§3.3). "Hidden" means nothing of it is sent. "Cut" means sent at a lower precision, or NULL (§3.4).

| Family | For this account | How | Why certification does or does not need it |
|---|---|---|---|
| Members (accounts: `users`) | Labelled | Rows for R's players only. Every id pseudonymised; `username` = `@` + the pseudonymous id; `display_name` `''`; role `player`, `is_admin` false, no picture version; `is_active` kept | Pages need an account per member. No one's username, name, role or picture is needed. |
| Players (profiles: `players`) | Labelled | R only. Ids pseudonymised; `display_name` = a label such as "Player K7Q2"; roles, champion pools, group, order and membership kept | The Team, Players, profile and Leaderboards pages need players, roles and pools to show they work |
| Other players in games (opponents, random teammates) | Hidden | Their identities live only in game details, timelines and last known ranks, which are on-demand reads the action call refuses (§4). The copy keeps only the lane opponent's champion (`account_matches.enemy_champion_id`) | Not needed. They are not members and never agreed to anything (policy 10.5.3). §3.6 states what a tester could still find elsewhere |
| Riot IDs | Hidden | `players.riot_id` never sent; `riot_accounts.game_name` = `~` + the pseudonymous id and `tag_line` `''` (phase 9's form for a hidden Riot ID); `sync_error` never sent (it quotes Riot IDs) | A Riot ID identifies a person and opens every third-party site about them |
| PUUIDs | Pseudonymised | A per-window stand-in in phase 9's `~1.` form (`catalogue-privacy.md` §3.3) | Pages compare PUUIDs only for equality; no real one is needed |
| Avatars and pictures; card banners | Hidden | `users.avatar_version` and `players.card_banner_version` NULL, so no picture address exists; the picture routes refuse this account (§5) | A picture may show a face. Pages show their usual placeholder. |
| Card looks (style, accent, featured champion and skin) | Hidden (defaults) | Column defaults | Cosmetic, and the public team page shows the same card (`src/server/public/team.ts:11-26`), so it is a direct join |
| Games (`account_matches`) | Kept, pseudonymised, cut | Rows for R's accounts, this season (phase 9's retention). `match_id` replaced by a per-window pseudonym, in rows, in deletes and in paging (§3.3); `game_creation` cut to its day. Figures, champions, roles, results, durations and patches kept | The core of the app. Riot's ticket already says "the testers would see some of the Riot API data our members see" (`RIOT_COMPLIANCE.md:98`) |
| Champion history and mastery | Kept, cut | `account_champion_history` as members, `last_played_at` cut to its day; `account_mastery.level` kept, `points` sent as its default and never shown, `last_played_at` cut to its day | Profiles show champion pools and levels. Exact mastery points are a lookup key on public mastery ladders (CERT-1) |
| Ranks (`riot_accounts` rank columns) | Kept, cut | `tier`, `division` and `rank_queue` sent; `league_points`, `ranked_wins` and `ranked_losses` NULL; `rank_updated_at` cut to its day | Ranks and leaderboards need the tier. An exact LP with exact counts is a lookup key on Riot's ladder (CERT-1) |
| Rank history (`rank_snapshots`) | Hidden | Not sent | Everything it feeds (Ranked progress, a game's LP change) is LP-based, so it would show nothing |
| Leaderboards | Kept, labelled | Built on the device from the copy above; the anonymous multikill rates (`app_settings`) kept. Boards that need a cut value show "Not shown to this account" (phase 10) | A main page; nothing in it needs a name |
| Lineup (current lineup, slots, substitutes) | Kept, pseudonymised | The current lineup, its name sent as "Active lineup"; slots and substitutes whose player is in R | The Team page's main content. §3.6 states what it allows a tester to match |
| Notes and any free text | Hidden | `players.notes`, `team_bookmarks` (with its note), social links, `setup_progress`, sync errors, the lineup's name and the Resources library's own entries: never sent | Personal or administrators' free text is never needed to test the app (CERT-4) |
| The Resources library (`app_settings` `resources`) | Defaults only | The key is not sent, so the page shows `DEFAULT_RESOURCES`, as it does with no stored document (`src/domain/resources.ts:43`, `:138`) | The page works; the team's own entries and edits, written by administrators, are not needed |
| Availability or schedules | None exist | The only schedules are the admin's job schedules (`src/server/actions/settings.ts:59`), which are admin data (hidden). A future member feature starts hidden (default deny, §3.4) | — |
| Admin data (audit events, permission presets, job states, settings, erasure records, branding uploads, system health) | Hidden | Not in the certification map (§3.4): `app_settings` only through its allowlisted keys; `audit_events` and `permission_presets` have no rule ("undecided" in `src/sync/catalogue.ts:197-199`); admin pages refuse a non-administrator, which this account always is | ADR 0021:28: no administrative function |
| Audit and privacy pages | Hidden; the public privacy notice visible | Admin → Audit and Admin → People → Privacy are admin pages. `/privacy` is public | The notice must be reachable (policy 10.5.1) |
| Encounters, possible groups, player peek, previews | Hidden | Their actions are refused (§4); nothing of them is replicated | They name other players |
| Bookmarks (Matches → Bookmarked) | Hidden | M is empty | Not needed; Matches still shows games played together |
| Champion pages (champions, skins, patches, abilities, build data, shard names) | Visible | Static Riot data, as members see it | Needed, and about no person |
| Global builds (anonymous counts) | Visible from phase 10 | An allowed read (§8.1); until then the builds section shows "This isn't available to this account." | Anonymous counts of a public sample |
| The team and its branding | Visible | `teams`, `brand_assets` metadata and `app_settings` `branding` | The team's own name and logo, about no person |
| Public pages (`/public`, `/public/leaderboards`) | Unchanged | Public to anyone, with no account; the account adds nothing | — |
| Settings | Visible, read-only | The page renders; any save is refused (§4) | Testers may open it |
| My Profile | Empty | The account has no player profile, so the page shows its "no profile" state (`src/app/(app)/me/page.tsx:11-16`) | §9.1's notes say so |
| Members' Microsoft emails | Not in the database at all | ADR 0021:35 | — |
| Sessions, sign-in failures, invites | Hidden | `secret` tables | — |

### 3.3 Labels and pseudonyms

All are made in the server process, never in SQL, and the key never enters the database. This mirrors the erasure tokens (`src/server/privacy/tokens.ts:4-24`) and phase 9's stand-ins (`catalogue-privacy.md` §3.3).
- **The window key:** HMAC-SHA256 of `"window:" + window_id`, under HMAC-SHA256(`sessionSecretValue()`, `"uniiverse:certification:v1"`). `sessionSecretValue` is `src/server/auth/mode.ts:47`: no new secret. If the secret is rotated during a window, every pseudonym changes, and the device gets the floor (a fresh snapshot).
- **Row ids: no raw database id reaches the device** (CERT-3, CERT-8). Every uuid column of every table sent to this account, a row's own id or a reference to one, becomes a UUID shaped from the first 16 bytes of HMAC(window key, kind + ":" + id), with the version and variant bits set. The kind is the table the id names, so the same id gives the same pseudonym in every table and the copy's joins still work. The rule is table-driven, so it covers `teams.id`, `player_champion_pools.id`, `lineups.id`, `lineup_slots.lineup_id`, `lineup_substitutes.lineup_id` and any later uuid column without a list to keep.
- **Match ids:** `CERT_` + 20 decimal digits from HMAC(window key, "match:" + id). The shape `<prefix>_<digits>` keeps parsers working. The prefix is no Riot platform, so no external game link can be built.
- **Player labels:** `"Player "` + 4 characters (the same 32-character alphabet) from HMAC(window key, "label:" + player id).
- **PUUIDs:** `"~1."` + 22 base64url characters from HMAC(window key, "puuid:" + puuid). That is phase 9's stand-in form, with the window's key.
- **What a new window changes.** Every label, pseudonym and stand-in. It does not make two windows unlinkable: the same games appear in both copies, with the same days, champions and figures, so a person holding both can match them (C8). The per-window key costs nothing extra (each window starts from an empty folder) and stops a raw or stable value from being carried from one window to the next.
- **Why ids at all.** A raw id is an exact join key: the public team page puts a lineup player's real id in the address of their picture or banner (`src/server/public/team.ts:48`, `:52`), and that page has no switch (`src/server/public/access.ts:2-4`).
- **These are not fabricated data.** A label stands visibly in place of a name. No game, figure or person is invented. A cut value is NULL, or a default the pages never show.

### 3.4 The column map phase 9 applies

Every column of every replicated table gets an explicit rule for this account: send, never, a fixed value, a pseudonym, or the day. A column without one is never sent to it, and CI fails until it is classified. A table without a map is hidden from it. Phase 9's other rules (retention, the hidden form of a Riot ID, reductions) apply as for members.

Two rules apply to every row below:
- **Ids:** every uuid column is the window's pseudonym (§3.3).
- **Times:** every timestamp column is cut to the start of its day in the team's time zone (the server fact `timeZone`, so dates read as members see them), except where the row says otherwise. `sync_cursor` is NULL. `updated_at` is the epoch.

| Table | Rows | Columns |
|---|---|---|
| teams, patches, champions, champion_skins | all | all, as members |
| app_settings | the allowlisted keys but `resources`: branding, riot_assets, riot_build_data, riot_shard_names, champion_abilities, multikill-champion-rates | as members |
| brand_assets | as members (metadata only) | as members |
| players | R | `display_name`: label. `team_id`, `team_member`, `archived_at`, `primary_role`, `secondary_role`, `additional_roles`, `group`, `sort_order`, `created_at` (day): sent. `featured_champion_id`, `featured_skin_num`, `card_accent`, `card_style`, `card_banner_version`: defaults or NULL. `riot_id`, `social_links`, `notes`, `public_profile`, `public_name`: never |
| users | the player is in R | `is_active`: sent. `username`: `'@'` + the pseudonymous id. `display_name`: `''`. `avatar_version`: NULL. `role`: `'player'`. `is_admin`: false. `setup_completed_at`: the epoch if set. `certification` and the existing omit list: never |
| player_champion_pools, player_role_pools | the player is in R | sent |
| riot_accounts | `owner_type = 'player'`, the player in R | `puuid`: the window's stand-in. `game_name`: `'~'` + the pseudonymous id; `tag_line`: `''`. `sync_error`: NULL. `tier`, `division`, `rank_queue`, `owner_type`, `platform`, `platform_source`, `label`, `sync_status`, `sort_order`, `role`, `resolve_attempts`: sent. `league_points`, `ranked_wins`, `ranked_losses`, `sync_cursor`: NULL. `rank_updated_at`, `last_sync_at`, `created_at`: day. `history_backfill`: phase 9's reduction. `puuid_resolved_at`, `riot_id_checked_at`: never |
| account_matches | those accounts, this season | `match_id`: the match pseudonym. `game_creation`: day. The rest sent (`extra_stats` holds only numbers and booleans: `src/server/db/schema/accounts.ts:456-486`) |
| account_mastery | those accounts | `points`: its default (0), never shown (§3.5). `level`: sent. `last_played_at`: day |
| account_champion_history | those accounts (retention as members) | `last_played_at`: day; the rest sent |
| rank_snapshots | none | — |
| lineups | the current lineup | `name`: `'Active lineup'` (the column default, `src/server/db/schema/team.ts:117`); the rest sent |
| lineup_slots, lineup_substitutes | the current lineup; the player in R | sent |
| team_bookmarks | none | — |
| match_details, match_timelines, last_known_ranks (on demand) | none: refused at the action call | — |
| every other table, and any new one | none | — |

**Keys, scope answers and the client's ids travel the same way** (CERT-3).
- The change log keeps raw keys (`src/server/sync/pull.ts:192`, `:210`), and the snapshot pages by raw key (`pull.ts:87-109`). For this account every key and every `del` key is mapped with the same pseudonyms.
- Every id in the start answer, every pull and the ScopeView (its `userId` included) is the window's pseudonym. The digest is computed over the mapped view and the window id.
- Every id the client sends (`owners`, `after`, digests) must be one of the current window's: the server maps it back from the in-scope set, and anything else gets 400. A digest from another window gets the floor (a fresh snapshot behind the progress screen, never a narrowing pass).
- The snapshot's `next` cursor is sealed (AES-256-GCM under a key derived from the window key), and only a sealed `after` is accepted. A raw key never reaches the device.

### 3.5 What pages show from cut values

The session snapshot carries `certification: true` (8g's snapshot, 8z). Phase 10 uses it on the pages this account opens:
- dates are shown without times;
- every figure that needs a cut value shows "Not shown to this account": LP and its changes, ranked wins and losses and the win rates built from them, mastery points, Ranked progress, times of day, and figures that depend on the order of games within a day (streaks);
- a figure is never computed from a cut value. This is phase 9's invariant 6, "parity or silence", for an account the website does not serve: what is shown is exact, or it is not shown.

Games of one day are listed in an order that is not their play order. Nothing on the page claims otherwise, because no time is shown.

### 3.6 Re-identification: what remains, stated

**Removed:** every direct identifier (names, usernames, Riot IDs, PUUIDs, match ids, row ids, pictures, banners, social links, notes, administrators' free text), every exact key into Riot's records (the match id, the PUUID), exact LP, ranked counts and mastery points, and every time finer than a day.

**What remains.** Labels do not make real game data anonymous (CERT-1).
- **Riot's own data.** A member's games are real games, and the copy holds, for each labelled account, its tier and division, its region (the team's default is a server fact anyway), and its season of games with champion, role, result, figures and duration. The account's exact win and loss counts are cut, but they can be counted from the copy's ranked games (`src/server/accounts/sync.ts:22-27`, `:344`). Someone with a free Riot developer key can page Riot's ranked ladder for that tier and division (LEAGUE-EXP-V4, whose entries carry each player's PUUID: `src/server/riot/api/client.ts:262-274`, `src/server/riot/api/schemas.ts:214-219`), shortlist by those counts, confirm with games (MATCH-V5) and read the Riot ID (ACCOUNT-V1). At a development key's rate (about 100 requests in 2 minutes) that is minutes to hours of deliberate work per account, more in a crowded division. From a member's Riot ID, the other players in that member's games are public on third-party sites, as they are for anyone who knows the Riot ID.
- **The public team page.** It shows the lineup's players and substitutes by display name, with their roles and champion pools (`team.ts:11-26`). This account sees the same lineup, roles and pools under labels. A tester who also opens the public page can match the labels of those players to their public names by role. The match then reveals those members' games and tiers, which the public page leaves out by default (`access.ts:6-12`).
- **Windows.** Two windows' copies can be linked through their identical game rows (§3.3).

**Why not stricter by default.** Leaving out members' games, tiers or per-player statistics would leave the Team, Players, profile, Matches and Leaderboards pages empty or broken. Microsoft could not test them (policy 10.3), and Riot's ticket item 3 would no longer describe what testers see. A shorter history slows a search but does not stop it, and silences every season figure. The cuts above take away what is not needed and what is a direct lookup key; they cannot take away the games themselves.

**Who decides more.** The owner (P8-C, §10). If Microsoft asks for less, or for consent steps, that is a scope change for the owner too (ADR 0021:42; `RIOT_COMPLIANCE.md:48`). Q1a's fact 8 tells members what testers see, this residual included.

### 3.7 Alternatives rejected

- **Real data, unredacted** (as the verification account sees it). Rejected: names, Riot IDs and pictures are personal information certification does not need (ADR 0021:30).
- **Exact LP, ranked counts, mastery points and times** (the draft). Rejected (CERT-1): each is a lookup key, and none is needed to test the pages.
- **Rank history at a day's precision.** Not taken: everything it feeds is LP-based, so it would show nothing. It is not sent.
- **Times cut to the hour.** Not taken: the hour still shows when members play, and two games often start in the same hour, so the order within an hour is lost as it is within a day.
- **Made-up data** (a seeded demo team for this account). Rejected now: "Do not ... fabricate data", and it would need a second dataset on production. §10 says what would change if Riot answers the ticket's item 3 with "made-up data only".
- **Static data only** (champions, resources, no member data). Rejected as the default: most pages would be empty, so the app is not testable (policy 10.3). It is P8-C's option (C), the owner's to choose.
- **Recent games only.** Not the default: it slows a search but does not stop one, and silences every season figure. It is P8-C's option (B).
- **A fixed label for everyone** (like erasure's "Removed player", `src/server/privacy/redact.ts:13`). Rejected: pages could not tell players apart. That label stays for erased people.
- **One key per account, with raw row ids** (C8's simplification). Not taken: raw ids are exact join keys (§3.3), and one uniform rule ("no raw id") is what the phase 9 tests can check mechanically. The design no longer claims that windows are unlinkable.
- **Pseudonyms computed in SQL** (built-in `sha256` with the key as a parameter). Rejected: the key would pass through the database connection and could reach its error logs. Phase 9 keeps keys in the server process.
- **The copy kept in memory on every tester's PC.** Rejected: every start would be a full sync. The copy holds no direct identifier, and D4's protection applies. A PC without confirmed encryption is memory-only anyway.

---

## 4. What it can write, and the reads it is refused

**Nothing.** Every write is refused on the server, with a clear message.

- **The website's server actions.** It has no web session (§5). Every server action establishes who is asking first (`src/server/actions/guards.test.ts`), so it is refused as signed out.
- **The desktop's action call.** In `prepare` (`src/server/desktop/action-call.ts:154-170`), right after the action's name is found in the allowlist (`:159-160`) and before its arguments are decoded (`:162-166`) or its module loads (`:167`), a certification session gets 403 `{ok: false, error: "certification"}`. Nothing runs, and no cursor is read (`:206`).
  - Phase 8 refuses every action this way, reads included, because the per-action rule comes in phase 10.
  - Phase 10 adds a mark on every entry of `DESKTOP_ACTIONS` (`src/lib/desktop-actions.ts:56-152`). It allows only reads of static or anonymous data whose arguments name no member, account or game (§8.1). Every write stays refused, whatever its kind mark.
- **The message.** The desktop maps 403 `certification` (`apps/desktop/src/platform/server-actions.ts:38-69`) to a new failure kind (8v):
  - for a write: "This account can only view. Nothing was changed.";
  - for a read: "This isn't available to this account."
  - No product and no member is named (phase 9 premise 3; Q4). The message is only the message: the server refuses either way.
- **Refused reads are shown in place** (C1; phase 10). Most refused reads sit behind the main clicks on the pages the testers open. One shared helper recognises the `certification` failure kind:
  - the game window (`src/components/match-history/match-detail.tsx:59`) gains a rejection branch that resolves to `{status: "unavailable", message}`;
  - the player quick view (`src/components/players/player-peek.tsx:46-48`), the champion preview (`src/components/players/preview-data.ts:240`) and the post-game panel (`src/components/match-history/post-game.tsx:74`) show the account's message, with no retry.
  - The game window's missing rejection branch also leaves the website's game window loading after a failed request today (pre-existing). The fix serves both clients.
  - Not taken: hiding the entry points with the snapshot's flag (C1's option b). It changes many pages' click handling for one account, and protects nothing: the server refuses either way.
- **Sign-out** is not an action. `/api/desktop/session/end` works as for anyone.
- **No Riot API call.**
  - It has no player profile and owns no Riot account, so nothing collects Riot data for it: every place that starts an account sync needs a player (`src/server/actions/auth.ts:126`, `:188`; `src/server/actions/users.ts:89`, `:300`).
  - Every refresh and sync action is refused.
  - The reads that store Riot's answers (`stores: true`, `desktop-actions.ts:157-159`) are refused, so opening a game checks no rank. Phase 10 never allows a read that may call Riot.
  - Read paths write nothing (phase 6c).
- **Alternatives rejected.**
  - Refusing only writes in phase 8: the reads that store Riot's answers can call Riot, and the reads that name other players would leak; until phase 10 marks them, refusing all is simpler and safe.
  - Refusing in each action: about eighty places to keep right. One check at the call's entry covers every action, present and future.
  - Allowing "harmless" writes (theme, own settings): they change the server, and testers do not need them saved.

---

## 5. Where each rule is enforced

**The website refuses it entirely.**
- Why: the website renders from production's data on the server, page by page. Redacting every page, server component and route for one account would touch dozens of loaders, and one miss leaks a name. Microsoft certifies the desktop app, not the website. The desktop's paths are few and can be listed: sign-in and refresh, the action call, the picture routes and, from phase 9, the sync.
- Rejected: a read-only website session with redaction in each loader, for the reason above.

**The desktop denies by default** (CERT-2). `runDesktopSessionCall` (`src/server/desktop/session-call.ts:39-61`) answers a certification session 403 `certification` before the route's work, unless the route passes `{certification: "allow"}`. A route that forgets the option refuses the account; it never serves it the member path. `src/app/desktop-routes.test.ts` holds the allowlist with each route's reason, and a database test calls every desktop route with a certification token.

| Path | Code (c62be2b, or the phase 8 plan) | Rule for this account | Sub-step |
|---|---|---|---|
| Web sign-in | `src/server/actions/auth.ts:64-94`; 8f's `attemptSignIn` | Treated as an inactive account: the stand-in hash and the generic message, whatever the password. The web never reads the window | 8z |
| Web session creation | `src/server/auth/session-state.ts:61-73`; 8e's `createSession(…, {client})` | The INSERT of a web row refuses a certification account, and throws | 8z |
| Web session resolution: every page, server component, server action and web API route | `session-state.ts:127-136` (cookie branch); `sessionForToken` :103-109 | No session for it | 8z |
| Desktop sign-in (POST `/api/desktop/session`) | 8g's `session-endpoints.ts`; 8f's `createSessionForSignIn` | Only against an open window's password hash. Otherwise the same refusal as an inactive account (SP6) | 8z |
| The prelude of every desktop route | `session-call.ts:39-61`; 8e's `accountEnded` | 403 `certification` unless the route is allowlisted; a token after its window: `account-ended` | 8z |
| Desktop refresh (GET `/api/desktop/session`) | 8g's endpoint | Allowlisted: the account's own snapshot, with `certification: true`, only in an open window | 8z |
| The action call | `action-call.ts:154-170` | Allowlisted, then 403 `certification` for every action (phase 8); per-action marks (phase 10) | 8z, 10 |
| Picture routes (members' pictures and banners) | `src/app/api/desktop/images/*`; `src/server/member-image-response.ts:26-43`, `:51-64` | The prelude's empty 403; behind it, the response module's empty 404 for a certification session | 8z |
| Brand images | `src/app/api/branding/[asset]/route.ts` | Public, addressed by kind, about no person: unchanged | — |
| Sync: scope, snapshot, pulls, deletes, paging | `src/server/sync/scope.ts:46-61`; `pull.ts:87-109`, `:146-217`; phase 9's endpoints | The member path's `syncScope` is null for it (8z). Phase 9: its own scope and projection (§3), its routes allowlisted | 8z, 9 |
| On-demand rows (game details, timelines, last known ranks) | the actions that fetch them | Refused at the action call | 8z |
| Admin changes to the account | §1.2's sites; the constraint | Refused | 8d, 8z |
| Riot API | account sync for players only; refresh actions | None reachable | 8z |
| Sign-out | `/api/desktop/session/end` | Allowed; it is not behind the prelude | — |

---

## 6. The desktop copy

- **Phase 8:** the copy is empty, as for every member until phase 9. No member picture can be fetched.
- **Phase 9:** the copy holds only the projection of §3.4. Nothing else.
- **Nothing in the client decides the scope.**
  - The sets come in the server's scope answer, computed from the session the server re-reads on each request.
  - The labels and pseudonyms are made on the server. The key never leaves it. No request can ask for raw values; a raw id sent by the client gets 400.
  - The client's catalogue only re-applies the server's rules, and can only delete or blank (phase 9 invariant 2). For this account it blanks every column the map hides.
  - The session snapshot's `certification` flag only chooses the desktop's messages and the pages' silences. A modified client that ignored it would still receive only the projection, and still be refused every action.
- **The written exception** (C9). SYNC.md:10 says a copy holds exactly what its viewer may see on the web. This account sees nothing on the web, and its copy holds the server's certification projection, narrower than any member's view. Phase 9's change set amends SYNC.md:10 (§"To apply", C1), and the sessions record states it (8x).
- **Pictures:** none of members. Champion art and brand images only.
- **The member's web folder:** the copy, the account's own interface preferences and the stored route pattern. All of it goes on `account-ended`.
- **Egress** (C10). Every start on a tester's PC with an in-memory copy is a full sync, and so is the first start of each window on any PC: 2.5–4 MB each (ADR 0022, decision 6). Phase 9's day model gives these syncs a line of their own, outside ADR 0022's memory-only count N, and the daily count shows it. For example, 3 PCs × 4 starts a day = 30–48 MB a day, about 0.21–0.34 GB for a 7-day window. On certification days the total may cross the 96 MB alert line, so the owner may see the egress alert then (§10). The 5 GB monthly allowance is not at risk.
- **Rejected:** the server sends real data and the client hides it. That caches what the tester may not see, and trusts the client.

---

## 7. Tests

Each rule has a test that fails if the rule is removed. RV-S2 checks this once per rule: delete the rule, run its test, and see it fail.

| Rule | Test | Fails if removed because |
|---|---|---|
| The constraint | `tests/db/desktop-sessions-migration.test.ts` (8d) and `tests/db/certification-account.test.ts` (8z), PostgreSQL 16 and PGlite: for a marked row, one statement each sets `is_admin`, role `owner`, a `player_id`, a preset, `custom_capabilities` to `["manage-players"]` and to NULL, a group, a temporary password, a `password_hash`, and the username `Verify`. Each fails with 23514. A second marked row fails with 23505 | the statements succeed |
| The window bound | the same files: `ends_at` 22 days after `opened_at` fails with 23514; deleting the user deletes its window | the insert succeeds |
| The window's password | `certification-account.test.ts`: with a window open, the password signs in on the desktop; a hash put on the `users` row by SQL is refused by the constraint; after the close, the old password fails | the `users` row's hash signs in, or the password survives |
| Extend | the same file: two extensions reach 21 days, a third is refused; an ended window cannot be extended; the password and `window_id` stay the same | the window passes 21 days, or the password changes |
| Switching on over an ended window | the same file: with `ends_at` moved back and no housekeeping run, "Switch on" succeeds; the old token gets `account-ended`; the old password fails | it refuses, or the old token survives |
| The session builder | `src/server/auth/session-record.test.ts`: a certification record with forged `isAdmin`, `playerId` and capabilities gives admin false, no player, role `player` and the four views | the forged values come through |
| The permission checks | `src/server/auth/permissions.test.ts`: for a certification session, every `Permission` is false except the four views; `isAdmin`, `isOwner`, `canUseAdminArea`, `canEditPlayer` and `canManageRiotAccounts` are false, also with `admin: true` and role `owner` forged; `requireOwner` throws | an admin permission, an edit right or the owner check is true |
| The admin guard | `certification-account.test.ts`: each of §1.2's sites, called by the Owner on this account, refuses with the panel sentence and changes no row; `deleteAccount` works. Static `certification-guards.test.ts`: every former `guardVerificationAccount` site calls `guardKeptAccount`, and `setAccountActive` and `reactivateWithTemporaryPassword` refuse this account | a site changes the account |
| Never `verify` | unit: `isVerificationAccount` is false for a marked row; db: the constraint row above | a marked row counts as `verify` |
| Web sign-in refused | `tests/db/auth-actions.test.ts`: the right password in an open window gives the generic message, no session row and no cookie | a web session is created |
| Web session creation refused | `tests/db/desktop-session.test.ts`: `createSession(…, {client: "web"})` for this account throws and inserts nothing | a row is inserted |
| Web resolution refused | the same file: a web row inserted by SQL for this account resolves to no session | a session resolves |
| Desktop sign-in only in a window | `tests/db/desktop-sign-in.test.ts`: in an open window, 200 with `certification` true, `admin` false, no `playerId`; with no window, an ended window (`ends_at` moved back by SQL) and a closed window, SP6's identical refusal | the sign-in succeeds |
| Default deny on desktop routes | `src/app/desktop-routes.test.ts`: every route under `src/app/api/desktop/` that runs the prelude keeps the certification default or is on the named allowlist with its reason. `tests/db/desktop-certification-routes.test.ts`: every such route, called with a certification token, answers 403 `certification` (or an empty 403) or its listed answer; a new route fails until it is listed | a route serves the account by default |
| Expiry answers `account-ended` | `tests/db/ended-desktop-sessions.test.ts`: `ends_at` moved back; the refresh, the action call and a picture route answer `account-ended` (the picture route an empty 401), before the housekeeping runs | `signed-out` or a 200 comes back |
| Closing ends everything | the same file and `desktop-revocation.test.ts`: the Owner's close and the housekeeping's close each deactivate, delete the window and its password, note each desktop row; the next request gets `account-ended`; the old password then fails | a session or the password survives |
| A new window starts clean | `ended-desktop-sessions.test.ts`: a token from the previous window gets `account-ended` after the next window opens | the old token gets `signed-out` |
| Races | SP7 (PostgreSQL, two connections, both orders): a sign-in racing a close is refused, or its row is noted | an orphan session |
| The password stays out | `certification-account.test.ts`: while opening, extending and closing, spies on `console` and the app's logger see no password; the audit rows' text holds none; a search of every text and JSON column of every table finds none; the window's hash verifies it | the password appears |
| Every action refused | `tests/db/desktop-actions.test.ts`: every entry of `DESKTOP_ACTIONS`, called by this account, gets 403 `certification`; the action's function is never called (a spy); on PostgreSQL, a checksum of every table is unchanged | an action runs |
| Pictures refused | `tests/db/desktop-images.test.ts`: a member's real picture and banner answer the empty 403 for this account; `member-image-response` alone answers the empty 404 | a picture is served |
| The member sync path refuses it | `src/server/sync/scope.test.ts`: `syncScope` is null for a certification session | member rows are scoped for it |
| No Riot call | `certification-account.test.ts`: with Riot's fetch replaced by a counter, sign in, call every action, refresh (and from phase 9, a snapshot and pulls); the count stays 0 | the counter rises |
| The notes text | 8x: `CERTIFICATION_NOTES` equals `docs/2.0/CERTIFICATION.md`'s notes block | the two drift |
| The desktop's message | `apps/desktop/src/platform/server-actions.test.ts` (8v): 403 `certification` maps to the new kind, with each message; a 403 with another error stays `refused`. An e2e spec (the release flavor with a stand-in shell answering 403 `certification`): a refused save shows the message and the page keeps its input | the generic text shows |
| The scope and projection (phase 9) | `tests/db/sync-certification.test.ts` (both engines), §"To apply", B3 | a name, a raw id, a cut value or an administrator's text appears |
| Refused reads and cut figures on pages (phase 10) | §8.1's e2e | a skeleton stays, a retry shows, or a cut figure shows |
| The per-action marks (phase 10) | `src/lib/desktop-actions.test.ts`, §8.1 | an action lacks a mark, or a write is allowed |

**The Windows job** (dispatch-only steps of the existing job; no new job):
- **Phase 8, server check (8w):** SC15 (a sign-in in an open window: 200 with `certification`), SC16 (a write, a storing read and a plain read: 403 `certification`; a member's picture: an empty 403; nothing changed), SC17 (the harness closes the window: the refresh gets `account-ended`; the old password gets the generic refusal).
- **Phase 8, local mode (8w):** LM22 (§"To apply", A12): sign-in through the form, a refused save showing the message, then the close and the removal of the folder at the relaunch.
- **Phase 9:** a certification sync against synthetic data whose names, usernames, Riot IDs, PUUIDs, match ids, resource entries and lineup name carry random per-run markers. After the first sync, no marker is found in the member's web folder or the picture folders, and labelled rows are present.
- Every output prints counts and booleans only. Passwords are random per run and never printed.

---

## 8. Which phase builds what

- **Phase 8:** 0077's schema (8d); the account, its panel, its guards, its sign-in, expiry and close, the desktop's default deny, the refusals at the action call and the picture routes, and the member sync path's refusal (8z); the desktop's message (8v); the harness's kind, SC15–SC17 and LM22 (8w); the documents (8x).
- **Phase 9:** the certification scope and projection (§3), with their tests, the day model's line and SYNC.md:10's exception.
- **Phase 10:** the per-action mark, refused reads shown in place, and the pages' silences for cut values (§8.1).
- **Later rows:** Q1a's fact 8 and P8-C (14), the submission notes checked against the built app (16), production (18).

The exact texts are in §"To apply".

### 8.1 Phase 10: the catalogue's per-action rule, refused reads, and cut values

For phase 10's plan:
- Every entry of `DESKTOP_ACTIONS` gets `certification: "allow" | "refuse"`, written out for every entry.
- `"allow"` is valid only for a read (`kind` read, `stores` false) whose arguments name no member, account, player or game, and which reads only static Riot data or anonymous counts. Candidates: `listChampionSkinsAction` (`src/server/actions/players.ts:230`) and the global builds' answer. `getChampionPreviewAction` takes a player (`src/server/actions/champion-preview.ts:36`), so it stays refused.
- The action call allows a marked read for this account. Every other action keeps 8z's 403.
- **Refused reads in place** (C1): the shared helper and the four components of §4. Every refused read that a page open to this account calls renders "This isn't available to this account." in place, never a skeleton or a "Try again".
- **Cut values** (CERT-1): the pages read the snapshot's `certification` flag. Dates show without times (through `src/lib/format.ts`), and every figure of §3.5 shows "Not shown to this account". The leaderboards' `leaguePoints: pick.leaguePoints ?? 0` (`src/server/leaderboards/service.ts:97`, `:105-111`) must not turn a NULL into 0.
- `src/lib/desktop-actions.test.ts`: every entry has a mark; no write, storing read, or action with a member, account, player or game argument is allowed; a new entry without a mark fails.
- `tests/db/desktop-actions.test.ts`: each allowed read answers this account; each refused one keeps 403, and Riot's fetch counter stays 0.
- An e2e spec (the release flavor, a stand-in shell), as this account: open a game from Match History, from Matches and from a Leaderboards record; open a Players row's and a Leaderboards row's quick view; open a profile's champion preview. Each shows the message within 2 s, and no skeleton remains. LP, win and loss counts, mastery points and Ranked progress show "Not shown to this account", and no time of day shows.

---

## 9. The Store side

### 9.1 Text for Partner Center's "Notes for certification"

It holds no password in any file. The panel's dialog fills in the date, the username and the password (§2.2); the Owner completes "Changes in this release" and pastes it, in Partner Center only. It is a draft until phase 16 checks every screen and message it names against the built app, and its length against the field's limit (about 1,800 characters now). Until phase 10 allows them, champion builds also show "This isn't available to this account."; the notes of a submission before phase 10 say so.

> Notes written on <date>. Changes in this release: <one line>.
>
> UNIIVERSE is a private app for one amateur League of Legends team. It needs an internet connection.
>
> Sign-in: use the username and password at the end of these notes. They belong to a restricted account made only for Microsoft Store certification. It works in this desktop app, not on the website, and only while this certification is under way. Paste the password exactly, dashes included. A sign-in lasts 24 hours; then sign in again with the same details. After several wrong attempts, sign-in pauses for up to 15 minutes.
>
> If the app cannot confirm that the PC's drive is encrypted, it first shows advice about device encryption: choose Continue. It then keeps its data in memory only, so each start takes a little longer.
>
> What you will see: the team's real League of Legends data from Riot Games' API: games, ranks, champion statistics, leaderboards and the team's lineup. To protect the members' privacy, their names and Riot IDs are replaced by labels such as "Player K7Q2", pictures are not shown, dates have no times, and some figures (League Points, win and loss counts, mastery points) show "Not shown to this account". The other players in the members' games are not shown.
>
> What this account cannot do: it can only view. Saving a change shows "This account can only view. Nothing was changed." Opening a game's details, a player's quick view, a champion preview, possible groups, players met or a card preview, and the refresh and sync buttons, show "This isn't available to this account." No administrator functions are available. The account has no player profile, so My Profile is empty.
>
> If the app cannot reach our server for 10 minutes, it locks; reconnect and choose Try again.
>
> Username: certification
> Password: <the password, as XXXXX-XXXXX-XXXXX-XXXXX>

### 9.2 What the policies require of a test account

Quoted from version 7.20. ADR 0021 cites 10.3.1, 10.3.2, 10.5.2 and 10.5.3 (`0021-owner-decisions-11-december.md:40, 42`).
- **10.3 (their parent):** "The product must be testable. If it is not possible to test your product for any reason, including, but not limited to, the items below, your product may fail this requirement."
- **10.3.1:** "If your product requires login credentials, provide us with a working demo account using the Notes for certification field." So the account must work for the whole review, which the window and its extension cover, and the channel for its password is that field.
- **10.3.2:** "If your product requires access to a server, the server must be functional to verify that it's working correctly." So the first submission waits for D8's "go" (ADR 0021:40), and the server must be up during the window.
- **10.5.2:** "You may publish the Personal Information of customers of your product to an outside service or third party through your product or its metadata only after obtaining opt-in consent from those customers. …"
- **10.5.3:** "If you publish a person's Personal Information to an outside service or third party through your product or its metadata, but the person whose information is being shared is not a customer of your product, you must obtain express written consent to publish that Personal Information, and you must permit the person whose information is shared to withdraw that consent at any time. If your product provides a customer with access to another person's Personal Information, this requirement would also apply."
- **10.5 (their parent) defines the term:** "Personal Information includes all information or data that identifies or could be used to identify a person, or that is associated with such information or data."

**How the design answers them.**
- 10.3 and 10.3.1: a working account during each review, extendable to 21 days; the notes explain what is switched off, so a refused action is not read as a fault.
- 10.3.2: the window opens only on a working production server, after D8.
- 10.5.2 and 10.5.3: the testers get no one's name, Riot ID, picture or other direct identifier, and the copy holds nothing about non-members but the lane opponent's champion. Under 10.5's wide definition, the labelled game data still counts as personal information: it "could be used to identify a person" with deliberate work (§3.6). Whether giving it to Microsoft's testers needs more is Microsoft's reading and the owner's decision (P8-C; ADR 0021:42).

### 9.3 Checks after publication

Microsoft can test a published app again after publication (C3). Between certifications this account has no password, so such a check cannot sign in. That is a known risk of ADR 0021:31's "switched off outside certification", not a hypothetical. The checklist's step 8 answers a notice; P8-C part 2 asks the owner whether to accept the risk with that step or to ask Microsoft first.

---

## 10. The owner

**One new question, non-blocking: P8-C** (its text is in §"To apply", A15). Phases 8–10 build the recommended answers until the owner replies; the answer is due by phase 14, at the latest before the first submission (phase 18).
- **Part 1, what labelled real data still allows** (§3.6). Recommended: (A) as built. Alternatives: (B) recent games only, with season figures silenced; (C) no member game data; (D) made-up data (below).
- **Part 2, Microsoft's checks after publication** (§9.3). Recommended: accept the risk, with the checklist's step 8. Alternative: ask Microsoft through Partner Center's support before the first submission.

**Already scheduled, gaining content (not new decisions):**
- D8 gains lines (§"To apply", A16): the migration's additions, the shared server change, the production steps, and a rollback line saying no step is needed.
- Q1a gains fact 8 (A17). ADR 0021:32 already requires the notice to say testers use the account. The wording is the owner's.
- The per-release checklist (§2.6) is the owner's own Partner Center work, which ADR 0021:41 already assigns.

**Nothing else is needed.** No paid service. No new secret: the window key comes from the existing `UNIIVERSE_AUTH_SECRET`. No new workflow, job, schedule or trigger: the daily housekeeping and the existing Windows job are reused. No production configuration change beyond D8's migration.

**What would come back to the owner** (only if):
- Microsoft asks for consent steps, or for players' details to be left out (ADR 0021:42).
- Microsoft needs the account between certifications, or a website sign-in (P8-C part 2 covers the first; the second is a scope change, `RIOT_COMPLIANCE.md:48`).
- Riot answers the ticket's item 3 with "made-up data only" (`RIOT_COMPLIANCE.md:98`); see below.
- Reviews regularly take longer than 21 days.
- Certification's egress would need a paid plan. It is not expected: a window adds about 0.2–0.35 GB to a 5 GB month, though the 96 MB daily alert may fire on certification days (§6).

**If Riot answers "made-up data only"** (C12). What would change:
- a synthetic team on production, as additive rows listed as a D8 item, with a generator allowed to run on production (today's seed refuses production: `src/server/demo/seed.ts:85-86`);
- the certification scope becomes that team alone;
- the labels, the pseudonyms, the sealed cursor and the certification column map could be dropped, because nothing in that team is anyone's;
- the notes say the data is made up;
- the owner decides first, because it conflicts with "Do not ... fabricate data";
- no submission until it is settled.

The design does not depend on it: the account as built works with real data under labels.

---

## 11. Limits, stated

- **Labels are not anonymity.** A tester with a free Riot developer key could, with deliberate work, find a member's Riot account from the tiers and game records shown, and from it that member's public games (§3.6). P8-C part 1 puts this to the owner.
- **Linking by role.** A tester who also opens the public team page can match lineup labels to public names, by role (§3.6).
- **Linking windows.** Two windows' copies can be matched through their identical game rows (§3.3).
- **Checks after publication** find the account switched off (§9.3; P8-C part 2).
- **A PC that never reconnects** keeps a hidden copy of the projected scope (§2.4), as Q1a states for members.
- **Expiry is enforced at request time.** The row's tidy-up waits for the daily housekeeping or the next switch-on. Until then the account is active in the table but refused on every path.
- **A SQL change outside the app** (for example, removing the constraint) is outside these guards, as for every account. D8's approval governs production changes.
- **Phases 8 and 9 give this account no game details or global builds.** The notes say so. Phase 10 may allow the builds.
- **Certification days may cross the egress alert line** (§6).
- **Nothing here is built or tested yet.** Every claim's level follows the plan's levels when built.

---

## 12. Effort, in agent-days of continuous development time

| Phase | Part | Agent-days |
|---|---|---|
| 8 | 8d's schema and migration tests (0.25); 8z: the module, panel, guards, session and permission rules, the sign-in on the window's hash, Extend, expiry and close, the prelude's default deny and its two tests, the action call, pictures, `syncScope`, housekeeping, audits and their tests (3–4); 8v's message (0.25); 8w's harness kind, SC15–SC17 and LM22 (0.5–1); 8x's documents (0.5); review fix rounds (0.5–1) | 5–7 |
| 9 | The certification scope; the column map with its cuts; the id mapping for rows, keys, the ScopeView and the client's ids; the sealed cursor; the search, marker and catalogue tests; the Windows marker check; the day model's line; step 4a's attack and one revision | 3–5 |
| 10 | The per-action marks (0.5); refused reads in place, with the e2e (1); the pages' silences for cut values (1–2); their tests (0.5) | 2.5–4 |
| 14 | Q1a's fact 8 drafted for the owner; P8-C's answer applied | 0.25 |
| 16 | The notes checked against the built app; `CERTIFICATION.md` made final | 0.5 |
| 18 | D8's production steps for the account; the first submission's support (the Owner does the Partner Center work) | 0.25–0.5 |
| 11, 12, 13, 15, 17, 19 | Nothing beyond their regular runs | 0 |
| **All** | | **about 11.5–17** |

P8-C's alternatives would change phase 9 and 10's parts: (B) about +1–2, (C) about −1 in phase 10 with a smaller map, (D) a new design and a D8 item.

---

## Review (11 Dec 2026)

Two adversarial reviews read the draft: one with a privacy lens (CERT-1 to CERT-11), one with an operability lens (C1 to C13). Each finding was checked against the code at c62be2b, the plans and the owner's words. All 24 are settled: 22 accepted (CERT-1 made stricter; C1 and C2 each with an optional part declined), 2 accepted in a narrower form (CERT-7, C8), none rejected.

| Id | Severity | Settled | How |
|---|---|---|---|
| CERT-1 | high | Accepted, made stricter | Confirmed and extended: even with LP and counts cut, exact ranked counts can be counted from the copy's season of ranked games (`sync.ts:22-27`, `:344`), and Riot's ladder pages carry PUUIDs (`client.ts:262-274`; `schemas.ts:214-219`). Cut: LP, ranked wins and losses (NULL); mastery points (default, never shown); `sync_cursor` (NULL); every time to its day in the team's time zone (not UTC, so dates stay right); rank history not sent at all (everything it feeds is LP-based). Pages show "Not shown to this account" (§3.5; phase 10). The residual is stated in §3.6, §9.2, §11 and Q1a fact 8, and put to the owner as P8-C part 1. The Riot texts stay true: they say the scope leaves out details testers do not need |
| CERT-2 | high | Accepted | Default deny: `runDesktopSessionCall` refuses a certification session unless the route passes `{certification: "allow"}`; the allowlist (action call, refresh, phase 9's sync) lives in `desktop-routes.test.ts` with reasons; a database test calls every route; `syncScope` is null for it; phase 9's test is inverted (with the branch removed, a refusal, never member rows) (§5, 8z) |
| CERT-3 | medium | Accepted | Every id in the start answer, pulls and the ScopeView (`userId` included) is pseudonymised; the digest covers the mapped view and the window; client-sent ids must be the current window's or get 400; the search test covers the start answer, a pull after a scope change and the stored sync state; `owners` with a real id gets 400 (§3.4; B2–B3) |
| CERT-4 | medium | Accepted | `resources` not sent (the page shows the defaults, as with no stored document); the lineup's name sent as "Active lineup"; a marker test (§3.2, §3.4; B3) |
| CERT-5 | medium | Accepted | New rerun step 4a attacks premise 13 and the map as written; plan:phase9 waits for it; premise 12 exempts the map from "one check" (B1, B6) |
| CERT-6 | medium | Accepted | The password's hash moves to `certification_windows.password_hash`; the constraint adds `password_hash IS NULL`; 2.0 checks the password only against an open window; closing deletes it; 1.0 can never sign the account in. Tests: setting `users.password_hash` fails 23514; the users row's hash never signs in (§1.1, §2.5) |
| CERT-7 | low | Accepted, narrower | The pasted description does not change: its cache sentence describes members' PCs, and the account sentence before it and ticket item 3 describe the testers'. If the description must be cut, edit 13's text ("only what its member may see") holds for both. The conditions note gains the testers' cache (C2) |
| CERT-8 | low | Accepted | Every uuid column is pseudonymised by one table-driven rule (§3.3); rank history is not sent at all. The unlinkability claim is deleted: windows link through identical game rows (§3.3, §11) |
| CERT-9 | low | Accepted | `isOwner` (and `capabilitiesOf`) check the mark first; `permissions.test.ts` forges role `owner` and `admin: true`; `requireOwner` throws (§1.1) |
| CERT-10 | low | Accepted | The notes say pictures are not shown, and list every refused read, with builds until phase 10 (§9.1) |
| CERT-11 | low | Accepted | "Switch on" closes an ended row first (reason `expired`); §1.1 corrected; a test with `ends_at` moved back (§2.2, §7) |
| C1 | high | Accepted | Refused reads render in place through one helper: the game window gains a rejection branch, and the quick view, champion preview and post-game panel show the account's message with no retry; an e2e covers each entry point within 2 s; the notes name them. The pre-existing web defect (the game window's missing rejection branch) is fixed with it and tracked. Option (b), hiding the entry points, not taken: more page changes, no protection (§4, §8.1) |
| C2 | medium | Accepted | Owner-only "Extend by 7 days", the same password and window, up to 21 days; the CHECK allows 21 days; the checklist switches on immediately before Submit and extends a day before the end; the panel shows the end time and hours left. A shorter default (optional) declined: Extend covers it (§2.2, §2.3, §2.6) |
| C3 | medium | Accepted | Checks after publication stated as a known risk (§9.3, §11); checklist step 8; P8-C part 2 asks the owner (accept with the step, or ask Microsoft first); always-on stays the owner's |
| C4 | medium | Accepted | 8d keeps only the schema and its tests; everything else moves into 8z, after 8h in wave 3, merged before RV-S3, which changes 8e–8h's tests in its own commits; the S chain, waves and critical path updated; the desktop message goes to 8v; the harness kind, SC15–SC17 and LM22 stay in 8w (A2–A12) |
| C5 | medium | Accepted | As CERT-5: step 4a after step 4; the certification brief is not given to step 2's attacker, which would attack only a brief (B6) |
| C6 | medium | Accepted | As CERT-6. The panel's third state, "Ended <date>: closing at the next housekeeping", with "Switch off now"; the checklist's rollback step is removed; D8's rollback line says no step is needed (§2.4, A16) |
| C7 | low | Accepted | The notes add the encryption advice, 24-hour sign-ins, the throttle and a first line with the date and the release's change; the password's form is fixed with dashes, and the notes say "Paste the password exactly" (no normalisation); the copy button copies the whole notes block; `CERTIFICATION.md` is a draft until phase 16 checks it against the built app (§2.2, §2.5, §9.1) |
| C8 | low | Accepted, narrower | The unlinkability claim and its reason are deleted; windows link through game rows (§3.3, §11). The simplification (one key, raw row ids) is not taken: raw ids are exact join keys to the public page's picture addresses (`team.ts:48`, `:52`), and one uniform rule is what CERT-3's tests check |
| C9 | low | Accepted | The sessions record states the exception (8x); phase 9's change set amends SYNC.md:10 (C1); the Riot note says which sentence describes whose PCs (C2) |
| C10 | low | Accepted | A day-model line of its own, outside N, shown in the daily count; certification days may cross the 96 MB line; §10 tells the owner to expect the alert then (§6, B2) |
| C11 | low | Accepted | The phase 18 row reworded: Riot's answer applied first if it has come; the submission does not wait unless the owner added the waiting sentence (A19) |
| C12 | low | Accepted | §10 says what "made-up data only" would change, and that the owner decides first |
| C13 | low | Accepted | §1.4 cites ADR 0021:29; the admin data row's "How" cites the certification map and `catalogue.ts:197-199` (§3.2) |

---

## To apply

These texts are exact. A later step applies them; this design edits no other file. PLAN-phase8.md's line numbers are as of 11 Dec 2026 (1,377 lines): apply from the bottom up, or match the quoted text. Insert means a new list item at the same indent as its neighbours.

### A. PLAN-phase8.md

**A1. §0, "Hard rules" (:95).** Replace the bullet that starts "- **One migration.**" with:

> - **One migration.** 0077 is the only database change: a nullable column and one small table (K3), and the certification account's nullable column, its constraint, its unique index and one small table (8d; ADR 0021's D2). It reaches production only under D8: after a fresh backup that passes, with none running at the merge, and with the owner's "go".

**A2. §2, the lanes table (:439).** In the Server (S) row, "| 8d–8i |" becomes "| 8d–8i, 8z |".

**A3. §2, dependencies (:447).** Replace "- **S:** 8d → 8e → 8f → 8g → 8h. 8i needs only M1." with:

> - **S:** 8d → 8e → 8f → 8g → 8h → 8z. 8i needs only M1.

**A4. §2, waves (:459) and the critical path (:464).** At :459, replace "4. **Wave 3:** 8h–8i, 8o–8q, 8v, then 8u after 8p. 8o merges only after 8c (K8's gate), which is wave 1." with:

> 4. **Wave 3:** 8h–8i, then 8z after 8h; 8o–8q, 8v, then 8u after 8p. 8o merges only after 8c (K8's gate), which is wave 1. 8z merges before RV-S3 starts.

At :464, replace "- M1 → 8d → 8e → 8f → 8g." with:

> - M1 → 8d → 8e → 8f → 8g → 8h → 8z → 8w (LM22 needs 8z).

At :356, "the server check's checks are SC1–SC14." becomes "the server check's checks are SC1–SC17 (SC15–SC17: the certification account, written in 8w)."

**A5. 8d, Files (after :561, the bullet "creates `ended_desktop_sessions` (K3) …").** Insert:

> - adds `users.certification boolean`: nullable, no default (ADR 0021's D2; 8z builds the rest). It is true only for the certification account;
> - adds the constraint `users_certification_plain`: `certification IS NOT TRUE OR (role = 'player' AND is_admin = false AND draft_lead = false AND player_id IS NULL AND permission_preset_id IS NULL AND custom_capabilities IS NOT NULL AND custom_capabilities = '[]'::jsonb AND access_groups = '[]'::jsonb AND must_change_password = false AND temporary_password_expires_at IS NULL AND password_hash IS NULL AND lower(username) <> 'verify')`. Every existing row is NULL, so it holds at once; validating it reads the small `users` table inside the same lock wait;
> - creates the index `users_one_certification_idx ON users (certification) WHERE certification`: at most one such account;
> - creates `certification_windows`: `user_id uuid` primary key referencing `users` with `ON DELETE CASCADE`, `window_id uuid NOT NULL DEFAULT gen_random_uuid()`, `password_hash text NOT NULL`, `opened_at timestamptz NOT NULL DEFAULT now()`, `ends_at timestamptz NOT NULL`, and `CHECK (ends_at > opened_at AND ends_at <= opened_at + interval '21 days')`; then Row Level Security and the grants block, as for `ended_desktop_sessions`;

Then: at :562, "around both" becomes "around all of them". At :568, after "`ended_desktop_sessions: "secret"` in `NOT_REPLICATED`", insert " and `certification_windows: "secret"`; `certification` joins the `users` entry's `omit` list". At :569, "52 tables, the new one under" becomes "53 tables, the two new ones under".

**A6. 8d, Tests (after :576, "the ledger records 0077 once;").** Insert:

> - every existing `users` row reads `certification` NULL; 1.0's INSERT and UPDATE statements on `users` still run;
> - for a marked row, each forbidden value fails with 23514, one statement each: `is_admin`, role `owner`, a `player_id`, a preset, `custom_capabilities` `["manage-players"]` and NULL, a group, a temporary password, a `password_hash`, the username `Verify`; a second marked row fails with 23505; `ends_at` more than 21 days after `opened_at` fails with 23514; deleting the user deletes its window;

At :578 (`data-api-grants`), after "`sessions.client` and `ended_desktop_sessions`", insert ", `users.certification` and `certification_windows`".

**A7. A new sub-step, after 8i (before :739, "### Native session lane (N)").** Insert:

> **8z. The certification account (ADR 0021's D2).** Server lane, wave 3, after 8h; it merges before RV-S3 starts. Lettered z so that no existing letter moves. Everything of the account but 0077's schema (8d), the desktop's message (8v) and the harness's kind with SC15–SC17 and LM22 (8w) is here, so no earlier sub-step depends on it; where it changes 8e–8h's files and tests, it does so in its own commits. The design: `certification-account.md`, filed by 8x as `docs/2.0/CERTIFICATION.md`.
> - **Files:**
>   - **`src/lib/certification-notes.ts` (new):** `CERTIFICATION_NOTES`, the text for Partner Center's "Notes for certification", with places for the date, the username and the password. It is shared because the panel's dialog fills it in the browser; it holds no secret;
>   - **`src/server/auth/certification-account.ts` (new):** `CERTIFICATION_USERNAME`, `CERTIFICATION_RIGHTS` (view-team, view-players, view-teammate-stats, view-matches), `WINDOW_DAYS = 7`, `WINDOW_MAX_DAYS = 21`, `isCertificationAccount`;
>     - `createCertificationAccount`: inactive, no window, setup complete; audited;
>     - `openCertificationWindow`, one transaction: lock the account's row; if a window row has ended, close it first (reason `expired`); refuse if one is open; a random password of four groups of five characters from a 32-character alphabet without look-alikes, joined by dashes (100 bits), hashed into the window row, never into `users.password_hash`; `detachEndedNotes`; `is_active` true; insert the window, with `opened_at` and `ends_at` from the database's clock (`now()` and `now() + interval '7 days'`); audit `certification.opened` without the password. It returns `{username, password, endsAt}` once;
>     - `extendCertificationWindow`: only while open; `ends_at = least(ends_at + interval '7 days', opened_at + interval '21 days')`; the same password and window; refused at 21 days; audit `certification.extended`;
>     - `closeCertificationWindow(reason)`, one transaction: lock the row; `is_active` false; `endAccountSessions`; delete the window row and its hash; audit `certification.closed` with the reason. Idempotent;
>     - `closeExpiredCertificationWindows`, for the daily housekeeping.
>   - **`src/server/actions/certification.ts` (new, `"use server"`):** create, switch on, extend, switch off, each through `requireOwner` (`src/server/auth/guards.ts:58`). Each is in `NOT_ON_DESKTOP` with the reason: "Owner only; it shows the certification password, which never crosses the action call."
>   - **Admin → People:** the account's row shows a "Certification" badge, its state ("Off"; "On until <date and time>, <n> hours left"; or "Ended <date>: closing at the next housekeeping") and the number of live desktop sessions, with Delete only. The Owner also gets Create, "Switch on for certification", "Extend by 7 days" and "Switch off now". Switching on shows, once, in a dialog: the notes with the date, the username and the password filled in, a "Copy the notes" button that copies the whole block, and the sentence "Paste it into Partner Center's Notes for certification, and nowhere else. If this computer keeps a clipboard history, clear it after pasting."
>   - **`repositories/users.ts`:** `UserRecord` gains `certification` and `certificationWindow` (`{windowId, endsAt, open} | null`, `open` computed by the database), read with one LEFT JOIN in `getUser`. The window's hash is never part of the record.
>   - **`session-record.ts` and `permissions.ts`:** `sessionFromUser` builds the fixed certification session; `Session` gains `certification?: true`; `isAdmin`, `isOwner`, `capabilitiesOf` and `hasPermission` check it first.
>   - **`account-admin.ts`, `src/server/auth/member-admin.ts`, `repositories/permissions.ts`:** `guardVerificationAccount` becomes `guardKeptAccount`, which also refuses this account ("This is the certification account: manage it in its own panel. Nothing was changed."); `setAccountActive` and `reactivateWithTemporaryPassword` refuse it; `deleteAccount` stays allowed; `listAccountViews` marks it.
>   - **`actions/users.ts`** (`changeOwnPasswordAction`), **`actions/account.ts`** (`changeUsernameAction`, `changeDisplayNameAction`) and **`privacy/erasure.ts`** refuse it where they refuse the verification account. **`verification-account.ts`:** `isVerificationAccount` requires `certification` not true.
>   - **`sign-in.ts` (8f):** on the web, `attemptSignIn` treats this account as inactive (the stand-in hash, the generic message), whatever the password; on the desktop, `createSessionForSignIn` reads the window row `FOR SHARE` after the user's and checks the password only against an open window's hash. With no open window, the inactive account's refusal.
>   - **`sessions.ts` and `session-state.ts` (8e):** `createSession(…, {client: "web"})` throws for this account and inserts nothing; the cookie branch and `sessionForToken` resolve no session for it from a web token, and a desktop token of it only while its window is open; `accountEnded` is also true for a `d1.` token whose live row belongs to this account with no open window, so an ended window answers `account-ended` before the housekeeping closes it.
>   - **`desktop/session-call.ts`:** `runDesktopSessionCall` takes a last, optional argument `{certification: "allow"}`. Without it, a certification session gets `refusal(403, "certification")` once the session resolves, before the route's work. The action call and the session refresh pass it; phase 9's sync routes will. The picture routes do not, so they answer an empty 403.
>   - **`desktop/action-call.ts`:** in `prepare`, after the allowlist lookup and before the arguments are decoded or the module loads, a certification session gets 403 `{ok:false, error:"certification"}`, for every action. Phase 10 adds per-action marks.
>   - **`member-image-response.ts`:** the empty 404 for a certification session, for every picture and banner (behind the prelude).
>   - **`src/server/sync/scope.ts`:** `syncScope` returns null for a certification session; phase 9 gives the account its own scope.
>   - **`jobs/integrity.ts`:** the housekeeping calls `closeExpiredCertificationWindows`. **`jobs/auth-audit.ts`:** two counts: certification accounts (0 or 1) and open windows (0 or 1).
> - **Tests:**
>   - `tests/db/certification-account.test.ts` (both engines): the constraint (also in 8d's migration test); each guard site; deletion; the panel's four actions and their Owner check; the window's bound, Extend to 21 days and its refusals; switching on over an ended window not yet closed (the old token gets `account-ended`, the old password fails); the housekeeping's close; setting `users.password_hash` on the marked row fails with 23514, and the users row's hash never signs in; the password kept out of logs, the audit rows and every table; no Riot request (a counter on Riot's fetch);
>   - static `certification-guards.test.ts`: every former `guardVerificationAccount` site calls `guardKeptAccount`, and the two activation paths refuse the account;
>   - `session-record.test.ts` and `permissions.test.ts`: the fixed session; every permission false but the four views; `isAdmin` and `isOwner` false with `admin: true` and role `owner` forged; `requireOwner` throws;
>   - `auth-actions`: the website's generic refusal with the right password in an open window, and no session row or cookie;
>   - `desktop-sign-in` (8g): in an open window, 200 with `session.certification` true, `admin` false, no `playerId` and the four views; SP6 gains a certification account with no window, an ended window and a closed window;
>   - SP7 (8f): a certification window's close joins the races;
>   - `ended-desktop-sessions` (8e): `ends_at` moved back gives `account-ended` on the refresh, the action call and a picture route (an empty 401) before the housekeeping runs; the Owner's close and the housekeeping's close each note every desktop row; a token from the previous window gets `account-ended` once the next window opens;
>   - `desktop-revocation` (8h): a row for each close, by the Owner and by the housekeeping: noted, and `account-ended`;
>   - `account-end-writers.test.ts` (8e), in the commit that adds `openCertificationWindow`: `detachEndedNotes` has two callers, each inside its transaction (`reactivateWithTemporaryPassword` and `openCertificationWindow`), so a plain reactivation and owner recovery never clear a note; `closeCertificationWindow` joins correction 9's account-end sites;
>   - `src/app/desktop-routes.test.ts` (8e's SP13): every route that runs the prelude keeps the certification default or is on a named allowlist with its reason (the action call; the session refresh);
>   - `tests/db/desktop-certification-routes.test.ts`: every route under `src/app/api/desktop/`, called with a certification token, answers 403 or its listed answer; a new route fails until it is listed;
>   - `desktop-actions`: every entry of `DESKTOP_ACTIONS` gets 403 `certification`, its function is never called, and on PostgreSQL every table's checksum is unchanged;
>   - `desktop-images`: a real member's picture and banner answer the empty 403; `member-image-response` alone answers the empty 404;
>   - `scope.test.ts`: `syncScope` is null for a certification session;
>   - the web panel's spec, with traces off and the password field masked: the Owner's controls and three states; an administrator sees the badge and Delete only.
> - **Windows:** SC15–SC17 and LM22, written in 8w.
> - **Level:** Tested locally, Tested in CI; SC15–SC17 and LM22 Tested on Windows (8w).
> - **Review:** RV-S1 (the sign-in, the window and the panel); RV-S2 (the sessions, the prelude, the close and the guards); RV-S3's fourth brief; RV-X (the panel, the notes and the password's path).

**A8. 8v, Files (after the bullet that starts "`platform/server-actions.ts`: `SESSION_ACTIONS`.").** Insert:

> - `platform/server-actions.ts` also maps 403 `{error: "certification"}` to a new failure kind, `certification` (ADR 0021's D2; the server side is 8z): "This account can only view. Nothing was changed." for a write, "This isn't available to this account." for a read. It names no product and no member. It is only the message: the server refuses either way.

At :1039, in 8v's Tests, replace the bullet "- `server-actions.test.ts`: a refresh, then `loadDocument`; a stale 401 can be retried." with:

> - `server-actions.test.ts`: a refresh, then `loadDocument`; a stale 401 can be retried; 403 `certification` maps to the new kind, with each message, and a 403 with another error stays `refused`;
> - an e2e spec (the release flavor, a stand-in shell answering 403 `certification`): a refused save shows the message, and the page keeps its input.

**A9. 8w, Files (:1049).** "`native-check-local.mjs`: LM1–LM21c complete and in order" becomes "`native-check-local.mjs`: LM1–LM22 complete and in order". After "made by `createSyntheticMember`, which gains an `administrator` kind", insert " and, for SC15–SC17 and LM22, a `certification` kind, which creates the certification account and opens a window by SQL in 8z's format, with a password random per run and never printed".

**A10. 8w, the server check (:1052).** Replace "SC1–SC14 are server.md §3.18's S1–S14, renamed. The run order is SC1–SC12, then SC13 and SC14." with:

> SC1–SC14 are server.md §3.18's S1–S14, renamed. SC15–SC17 are the certification account's (8z), written here: SC15, a sign-in in an open window answers 200 with `certification`; SC16, a write, a storing read and a plain read each answer 403 `certification`, a member's picture answers an empty 403, and the account's row and the row counts are unchanged; SC17, after the harness closes the window, the refresh answers `account-ended` and the old password gets the generic refusal. The run order is SC1–SC12, then SC15–SC17, then SC13 and SC14.

**A11. 8w's Level (:1091) and §8's steps (:1295, :1323).** At :1091, "LM0–LM21c, SC1–SC14" becomes "LM0–LM22, SC1–SC17". At :1295, "SC1–SC14." becomes "SC1–SC17.". At :1323, "LM0–LM21c, dispatched on the phase head" becomes "LM0–LM22, dispatched on the phase head". The throttle (LM20) stays last.

**A12. 8w, the local-mode table (after :1080, LM21c).** Insert the row:

> | LM22 | The certification account (8z): its synthetic account signs in through the form; the session is live and the row's `client` is `desktop`. A save on Settings shows the read-only message, and the account's row is unchanged (a boolean). The harness closes the window. At the relaunch the refresh gets 401 `account-ended`; a new process within 15 s shows `accountEnded`; the old folder is gone within 60 s; the main credential and the pending entry are absent | – | 8z and 8v, with 8p and 8s | B |

**A13. 8x, Files (:1096 onward) and the register paragraph (:1157).** Add to 8x's Files:

> - the sessions record gains a section on the certification account as built (8z), citing ADR 0021's D2, with its exception to SYNC.md:10's rule: a copy narrower than any web view, for an account the website refuses;
> - `docs/2.0/CERTIFICATION.md` (new): the account as built, the Owner's checklist for each release, and the text for Partner Center's "Notes for certification", marked as a draft to be checked against the built app in phase 16. A test checks that its notes equal `CERTIFICATION_NOTES`;

At :1099, "D8's lines, Q1a's seven facts and P8-R" becomes "D8's lines, Q1a's eight facts, P8-R and P8-C". At :1157, "Q1a gains the seven facts of §6, and P8-R is entered with §6's content" becomes "Q1a gains the eight facts of §6, and P8-R and P8-C are entered with §6's content".

**A14. §4, Reviews.**
- RV-S1 (:1124), Reads: add "8z's `certification-account.ts`, `actions/certification.ts`, the panel and its changes to `sign-in.ts`". Brief: add "the certification account's sign-in: desktop only, only against an open window's hash, refusals that cannot be told apart, the password shown once and logged nowhere; Extend's bound".
- RV-S2 (:1125), Reads: add "8z's changes to `sessions.ts`, `session-state.ts`, the prelude and the guards". Brief: add "0077's certification additions (the constraint's NULL cases, `password_hash IS NULL`, the index, the window's 21-day bound); the resolution and `accountEnded` clauses; the prelude's default deny and its allowlist; the open's and the close's transactions".
- RV-S3 (:1126): "3 skeptics" becomes "4 skeptics", and the briefs gain: "as the certification account, or as an administrator acting on it, gain any right, a player profile, a web session, a write, a Riot request, a member's picture or name, or a desktop route that serves it by default".
- RV-X (:1133), Reads: add "8z's panel, `CERTIFICATION_NOTES` and the password's path, and Q1a's fact 8 with P8-C".

**A15. §6, the owner's decisions.** At :1163, "**One new question, in three parts: P8-R." becomes "**The first new question, in three parts: P8-R.". Before :1183 ("**D8 (open; asked when phase 14 closes; …"), insert:

> **A second new question, in two parts: P8-C. The certification account: what labelled real data still allows, and Microsoft's checks after publication.**
> - **What phases 8–10 build without asking** (ADR 0021's D2): Microsoft's testers see the team's real games and tiers under labels that change with each certification, without LP, exact win and loss counts, mastery points or times of day; no names, Riot IDs, PUUIDs, match ids or pictures; nothing of other players but the lane opponent's champion. The account is on only when you switch it on for a submission.
> - **Part 1: what remains.** Labels do not make real game data anonymous. A tester with a free Riot developer key could, with deliberate work (minutes to hours per account), page Riot's ranked ladder for a member's tier, shortlist by the win and loss counts the game records add up to, and find that member's Riot account, and from it the member's public games. A tester who also reads the public team page could match the lineup's labels to names by role.
>   - **Recommended: as built (A).** Certification can test every main page, and Riot's ticket stays true.
>   - **(B) Recent games only:** the testers see each account's 20 most recent games, and every season figure shows "Not shown to this account". It slows a search, but does not stop one. About 1–2 more days of work.
>   - **(C) No member game data:** Team and Players show labels and roles only; Matches, Leaderboards and profiles show their empty states. Nothing to match, but most of the app cannot be tested (policy 10.3), and Riot's ticket item 3 would need a new sentence.
>   - **(D) Made-up data:** a synthetic team on production. It conflicts with "Do not ... fabricate data" and with Riot's item 3 as sent (`certification-account.md` §10 says what it would take).
> - **Part 2: checks after publication.** Microsoft can test a published app again. The account is switched off outside certification (ADR 0021:31), so such a check finds no working account, and Microsoft may report the app.
>   - **Recommended: accept the risk,** with the checklist's step: when Microsoft writes about the published app, switch the account on (a new password) and answer as the notice directs.
>   - **Ask Microsoft first:** you ask through Partner Center's support, before the first submission, how testers should reach an account that is switched off between submissions. Keeping it on would change ADR 0021:31 and Riot's texts.
> - **Why it is yours:** part 1 is what "appropriate privacy safeguards" (ADR 0021:22) must weigh, and Q1a's fact 8 states it (criterion 8); its alternatives leave out functionality (criterion 5) or need made-up data, against your rule. Part 2's alternative needs your Partner Center account (criterion 2), and keeping the account on would change your decision at ADR 0021:31.
> - **Reply:** "P8-C: recommended". Otherwise name each part you want differently: "P8-C: recent games only", "P8-C: no game data", "P8-C: made-up data", "P8-C: ask Microsoft".
> - **When:** by phase 14, because Q1a's draft states the answer; at the latest before the first submission (phase 18). Until then phases 8–10 build the recommendation. (B) and (C) are contained changes to phase 9's map and phase 10's pages; (D) is a new design with a D8 item.

**A16. §6, D8's lines.** After :1193, as one more sub-bullet of "Shared server changes the web also runs", insert:

> - the certification account (8z): the web's sign-in treats it as an inactive account; the desktop's checks its password only against an open window, which the Owner opens for 7 days and may extend to 21; every desktop route refuses it unless allowlisted; the action call and the picture routes refuse it; the daily housekeeping closes an ended window; the Owner's panel under Admin → People;

Replace :1194 with:

> - **Migration:** 0077's column, and its table `ended_desktop_sessions` (three columns; Row Level Security and the grants block; a foreign key to `users` that sets NULL on delete); `users.certification`, its constraint and its unique index; the table `certification_windows` (five columns, one a password hash; Row Level Security and the grants block; a foreign key to `users` that cascades on delete); their lock wait of 2 s.

In the "Rollback" list, before its last sub-bullet (:1199), insert:

> - the certification account needs no step: 1.0 can never sign it in, because its `users.password_hash` is always NULL (the constraint), which 1.0's sign-in refuses (`users.ts:176-190`), and 1.0 never accepts a desktop token. With the owner's approval, `DELETE FROM certification_windows` withdraws an open window's password;

and :1199 becomes "- neither the columns nor the tables are ever dropped by hand." After the Rollback list, insert:

> - **Production steps** after the "go" and the deploy: the Owner creates the certification account (it starts switched off), and switches it on only for a submission (the checklist in `docs/2.0/CERTIFICATION.md`).

**A17. §6, Q1a.** At :1201, "seven facts" becomes "eight facts". After :1208, insert:

> 8. Microsoft's certification testers sign in, during a release's certification only, with an account made for that alone (ADR 0021's D2). They see the team's Riot data (games, tiers, champion statistics, leaderboards, the lineup), with every member's name, username, Riot ID and picture replaced by a label that changes with each certification, and without League Points, exact win and loss counts, mastery points or the times of day of games. The other players in members' games, notes, social links and settings are not shown, and the testers can change nothing. Labels do not make the data anonymous: a tester who also reads the public team page could match the lineup's labels to the names shown there, by role, and a tester who searched Riot's public ranked ladders with the tiers and game records shown could, with deliberate work, find a member's Riot account (P8-C). The account is switched off outside certification, and its data leaves the testers' PCs at their next contact after that (as fact 5 describes).

**A18. §6, "Not the owner's, and why".** Before :1220, insert:

> - **The certification account's engineering** (8z; phase 9's premise 13): the window's 7 days and its extension to 21, the password's format, the Owner-only panel, the labels and per-window pseudonyms, the precision cuts, refusing the website, and no game details for this account. These are within ADR 0021's D2. It comes back to the owner as P8-C states, or if certification or Riot asks for something else (ADR 0021:42; the Riot ticket's item 3).

**A19. §7, "New rows" (from :1257).** Insert each row in phase order:

> | 9 | The certification account's scope and projection (the phase 9 brief's premise 13): current members under labels; their accounts' games and tiers, with LP, ranked wins and losses, mastery points and times of day cut and rank history not sent; the lineup; static data; no raw id, name, username, Riot ID, PUUID, match id, picture or administrators' free text on the device; its own line in the day model; SYNC.md:10's exception |
> | 10 | The per-action certification mark: only reads of static or anonymous data, naming no member, account or game, may be allowed; every other action stays refused (8z) |
> | 10 | The certification account's pages: a refused read shows "This isn't available to this account." in place, never a skeleton or a retry (the game window, the quick view, the champion preview, the post-game panel); a figure that needs a cut value shows "Not shown to this account", and dates show without times (the snapshot's `certification` flag) |
> | 10, and the website | The game window stays on its skeleton after a failed request: `match-detail.tsx:59` has no rejection branch (pre-existing on the website). The row above fixes it for both clients |
> | 14 | Q1a's fact 8 (the certification account, with what labels do not prevent) in the owner's words, and P8-C's answer applied |
> | 16 | The submission's "Notes for certification" (`docs/2.0/CERTIFICATION.md`, a draft until then) checked against the built app: each screen and message it names, and its length against the field's limit; no password in any file |
> | 18 | D8: the certification account created on production after the deploy, and switched on for the first submission. If Riot has answered the ticket's item 3 by then, its answer is applied first; the submission does not wait for an answer (`RIOT_COMPLIANCE.md:85`) unless the owner added the waiting sentence |

**A20. §8, the evidence table.** Before :1337, insert:

> | The certification account (ADR 0021's D2): no rights, no profile, never the verification account or the owner; desktop only; signs in only against an open window's password, in a window of at most 21 days; switched off with every session ended; every desktop route refuses it unless allowlisted; every action and picture refused; no Riot request | `certification-account.test.ts`, the migration test's constraint rows, `certification-guards.test.ts`, `permissions.test.ts`, `auth-actions`, `desktop-sign-in` (success and SP6), `ended-desktop-sessions`, `desktop-routes.test.ts` and `desktop-certification-routes.test.ts`, `desktop-actions`, `desktop-images`, the desktop's message test | Tested in CI; Tested on Windows | SC15–SC17, LM22 |

After :1349, add to "What the check cannot prove":

> - **The certification account's copy and pages:** its scope and projection are phase 9's; its per-action marks, the refused reads' messages and the silences for cut values are phase 10's; Microsoft's reading of policies 10.3.1, 10.5.2 and 10.5.3, and its testers' use of the notes, come only with the first certification (phase 18).

### B. The phase 9 brief

**B1. Premise 12.** Replace "- The catalogue's delta gets one check, not a panel (ADR 0020)." with:

> - The catalogue's delta gets one check, not a panel (ADR 0020), except premise 13's certification map, which step 4a of WHAT TO RERUN attacks (ADR 0021's D2 is high risk).

**B2. After premise 12, insert premise 13:**

> 13. The certification account (ADR 0021's D2; phase 8's 8z; the design is `/home/user/p8-designs/certification-account.md`, filed as `docs/2.0/CERTIFICATION.md`).
> - The server decides its scope and projection. The copy holds only them. Nothing in the client decides either.
> - The member path refuses it: `syncScope` is null for a certification session (8z), and the member scope code throws if one reaches it. A separate `certificationScope` serves it, only while its window is open; with none, the request gets the ended account's answer. Its routes pass the prelude's `{certification: "allow"}` and join `desktop-routes.test.ts`'s allowlist.
>   - R: current members only (`team_member` true, `archived_at` NULL); D and St: R; K, C, CA and M: empty; L and SA: R's `player` accounts; self: none; admin: false; rights: the four views;
>   - LU and T: the current lineup, its name sent as "Active lineup"; slots and substitutes whose player is in R.
> - Every column of every replicated table has a certification rule in the catalogue: send, never, a fixed value, a pseudonym, or the day. A column without one is never sent to it, and CI fails until it is classified. A table without one is hidden from it. The map is the design's §3.4:
>   - every uuid column is the window's pseudonym, its kind the table it names, so joins hold and no raw row id reaches the device;
>   - names, usernames, Riot IDs, PUUIDs, match ids and pictures are replaced or left out (the design's §3.3);
>   - `league_points`, `ranked_wins`, `ranked_losses` and `sync_cursor`: NULL; `account_mastery.points`: its default, never shown; `rank_snapshots`: not sent; every other time column: the start of its day in the team's time zone; `updated_at`: the epoch;
>   - `app_settings` `resources`: not sent (the page then shows `DEFAULT_RESOURCES`, as with no stored document);
>   - on-demand rows: never (the action call refuses their reads: 8z).
> - Labels and pseudonyms are made in the server process under the window key: HMAC-SHA256 of `"window:" + window_id`, under HMAC-SHA256(`sessionSecretValue()`, `"uniiverse:certification:v1"`). The key never enters the database. Match ids become `CERT_` + 20 digits; player labels "Player " + 4 characters; PUUIDs the `~1.` stand-in form under the window key.
> - Every id in the start answer, every pull and the ScopeView (its `userId` included) is the window's pseudonym, and so is every key and `del` key. The digest is computed over the mapped view and the window id. Every id the client sends (`owners`, `after`, digests) must be the current window's: the server maps it back from the in-scope set, and anything else gets 400. A digest from another window gets the floor: a fresh snapshot behind the progress screen, never a narrowing pass. The snapshot's `next` is sealed (AES-256-GCM under a key from the window key), and only a sealed `after` is accepted.
> - The client re-applies the map: it blanks every hidden column and stores the rest as sent.
> - The session snapshot's `certification` flag tells pages to show dates without times and to show "Not shown to this account" for every figure that needs a cut value (LP and its changes, ranked wins and losses and the win rates from them, mastery points, Ranked progress, times of day, streaks and other figures that depend on the order of games within a day). Phase 10 builds the pages' part. No figure is computed from a cut value (invariant 6).
> - The day model gives this account's full syncs a line of their own, outside premise 8's N: testers' PCs × starts a day × 2.5–4 MB, for each day of a window (for example, 3 PCs × 4 starts: 30–48 MB a day, about 0.21–0.34 GB for a 7-day window). Certification days may cross the 96 MB line. The daily count shows the line.
> - SYNC.md:10 gains the exception (the design's "To apply", C1), in phase 9's change set.
> - Pages that parse a match id treat an unknown prefix as "no external link". No page offers an OP.GG or League of Graphs link for this account.

**B3. Premise 11 ("Tests, in addition to the existing ones"): add:**

> - The certification account (premise 13), in `tests/db/sync-certification.test.ts`, on PostgreSQL 16 and PGlite:
>   - for every table, the start answer, the snapshot and the pulls hold only premise 13's rows, and every column follows the map;
>   - markers seeded into every member's name, username, display name, Riot ID, PUUID, match id and real row id, a custom resource, an edited default resource and the lineup's name are found nowhere: not in the start answer, a snapshot page, a pull, a pull after a scope change, or the device's stored sync state, searched as JSON;
>   - no LP, win, loss or mastery points value, and no time finer than a day, appears;
>   - the joins hold inside the payload (accounts to players, users to players, games to accounts, slots to players, pools to players);
>   - a game deleted on the server arrives as a `del` key equal to the pseudonym the snapshot sent;
>   - `next` reveals no raw key; a tampered `after` gets 400; `owners` holding a real player id gets 400; an id from another window gets 400; a digest from another window gets the floor;
>   - a new window: every id and label differs;
>   - an archived member, a personal-use profile, a kept lineup player outside R, the verification account and the certification account itself never appear;
>   - with the certification branch removed, the account gets a refusal, never member rows;
>   - every column has a certification rule (the catalogue test), and a new table or column is absent until it is classified;
>   - no Riot request (a counter on Riot's fetch).
> - The client: `apply.test.ts` stores a certification row without its hidden columns; an e2e spec (the release flavor, a stand-in shell) signed in as the account shows Team, Players, a profile, Matches and Leaderboards with labels, dates without times, no member picture request, and no external game or Riot ID link.
> - Windows: a certification sync against synthetic data whose names, usernames, Riot IDs, PUUIDs, match ids, resource entries and lineup name carry random per-run markers. After the first sync, no marker is in the member's web folder or the picture folders, and labelled rows are present (a count). Counts and booleans only.

**B4. "WHAT STAYS VALID", "Catalogue and privacy": after "Make one delta revision only:", add a fifth item:**

> - add premise 13's certification map: a rule for every column of every table (the design's §3.4), the certification sets, and the id mapping. It is high risk (ADR 0021's D2): step 4a attacks it after this revision.

**B5. "WHAT STAYS VALID", "Server": after the premise 9 correction, add:**

> - premise 13: the certification scope; the mapped ids, keys and `del` keys; the ScopeView and the client's ids; the sealed snapshot cursor; the floor on a window change; and the day model's certification line.

**B6. "WHAT TO RERUN": replace the list with:**

> - In order:
>   1. judge:client;
>   2. attack:server and attack:client;
>   3. revise:server and revise:client; revise:server also writes premise 13's server part;
>   4. the catalogue's delta revision (one agent, one check); it also writes premise 13's certification map;
>   4a. attack:certification: one attacker, on premise 13 as steps 3 and 4 wrote it, with the brief "as the certification account, learn a member's name, username, Riot ID, PUUID, picture, real row id or match id, an administrator's free text, or an exact LP, win or loss count, mastery points or time of day, from rows, keys, cursors, deletes, scope answers, counts or timing; or get a page to show a figure computed from a cut value"; then one revision each of premise 13's server part and its map, each finding proven by a test that fails first;
>   5. plan:phase9, after 4a.
> - Do not rerun the maps or the designs.

### C. Outside the plans

**C1. `docs/2.0/SYNC.md:10`, in phase 9's change set.** After "Rows, columns and parts of values the web filters on the server are filtered before they leave the server.", add:

> The certification account is the one exception: the website refuses it, and its copy holds only the server's certification projection, which is narrower than any member's view (ADR 0021's D2; `docs/2.0/CERTIFICATION.md`).

**C2. `docs/RIOT_COMPLIANCE.md` (the riot branch; a session note, not pasted).** After :48, add:

> - the certification account's cache on the testers' PCs holds only its server-limited scope, as the server projects it: labels in place of names, Riot IDs and pictures, and no other player in members' games (`docs/2.0/CERTIFICATION.md`). The pasted sentence "each PC keeps a performance cache of only what its member may see on the website" describes members' PCs; the account sentence before it, and the ticket's item 3, describe the testers'. If the description must be cut, edit 13's text ("only what its member may see") holds for both.

**C3. Phase 10's plan** takes §8.1 as its input for the certification account.
