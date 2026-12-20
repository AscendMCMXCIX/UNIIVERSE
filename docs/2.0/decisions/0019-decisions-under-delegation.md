# ADR 0019: decisions taken under the owner's delegation of 9 Dec 2026

- **Amended by [ADR 0021](0021-owner-decisions-11-december.md)**, 11 Dec 2026: the owner accepts D4's option B with its additions, so it no longer awaits an acknowledgement. Addition 1 becomes enforced protection before download, and option F, rejected below, returns as that requirement. D1's and D4's offline consequences are amended by [ADR 0022](0022-connectivity-required.md) (connectivity): no offline reading (D1); no queued changes across an expiry or at sign-out (D1; D4 additions 4 and 5); sign-out as phase 8 builds it (addition 4); a hidden copy kept at most 30 days, with the retention a cache policy (addition 6); and F's offline argument withdrawn.
- **Amended by [ADR 0020](0020-risk-scaled-review-and-merge-approval.md)**, 11 Dec 2026: review depth follows risk, and D6, the standing approval to merge into `uniiverse-2.0`, is approved by the owner.
- **Amended by [ADR 0031](0031-one-web-folder-per-member-session.md)**, 19 Dec 2026 (phase 8): D4's additions as built. A disabled or deleted account and a long-hidden copy take the member's whole web folder and the pictures, as sign-out does, no longer the copy alone.
- **Status:** Accepted, 10 Dec 2026, under the owner's delegation. D4's option B, which from 11 Dec 2026 awaited the owner's acknowledgement, was accepted by the owner the same day (ADR 0021). Each decision below is reversible, and each says what would bring it back to the owner.
- **Accepts [ADR 0006](0006-desktop-auth.md) with its option A**, and **amends [ADR 0008](0008-updates-and-signing.md)**: the download path (D3-a), and its signing facts as they stood on 10 Dec 2026.
- **Amends [ADR 0004](0004-local-database.md)**: its at-rest analysis (D4).
- **Amends [ADR 0009](0009-infrastructure-and-budget.md)**: its "Measured, not assumed" (D7). With no deployment that is not production, it is met before release by the local harness's figures, if the owner accepts them, or by a short run against production after D8, as the owner chooses.
- **Corrects [ADR 0007](0007-riot-server-only.md)**: where Riot's key lives (its first Decision bullet; Corrections, below).

## Context

The owner's message of 9 Dec 2026 asked for every open decision to be gathered in one register, with a recommendation, its reasons and consequences, and whether it truly needs the owner. It added: "Where decisions are routine, reversible engineering matters within the approved project scope, resolve them independently rather than waiting for me."

The register is `docs/2.0/DECISION_REGISTER.md`. It applies nine criteria. A decision stays with the owner when it spends money or starts a billable service; needs the owner's accounts, identity or secrets; touches production; is security-sensitive production configuration or lowers agreed security; changes scope, restores something retired or leaves out existing functionality; cannot be undone; needs Riot, or a Riot policy question; is the privacy notice's wording; or changes the owner's standing rules or who may merge what. This record holds the decisions that meet none of them.

Each was researched against the repository and against vendors' current documentation, read on 10 Dec 2026, and then challenged by an independent reviewer. The reviewers' corrections are part of each decision.

## Decisions

### D1: the desktop session lasts 24 hours from sign-in, absolute, as on the web

ADR 0006's option A, which its own text says "needs no approval and is what the app does unless the owner chooses otherwise". The web's sessions last 24 hours from sign-in, and activity does not extend them. Options B and C would bring back a form of "Remember this device", which the handover lists as rejected (`docs/UNIIVERSE_TECHNICAL_HANDOVER.md`, "Abandoned / rejected — do not propose again"). They would also make the privacy notice's 24-hour sentence untrue on the desktop.

- Offline reading lasts until 24 hours after that device's sign-in. After that the copy stays on disk, hidden, until the member signs in again, or until a later start deletes it (D4, addition 6).
- Phase 12 keeps queued changes across an expiry and sends them after the same member signs in again. What happens to a queue when a different member signs in is settled in phase 12.
- ADR 0006's mechanism is accepted with it. Its security review, with several reviewers, still comes before any of it reaches production, and its server side reaches production only through decision D8.
- **Back to the owner** if they want longer sessions. That takes a new record and phase 8 work (a desktop rule in the session check, and a devices list on both clients, so the website changes too), but no data migration.

### D4: additions to the copy's protection at rest; option B awaits the owner's acknowledgement

ADR 0004 rests the copy's protection on the member's Windows account and on device encryption, with no encryption inside the app, and put that to the owner for acknowledgement. The owner's directive asks for "appropriate protections for locally stored private information, including account separation, sign-out behaviour and permission changes", and for protection against insecure local storage; it does not ask for encryption inside the app. This decision keeps ADR 0004's design and adds to it, so it removes no protection. Option B itself stays the owner's to acknowledge (below).

**What is at rest.** Under `%LOCALAPPDATA%\app.uniiverse.desktop`: the copy (PGlite in the web view's origin-private file system), the queue of unsent changes (phase 12), WebView2's other storage (its history of the app's pages, local storage, cache and crash reports), and the image cache (art, and members' pictures for the session). Neither the app nor WebView2 encrypts them. The token is in Credential Manager, on that PC only.

**How each threat stands:**

| Threat | Without device encryption | With device encryption | What encryption inside the app (D) would add |
|---|---|---|---|
| A lost or stolen PC, its disk read offline | Readable: file permissions do not apply offline. A drive encrypted with its key in the clear (on Home or Pro, until an administrator signs in with a Microsoft account) counts as unencrypted | Unreadable without a Windows sign-in or the recovery key. TPM-only protection, the default, "doesn't offer a high level of data protection" (Microsoft): on some PCs a bypass "can be done for a reasonable cost". A start-up PIN (BitLocker on Pro) with hibernation instead of sleep closes most of that; hibernation alone does not | Protection to the strength of the Windows password |
| Someone using the member's Windows account | Sees what the app shows, and can read the files | The same | Nothing: the key opens for that account. Only a secret typed at each start (E) helps |
| Another account on the same PC | A standard account cannot open the member's profile; an administrator can | The same | Stops an administrator who only copies files |
| A program running as the member | Reads everything, the token included | The same | Nothing: it can ask for the key as the app does |
| Copies of the profile (a disk image, a migrated profile) | Unencrypted | Unencrypted, if made from a running Windows | Copies stay encrypted, to the strength of the password |
| What deleted files leave on the disk | Recoverable until overwritten | Encrypted with the drive | Unreadable once the key is deleted |

**Decided under the delegation, and kept under every option:**
1. **Encryption first.** Members are told how to check that device encryption or BitLocker is on, and to turn it on before the app's first sync on that PC: in the install instructions, and in the app before that sync. Turned on before the first sync, either one encrypts everything the app writes, even if it encrypts only the drive's used space. Device encryption, the only option on Windows Home, is an on/off switch with no choice of how much to encrypt; BitLocker (Pro and above) asks, and a member who turns it on after the app has synced chooses the whole drive. A member who turned encryption on after a sync is told how to wipe the drive's free space (`manage-bde -w C:`, as an administrator; Microsoft's BitLocker configuration page).
2. **Autofill off:** WebView2's `generalAutofillEnabled` is false (a configuration setting).
3. **Scope.** `players.notes` leaves the copy in phase 8: the website keeps it from other members (`src/app/(app)/players/page.tsx`), and the prototype's catalogue would send it to them; no copy exists yet. In phase 9 the catalogue sends `users.username` only to its own account and to administrators, as the website shows it (`src/server/repositories/profile.ts:10-12`); today it sends it to every member who may open the profile (`src/sync/catalogue.ts`). The other open scope questions (`docs/2.0/SYNC.md` §14) stay with the sync's security review.
4. **Sign-out**, in this order: (a) pending changes are sent, or the member is told what would be lost and chooses (ADR 0004); (b) the server session ends and the token is deleted; (c) the copy's folder is deleted and WebView2's profile data cleared, with a completion signal; (d) the image cache's private folders are emptied. Tauri 2.13's `clear_all_browsing_data` only starts WebView2's `ClearBrowsingDataAll`: it returns before the data is gone, and wry discards the completion result (tauri 2.13.0 `src/webview/mod.rs:2533-2560`; wry 0.58.2 `src/webview2/mod.rs:1939-1951`). So phase 8 calls WebView2's own clearing through `with_webview` and waits for its completion handler, or checks afterwards. Microsoft documents this clearing for sign-out; it covers the profile's cookies, storage, cache, history and autofill, not crash dumps or browser-wide files.
5. **Permission changes and erasures.** When a member's scope narrows, `enforceScope` (`src/sync/apply.ts`) removes the rows it no longer covers at the next answered pull (`docs/2.0/SYNC.md` §3); an erasure's deletes and rewrites arrive through the same pulls (§10). SQL leaves their values in PGlite's files: in a run on Linux with PGlite 0.6.1 (neither OPFS nor Windows), deleted and nulled values stayed in the table, index and write-ahead log files, and in the write-ahead log even after `VACUUM FULL`. So phase 9 compacts or rebuilds the copy after a narrowing and after a pull that carries an erasure (the server marks those entries), so that no removed value stays recoverable in its files, with tests that plant a value, narrow the scope or erase the person, and find the value gone from the files. A disabled or deleted account loses the copy at the device's next contact with the server. Today the server cannot say so: deactivation and deletion leave no session row, and the device gets the same 401 as for an expired session (`src/server/desktop/action-call.ts:166, 187`), so phase 8 adds an answer that tells them apart. An expired session only hides the copy (D1). So does a session the server ends early while the account stays active (a password change or reset, or signing the member out everywhere; ADR 0006, "Ending a session"): only disabling or deleting the account deletes a lost PC's copy, and only if that PC contacts the server again.
6. **Long-hidden copies.** A copy hidden longer than the server keeps its change log is deleted at the next start of the app, before anything is shown: by then it would usually need a fresh snapshot anyway. Nothing sets that retention today (`pruneLog`, `src/server/sync/pull.ts:233`, has no caller outside tests). Phase 9 sets it with log pruning, longer than any device is expected to stay offline (`docs/2.0/SYNC.md` §14), and builds this addition; the app records when each copy was last used. Only a start does this: a PC where the app is never opened again keeps its copy, with data that later erasures never reached.
7. **Uninstall** deletes the app's data and its saved sign-in; an update never does (phase 16). Tauri 2.13's NSIS uninstaller deletes the data folder only when its "Delete the application data" box is ticked, and never touches Credential Manager. The updater always runs the new installer with `/UPDATE`, and with it the new installer never runs the old uninstaller (tauri-cli 2.13.0's NSIS template; tauri-plugin-updater 2.14.1). A newer installer run by hand does run the old uninstaller first by default, which phase 16 must not treat as an uninstall. On the Store route MSIX runs no code of the app's at uninstall (`desktop6:UninstallAction` is for packaged games only; Microsoft's documentation, read 11 Dec 2026): the token stays in Credential Manager until D1's 24-hour expiry makes it useless, and Windows deletes the app's folder only if D2's packaging check finds it redirected into the package's own data. A7's and D2's install checks report what is left behind.
8. **A Windows test** signs a synthetic member in and out, and checks that the copy's folder is gone, that the image cache's private and trash folders are empty (sign-out moves members' pictures into trash before deleting them), and that none of the member's text remains in the app's folder, apart from what sign-out leaves: WebView2's browser-wide files in `EBWebView`, its crash dumps, `instance.lock`, `window-state.json` and the public image cache.

Phase 8 builds additions 1, 2, 4 and 8, the notes of 3 and the disabled account's deletion of 5; phase 9 the usernames of 3, the compaction or rebuild of 5, and 6; phase 16 builds 7. Each comes with its tests and its phase's security review. A narrowing, a disabled account and a long-hidden copy reach only the copy: only sign-out also clears WebView2's profile data and the members' pictures (another member's sign-in empties the pictures too), and the queue follows phase 12's rule.

The privacy paragraph (Q1a) states the remaining limits: the copy is readable to anyone using the member's Windows account, to the PC's administrators and to programs running as the member; protection against theft depends on the PC's device encryption, and even then a PC taken while asleep or locked rests on its lock screen, and TPM-only protection can be bypassed on some hardware; a PC that never connects again keeps what it had; deleted files may stay recoverable on the disk until overwritten; and sign-out leaves the files addition 8 lists, while Windows' restore points and backups may keep earlier states.

**Crash reports.** When a WebView2 process crashes, it writes a minidump on the PC and, by default, sends it to Microsoft as Windows' consent allows (Microsoft's `ICoreWebView2EnvironmentOptions3`, read 10 Dec 2026). `IsCustomCrashReportingEnabled` stops the sending, not the writing. Tauri 2.13 does not set it, but `with_environment` can give the window an environment the app creates, which can set it; that environment then has to carry wry's default browser arguments itself, the SmartScreen flag among them. This is read from the source, not tried on Windows. Phase 8 decides whether to set it, tests it on Windows, and records why.

**Not chosen:**
- D (encryption inside the app): an estimated 3–5 weeks, for protection that device encryption gives free in the main case, with the risks of a custom layer under a pinned PGlite;
- E (a PIN at each start): D's cost, plus a step at every start;
- C (Windows' file encryption, EFS, on the app's folder): Pro and above only, untested with WebView2, and an administrator's password reset makes the folder unreadable;
- F (no copy on an unprotected PC): it would leave out offline use on those PCs, and no documented check reads a drive's state without administrator rights.

**The owner's part.** Option B needs the owner's acknowledgement: approving Q1a, which states what B leaves on a PC, gives it. For more protection the owner replies "D4: D" or "D4: E", best before phase 8 closes, at the latest before any member installs: whatever is written before encryption can stay recoverable on the disk. The additions are built meanwhile, and D and E keep them. D adds scope, and E adds a step for members at every start.

### D3-a: the app downloads an update through a fresh redirect from its own server

As ADR 0008 is written, the updater would send the member's session token to GitHub's file host, because Tauri's updater sends its headers with the download as well as with the check. Instead:
- the update answer's download address is a UNIIVERSE path, which checks the session and then redirects to a fresh GitHub address;
- the shell sends the token only to the UNIIVERSE server's exact `https` origin;
- the HTTP client drops the token on a redirect to another host (reqwest 0.13);
- a streamed answer in place of the redirect is treated as a failure, answers are never cached, and a pending update is cleared at sign-out.

This replaces ADR 0008's "check again before downloading", which was never built. It is built in phase 16, with tests that the token never leaves the server's origin. **Back to the owner** only through decision D3: under the Store route, none of this is used.

### A5-a: test keys and what the repository holds

- Tests and CI use only throwaway keys: the committed fixtures, and a fresh key made in each Windows job, never stored. No installer is kept as an artifact.
- The release configuration commits only the public key, with `requireSignedVersion`. A test checks that the key decodes and is not a fixture key.
- The release workflow verifies its own signature before publishing.
- The release scan also matches the base64 form of a key file.
- On the runner, the local update server uses `https` with a throwaway certificate, trusted only on that disposable machine and never on a member's PC, because the release build refuses an `http` update server.

**Back to the owner:** never. The real key is theirs (A5).

### D7: a local production-build harness, not a Vercel preview

The website's production build runs with accounts required, against its own PostgreSQL, on synthetic data at production scale and at five times it. It runs in the dev container, and on demand as steps in the Windows job, with the real app on WebView2. The server will set a minimum pull interval (phase 9), so production can slow every desktop without an update.

- It costs nothing, needs no account, touches nothing in production and changes no rule.
- Previews with a second Supabase project, or a second Vercel project, would draw on production's Vercel allowance, which ran out on 8 Nov 2026. A paused Hobby team does not resume on its own. Previews would also need an exception to `CLAUDE.md` §9.
- Local CPU only estimates Vercel's. So after D8, one device (the owner's) runs against production for a few days of usage readings before members get the build.
- **Not delegated:** three agreed tests change. Phase 9's measurement was to be "deployed with D7", and phase 13's sign-in on the owner's PC and phase 16's update on real hardware move to phase 18, after D8. The owner accepts those changes before the release candidate goes to anyone (release checklist item 1). The owner also chooses how release checklist item 8 is met: by accepting the local harness's figures, or by a short measuring run against production after D8, listed in D8's request.
- **Back to the owner** if they want previews.

### Q2: a signed-out desktop shows the sign-in only

Its links to the team page open the website's `/public` in the system browser. Phase 8 points `/` at the sign-in, and gives the signed-out privacy page the build's installation name, so that the owner's wording never shows the fallback name "Team Hub". **Back to the owner** if they want the public page inside the app, which would need a new server read without a session, in production.

### Q3: the web-only entries, and a jump list for the installed app's shortcuts

These nine are web-only by nature, each recorded with its reason:
- `/setup`;
- `/recover`, where the desktop's sign-in links to the website's page;
- Install App, and the installed web app;
- field metrics and `/api/vitals`;
- the old-address redirects;
- `/api/global-builds`, `/api/health` and `/api/jobs/[job]`.

Web-only rows are not gap rows. The installed web app's four shortcuts (My Profile, Team, Champions, Resources) are a feature members can see. The desktop gets them as a taskbar jump list in phase 11: a new native power, with its own permission, test and record. While the app runs, a jump-list entry starts it a second time, and the one-instance lock of ADR 0016 (`docs/2.0/decisions/0016-window-and-shell.md`, on branch `2.0/phase-7-window-shell`) turns that into bringing the window forward, passing nothing on. So the jump list's record also amends ADR 0016: a second launch may hand the running app one of the four pages, and nothing else. If that cannot be done safely, the jump list is dropped. **Back to the owner** if the jump list is ever dropped: that would be an omission for them to accept.

### Q4: the desktop's name is UNIIVERSE, made a build setting

The name, the publisher and the descriptions become build settings in phase 16, so that no file hard-codes them, as the white-label rule asks. Inside the window, Branding shows its names as on the web. On a signed installer, Windows shows the certificate's legal name as the publisher. That name is never committed: the publisher setting stays "UNIIVERSE" in this repository, and members get the exact name privately, with the download (the register's D2.1). **Back to the owner** if they want another name, or if D2 is the Store and the Store already holds the name (every Store app needs a unique name), before the first install anyone keeps, because the installer keys the install folder and the uninstall entry by name.

### Q5: the window's minimum size is 768 × 520

Below the one-screen layout's threshold, pages use their flowing layouts. The size fits a 1920 × 1080 screen at 150%. Half-screen snapping at 125% is borderline, and is measured on real hardware. Lowering the one-screen threshold would be a web change, and would come to the owner.

### INFO: the server sends its facts; only the image host may be read from Vercel

The server sends its time zone and default platform to the desktop with the session. If neither an old log nor the owner's note shows production's image address, the desktop ships with Data Dragon's default. No check is run against production just to read one header. If `DDRAGON_BASE_URL` names a host other than Data Dragon's, the desktop is built with that host too, and the image scheme's recorded reach (the register's AW6) is widened to it. The privacy notice's drafts (the register's Q1b and Q1a) then name it beside Riot's image servers: beside, not instead, because some modules name Data Dragon's address directly, and `next.config.ts` keeps it in the page policy. `NEXT_PUBLIC_UNIIVERSE_TIME_ZONE` is listed as optional in `.env.example` and in `docs/DEPLOYMENT.md`'s table (on `2.0/phase-7-settings`). `DDRAGON_BASE_URL` will be added to both, and the release scan is run again afterwards. **Back to the owner** if `DDRAGON_BASE_URL` names another host: the privacy wording that names it is theirs (the register's Q1b and Q1a).

### AW2: text that names server variables leaves the desktop

Each module whose text names a server variable (for example, "update RIOT_API_KEY") leaves the desktop's bundle in its owning phase. Where one cannot, it gets desktop-only wording, recorded as an adaptation. **Back to the owner** if one must stay past phase 14.

### AW3: the order of a minimum-version raise

`RELEASING.md` gets the rule in phase 16: raise the minimum only after a release at or above it is published and offered. The gate already lets an outdated desktop reach the update and sign-in endpoints. **Not delegated:** each raise is a production deployment, and the first minimum is approved with D8.

### AW4: an export saved without a download panel says where it went

The admin's erasure-records export saves to Downloads on Windows, and the desktop's notice says so. A "Show in folder" command follows only if acceptance shows a need. **Back to the owner** only if the desktop could not offer the export at all: that would leave out existing functionality.

### AW5: rebuilds and resyncs are measured against the free quotas

They are measured in phases 9 and 13 against Supabase's egress (5 GB a month, with no further grace period after October's overage) and Vercel's Active CPU (4 CPU-hours in 30 days). Resyncs happen only when a schema change needs one, and are spread over hours or days. **Back to the owner** if the measurements show that a paid plan would be needed.

### D9: the fallbacks ship until the owner answers, and A is built switched off

Until the owner answers D9, the desktop shows the fallbacks (option C). Phase 7 builds option A switched off, and its image work has done so (step 7q on `2.0/phase-7-images`: tested locally on Linux; nothing of it has run on Windows). The image cache knows the website's 15 CommunityDragon files. Once switched on, it fetches them from raw.communitydragon.org without cookies or credentials, accepts SVG for the ten crests, keeps them with the 7-day refetch it already applies to unversioned images, and answers them with Access-Control-Allow-Origin for the app's own origin, because the role icons load with crossOrigin as CSS masks. Until then their size cap is zero: nothing is fetched or kept, and no answer carries that header. If the owner chooses A, the cap becomes 64 KiB a file. That change also needs:
- its own security review (`CLAUDE.md` §8), since it accepts SVG from a third party;
- a check on Windows that the role icons show: WebKitGTK cannot check that header, because wry does not make custom schemes CORS-enabled there;
- the image scheme's recorded reach (the register's AW6) widened to those 15 files.

**The choice itself is the owner's** (a Riot policy question).

### Free checks on the Windows runner

A design of 10 Dec 2026 found both feasible on GitHub's `windows-2025` runner, with no secret, real certificate or paid service, but only as corrected: its challenge found 23 problems, 4 of them blockers. Both will run only when the Desktop workflow is started by hand with the input `package_checks` set to true (default false), never on pull requests. That is within the owner's D5 approval, so they are being implemented; neither has run yet:
- **D2's packaging check:** the app is packaged as MSIX with a throwaway certificate, trusted only on the disposable runner, then installed and run. It tests WebView2, the data folders and Credential Manager inside a package, before the owner chooses between the Store and a signed installer.
- **A7's install check:** the app is installed and run as a newly created standard user, with Defender scanning: the runner image's exclusions of `C:\` and `D:\` removed; real-time protection, behaviour monitoring, and download and script scanning turned back on; and Defender in normal, not passive, mode. Once Defender is on, it must also catch the standard antivirus test file (EICAR). If the runner will not turn Defender on, it skips its Defender checks, says why, and still runs the install checks.

*Note, 11 Dec 2026, after phase 7's exit check (the decision above is unchanged):* both checks have since run by hand on the runner and passed, in run 48732136431 at `9771cde` and in phase 7's exit check, run 48780772937 at `eb0693c`: D2's 12 checks passed, with D2.7 skipped by design, and A7's 12 of 12, with Defender in normal mode, real-time protection on, no exclusions and the test file caught. Neither needed a paid runner or a real certificate. What they found, what uninstalling leaves included, is in `TESTING.md` §2 and `PLAN.md` §8 (phase 16).

**Back to the owner** if either needs a paid runner or a real certificate.

### No Vercel deployment for the 2.0 branches

A build that the ignore step cancels still counts as a full deployment, against Hobby's 100 a day, and it takes the single build slot that production shares (Vercel's project settings documentation, read 10 Dec 2026). Every 2.0 push created one: lane commits carried "Canceled by Ignored Build Step". `vercel.json` now sets `git.deploymentEnabled` to false for `uniiverse-2.0` and `2.0/**` only. Vercel reads it from the pushed commit, so it takes effect on a branch only once that branch holds commit `ced1bdc`. Until then, that branch's pushes still count: lane commits pushed after it still carried that status. `main` is unchanged.

`src/server/ops/hosting-budget.test.ts` holds the setting, and fails without it. On GitHub, commit `ced1bdc` on a 2.0 branch got no Vercel status, where its parent got one. It reaches `uniiverse-2.0` with phase 7's merge, and `main` only with 2.0, with the owner's approval; it changes nothing there. **Back to the owner** if they ever want a 2.0 preview (D7).

### Corrections to the documents

Each was a factual error found while researching the register. All are fixed on this branch:
- `UNIIVERSE_AUTH_SECRET` keys the erasure records. It does not sign sessions, which are random tokens stored as hashes. `.env.example`, `docs/DEPLOYMENT.md` and System Health's label said otherwise. System Health's label now reads "Erasure records key", and reaches production only with an approved merge. Regression test: `src/server/auth/mode.test.ts`.
- Instant Rollback on Hobby reaches only the immediately previous production deployment, and after it new production deployments stay off the domain until another is promoted. `PRESERVATION.md`, `docs/HOSTING_USAGE.md` and the ignore script's comment said that any older commit could be put back this way.
- ADR 0004's at-rest analysis. A key kept in the member's own account "would protect against little" was too strong: it would protect a disk read offline, copies of the profile and files an administrator only copies, each to the strength of the Windows password. Its example, "shared Windows accounts", was wrong: such a key opens for anyone using the account. Device encryption protects the members' PCs, not "the owner's machines", and only once armed. And "a copy never outlives the session" holds for sign-out only: after an expiry the copy stays hidden until the next sign-in (ADR 0006), or until addition 6 above deletes it.
- `docs/2.0/SYNC.md` and `FEATURE_PARITY.md`'s sign-out row said sign-out empties the copy with SQL (`clearCopy`), which leaves old rows in PGlite's files. Both now say sign-out is to delete the copy's folder, built in phase 8; nothing deletes the copy at sign-out yet.
- The product-name migration is `0045`, not `0043` (`src/domain/branding.ts`) or `0044` (`docs/ARCHITECTURE.md`).
- ADR 0007's first Decision bullet says Riot's key "exists only in the server's environment, as today (`RIOT_API_KEY` on Vercel)". `docs/GLOBAL_BUILDS.md`, "For the owner", step 4, also puts it in the Actions environment `global-builds`, limited to `main`, as an environment secret for the builds collector, when the owner switches the global builds on (`docs/OWNER_ACTIONS.md`, item 14). So the key is server-side only: production's Vercel environment, and, only if the global builds are switched on, a protected GitHub Actions environment; never in a client, an installer, a bundle, the repository or a log. ADR 0007 now says so at the top.
- A ruleset covers branches or tags, not both, so protecting the baseline takes two (`PRESERVATION.md` §7). Each must also be set to Active: GitHub creates a ruleset Disabled, and a Disabled ruleset protects nothing (GitHub's rulesets documentation, read 10 Dec 2026). `PRESERVATION.md` §7, the register's A1 and the optional ruleset in its D6 now say so.
- `PRESERVATION.md` §3 said the owner's copy of the backup passphrase was last proven on 6 Nov 2026, citing a setup instruction. The last record is the owner's decryption of 4 Nov, before the private backup repository's passphrase was set on 6 Nov (`docs/BACKUPS.md`). `PRESERVATION.md` and the register's A2 now say so.
- `PLAN.md` §5's tables and `FEATURE_PARITY.md`'s open questions now point to the register. The register corrects their earlier errors: D1's recommendation, D6's fallback, A7's timing, what D3 and A5 block, and Q4's "new command".
- `docs/2.0/TESTING.md` §5 gave the Desktop workflow's outline, not the workflow as built. It now names the real path filters and the Windows runner (`windows-2025`).
- ADR 0008's facts, as they stood on 10 Dec 2026:
  - Microsoft's Artifact Signing has been generally available since January 2026;
  - organisations qualify in 12 regions, and individuals in the USA and Canada;
  - Store registration is free for individuals and companies;
  - a Store listing can have a private audience;
  - code-signing certificates now last at most 460 days;
  - an EV certificate no longer gives a SmartScreen advantage.

  The register's D2 entry gives the details and prices.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Wait for the owner on every open item | The owner asked for routine, reversible matters to be resolved without waiting. Each of these meets the register's test. |
| Put every item into one long list for the owner | It would hide the few decisions that need them (money, accounts, production, Riot, the privacy wording, their rules) among the many that do not. |
| A record for each decision | Most are a paragraph each and share one authority and date. One record keeps them together, and each still says what would bring it back to the owner. |

## Consequences

- The register's "Needs you" column is the owner's whole list for 2.0. `docs/OWNER_ACTIONS.md` stays the list for 1.0; its item 13 bears on A6, and its item 31 on D3 and A5. Everything else proceeds.
- A decision here changes only through a new record. A later answer from the owner always wins.
- The owner's acceptances that remain are in the register's "What I need from you": under "Start now", D7's three moved tests, phase 16's real-hardware checks moved to phase 18 on the Store route, and how release checklist item 8 is met; under "Later", AW1's two deviations. All but item 8 come under release checklist item 1.

## Evidence

- `docs/2.0/DECISION_REGISTER.md`, with its sources: vendor documentation and pricing pages, read on 10 Dec 2026, and the repository's own files, cited at each entry.
- The research and challenge runs behind the register: one researcher and one independent reviewer for each group of decisions.
- Commits `ced1bdc` (no Vercel deployment for 2.0 branches) and `64be691` (the corrections), each with its regression test.

## Review

| Review | Findings | Outcome |
|---|---|---|
| The register, 10 Dec 2026: five lenses (repository facts 15, vendor facts 13, completeness 17, constraints and security 17, owner steps 15), each finding checked by a skeptic | 77, 3 blockers | The first fix round settled 68 (13 as found, 55 as the skeptics corrected them), deferred 9 to the final pass and refuted none. Its consistency check raised 11 issues: 10 settled, 1 left to the A6 revision |
| The D4 entry: two lenses (faithful, security) | 24, 1 blocker | 1 refuted |
| The facts D4 needs: five questions | — | Each answer checked by a skeptic |
| The final pass, 11 Dec 2026: the deferred findings, with the A6 and D4 revisions (7 and 4 commits), then one independent check | 12 issues | 10 applied, 2 adapted, none left |

The blockers: D2 is needed by phase 16, not 13, and the Store's first submission waits for D8 at phase 18; A7 offered an unsigned self-built copy; the Store's consent and Riot-art policies are certification risks, with the signed installer as the fallback; and, in D4, what happens to a PC's data when its member loses access. Under ADR 0020, later reviews follow risk.
