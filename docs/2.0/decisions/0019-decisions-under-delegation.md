# ADR 0019: decisions taken under the owner's delegation of 9 Dec 2026

- **Status:** Accepted, 10 Dec 2026, under the owner's delegation. Each decision below is reversible, and each says what would bring it back to the owner.
- **Accepts [ADR 0006](0006-desktop-auth.md) with its option A**, and **amends [ADR 0008](0008-updates-and-signing.md)**: the download path (D3-a), and its signing facts as they stood on 10 Dec 2026.
<!-- D4-STATUS -->

## Context

The owner's message of 9 Dec 2026 asked for every open decision to be gathered in one register, with a recommendation, its reasons and consequences, and whether it truly needs the owner. It added: "Where decisions are routine, reversible engineering matters within the approved project scope, resolve them independently rather than waiting for me."

The register is `docs/2.0/DECISION_REGISTER.md`. It applies nine criteria. A decision stays with the owner when it spends money or starts a billable service; needs the owner's accounts, identity or secrets; touches production; is security-sensitive production configuration or lowers agreed security; changes scope or restores something retired; cannot be undone; needs Riot; is the privacy notice's wording; or changes the owner's standing rules. This record holds the decisions that meet none of them.

Each was researched against the repository and against vendors' current documentation, read on 10 Dec 2026, and then challenged by an independent reviewer. The reviewers' corrections are part of each decision.

## Decisions

### D1: the desktop session lasts 24 hours from sign-in, absolute, as on the web

ADR 0006's option A, which its own text says "needs no approval and is what the app does unless the owner chooses otherwise". The web's sessions last 24 hours from sign-in, and activity does not extend them. Options B and C would bring back a form of "Remember this device", which the handover lists as rejected (`docs/UNIIVERSE_TECHNICAL_HANDOVER.md`, "Abandoned / rejected — do not propose again"). They would also make the privacy notice's 24-hour sentence untrue on the desktop.

- Offline reading lasts until 24 hours after that device's sign-in. After that the copy stays on disk, hidden, until the member signs in again.
- Phase 12 keeps queued changes across an expiry and sends them after the same member signs in again. What happens to a queue when a different member signs in is settled in phase 12.
- ADR 0006's mechanism is accepted with it. Its security review, with several reviewers, still comes before any of it reaches production, and its server side reaches production only through decision D8.
- **Back to the owner** if they want longer sessions. That takes a new record and phase 8 work (a desktop rule in the session check, and a devices list), but no data migration.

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
- **Not delegated:** three agreed tests change. Phase 9's measurement was to be "deployed with D7", and phase 13's sign-in on the owner's PC and phase 16's update on real hardware move to phase 18, after D8. The owner accepts those changes before the release candidate goes to anyone (release checklist item 1).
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

Web-only rows are not gap rows. The installed web app's four shortcuts (My Profile, Team, Champions, Resources) are a feature members can see. The desktop gets them as a taskbar jump list in phase 11: a new native power, with its own permission, test and record. **Back to the owner** if the jump list is ever dropped: that would be an omission for them to accept.

### Q4: the desktop's name is UNIIVERSE, made a build setting

The name, the publisher and the descriptions become build settings in phase 16, so that no file hard-codes them, as the white-label rule asks. Inside the window, Branding shows its names as on the web. On a signed installer, Windows shows the certificate's legal name as the publisher. **Back to the owner** if they want another name, before the first install anyone keeps, because the installer keys the install folder and the uninstall entry by name.

### Q5: the window's minimum size is 768 × 520

Below the one-screen layout's threshold, pages use their flowing layouts. The size fits a 1920 × 1080 screen at 150%. Half-screen snapping at 125% is borderline, and is measured on real hardware. Lowering the one-screen threshold would be a web change, and would come to the owner.

### INFO: the server sends its facts; nothing is read from Vercel

The server sends its time zone and default platform to the desktop with the session. If no old log shows production's image address, the desktop ships with Data Dragon's default. No check is run against production just to read one header. The two optional variables are documented, and the release scan is run again afterwards.

### AW2: text that names server variables leaves the desktop

Each module whose text names a server variable (for example, "update RIOT_API_KEY") leaves the desktop's bundle in its owning phase. Where one cannot, it gets desktop-only wording, recorded as an adaptation. **Back to the owner** if one must stay past phase 14.

### AW3: the order of a minimum-version raise

`RELEASING.md` gets the rule in phase 16: raise the minimum only after a release at or above it is published and offered. The gate already lets an outdated desktop reach the update and sign-in endpoints. **Not delegated:** each raise is a production deployment, and the first minimum is approved with D8.

### AW4: an export saved without a download panel says where it went

The admin's erasure-records export saves to Downloads on Windows, and the desktop's notice says so. A "Show in folder" command follows only if acceptance shows a need.

### AW5: rebuilds and resyncs are measured against the free quotas

They are measured in phases 9 and 13 against Supabase's egress (5 GB a month, with no further grace period after October's overage) and Vercel's Active CPU (4 CPU-hours in 30 days). Resyncs happen only when a schema change needs one, and are spread over hours or days. **Back to the owner** if the measurements show that a paid plan would be needed.

### D9: the fallbacks ship until the owner answers, and A is built switched off

Until the owner answers D9, the desktop shows the fallbacks (option C). Phase 7 builds option A switched off. The image cache already knows the website's 15 CommunityDragon files, and refuses them: their size cap is zero, so nothing is fetched or kept. If the owner chooses A, a small change lifts the refusal, with a cap of 64 KiB a file, and the files are fetched without cookies or credentials. **The choice itself is the owner's** (a Riot policy question).

### Free checks on the Windows runner

Both run under the approved Desktop workflow, with no secrets:
- **D2's packaging check:** the app is packaged as MSIX with a throwaway certificate, trusted only on the disposable runner, then installed and run. It tests WebView2, the data folders and Credential Manager inside a package, before the owner chooses between the Store and a signed installer.
- **A7's install check:** the app is installed and run as a newly created standard user, with Defender's real-time protection turned on.

**Back to the owner** if either needs a paid runner or a real certificate.

### No Vercel deployment for the 2.0 branches

A build that the ignore step cancels still counts as a full deployment, against Hobby's 100 a day, and it takes the single build slot that production shares (Vercel's project settings documentation, read 10 Dec 2026). Every 2.0 push created one: lane commits carried "Canceled by Ignored Build Step". `vercel.json` now sets `git.deploymentEnabled` to false for `uniiverse-2.0` and `2.0/**` only. `main`, and every branch that has not taken this commit, are unchanged.

`src/server/ops/hosting-budget.test.ts` holds the setting, and fails without it. On GitHub, commit `ced1bdc` on a 2.0 branch got no Vercel status, where its parent got one. It reaches `main` only with 2.0, with the owner's approval, and it changes nothing there. **Back to the owner** if they ever want a 2.0 preview (D7).

### Corrections to the documents

Each was a factual error found while researching the register. All are fixed on this branch:
- `UNIIVERSE_AUTH_SECRET` keys the erasure records. It does not sign sessions, which are random tokens stored as hashes. `.env.example`, `docs/DEPLOYMENT.md` and System Health's label said otherwise. System Health's label now reads "Erasure records key", and reaches production only with an approved merge. Regression test: `src/server/auth/mode.test.ts`.
- Instant Rollback on Hobby reaches only the immediately previous production deployment, and after it new production deployments stay off the domain until another is promoted. `PRESERVATION.md`, `docs/HOSTING_USAGE.md` and the ignore script's comment said that any older commit could be put back this way.
- The product-name migration is `0045`, not `0043` (`src/domain/branding.ts`) or `0044` (`docs/ARCHITECTURE.md`).
- A ruleset covers branches or tags, not both, so protecting the baseline takes two (`PRESERVATION.md` §7).
- `PLAN.md` §5's tables and `FEATURE_PARITY.md`'s open questions now point to the register. The register corrects their earlier errors: D1's recommendation, D6's fallback, A7's timing, what D3 and A5 block, and Q4's "new command".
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

- The register's "Needs you" column is the owner's whole list. Everything else proceeds.
- A decision here changes only through a new record. A later answer from the owner always wins.
- The owner's acceptances that remain (D7's three moved tests, AW1, and checklist item 1) are listed in the register's "Later" section.

## Evidence

- `docs/2.0/DECISION_REGISTER.md`, with its sources: vendor documentation and pricing pages, read on 10 Dec 2026, and the repository's own files, cited at each entry.
- The research and challenge runs behind the register: one researcher and one independent reviewer for each group of decisions.
- Commits `ced1bdc` (no Vercel deployment for 2.0 branches) and `64be691` (the corrections), each with its regression test.

## Review

<!-- REVIEW -->
