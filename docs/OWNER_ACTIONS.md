# What only the owner can do

**The one checklist** (rewritten on 1 Dec 2026, after the owner's decisions of that day; given one priority order on 4 Dec 2026, when UNIIVERSE went into maintenance mode: STATUS.md, "Maintenance mode"). Everything not listed here is engineering work, done or tracked in STATUS.md. Each open item says **what to do and where**, with the exact link, the **recommended** answer and what **done** looks like. Where you give no answer to an optional item, the recommendation stands. The item numbers are the same as before, so older references still point at the right item; settled items are listed at the end.

**Why these need you:** an engineering session's GitHub access cannot change repository settings, rulesets, Actions permissions or vulnerability reporting, and cannot delete branches. This was tried on 1 Dec 2026, when you asked for everything a session can safely do itself, and GitHub refused each change. Vercel, Supabase, Riot's portal, your email and your devices are outside its reach.

**In priority order (4 Dec 2026).** Each line points at its item below, which has the exact steps. Items 22 and 27 need nothing from you.

| # | Priority | Item | Time | Where |
|---|---|---|---|---|
| 1 | Alerting | **4.** A free outside uptime monitor on `/api/health` | 10 min | UptimeRobot |
| 2 | Alerting | **3.** Failure emails from GitHub, Vercel and Supabase | 5 min | three settings pages |
| 3 | Protection | **2.** `CI gate` as a required check; merge method Merge only | 3 min | GitHub ruleset |
| 4 | Security | **6.** Actions permissions read-only; fork PRs need approval | 2 min | GitHub settings |
| 5 | Security | **7.** Vercel's secrets for Production only | 5 min | Vercel |
| 6 | Security | **5.** Private vulnerability reporting, secret-scanning validity checks | 2 min | GitHub settings |
| 7 | Security | **18.** Whose 18 Nov rank-schedule entry it is | 1 min | Admin → Audit Logs |
| 8 | Security | **20.** The setup key's length | 3 min | Admin → System Health, Vercel |
| 9 | Security | **21.** Accept scrypt's cost (one word) | — | a reply |
| 10 | 2027 | **29.** How the database stays under 500 MB (a, b or c) | — | a reply |
| 11 | 2027 | **30.** Keep GitHub's schedules alive (after item 4) | — | standing |
| 12 | 2027 | **31.** Keep GitHub Pro, or accept Free | — | a decision |
| 13 | Privacy | **26.** Review the live privacy rows of 27 and 30 Nov | 5 min | production `/privacy` |
| 14 | Privacy | **23.** Delete two edit histories that hold old match ids | 5 min | issue #251, PR #254 |
| 15 | Privacy | **19.** Confirm Supabase's Data API is off | 2 min | Supabase |
| 16 | Tidy | **8.** Auto-delete head branches; delete the 362 merged branches | 10 min | GitHub, a Git terminal |
| 17 | Budget | **15.** Two Vercel usage numbers | 3 min | Vercel → Usage |
| 18 | Devices | **28.** The 17-line device check | 15 min | iPhone, Admin Mode |
| 19 | Optional | **10 → 11 → 13 → 14.** Builds and runes, in order; never before Riot's written confirmation | 20 min + Riot's reply | replies, Riot's portal, GitHub |

## Your decisions of 1 Dec 2026: what was done

| You decided | Done |
|---|---|
| Always show doubles, triples, quadras and pentas on desktop; mobile compact; ranking fair across champions and roles | Built, then redesigned on 10 Dec 2026 (the owner's request): the 100-based score is gone. The Multikills board shows Double, Triple, Quadra, Penta and Total in full on every desktop window and a tablet, each multikill counted once and no kind weighted, with three ways to rank: **Performance** (the default: extra multikills per 100 games against other players on the same champions in the same roles; members never count in the comparison), **Total** and **Rate** (multikills per 100 games); each kind's heading sorts the board. A player with too little comparison data reads "Too little data" rather than a made-up figure. Phones keep two lines a player, the kinds in full words. No Peek, breakdown or ⓘ on Leaderboards. The comparison figures are stored and refreshed daily, and an erasure clears them. Expect places to change. |
| Rename the profile's Champions section to Champion Stats; the main page stays Champions | Built. The profile section is **Champion Stats** at every size (tabs, headings, titles), and the main page stays **Champions**. On the narrowest phones (320 px wide, like the first iPhone SE) the four sections fold into one "Section: Champion Stats" button that opens the list, so no name is ever cut. |
| Counting method: option (a), provisionally; then (2 Dec) "as representative and accurate as reasonably possible", rank-specific statistics distinguished | Replaced by a more accurate method: Summoner's Rift from Ranked Solo/Duo games only, with rank groups beside "All ranks". Item 10 explains it, for your confirmation before switching on. |
| CommunityDragon accepted for augment names and the seven stat shards' names | Recorded, and the shard names are built. The seven stat shards are now named from CommunityDragon once a patch ("Adaptive Force", "Health" and so on) on the post-game rune line and the builds pages. If CommunityDragon cannot be read, the last names stay, or the row names ("Offense shard") if none was ever read. Admin → Data & Integrations shows where the names came from. The page itself never contacts CommunityDragon. Augment names were already built and are read when collection runs. |
| Supabase's Data API stays disabled | Recorded. The app never uses it. Item 19 shows how to confirm the switch is off. |
| Dormant empty tables: remove them, if a verified backup exists and nothing depends on them | Migration 0074 drops the three empty `high_elo_*` tables of the retired Master+ design. The verified 30 Nov backup holds them, each with 0 rows, and nothing depends on them; two independent reviews passed it. It can never take the site down: a table that holds a row, or that anything depends on, is kept and reported, never dropped. `account_match_prep` is not empty (3,015 rows), so it was left alone then: item 22: migration 0076 dropped it with its rows on 8 Dec 2026. |
| Old branches: clean up safely merged ones only | Checked: 362 of the 396 branches are safely merged (93 inside `main`, 269 whose pull request merged at exactly their current commit). The other 33 have no pull request, or one closed unmerged, and stay. A session cannot delete branches, so item 8 is one command for you. |
| The November backup: let it expire, if a newer verified backup exists | It does: the weekly backup of 30 Nov 2026 was restored into a throw-away server and every table's rows were counted (uniiverse-backups run 46417552919; kept until 28 Dec). Weekly backups continue every Monday. The 23 Nov backup expires about 21 Dec with nothing to do. |

**What you asked to confirm:**
- **The 2027 ranked year:** Prepared, with this batch's fixes. The code for the new year is built and tested: Season 2027 pages that still offer Season 2026, the Iron IV reset, LP across it, and an alert for 2028. The audit of 1 Dec found four gaps, all fixed here: a test helper that would have turned every CI run red from 1 Jan and blocked all merges; one LP label at the reset; a System Health line the docs promised; and Leaderboards layout gaps on an empty new season, which the Production check would have failed. Riot has not published the start date (estimated 7 Jan); setting it is a one-line change. Two scheduled checks follow it: 5 Jan (New Year passed cleanly) and 12 Jan (the reset on production).
- **Builds and runes cover every region, not just OCE:** Yes. The collector samples all 15 public Riot servers (OCE, EUW, EUNE, NA, KR, BR, LAN, LAS, JP, TR, RU, ME, SEA, TW, VN) and every tier from Iron IV to Challenger, and each server counts in proportion to how much its ranked players actually play. Nothing limits it to OCE: OCE only gets a smaller share of the Riot request budget, to protect the team's own traffic, which makes its figures a little less precise, not less weighty (audit of 1 Dec 2026).
- **Collection stays off** until Riot compliance, your privacy approval and the API key are all done: Yes, and tightened. Three switches must all be on before any Riot request is made for it: the code switch (false until the enabling pull request after your "go"), the repository variable, and the key. The app also refuses to hand out its state or store counts until the code switch is on, and no app job, Admin page, demo or probe can start collection. The audit found one gap: once the key exists as an ordinary repository secret, a workflow edited on any branch could make Riot requests with it. Since 1 Dec the job runs only from `main` and only inside an environment that only `main` may use, and the key goes there, after the enabling deploy (item 14). A new test also stops the code switch from going on unless your approved privacy row goes live in the same change.

## A. At a computer, once (about 30 minutes)

2. **Make `CI gate` a required check.** Open [Settings → Rules → Protect Main](https://github.com/AscendMCMXCIX/UNIIVERSE/settings/rules/27873087).
   1. Tick **Require status checks to pass** → **Add checks** → type `CI gate` → choose the one from **GitHub Actions**.
   2. Leave **Require branches to be up to date before merging** unticked.
   3. Under **Require a pull request before merging** → **Allowed merge methods**: keep only **Merge**.
   4. **Save changes.**

   *Why:* GitHub itself then refuses a merge while CI is red, from any session, scheduled task or Dependabot pull request. Today the ruleset is active, but its list of required checks is empty. *Done:* a pull request with a red gate shows "Merging is blocked".
3. **Failure emails.**
   1. [GitHub → Settings → Notifications](https://github.com/settings/notifications) → **System** → **Actions**: tick **Email** and **Only notify for failed workflows**.
   2. [Vercel](https://vercel.com/dashboard) → your avatar → **Account Settings** → **Notifications**: turn on email for **failed production deployments** and the **usage** alerts.
   3. [Supabase](https://supabase.com/dashboard) → your organisation → **Billing** / **Usage**: keep the usage emails on.

   *Why:* these emails are how a failure on an unattended site reaches you. *Done:* tell a session whether the "Run failed: Data jobs" emails of 2 and 3 Dec 2026 arrived (both runs failed: STATUS.md, "Data jobs alerts of 2–3 Dec 2026").
4. **A free outside uptime monitor.**
   1. Sign up at [UptimeRobot](https://uptimerobot.com) (free) or Better Stack.
   2. Add a **Keyword** monitor on your production address followed by `/api/health`.
   3. Make it alert when the keyword `"failingJobs":[]` is **not** present.
   4. Check every **30 minutes** (each check uses a little of Vercel's CPU allowance, so not every minute), with alerts to your email.

   No credential goes into the repository. *Why:* it is the only alert that keeps working if GitHub's scheduled jobs stop. GitHub turns off a public repository's schedules after 60 days without a commit. *Done:* the monitor shows "Up"; tell a session.
5. **Private vulnerability reporting.**
   1. Open [Settings → Advanced Security](https://github.com/AscendMCMXCIX/UNIIVERSE/settings/security_analysis).
   2. **Private vulnerability reporting** → **Enable**.
   3. In the same page, recommended: **Secret scanning → Validity checks → Enable** (free, alerts only).

   *Done:* the Security tab offers "Report a vulnerability", the private route SECURITY.md already points to.
6. **Actions permissions.** Open [Settings → Actions → General](https://github.com/AscendMCMXCIX/UNIIVERSE/settings/actions).
   1. **Workflow permissions** → **Read repository contents and packages permissions**.
   2. Untick **Allow GitHub Actions to create and approve pull requests**.
   3. **Fork pull request workflows** → **Require approval for all external contributors**.
   4. **Save.**

   Every workflow already declares the permissions it needs, so nothing breaks. *Why:* defence in depth for a public repository that will hold a Riot key secret once builds start. *Done:* tell a session.
7. **Vercel secrets: Production only.** Open [Vercel](https://vercel.com/dashboard) → the UNIIVERSE project → **Settings** → **Environment Variables**.
   1. For each of `DATABASE_URL`, `CRON_SECRET`, `RIOT_API_KEY`, `UNIIVERSE_AUTH_SECRET`, `UNIIVERSE_ACCESS_PASSWORD` and `VERIFY_ACCOUNT_SECRET`: **⋯ → Edit** → leave only **Production** ticked → **Save**.

   *Why:* it closes the one path by which a preview deployment could reach production's database. *Done:* filtering the list by **Preview** shows none of them.
8. **Branches** (your decision: clean up safely merged branches only).
   1. [Settings → General](https://github.com/AscendMCMXCIX/UNIIVERSE/settings) → **Pull Requests** → tick **Automatically delete head branches**. From then on a merged pull request's branch goes by itself.
   2. Delete the 362 merged branches already there, from any computer with Git where you are signed in to GitHub:
      ```
      git clone https://github.com/AscendMCMXCIX/UNIIVERSE.git && cd UNIIVERSE
      scripts/delete-merged-branches.sh            # dry run: lists the 362
      scripts/delete-merged-branches.sh --delete   # deletes them, 20 per push
      ```
      The list is `scripts/merged-branches.tsv`. Each line gives a branch, its commit and why it is safe: "inside main", or "PR #N merged at this commit". The script deletes a branch only while it still points at the checked commit. It never touches `main`, this session's branch or the 33 branches with outstanding or unmerged work (`research/draft-intelligence`, `clash-live`, `overhaul/plan`, `backup/r6-repair-wip`, the two `ios-sim/` branches, the Matchup Intel lanes and the rest). A deleted branch whose pull request merged can be restored from that pull request's page.

   *Done:* the branch list shows `main` and the kept branches.
19. **Supabase's Data API: confirm it is off** (your decision: it stays disabled).
   1. Open [the project's API settings](https://supabase.com/dashboard/project/_/settings/api) (choose the UNIIVERSE project if asked), or **Integrations** → **Data API** in newer dashboards.
   2. **Enable Data API** should be **off**. If it is on, turn it off and save.

   The app never uses it: `access-audit` on 30 Nov found no call from the `anon` or `authenticated` roles since statistics began on 13 Oct. *Done:* tell a session "Data API off". Its next access-audit and Production check confirm nothing changed.

## B. Builds and runes: switching on (in this order, when you want it)

Built, tested and **switched off**. Nothing reads from Riot for it until the last step. The frame covers **public games of players of every rank on all 15 servers** (Iron IV to Challenger, weighted by ladder size). The page counts **the last three patches together**, and **ARAM** is its own category beside Summoner's Rift and Arena (docs/GLOBAL_BUILDS.md). Item 9 (every rank) and item 12 (CommunityDragon) are settled.

10. **Confirm the counting method: Ranked Solo/Duo for Summoner's Rift, with rank groups** (built on 1–2 Dec 2026 after your question; it replaces option (a) as first built). How it works, from the code:

    - **Who is drawn.** Once a day, on each of the 15 servers, the job picks ranked Solo/Duo players at random: a tier and division in proportion to how many players it has, then a page of that ladder, then one player on the page. Members are removed first. Master, Grandmaster and Challenger are drawn four times as often, and each of their games is weighted a quarter as much, so the totals stay unbiased and the Master+ group has enough games to show.
    - **Which games.**
      - **Summoner's Rift:** only Ranked Solo/Duo games (queue 420), where all ten players are on the ladder.
      - **ARAM and Arena:** taken from the player's other games, as before.
      - Remakes, ARAM: Mayhem (private) and any game a member played in are dropped.
    - **What is counted.** What every player in the game chose: rune page and shards, summoner spells, skill order, starting items, boots, completed items, Arena's augments, and whether they won. Each seat is counted once, weighted by how many of that server's games the found game stands for. In Ranked Solo/Duo every game then counts exactly once, so the figures are the plain average over the games played, in proportion to each server's and each rank's real play.
    - **Rank groups (Summoner's Rift only):** Iron–Silver, Gold–Platinum, Emerald–Diamond and Master+. A game counts toward the group of the player it was found through. Ranked matchmaking puts players of about the same rank together, so 9–23% of a group's seats come from the neighbouring group, which moved a build share by 1 point or less in the simulation. "All ranks" adds the groups together and counts each game once.
    - **Why this, not option (a) as first built.** Option (a) mixed in normal games, where unranked friends' choices counted at a ranked game's weight. In a simulation that moved popular champions' build shares by about 2.5–4 points, more than the sampling error, though win rates by only 0.1–0.6 points. It also made rank groups unsound (36–74% of a group's seats from other groups). The cost of the change is about 45% fewer Rift games for the same Riot requests. "All ranks" still shows nearly every champion's main role, and each of the three large groups shows about 31–40 champions per role.
    - **What the page shows:**
      - "All ranks" by default, with a rank picker for Summoner's Rift.
      - The games behind each figure ("1,234 Gold–Platinum games as Support"), marked "small sample" under 500.
      - Below 100 games: "Not enough Gold–Platinum games yet in the last 3 patches (42 of 100) · Show all ranks".
      - Win rates only from 100 games of that choice, with their likely range (Summoner's Rift and ARAM; never Arena).
      - ARAM and Arena say "Not split by rank".
      - The current and the two previous patches, counted together.
    - **Storage, a choice before switching on:** the counts are estimated at 35–110 MB, against a 90 MB cap (`GLOBAL_BUILDS_MAX_BYTES`). At the cap new days simply wait until the oldest patch ages out; nothing breaks. The cap can be raised within the 500 MB database (item 29), or each group can keep fewer values. A session reads the real size a week after switching on and proposes one.

    *Done:* reply "counting method confirmed", or ask for changes (docs/GLOBAL_BUILDS.md, "The counting method" and "Rank groups").
11. **Approve the privacy amendment.** Read [docs/PRIVACY.md, "Prepared, not active: global builds"](https://github.com/AscendMCMXCIX/UNIIVERSE/blob/main/docs/PRIVACY.md) and its services sentence: anonymous counts of what every player chose in public Summoner's Rift Ranked Solo/Duo, ARAM and Arena games found through players of every rank on every region's ladders (Summoner's Rift's per rank group, since 1 Dec 2026); members' games left out; nothing identifying stored, sent or shown; kept for the last three patches. Reworded on 1 Dec 2026 so it matches option (a) exactly: the counts include everyone in a sampled game, unranked friends of a drawn player too. *Done:* reply "approved", or give edits. The row goes live with the enabling pull request, not before.
13. **Riot Developer Portal: paste the description once.** At [developer.riotgames.com](https://developer.riotgames.com), signed in with the account that owns production's key → **Apps** → **UNIIVERSE**:
    1. Check that the type reads **Personal** and the status **Approved**.
    2. Replace the description with the blockquote in [docs/RIOT_COMPLIANCE.md, "Proposed description for the registration"](https://github.com/AscendMCMXCIX/UNIIVERSE/blob/main/docs/RIOT_COMPLIANCE.md) (the exact text to paste; the same section lists which clauses to drop first if the field refuses its length, and what to paste instead if the desktop app's Microsoft Store route does not hold) → **Save**. Then, at [support-developer.riotgames.com](https://support-developer.riotgames.com), send the desktop app's ticket as it is: [docs/RIOT_COMPLIANCE.md, "The question for Riot, with the next update"](https://github.com/AscendMCMXCIX/UNIIVERSE/blob/main/docs/RIOT_COMPLIANCE.md).
    3. **Required (your decision of 1 Dec 2026):** at [support-developer.riotgames.com](https://support-developer.riotgames.com) send this question in a ticket of its own (the desktop app's ticket, step 2, does not ask it). Collection is not switched on without Riot's written confirmation that a Personal key covers it.

       ```text
       Subject: Personal product UNIIVERSE: an anonymous builds sample

       Hello,

       UNIIVERSE is our registered Personal product: a private website for one amateur League of Legends team (about eleven accounts, sign-in required). We have built a collector for the builds and runes on our Champions page. Once a day, a scheduled job on GitHub Actions would use the same key as our website, kept as a secret of a protected GitHub Actions environment, to read pages of the Ranked Solo/Duo ladders of every tier and division on each server (LEAGUE-EXP-V4, which we do not use today), the match ids of randomly chosen players on those pages for one day (MATCH-V5), and some of those matches and timelines, within a fixed share of the key's rate limits. It would reduce them at once to anonymous counts of what is played on each champion, leave out our members' accounts and their games, store no player identifier, name, Riot ID or match id and send none to our app, and show the counts only behind our sign-in. It would also read Arena augment names from CommunityDragon once a patch. May a Personal product sample non-members' public matches for anonymous aggregates shown to a small private group like ours, or does this need a Production key? The collector is switched off, and it stays off until you answer and our other steps are done.

       Thank you.
       ```

    Never create another application and never move production to another key: Riot encrypts player ids per application, so every stored id would change. *Done:* tell a session the date, that the type is Personal, and Riot's answer when it comes.
14. **Switch on (last).** Only after items 10, 11 and 13 (with Riot's written confirmation):
    1. Tell a session **"go"**. That approves the enabling pull request and the job's daily run. The session builds, validates, merges and deploys the code switch, the live privacy row (your approved wording), System Health's panel and a perf-probe step.
    2. After that deploy, put the key where only `main` can use it. Open [Settings → Environments](https://github.com/AscendMCMXCIX/UNIIVERSE/settings/environments). If `global-builds` is already listed (GitHub creates it, empty, the first time the job is referenced), open it; otherwise **New environment** → name `global-builds` → **Configure environment**. Then, in this order:
       - **Deployment branches and tags** → **Selected branches and tags** → **Add deployment branch or tag rule** → Ref type **Branch**, name pattern `main` → **Add rule**;
       - **Environment secrets** → **Add environment secret**: name `RIOT_API_KEY`, value the **same** key as Vercel's production `RIOT_API_KEY`. The job checks that it is the app's own key.

       Never add it as a repository secret, and if [Settings → Secrets and variables → Actions](https://github.com/AscendMCMXCIX/UNIIVERSE/settings/secrets/actions) lists `RIOT_API_KEY` under **Repository secrets**, delete it there: a repository secret reaches a workflow edited on any branch (the audit of 1 Dec 2026). The job runs only from `main`, inside this environment, and a test holds both.
    3. [Settings → Secrets and variables → Actions → Variables](https://github.com/AscendMCMXCIX/UNIIVERSE/settings/variables/actions) → **New repository variable**: `GLOBAL_BUILDS_COLLECTION` = `on`.

    *Unlocks:* Champions' builds and runes from games of every rank in every region over the last three patches, with ARAM. ARAM: Mayhem cannot be collected, because Riot keeps its matches private; the page already says so.

## C. One reading (two numbers)

15. **Vercel usage.** [Vercel](https://vercel.com/dashboard) → your account → **Usage**, filtered to the project, last 30 days: **Fluid Active CPU** per day for the last 7 days (seconds), and **Fluid Provisioned Memory** (GB-hours). Send the numbers to a session. *Why:* they confirm or lower the limit of about 6 deploys a day (CLAUDE.md §4), and show whether Team Overview's slow first desktop load is cold starts (STATUS.md, record 3).

## D. Short answers (the recommendation stands if you don't reply)

**Still open in this section:** items 18 and 20 need a one-minute look each; 21 needs one word (scrypt's cost); 23 is manual; 26 is with you.

18. **18 Nov's `rank-schedule-off` (OD2).** Open Admin Mode → **Audit Logs** → **Data & jobs**, 18 Nov about 09:00 UTC, and see whose entry it is. *Reply:* "18 mine" or "18 not mine". If not yours, reset that account's password at once (Admin → Accounts).
20. **The setup key's length.**
    1. Open Admin Mode → **System Health** → **Environment**.
    2. **If "Session signing secret" shows as set** (the website's label for `UNIIVERSE_AUTH_SECRET`; from 2.0 it reads "Erasure records key", which is what the secret does): recommended. In Vercel (Production), replace `UNIIVERSE_ACCESS_PASSWORD` with 32 or more random characters from your password manager, then keep it there. The next deploy carries it.
    3. **If it shows as not set:** change neither. The setup key then also keys the erasure records, so a session must prepare that change with you.

   *Reply:* "20 checked" (and which case).
21. **Three security trade-offs: two done at no cost, one left for you (your answer of 1 Dec 2026: "Before accepting, investigate whether database TLS certificate verification and a stronger CSP can be implemented without additional costs or meaningful performance impacts").** Optionally untick **Wikis** in [Settings → General → Features](https://github.com/AscendMCMXCIX/UNIIVERSE/settings) (unused).

    **Your question: can database certificate verification and a stronger Content-Security-Policy be had without cost or a noticeable slowdown? Yes, both, and both are built** (stage 2, 1 Dec 2026, UTC). Neither needs a paid plan or a setting from you.

    - **Stage 1 (1 Dec 2026): measured, nothing changed.** A read-only Data job, `db-tls`, checked the database's certificate, and pages sent the full policy report-only.
      - Production's `db-tls` (Data jobs run 46765170178): verification passes (`authorized: true`), with Supabase's CA (`trust: "supabase"`), the certificate names the host, TLSv1.3 on the pooler's port 6543. The chain is the certificate → "Supabase Intermediate 2021 CA" → "Supabase Root 2021 CA"; the certificate is valid to 11 Mar 2030. The usual public roots alone fail (`SELF_SIGNED_CERT_IN_CHAIN`), which is why Supabase's CA is in the repository.
      - The report-only policy: no violation in CI (phone, tablet, desktop and Safari's engine) or in the Production check.
    - **Stage 2 (1 Dec 2026): both switched on.**
      - **The database connection verifies the certificate** (Supabase's CAs and the public roots, with the host checked). Cost: one certificate check per new connection, about a millisecond, and about 5 ms once per server instance to load the CAs. **Escape hatch:** if verification ever refuses the database (for example after Supabase changes its CA), set `DATABASE_SSL=require` in Vercel (Settings → Environment Variables, Production), then Vercel → Deployments → ⋯ on the current production deployment → **Redeploy, with "Use project's Ignore Build Step" unticked** (otherwise `scripts/vercel-ignore-build.sh` can cancel it when a later docs-only commit is on `main`, so nothing builds); faster still, while no other deploy has followed stage 2, Instant Rollback to the deployment before it: that goes back to encryption without verification, with no code change (docs/DEPLOYMENT.md, "TLS to the database").
      - **The policy is enforced**, with `upgrade-insecure-requests` on Vercel (the browser tests' local http server leaves it out, since Safari's engine would upgrade it too), and the report-only copy is gone. No cost: it is a header. Every browser test still fails on a violation, and the Production check now counts one as an error.
      - After it deploys, the Production check passes as usual, and one Data jobs run with `job: "db-tls"` reads `currentMode: "verified"`.
    - **Later, optional, not needed:** a nonce-based strict policy (no inline scripts without the page's nonce). It no longer costs per-request rendering, which every page already does, but it touches Next's and the layout's inline scripts, so it would be a change of its own.

    **Left for you:** scrypt's cost at 2^14 (below OWASP's 2^17; raising it needs a rehash at sign-in). **Recommended: accept it.** *Reply:* "21 accepted".
22. **`account_match_prep`: done (8 Dec 2026).** Your approval of 1 Dec 2026 ("after the 7 December backup has been successfully restored and verified, provided there are no remaining dependencies") was met: the 7 Dec backup (run 47816577506) succeeded with its restore checked and the table's 3,015 rows, and on 8 Dec nothing depended on the table (checked in the code and on a fresh database; a dependency only production had would make the migration keep it). Migration `0076_retire_match_prep` (#383), written never to fail like 0074 and reviewed twice (docs/DATA_PIPELINES.md, "Dropped tables (Matchup Intel's evidence)"), dropped it with its rows when it deployed: the Data jobs `db-usage` run after the deploy reports the table gone (STATUS.md, "`account_match_prep` dropped (8 Dec 2026)"). The 7 Dec backup is the last one holding those rows and expires on 4 Jan 2027; keeping a copy offline is your choice, as for the November backup. Nothing for you to do.
23. **Edit histories (manual; GitHub offers no API for this).** On [issue #251](https://github.com/AscendMCMXCIX/UNIIVERSE/issues/251) (its description and first comment) and [PR #254](https://github.com/AscendMCMXCIX/UNIIVERSE/pull/254) (its description): click **edited** → each older revision → **Delete revision from history**. They hold match ids from before the 16 Nov clean-up. *Done:* tell a session.
26. **The live privacy rows of 27 and 30 Nov: you are reviewing them** (1 Dec 2026). Open production's `/privacy` and read the rows dated 27 and 30 Nov. *Reply:* "26 fine", or give edits.
27. **Ability ranges:** nothing to do unless one looks wrong in use; then name the champion and ability.

## E. For an unattended 2027 (from the audit of 1 Dec 2026)

29. **How the database stays under its 500 MB plan: decide once, now.** It holds about 187 MB, growing by about 1 MB a day: about 20 KB per stored game, and nothing deletes old games. The audit projects 80% (400 MB) around July 2027 and the limit around October 2027 (between August and December). At the limit Supabase can make the database read-only, which stops the syncs. Switching builds on brings this 2–8 weeks earlier. From this batch, `/api/health` and System Health warn at 80% by themselves, without GitHub. Choose one:
    - **(a) Upgrade Supabase to Pro ($25 a month, 8 GB) when the 80% warning appears.** Nothing is deleted.
    - **(b) Approve a retention rule (recommended, free).** Delete the stored timelines (the minute-by-minute data behind the game window's gold and objective graphs) of games older than the previous season. The games' scoreboards, builds, ranks and every statistic stay. 2026's timelines are about 60–70 MB by mid-2027. With it, also: job logs kept 30 days instead of 60 (about 5 MB), and the stored rank readings older than a season pruned to one a day (part of 10 MB). A session builds it with two independent reviews, after a restore-checked backup.
    - **(c) Decide later:** a scheduled check on 28 Jul 2027 reads the size and reminds you.

    *Reply:* "29 a", "29 b" or "29 c".
30. **Keep GitHub's schedules alive.** GitHub turns off a public repository's scheduled workflows 60 days after the last commit to `main`. The app itself keeps running, because pg_cron and Vercel's daily cron call it, but every alert that runs on GitHub stops: the daily Production check, Data jobs' health check, the size issue and the Monday probe. Item 4's outside monitor is then the only alert left, so **do item 4 first**.
    - The scheduled season checks (28 Apr and 28 Jul 2027) look for this.
    - If `main` has had no commit for about 50 days, ask a session for any small merge.
    - If GitHub has already switched them off: [Actions](https://github.com/AscendMCMXCIX/UNIIVERSE/actions) → Data jobs → **Enable workflow**, and the same for Production check.
31. **Keep GitHub Pro**, or knowingly accept GitHub Free. Free's 500 MB of Actions storage holds four weekly backups only while each is under about 120 MB, and they are projected to pass that late in 2027.

## F. On your phone and in Admin Mode (about 15 minutes)

28. **The device check**, once after this batch's Production check has passed (Actions → Production check is green). Tick each line. A line that is not as described is not "good": say which line, on which page, and attach a screenshot if you can. No engineering session can check a real device or open Admin Mode on production. The lines are kept in [docs/OWNER_CHECKLIST.md](https://github.com/AscendMCMXCIX/UNIIVERSE/blob/main/docs/OWNER_CHECKLIST.md) and copied here:

    - **iPhone, Safari** (signed in as yourself):
      1. ☐ **Team:** swipe the lineup cards both ways, past Support and past Top. Good: one card at a time, the dots follow, nothing jumps, and an upward swipe still scrolls the page.
      2. ☐ **Leaderboards:** on Multikills, tap **Total**, then **Rate**, then the **Penta** heading, then **Performance**. Good: each tap re-ranks the board at once and marks what it sorts by; two lines a player, the kinds in full words; tapping a row opens nothing (its name opens the profile); a player without enough data reads "Too little data" or "14 of 20 games" below the placed.
      3. ☐ **Champions:** tap the haste field and type 20, then tap the ⓘ beside it. Good: no page zoom; the keyboard covers neither the field nor the cooldowns; the bubble opens inside the screen and a second tap closes it. Until builds are collected, the builds show one "not collected yet" line.
      4. ☐ **A profile → Champion Stats:** tap a champion, then pull its sheet's header down. Good: the sheet opens with the champion's splash art behind its header and every opponent row reachable by scrolling; the pull closes it, and the list is where you left it.
      5. ☐ **Match History:** open a game, scroll within it, then swipe back from the screen's left edge. Good: the page behind does not move, the swipe closes the game, not the whole page, and the game's runes name their stat shards ("Adaptive Force" and so on).
      6. ☐ **Turn the phone sideways** on Team and on a profile. Good: one compact bar at the top, no bottom bar, and nothing under the notch or the home indicator.
      7. ☐ **Safari's aA → 150% text** on Team, Leaderboards and Match History. Good: names whole, nothing cut off, no sideways scrolling.
    - **The installed app** (Safari → Share → Add to Home Screen):
      8. ☐ **Home Screen.** Good: the icon and name are your Branding's, and it opens full screen, clear of the notch and the home indicator.
      9. ☐ **Sign in inside the app,** close it from the app switcher, reopen it. Good: still signed in.
      10. ☐ **After a deploy,** open the app → Admin → System Health → Diagnostics. Good: "build" shows the commit the latest Production check names.
      11. ☐ **Airplane mode on,** then open the app or pull to reload. Good: UNIIVERSE's offline notice, not Safari's error. Back online, the page loads.
      12. ☐ **Tap your avatar.** Good: the account screen fills the screen under the status bar; every row and Sign out answer a tap; × closes it with the page unmoved.
    - **On a computer, in Admin Mode** (signed in as the Owner):
      13. ☐ **Switch to Admin Mode,** then open the Dashboard, People, Audit Logs, System Health, Data & Integrations, Branding, Previews, Resources, Settings and Platform Settings. Good: each opens with no error screen and with your team's real figures.
      14. ☐ **People.** Good: you are the only Owner, and `verify` is under "Kept automatically" with only Deactivate and Delete.
      15. ☐ **System Health and Data & Integrations.** Good: no job failing; recent successful runs of the account sync and the tick; the rank schedule in the state you chose; "Global builds · Off"; "Ranked year: 2026"; "Ability ranges at <patch>" with no warning line; and "Stat shards' names: 9 of 9" from CommunityDragon.
      16. ☐ **Audit Logs.** Good: today's entries are there, including your mode switch; nothing you did not do.
      17. ☐ **Switch back to Player Mode → Team → Leaderboards.** Good: Team shows with no admin controls left on screen, and the multikill board shows 2×, 3×, 4× and 5× columns, each row's Made equal to their sum.

## Settled (nothing to do; listed so nobody asks again)

- **Champion Stats' figures (4 Dec 2026): full brightness**, mastery and multikills included; the design stays as shipped (#375, #378). The long-name wrap and the unused bar style wait for the next necessary maintenance release.
- **16 (Team Overview's band): keep**, **17 (the iOS Simulator workflow): leave dormant**, **24 (the three one-screen layout choices): accept** (your answers of 1 Dec 2026).
- **1, the 23 Nov backup:** let it expire (your decision of 1 Dec). A newer verified backup exists: 30 Nov, restored and every table counted.
- **9, the frame:** every rank, on all 15 servers (your request of 1 Dec).
- **12, CommunityDragon:** accepted for augment names and the seven stat shards' names (your decision of 1 Dec). The stat shard names are built (above).
- **The three empty tables** (your decision of 1 Dec): dropped by migration 0074 with this batch. `account_match_prep` was item 22, dropped by migration 0076 on 8 Dec.
- **25, Matchup Intel's reviewed notes:** removed on 1 Dec at your request; the stored notes stay, read by no page.
- **The multikill board's columns and the profile section's name** (your decisions of 1 Dec): built (above).
- **Dependabot's `cross-spawn` alert (13, critical, development only):** fixed by engineering on 1 Dec (7.1.2 through an override; Dependabot's own update had failed).
- **#212 (Meta & Trends' leftovers):** done another way, by #337 and migration 0068 (24 Nov, with your approval).
- **`VERIFY_ACCOUNT_SECRET`:** set; the Production check signs in with it.
- **Confirm Fluid compute:** answered by the deployed code (item 15).
- **OD21, erasures and the activity log:** `erasure-reconcile-count` ran on 30 Nov (Data jobs 46504668573): 0 erasure records, so no decision is needed until an erasure exists.
- **The one-row lane-opponent repair:** run by an engineering session after its count, as docs/DATA_PIPELINES.md allows (Data jobs 46521831775: 1 changed; data-audit now reads 0 disagreements).
- **The 60-day schedule rule's workflow fix:** not recommended (it would widen a workflow token). Item 4's monitor and the monthly Dependabot merge cover it.
- **#308's 45-minute WebKit limit, the "production runs main" workflow, the Master+ switch-on steps, Matchup Intel's old curation questions, the earlier multikill fairness decision, Played Together's held fold:** obsolete, superseded or already in the recommended state (STATUS.md, "Completion phase").
- **The stale scheduled task of 1 Dec 2026** (an archived session's pre-Release 19 ranked-year prompt): disabled on 30 Nov; the 5 Jan 2027 check covers the transition.

## Not yours (recorded so nobody waits on you)

- **Scheduled checks of the coordinating session:**
  - 7 Dec 2026: the Monday perf probe (Leaderboards and its stored multikill rates, Champion Stats' preview timings), Team's field figures, and that week's backup;
  - 28 Dec 2026: the multikill audit before the 2027 ranked year (role averages and the stored champion rates);
  - 5 Jan 2027: New Year's Day passed cleanly (CI green, Season 2026 still the default until Riot's first 2027 patch);
  - 12 Jan 2027: the 2027 reset on production, about two days after Riot's first 2027 patch (moved if Riot publishes another date).
- **Engineering's dated work:**
  - setting 2027's ranked start date when Riot publishes it (a one-line change);
  - adding 2028's ranked year before about December 2027 (System Health raises a notice when a patch has none);
  - moving the workflows and the build to Node.js 24 before Node 22's end of life (30 Apr 2027).
