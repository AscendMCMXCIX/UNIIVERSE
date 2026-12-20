# UNIIVERSE 2.0: decision register

**Updated:** 20 December 2026: phase 8's lines, as built (ADRs 0030 to 0032): three new questions, P8-R, P8-C and P8-M; D4, D8, A7 and Q1a gain what phase 8 built. Before that, 19 December 2026: #388 (Q1b) and #389 (A6) merged into `main`, and the owner confirmed ADR 0022's offline scope. Before that, 11 December 2026, in answer to the owner's messages of 9 and 11 December 2026, and with the owner's decisions of 11 December ([ADR 0021](decisions/0021-owner-decisions-11-december.md)).

This is the one list of open decisions. It replaces the decision tables in `PLAN.md` §5 and the open questions in `FEATURE_PARITY.md`, which now point here. Decisions taken under the owner's delegation are recorded in [ADR 0019](decisions/0019-decisions-under-delegation.md), and the owner's own decisions of 11 December in [ADR 0021](decisions/0021-owner-decisions-11-december.md). An entry the owner has decided keeps its analysis, for the record, under a first line that says what was decided.

Each entry was researched against the repository and current primary sources (vendor documentation and pricing pages, read on 10 December 2026 unless an entry gives another date). An independent reviewer then challenged each one, and its corrections are folded in. Prices exclude tax.

## How "needs you" is judged

A decision needs you when it:

1. spends money, or starts a service that can bill;
2. needs your accounts, legal identity or secrets;
3. touches production: a deployment, its configuration, its database, or the website's content;
4. is security-sensitive production configuration, or lowers the security you agreed;
5. restores something retired, changes scope, or leaves out existing functionality;
6. cannot be undone;
7. needs Riot, or a Riot policy question that only Riot or you can settle;
8. is wording you reserved (the privacy notice);
9. changes your standing rules, or who may merge what.

Otherwise it is routine, reversible engineering within the approved scope, and I have resolved it.

- **Yes:** you decide or act.
- **Only if:** resolved; you are needed only for the alternative named.
- **No:** resolved under your delegation.
- **Decided:** you have already decided.

## Summary

| # | Decision | Recommendation or outcome | Needs you | By when |
|---|---|---|---|---|
| D1 | The desktop session's lifetime | 24 hours from sign-in, as on the web | Only if you want longer | — |
| D2 | Windows code signing and distribution | The Microsoft Store with a private audience, your choice of 11 Dec, if the free packaging check and the first certification pass | Decided (11 Dec, ADR 0021). **Yours:** the free Store registration now; later the name, the private audience and each submission | Registration now; the rest when I ask |
| D2.1 | SmartScreen's prompt on a signed installer | Set aside: Store installs show no prompt | Only if the Store route fails | — |
| D3 | Where installers and updates are hosted | Set aside: Store builds update through the Store | Only if the Store route fails | — |
| D3-a | How the app downloads under D3 | Set aside with D3 | No | — |
| D4 | The local copy at rest | B with its eight additions, and no member data written to a disk whose protection is not confirmed | Decided (11 Dec, ADR 0021). A reliable check was found (an undocumented Windows interface); back to you if the high-risk review rejects it, if a PC ever reads a drive as protected wrongly, or if more PCs keep their copy in memory than the egress allows (ADR 0022). Its two memory-only questions are P8-M | The review's result before phase 8 closes |
| D5 | The Windows build-and-test workflow | Finish it on free runners | Decided (9 Dec) | Under way |
| D6 | Standing approval to merge into `uniiverse-2.0` | Merge once every required check has passed and review is settled; never into `main` | Decided (11 Dec, ADR 0020) | In force |
| D7 | A deployment that is not production | The local production-build harness; release checklist item 8 met by its figures and a controlled measuring run on production after D8 | Decided (11 Dec, ADR 0021) | — |
| D8 | The server additions on production | One itemised request at phase 14's close; your explicit "go" at phase 18 | Approach decided (11 Dec, ADR 0021). **Yours:** the request and the "go" | Phases 14 and 18; in phase 16, its rule for updates that carry a migration |
| P8-R | A disabled or deleted account's copy, on the PCs the server's answer cannot reach | As built meanwhile: a PC can be told while its hidden copy may last (30 days); a plain reactivation stops the removal; a refused sign-in deletes nothing | **Yes**: "P8-R: recommended", or the parts you want differently | By phase 14; at the latest before members install (phase 18) |
| P8-C | The certification account: what labelled real data still allows, and Microsoft's checks after publication | Recommended, built in phases 9 and 10: labelled real data (A); accept the risk of a check after publication, with the checklist's step | **Yes**: "P8-C: recommended", or the parts you want differently | By phase 14; at the latest before the first submission (phase 18) |
| P8-M | Memory-only PCs: ADR 0022's two questions | As built meanwhile: WebView2 in InPrivate with a fresh folder at each start, its crash reports deleted; from phase 9, every field downloaded, into memory only | **Yes**: "P8-M: recommended", or the part you want differently | By phase 14; at the latest before members install (phase 18) |
| D9 | CommunityDragon's art on the desktop | C, the stand-ins, until Riot confirms the desktop may keep copies; A built and switched off | Decided for now (11 Dec, ADR 0021); Riot answers through A6 | When Riot answers |
| NET | An internet connection | The desktop requires one; its local data serves speed, not offline use | Decided (11 Dec): your requirement. ADR 0022 records the design: data shows only after the server answers and the copy is brought up to date, and is hidden 10 minutes after the last update; writes only online. You confirmed it unchanged on 19 Dec, with no further offline functionality | Done; sync work resumes |
| A1 | Tag the 1.0 baseline | Optional; nothing is lost without it | Yours, separately, as you said on 11 Dec | Any time |
| A2 | Prove your copy of the backup passphrase | The five-minute check | **Yes**, separately; a gate of D8 | Now |
| A3 | Production secrets for Production only | In Vercel, after A4 | **Yes**, separately | Now: it protects 1.0 today |
| A4 | Record the production values | In your password manager, before A3 | **Yes**, separately | Now |
| A5 | The update signing key | Set aside: the Store signs Store builds | Only if the Store route fails | — |
| A5-a | Test keys, and what the repository holds | Throwaway keys only, for any test | No | — |
| A6 | Riot's Developer Portal | Update the description with #389's text, which names the Store route and Microsoft's certification testers, and send Riot the desktop ticket. #389 merged into `main` on 19 Dec | **Yes**: paste the text and send the ticket (A6, "Your steps", 3 to 6) | Now; before the candidate goes to anyone |
| A7 | A Windows PC for real-hardware tests | Your PC, and the reference machine if it is mid-range like the members' | **Yes**: its details | Details now; the PC at phase 18 (Store) |
| Q1a | Privacy notice: a paragraph for the desktop | Drafted from the facts by phase 14 for your wording | **Yes** | Draft by phase 14, completed after phase 16; live before the candidate goes to anyone |
| Q1b | Privacy notice: the 1.0 services list | #388's sentence; production's image host confirmed on 11 Dec | Done: you approved it on 12 Dec; merged into `main` and live on 19 Dec | — |
| Q2 | A signed-out desktop | The sign-in only; the team page opens in the browser | Only if you want the page in the app | — |
| Q3 | The web-only entries | Web-only by nature, with a taskbar jump list for the installed app's shortcuts | No | — |
| Q4 | The desktop's name | UNIIVERSE, made a build setting | Only if you want another name, or the Store already holds it | Before the first install anyone keeps |
| Q5 | The window's minimum size | 768 × 520 | No | — |
| INFO | Vercel's time zone, platform and image address | The server sends its time zone and platform; production's image host is Data Dragon's (confirmed 11 Dec) | No | — |
| AW1 | How phase 7's exit is met | The release flavour passes its own checks; the suite runs on the test flavour, and the Windows native check on the WebDriver build | **Yes**, one line for both deviations, at the release candidate | Phase 18 |
| AW2 | Text that names server variables | Moved off the desktop in each owning phase | Only if one must stay past phase 14 | Phase 14 |
| AW3 | Raising the minimum desktop version | A published release first, then the raise | **Yes**, at each raise | From phase 18 |
| AW4 | Exports saved silently on Windows | The toast says where the file went | No | — |
| AW5 | Resyncs against the free quotas | Measured, spread out and kept rare | Only if a paid plan would be needed, or if more PCs keep their copy in memory than the egress allows (ADR 0022) | Phases 9 and 13 |
| AW6 | Two native surfaces that are not named commands | Both stay; two lines of `CLAUDE.md` §9 amended | Decided (11 Dec, ADR 0021) | Done |

## What I need from you

You answered most of this register on 11 December 2026 ([ADR 0021](decisions/0021-owner-decisions-11-december.md)). What is still yours:

### Now

1. **D2, the Store registration.** It is free, and its identity check can take days. Register at storedeveloper.microsoft.com (an individual gives ID and a selfie). Choose a publisher display name other than "UNIIVERSE", preferably not your legal name: phase 16 writes it into this public repository. Check that the app name is free, without reserving it. Then tell me "Store registered", and the display name if it is not your legal name; if only your legal name was accepted, say so, and it stays out of the repository.
2. **A6's portal steps** (A6, "Your steps", 3 to 6). #389 merged into `main` on 19 December 2026, so the text to paste is `docs/RIOT_COMPLIANCE.md` on `main`. #388 (Q1b) merged the same day and is live: nothing more is needed for it.
3. **A1 to A4**, in one sitting, as you planned (below). Nothing assumes any of them done until you say so.
4. **A7:** your PC's details (A7, "Your steps now").

### Later

- **D2:** reserve the app's name when I ask, no more than three months before the first submission. Before that submission, create the private audience with the members' Microsoft account emails, and set the audience to Private: a product once submitted with a public audience can never be made private. Then submit each release, with the certification account switched on for it and off after it, which gives it a new password each time (`docs/2.0/CERTIFICATION.md`, the checklist).
- **Q1a**, after phase 16: approve the desktop paragraph.
- **D8:** read and approve the itemised request when phase 14 closes (about 30 minutes). In phase 16, decide a standing rule for desktop updates that carry a migration. At phase 18, start a backup run by hand, reply "go" once it passes, and stay reachable that day, because a rollback starts with your step in Vercel.
- **P8-R, P8-C and P8-M**, by phase 14: one reply each, "recommended" or the parts you want differently. Until then phases 8 to 10 build the recommendations. P8-C's answer is needed before the first submission, P8-R's and P8-M's before members install (phase 18).
- **D4**, only if the high-risk review rejects the encryption check (choose between the options, before phase 8 closes), at once if a PC ever reads a drive as protected wrongly, or if more PCs keep their copy in memory than the egress allows (ADR 0022, decision 6). Before members install (phase 18), a survey of their PCs, three questions with counts only.
- **AW1**, before the release candidate goes to anyone; **AW3**, at each raise of the minimum desktop version.

### A1 to A4, in one sitting of about 30 minutes

Nothing is bought, and no secret goes into a chat.

1. **A4.** Record the six production values in your password manager, beside `BACKUP_PASSPHRASE`.
2. **A3.** In Vercel, leave the six production secrets ticked for Production only.
3. **A2.** Decrypt the newest backup to nowhere, to prove your passphrase.
4. **A1**, optional: the baseline tag and two rulesets.

Then send one message: "A4 done" (or "A4: `UNIIVERSE_AUTH_SECRET` not recorded"); "A3 done" (or "A3:" and the variables you left as they were); "A2 passed" and the date (or "A2 failed"); and "A1 done" or "A1 skipped". INFO needs nothing from you now: the server sends its time zone and platform, and production's image host was read from its own page (Q1b).

## The decisions

### D1 · The desktop session's lifetime (ADR 0006)

**Needs you:** only if you want desktop sessions longer than 24 hours.

**Recommendation:** 24 hours from sign-in, absolute, exactly as on the web (option A). ADR 0019 accepts ADR 0006 with option A.

**Why:**
- The web's sessions last 24 hours from sign-in, and activity does not extend them (`src/server/auth/config.ts`, `src/server/auth/sessions.ts`).
- Longer desktop sessions (B, 7 days; C, 30 days) would bring back a form of "Remember this device". The handover lists that under "Abandoned / rejected — do not propose again" (`docs/UNIIVERSE_TECHNICAL_HANDOVER.md:1114`). The plan's earlier recommendation of B was wrong to propose it.
- B or C would also make the privacy notice's 24-hour sentence untrue on the desktop, and would change the website too (below).

**Consequences:**
- Members sign in once a day on each PC. Nothing of a member's data shows without the server: not at a start, before the server has answered and the copy has been brought up to date, and not more than 10 minutes after the last update (ADR 0022). After the session ends, the copy stays on disk, hidden, as a cache for the member's next sign-in. It stays until they sign in again, or until a start deletes it: after 30 days hidden, or sooner if the change log's retention is shorter (D4).
- The acceptance check (`TESTING.md` §7, item 4) loses and regains the connection with the app open, sleeps the PC, then starts the app without a connection.
- Accepting ADR 0006 accepts the whole desktop sign-in design. Its server side still reaches production only under D8.

**If you want longer:** reply "D1: B" (or C), now or later. That needs a new record and phase 8 work, but no data migration: a desktop rule in the session check, and a devices list in Settings on both the website and the desktop (ADR 0006). So the website changes too, and that reaches production only under D8.

### D2 · Windows code signing (ADR 0008)

**Needs you:** decided. On 11 December 2026 you answered yes to all three questions below and chose the Microsoft Store, with a private audience (ADR 0021). Still yours: the free registration now, and later the name, the private audience and each submission ("What I need from you"). If the packaging check or the first certification fails, the signed-installer options below and D2.1 come back to you; nothing is bought meanwhile, and no alternative signing service without your approval.

**The certification account,** your condition: Microsoft's testers must not reach personal information they do not need, nor any administrative function. It is an account made for certification alone, with no administrator rights and no player profile, and never the verification account. The server limits what it can read, leaving out real members' and players' personal details that certification does not need, and its desktop copy holds only that: phases 8 and 9 design it, with the high-risk review of ADR 0020, and anything it needs on production goes into D8's request. It is switched off outside certification, and its password is changed after each one. The Store listing's screenshots and other assets show demo data only, never a real member's or player's name, Riot ID, rank or game: Microsoft reviews the listing, and the Riot text (A6) names this account as the only way Riot API data reaches Microsoft's testers. Members' Microsoft account emails stay in Partner Center, never in the UNIIVERSE database, this repository, a log or a chat.

**What Windows does.** An unsigned or self-signed installer gets SmartScreen's "Windows protected your PC". Smart App Control, which new Windows 11 installations turn on, blocks it outright, with no way to allow a single app. A signed installer passes Smart App Control. But SmartScreen still warns about a new publisher until it builds reputation, which Microsoft says can take weeks and hundreds of installs; about 11 members will probably never build it. Apps from the Microsoft Store get no download warning.

**Recommendation.** Two routes can meet your directive: the Store as it stands, and a signed installer only with your D2.1 exception. Three questions decide between them:

1. Are you content for Microsoft's certification testers to sign in with a demo account that sees what a member sees (Store policy 10.3.1), with members told in the privacy notice?
2. Are you content to collect each member's personal Microsoft account email and enter it in Partner Center? The privacy notice's sentence "No email address or phone number is asked for or stored" would then change, in your wording (Q1a).
3. Can each release wait for certification, which takes up to three business days, with no same-day fixes?

Certification may also apply policies that only a real submission can test:
- Policy 10.5.3 asks for express written consent, which the person can withdraw at any time, whenever an app gives one person access to another's personal information. UNIIVERSE does that with members' and players' names, Riot IDs, pictures and games. A mention in the privacy notice is not that consent.
- Policy 10.5.2 may also count the testers' demo account as sharing members' details with a third party, which needs each member's consent in the app, with a way to withdraw it.
- Policy 11.2 asks that third-party content, here Riot's art, be licensed or used as the rights holder permits (A6).

So the Store is not certain until a first certification passes, and that is known only at phase 18 (Consequences, below). A signed installer stays the fallback.

**If you answer yes to all three, and certification passes: the Microsoft Store**, as an MSIX package with a private audience.
- It is free. Registration costs nothing for individuals (since September 2025) and for companies (since May 2026).
- Microsoft signs every package, no member ever sees a security prompt, and updates arrive through the Store. Only the accounts you list can see or install the app.
- It is the only route that spends nothing and needs no exception to your rule on security warnings.
- For Store builds it replaces the updater already built, so D3 and A5 are not needed for them.

**Otherwise: a signed installer**, with the updater already built.
- **Microsoft's Artifact Signing**, Basic tier: US$9.99 a month (about US$120 a year), billed from the day the account is created. It is open to individuals in the USA or Canada, and to registered organisations in 12 regions: the USA, Canada, the EU, the UK, Australia, New Zealand, Japan, South Korea, Singapore, Switzerland, Norway and Israel. It needs a paid Azure subscription; set a budget alert, because pay-as-you-go has no cap.
- **Anyone else:** an individual (IV) or organisation (OV) certificate from a certificate authority. With cloud signing for CI it costs about US$310 a year (for example, SSL.com's IV certificate at US$129 plus eSigner at US$180 for 240 signings a year). Signing on your own PC costs about €140–210 a year (Certum). Keys must live in hardware or a cloud HSM, and certificates last at most 460 days.
- Either way, the certificate carries your legal name, with your town or state and your country, in every installer. Windows' prompt shows the name, and the file's properties show the rest.
- Members will probably see a SmartScreen prompt naming you when they install from a download (D2.1).
- A paid route amends ADR 0009 ("2.0 adds no service and no plan").

**Not recommended:**
- an EV certificate: it has had no SmartScreen advantage since 2024, and costs US$400 or more a year;
- SignPath Foundation or Certum Open Source: both need the code published as open source. The repository has no licence, and a licence cannot be withdrawn from code released under it. SignPath also names itself as the publisher;
- unsigned or self-signed: never.

**Before you choose, at no cost.** My check packages the app as MSIX on the Windows runner, with a throwaway certificate trusted only on that disposable machine, then installs and runs it there, to test WebView2, the data folders and Credential Manager inside a package. If the app fails inside the package, a signed installer is the answer. If the runner cannot start any package, as its administrator or as a new standard user like A7's, the check is inconclusive and I say so; that alone is no reason to pay. A design of 10 December found this check and A7's feasible on GitHub's `windows-2025` runner, with no secret, real certificate or paid service, but only as corrected: 23 problems, 4 of them blockers. Both run only when the Desktop workflow is started by hand with the input `package_checks` set to true (default false), never on pull requests. That is within your D5 approval, so I built them, and both have run and passed on the runner, in run 48732136431 (at `9771cde`) and again in phase 7's exit check (run 48780772937, at `eb0693c`): D2's check passed 12 checks, with D2.7 skipped by design, and A7's passed 12 of 12. Inside the package the app started with its identity, made its copy, used Credential Manager and survived a restart. The exit check's D2.6 reads: "the shell's instance.lock in the package's own folder (MSIX redirected it); WebView2's profile in the package's own folder (MSIX redirected it); 2191 files (60.6 MB) in all". What removing it left is under D4, addition 7. No unsigned build goes on anyone's PC.

**Consequences:**
- **Store:** no cost. Members see the publisher display name you register (Your steps).
  - Each release is a submission you make in Partner Center, or, after the first, one sent through Microsoft's submission API with a key you create, which is a secret. Raising the minimum desktop version waits for Store delivery.
  - Certification needs a working demo account and a working server (Store policies 10.3.1 and 10.3.2), so the first submission waits for D8, at phase 18. No Store build reaches any PC before then, yours included: phase 16's real-hardware checks move to phase 18, a deviation you would accept with D7's moved tests (release checklist item 1). If that first certification fails, the candidate waits for a fix, or for the signed installer's steps and their lead times.
  - If certification asks for consent under policy 10.5.2 or 10.5.3, the app needs a consent step that each member accepts and can withdraw: new scope, which comes back to you. Players who are not members cannot consent in the app, so certification could also require the desktop to leave out their details, or fail; either comes back to you.
  - The privacy notice changes as questions 1 and 2 say (Q1a). The release checklist's checks of a signed installer become checks of the Store package.
- **Signed installer:** about US$120–310 a year, every year. Moving between Artifact Signing and a certificate keeps the installer and the updater; only SmartScreen reputation may start again. Moving to or from the Store means members reinstall.
- **No answer:** development continues, but no installer reaches a real PC. Phase 16's real-hardware exit and the release candidate wait. Lead times then add to the wait: days for the Store's identity check or a certificate; 1 to 30 business days for an organisation's Artifact Signing validation.

**Your steps.** Tell me your three answers, and the route once it is chosen. I need no personal details, and this public repository records only the route. If all three answers are yes, register for the Store straight away: it is free, and its identity check can take days. Anything billable waits until I ask, in time for the lead times under "No answer": an Azure account for Artifact Signing, which bills its full monthly price from the day it is created, or a certificate order.
- **Store:** register at storedeveloper.microsoft.com (ID and a selfie for an individual). Choose a publisher display name other than "UNIIVERSE": members see it as the app's publisher, and Tauri's Store guide says the publisher name cannot match the product name (Microsoft's listing documentation and v2.tauri.app, both read 11 December 2026). Prefer one other than your legal name: phase 16 sets the build's publisher to it, one line in this public repository (`bundle.publisher` in `tauri.conf.json`, now "UNIIVERSE" like the product name); if only your legal name is accepted, tell me, and it stays out of the repository. Check that the app name is free (if not, Q4), but reserve it only when I ask, no more than three months before the first submission: an unused reservation is removed after three months. Later, create a private-audience group with the members' Microsoft account emails, and set the audience to Private before the very first submission: once a product has been submitted with a public audience, it can never be made private; approve the privacy wording and a demo account for certification. The demo account is a member account made for Microsoft alone, with no admin rights and no player profile, and never the verification account; its password is changed after each certification.
- **Artifact Signing:** a pay-as-you-go Azure subscription (for an individual, a billing account of type Individual, with your legal name and address exactly as on your ID); register the `Microsoft.CodeSigning` resource provider (Subscriptions → your subscription → Resource providers); an Artifact Signing account (Basic); give yourself the Artifact Signing Identity Verifier role; the identity validation (Public), finished on your phone with Microsoft Authenticator; a Public Trust certificate profile; a budget alert. Signing in CI also needs a protected GitHub environment and a federated credential, set up in phase 16.
- **Certificate:** order an IV or OV certificate with cloud signing (or a hardware token), pass its identity checks, and renew it every year.

**Needed by:** before phase 16, because phase 16's installer, update and release work depends on the route. Answer early if you can, because of the lead times under "No answer". Whichever route you choose, phase 13's figures on a real PC wait for sign-in on production at phase 18 (D7, A7).

### D2.1 · SmartScreen's prompt on a signed installer

**Needs you:** only if the Store route fails (D2); set aside meanwhile. It would be an exception to your own rule: "Do not … instruct users to ignore legitimate security warnings." Until you reply "D2.1: allow", no instruction to choose "Run anyway" is written.

**Recommendation:** allow, in writing, one step on installs from a download (the first install, a new PC, a reinstall). Before choosing "More info", then "Run anyway", the member checks two things: that Windows names exactly your publisher name, and that the file came from the agreed private channel. Never when it says "Unknown publisher", or names anyone else. Members get the exact name privately, with the download: the install instructions (`INSTALL.md`, written in phase 16) will say only "the publisher name you were given", and the publisher build setting stays "UNIIVERSE" in this repository. Expect this to be permanent with about 11 members. Updates through the app are expected not to prompt, because they carry no download mark; phase 16 verifies that on Windows.

**Why:** this is Microsoft's own advice for new apps: check the publisher and the source. Reputation builds from download volume, which about 11 members will not reach. Microsoft's SmartScreen page says there is no need or mechanism to submit a file for consumer PCs, but its Artifact Signing FAQ suggests submitting a signed file to Microsoft Security Intelligence if prompts continue. Submitting the first signed release costs nothing; plan for the prompt to stay all the same.

**No answer,** if D2 is a signed installer: no instruction to choose "Run anyway" is written, so the install instructions cannot take a member through an install from a download, and the candidate waits.

**Your step:** reply "D2.1: allow", or "no prompt", which means the Store.

### D3 · Where installers and updates are hosted (ADR 0008)

**Needs you:** set aside. You chose the Store (D2), and Store builds need none of this; it comes back only if the Store route fails. The analysis stays for that case.

**Recommendation:** A, a new private GitHub repository for releases, built and published by its own Actions. The UNIIVERSE server reads it with a read-only token, and sends each signed-in member's app to a fresh, short-lived download address (D3-a). If that is not live for the first candidate, you send the signed installer to members through a private channel (D). Not as an email attachment: Gmail blocks .exe files, even zipped.

**Why:**
- **Private.** UNIIVERSE runs on a Riot Personal key, which is "for … a small private community"; public consumption "includes open alpha/beta tests". The public repository's releases (C) can be downloaded by anyone.
- **Free, and inside the budget.** GitHub sets no limit on a release's total size or on bandwidth; each file must be under 2 GiB. The file goes from GitHub straight to the member, past Vercel's 4.5 MB response limit and Supabase's shared egress, which went over its allowance in October 2026. Supabase Storage (B) and Vercel Blob (E) would draw on production's allowances.
- **A safe build.** Anyone signed in to GitHub can read a public repository's logs and artifacts, and anyone with write access can read its secrets. So release builds run in the private repository.
- **A safer key.** The build job holds no secret. A separate signing job, tied to a "release" environment that only `main` may use (on Pro, a private repository cannot require a reviewer), runs none of the project's code: only the pinned Tauri command-line tool to sign, a pinned verifier (for example minisign) to check the signature against the committed public key, and GitHub's own command-line tool to publish. Build scripts run with their job's environment, so a key in the build job would be within reach of every dependency's build script.

**Consequences:**
- About 20 minutes of your steps. The endpoint reaches production only with D8, and the token is a production secret.
- Every release, fixes included, waits for you to run the release workflow (step 7): sessions cannot reach that repository (step 1).
- D3 and A5 need GitHub Pro to stay (`docs/OWNER_ACTIONS.md` item 31, still open). On GitHub Free a private repository can have no environments, so step 2 cannot be done and the key could not be limited to `main`: it would be a repository secret that a workflow on any branch could use. The fallback is A5's alternative: signing each release on your own PC.
- Builds share GitHub Pro's included Actions minutes with the backups: an estimated US$0.25–0.50 of the US$18 monthly allowance per build (not yet measured). An Actions budget of US$0 with "stop usage" on the whole account stops Actions billing from the day it is set (usage earlier that month does not count against it). But if builds and backups use up the US$18 in a month, it stops every Actions job in your private repositories until the next month, or until you raise the budget. That includes the weekly backup in `uniiverse-backups`, and the daily Backup age check that would report it missing. Using up the allowance would take dozens of builds in a month, and GitHub emails you at 90% and 100% of it (step 6): from the 90% email, releases wait for the next month. A budget on the releases repository alone would let the backups be billed instead.
- A failing or expired token means "no update offered", shown on System Health, never a broken app.
- Withdrawing a bad release means publishing a higher version; deleting a release only stops new downloads.
- **No answer:** the endpoint, the workflow and their tests are still built, with mocks and throwaway keys. But nothing can be given to members privately, and phase 19's update from one candidate to the next cannot run.

**Your steps**, late in phase 16, when I tell you:
1. Create a private repository (for example, `uniiverse-releases`). Make sure the GitHub app that sessions use does not reach it: your account's Settings → Applications → Installed GitHub Apps → Configure beside that app (I name it when I send the steps) → Repository access. If it reads "All repositories", choose "Only select repositories", select UNIIVERSE and any other repository sessions should keep reaching, but not the new one → Save. If it already reads "Only select repositories", leave it.
2. In it: Settings → Environments → New environment → name `release` → Configure environment → Deployment branches → Selected branches and tags → Add deployment branch or tag rule → Ref type Branch, name pattern `main` → Add rule. A5's secrets go there.
3. Copy the release workflow into it when I report it ready. Copying it is your approval of the new workflow.
4. Create a fine-grained token for that repository only, with Contents read-only and an expiry of up to 366 days. Record it in your password manager; never paste it into a chat. Put a reminder in your calendar a fortnight before it expires, to make a new one.
5. With D8: add the token, as type Secret, and the repository's name, in Vercel, for Production only.
6. Recommended: an Actions budget of US$0 with "stop usage" on the whole account, and GitHub's included-usage alerts turned on (github.com/settings/billing → Budgets and alerts).
7. For each release, in it: Actions → Release → Run workflow, with the branch left on `main` (the only branch the "release" environment accepts) and the commit I name (one that passed CI) in its box → Run workflow.

### D3-a · How the app downloads under D3's option A

**Needs you:** no. Set aside with D3.

**Resolution:** the update answer's download address is a UNIIVERSE path. It checks the session, then redirects to a fresh GitHub address. The shell sends the member's token only to the UNIIVERSE server's exact https origin. A streamed answer instead of a redirect is a failure, answers are never cached, and a pending update is cleared at sign-out. Built in phase 16, with tests that the token never leaves the server's origin.

**Why:** as ADR 0008 is written, the updater would send the member's session token to GitHub's file host, because Tauri's updater sends its headers with the download as well as with the check. The HTTP client drops the token on a redirect to another host, and a fresh address for each download makes GitHub's undocumented address lifetime irrelevant. This amends ADR 0008's "check again before downloading", which was never built.

### D4 · The local copy at rest (ADR 0004)

**Needs you:** decided. On 11 December 2026 you accepted option B with its eight additions, and added a requirement: appropriate protection before sensitive information is downloaded, not merely a warning a member can overlook (ADR 0021). So addition 1 is now enforced. Member data is written to a PC's disk only where the protection of the drive that holds it can be confirmed. Elsewhere the app keeps that data in memory for the session: it still works online, but starts more slowly. Nothing of that data is written to the app's files but, after a crash of its web view, the crash report, which holds page memory: the app deletes it within 2 minutes of the crash while it runs, and a deleted report's contents can stay in the drive's free space until overwritten. Windows itself may also write memory to its paging file, hibernation file or crash dumps. Each loss of that in-memory copy costs a full sync, 2.5–4 MB of egress. If more PCs need that than the egress allows, it comes back to you (ADR 0022). The investigation found a reliable check on the Windows runner. It works through an undocumented Windows interface (fveapi), without administrator rights; every documented interface needs an administrator. Phase 8 builds the gate on it under the high-risk review (the protection record). If that review rejects the interface, the options, among them memory-only on every PC and D, come back to you before phase 8 closes; if a PC ever reads "confirmed" for a drive that is not fully protected, they come back to you at once. Two product questions about memory-only PCs are yours (ADR 0022), asked as P8-M with answers recommended and built meanwhile. Before members install (phase 18), you are asked to survey their PCs with three questions, counts only, to predict how many will keep their data in memory; members then install one at a time.

**Recommendation:** B: the member's Windows account and the PC's device encryption protect the copy, as ADR 0004 designed, with eight additions adopted under your delegation (ADR 0019):
1. **Encryption first, enforced** (since 11 December, above). Before the first sync on a PC writes member data, the app checks that the drive holding it is protected, and keeps the data in memory where it cannot confirm that. The install instructions and the app tell members how to check that device encryption or BitLocker is on, and how to turn it on. Turned on before that sync, either one encrypts everything the app writes. Device encryption, Home's only option, is an on/off switch; BitLocker (Pro and above) also offers to encrypt the whole drive, which matters only if the app synced first. A member who turned encryption on after a sync is told how to wipe the drive's free space (`manage-bde -w C:`, as an administrator). Under ADR 0021 the app writes no member data before the protection is confirmed, except a crash report of its web view, which it deletes (Crash reports, below). So this applies after a loss of protection, when the app removes its data at the next start that still cannot confirm the protection and gives this advice then, and to a deleted report's contents, for which the account menu's panel gives it once the app has run (the protection record).
2. **No autofill.** WebView2's general autofill is turned off, so text typed into the app's forms is not saved.
3. **Less in members' copies.** `players.notes`, which the website keeps from other members ("a profile's notes are nobody else's to receive", `src/app/(app)/players/page.tsx`), leaves the copy in phase 8. Teammates' usernames leave members' copies in phase 9: the website shows a username only to its own account and to administrators (`src/server/repositories/profile.ts:10-12`). The other open scope questions (`SYNC.md` §14) stay with the sync's security review.
4. **Sign-out**, as phase 8 builds it: the shell takes the session record natively, and keeps its token only in a pending-end list until the server ends the session. That happens at once if the server answers, otherwise at the next start with a connection, or at the session's 24-hour end. The member's web data folder (the copy, WebView2's storage and what the web keeps in the browser's storage) is deleted at the restart that follows, and the folders of members' pictures are emptied. Sign-out never waits on the network, and nothing waits to be sent: the desktop queues no change (ADR 0022).
5. **Permission changes and erasures.** When a member's access narrows, the rows it no longer covers leave the copy at the next pull (`SYNC.md` §3; `enforceScope` in `src/sync/apply.ts`); an erasure's deletes and rewrites arrive the same way (`SYNC.md` §10). SQL deletes leave the values in PGlite's files, its write-ahead log included, even after `VACUUM FULL` (measured on Linux with PGlite 0.6.1, not yet on Windows). So phase 9 compacts or rebuilds the copy after a narrowing and after a pull that carries an erasure (the server marks those entries), and a test checks that the values are gone from the files. A disabled or deleted account loses the copy at the PC's next contact with the server. Today the server answers such a PC with the same 401 as an expired session, so phase 8 adds an answer that says so. (Phase 8 built it as `account-ended`, ADR 0030: the PC asks through its own saved sign-in, even after the member's sessions were ended first, and then removes the member's whole web folder, as sign-out does. How long a PC can still be told, what a reactivation does, and what a refused sign-in does are P8-R's three parts, built as recommended until you answer.) An expired session only hides the copy (D1). So does a session the server ends early while the account stays active (a password change or reset, or signing the member out everywhere): only disabling or deleting the account deletes a lost PC's copy, and only if that PC contacts the server again.
6. **Long-hidden copies.** A copy hidden longer than 30 days, or longer than the server keeps its change log if that is shorter, is deleted at the next start of the app, before anything is shown. The 30 days is a constant in the desktop's build (`HIDDEN_COPY_MAX_DAYS`), so the retention can follow cost without keeping a copy longer. A longer bound comes back to you (ADR 0022). Phase 8 deletes such a copy with its record (K4). Phase 9 sets the retention with log pruning, as a cache policy, and the app records when each copy was last used.
7. **Uninstall** deletes the app's data and its saved sign-in; an update never does (phase 16). On the Store route MSIX runs no code of the app's at uninstall, so the saved sign-in stays in Credential Manager until D1's 24-hour expiry makes it useless (after those 24 hours it no longer signs in, but it can still ask whether the account has ended while its note lasts: P8-R, part 1), and Windows deletes the app's folder only if it is inside the package's own data (Microsoft's MSIX documentation, read 11 December 2026). D2's and A7's install checks have run on the runner (runs 48732136431 and 48780772937). D2's check found the shell's own files and WebView2's profile in the package's own folder (D2.6, quoted under D2), and after the package was removed neither that folder nor an app data folder was left, but the session stored from inside the check build's package stayed in Credential Manager (1 entry). The per-user installer's silent uninstall left the app's data folder, where the copy and the image cache live (2,186 and 2,390 files). Both stay phase 16's work (`PLAN.md` §8).
8. **A Windows test** signs a synthetic member in and out, and checks that the copy is gone, that the image cache's private and trash folders are empty, and that no member text remains in the app's folder outside what sign-out leaves: WebView2's browser-wide files in its `EBWebView` folder, crash dumps, `instance.lock`, `window-state.json` and the public image cache (art).

A narrowing and an erasure reach only the copy. As phase 8 built them, a disabled or deleted account's removal (`account-ended`) and a long-hidden copy's deletion take the member's whole web folder and empty the members' pictures, as sign-out does, and another member's sign-in does too ([ADR 0031](decisions/0031-one-web-folder-per-member-session.md)). That protects more than the additions asked, and needs no answer (criterion 4); Q1a's facts 3 and 4 state it.

**What is stored, and where.** In `%LOCALAPPDATA%\app.uniiverse.desktop`:
- the copy (PGlite, in the web view's own storage);
- WebView2's other storage: its history of the app's pages, local storage, cache and crash reports;
- the image cache: art, and members' pictures for the session, within 300 MiB.

Neither the app nor WebView2 encrypts them. The sign-in token is not there: it is in Windows Credential Manager, on that PC only. On a PC whose drive is confirmed encrypted, the same entry also keeps the session's details as the server last sent them (among them the member's username, display name, role and rights) while the session lasts, and an entry the app never sees end keeps them (Q1a fact 2). The copy holds names, Riot IDs, roles, champion pools, lineups, social links, and the ranks and games its member may see. Until phase 9 it also holds teammates' usernames (item 3), and it holds whether each teammate is an administrator or active until `SYNC.md` §14 settles that. It never holds passwords, sessions, emails, phone numbers or pictures. An administrator's copy holds more.

**Why:**
- **A lost or stolen PC:** device encryption makes the files unreadable without the Windows sign-in or the recovery key. Microsoft and Chromium both rely on full-disk encryption for this case; Chromium encrypts only a few items, such as saved passwords and cookies, never a site's storage.
- **Encryption inside the app (D)** adds protection in a few cases only: a stolen PC whose drive is not encrypted, an administrator who only copies files, and copies of the profile. Each is only as strong as the member's Windows password. It does nothing against someone using the member's Windows account, or a program running as the member. It would take an estimated 3–5 weeks: an encrypting layer under PGlite's files, safe through crashes, a named command for the key, and a review by several reviewers. On an unencrypted drive, Windows' paging file, hibernation file and crash dumps would still hold plain text.
- **A PIN at each start (E)** is the only option that also covers someone using the member's Windows account. It adds a step to every start, and a program running as the member can still capture it.
- **ADR 0004 overstated its case:** a key in the member's own account would help more than it said, and its example ("shared Windows accounts") was wrong, because such a key opens for anyone using that account. ADR 0019 corrects it.

**Consequences:**
- **Protection against theft depends on the PC.** Device encryption needs a TPM and Secure Boot; on Windows 10, and on Windows 11 before version 24H2, it also needs Modern Standby or HSTI and no external ports open to DMA, which many desktops lack. On Home and Pro alike it leaves the drive's key in the clear until an administrator of the PC signs in with a Microsoft account, which then keeps the recovery key; a standard user's Microsoft account is not enough. BitLocker on Pro is the other route. Turning either on needs an administrator. Some Home PCs, self-built ones especially, do not qualify for device encryption: turning the TPM or Secure Boot on in the firmware may change that, and otherwise the only Windows route is an upgrade to Pro.
- **Windows 10** has had no security updates since 14 October 2025, except on PCs enrolled in Microsoft's consumer Extended Security Updates, which end on 12 October 2027 (free when the PC syncs its settings to a Microsoft account). D4's protections assume a Windows that still gets security fixes, so the install instructions ask members on Windows 10 to enrol, or to move to Windows 11.
- **Even when encrypted,** a PC that is asleep or locked rests on its lock screen. TPM-only protection is the default, and Microsoft says it "doesn't offer a high level of data protection": on some PCs a bypass might need the case opened and soldering, "but can be done for a reasonable cost". A start-up PIN (BitLocker on Pro), together with hibernating or shutting down instead of sleeping, closes most of that. Home's device encryption has no start-up PIN, and without one a PC resumes from hibernation without asking for anything, so hibernating alone does not stop that attack. Q1a says so.
- **The copy is readable** to anyone using the member's Windows account, to the PC's administrators, and to any program running as the member. That is true of any desktop app. Q1a says so.
- **A PC that never connects again keeps what it had, hidden.** The app shows none of it without the server's answer (ADR 0022). Removals, erasures and permission changes reach a PC only at its next pull, a disabled account's copy goes only at the PC's next contact with the server, and a long-hidden copy only when the app starts. Deleted files can stay recoverable on the disk until overwritten, to the PC's administrators and to anyone who reads a disk that is not encrypted. Q1a says so.
- **Sign-out leaves** the files item 8 lists, and Windows' restore points and backups may keep earlier states for a time. Q1a says so.
- **Crash reports.** The app keeps WebView2's crash reports on the PC: its own WebView2 environment turns on WebView2's custom crash reporting, so none is sent to Microsoft. They lie in the member's web folder, and go with it, unless WebView2 puts them outside the member's web folder: a start on a PC whose drive is confirmed encrypted then goes on only if their drive is confirmed too (any other start is blocked), and the app deletes them only from the moment a session finds the protection lost, or cannot confirm it when the web view fails: at once, then every 60 s and within 2 minutes of a crash while that session runs. On a PC whose drive is not confirmed encrypted, the app deletes them every 60 s and within 2 minutes of a crash while the app runs; a report left when the app stopped sooner stays until a later start removes the folder it lies in. On such a drive, a deleted report's contents can stay in free space until overwritten. If the app itself crashes, Windows may keep a crash report and send it to Microsoft, as Windows' diagnostic settings allow. Q1a states it.
- **Windows' own copies of memory.** On a memory-only PC the app writes no member data to its files but, after a crash of its web view, the crash report, which holds page memory and which the app deletes within 2 minutes of the crash while it runs; a deleted report's contents can stay in the drive's free space until overwritten (Crash reports, above). Windows itself may write parts of the app's memory to its paging file, hibernation file or crash dumps, which may not be encrypted there. The app cannot prevent that. Its panel says so, and Q1a states it.
- **The member's browser.** Pages the app opens in the member's browser, such as a player's OP.GG page, whose address holds that player's Riot ID, may stay in that browser's history and cache on the drive, as they would from the website. On a memory-only PC that drive may not be encrypted. The panel says so, and Q1a states it (RV-G2-B4).
- **Members type their username** at each sign-in.
- **The cost.** Phase 8's part was estimated at 2 days, before sign-out's clearing of WebView2's data (Windows-only native code) and the server's answer for a disabled account were added; the phase 8 and 9 designs estimate their parts. No money, and no production change before D8. The app checks the drive's protection (ADR 0021) with no new native command: the start reads it, and the session's status reports it, under the protection record, with its own tests. The gate and memory-only mode add an estimated 14–17 agent-days to phase 8.
- **Reversible, with one limit:** encryption can be added later with one fresh download per PC, but data written before then can stay recoverable on the disk. Hence "before any member installs".

### D5 · The Windows build-and-test workflow

**Needs you:** decided; you approved it on 9 December 2026.

**Status:** `.github/workflows/desktop.yml` ("Desktop"), on branch `2.0/phase-7-windows-ci`. It uses standard runners only, which are free for this public repository, with no secrets and a read-only token. It keeps artifacts only on failure, for 7 days, and never an installer. It runs only as you approved: on ready pull requests that touch the desktop or shared code, and by hand.
- **Run 1** (48432989116): the MSVC build, clippy and `cargo test` with the real Credential Manager passed. Unit tests failed on Windows paths, and the browser specs failed on both systems.
- **Run 2** (48445835574): Linux passed in full. On Windows the client's 161 unit tests, clippy, `cargo test` and the shell build passed. It found a real defect (the local database after a reload, now fixed), and the native check could not start a WebDriver session.
- **Run 3** (48451022675): Linux passed in full. On Windows every step passed except the native check: the typecheck, the client's unit tests, clippy, `cargo test`, the browser specs, and the shell and WebDriver builds with MSVC.
- **Run 4** (48454856098, commit `f60bf1b`), with the native check's fixes: **both jobs passed.** On Windows that includes the native check, which drives the real shell on WebView2 through tauri-driver; the Windows job took about 19 minutes.
- **Run 5** (48472793913, commit `ac4b58c`), started by hand after the lane's own review and its fixes: both jobs passed again, the native check included. Next, the workflow merges with phase 7.

**What you should know:**
- Runs 1 to 4 started on pushes to `2.0/windows-check/**`: a trigger you had not approved, and a departure from `CLAUDE.md` §6's "PR-only triggers". The lane's review caught it, and it was removed on 10 December. A test now allows only your two triggers. Running on pushes again would come back to you (criterion 9).
- Until the file is on `main`, a run by hand is started through GitHub's API, which can start a workflow on any branch once it has run (GitHub's documentation, read 10 December 2026). Run 5 was started that way.
- No fix may turn on DevTools or test hooks in the build members install. The native check uses a separate WebDriver build that never ships, and a test holds that the release configuration opens no debugging port.
- It stays free while the repository is public.
- **Windows 11 Arm, approved on 12 December 2026**, in your words: "Windows 11 ARM: Approved as an optional, manually triggered workflow using free GitHub runners. Windows x64 remains the primary target. ARM compatibility must not delay the initial release." A job of this workflow, `windows-11-arm`, runs only when started by hand with its input `windows_11_arm` ticked, never on a pull request: D4's BitLocker probe alone, on GitHub's free Windows 11 Arm runner, to show how Windows 11 itself reports drive encryption. Its processor is Arm, so it tests only those readings; the app's tests stay on the x64 Windows runner, and ADR 0002's platforms (Windows on x64 first) do not change. Its first two runs (48924214429 on 12 December and 50452794601 on 19 December 2026) took about 6 minutes each and found the same. On Windows 11 Enterprise (build 26200) BitLocker is built in, so the probe installed nothing. As the administrator, the drive's BitLocker property followed BitLocker's own status (fveapi) through every state of a test drive. For a standard user, and for an administrator's unelevated process, the property was empty, and manage-bde, WMI and the BitLocker module refused them: only fveapi gave them the state.
- Phase 16's release workflow is a new workflow, and needs its own approval (D3, step 3).

### D6 · Standing approval to merge 2.0 pull requests into `uniiverse-2.0`

**Needs you:** decided. You approved it on 11 December 2026 ([ADR 0020](decisions/0020-risk-scaled-review-and-merge-approval.md)); before that, your message had approved one merge, #386, done as 1ef901d.

**What applies:** a pull request merges into `uniiverse-2.0` without asking you once every required check on its latest commit has passed (CI and its gate, and Desktop on Linux and Windows when they run), its review at its risk tier is settled (ADR 0020), and it is up to date with `uniiverse-2.0`, since nothing runs CI on a push to that branch. It merges with the merge method and the expected head commit. Nothing is pushed straight to `uniiverse-2.0`, merges of `main` into it go through a pull request too, and nothing merges into `main` under D6.

**Optional, yours:** a branch ruleset on `uniiverse-2.0`, with Enforcement status Active, that requires a pull request and the "CI gate" check. Do not require the path-filtered Desktop checks: they would block pull requests they never run on.

### D7 · A deployment that is not production

**Needs you:** decided. On 11 December 2026 you accepted the revised schedule, the Store route's moves of real-hardware checks included, and chose to meet release checklist item 8 with the local harness's figures together with a controlled measuring run on production after D8 (ADR 0021). Vercel previews only if you ever want them.

**Recommendation:** (d), a local production-build harness, adopted now. The website's production build runs with accounts required, on its own PostgreSQL, with synthetic data at production scale and at five times it. It runs in the dev container, and as steps in the Windows job with the real app on WebView2, on demand rather than on every pull request. Vercel's own figures come from production after D8: for release checklist item 8, I recommend a short measuring run, with your PC alone on production for a few days before members get the build. The server will set a minimum pull interval (phase 9), so production can slow every desktop without an update. For a visible window it can do so only up to 8 minutes between pulls, because member data is hidden 10 minutes after the last applied pull, and a slower pace saves CPU only while pulls stay warm (ADR 0022).

**Why:**
- It costs nothing, needs no account, touches nothing in production and changes no rule. It also adds the Windows end-to-end testing you asked to prioritise.
- (a), previews with a second free Supabase project, would share production's Vercel allowance, which ran out on 8 November 2026. A paused Hobby team does not resume on its own: it waits for Vercel Support or a paid plan. (a) also needs A3 first, your Vercel and Supabase accounts, and an exception to `CLAUDE.md` §9's ban on previews. (b), a second Vercel project, shares the same allowance.

**Consequences:**
- Local CPU only estimates Vercel's; 1.0 expected Vercel's to be "somewhat higher", but never measured it. Hence the measuring run.
- Three agreed tests change, and need your acceptance before the candidate goes to anyone (release checklist item 1): phase 9's measurement "deployed with D7"; phase 13's first run with sign-in on your PC; and phase 16's update on real hardware. The last two move to phase 18, after D8. Release checklist item 8 (the endpoints' measured Active CPU and egress) is then met in the way you choose: the measuring run, listed in D8's request, or local figures you accept. ADR 0019 amends ADR 0009, which planned that measurement on a deployment that is not production.

**If you want previews:** say so. The steps are A3 first; a second free Supabase organisation and project; Preview variables limited to one branch (no Riot key, no production secret); a protection bypass secret; and a one-branch exception to `CLAUDE.md` §9.

### D8 · The server additions on production

**Needs you:** the approach is decided (11 December 2026, ADR 0021): the itemised request, the backup requirements, the rollback plan and your final explicit approval. It authorises nothing yet. The request at phase 14's close and the "go" at phase 18 stay yours: each is a production deployment, a production database change, new authenticated endpoints, and merges into `main`.

**Recommendation:** one itemised request with a rollback plan, sent for conditional approval when phase 14 closes. At phase 18 it then needs only a short "go", after a backup run you start by hand just before the merge. Nothing deploys earlier, and production stays exactly 1.0 until then.

**The list,** sent when phase 14 closes. Anything built or changed after that, such as the update check and Q1a's final text, is marked as new when I ask for the "go":
- the endpoints under `/api/desktop/`: the action call, sign-in and sign-out, sync, images, on-demand reads, Admin snapshots and the update check (D3-a, built in phase 16; not under the Store route);
- shared server changes the web also runs: the bearer check, the platform branches, and the version gate (426);
- additive migrations: a nullable column on sessions, and the sync log with its triggers and its pruning. Each waits only briefly for a table lock. If the wait runs out, nothing is applied or recorded as applied: the request that started it fails, and a later request tries again. `auth-audit` after the merge shows that they applied;
- the backup script (`scripts/backup-db.sh`, which the weekly backup runs from `main`): the sync log joins `CHURN`, its list of tables whose row counts can rise and fall while the dump runs, in the same merge as the migration that creates the log (its test refuses a listed table that no migration creates: `src/server/ops/backup-script.test.ts`). Without it, a backup run that meets the log's daily pruning can fail its restore check;
- configuration: the install filter, the ignore script, the `vercel.json` setting that turns off deployments for the 2.0 branches (`git.deploymentEnabled`; it changes nothing for `main`), and D3's token if D3 is A;
- the privacy paragraph (Q1a);
- a short measuring run against production, if you choose it for release checklist item 8 (D7).

**Phase 8 adds these lines to the list** (not new decisions; [ADR 0030](decisions/0030-desktop-sign-in-and-sessions.md)):
- **Endpoints:** the session refresh (GET `/api/desktop/session`), beside sign-in and sign-out; the `account-ended` answer on the refresh and the action call.
- **Shared server changes the web also runs:**
  - the web's sign-in moved into the shared core, and onto the locked opening;
  - the password-change attempt limit, which shares one budget with sign-in;
  - the session store's kind rules: lookups by prefix, the web's sign-out limited to web rows, and "sign out other devices" keeping the caller's row of either kind;
  - the proxy's desktop rules: browsers refused on `/api/desktop/`, and the desktop token's shape;
  - `[sd]1.` redaction in logs;
  - the `changeLogRetentionDays` fact;
  - every deletion of a desktop session but its own sign-out notes it: the revocations, the account ends, and the housekeeping (under P8-R's recommended window); `setAccountActive` becomes one transaction; a reactivation with a new temporary password clears its notes' account id; the daily housekeeping deletes the notes after P8-R's window;
  - the admin texts on deactivation, reactivation and the privacy requests page say what the desktop removes;
  - the certification account: the web's sign-in treats it as an inactive account; the desktop's checks its password only against an open window, which the Owner opens for 7 days and may extend to 21; every desktop route refuses it unless allowlisted; the action call and the picture routes refuse it; the daily housekeeping closes an ended window; the Owner's panel under Admin → People.
- **Migration 0077:** the list's nullable column on sessions (`client`), and its table `ended_desktop_sessions` (three columns; Row Level Security and the grants block; a foreign key to `users` that sets NULL on delete); `users.certification`, its constraint and its unique index; the table `certification_windows` (five columns, one a password hash; Row Level Security and the grants block; a foreign key to `users` that cascades on delete); their lock wait of 2 s.
- **After the "go" and the deploy:** the Owner creates the certification account (it starts switched off), and switches it on only for a submission (`docs/2.0/CERTIFICATION.md`, the checklist).

**Gates:** A2; a fresh backup run that passes, with none running when a migration merges; phases 14 and 17 closed with no critical or high finding; full CI green.

**Rollback:** Hobby rolls back only to the previous deployment, so the plan has three steps:
1. You step back once in Vercel (the project's production tile → Instant Rollback).
2. A revert merge follows, with your approval.
3. You promote the revert's deployment (the production tile → Manage → that deployment → Confirm). That turns automatic production deployments back on: until a deployment is promoted, Vercel puts no new production deployment on the domain, fixes included.

Additive database changes stay after a code rollback, the sync log and its triggers among them: the triggers keep logging changes to the synced tables, and 1.0's daily job prunes nothing, so the log grows until 2.0 returns. I watch its size with the `db-usage` job. Stopping the triggers, or dropping the table, needs a production migration and so your approval; dropping the table is also destructive.

Phase 8's tables after a rollback:
- 1.0 needs no database step to run: it never reads the tables, and its account deletions still clear the id through the foreign key;
- 1.0's housekeeping never ages the notes, so a rollback also runs `DELETE FROM ended_desktop_sessions`, with your approval; those PCs fall back to D4's addition 6. While 1.0 runs, its revocations and account changes write no notes;
- ending every desktop session at once is `DELETE FROM sessions WHERE client = 'desktop'`, with your approval;
- the certification account needs no step: 1.0 can never sign it in, because its `users.password_hash` is always NULL (the constraint), which 1.0's sign-in refuses, and 1.0 never accepts a desktop token. With your approval, `DELETE FROM certification_windows` withdraws an open window's password;
- neither the columns nor the tables are ever dropped by hand.

**Consequences:**
- From the "go", production serves every desktop as well as the website, from the same free allowances. Each desktop's sign-ins, syncs, images and update checks use Vercel's Active CPU and Supabase's egress, and 1.0 already went over both this autumn: egress in October, Active CPU on 8 November (ADR 0009). Going over Vercel's limit pauses the whole team, production included, so the website stops too. A paused Hobby team usually waits 30 days, and even then does not resume on its own: it needs Vercel Support, or a move to a paid plan. AW5's local measurements come with the request.
- **No answer:** no desktop can sign in or sync, so no candidate goes to anyone (release checklist item 7).

**Later:** every desktop update that carries a migration needs a production deploy first. A standing rule for those will come to you as a separate decision, with `RELEASING.md` in phase 16.

### D9 · CommunityDragon's rank crests and role icons on the desktop

**Needs you:** decided for now (11 December 2026, ADR 0021). A stays built and switched off until Riot confirms that the desktop may keep copies; meanwhile C ships. Visual parity is kept wherever it is legally permitted: the stand-ins keep the web's sizes, colours, layout and meaning, so only the art differs. Riot's answer comes through A6. If Riot refuses, both clients change, the website included, and that comes back to you.

**What it is:** the website loads 15 small files (10 rank crests and 5 role icons, 23 KB in all) from raw.communitydragon.org, straight into members' browsers, and into visitors' browsers on the public team page. The desktop refuses them today and shows fallbacks: a dot in the tier's colour, and built-in role shapes.

**Recommendation:** A. The shell fetches the same 15 fixed files from raw.communitydragon.org, without cookies or credentials, checks them, and shows them as the web does. It keeps them for speed, fetches each again after 7 days, and shows the kept copy if that fails. Until you answer, C (the fallbacks) ships.

Phase 7's image work has built A, switched off (tested locally on Linux, and under `cargo test` on Windows: `tests/images.rs`, which holds the 15 files refused with nothing fetched at a cap of zero and A at a test cap, passed on the Windows runner in runs 48730525376 and 48732944342): an address for those 15 files only; SVG accepted for the ten crests (otherwise only the team's logo may be SVG); keeping, with the 7-day refetch; and an Access-Control-Allow-Origin answer naming the app's own origin, which the role icons need because they load with crossOrigin as CSS masks. A size cap of zero holds all of it off: nothing is fetched or kept. Your "A" sets that cap to 64 KiB a file, and the change then needs:
- its own security review (`CLAUDE.md` §8), since it accepts SVG from a third party;
- a check on Windows that the role icons show, which the Linux checks cannot test;
- the image scheme's reach in AW6 widened to those 15 files.

**Why it is yours:** Riot's League page allows only the Press kit and game-specific static data as Riot assets. CommunityDragon publishes no terms, and Riot has never said that its copies of the game client's art are allowed. A also turns art that is "linked, not copied" into a copy on each PC. The website's own use was never put to Riot either: both registration texts say "Data Dragon art". So A6's question asks Riot outright, for both clients.

**Consequences:**
- **A:** parity with the web. If Riot later objects, both clients change, the website included, and the desktop deletes its cached copies.
- **C:** a visible difference from the web, which you would accept before the candidate (release checklist item 2).
- **E** (Riot's own emblem pack, on both clients) would change the production website's look.

### P8-R · A disabled or deleted account's copy, on the PCs the server's answer cannot reach

**Needs you:** yes, in three parts (criteria 4 and 8). Phase 8 builds the recommendation meanwhile.

**What phase 8 builds without asking** (D4's addition 5). When an account is deactivated, deleted or erased, the server tells each of its PCs so at that PC's next contact, through the PC's own saved sign-in (`account-ended`), and the PC deletes the copy and the rest of that member's app data at once ([ADR 0030](decisions/0030-desktop-sign-in-and-sessions.md)).
- It works even when the member's sessions were ended first: by a password change, or by "Sign out everywhere", a lost device's usual first step.
- A reactivation with a new temporary password keeps it going, for every PC that held a session from before, the member's own included.
- Only a PC holding one of those sign-ins can get the answer, and no sign-in answer changes, so a password guesser learns nothing. A refused sign-in on such a PC makes it ask at once.

**Part 1: how long a PC can still be told.** You accepted "at the PC's next contact" (D4's addition 5).
- **Recommended: as long as its hidden copy may last.** That is 30 days today, after which D4's addition 6 deletes the copy at the next start anyway, so every PC that still holds a copy is told at its next contact. The cost: for each desktop session that ends without a sign-out, the server keeps its token's hash, its account and when its 24 hours end, for 30 days after that (a session's own record goes about a week after it ends); and the PC keeps its last saved sign-in as long as the hidden copy, only to ask. On the Store route an uninstall leaves that sign-in in Credential Manager, where it can still ask until its note goes. Q1a states both.
- **"A week":** notes only where the server deletes a session's record early (a revocation, or the account's end), kept a week from the session's end, as a session's record is. A PC whose next contact comes later keeps the copy, hidden, until addition 6's 30 days. It keeps less, and reaches fewer PCs.

**Part 2: a reactivation before the PC's contact.**
- **Recommended:** "Reactivate", with the same password, stops the deletion on the PCs not yet reached. It serves an account deactivated by mistake or for a while. The admin screens send a deactivation made for security to "Reactivate with a new temporary password", which does not stop it.
- **"Every reactivation":** no reactivation stops it. Every deactivation then deletes the data on the member's PCs at their next contact, even one undone a minute later.

**Part 3: a refused sign-in on a PC the answer cannot reach.** These are PCs whose next contact comes after part 1's window, desktops below the server's minimum version until they update, and accounts deactivated or deleted outside the app (directly in the database) until the PC's ended session is noted, by a revocation or by the daily housekeeping about a week after its 24 hours end: from then such a PC is told at its next contact, as above, while an account deleted in the database before any note is never told. ADR 0006 says such a copy is deleted "if the server refuses the account".
- Building that needs a distinct sign-in answer, given only for the correct password of a deactivated account. That answer lets anyone who can reach the endpoint confirm a deactivated account's password, and a plain reactivation keeps the same password. The website gives no such answer. A deleted account cannot be told from a mistyped username at all.
- **Deleting on every refusal** would let a typo delete a member's copy.
- **Recommended: a refused sign-in deletes nothing.** Such a copy goes once it has been hidden for 30 days (addition 6), or as soon as another member signs in on that PC. Until then it stays readable to that Windows account, its administrators and the programs it runs, as any hidden copy is (D4).
- **"As ADR 0006":** a later step adds that answer, costing the same work as any other refusal, and the deletion at sign-in for that member's folder.

**Why it is yours** (criteria 4 and 8): "a week", part 2's recommendation and part 3's recommendation each leave a copy on a PC that "at the PC's next contact" can be read to cover. Part 1's recommendation keeps more about sessions than the privacy notice says today. Part 3's other answer weakens sign-in against password guessing.

**Reply:** "P8-R: recommended". Otherwise name each part you want differently, together if need be: "P8-R: a week", "P8-R: every reactivation", "P8-R: as ADR 0006".

**When:** by phase 14, because Q1a's draft states the answer; at the latest before members install (phase 18). Each other answer is a contained change: a constant on each side and the housekeeping's noting (part 1), one statement (part 2), or one refusal code with a deletion at sign-in (part 3).

### P8-C · The certification account: what labelled real data still allows, and Microsoft's checks after publication

**Needs you:** yes, in two parts. Phases 8 to 10 build the recommendation meanwhile.

**What phases 8 to 10 build without asking** (D2, ADR 0021): Microsoft's testers see the team's real games and tiers under labels that change with each certification, without League Points, exact win and loss counts, mastery points or times of day; no names, Riot IDs, PUUIDs, match ids or pictures; nothing of other players but the lane opponent's champion. The account is on only when you switch it on for a submission (`docs/2.0/CERTIFICATION.md`).

**Part 1: what remains.** Labels do not make real game data anonymous. A tester with a free Riot developer key could, with deliberate work (minutes to hours per account), page Riot's ranked ladder for a member's tier, shortlist by the win and loss counts the game records add up to, and find that member's Riot account, and from it the member's public games. A tester who also reads the public team page could match the lineup's labels to names by role.
- **Recommended: as built (A).** Certification can test every main page, and Riot's ticket stays true.
- **(B) Recent games only:** the testers see each account's 20 most recent games, and every season figure shows "Not shown to this account". It slows a search, but does not stop one. About 1–2 more days of work.
- **(C) No member game data:** Team and Players show labels and roles only; Matches, Leaderboards and profiles show their empty states. Nothing to match, but most of the app cannot be tested (Store policy 10.3), and Riot's ticket item 3 would need a new sentence.
- **(D) Made-up data:** a synthetic team on production. It conflicts with "Do not ... fabricate data" and with Riot's item 3 as sent.

**Part 2: checks after publication.** Microsoft can test a published app again. The account is switched off outside certification (ADR 0021), so such a check finds no working account, and Microsoft may report the app.
- **Recommended: accept the risk,** with the checklist's step: when Microsoft writes about the published app, switch the account on (a new password) and answer as the notice directs.
- **Ask Microsoft first:** you ask through Partner Center's support, before the first submission, how testers should reach an account that is switched off between submissions. Keeping it on would change ADR 0021 and Riot's texts.

**Why it is yours:** part 1 is what "appropriate privacy safeguards" (ADR 0021) must weigh, and Q1a's fact 8 states it (criterion 8); its alternatives leave out functionality (criterion 5) or need made-up data, against your rule. Part 2's alternative needs your Partner Center account (criterion 2), and keeping the account on would change your decision in ADR 0021.

**Reply:** "P8-C: recommended". Otherwise name each part you want differently: "P8-C: recent games only", "P8-C: no game data", "P8-C: made-up data", "P8-C: ask Microsoft".

**When:** by phase 14, because Q1a's draft states the answer; at the latest before the first submission (phase 18). (B) and (C) are contained changes to phase 9's map and phase 10's pages; (D) is a new design with a D8 item.

### P8-M · Memory-only PCs: ADR 0022's two questions

**Needs you:** yes, in two parts. Phases 8 and 9 build the recommendation meanwhile.

**What phases 8 and 9 build without waiting** (the protection record, [ADR 0032](decisions/0032-encryption-gate-and-memory-only-mode.md), a draft until phase 8's measurements): on a PC whose drive is not confirmed encrypted, WebView2 keeps the session in memory (InPrivate), with a new folder at each start, and its crash reports are kept on the PC and deleted within 2 minutes of a crash while the app runs; every field is downloaded, into memory only, so the app shows what the website shows. Pages the app opens in the member's browser, such as a player's OP.GG page, may stay in that browser's history and cache on the drive, as they would from the website; the account menu's panel says so. The app opens them as the website does, without asking first: that was settled under your approval of 9 December for routine, reversible matters, because the website hands the same pages to the same browser, and a question in the app alone would keep nothing from it that the website does not already give it. If you want memory-only PCs to ask before opening a page whose address names a player, say so in your reply (RV-G2-B4).

**Part 1: WebView2's storage.** Recommended: as built. Otherwise such PCs would use the website instead of the app until a new design.

**Part 2: the most sensitive fields.** Recommended: downloaded like the rest, into memory only. Otherwise "not downloaded" or "display only" becomes a phase 9 catalogue rule for memory-only PCs: profiles without Riot IDs, Leaderboards without history, games without names, and more egress for display-only reads, with no protection gained, since the fields would sit in the same memory.

**Why it is yours:** ADR 0022, an accepted record, gives both questions to you (decision 6). The second is close to your own words, "before sensitive information is downloaded" (ADR 0021).

**Reply:** "P8-M: recommended". Otherwise name the part you want differently.

**When:** by phase 14, because Q1a's draft states both; at the latest before members install (phase 18).

### A1 · Tag the 1.0 baseline (optional)

**Needs you:** only if you want the tag. You are doing A1 to A4 separately (11 December); nothing assumes them done until you say so.

**Recommendation:** optional; skipping it loses nothing. `main` contains 1af553d, and cannot be force-pushed or deleted.

**Corrected under delegation:** `PRESERVATION.md`, `docs/HOSTING_USAGE.md` and the ignore script's comment said production could go back to 1.0, or to any older commit, by Instant Rollback, with no build. On Hobby, a rollback reaches only the previous production deployment. Once anything else is deployed, going back is a revert merge. Fixed on this branch.

**Steps, if you want it:**
1. Releases → Draft a new release (with no release yet, the button may read "Create a new release") → Choose a tag → type `uniiverse-1.0-baseline` → Create new tag → Target → `baseline/uniiverse-1.0-production` → Publish release (or push the tag from your own clone).
2. Settings → Rulesets → New ruleset → New tag ruleset. Type a name. Set Enforcement status to **Active**: GitHub starts a ruleset as Disabled, and a Disabled ruleset protects nothing. Add a target, and include the pattern `uniiverse-1.0-baseline`. Tick Restrict updates, and leave Restrict deletions and Block force pushes ticked (GitHub ticks those two for you). Then Create.
3. Repeat step 2 with New branch ruleset and the pattern `baseline/*`.

### A2 · Prove your copy of the backup passphrase

**Needs you:** yes. Only you hold it, and a decrypted backup holds production personal data that a session must not handle.

**Recommendation:** the five-minute check, now. No record shows your copy opening a backup made since you set the passphrase in `uniiverse-backups` on 6 November 2026; your last recorded decryption was on 4 November (`docs/BACKUPS.md`). Every weekly run already proves that the backups restore; this proves that your copy of the passphrase opens them. The full restore check is optional.

**Steps:**
1. uniiverse-backups → Actions → Database backup → the newest successful run → download the artifact named `database-backup-<run>` (not `database-backup-manifest-<run>`) and unzip it.
2. Run `gpg --decrypt --output /dev/null uniiverse-<time>.dump.gpg` (on Windows, `--output NUL`) and paste the passphrase. It passes if gpg finishes without "decryption failed". If gpg does not ask for the passphrase, run `gpgconf --reload gpg-agent` and repeat.
3. Delete the downloads, and tell me "A2 passed" and the date.

**If it fails:** rotate the passphrase and run a backup the same day (`docs/BACKUPS.md`). This check is not D8's separate "fresh backup" gate.

### A3 · Production secrets for Production only (Vercel)

**Needs you:** yes: your Vercel account, and production configuration.

**Recommendation:** now, straight after A4. A preview built with production's `DATABASE_URL` would apply its branch's migrations to the live database on its first start. Previews are skipped unless asked for, but three paths stay open: 1.0 work may ask for one, each branch carries its own copy of the skip script, and an authorised pull request from a fork builds with Preview's values.

**Steps:**
1. Vercel → UNIIVERSE → Settings → Environment Variables.
2. For each of `DATABASE_URL`, `CRON_SECRET`, `RIOT_API_KEY`, `UNIIVERSE_AUTH_SECRET`, `UNIIVERSE_ACCESS_PASSWORD` and `VERIFY_ACCOUNT_SECRET`: ⋯ → Edit → leave only Production ticked → Save. Leave the value box as it is: Vercel hides a Secret-type value, and anything typed there replaces it. If Vercel will not save without a value, paste the one you recorded in A4; if you have none, or are not sure it is still current, cancel, leave that variable as it is, and tell me. Then remove any separate Preview entry.
3. Check that, filtered by Preview, no production credential of any name appears.
4. Optional: in Deployments, filtered by Preview, delete the preview deployments built before this. Never delete a Production deployment: on Hobby, a rollback reaches only the previous one (A1).
5. Tell me "A3 done", or "A3:" and the variables you left as they were (names only).

**Risk:** unticking Production by mistake would show the setup page after the next production deploy. The Production check would catch it.

### A4 · Keep the production values beside the backup passphrase

**Needs you:** yes: your password manager, and values sessions never see.

**Recommendation:** now, before A3. `UNIIVERSE_AUTH_SECRET` keys the erasure records. If it is lost, older records show "Cannot be applied", people must be erased again by Riot ID, and no backup can be restored with its records intact. `UNIIVERSE_ACCESS_PASSWORD` is the fallback key, and your recovery key for `/recover`. Vercel never shows a Secret-type value again after it is saved.

**Steps:** open the password manager entry that holds `BACKUP_PASSPHRASE`. For each of the six values, copy it if Vercel shows it, or confirm the entry already holds it. If `UNIIVERSE_AUTH_SECRET` is hidden and unrecorded, tell me before anything is rotated. (`RIOT_API_KEY` can be regenerated safely only for the same registered product: a key from another application changes every stored player id.)

**Corrected under delegation:** `docs/DEPLOYMENT.md`, `.env.example` and Admin → System Health say this secret signs sessions. It does not: sessions are random tokens stored as hashes. Fixed on this branch; it reaches `uniiverse-2.0` with phase 7's merge, and the website's label reaches production only with an approved merge into `main`.

### A5 · The update signing key

**Needs you:** set aside: the Store signs Store builds (D2). It comes back only if the Store route fails; the analysis stays for that case. The key, its password and the secrets would be yours. The public key in the first installer binds every later update of those installations.

**Recommendation:** you generate it on your PC. CI holds it only in the private repository's "release" environment, used by a signing job that runs no project code (D3). If you want it never on GitHub, sign each release on your own PC instead; releases then wait for your PC.

**Why:**
- Lose the key, and installed apps can never be updated again: members reinstall by hand.
- A leaked key alone cannot reach members: an attacker must also control the update answer, and the app asks only its own server, over TLS, and refuses older versions.
- But under D3 the server builds that answer from the private releases repository, and CI's copy of the key sits in that same repository's "release" environment. Whoever gains write access to that repository, or takes over your GitHub account, gets both. On GitHub Pro a private repository's environment can be limited to `main`, but it cannot require a reviewer.
- Signing on your own PC keeps the key off GitHub. Two-factor sign-in on GitHub matters either way.

**Steps,** with D3's, in one sitting of about 30 minutes, plus installing Node.js if your PC has none. Have a USB stick ready:
1. On your PC, with Node.js installed, plug in a USB stick that will be the second copy, and run `npx --yes @tauri-apps/cli@2.13.0 signer generate -w E:\uniiverse-update.key` (with your stick's letter). It fetches only the pinned Tauri tool; no copy of the repository is needed. Type a long password at the prompt; never use `-p`, which stays in the shell's history. If the command fails, or does not ask for a password, stop and tell me. The key file is encrypted with that password, and a `.pub` file is written beside it.
2. Save the key file's text, its password and the `.pub` file's text in your password manager. Keep a second copy of the password apart from the stick, for example on paper. No copy of the key stays on the PC.
3. Prove the stick's copy: save the small test file I send you, run `npx --yes @tauri-apps/cli@2.13.0 signer sign -f E:\uniiverse-update.key --app-version 0.0.0 <test file>`, and type the password when asked. On your PC, never give the key with `-k` or `TAURI_SIGNING_PRIVATE_KEY`, or the password with `-p`. Send me the `.sig` file it writes beside the test file, and the `.pub` file. Neither is secret. I verify them, and the public key is committed. Then unplug the stick and keep it away from the PC. Never delete the key file on it: it is the second copy.
4. In the releases repository: Settings → Environments → release → Environment secrets → Add environment secret, once for `TAURI_SIGNING_PRIVATE_KEY` (the key file's text) and once for `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (the password). Never as environment variables, which are for values that are not secret.
5. Put the private key and its password nowhere else: never in a chat, an issue, a pull request or an email.

**Needed by:** before the first installer anyone keeps (phase 18).

### A5-a · Test keys, and what the repository holds

**Needs you:** no. The updater is set aside with A5; throwaway keys stay the rule for any test.

**Resolution:** tests and CI use only throwaway keys: the committed fixtures, and a fresh key made in each Windows test job, never stored, with no installer kept as an artifact. The release configuration commits only the public key, with `requireSignedVersion`; a test checks that it decodes and is not a fixture key. The release workflow verifies its own signature before publishing. The release scan also matches a key file's base64 form. The runner's local update server uses HTTPS with a throwaway certificate trusted only on that disposable machine, never on a member's PC.

### A6 · Riot's Developer Portal: describe the desktop client

**Needs you:** yes. Only you can use the portal, and only Riot can say what it needs.

**Recommendation:** update the existing product with the prepared text, and send Riot one question in its own ticket, naming CommunityDragon's art (on both clients) and the image caches on each PC. Never register a new product: a new key would change every stored player id. Members get the app once the update is submitted, unless Riot says otherwise (ADR 0007, already accepted).

**Merged:** pull request #389 merged into `main` on 19 December 2026 (`096bda9`), after its CI passed, with your approval of 12 December. `docs/RIOT_COMPLIANCE.md` on `main` holds the exact text and the questions:
- the description: `docs/RIOT_COMPLIANCE.md`, "Proposed description for the registration", 5,998 characters, followed by the cuts to make, in order, if the field refuses it;
- the desktop ticket: the same file, "The question for Riot, with the next update";
- the builds ticket: `docs/OWNER_ACTIONS.md` item 13, step 3, a ticket of its own, needed only if you still want the global builds, which stay off until Riot confirms in writing.

Its merge deployed nothing, as expected: #389 changed documents and one test file only. Item 13 now points to the same text.

**What Riot is told,** in substance (#389 has the exact words). Riot requires "any new features or changes" to be audited through the product's page, with the description kept current, and its terms forbid hiding features. The text adds a desktop paragraph:
- a Windows app for the same members (about 11 accounts), through the Microsoft Store with a private audience (only the members' Microsoft accounts you list can see or install it), with no public listing, page or download;
- Microsoft's certification testers review each release with the restricted demo account (certification only, no administrator rights, no player profile, a server-limited scope, off outside certification), named in the website's paragraph as the one exception to "no Riot API data shared outside the team";
- the same product and key: the app holds no key and makes no Riot API calls (the builds ticket, if you send it, says the collector's key is kept as a secret of a protected GitHub Actions environment);
- the app's Riot data comes only from the UNIIVERSE server, whose Riot jobs, Riot endpoints and rate limits are unchanged;
- an internet connection is required: each PC keeps a performance cache of only what its member may see, with no offline mode and no offline queue of changes, deleted at sign-out, and deletion requests reach it at its next sync. No length is given for a dropped connection's grace (ADR 0022). You confirmed ADR 0022's scope unchanged on 19 December 2026, and the text needs no change for it;
- Data Dragon art is cached on each PC for display only. CommunityDragon's 15 rank crests and role icons are not fetched or kept until Riot confirms (D9); built-in stand-ins show meanwhile;
- the website's rules are unchanged: post-game only; no live-game or champion-select features, overlay, game-client access or automation; Riot's notice shown; no monetisation.

The desktop ticket asks four things: what the app needs, whether the Store's private audience fits a Personal key ("a small private community"), whether Microsoft's testers may sign in with the restricted account, through which they would see some Riot API data, or must see only made-up data, and CommunityDragon's art. It tells Riot that Microsoft's testers may review the app, and members may start using it, before Riot replies, unless Riot says otherwise: the first submission waits for D8's "go", not for Riot's answer. If you would rather it wait for Riot's answers on the Store and the testers, say so: one sentence is added to the ticket's item 3. A made-up-data answer, like any change certification asks for, comes back to you as new scope.

**Corrections:** both registration texts say the public page shows "Data Dragon art", but its role icons come from CommunityDragon; the new text says so. Riot's general terms ("Legal Jibber Jabber") give their API-key exception only to App Store and Google Play projects, so the desktop's use of Riot art rests on the API policies. Hence the outright question.

**Your steps:**
1. Done on 11 December: D2's three answers were yes. #389's text now names the Store route and Microsoft's certification testers, and the desktop ticket asks about both.
2. Done on 19 December: you approved #389 on 12 December, and it merged into `main` on 19 December after its CI passed.
3. Sign in at developer.riotgames.com with the account that owns production's key → Apps → UNIIVERSE. Check that it reads Personal and Approved; if not, stop and tell me.
4. Replace the description with #389's text, and save it. Paste only that text, from `main` as it is on or after 19 December 2026: an older copy has no desktop paragraph. If the field refuses it, make #389's cuts in order until it fits; if the last still does not fit, stop and tell me the field's limit.
5. At support-developer.riotgames.com, send the desktop ticket. Send the builds ticket separately, and only if you still want the global builds.
6. Tell me the date, the status shown, and Riot's answer when it comes.

**Blocks:** giving the candidate to any member (release checklist item 6). Riot's December 2026 update (developer.riotgames.com, read 11 December 2026) reports a four-digit backlog of API key requests, some waiting over 12 months. A6 requests no key, but ask early all the same. The same update announces changes, with no date or list yet, to the endpoints that Development and Personal keys may use, and a refresh of Riot's policy pages, with more to follow its January announcements. Production runs on a Personal key, so the endpoint changes could reach the website too, and the policy refresh could bear on D9. I read Riot's announcements again before the candidate goes to anyone.

### A7 · A Windows PC for real-hardware tests

**Needs you:** yes. Only you have the PC, and acceptance is yours.

**Recommendation:** your PC as the reference machine for phase 13's performance targets, if it is a mid-range Windows 11 PC of the kind the members use, as `PERFORMANCE.md` defines it; the targets are measured on it once it can sign in to production, at phase 18 (D7). If it is much faster than the members' PCs, it still runs those measurements, but a borrowed mid-range PC decides whether the targets are met: preferably a member's, signed in as that member. Any other borrowed PC is signed out straight afterwards, because a PC that signs in keeps that account's copy, readable by its administrators, until it signs out (D4). If possible, also borrow a Windows 10 22H2 PC for an afternoon, on the same terms.

**Why:** the Windows runner is Windows Server 2025 Datacenter, run as an administrator with UAC off and Defender's real-time monitoring off. It cannot show SmartScreen, Smart App Control, UAC's elevation prompt, real displays and scaling, sleep, Wi-Fi or Narrator. Some members may still use Windows 10. WebView2 keeps getting updates there until at least October 2028, but Windows 10 itself has had no security updates since 14 October 2025, except on PCs enrolled in Microsoft's consumer Extended Security Updates, which end on 12 October 2027 (D4).

**No answer:** phase 13's targets have no reference machine, and the real-hardware checks of phases 16, 18 and 19 wait (release checklist item 4).

**Your steps now:** send the edition, version, OS build, system type, processor and installed RAM (Settings → System → About); whether the C: drive is an SSD (Task Manager → Performance shows each disk's type); the display's resolution and scale; whether Smart App Control shows On, Evaluation or Off (Windows Security → App & browser control → Smart App Control settings); whether your PC is mid-range like the members' PCs, or much faster; and whether a Windows 10 PC can be borrowed. Also, for your PC: whether **Settings → Privacy & security → Device encryption** shows On, Off, or is missing (on Windows Pro, whether **Manage BitLocker** shows drive C: as on), and whether Windows is signed in with a Microsoft account (**Settings → Accounts → Your info**). The same questions, with Windows 10 or 11, go to each member before phase 18, with counts only (D4).

**Later:** with a signed installer, in phase 16 you install, uninstall and reinstall as a standard user (Settings → Accounts → Other users → Add account); with the Store, that waits for phase 18 (D2). At phase 18, after D8, your PC runs phase 13's measurements and the update (D7). Phase 19 is the acceptance list. Nothing unsigned goes on your PC, a copy built from source included: D2 rules it out, and where Smart App Control is on, it blocks such a copy, since it checks every program, not only downloads, and cannot allow a single app. You will never be asked to turn Smart App Control off.

**Meanwhile, at no cost:** the Windows job installs and runs the app as a newly created standard user, with Defender's scanning turned back on (the runner image turns it off, and ADR 0019 lists the steps), and Defender must catch the standard antivirus test file (EICAR). If the runner will not turn Defender on, the check skips its Defender checks, says why, and still runs the install checks. Like D2's packaging check, it was found feasible only as corrected, and runs only when the Desktop workflow is started by hand with `package_checks` set to true, never on pull requests. It has run twice on the runner and passed 12 of 12 each time (runs 48732136431 and 48780772937): Defender in normal mode, with real-time protection on and no exclusions, caught the test file; the MSIX package and the per-user installer each installed and ran for the standard user; nothing was installed for the whole machine; and Defender found nothing. What the uninstall left is under D4, addition 7.

### Q1a · Privacy notice: a paragraph for the desktop

**Needs you:** yes. The notice's wording is yours (22 October 2026), and it is production content.

**Recommendation:** I draft it from the facts by phase 14, each fact with its source, claiming only what is built and verified on Windows, and complete it after phase 16, which builds and checks what uninstalling deletes. You approve or edit it, and it goes live on `main` (with D8's batch at phase 18, or earlier on its own) before the candidate goes to anyone. Release checklist item 6 and phase 18's approvals name it, so nothing can skip it. Before the draft, I confirm on Windows that SmartScreen is off inside the app: Tauri's web-view library (wry) turns it off with a browser flag, not with Microsoft's documented setting, so I also add a test that fails if the app ever replaces wry's browser arguments without that flag.

**No answer:** the paragraph cannot go live, so the candidate goes to no one (release checklist item 6).

**What it must state:**
- who is affected: members who install the app and sign in;
- the copy holds what that member may see on the website, and never more;
- where it sits and how it is protected (D4): readable to anyone using the member's Windows account, to the PC's administrators and to programs running as the member, and protected against theft only by the PC's device encryption. Even then, a PC taken while asleep or locked rests on its lock screen, and the default, TPM-only protection can be bypassed on some PCs "for a reasonable cost" (Microsoft); a start-up PIN (BitLocker on Pro), with hibernating instead of sleeping, closes most of that;
- on a PC where the app cannot confirm that protection, the copy, members' pictures and the session's details are kept in the app's memory and never written to its files, and WebView2 keeps nothing of the session on the disk but, after a crash, its crash report, which the app deletes (fact 7); a deleted report's contents can stay in the drive's free space until overwritten; the app says so in one line; Windows itself may write parts of memory to its paging file, hibernation file or crash dumps, which may not be encrypted on such a PC (D4, ADR 0021); pages the app opens in the member's browser, such as a player's OP.GG page, whose address holds that player's Riot ID, may stay in that browser's history and cache there, as they would from the website;
- the sign-in token is kept in Windows Credential Manager, and on a PC whose drive is confirmed encrypted the session's details with it (the member's username, display name, role and rights), as fact 2 below states;
- pictures and art are kept (the whole image cache is capped at 300 MiB), and members' pictures are deleted at sign-out or when another member signs in;
- the app requires a connection: it shows the copy only after the UNIIVERSE server has answered and brought it up to date, and hides it 10 minutes after it was last brought up to date; the copy is kept to make pages fast, and no change waits on the PC (ADR 0022);
- an expired session, or one the server ends while the account stays active (a password change or reset, say), leaves the copy hidden on the PC until the next sign-in, or until a start after 30 days hidden (sooner if the change log's retention is shorter) deletes it, and shows none of it before then; a disabled or deleted account's copy is deleted at the PC's next contact with the server; a PC that never connects again keeps what it had (D4);
- sign-out deletes the copy, members' pictures and WebView2's profile data and crash reports, but not crash reports WebView2 puts outside the member's web folder on a PC whose drive is confirmed encrypted, which no removal reaches (fact 7); the other files D4 lists, and Windows' own restore points and backups may keep earlier states for a time;
- removals, Riot deletion requests and permission changes reach each PC at its next sync; deleted files may stay recoverable on the disk until overwritten, to the PC's administrators or to anyone who reads a disk that is not encrypted;
- which hosts the app contacts: the UNIIVERSE server, Data Dragon, production's image host if `DDRAGON_BASE_URL` names another (INFO), CommunityDragon if D9 is A, and the update host or Microsoft's Store;
- Microsoft's part: WebView2 sends Microsoft required diagnostic data whatever Windows' Diagnostic data setting says, and optional diagnostic data only if that setting allows it. WebView2's crash reports stay on the PC: the app turns on WebView2's custom crash reporting, so none is sent to Microsoft. If the app itself crashes, Windows may keep a crash report and send it to Microsoft, as Windows' diagnostic settings allow (D4). If SmartScreen cannot be confirmed off inside the app (Recommendation), the notice must also say what Microsoft requires: that the app includes Microsoft Defender SmartScreen, and collects and sends the user's information to Microsoft, as Microsoft's privacy statement describes;
- the Store route: Microsoft's certification testers sign in with the restricted certification account, which sees only what certification needs (D2; Store policy 10.3.1); and each member's Microsoft account email is entered in Partner Center for the private audience, and kept nowhere else, so the notice's "No email address or phone number is asked for or stored" and its list of services change too;
- what uninstalling leaves: it deletes the app's data and saved sign-in (phase 16), except that on the Store route the saved sign-in stays in Credential Manager, with the session's details if the app had not yet seen its session end, as fact 2 below states (D4). On the runner (runs 48732136431 and 48780772937), removing the MSIX package left no folder of the app's (D2's check found the shell's own files and WebView2's profile in the package's own folder), but left the session stored from inside it in Credential Manager; the per-user installer's uninstall left the app's data folder.

**Phase 8's facts to word** (each built and tested as ADRs 0030 to 0032 record, but for the parts facts 8 and 9 mark as later phases'; the wording is yours):
1. A desktop sign-in creates a session record like a browser's, marked as a desktop one, with the app's name and version. It ends 24 hours after sign-in, is deleted once the PC's sign-out reaches the server (when the app restarts, or at its next start with a connection), and is otherwise deleted about a week after it ends. A desktop session that ends without a sign-out, or whose sign-out never reached the server, also leaves a note for as long as a hidden copy may last (30 days after the session's 24 hours; with "P8-R: a week", a week, and only for a session whose record the server deletes early: a revocation, or the account's end): the token's hash, when its 24 hours end, and the account's id until the account is deleted or reactivated with a new temporary password. It serves only to tell that PC whether the account has since ended.
2. The saved sign-in (the session's token, with the account's id) is kept in Windows Credential Manager, and works for 24 hours from sign-in (D1). On a PC whose drive is confirmed encrypted, the same entry also keeps the session's details as the server last sent them (among them the member's username, display name, role and rights) while the session lasts; on any other PC they stay in the app's memory (fact 9). After the session ends, the app keeps the token as long as the hidden copy (fact 4), only to ask the server whether the account has ended, which it does at each start, and keeps no details: they leave the entry once the app sees that the session has ended (at its next start, if not before), so a PC on which the app does not run again keeps them. That answer and fact 4's deletion delete the entry, token and all. Sign-out and a new sign-in (another member's included) delete it too, but first move the token, while it can still be used, to a second entry, `desktop-session-end`, which holds no details and keeps it until the server has ended that session (when the app restarts, or at its next start with a connection) or a start finds that it can no longer be used. On the Store route, uninstalling leaves both entries in Credential Manager until they are removed there (Windows Credentials, the entries whose names begin `desktop-session`): the token stops working 24 hours after sign-in, and the server forgets it once its note expires, but an entry left before the app saw its session end keeps the session's details, which no expiry removes.
3. Sign-out removes the member's whole web data folder on that PC when the app restarts: the copy, WebView2's storage, and what the web keeps in the browser's own storage (recently picked champions, favourites, Card Studio's preview). If the PC cannot reach the server, the server session is ended the next time the app starts with a connection; it stops working 24 hours after sign-in in any case. The same removal happens at once when the server tells that PC that its member's account was deactivated, deleted or erased, or reactivated with a new temporary password. The app then says that an earlier session's data was removed, and not why.
4. A copy left hidden longer than the server keeps its change log (30 days) is deleted when the app next starts, with the rest of that member's web data folder.
5. A deactivated, deleted or erased member's copy is removed at that PC's next contact with the server while the copy lasts (fact 4; with "P8-R: a week", only within a week of the end of that PC's last desktop session), even if the member's sessions were ended first. A reactivation with a new temporary password does not stop that, and also removes the copy from every PC that held a session from before, the member's own included. A reactivation with the old password stops it on the PCs not yet reached (P8-R). It is not removed from a desktop older than the server's minimum version until that desktop updates. A deactivation or deletion made outside the app (directly in the database) reaches a PC only once that PC's ended session is noted: by a revocation such as a password change, or else by the server's daily housekeeping, about a week after the session's 24 hours end (fact 1; with "P8-R: a week", by a revocation alone). Until then the PC is told only that its session ended; from then, while the note lasts, the copy is removed at the PC's next start, refused sign-in or return to the window (at most hourly). A deletion in the database before any note takes that PC's session with it, unnoted, so that PC is never told. Otherwise the copy goes by fact 4, or when another member signs in on that PC. A refused sign-in deletes nothing itself (P8-R).
6. Two of the notice's sentences change with these: deactivating an account is no longer "nothing is deleted" (the notice's "sign-in stops and nothing is deleted"), because the app's data for that member leaves their PCs even if the account is reactivated later; and an erasure leaves the notes of the member's desktop sessions, with no account named, until they expire (the notice's "What a removal covers": "The account and its sign-in sessions").
7. WebView2's crash reports stay on the PC. The app turns on WebView2's custom crash reporting, so none is sent to Microsoft ("ICoreWebView2EnvironmentOptions3", Microsoft Learn, updated 2026-11-22). They lie in the member's web folder (LM24 tests it), so sign-out removes them. One exception: if WebView2 reports its crash-report folder outside the member's web folder, a start on a PC whose drive is confirmed encrypted goes on only if that folder's drive is confirmed too (any other start is blocked), and the reports then stay there: neither sign-out nor the removals facts 3 to 5 describe remove them, and the app deletes them only from the moment a session finds the protection lost, or cannot confirm it when the web view fails: at once, then every 60 s and within 2 minutes of a crash while that session runs. On a PC whose drive is not confirmed encrypted, they are deleted every 60 s and within 2 minutes of a crash while the app runs; a report left when the app stopped sooner (ended from Task Manager, say, or by a power loss) stays until a later start removes the folder it lies in. On such a drive, a deleted report's contents can stay in its free space until overwritten. If the app itself crashes, Windows may keep a crash report on the PC and send it to Microsoft, as Windows' diagnostic settings allow.
8. Microsoft's certification testers sign in, during a release's certification only, with an account made for that alone (D2), and can change nothing: phase 8 built the account, its sign-in and its refusals (ADR 0030). What they see is built in phases 9 and 10, as P8-C part 1's answer settles it; until then the account's copy is empty. As recommended, they see the team's Riot data (games, tiers, champion statistics, leaderboards, the lineup), with every member's name, username, Riot ID and picture replaced by a label that changes with each certification, and without League Points, exact win and loss counts, mastery points or the times of day of games; nothing of the other players in members' games but the lane opponent's champion, and no notes, social links or settings. Labels do not make the data anonymous: a tester who also reads the public team page could match the lineup's labels to the names shown there, by role, and a tester who searched Riot's public ranked ladders with the tiers and game records shown could, with deliberate work, find a member's Riot account (P8-C). The account is switched off outside certification, and its data leaves the testers' PCs at their next contact after that (as fact 5 describes).
9. On a PC whose drive is not confirmed encrypted (the protection record):
   - the copy, members' pictures and the session's details stay in the app's memory;
   - WebView2 keeps nothing of the session on the disk but, after a crash, its crash report, which the app deletes (fact 7); a deleted report's contents can stay in the drive's free space until overwritten;
   - each start downloads the copy again (phase 9 builds the download: until then the copy is empty);
   - the app says so in one line, with what an administrator can do.

   Windows itself may write parts of the app's memory to its paging file, hibernation file or crash dumps, which may not be encrypted there, and pages the app opens in the member's browser, such as a player's OP.GG page, whose address holds that player's Riot ID, may stay in that browser's history and cache there, as they would from the website. On every PC, the app's web view offers no Save As or Print.
10. How the app decides: it reads the drive's state through a Windows interface that Microsoft does not document, and that works without administrator rights. When it cannot read the state, or the state is not fully protected, it keeps the data in memory.

### Q1b · Privacy notice: correct the 1.0 services list

**Needs you:** done. You approved it on 12 December 2026, and it merged into `main` on 19 December 2026.

**Recommendation:** one small pull request on `main`, now:
- delete the Resources item: the site icons ship with the app, and nothing is loaded from the sites;
- name CommunityDragon beside Riot's image servers. Browsers load rank crests and role icons from it, including signed-out visitors on the public team page, and it is served through Cloudflare;
- update `PRIVACY_UPDATED`, the page's date and `docs/PRIVACY.md`.

Proposed sentence, for your wording: "Champion and item pictures load from Riot's image servers, and rank crests and role icons from CommunityDragon, a community-run copy of the game's art; each sees your browser's address, as any website does." Production's image host was confirmed on 11 December 2026 from the security policy the live public page sends: its `img-src` names only Data Dragon (`ddragon.leagueoflegends.com`) and CommunityDragon (`raw.communitydragon.org`), and `next.config.ts` adds the host of `DDRAGON_BASE_URL` there whenever another is set. So "Riot's image servers" is exact, and the sentence stands as drafted.

**Why now:** leaving CommunityDragon out understates who sees visitors' addresses.

**Done:** pull request #388 merged into `main` on 19 December 2026 (`9855a04`), after `main` was merged into it and its CI passed again, with the page dated 19 December 2026. The Production check of that deployment (run 50459907351) passed with the member pages, and the live privacy page shows the CommunityDragon sentence and the new date.

**Your step:** none.

### Q2 · A signed-out desktop

**Needs you:** only if you want the public team page inside the app when signed out. That needs a new server read without a session, in production.

**Resolution:** the sign-in only. Its links to the team page open the website's `/public` in the system browser. Phase 8 also points `/` at the sign-in, and gives the signed-out privacy page the build's installation name, so your wording never shows the fallback name "Team Hub".

### Q3 · The web-only entries

**Needs you:** no, unless the taskbar shortcuts below are ever dropped.

**Resolution:** the nine entries are web-only by nature, and each is recorded with its reason:
- `/setup`: a new deployment's first Owner;
- `/recover`: the Owner's recovery with the setup key; the desktop's sign-in links to the website's page;
- Install App, and the installed web app;
- field metrics and `/api/vitals`: the desktop sends none, and System Health labels the figures as the web's;
- the old-address redirects;
- `/api/global-builds`, `/api/health` and `/api/jobs/[job]`: server jobs.

Web-only rows are not gap rows.

**One feature members can see:** the installed web app has four shortcuts (My Profile, Team, Champions, Resources). The desktop gets them as a taskbar jump list in phase 11: a new native power, with its own permission, test and record. While the app runs, a jump-list entry starts it a second time, and the one-instance lock of ADR 0016 (`docs/2.0/decisions/0016-window-and-shell.md`, on branch `2.0/phase-7-window-shell`) turns that into bringing the window forward, passing nothing on. So the jump list's record also amends ADR 0016: a second launch may hand the running app one of the four pages, and nothing else. If that cannot be done safely, the jump list is dropped and comes back to you as an omission.

### Q4 · The desktop's name

**Needs you:** only if you want a name other than UNIIVERSE, or if D2 is the Store and the Store already holds that name (every Store app needs a unique name); then before the first install anyone keeps, because the installer keys the install folder and the uninstall entry by name.

**Resolution:** UNIIVERSE, made a build setting in phase 16, with the publisher and the descriptions, so no file hard-codes it, as the white-label rule asks. Inside the window, Branding shows its names as on the web once Branding reaches the desktop's copy. On a signed installer, Windows shows the certificate's legal name as the publisher, not "UNIIVERSE" (D2). A window title that follows Branding would need only Rust code and a record, not a new command.

### Q5 · The window's minimum size

**Needs you:** no.

**Resolution:** 768 × 520. Below the one-screen layout's threshold, pages use their flowing layouts, as in a narrow browser window. It fits a 1920 × 1080 screen at 150%. Half-screen snapping at 125% is borderline, and is measured on real hardware. If phase 11 finds that a maximised window on 1920 × 1080 at 150% should get the one-screen layout, lowering the threshold is a web change that comes to you.

### INFO · Vercel's time zone, default platform and image address

**Needs you:** no. Production's image host was read from the live page's security policy on 11 December 2026 (Q1b): Data Dragon's default. The server sends its time zone and default platform to the desktop, so no Vercel value needs reading.

**Resolution:** the server sends its time zone and default platform to the desktop with the session, so Vercel's values need no reading. The desktop ships with Data Dragon's default, which production uses (Q1b). If `DDRAGON_BASE_URL` ever names another host, the desktop is built with it too: AW6's image scheme then also fetches from it, and Q1a's paragraph names it. `NEXT_PUBLIC_UNIIVERSE_TIME_ZONE` is now listed as optional in `.env.example` and in `docs/DEPLOYMENT.md`'s table (on `2.0/phase-7-settings`), and so is `DDRAGON_BASE_URL`, with its default and as needing no secret (11 Dec 2026, phase 7's join; commented out in `.env.example`, since the server's Data Dragon readers take an empty value as set). The release scan, which then looks for that name too, passed again after it, with parity (tested locally).

### AW1 · How phase 7's exit is met

**Needs you:** yes, one line before the release candidate that accepts both deviations below (release checklist item 1). Nothing waits now.

**What:** phase 7's exit says the release build passes the desktop suite and the native check. It is met with two deviations:
- **The suite:** it needs test hooks, which the release build must not hold (release checklist item 5). So the release build passes its own spec and the release scan, and the suite runs on the test flavour, which a parity check proves is the release build plus the declared test inputs.
- **The native check on Windows:** no WebDriver session starts in the release build itself (run 48445835574). So there the release-mode check runs in the WebDriver build, which never ships: the release build with WebView2's DevTools port open. On Linux the release build itself passes that check, locally, not in CI.

A test holds that the release configuration opens no DevTools port (D5), and no fix ever turns on DevTools in members' builds.

### AW2 · Text that names server variables

**Needs you:** only if an entry must stay past phase 14; you would then choose between amending release checklist item 5 and rewording the website.

**Resolution:** each module whose text names a server variable (for example, "update RIOT_API_KEY") leaves the desktop's bundle in its owning phase. Where one cannot, it gets desktop-only wording, recorded as an adaptation.

### AW3 · Raising the minimum desktop version

**Needs you:** yes, at each raise, from phase 18: each is a production deployment.

**Resolution:** the rule goes into `RELEASING.md` in phase 16: raise the minimum only after a release at or above it is published and offered. The gate already lets an outdated desktop reach the update and sign-in endpoints. The first minimum is approved with D8.

### AW4 · Exports saved silently on Windows

**Needs you:** no.

**Resolution:** the admin's erasure-records export saves to Downloads without a download panel, and the desktop's notice says where the file went. A "Show in folder" command follows only if acceptance shows a need.

### AW5 · Rebuilds and resyncs against the free quotas

**Needs you:** only if measurements show a paid plan would be needed, or if more PCs keep their copy in memory than the egress allows (ADR 0022, decision 6).

**Resolution:** first syncs, rebuilds and resyncs are measured in phases 9 and 13 against Supabase's egress (5 GB a month; production went over it in October, and a repeat gets no further grace period) and Vercel's Active CPU (4 CPU-hours in 30 days; going over it pauses the whole team, production included, and the pause does not end on its own, as D8 says). Resyncs happen only when a schema change needs one, spread over hours or days. A PC whose encryption is not confirmed keeps its copy in memory, and syncs in full each time it loses it, budgeted at 3 times a day (7.5–12 MB). The server counts those syncs daily. The number of such PCs comes to you, in either outcome of the encryption investigation, when the egress, with 1.0's own, would pass about 80% of the 120 MB alert (ADR 0022).

### AW6 · Two native surfaces that are not named commands

**Needs you:** decided (11 December 2026, ADR 0021). Both surfaces stay, each with its narrow scope, its documented permission-equivalent and its security tests, and both lines of `CLAUDE.md` §9 are amended as below.

**What:** `CLAUDE.md` §9 says a new native power is a new named command. Phase 7 builds two native surfaces that are not commands, each with a recorded permission-equivalent and tests:
- the external-link handler: it acts only on the page's own navigations, and opens only https addresses outside the app;
- the image scheme: it fetches only from the server's image routes and Data Dragon (and, if you answer D9 with A, CommunityDragon's 15 fixed files, without credentials), and attaches the session only for the server.

A command would be wider: page script could ask an opener to open any address, and images would cross the IPC bridge.

**Recommendation:** keep both, and amend two lines of §9:
- a new native power is "a named command, or a native handler or scheme with a recorded permission-equivalent and tests";
- unrelated to the surfaces, the line on the plan, which still says `PLAN.md` holds your decisions, becomes: "It holds the phases, the release checklist, the tracked items and the progress log; the owner's open decisions are in `docs/2.0/DECISION_REGISTER.md`."

**Done:** you approved both lines on 11 December, and `CLAUDE.md` §9 now reads as above.

## Resolved under your delegation

[ADR 0019](decisions/0019-decisions-under-delegation.md) records each, with why it is reversible and what would bring it back to you: D1 (A), D3-a, A5-a, D7 (d), Q2, Q3, Q4, Q5, INFO, AW2, AW3's rule, AW4, AW5, D9's interim arrangement (the fallbacks until you answer), the free checks for D2 and A7, D4's additions (B itself you accepted on 11 December, ADR 0021), and two safeguards:
- **No Vercel deployment for 2.0 branches.** Vercel counts a build that the ignore step cancels as a full deployment, against Hobby's 100 a day and its single build slot, which production shares. Every 2.0 push created one. Commit `ced1bdc` turns deployments off in `vercel.json` for `uniiverse-2.0` and `2.0/**` only; `main` is unchanged. Vercel reads `vercel.json` from the pushed commit, so only a branch that holds `ced1bdc` is covered:
  - today, only this branch: pushes to other 2.0 branches after it still created cancelled deployments;
  - `uniiverse-2.0` once phase 7 merges, and each other 2.0 branch, `2.0/windows-check/**` included, once it takes the commit. Until then, their pushes still count.
- **Corrections** to the documents, listed below.

## Corrections found while researching

Fixed under delegation on this branch, unless marked otherwise:
- **ADR 0008 is out of date:** Artifact Signing has been generally available since January 2026; organisations qualify in 12 regions; Store registration is free for individuals and companies; Store listings can have a private audience; certificates last at most 460 days. Its option A, as written, would have sent members' session tokens to GitHub (D3-a). ADR 0019 amends it, and ADR 0008 now says so at the top.
- **ADR 0004's at-rest analysis:** a key kept in the member's own account would protect more than it said, and less than its example claimed (D4). `SYNC.md` and `FEATURE_PARITY.md` described sign-out as emptying the copy with SQL; sign-out is to delete the copy's folder instead, built in phase 8.
- **The copy's scope:** `players.notes`, which the website keeps from other members, is still in the catalogue, the list of what the copy holds, and so are teammates' usernames, which the website shows only to the account itself and to administrators. Decided under D4: the notes leave the copy in phase 8 and the usernames leave members' copies in phase 9, before any copy reaches a member's PC. The other open scope questions stay with the sync's security review.
- **Rollback claims** (A1).
- **Protecting the baseline** (A1): a ruleset covers branches or tags, not both, so it takes two, each set to Active. `PRESERVATION.md` §7 described one, and did not say Active.
- **When your copy of the backup passphrase was last proven** (A2): `PRESERVATION.md` said 6 November; the last record is 4 November.
- **"Signs sessions"** for `UNIIVERSE_AUTH_SECRET` (A4).
- **`PLAN.md` §5:** D1's recommendation; D6's fallback (committing straight to `uniiverse-2.0` would skip CI's gate); A7's timing; what D3 and A5 block; Q4's "new command". §5 now points here.
- **`TESTING.md` §5:** the Desktop workflow's real path filters and Windows runner (`windows-2025`), in place of the outline's.
- **A migration number:** `ARCHITECTURE.md` named 0044 and `src/domain/branding.ts` named 0043 for the product-name migration; the file is `drizzle/0045_keep_product_name.sql`.
- **The privacy notice's services list** (Q1b): yours.
- **Where Riot's key lives** (A6): ADR 0007 said only in the server's environment, on Vercel. With the global builds switched on it is also in a protected GitHub Actions environment (`docs/GLOBAL_BUILDS.md`, step 4). ADR 0019 corrects it, and ADR 0007 says so at the top.
- **Riot's registration texts** (A6): "Data Dragon art" on the public page, and no desktop paragraph. Pull request #389 corrected both on `main` on 19 December 2026.
