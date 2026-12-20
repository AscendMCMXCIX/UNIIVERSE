# ADR 0006: desktop sign-in with device sessions; the token stays in the OS store

- **Accepted with option A** (24 hours from sign-in, absolute, as on the web) **by [ADR 0019](0019-decisions-under-delegation.md)**, 10 Dec 2026, under the owner's delegation. The recommendation of B below is withdrawn: B would bring back a form of "Remember this device", which the handover lists as rejected. The security review below still comes before any of it reaches production.
- **Amended by [ADR 0022](0022-connectivity-required.md)**, 11 Dec 2026: the desktop requires the internet, so the options' "offline use" (A: the rest of that day; B: up to a week) no longer applies. Under any lifetime, member data shows only after the server's answer and an applied pull at start, and is hidden 10 minutes after the last applied pull. A hidden copy is kept at most 30 days (`HIDDEN_COPY_MAX_DAYS`).
- **Amended by [ADR 0030](0030-desktop-sign-in-and-sessions.md)**, 19 Dec 2026 (phase 8): how it is built. The refused-account clause (Decision) is built through the PC's own session, as the answer `account-ended`; a refused sign-in deletes nothing, pending the owner's P8-R.
- **Status:** Proposed, 9 Dec 2026.
  - **The mechanism is settled by evidence** (P4) and follows the web's existing session model.
  - **The session lifetime is the owner's decision**: the web deliberately has no "remember this device" (see below), and a desktop session longer than the web's would bring that back.
  - **An independent security review** (several reviewers, `CLAUDE.md` §8) comes before any of it reaches production.

## Context

The app has its own sign-in. It does not use Supabase Auth.

**The web's sessions** are rows in `sessions` (`src/server/db/schema/auth.ts`):

- the browser holds an opaque HTTP-only cookie, and the database only its SHA-256 hash;
- every session ends 24 hours after sign-in, and activity does not extend it (`src/server/auth/config.ts`);
- sign-out deletes the row; a password change, deactivation or reset deletes every row of that user;
- failed sign-ins are throttled per username and address (`auth_failures`, a 15-minute window).

**"Remember this device" was retired.** `docs/DEPLOYMENT.md` says there is no such option and that the old `UNIIVERSE_SESSION_DAYS` and `UNIIVERSE_SESSION_REMEMBER_DAYS` variables are ignored. The table still has an unused `remember` column.

**The desktop client cannot use the cookie.** Its pages run at `https://tauri.localhost`, a different site from the server. The directive also requires the credential in the operating system's store and never readable by the web content.

## Decision (the mechanism)

- **Sign-in.** The member signs in once on the device, with the same username and password and the same checks as the web: the password hash, the throttle, inactive accounts refused, temporary passwords and unfinished setup sent to their pages. The request is `POST /api/desktop/session`, from the native side only.
- **The token.** The server issues a random token (256 bits, with its own prefix so a leaked desktop token is recognisable). It stores only the hash, in the same `sessions` table, with an additive, nullable column recording that the session is a desktop one, and the app's version as its user agent.
- **Every desktop request carries the token as a bearer header**, attached by the native side (ADR 0002) only for the build's own server and `/api/desktop/` paths. The server hashes it, finds the session (not expired, account active), and builds the same session object the web uses. The same permission functions then decide. Permission changes take effect on the next request; a 401 makes the device forget the token.
- **The token never enters the web view.** It lives in Windows Credential Manager with Local persistence: kept across restarts, on that computer only, never roaming with a profile. Only the Rust side reads it (`src/secure.rs`).
- **Ending a session.**
  - Sign-out ends it on the server, forgets the token, and deletes the device's copy (ADR 0004).
  - A password change, deactivation or reset ends every session of that member, the desktop's included, as the web's rows do today.
- **After expiry** the app asks for a new sign-in. While no session is live, the copy stays on disk but is not shown. At the next sign-in it is deleted first if a different member signs in, or if the server refuses the account.

## For the owner: the desktop session's lifetime

| Option | What it means | Consequences |
|---|---|---|
| **A. The web's policy: 24 hours, absolute** | Sign in again each day the app is opened. | Nothing retired comes back. Offline use is limited to the rest of that day: a member offline the next morning sees the sign-in screen and their copy is not shown until they reconnect. |
| **B. 7 days, absolute** (activity does not extend it) | Sign in once a week per device. | Offline use for up to a week. A lost, signed-in laptop exposes at most a week, behind the Windows sign-in; the session can be ended by changing the password, or from a devices list. |
| **C. 30 days, absolute** | Sign in once a month per device. | The most convenient, and the longest exposure. |

**Recommendation: B, with a "signed-in devices" list** in Settings on the web and the desktop, so a member can end any one device's session. The list is a small addition to the web, shown only to the member themself.

Option B brings back a form of "remember this device", for the desktop only. It needs the owner's explicit approval. Option A needs no approval and is what the app does unless the owner chooses otherwise.

## Alternatives considered

| Alternative | Why not |
|---|---|
| The web's cookie inside the web view | It is a cross-site cookie (SameSite rules). Any flaw in the web content could read or use the session. The directive asks for the OS store. |
| Keeping the password on the device to sign in again silently | That stores a password; never. |
| A browser-based sign-in (OAuth device flow, or PKCE through the system browser) | It is worth it once single sign-on exists. Today the app has usernames and passwords only, so it would add an authorisation server for no gain. |

## Consequences

- **Server work:** an additive migration (one nullable column on `sessions`) and the bearer check in the shared guards, so every server action and desktop endpoint accepts either session the same way (the foundation phase). The guard tests cover the bearer path too: `tests/db/desktop-session.test.ts` runs every guard with the bearer token and with the cookie, for each kind of account the guards tell apart (phase 6), while `src/server/actions/guards.test.ts` and `src/app/page-guards.test.ts` hold every action and page to calling a guard.
- **The web's behaviour is unchanged.** Cookie sessions keep their 24 hours whatever is chosen for the desktop.
- **Reviews.** The security review covers sign-in, the bearer check, revocation, throttling and the token's path. P4's native check (17 checks) and the shell's tests are its starting evidence.

## Evidence

P4 (`docs/2.0/FEASIBILITY.md`), inside the real shell:

- sign-in keeps the token on the native side;
- the web view's storage and every command's answer are free of it;
- calls carry it as a bearer header;
- a 401 forgets it, and sign-out tells the server;
- refused calls send nothing.

`tests/server_client.rs` and `tests/windows_store.rs`; the latter runs only on Windows.
