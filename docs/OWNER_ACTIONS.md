# What only the owner can do

**The one checklist** (rewritten on 1 Dec 2026 for the completion phase, from a review of every open item in STATUS.md, this file, OWNER_CHECKLIST.md and the live GitHub settings). Everything not listed here is engineering work, done or tracked in STATUS.md. Each item says **what to do and where**, the **recommended** answer, what it **unlocks**, and what **done** looks like. Where you give no answer to an optional item, the recommendation stands.

Rough time: section A takes no time (a deadline you can let pass), section B about 25 minutes, section C about 20 minutes once, section D two numbers, section E short answers, section F about 15 minutes on your phone.

## A. A deadline

1. **The 23 Nov backup expires about 21 Dec 2026.** It is the last backup holding the six tables migration 0068 dropped on 24 Nov with your approval. **Recommended: let it expire (do nothing).** You approved dropping that data for data minimisation (docs/RIOT_COMPLIANCE.md row 5), and the weekly private backups (30 Nov: 50 tables restored and counted) remain the recovery path for everything live. Only if you want it kept: [uniiverse-backups → run 45163645224](https://github.com/AscendMCMXCIX/uniiverse-backups/actions/runs/45163645224) → Artifacts → `database-backup-45163645224`, stored encrypted and offline (docs/BACKUPS.md, "Open and check a backup"). *Done:* tell a session "let it expire" or "kept".

## B. Settings that make the site safe to leave alone (about 25 minutes)

2. **Make `CI gate` a required check.** [Settings → Rules → Protect Main](https://github.com/AscendMCMXCIX/UNIIVERSE/settings/rules/27873087) → "Require status checks to pass" → Add checks → **CI gate** (GitHub Actions). Leave "Require branches to be up to date" off. Under "Require a pull request before merging", set Allowed merge methods to **Merge** only. Save. *Unlocks:* GitHub itself refuses a merge with red CI, from any session, scheduled task or Dependabot PR. Today the ruleset is active but its list of required checks is empty. *Done:* a PR with a red gate shows "Merging is blocked".
3. **Failure emails.**
   - [GitHub → your Settings → Notifications](https://github.com/settings/notifications) → System → Actions: tick Email and "Only notify for failed workflows". Check whether the "Run failed: Data jobs" emails of 24–26 Nov arrived.
   - Vercel → Account Settings → Notifications: email for failed production deployments, and the usage notifications.
   - Supabase → Organization → Billing/Usage: the usage emails on.

   *Unlocks:* every scheduled failure reaches you. This is the alert path for an unattended site. *Done:* tell a session whether the 24–26 Nov emails arrived.
4. **A free outside uptime monitor.** Create an account with an uptime service (e.g. UptimeRobot or Better Stack). Add an HTTP(S) keyword monitor on production's address + `/api/health`, alerting when the body does **not** contain `"failingJobs":[]`, every 15 or 30 minutes (each check is a function call against Vercel's CPU allowance, so not every minute), alerts to email. No credential goes into the repository. *Unlocks:* the only alert that keeps working if GitHub's schedules stop. GitHub disables a public repository's scheduled workflows after 60 days without a commit, from about 29 Jan 2027 if no commit lands after 30 Nov. *Done:* the monitor shows "up"; tell a session.
5. **Private vulnerability reporting.** [Settings → Advanced Security](https://github.com/AscendMCMXCIX/UNIIVERSE/settings/security_analysis) → Private vulnerability reporting → Enable. Recommended in the same visit: Secret scanning → Validity checks → Enable (free, alerts only). *Unlocks:* the private route SECURITY.md already points reporters to. *Done:* the Security tab offers "Report a vulnerability".
6. **Actions permissions.** [Settings → Actions → General](https://github.com/AscendMCMXCIX/UNIIVERSE/settings/actions): Workflow permissions → **Read repository contents and packages permissions**; untick "Allow GitHub Actions to create and approve pull requests"; fork pull request workflows → **Require approval for all external contributors**. Save. *Unlocks:* defence in depth for a public repository that will hold a Riot key secret once the global builds start. These settings cannot be read from an engineering session. *Done:* tell a session.
7. **Vercel secrets: Production only.** Vercel → the project → Settings → Environment Variables. For each of `DATABASE_URL`, `CRON_SECRET`, `RIOT_API_KEY`, `UNIIVERSE_AUTH_SECRET`, `UNIIVERSE_ACCESS_PASSWORD` and `VERIFY_ACCOUNT_SECRET`: Edit → leave only **Production** ticked → Save. *Unlocks:* closes the one path by which a preview deployment could reach production's database. *Done:* filtering by Preview lists none of them.
8. **Branches.** [Settings → General → Pull Requests](https://github.com/AscendMCMXCIX/UNIIVERSE/settings): tick **Automatically delete head branches**. Then delete the ~382 merged branches; a merged PR's branch can be restored from its PR page. From a full clone: `git fetch --prune origin`, then `for b in $(git for-each-ref --format='%(refname:lstrip=3)' refs/remotes/origin | grep -vx -e HEAD -e main); do git merge-base --is-ancestor origin/$b origin/main && echo $b; done > merged.txt`, review the list, and `xargs -n 20 git push origin --delete < merged.txt`. Keep `research/draft-intelligence`, `clash-live`, `overhaul/plan`, `backup/r6-repair-wip` and the two `ios-sim/` branches. *Unlocks:* a branch list that stays clean by itself.

## C. Champions' global builds (every rank, the last three patches, with ARAM): in this order

Built, tested and **switched off**. Nothing reads from Riot for it until the last step below. Since 1 Dec 2026, at your request, the sample is of **public games of players of every rank on all 15 servers** (Iron IV to Challenger), the page counts **the last three patches together**, and **ARAM** (the standard Howling Abyss queue) is its own category beside Summoner's Rift and Arena (docs/GLOBAL_BUILDS.md, "The frame").

9. **The frame: every rank (your request of 1 Dec 2026; built).** Nothing to decide. It replaced the Diamond-and-above frame of 30 Nov. The frame is one constant, so a floor can come back if you ever want one.
10. **The counting option: (a) recommended (built), (b) or (c).** The job picks a random player on a ranked ladder and looks at a couple of their recent games.
    - **(a) Every player in a sampled game counts.** A game with several ranked players could have been found through any of them, so it counts that much more. A Ranked Solo/Duo game (ten ranked players) counts in full; a normal, ARAM or Arena game where the drawn player queued with unranked friends counts less, though those friends' choices are still in, at that lower weight. No extra Riot request, and about ten counted choices per game fetched, so most champions, ARAM and Arena reach the 100-game threshold for win rates.
    - **(b) Only the drawn player counts.** The cleanest meaning ("what ranked players choose"), but about ten times fewer counted choices for the same Riot budget: most champions would show "not enough games yet" and Arena would be nearly empty.
    - **(c) Each game counts once.** It needs the rank of every other player in each game: up to 9 more Riot requests per Rift game and 15 per Arena game, so about three times fewer games, and another use to describe to Riot.

    **Why (a):** about ten times the data within the Personal key's limits, no change to code or to the Riot description, and a lean towards Ranked Solo/Duo games at every rank. *Done:* reply a, b or c, or say nothing.
11. **Approve the privacy amendment.** Read the prepared row at [docs/PRIVACY.md, "Prepared, not active: global builds"](https://github.com/AscendMCMXCIX/UNIIVERSE/blob/main/docs/PRIVACY.md) and its services sentence. It describes anonymous counts from public Summoner's Rift, ARAM and Arena games of players of every rank on every region's ladders, members and their games left out, nothing identifying stored, sent or shown, kept for the last three patches. Reply "approved" or give edits. *Unlocks:* the privacy part of switching on. The row goes live with the enabling PR, not before.
12. **CommunityDragon for Arena's augment names.** Reply "CommunityDragon accepted for augment names". **Recommended:** yes, and **"and for the seven stat shards' names"** too, which closes OD7 so the shard names update themselves each patch. *Unlocks:* Arena augment names once collection runs (without it, Arena shows augment ids).
13. **Riot Developer Portal: paste the description once.** At [developer.riotgames.com](https://developer.riotgames.com), signed in with the account that owns production's key → Apps → UNIIVERSE:
    - Check that the type reads **Personal** and the status **Approved**.
    - Replace the description with the text in [docs/RIOT_COMPLIANCE.md, "Proposed description for the registration"](https://github.com/AscendMCMXCIX/UNIIVERSE/blob/main/docs/RIOT_COMPLIANCE.md). The blockquote there is the exact text to paste (2,976 characters since 1 Dec 2026: every rank, the last three patches, ARAM, the page named Champions, and no early-lane band or notes, which were removed; the same file lists which clauses to drop first if the field refuses its length). Save.
    - Optional, recommended: at [support-developer.riotgames.com](https://support-developer.riotgames.com) ask: *"Our Personal product UNIIVERSE (a private tool for one amateur team) would sample public matches of Ranked Solo/Duo players of every rank, once a day, and keep only anonymous aggregate counts of builds and runes per champion, shown to the team's signed-in members. No player identifier, name or match id is stored or shown. Is this permitted under a Personal key, or does it need a Production key?"* Wait for the answer before item 14.

    Never create another application and never move production to another key: Riot encrypts player ids per application, so every stored id would change. *Unlocks:* it also brings the registration up to date for what is live (Champions' reviewed ability ranges, and the removal of Compare's lane band and notes), RIOT_COMPLIANCE rows 1 and 4. *Done:* tell a session the date, that the type is Personal, and Riot's answer when it comes.
14. **Switch on (last).** Only after items 9–13, and Riot's answer if you asked:
    1. [Settings → Secrets → Actions](https://github.com/AscendMCMXCIX/UNIIVERSE/settings/secrets/actions) → New repository secret: `RIOT_API_KEY`, the **same** key as Vercel's production `RIOT_API_KEY`. The job checks that it is the app's own key.
    2. Tell a session **"go"**: that approves the job's daily schedule (CLAUDE.md §6) and the enabling PR. The session builds, validates, merges and deploys it: the code switch, the endpoints, the privacy row, System Health's panel and a perf-probe step for the builds' loader.
    3. After that deploy, on the same settings page → Variables → New repository variable: `GLOBAL_BUILDS_COLLECTION` = `on`.

    *Unlocks:* Champions' builds and runes from games of every rank in every region, over the last three patches, with ARAM. ARAM: Mayhem cannot be collected (Riot keeps its matches private); the page already says so, and nothing is asked of you. On the first run, the log's "ARAM N" count confirms that Riot's match lists include ARAM games (Riot does not document it).

## D. One reading (two numbers)

15. **Vercel usage.** Vercel → your account scope → Usage, filtered to the project, last 30 days: **Fluid Active CPU** per day for the last 7 days (seconds), and **Fluid Provisioned Memory** (GB-hours). Send the numbers to a session. *Unlocks:* confirms or lowers the limit of about 6 deploys a day (CLAUDE.md §4), and separates cold starts from server work in Team Overview's desktop first byte (STATUS.md, record 3). You no longer need to confirm Fluid compute: `maxDuration = 300` deploys only with it, so it is on.

## E. Short answers (optional; the recommendation stands without a reply)

16. **Team Overview's band above the header at 1920 and 2560 (OD13):** **keep** the approved design (recommended), or cap it at 3rem.
17. **The iOS Simulator workflow (OD11):** **leave dormant** on its two branches (recommended), or add it to `main`.
18. **18 Nov's `rank-schedule-off` (OD2):** Admin Mode → Audit Logs → Data & jobs, 18 Nov about 09:00 UTC. Reply "mine" or "not mine". If not yours, reset that account's password.
19. **Supabase's Data API (new):** switch it off at [supabase.com/dashboard](https://supabase.com/dashboard) → the project → Integrations → Data API → turn off "Enable Data API" (older dashboards: Project Settings → API). **Recommended: yes.** The app never uses it: `access-audit` on 30 Nov found no call from the `anon` or `authenticated` roles since statistics began on 13 Oct, and 6 by `service_role` (Supabase's own dashboard). It removes a public surface for free and turns back on with one click. *Done:* tell a session; its next access-audit and Production check confirm nothing changed.
20. **The setup key's length:** only if Admin Mode → System Health → Environment shows "Session signing secret" set, replace `UNIIVERSE_ACCESS_PASSWORD` in Vercel (Production) with 32+ random characters from your password manager. The next deploy carries it.
21. **Three accepted security trade-offs:** reply "accepted" (recommended); each is revisited when its code is next touched (STATUS.md, "Needs the owner" 6). Optionally untick Wikis in Settings → Features (unused).
22. **A cleanup migration: answered 1 Dec 2026** ("Dormant empty tables: approved for removal, provided a verified backup exists and there are no active dependencies"). Migration `0074` drops the three empty `high_elo_*` tables of the retired Master+ design (the 30 Nov backup holds them, with 0 rows; nothing depends on them), and keeps any that holds a row or has something depending on it (reported by Data jobs `db-usage`) instead of failing. `account_match_prep` is not empty (it holds Matchup Intel's evidence rows), so the approval does not cover it: it stays until you decide on it separately.
23. **Edit histories:** delete the earlier revisions of [issue #251](https://github.com/AscendMCMXCIX/UNIIVERSE/issues/251)'s body and first comment and of [PR #254](https://github.com/AscendMCMXCIX/UNIIVERSE/pull/254)'s description ("edited" → each older revision → "Delete revision from history"). They hold match ids from before the 16 Nov clean-up.
24. **Three one-screen layout choices (veto only):** Profile Overview's 2×2 from 1280px (what makes it fit at 1366×768), All Champions' preview order leading to the band, and Previews' scaled device mock-up. Reply "accept" (recommended) or name the one to revert.
25. **Matchup Intel's reviewed notes: no longer asked.** The notes, the early-lane band and Admin's Matchup notes page were removed on 1 Dec 2026 at your request; the stored notes stay, read by no page.
26. **The live privacy rows of 27 and 30 Nov:** read production's `/privacy` once and reply "fine" or give edits.
27. **Ability ranges:** nothing unless one looks wrong in use; then name the champion and ability.

## F. Once, on your own devices (about 15 minutes)

28. **docs/OWNER_CHECKLIST.md**, after this phase's last deploy: lines 1–12 on your iPhone (Safari, then the installed app), lines 13–17 in Admin Mode. Report any line that is not as described, with the page and a screenshot. *Unlocks:* "verified on real devices" for desktop, mobile and the installed app, and Admin's own screens verified on production (OD10, OD12), which no engineering session can do.

## No longer asked (done or obsolete, so nobody asks again)

- **#212 (Meta & Trends' leftovers):** done another way, by #337 and migration 0068 (24 Nov, with your approval).
- **`VERIFY_ACCOUNT_SECRET`:** set; the Production check signs in with it.
- **Confirm Fluid compute:** answered by the deployed code (item 15).
- **OD21, erasures and the activity log:** `erasure-reconcile-count` ran on 30 Nov (Data jobs 46504668573): 0 erasure records, nothing to reconcile, so no decision is needed until an erasure exists.
- **The one-row lane-opponent repair:** run by an engineering session after its count, as docs/DATA_PIPELINES.md allows (Data jobs 46521831775: 1 changed; data-audit now reads 0 disagreements).
- **The 60-day schedule rule's workflow fix:** not recommended (it would widen a workflow token). Item 4's monitor and the monthly Dependabot merge cover it.
- **#308's 45-minute WebKit limit, the "production runs main" workflow, the Master+ switch-on steps, Matchup Intel's old curation questions, the multikill fairness decision, Played Together's held fold:** obsolete, superseded or already in the recommended state (STATUS.md, "Completion phase").
- **The stale scheduled task of 1 Dec 2026** (the archived session's pre-Release 19 ranked-year prompt): disabled on 30 Nov; the 5 Jan 2027 check covers the transition.

## Not yours (recorded so nobody waits on you)

- **Scheduled checks of the coordinating session:**
  - 7 Dec 2026: the Monday perf probe (All Champions' preview timings, Leaderboards without the comparison statement), Team's field figures;
  - 28 Dec 2026: the multikill audit run that measures the role averages again (the new score's rates, their drift and the order under anonymous labels);
  - 5 Jan 2027: the ranked-year transition on production.
- **Engineering's dated work:**
  - setting 2027's ranked start date when Riot publishes it (a one-line change);
  - adding 2028's ranked year before about December 2027 (System Health raises a notice when a patch has none);
  - moving the workflows and the build to Node.js 24 before Node 22's end of life (30 Apr 2027).
