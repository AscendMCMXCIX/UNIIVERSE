# Phase 7 orchestration notes (main session's working notes, not committed)

Branch: 2.0/phase-7-desktop-foundation (worktree /home/user/uniiverse-p7), draft PR #387 stacked on
2.0/phase-6-shared-architecture (PR #386, awaiting the owner's merge approval).

## Decision record numbers
0014 images, 0015 release build, 0016 window and shell, 0017 local copy lifecycle,
0018 build settings and errors (if it needs one).

## Waves
- Wave 1 (workflow wf_5a694b00-fa4): release build steps 1-6 in /home/user/uniiverse-p7r
  (2.0/phase-7-release-build), window shell steps 1-5 in /home/user/uniiverse-p7w
  (2.0/phase-7-window-shell), both off b479325. Ports lock: /home/user/p7-locks/desktop-ports.lock.
- After wave 1: verify each lane myself (desktop typecheck, unit, e2e, cargo test/clippy/fmt,
  pnpm verify, the tests/db files touched), merge both into p7 (merge, not rebase), then the
  independent reviews: release build (security: hooks removed, policy, scan; one reviewer + two
  skeptics per finding), window shell (shell boundary: one reviewer + skeptics).
- Wave 2: R7 test shell + native check modes; R8 ADR 0015 + docs; W6 ADR 0016 + docs; then the
  local copy lifecycle (ADR 0017); images (ADR 0014); build settings and errors.

## Items found outside the lanes (to fold in or track)
- Windows IPC: useHttpsScheme true makes convertFileSrc(cmd,'ipc') = https://ipc.localhost
  (tauri-2.13.0 scripts/core.js:11-19, manager/webview.rs:448), but connect-src lists only
  `ipc: http://ipc.localhost` (tauri.conf.json:34). So on Windows the custom-protocol IPC fetch is
  refused by the policy and every call falls back to postMessage (scripts/ipc-protocol.js:37).
  Fix: add https://ipc.localhost to connect-src, with a config test. Inferred from sources; not run
  on Windows.
- server.rs request() deletes the token on any 401: can delete a newer token (phase 8).
- reqwest default features off: no Windows system proxy (needs the system-proxy feature) (phase 8/14).
- DDRAGON_BASE_URL is read by the server (src/server/riot/static/*.ts) and is not in .env.example;
  if production sets it, server-built Data Dragon URLs on another host are not mapped by the
  desktop's imageSrc. Owner question (cannot read Vercel's env from here).
- Images design proposes D9 (CommunityDragon as a third cached source; recommendation A; default C,
  the fallbacks, until the owner answers). Add to the final approval question.

## Pending owner approvals (final message)
D1-D8, A1-A7, Q1-Q4, D9 (new), merging PR #386, D5's Windows workflow.

## Updates (22:20 UTC)
- Build settings and errors judged: /home/user/p7-designs/build-settings-and-errors.md. Its step 6
  (the router's failure paths) duplicates window-shell step 3: the router work stays with the
  window lane; the build-settings lane skips its step 6 unless the design workflow's plan agent
  says otherwise. Its step 5 (minimum desktop version gate in src/proxy.ts) is security-relevant.
- Fix-round review (wf_7356ac29-92a): 8 findings (5 minor, 3 nits), being verified by skeptics:
  swap-any-replacement, swap-sibling-extension, hash-postfix, action-asset-routes, tests-gaps,
  docs-overclaims, mutant-count, realpath-calls. Fix round in a worktree off p7's head; expect
  small conflicts with the release lane's step 1 (.ts extensions on build/ imports).

## Updates (22:45 UTC)
- The design workflow's plan is saved: /home/user/p7-designs/PLAN-phase7.md (sub-steps 7a-7v, K1-K27,
  merge waves, ADR paragraphs, owner decisions). Follow its K resolutions over the area designs.
  Merge waves: (1) 7a-7e, 7f-7h + web parts of 7k, 7l, 7m, 7p, then mark PR #387 ready;
  (2) 7i, 7j, desktop parts of 7k/7l, 7n, 7q; (3) 7o, 7r, 7s; (4) 7t, 7u. Push once per wave
  to the ready PR (each push costs a ~30 min CI run).
- Wave 1b launched (wf_5e529e19-c0b), three new lanes off b479325:
  - /home/user/uniiverse-p7c, 2.0/phase-7-local-copy: 7m (shared migrator), review R4. Ports 3203/3303.
  - /home/user/uniiverse-p7i, 2.0/phase-7-images: 7p shell (IMG 1) then server (IMG 5), reviews
    R5a + R5b (adversarial, two skeptics per finding). Ports 3202/3302. Its Rust target is the main
    checkout's old one, moved there (the main checkout, phase 6, now has no Rust build cache).
  - /home/user/uniiverse-p7s, 2.0/phase-7-settings: 7k part 1 (time zone) + 7l server part (version
    gate in src/proxy.ts), review R3. Ports 3201/3301.
  Remote fetch refspecs added for the three branches.
- Monitor b3snnmajb watches all lane heads (re-arm every 30 min).
- Windows IPC (task #25): confirmed in sources that Tauri adds nothing to connect-src (no code in
  tauri 2.13.0, tauri-codegen 2.8.0 or tauri-utils 2.11.0 touches it; only a doc example). The plan
  agent wanted Windows evidence first; the source evidence is direct and the addition is harmless
  (Tauri's own IPC endpoint), so add https://ipc.localhost to connect-src after wave 1 merges, with
  a config test, level Implemented (not run on Windows, D5). Check the 7e served-policy budget.
- After wave 1 (wf_5a694b00-fa4) and 1b finish: verify every lane myself; merge in K11/K23 order
  (release 7a-7e, then window 7f-7h, then images, settings, local copy) into p7; resolve conflicts
  per K-items; run the full local checks on the merged tree; reviews R1 (release, 7a-7e) and R2
  (window, 7f-7h) as their own workflow; then mark PR #387 ready and push once.
- Fix round for wf_7356ac29-92a's confirmed findings (task #21) goes on p7 when its skeptics finish.

## Updates (23:35 UTC, after the owner's approval of 9 Dec)
- Owner approved: merging #386 into uniiverse-2.0 (done: 1ef901d), D5 (Windows workflow), and
  continuing autonomously; asked for one decision register (D1-D9, A1-A7, Q1-Q4) and Windows-first
  testing. PR #387 now targets uniiverse-2.0; p7 must merge origin/uniiverse-2.0 (1ef901d) after the
  fix round (wf_734b544d-909) finishes.
- D5 lane: wf_cce097c7-5a2 in /home/user/uniiverse-p7win (2.0/phase-7-windows-ci, off e1cc92f).
  Runs on Windows through the opt-in push prefix 2.0/windows-check/** and on ready PRs.
  workflow_dispatch only works once the file is on the default branch (main), so the prefix and
  ready PRs are the ways to run it before 2.0 reaches main.
- Decision register: research+challenge workflow wf_1a8db8c8-386 (5 groups). Worktree
  /home/user/uniiverse-p7d, branch 2.0/phase-7-decision-register off b479325. I write
  docs/2.0/DECISION_REGISTER.md + ADR 0019 (decisions resolved under delegation) there, then merge
  into p7. PLAN §5 becomes a pointer to the register in 7t; decisions README row for 0019 in 7t.
- Lane heads at 23:30: p7 0e27c4f (fix round 2, step 1 of 2), p7w 1502a42 (window step 2 done),
  p7i 23c9b88 (IMG 1), p7r 038435c (release step 4 running).
- 23:55: window step 3 returned done=false (K1, as planned). Window lane reconciled without a
  force push (merge -s ours of the pushed draft 4e9c97f; tree = 1502a42), pushed b033a9a.
  Force-push of amended lane commits was refused by the auto-mode classifier: every lane brief
  now says "never amend, rebase or reset; add new commits". p7r still diverged from its remote
  (c3e56b4 pushed, 038435c local): reconcile the same way after the release lane's step 6.
- #26 launched: wf_850e9410-f8a (7h steps 4-5 with K24, R2 review of 7f-7h, skeptics, one fix
  round), in /home/user/uniiverse-p7w.
- Trial merge (p7 0e27c4f + p7r 038435c + p7w 1502a42 + p7i 23c9b88): release and window clean;
  images conflicts only in lib.rs's mod lines (keep links, opener and pub mod images).

## Container restart (23:52 UTC, 9 Dec): recovery
- Disk survived; every background task stopped. Uncommitted work backed up to
  /tmp/claude-0/s/855806610513/scratchpad/restart-backup-2353/ (patch + untracked tarball per lane).
  PostgreSQL restarted by hand (service postgresql start).
- First real Windows run (Desktop 48432989116, push to 2.0/windows-check/d5 at 7e2408d): on
  windows-2025, clippy (MSVC), cargo test with the real Credential Manager, the MSVC shell build,
  tauri-driver and the Edge driver PASSED; desktop unit tests on Windows paths FAILED; browser specs
  FAILED on both OSes (vite preview bound to ::1 under Node 24: fix uncommitted in p7win's
  playwright.config.ts; the release lane's step 3 rewrote that file's web servers: apply the same
  host/url fix to both flavors at the merge). Native check was still running at the restart.
- Relaunched (restart notes in each in-flight agent's prompt):
  - D5: wf_cce097c7-5a2 resumed (task w711o4x4e)
  - fix round on p7: wf_734b544d-909 resumed (w3qsh3ju8)
  - register research: wf_1a8db8c8-386 resumed (wg3ybsbbl)
  - window 7h + R2: wf_850e9410-f8a resumed (wgtzypdmz)
  - release steps 4-6 + R1: NEW wf_184a5939-8df (wp722vj4w); p7r reconciled with merge -s ours of
    the pushed draft c3e56b4, pushed 37decd5
  - wave 1b remainder (7m, 7p server, 7l server + R4, R5a, R5b, R3): NEW wf_692d5131-b37 (whvvzo38s),
    script /tmp/claude-0/s/855806610513/scratchpad/p7-lanes-wave1b-resume.js
- Wave 1 reports (steps 1-3, window 1-3): /tmp/claude-0/s/855806610513/scratchpad/wave1-reports.json
- 01:25 (10 Dec): fix round 2 done (wf_734b544d-909): 8/8 findings fixed (0e27c4f, eed31f4,
  2162620 PLAN.md); release output byte-identical (635 files); desktop unit 193 passed; pnpm verify
  passed; desktop e2e 20/20 on the second run (first run: 3 local-database specs timed out at load
  ~15; they pass at load ~5); mutants 70/72 (R9 equivalent, R12 near-equivalent); pushed.
  Tracked for PLAN §8 / PR #387 "Known, tracked" (7t):
  (a) new URL('...?inline', import.meta.url) still inlines a script (an action's source) as a data
      URL: Vite decides ?inline before assetsInlineLimit; fix with a resolveId/load guard (phase 7 or
      14; pre-existing, no such code today);
  (b) platformSwap's end-of-build "unseen" control reads replacements as written: a replacement
      written without its extension would fail every build (latent; SWAPS writes '.ts');
  (c) local-database specs' first page takes 44-47 s of its 60 s under heavy load: flaky locally
      under load (CI runners are not loaded like this).
- Merged origin/uniiverse-2.0 (1ef901d) into p7: 74a4a02, no file changed, pushed.
- 01:45: D5 run 2 (48445835574, 91ea995; windows-2025 image 20261207.335.1, WebView2 158.0.4370.61):
  Linux passes in full; Windows: desktop unit 161/161, clippy + cargo test (MSVC, Credential
  Manager) pass, shell builds. Failed: (1) no WebDriver session: WebView2 drops
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS when the app passes its own args (wry always does), so
  msedgedriver can never attach to the release build -> b40d157 adds scripts/webdriver-build.mjs (a
  never-shipped build with additionalBrowserArgs = wry defaults + --remote-debugging-port=0; a unit
  test holds the release config opens no DevTools port). MERGE NOTE: reconcile with the release
  lane's 7j test shell (app.uniiverse.desktop.test) and K14: one harness; the test shell should carry
  the debugging arguments, the release shell never. Security review of D5 must check this.
  (2) REAL DEFECT on Windows: after page.reload() the new worker's OPFS access handles collide with
  the old worker's ("NoModificationAllowedError ... another open Access Handle"); PGlite's OpfsAhpFS
  skips the file and fails -> b40d157 adds src/platform/opfs-handles.ts (retry 20 ms doubling to
  200 ms, up to 10 s per file) used by db.worker.ts. MERGE NOTE: the local copy lane's 7n rewrites
  the worker: keep this retry; ADR 0017 should record it.

## Updates (03:10 UTC, 10 Dec)
- Register branch p7d at f6e5501 (pushed): DECISION_REGISTER.md complete (D4 = B under delegation,
  five additions); ADR 0019 has only the Review placeholder. Running:
  - register review wf_04764c70-06a (task wj7fhipgk): 5 lenses + verifiers (not D4, not run 4)
  - D4 entry review wf_5fe3f159-e03 (task wneik2fm2): 2 lenses + verifiers
  - A6 Riot text wf_1b8c8be3-f4d (task w13aknrgs)
  - MSIX + standard-user design wf_c855de19-65b (task wzi315drz): implement in desktop.yml after D5 lands
  - phase 8 design wf_9b14a3ac-709 (task wn498jbsf): writes /home/user/p8-designs/{server,
    desktop-session,local-protection,PLAN-phase8}.md
- Lanes: D5 review wf_cce097c7-5a2; window R2 wf_850e9410-f8a; release step 6 + R1 wf_184a5939-8df;
  wave 1b verify/fix wf_692d5131-b37.
- Q1b PR #388 (privacy-communitydragon 6c5653c, draft, base main): pnpm build passed; e2e privacy +
  resources running on port 3291 (log scratchpad/q1b-e2e.log). Waits for the owner.
- TESTING.md §5 (D5 lane) is stale: says "for the owner's approval", windows-latest, "by hand";
  desktop.yml uses windows-2025, ready PRs (paths) + push to 2.0/windows-check/**, no dispatch.
  Fix after the D5 lane's workflow ends (don't edit under a running lane).
- Monitor bhi7sjcfn watches lane heads (expires ~03:33; re-arm).

## Updates (03:58 UTC, 10 Dec)
- Wave 1b DONE (wf_692d5131-b37): copy 7m ce47f3c (R4 clean); images 7p + fixes e673b0a,
  3c7a248, errata f7bab05 (loose-id-shape-500 tracked: pre-existing nit, "Known, tracked" in 7t);
  settings 568fd8e, dfc8dc8 + fix 1131541. Result JSON: scratchpad/wave1b-result.json.
- Wave 2 EARLY started (wf_286acbe3-892, task wf4qp2smn): copy 7n (merges release first; copies
  D5's opfs-handles.ts retry, does NOT merge D5), images 7q (merges window first; D9 A built with
  cap 0), settings 7k parts 2-3 + 7l desktop (merges release first). R4, R5a (adversarial), R3.
  At the p7 merge: db.worker.ts conflict D5 vs 7n -> take 7n's (it uses the retry); if D5's
  review changed opfs-handles.ts, take D5's final and check 7n's calls.
- Still running: release step 6 + R1 (wf_184a5939-8df), window R2 (wf_850e9410-f8a), D5 review
  (wf_cce097c7-5a2), register review (wf_04764c70-06a), D4 review (wf_5fe3f159-e03), MSIX design
  (wf_c855de19-65b), phase 8 design (wf_9b14a3ac-709), Riot text (wf_88255904-865, branch
  riot-registration-text off main in /home/user/uniiverse-riot; draft PR on main when done).
- Trial merge of wave 1 at 03:20 (merge-tree only): conflicts lib.rs (images), playwright.config.ts
  + native-check.mjs (D5 vs release/window), decisions/README.md (register). Resolution notes:
  playwright: release's two flavors + D5's --host 127.0.0.1/url/env on both; native-check: window's
  harness + D5's Windows mode (--native-driver, webdriver-build) — merge after both lanes' fixes.
- Q1b PR #388 verified locally (build, e2e 28/29-skip, screenshots); body updated.
- A6: first draft wf_1b8c8be3-f4d (scratchpad/a6-result.json); registered text omits the post-game
  score, team leaderboards, lineup suggestions; RIOT_COMPLIANCE.md:181 stale.

## Updates (04:30 UTC, 10 Dec)
- Window lane R2 done (wf_850e9410-f8a): fix 33dbf51; leftovers for 7t "Known, tracked": the refuted medium (tauri-runtime-wry 2.13.0 lib.rs:5123-5129 unwrap_or(true): same-window navigation to an unparseable URL is allowed; unreachable today because every external link is a new-window request; ADR 0016 lines 111 and 139 to be corrected; phase 14 re-check; maybe an upstream report), a cfg(windows) FILE_SHARE_DELETE test for window-state.json, native check of credential and data: forms after the D5 rewrite, TESTING.md §4 Linux xvfb -s "-screen 0 1920x1080x24".
- 7i launched: wf_bf575a08-a6b (task wa400r4i4) in uniiverse-p7w; it first merges 2.0/phase-7-release-build (local head 0362c25, 7e, not yet pushed by the release lane: its R1 is running).
- #25 confirmed in Tauri 2.13 source: scripts/core.js convertFileSrc gives `${protocolScheme}://ipc.localhost/<cmd>` on Windows, protocolScheme "https" with useHttpsScheme; Tauri adds nothing to connect-src itself (only its docs' example). Our policy allows http://ipc.localhost only, so on Windows every IPC fetch is refused by the policy and Tauri falls back to postMessage (customProtocolIpcFailed, a console warning). The policy is checked in three places: src-tauri/tauri.conf.json connect-src, src-tauri/tests/config.rs:69 (allowed set), scripts/native-check.mjs:141 (allowed set); e2e/release.spec.ts check 6 derives the served policy from tauri.conf.json.
  Plan: hand #25 to the release lane with 7j (it owns the served policy): connect-src "'self' ipc: https://ipc.localhost" (ipc: for Linux and macOS; https for Windows with useHttpsScheme), config.rs test deriving the IPC origin from useHttpsScheme, and a native check (Windows job) that IPC goes through the custom protocol and that no securitypolicyviolation fires in the native window (a test-flavour-only recorder from the start), so the Windows run catches IPC, imagecache, font, wasm and worker refusals at once.

## Updates (05:00 UTC, 10 Dec)
- Register review done (wf_04764c70-06a): 77 findings over 5 lenses (repo-facts 15, vendor-facts 13, completeness 17, constraints-security 17, owner-steps 15); parsed to scratchpad/register-review-result.json. Blockers (skeptic-corrected): completeness R1 (D2 needed by phase 16, not 13; Store first submission waits for D8 at phase 18), constraints F1 (A7: no self-built unsigned copy; Smart App Control), constraints F2 (D2: Store policies 10.5.2/10.5.3 consent and 11.2 Riot art as certification risks; signed installer the fallback).
- Fix round launched: wf_6128b01c-6ff (task w1ixxplw6): triage, per-entry fixers in document order (a commit each in uniiverse-p7d), consistency critic, one settle pass. D4 and A6 deferred to a second pass after the D4 entry review (wneik2fm2) and the Riot text workflow (wod78t7kg); that pass also fills ADR 0019's Review section (findings table with outcomes from both reviews and this round).
- Phase 9 design launched: wf_434fa786-602 (task w4jusrsm9), writes /home/user/p9-designs/{catalogue-privacy,server,client,PLAN-phase9}.md.
- D5 fix round committed ac4b58c (approved triggers, the Edge driver by its whole version, root inputs in the filter); wf_cce097c7-5a2 still finishing.

## Updates (04:45 UTC, 10 Dec)
- CORRECTION of the 04:30 note on #25: wrong. D5's Windows runs (48451022675, 48454856098) show https://ipc.localhost answered by Tauri's custom protocol, no postMessage fallback, no policy refusal: CSP 3 lets the http://ipc.localhost source match https on the same host. No https entry is needed and http://ipc.localhost must stay. #25 is now D5-CONFIGTEST: make config.rs and native-check.mjs REQUIRE 'self', ipc: and http://ipc.localhost in connect-src (today only an allowlist). Goes to the release lane with 7j. I told the owner the wrong version at the end of a turn; correct it in the next owner-facing message.
- D5 done (wf_cce097c7-5a2): run 48454856098 on f60bf1b green on both systems (Windows 19m11s: unit 170, cargo test 25 MSVC with the real Credential Manager, specs 20/20, release + WebDriver builds, native check 20/20 in WebView2 158.0.4370.61). Windows findings fixed in the lane: path tests (97e5744), spec server on 127.0.0.1 (97e5744), WebView2 158 ignores WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS when the app sets its own, so the native check runs in a WebDriver build (scripts/webdriver-build.mjs, b40d157), OPFS reload race (src/platform/opfs-handles.ts, b40d157: retry createSyncAccessHandle on NoModificationAllowedError up to 10 s), eval check judged in the page's own task (f60bf1b). The review covered opfs-handles ("correct"). Review: 9 findings, all fixed in ac4b58c except D5-CONFIGTEST (tracked → #25).
- IMPORTANT, triggers changed: ac4b58c removed the push trigger on 2.0/windows-check/** (not what the owner approved) and restored workflow_dispatch. Windows runs now: (a) ready PRs that touch the desktop paths; (b) by hand: `gh api -X POST repos/AscendMCMXCIX/UNIIVERSE/actions/workflows/desktop.yml/dispatches -f ref=<branch>` on any branch that contains desktop.yml (works before main once the workflow has run once). Pushing to 2.0/windows-check/<name> no longer starts anything. Stale mentions to correct when reading results: phase 8 and 9 designs and plans, the MSIX design (gate install checks on workflow_dispatch, not push), the register (lines ~252, 259, 575: the push prefix and "manual runs need the file on main"), the 7t rows.
- Confirming run 48472793913 (workflow_dispatch at ac4b58c) in progress; watcher brpts1wrh.
- Tracked from D5 for later lanes: PGlite 0.6.1 hangs forever if a pool file stays held after the 10 s retry (a start timeout in db.worker.ts; local copy lane, 7o); WebView2's env-arg behaviour worth reporting to Tauri (owner's choice; no outside contact authorised); first start on the runner 9.2-12.1 s to database ready, reopen 3.1-4.2 s (compare with the phase 13 budgets on real hardware).
- D4 entry review done (wf_5fe3f159-e03): saved scratchpad/d4-review-result.json. Security F1 blocker confirmed: D4 never says what happens to data already on a PC when its member loses access (permission changes). Faithful lens: 8 should-fix + nits (addition 4 overclaims, no pruning threshold set, addition 5 narrower in the register than ADR 0019, sign-out doesn't delete WebView2's folder, no member copy exists yet, sign-out row cites clearCopy).
- Register pass 2 (after the first fix round wf_6128b01c-6ff and the Riot text wf_88255904-865): D4 (both D4 lenses + the main review's deferred D4 findings), A6 (Riot text result + deferred A6 findings), D5 trigger wording, ADR 0019's Review section with every finding's outcome, final consistency check.

## Updates (04:50 UTC, 10 Dec)
- Window lane merged release (fc09631 = 33dbf51 + 0362c25). 7i continues on top.
- D5 integration launched: wf_847aefd0-20f (task wvzm7g8iv) in uniiverse-p7win on 2.0/phase-7-windows-ci: reads confirming run 48472793913, merges fc09631 (conflicts: playwright.config.ts release vs D5; native-check.mjs window vs D5), makes the window lane's native checks run on Windows (window rect/min size/saved state, one instance via second launch, title; links handoff skipped with reason unless a safe stand-in exists), validates locally, dispatches Windows runs (up to 4), then review + skeptics + one fix round.
- Wave 1 merge into p7 then becomes: merge windows-ci (contains window + release + D5) → p7; then images (lib.rs mod lines), settings, local copy, register. Then dispatch desktop.yml on 2.0/phase-7-desktop-foundation and mark PR #387 ready when the batch passes (full CI + Desktop on the PR = "Tested in CI").
- Riot text pushed: riot-registration-text a87c7f0 (5,435 characters; STATUS.md line 454 and OWNER_ACTIONS.md item 13 step 3 not updated: check the workflow's result; they should be updated in the same PR).
- Local copy lane 7n: e600e31 step 2; images 7q: 9cb4ec4 step 1 of 3.

## Updates (05:25 UTC, 10 Dec)
- Release R1 done (wf_184a5939-8df): F1 (release.spec check 1 could not catch a release start honouring ?as=/?riot=; medium → low by the skeptic) and F2 (nothing held the tauri build wiring: beforeBuildCommand, scripts.build with the scan, frontendDist); both fixed in 2c9aa8f with start-address.test.ts, the addressReads scan, the writers check and config tests; 17/17 mutants killed; pushed (4947cc3..2c9aa8f). Parsed: scratchpad/release-r1-result.json.
- Known conflict for the wave 1 merge: vite.config.ts between the local copy lane (merged release at 4947cc3, then changed it) and release step 6 (0362c25). Have the local copy lane merge 2.0/phase-7-release-build (2c9aa8f) at the start of 7o, resolving in-lane. (playwright.config.ts with windows-ci is being resolved in the D5 integration.)
- 7j sequencing: after the D5+window integration (wvzm7g8iv) and 7i (wa400r4i4). The release lane merges 2.0/phase-7-windows-ci (window + release + D5) and 2.0/phase-7-window-shell (7i), then 7j: tauri.test.conf.json (five keys), build-shells.mjs, native-check --build release|test with K14's harness, both modes on Windows too (the WebDriver build for both shells), plus #25 (connect-src must CONTAIN 'self', ipc:, http://ipc.localhost: config.rs and native-check.mjs). Windows run by dispatch on the release branch. Then R1 on the diff since 7e, skeptics, fix.

## 22:15 UTC, 10 Dec — recovery after the weekly usage limit (reset 21:00 UTC; container restarted)
- Disk: deleted every lane's src-tauri/target/{debug,release}/incremental and x86_64-pc-windows-gnu (git-ignored build output): 8 GB → 15 GB free. PostgreSQL started.
- p7s: the dead settings implementer's merge of release 2c9aa8f was staged exactly as a clean merge (index tree == git merge-tree): committed as 97ab608, pushed. Its 7k2 work stays uncommitted for the continuation.
- D5 lane: run 48483374917 (workflow_dispatch at 0942fcc) — Linux ok; Windows: build/config.test.ts:402 fails on Windows (seam exemption, path form); the native check hung after "screen:" for 50 min until the 75-min job limit cancelled it; orphan uniiverse.exe at cleanup. Lead: Watch() starts the app with UseShellExecute=false and leaves it running, so the app inherits the tool's stdout/stderr pipes; runWin32Tool waits for "close" (never comes) and its timer kills only the ended tool.
- Relaunched: riot fix (resume wf_88255904-865, fix prompt edited with a continuation note + STATUS.md "Needs the owner (global builds)" item 1); register fix round (resume wf_6128b01c-6ff); 7i continuation (wf_f567d3e4-078, base fc09631); D5 continuation (wf_0ccd1d5d-750: fix both Windows failures, bound every wait, merge release 2c9aa8f, ≤4 Windows runs; review covers f746b86..HEAD); wave 2 continuation (wf_22a91fc2-294: 7n base ddb4954, settings base 97ab608, images R5a base 38d4b02); phase 8 design (resume wf_9b14a3ac-709 with args.plan8 recovered from the transcript — the scratchpad file lacked the D1 line), phase 9 design (resume wf_434fa786-602, args.plan9 from the transcript), MSIX design (resume wf_c855de19-65b; its CONTEXT still says push triggers: gate the checks on workflow_dispatch at implementation).
- The window lane does not need release 2c9aa8f: the D5 lane merges both; 7j's release lane merges windows-ci.
- 22:20 UTC: Riot text done: 4ff6c66 (F1-F7 fixed; 17 checks; pnpm verify 2,230 passed), pushed; draft PR #389 on main. Register pass 2 A6: cite #389, the desktop ticket in RIOT_COMPLIANCE.md and the builds ticket in OWNER_ACTIONS.md item 13 step 3; the ADR 0007:22 / A6 "key only on the server" wording vs GLOBAL_BUILDS.md step 4 (collector's Actions environment secret) still to reconcile in pass 2.

## 23:25 UTC, 10 Dec — MSIX / standard-user design finished (wf_c855de19-65b)
- Full result: /home/user/p7-designs/msix-standard-user-design.json; corrected files: /home/user/p7-designs/msix/{msix,su}/.
- Verdict: both checks feasible on windows-2025 with no secret/cert/paid resource, but only as corrected (23 problems, 4 blockers: release-flavour hooks, PSModulePath, no push variant, desktop-workflow.test.ts must change in the same commit).
- Only variant (a): workflow_dispatch boolean input package_checks (default false). Never on ready PRs.
- Within D5's approval (no new workflow/schedule/matrix job; manual-dispatch steps in the approved job) -> I resolve it; record in the register (A7/D2) rather than ask.
- Store side note for D2: productName and bundle.publisher are both "UNIIVERSE"; Tauri's Store guide says they cannot match.
- Implement (#31) in a lane branched from windows-ci AFTER the D5 continuation (wf_0ccd1d5d-750) lands, so desktop.yml does not conflict.
- Review inputs copied durably to /home/user/p7-designs/reviews/.
- Disk: trimmed p7r (idle) target -> 12 GB free.

## 23:30 UTC — D4 facts research launched (wf_ddecef59-532)
- Five questions (clear browsing data in Tauri 2.13; NSIS uninstall/update; MSIX uninstall + Credential Manager; scope narrowing + revoked sessions + VACUUM; change-log retention / addition 4), each checked by a skeptic. Result feeds register pass 2's D4 fixers.
- My decisions for pass 2 (binding on its agents):
  1. D4 needs the owner: an acknowledgement, given by approving Q1a (which must state what B leaves), or "D4: D"/"D4: E"; best before phase 8 closes, at the latest before members install (completeness R2 + owner F14).
  2. Permission changes (security F1): narrowing deletes out-of-scope rows at the next pull (SYNC.md §2 already); a disabled/deleted account loses the copy at the next contact; deleted rows must not stay recoverable in PGlite's files (compact or rebuild after a narrowing) -> requirement for phase 9; a PC that never connects keeps what it had (limit, stated in Q1a).
  3. Uninstall (MSIX design open question 5): uninstall deletes the app's data and saved sign-in; an update never does (phase 16, A7 check reports leftovers). Store route: MSIX runs no code at uninstall, so the credential can stay until D1's 24 h expiry.
  4. Riot key wording: "server-side only: production's Vercel environment, and only if the global builds are switched on, a protected GitHub Actions environment; never in a client, installer, bundle, repository or log" (A6, ADR 0019 corrections for ADR 0007:22; fix #389 only if its text is wrong on this).
  5. MSIX/standard-user checks: within D5's approval, manual dispatch input only; I implement them.
- "2.0/windows-check" push mentions: none left in any lane except D5's history line (correct). Dropped from pass 2.

## 00:15 UTC, 11 Dec — container restart; all 7 workflows resumed
- Nothing lost: every lane had committed and pushed (p7d had 4 unpushed: pushed 6f31d0b).
- D5: 054077f records Desktop run 48675422294 at 1458c33 — BOTH JOBS PASSED (first green Windows run of the lane). Runs: 48666020174 (32d0662, native check failed), 48675422294 (1458c33, success). Resumed with a SECOND CONTINUATION note (original script copy: scratchpad/p7-d5-integrate-continue.orig.js).
- Resumed: wf_6128b01c-6ff (register: check, settle), wf_f567d3e4-078 (7i R2), wf_22a91fc2-294 (wave 2: R3, local-copy verify, images fix), wf_9b14a3ac-709 (args plan8 from reviews/plan8-from-transcript.txt), wf_434fa786-602 (args plan9), wf_ddecef59-532 (D4 research), wf_0ccd1d5d-750 (D5).
- PostgreSQL restarted. Disk: deleted 14 stale scratch dirs (plain dirs, not worktrees, none referenced) -> 13 GB free. Kept scratchpad/pwsh (PowerShell, for #31).

## 00:50 UTC, 11 Dec — D4 research done (wf_ddecef59-532) -> /home/user/p7-designs/reviews/d4-research.json
- Tauri 2.13 has Webview::clear_all_browsing_data (Rust only; ClearBrowsingDataAll on the app's profile) BUT: returns before the data is gone, no completion signal, failures only log::error! (no logger configured) -> phase 8 needs WebView2's own call with a completion handler (with_webview + webview2-com dep) or a verify-after step. It also wipes IndexedDB/localStorage = the recovery log and planned outbox that deleteCopy keeps -> pending changes must be dealt with first.
- Left after a clear: EBWebView browser-wide files (Local State), crash minidumps (sent to Microsoft unless IsCustomCrashReportingEnabled; no Tauri option), instance.lock, window-state.json, image-cache v1\public.
- NSIS (tauri-bundler 2.11.0 in cli 2.13.0): uninstall deletes app data only if the checkbox is ticked and not in UpdateMode; hooks can tell update from uninstall.
- MSIX: uninstall removes ApplicationData and virtualized AppData/HKCU; no code runs at uninstall; Credential Manager entries stay (check details in the JSON).
- Scope narrowing: enforceScope removes out-of-scope rows at the next pull (apply.ts:140-159); PGlite keeps deleted rows in its files until vacuum (measured on Node FS).
- Change-log retention: nothing sets it; no doc gives a number; pruneLog only called by tests.
- Extra decision: teammates' usernames leave members' copies (website shows a username only to the account itself and admins) -> phase 9 catalogue requirement (directive: do not cache what a user may not access).

## ~01:00 UTC, 11 Dec — OWNER INSTRUCTIONS (binding)
- "Approved. Scale review depth according to risk immediately." Low: automated validation + targeted regression tests. Medium: one independent review + targeted regression + integration validation. High: comprehensive independent reviews, skeptic panels, rigorous validation.
- High always: authentication, permissions, privacy, Riot compliance, synchronisation, data integrity, database migrations, application signing, update security, production infrastructure.
- Avoid redundant reviews, unnecessary workflows, repeated full-suite runs, excessive docs of minor details. Full regression + comprehensive QA at major integration milestones and before release.
- D6 APPROVED: standing permission to merge validated PRs into uniiverse-2.0 (required checks must pass; main stays protected).
- Wants D2, D7, D8, A6 consolidated: exact actions, recommended options, costs, lead times. Plan consolidation review. Revised estimate: continuous vs calendar.
- Done so far: 7i and D5 scripts patched (no per-finding skeptics; fixer reproduces each finding with a failing test). Watchers b0aupo8hz (7i review) and b2roq3c6v (D5 review) -> on finish: TaskStop the workflow, resume with the patched script. Originals: scratchpad/p7-window-7i-continue.orig.js, p7-d5-integrate-continue.second.js.

## 01:20 UTC, 11 Dec — risk-scaled lanes running
- Register fix round DONE (wf_6128b01c-6ff): 68 settled (13 applied, 55 adapted), 9 deferred, 0 refuted; consistency 11 issues (10 settled, D9-interim-vs-A6-text left to A6). Settle ebb19ec pushed. Result saved: reviews/register-fix-round-result.json.
- Merged 2.0/plan-consolidation (ad2dc92: ADR 0020, PLAN consolidation, CLAUDE.md §9) into the register branch: add31ae, pushed.
- Register FINAL PASS launched: wf_3c7150a2-820 (task w3p4oetqy): A (A6 vs #389, key wording, MSIX outcome, publisher-name check, D6 approved, "Start now" pack; may fix #389 in /home/user/uniiverse-riot), B (D4 with decisions 1-6), C (one independent check), D (settle, ADR 0019 Review section, PLAN progress line, pnpm verify, push). After it: SendUserFile the register + approval paragraph (owner items only); correct the chat differences A reports.
- 7i: stopped at skeptics, resumed with patched script (task wwe7ak0ii): fix stage, findings reproduced by failing tests. Review R2 found R2-7i-1 (major, not introduced? "introduced": false): Try again on an error page.
- D5: stopped at skeptics, resumed with patched script (task wfbs0bx2a). Review found F1 (minor, introduced: first-appearance check can't tell a window created visible).
- Task ids: wave 2 w01hnrbvy (wf_22a91fc2-294), phase 8 design wjmqqad8s (wf_9b14a3ac-709), phase 9 design w6f2o8vwo (wf_434fa786-602).

## 01:45 UTC, 11 Dec — wave 2 done; 7r started
- Wave 2 DONE (wf_22a91fc2-294), saved reviews/wave2-result.json. Heads: local-copy 8695755 (7n + fix; 18/18 mutants; tests/db 1,130 on PG16), images f0cc092 (7q R5a fix: re-check after wait), settings 0ba162f (7k parts 2-3, 7l desktop + fix: U+2212 offsets). All pushed.
- 7r launched: wf_765ed808-ac6 (task w6ick4gw6) in uniiverse-p7i: merges origin/2.0/phase-7-windows-ci first (resolves lib.rs + server_client.rs in-lane), then 7r (seam + resource icons), one review R5c, fixer. Web specs on E2E_PORT=3271.
- Waiting: 7i fix (wwe7ak0ii), D5 fix (wfbs0bx2a), register final pass (w3p4oetqy), phase 8 design (wjmqqad8s), phase 9 design (w6f2o8vwo).
- Next when 7i lands: windows-ci merges window-shell (7i) [D5 lane or me], Windows run; local copy lane merges windows-ci then 7o; release lane merges windows-ci then 7j + #25; then p7 integration (settings clean; register README conflict).

## 02:00 UTC, 11 Dec — 7i done
- 7i DONE (wf_f567d3e4-078): window-shell 5ec22c9 (R2-7i-2 fixed: in-app link opens the address it was judged by). Saved reviews/7i-result.json. Windows checks expected after merge: desktop unit 31 files / 435 tests (+ new), specs.
- R2-7i-1 (major, pre-existing from ca1c1b3, fails 7i's design check "Try again renders"): fix launched now, wf_310156be-4ce (task wki90gs1o), failing browser check first via window.__desktopDb.query refusal.
- Then windows-ci merges window-shell (7i + Try again) when the D5 fix round (wfbs0bx2a) ends.
- 02:30 UTC: Try again FIXED: window-shell 406d767 (reset only refreshes; error pages keyed by renderKey = path?query|renderGeneration, not dataGeneration: same-address navigations also clear). Desktop unit 31 files / 437 tests. Web observation tracked as task #41 (PageError uses Next's reset, not retry).
- Register pass: D4 revised (2192df0, 006858b, ...); check:final running. Phase 8: plan:phase8 running. 7r impl running. D5 fix running.

## 02:25 UTC, 11 Dec — D5 done; integration started; phase 8 plan done
- D5 DONE (wf_0ccd1d5d-750): windows-ci 808e826; review fixes F1,F3,F4,F6 (F2 tracked: Team Hub check needs the test shell, 7j); Desktop run 48693013089 passed on Windows. Saved reviews/d5-final-result.json. Lane round used 3 of 4 Windows runs.
- Disk: moved p7win's src-tauri/target to uniiverse-p7 (reuse deps); deleted p7w and p7s targets (lanes finished) -> 26 GB free.
- INTEGRATION launched: wf_98d740ea-aab (task w27zk4ysj) in uniiverse-p7: merges windows-ci, window-shell (vitest.config.ts), settings, local copy (db.worker.ts, vite.config.ts, start-inputs.ts); quick checks; push; dispatch Desktop on 2.0/phase-7-desktop-foundation; then validate:p7 (desktop e2e, native, tests/db, web specs E2E_PORT=3281) + read the Windows run. Images (7r running) and register (final pass running) join later; then mark #387 ready.
- PHASE 8 PLAN DONE (wf_9b14a3ac-709): /home/user/p8-designs/PLAN-phase8.md (8a-8y; lanes harness, server, shell, folders, page; wave 0 before M1 with Windows first). Saved p8-designs/phase8-design-result.json. Owner question P8-R (refused sign-in deletes the hidden copy?).
- CONFLICT found: register D4 item 5 (Agent B) says a disabled/deleted account loses the copy at next contact, "phase 8 adds an answer"; phase 8 plan builds "no refusal is a deletion signal". My resolution: a token-held "account-ended" answer (only to the holder of that session's token; sign-in answers unchanged) -> wf_ba4f83d0-b03 (task wqy4mtry7): design into PLAN-phase8, one attack, apply; returns the register's D4 sentence and P8-R text. Then a register follow-up agent adds P8-R, D8's lines and Q1a's five facts (PLAN-phase8 §6) and aligns D4.

## 02:45 UTC, 11 Dec — register final pass done, delivered
- wf_3c7150a2-820 DONE: register branch 708e758 (pushed). A: A6/#389 (fixed #389 be4490d: key wording + CommunityDragon only if enabled; 17/17 test, verify ok), key wording in ADR 0019 for ADR 0007:22, MSIX outcome in D2/A7, publisher display name != "UNIIVERSE", D6 approved, Start now pack. B: D4 (needs you: yes via Q1a, or D4: D/E; eight additions), ADR 0004/SYNC/FEATURE_PARITY/PLAN lines. C: 12 issues; D: 10 applied, 2 adapted; ADR 0019 Review table; PLAN log; pnpm verify ok. Saved reviews/register-final-pass-result.json.
- Register SENT to the owner (SendUserFile). Corrections to my chat list told in the message.
- Follow-ups for the register (after wqy4mtry7): P8-R + D8 lines + Q1a five facts from PLAN-phase8 §6; D4 item 5 sentence from the ended-account design; CLAUDE.md §9 key wording "server-side (ADR 0007, as corrected by ADR 0019)" (mine to fix, not the owner's).
- AW6 is needed BEFORE phase 7 merges (M1): owner reply "Approve the §9 wording" or "convert".

## 04:15 UTC, 11 Dec — owner decisions recorded; p7 green fixes; images merged
- Owner's 11 Dec decisions: ADR 0021 + register/PLAN/TESTING/CLAUDE.md §9 on register branch baefaf0 (pushed). PLAN log row's Commit column still says "ADR 0021": fill baefaf0 with the ADR 0022 apply.
- Ended-account design DONE (wf_ba4f83d0-b03): F1-F10 applied/adapted in p8-designs (PLAN-phase8, server.md, desktop-session.md); table ended_desktop_sessions; P8-R has three parts (window, reactivation, refused sign-in); phase 8 records named by role, numbers 0023-0025. local-protection.md NOT edited (F3 lines, State, §3.2).
- p7-green DONE (wf_bddcb090-cb8): 43632c9 (router-errors start closure incl. dynamic imports + precondition; clipboard /\r?\n/; chunks.ts comment), 5471237 (native check: page stayed = same document, not path; Windows failure in run 48705294799). Teeth check PASS.
- Desktop run 48710391243 dispatched on 5471237 (04:03): expect 38/38 specs both jobs, Windows native 28/0/5.
- Images lane merged into p7: 8870337 (config.test.ts imports; read-paths comment). .env.example path filter: 542cbed (test failed first; actionlint 1.7.12 clean). Local desktop e2e on merged tree running (scratchpad/p7-merge-e2e.log). NOT pushed yet.
- #388: ready, CI green on 9f8733e (run 48704277042). Sentence unchanged; date 11 Dec. No independent review this step (only dates + doc sentence changed).
- #389: updated 9ed3c4c (Store private audience; certification account; "requires an internet connection ... no offline use and no offline queue"); review running in wf_7266743e-c50. Must match ADR 0022 when it lands.
- Running: connectivity wf_51ef1d88-22b (design stage), main-prs-final wf_7266743e-c50 (pr389:review), D4 research agent a4c798742aabc8ff9, #31 MSIX agent adc51c811024ddea4 (waits for my probe message).
- Wave 3 plan: 7j now (test shell, native check two modes incl. Team Hub = D5 F2, #25 connect-src IPC required; medium: one review, failing-first fixes). 7o after ADR 0022 + D4 research (store choice injectable for D4's memory-only gate; drop outbox comments per ADR 0021; high: review + skeptics).

## 05:00 UTC, 11 Dec — Windows green on 5471237; main merged (p7m)
- Desktop run 48710391243 (5471237) SUCCESS: Windows unit 49 files, cargo 143, specs 38/38, native 28/0/5 (WebView2 158.0.4370.45); Linux cargo 137, specs 38/38. Router, clipboard and native-check fixes now TESTED ON WINDOWS.
- p7 pushed at 542cbed (images merge 8870337 + .env.example filter). Local desktop e2e 44/44 on 8870337.
- Main moved (other session's Multikills PRs #390/#391/#393/#394). Merged origin/main cf332d4 into a copy: worktree /home/user/uniiverse-p7m, 1727d12 (detached, parent 542cbed); conflict src/lib/format.test.ts import only. verify 2332 passed; desktop unit 687; both desktop builds + scan + parity 3,149/3,157; web build ok; web specs multikills/leaderboards-recent/new-season/large-text/one-screen 142 passed 25 skipped; desktop e2e running. Main since moved to d392908 (STATUS.md only): merge it too, then ff p7 to it and push.
- D4 research DONE: p8-designs/d4-encryption-verification.md (partly reliable; only VT_I4=1; gate §5-6; probe §7.6; YAML §8; optional windows-11-arm job §8.3 needs owner OK under CLAUDE.md §6 + billing check). Package-checks agent (adc51c8) resumed: merge p7, add probe (input bitlocker_probe, env-gated), one probe run, wait for review findings before the package_checks run. Reviewer a1bdbc9 covers package checks + BL- probe findings.
- Wave 3 wf_d1677263-7f4 (task wrxplf0fp): 7j (p7r) and 7o (p7c) implementing from 542cbed.
- Connectivity wf_51ef1d88-22b: ADR 0022 draft done (start: frame, data after server answer; 10-min read-only grace then lock; writes online only; offline classes -> kind read/write; phase 12 -> Connectivity and failure handling); attacks running.
- #389 finish (wf_7266743e-c50) applying review F1-F7; it merged main again (a5aa7ac). F6: "no offline use" vs ADR 0022's grace — align after ADR 0022.

## 04:45 UTC 11 Dec
- p7 = c62be2b (main d392908 merged), pushed; tests/db (leaderboards, multikills, recent-view, refresh-status, jobs) 12 files / 62 passed. #47 done.
- Running: connectivity attacks (wf_51ef1d88-22b, task wt3qrbbu0); #389 finish (wf_7266743e-c50, wpo0yxa6z); wave 3 7j/7o (wf_d1677263-7f4, wrxplf0fp); #41 try-again (wf_a12e1231-a81, w504i03u7); package-checks agent adc51c811024ddea4 (merged 542cbed as 693169a, adding bitlocker-probe.ps1, running verify, then ONE dispatch bitlocker_probe=true); reviewer a1bdbc9a37ec01be5 (package-check diff 4e86880..c99e2f1 + probe).
- ETA basis (previous): phase 7 ≈1, 8–9 ≈4, 10–12 ≈6–7, pre-release ≈2, phase 18 ≈1, + Store cert ≤3 business days = 14–16 continuous days. ADR 0022 draft: phase 12 shrinks to 1/3–1/2; phase 8 +1–2 days (its unit is human-days; scale to agent-days when finalising).

## 11 Dec 2026, 06:40 UTC
- ADR 0022 written to p7d (docs/2.0/decisions/0022-connectivity-required.md, untracked until the apply finishes), with one wording change from the reviewed text: the two D4 questions (WebView2's storage in memory mode; whether the most sensitive fields download on an unconfirmed PC) are settled in phase 8's design and reported to the owner, not left as owner decisions.
- Apply workflow wf_d6b8ada1-171 (task wgymt8fl3): 4 apply agents by file group, a sweep, one independent check, one fix. Commit after it returns (I commit; agents do not).
- #389: c005814 (RIOT_COMPLIANCE line 50 names ADR 0022 as accepted; test follows). CI 48728375786 running. Description and ticket unchanged (5,998 / 3,577 chars).
- #388: description updated with CI 48719920825 green on bfb75da.
- Wave 3 (wf_d1677263-7f4): fix:7j stopped at the script's ff-only step (P7 moved to c62be2b). fix:7o will stop the same way. 7j fix round rerun as a separate agent (merge P7 first, then 7J-CRED, 7J-TARGETDIR, 7J-COPY); its findings in scratchpad/w3-7j-review.json. After it: review the secure.rs diff myself, dispatch one Desktop run on 2.0/phase-7-release-build.
- Phase 8 working files: an agent applies ADR 0022's 15 phase8_adjustments and amendments #98-#100 (backups in scratchpad/p8-backup-0022/).
- Probe run 48727364691 (b4sp56mhs) in progress; step 8 (Windows unit tests) passed. After it: ONE package_checks dispatch on 2.0/phase-7-package-checks.
- Owner report draft: scratchpad/report/main.md + appendix-riot.md; placeholders for #389 CI, D4 and the approval question.
- 06:50: phase 8 adjustments applied (agent done; backups scratchpad/p8-backup-0022/). Open: lines 238-240 of the D4 notes; the P8-R notes' window mentions (PLAN-phase8 ~215, 600, 634, 755, 1148) to follow the hidden bound. PLAN-phase7.md's Basis now notes ADR 0022 supersedes its offline passages.
- Certification account design workflow wf_7dc5261e-34c (task wbxv41kho): design -> 2 attacks -> revise into /home/user/p8-designs/certification-account.md.
- D4 gate workflow script prepared at scratchpad/p8-encryption-gate.js (args.probe = run 2 summary): design -> 2 attacks -> revise into p8-designs/encryption-gate.md -> integrate both designs into PLAN-phase8.md -> check. Launch after probe run 48727364691's results.
- 07:00: probe run 2 (48727364691) done: all 13 states; unelevated readers (standard user AND UAC-filtered admin) get VT_EMPTY from the shell property; fveapi correct for all; §6.5 predicate right on all 13. Recorded as §7.8 of the D4 notes. Encryption gate workflow wf_4ed2399f-f1a (task ww9816kzj) launched.
- Package checks run (d) 48732136431 on 9771cde (watch bgl1sm3of).
- 7j fix round done: 8b9ab69 (session token keyed by the build's identifier: Windows target desktop-session@<host>.<identifier>), 8f6d9c7 (cargo metadata target dir; test shell moved, release name removed). Desktop run 48732944342 on 8f6d9c7 (watch b3e1unvua).
- M1 INTEGRATION NOTE: after merging p7pkg and p7r into p7, update package-check.ps1 ($Target), package-check.mjs (SESSION_TARGET) and package-check.test.ts (the secure.rs SERVICE assertion) to the identifier-keyed target desktop-session@127.0.0.1.app.uniiverse.desktop, then run the package-check unit tests and a package_checks Windows run.
- 7o impl done: 05a3ffc, eaa5809 (pushed); Windows run 48730525376; review:7o running in the wave 3 workflow; fix:7o will stop at ff-only (rerun separately).

## 11 Dec 2026, 07:30 UTC
- ADR 0022 committed on 2.0/phase-7-decision-register as 52b0473, with the reviewed wording restored at 0022:347 and :500. The two D4 questions (WebView2's storage in memory mode; whether the most sensitive fields are downloaded on an unconfirmed PC) stay the OWNER's product decisions: phase 8's gate design proposes an answer to each, and the owner decides. PLAN-phase8.md:954 says so.
- FOLLOW-UP: the encryption gate workflow (wf_4ed2399f-f1a) integrate step was told to rewrite d4-encryption-verification.md §6.4 ("product decision for the owner") to "settles both ... reports to the owner". After it runs, change that wording back to: the gate design proposes, the owner decides. Then bring both questions to the owner with the design's recommendation.
- Owner report sent 07:30 (scratchpad/report/UNIIVERSE-2.0-report-2026-12-11.md). Awaiting: merge #388, #395, #389 into main (sequential, each updated and re-checked); optional windows-11-arm manual probe job.
- M1 on the phase branch via worktree /home/user/p7-m1-merge (branch m1/merge-decisions, pushed as HEAD:2.0/phase-7-desktop-foundation): 6debf6e (p7d merged), 89e23b4 (ADR 0022 #88-#91, #95), 7ddbe5b (package checks merged; run 48732136431 D2 12/12, A7 12/12), 5940619 (TESTING §5, jump list). /home/user/uniiverse-p7 is still at c62be2b on purpose (design agents read it); fast-forward it after they finish.
- Next M1: merge 7j (after run 48732944342) with the package checks' target renamed to desktop-session@127.0.0.1.app.uniiverse.desktop (package-check.ps1:42, .mjs:70, .test.ts:246-249); then 7o (after its fix and run); then #92-#94; one Desktop run with package_checks on the phase branch; then 7s, 7t, 7u.

## 11 Dec 2026, 07:55 UTC
- 7j merged into the phase branch as 6e056b5 (run 48732944342 green), with the package checks' target renamed to desktop-session@127.0.0.1.app.uniiverse.desktop and package-check.test.ts pinned to 7j's `launched` variable.
- Wave 3 workflow wf_d1677263-7f4 finished: 7o's run 48730525376 green (Windows job 60m57s of 75; copy-lifecycle.spec 23.6 min desktop-client + 4.2 release on Windows). fix:7o stopped at ff-only; 7O-UNCHANGED still open.
- Launched wf_52b42dff-e8e (task wfksmzop2), "m1-local-copy", working in /home/user/p7-m1-merge: merge 7o (native-check conflict) -> #92-#94 -> fix 7O-UNCHANGED -> spec speed / Windows timeout -> validate -> push; review:7o; fix:7o; windows:m1 (one Desktop run with package_checks on the phase branch). DO NOT touch /home/user/p7-m1-merge until it finishes.
- Dependabot alert 14: minimatch 11.0.6-11.0.9 (patched 11.0.10), development scope, low. No runtime exposure. Fix by a lockfile update in a later batch into main (a lockfile change deploys production), or with 2.0's merge.
- After wf_52b42dff-e8e: 7s (native check additions) -> 7t (records/docs, following ADR 0022/0021) -> 7u exit check + M1 comprehensive review -> mark #387 ready -> CI -> merge into uniiverse-2.0 under D6.

## 11 Dec 2026, 08:40 UTC
- Certification account design wf_7dc5261e-34c DONE: /home/user/p8-designs/certification-account.md (922 lines; design -> privacy + operability attacks, 24 findings, 22 accepted, 2 narrower -> revision). Option (A) labelled real data under per-window pseudonyms, precision cuts, default-deny prelude, password only in certification_windows (1.0 never signs it in). Effort in its own unit: 11.5-17 agent-days (phase 8 5-7, phase 9 3-5, phase 10 2.5-4). My ETA unit (continuous days) is coarser: estimate +1-2.5 continuous days over the report's phase 8 allowance. Recheck when the revised ETA goes to the owner.
- New owner question P8-C (A15 text): part 1 labelled real data (A recommended; B recent games only; C no game data; D made-up data), part 2 post-publication checks (accept the risk). Bring it to the owner WITH the two D4 questions after the encryption gate finishes, in one message, before phase 9 builds the certification map (phase 8's part is common to A-C).
- Apply "To apply" A1-A20 (PLAN-phase8.md) and B1-B6 (phase 9 brief) ONLY after wf_4ed2399f-f1a finishes: its integrate step edits the same files.
- C1 (SYNC.md:10) goes with phase 9's change set; C3 is phase 10's plan input; C2 (a note under RIOT_COMPLIANCE.md:48) waits until #389 is in main, then goes in on the 2.0 branch (do not churn #389 while it awaits approval).
- Phase 7 workflow wf_52b42dff-e8e: integrate:7o committed 7474b53, 39e2d72, 5b17d12, 3359c7b; working on the spec speed / Windows limit.
- CORRECTION 08:55: the gate workflow wf_4ed2399f-f1a's integrate step applies BOTH designs' "To apply" (encryption gate + certification account) to PLAN-phase8.md and writes phase9-brief-additions.md; its check step reads the result. Do not apply the certification inserts by hand; settle the check's findings after it.
- 7t (records and documents) started early as a background agent in NEW worktree /home/user/p7-m1-docs (branch m1/records from 3359c7b; commits locally, no push). TESTING.md is left for the join after 7s; the agent writes its TESTING notes to scratchpad/7t-testing-notes.md.
- Next, when wf_52b42dff-e8e finishes: workflow for 7s (native check additions: IMG 6, N2 426, N3 download, N4 clipboard; E4a spec) -> R5a adversarial review -> fix -> JOIN (merge m1/records into m1/merge-decisions, TESTING.md from the notes + final checks, push, one Desktop run with package_checks). Then 7u: exit check + M1 comprehensive review (dimension reviewers + batched verify) + fix + final Windows run.

## 11 Dec 2026, 09:40 UTC
- 7t DONE (agent a138865e64d3a512f): /home/user/p7-m1-docs, branch m1/records, local only: 8f1c549 (ADRs 0014, 0015, 0017, 0018; 0016 finished with Windows evidence), 04730ee (PLAN.md), 09fde49 (SYNC, FEATURE_PARITY, RESPONSIVE, STANDARDS, DEPLOYMENT, handover, desktop README), 1584c7c. 20 md files; pnpm verify 2,335 passed. TESTING notes: scratchpad/7t-testing-notes.md. Left for the join: TESTING.md (from the notes); TESTING.md:27 (Admin -> Data); PERFORMANCE.md's "WebView2, phase 7" row -> phase 13; DECISION_REGISTER D9 ("Linux only" -> tests/images.rs passed on Windows) and INFO (DDRAGON_BASE_URL not yet in .env.example/DEPLOYMENT); a TESTING §8 row for an older copy's upgrade in WebView2 (phase 15).
- Freed 16 GB: deleted the build folders of merged lanes p7c and p7r.
- Phase branch pushed by wf_52b42dff-e8e at 56bb70e (7o merged; spec faster; Windows job limit 100 min). Its review:7o / fix:7o / windows:m1 continue.
- 7s workflow wf_996a688f-def (task w1106pkh7) in NEW worktree /home/user/p7-m1-native (branch m1/native from 56bb70e; local only): impl -> R5a adversarial review -> skeptic verify -> fix.
- NEXT (7u workflow, after wf_52b42dff-e8e AND wf_996a688f-def): JOIN in p7-m1-merge (merge m1/native + m1/records; TESTING.md; the small doc fixes above; validate; push) -> Windows dispatch with package_checks ‖ Linux exit check (§5) -> M1 comprehensive review (dimension reviewers + batched verify) -> fix -> mark #387 ready -> CI -> D6 merge.
- 09:50: MAIN MOVED to 7d514e6 (owner merged #396 "installed app's cold launch": src/app/globals.css +27, e2e/cold-launch.spec.ts, e2e/launch-frames.ts, e2e/webkit.spec.ts, MOBILE/RESPONSIVE/OWNER_CHECKLIST docs; and #397 STATUS.md). merge-tree: #388, #389 (STATUS.md auto-merges) and #395 all merge cleanly with the new main. Update each at approval time, as the report said (each updated and re-checked, in order #388, #395, #389).
- The 7u JOIN must also merge origin/main (7d514e6) into the phase branch (CLAUDE.md §9: when main moves, merge it into 2.0, never rebase). Expect a RESPONSIVE.md conflict with 7t's "Desktop window" section; check the desktop build, parity and e2e after it (globals.css is compiled into the desktop).
- 10:35: GATE WORKFLOW wf_4ed2399f-f1a DONE. encryption-gate.md (2,347 lines; 31 findings: 27 accepted, 4 narrower). Integrate applied certification-account then the gate to PLAN-phase8.md (1,377 -> 1,785), d4 §6.4 (D1: the two questions "remain the owner's product decisions", go to the owner as P8-M, recommended answers built meanwhile -> the §6.4 follow-up is SATISFIED, nothing to restore), and wrote phase9-brief-additions.md (173 lines; B1-B6 cert + premise 8 replacement). Backups: scratchpad/p8-backup-integrate/.
- Check found 10 gaps; all verified against the sources and applied (scratchpad/p8-check-fixes/apply.py; before-copy kept): 8s builds/tests connectionNeeded's reason, Try again, Sign out on this PC and the retry schedule; exit row for ADR 0022 decision 1; replan_on_web_folder in 8ab; optional windows-11-arm job in §6; an install past N waits for the owner (row 18, record, risk 8); 7j row now "built on the phase branch" + 8ac's runner half; 8w's synthetic-data label; LM18 "mounts the start's page"; phase 12 row no longer contradicts K3; 8z password format test. Plus the integrator's gap 1 (8c's disk pass needs 8aa's gate_probe: H lane + dependencies). Tables OK. Gaps 2-4 left as flagged (cosmetic; phase 9 brief items go to the phase 9 rerun).
- OWNER QUESTIONS now in PLAN-phase8 §6: P8-R (3 parts; never sent in this form), P8-C (2 parts), P8-M (2 parts), optional windows-11-arm job; owner action before phase 18: the 3-question member survey (counts only). Due by phase 14; nothing waits. Effort (design units): gate 14-17 agent-days (2-3 on the critical path), cert 5-7 in phase 8 (+3-5 phase 9, +2.5-4 phase 10). Revised ETA: about 15-17 continuous days (was 13-15).
- 10:41: OWNER NOTE SENT: scratchpad/report/phase8-questions-2026-12-11.md (P8-R 3 parts, P8-C 2 parts, P8-M 2 parts; member survey before phase 18; optional windows-11-arm; ETA 15-17 continuous days; cert ~11-17 Jan at 3-4 days/week, ~2-9 Feb at 2; main moved). Approvals still pending: #388 -> #395 -> #389 into main; windows-11-arm job.
- 10:50: PHASE 9 DESIGN RERUN stage A launched: wf_628f8798-c04 (task w4larrgl7). Brief: /home/user/p9-designs/BRIEF-rerun.txt (p9brief-current + phase9-brief-additions B1-B6 and C via scratchpad/p9-rerun/assemble.py + my 3 small additions: read-first gate/cert designs and ADR 0016 path; server premise 8 item; client premise 8/13 add items). Stopped-run inputs copied to /home/user/p9-designs/stopped-run/ (Lnn line numbers match the brief). /home/user/uniiverse-p7 fast-forwarded to f1c91e2 for reading. Chains: client (judge -> attack -> revise -> client.md), server (attack on corrected L53 -> revise -> server.md with §11 premise 13 server part), catalogue (delta incl. certification map + premise 8 paragraph -> one check). 7 agents. Stage B NEXT after reading A: attack:certification (4a) -> one revision of the server part and the map -> plan:phase9 (PLAN-phase9.md).
- 10:55: fix:7o pushed all four review fixes to the phase branch: 790784f (M1O-DB-COPY-STATE-GAP), d5fc836 (M1O-ADR92-EXACT), f1c91e2 (M1O-NC-TESTMODE-SKIP), ab732f2 (M1O-T1-FLAKE). windows:m1 next in wf_52b42dff-e8e.
- DRAFT PROBLEM: #387 is a draft; GraphQL is unavailable in this session (gh pr ready fails), REST cannot change draft, a draft cannot merge, and desktop.yml skips drafts. PLAN at M1 merge time: close #387 (REST PATCH state=closed, comment "superseded by #N: a draft cannot be marked ready from this session"), open a new NON-DRAFT PR from 2.0/phase-7-desktop-foundation to uniiverse-2.0 (REST POST, same body updated), let CI + Desktop run, then D6 merge. Reversible; no branch deleted.
- 11:05: 7u stage 1 script READY (not launched): scratchpad/m1-join-exit.js (join -> exit:linux ‖ windows:exit (report-only) -> record). Launch with args.native = 7s's impl/review/fix summaries, after wf_52b42dff-e8e AND wf_996a688f-def finish. Stage 2 = M1 comprehensive review (4 dimension reviewers, batched verify, fix, Windows rerun if Windows behaviour changed), then the PR swap (#387 -> new non-draft PR), CI, D6 merge.
- 11:10: PHASE 8 WAVE 0 DEFERRED until M1 completes. PLAN-phase8 schedules wave 0 (8a, 8b, 8j, 8n, 8aa) before M1, but the owner's 9 Dec rule ("Complete the outstanding review fixes, regression tests and integration checks before advancing through each phase") governs; the exit check also needs a quiet container. Nothing stalls: M1 and the phase 9 design are running. At phase 8 kickoff: lanes branch from uniiverse-2.0 after the M1 merge (the plan's "8acfd90 or later" bases are satisfied); tell 8j's agent that phase 7's Credential Manager name is now desktop-session@<host>.<identifier> (7J-CRED), not secure.rs:33's old form, and that the package checks D2.8/D2.9/D2.12 read it, so they change with 8j's new names.
- M1 review sizing: phase 7 vs uniiverse-2.0 = 377 files, +52,186/-4,791, 198 commits (includes main's merged changes). Isolate phase 7's own diff with the tree of `git merge-tree --write-tree origin/uniiverse-2.0 origin/main` against the phase head.
- 11:35: m1-local-copy wf_52b42dff-e8e DONE. fix:7o settled all four (790784f, d5fc836, f1c91e2, ab732f2; #93 kept with its neighbouring clause in #94's words: note for the amendment list "#93 applied, with the neighbouring clause in #94's words"). WINDOWS RUN 48767667744 at ab732f2 (package_checks): ALL GREEN. Windows job 40m13s/100; unit 853 passed 9 skipped; cargo 253 (windows_store 2 vs real Credential Manager); specs 71 passed 2 skipped (by design), copy-lifecycle 11.6 min; native test 24/24; release 33 passed 4 skipped by design; D2 12/12 (+D2.7 skip; D2.9/D2.12 at desktop-session@127.0.0.1.app.uniiverse.desktop); A7 12/12. Linux job 27m19s green.
- For the join: m1/native conflicts with ab732f2 in native-check.mjs's imports only (keep both lines; diskStoreWithoutOpfs in the modes import); m1/records merges cleanly. TESTING.md §4 stale (17 checks; "in-memory store" on Linux; both flavors now show the unsupported stop there). Vite 8.4: wait for a worktree's `vite preview` processes to exit between Playwright runs.
- 11:45: M1 RE-SEQUENCED to save wall-clock: m1-join-exit.js split into scratchpad/m1-join.js (join only) and scratchpad/m1-exit.js (exit:linux ‖ windows:exit -> record; args {native, join}). After the join: create a read-only review worktree /home/user/p7-m1-review (detached at the joined head) and run scratchpad/m1-review.js (args {head, base, join, native}; base = tree of `git merge-tree --write-tree origin/uniiverse-2.0 origin/main`) CONCURRENTLY with m1-exit.js. The review is read-only (no builds/tests: the exit check owns the CPU); reproduction happens in the fix stage (failing-first tests). Review shape (ADR 0020 high tier, M1 milestone): 5 dimension reviewers (native shell; local copy/start/router; shared src + server + Riot + migrator + Vercel config; build/release scan/packaging/desktop.yml; records and evidence honesty), 1 skeptic per dimension, a 2nd skeptic (attacker/failure lens) for disputed major+ findings, a completeness critic (cross-dimension contracts) + 1 skeptic. 12-17 agents: above the 10-agent guideline because M1 is a milestone review the owner requires at the high tier. Then a fix workflow (sequential fixers in p7-m1-merge, failing-first tests, a fix review, targeted validation, a package_checks Windows run if the shell or packaging changed), the PR swap and the D6 merge.
- Phase 9 stage B READY: scratchpad/design-phase-9-rerun-b.js (attack:certification -> revise:cert-server -> revise:cert-map -> plan:phase9 -> check:plan; 5 agents). Launch after stage A (wf_628f8798-c04) and after settling catalogue:check's findings.
- 11:48: 7s workflow wf_996a688f-def DONE: m1/native at 36d7eee (clean, local only). R5A-1..5 all fixed with unit tests and mutants (c48a34c, 36d7eee); Linux release 46/49 (3 skipped: shown, closeSaves, ownCopy), test 24/25 (disk store); desktop unit 848 passed 32 skipped; pnpm verify 2,335. Nothing of 7s run on Windows yet. Full reports: scratchpad/7s-reports.md. R5a's 4 record changes (PLAN §8 pictures row; ADR 0014 x2; TESTING §4) added to the join's step 4.
- 11:48: JOIN launched: wf_39de01b5-7d9 (task wndezmv10), scratchpad/m1-join.js, in /home/user/p7-m1-merge. DO NOT touch p7-m1-merge until it finishes. Next: m1-exit.js ‖ m1-review.js (review worktree /home/user/p7-m1-review at the joined head).
- 12:15: JOIN DONE (wf_39de01b5-7d9): phase branch pushed at eb0693c (merges 1c71e3a m1/native, 8c0356a m1/records, 1e8428e origin/main 7d514e6; docs d3d4703, 8957710, eb0693c). Linux: verify 2,335; desktop unit 862 passed 32 skipped; doc tests 210; build + scan + parity passed. Notes: DDRAGON_BASE_URL `??` treats empty as set (pre-existing); 2 short table rows in 1.0 docs on main (MOBILE.md:359, HANDOVER:856) left for main.
- 12:15: LAUNCHED IN PARALLEL: m1-exit wf_efcce0ab-974 (task w3392je15; exit:linux ‖ windows:exit -> record, in p7-m1-merge) and m1-review wf_b87e0caf-227 (task waw5m22aa; read-only in /home/user/p7-m1-review detached at eb0693c; base tree 5ad621f9 = merge-tree(origin/uniiverse-2.0 1ef901d, origin/main 7d514e6)). DO NOT touch p7-m1-merge until m1-exit finishes. After both: settle findings -> scratchpad/m1-fix.js (args.groups) -> PR swap -> D6 merge.
- 12:25: PHASE 8 KICKOFF SCRIPT READY: scratchpad/p8-lanes.js (args {lanes:[...], wave:"01"|"2"|"3", base:<phase branch sha>, notes?}); lanes H,S,N,F,P,G with the plan's waves; reviews RV-H, RV-N2, RV-F1, RV-G1 inside the lanes (review -> fix with failing-first tests -> recheck by the raising reviewer). Kickoff notes built in (M1 merged; 7J-CRED name + D2.8/D2.9/D2.12; Windows limit 100 min). Plan: after M1 merges, create the phase branch 2.0/phase-8-desktop-sessions off uniiverse-2.0 in /home/user/uniiverse-p8 and the lane worktrees (uniiverse-p8h/s/n/f/p/g, pnpm install each), then launch TWO instances for wave 01: lanes [G,N,F] and [H,S,P] (4 agents at once; Windows runs are remote). 8c waits for wave 2 (needs 8aa's gate_probe).
- 12:25: Phase 9 stage A: revise:server DONE (server.md, 11 sections; findings S1-S5, S7 folded, S6 in part; no owner questions); catalogue:delta DONE (900 -> 1043 lines; map 22 tables, 225 columns (+users.certification ahead); no unclassified column). Its findings outside the edit: (1) multikill-champion-rates' member rule leaks an erasure's exact time and archived members' ids to stats holders -> ADDED to stage B's map revision; (2) certification-account.md:310 cited mode.ts:42 -> FIXED to :47 (copy before: scratchpad/certification-account.before-cite.md). attack:client and catalogue:check running.
- 12:58: PHASE 9 STAGE A DONE (wf_628f8798-c04): client.md (8 attack findings, all hold; ACTION-CURSOR-FORMAT in part), server.md (7 findings), catalogue delta + check. catalogue:check: CP-1 major (server §11 and catalogue §3.14 disagree on uuid version, match-id derivation, label collisions, sealing, pull-cursor sealing, window tags; server "as members" for app_settings/brand_assets), CP-2..CP-5 minor, CP-6 (§3.13 premise 8 paragraph: accepted, I asked for it). SETTLED by me: catalogue = authority for the map, JSON paths and value forms; server.md §11 = authority for the protocol; v8 uuids; CERT_ + 8 bytes unsigned zero-padded to 20; 4-char labels with collisions kept; server's AES-GCM sealing form; pull cursor sealed; window-tagged digests/keyId (CP-2: other window -> floor, untagged -> 400, stale current -> W5); CP-3 rule by rows (no log entries/dels for rank_snapshots, team_bookmarks, on-demand); CP-4 branding names sent as stated exception (public layout shows them: src/app/public/layout.tsx:23,:46,:49,:65,:94), tagline '' ; teams.name only if public else fixed; CP-5 allowed paths per JSON value + CI check.
- 12:58: PHASE 9 STAGE B LAUNCHED: wf_4303cae9-f33 (task wwwuf1ud4): reconcile:cert -> attack:certification -> revise:cert-server -> revise:cert-map (+ multikill member rule) -> plan:phase9 -> check:plan. 6 agents. Script backup before the reconcile step: scratchpad/design-phase-9-rerun-b.before-reconcile.js.

## 11 Dec 2026, 14:08 UTC: M1 exit done, review settled, fix stage launched
- Exit (wf_efcce0ab-974): Linux every step passed at eb0693c (verify 2,335; tests/db 1,151; desktop unit 862/32 skipped; specs 72/2; cargo 251; native 46/3 release, 24/1 test; web targeted 148/126). Windows run 48780772937 (package checks): all passed except release imageNavigation. A real shell defect: WebView2 sends a refused navigation's request to the image handler, which fetches it. Recorded in aafb34b (TESTING §3 criteria 1 and 3 not met on Windows; PLAN §8 phase 7 row).
- Review (wf_b87e0caf-227): 20 findings, all confirmed (1 major VER-1, 8 minor, 11 nit). Settled in scratchpad/m1-fix-groups.json, plus M1-EXIT-1 (major) and M1-EXIT-REC. Every finding is fixed now except the records-only ones, which get wording.
- Fix stage: scratchpad/m1-fix2-run.js (the groups are embedded). Native first; its Windows run on 2.0/windows-check/m1-native is watched while copy, server, build and records are fixed. Then check:high and check:rest, a skeptic, round 2, and validate (full desktop regression plus a Windows run with the package checks; progress-log row).
- After it: PR swap (#387 to a new ready PR), CI, D6 merge.

## 11 Dec 2026, 16:34 UTC: phase 9 stage B done; window-state side fix; fix stage progress
- Phase 9 stage B (wf_4303cae9-f33) is done.
  - reconcile:cert set the authority split.
  - attack:certification found C4A-1 to C4A-6, including a blocker: arrival timing.
  - revise:cert-server: a frozen-data table, built at switch-on. Answers are served from it and only removals reach devices. Testers see no game from the switch-on day onward.
  - revise:cert-map: value forms, CI checks by type, the multikill member rule.
  - plan:phase9 wrote PLAN-phase9.md (lanes K/S/L/C/D/N, waves 0-5, about 65-68 agent-days, critical path about 18.5 after M8).
  - check:plan found F1-F13 (8 major, 5 minor). All are settled in scratchpad/p9-plan-settlements.json; F4 is split across dispatch inputs, and F5 uses a test-shell-only clock offset. They are being applied in wf_9695c09b-63a.
- Fix stage (wf_d066ae50-2b7):
  - Native fixes are at 68d5a1d. Their Windows run 48809570850 passed imageNavigation (server 0), every image check, the NAT-1 Windows test and VER-2's after-exit scan (2,284 files, 0 unread).
  - It failed only on an intermittent window_state race test in Windows cargo test ("no save found in 6920 of 282543 reads"), so the integration tests did not run on Windows.
  - Copy group done at dc44f6a (LC-1: control check on disk; ADR 0024). Server, build and records are in progress; native2 will report the flake.
- Side fix wf_8d0e29d3-5aa: window_state::read retries transient refusals (not NotFound), the race test names what it saw, and a Windows run goes on 2.0/windows-check/m1-window-state. It merges into the phase branch after the fix stage, before the PR swap.

## 11 Dec 2026, 18:03 UTC: phase 9 plan settled; fix stage at records
- Phase 9 plan settlements (wf_9695c09b-63a) DONE. All 13 applied (PLAN-phase9.md 1,514 -> 1,610 lines; catalogue-privacy.md:1094 for F11; backups *.before-settle.md). check:settle found 1 major (A: SY14's clock offset lived in the test shell, which cannot host a real sync), 3 minor (D: hidden copy only in Chromium; C: F11's rotation note only on the label; B: P12's glob missed connection-lock.tsx) and 2 nits. fix:settle fixed A (offset in the WebDriver builds only, behind a cargo feature that only webdriverConfig() turns on; the page half in the harness through DevTools; release scan checks the name and the binary), D (SY14 carries the hidden copy in WebView2), C (the note in .env.example, DEPLOYMENT.md, TRANSFER.md step 5, BACKUPS.md; mode.test.ts holds "stand-in") and B (9s scans three named modules). I applied the two nits (K9's order on sync-erasure.test.ts matches the critical path; §0 and §8 step 5 lint the feature-gated code). Effort now about 71-74 agent-days; critical path about 21 after M8 (21.5-24.5 with slack). Backup before the fix round: PLAN-phase9.before-fix.md.
- For phase 8's kickoff notes (F9): PLAN-phase8's "75 minutes" (:353, :592, :1601) and "no inputs" (:349) are out of date: the Windows limit is 100 minutes since f2414bf, and desktop.yml has the dispatch inputs package_checks and bitlocker_probe.
- Fix stage (wf_d066ae50-2b7): server done at 0e0a8a1 (SRV-1: the prelude answers 503 and logs only the digest and a code; ADR 0025; a gap it opened fixed in bc62e6f), build done at 79839c4 (BLD-1 boundaries incl. trailing $; BLD-2 desktop no-ops migrations 9 and 55, tag of 0055 left as is because db-check compares ledger tags, ADR 0026; BLD-3 data: allowlist of 14 types). Records running.
- Noticed by fix:build, not yet handled: older migration-comments tests label failures with the entry's tag and print statements via toEqual, so a failure would print 0055's tag into a public CI log. Small test-only fix after the stage (label by idx; no statement in messages).
- Window-state side fix: 14ebb81 on m1/window-state (check ref only); Windows run 48829656594 being watched.
- 18:20: Window-state side fix DONE (wf_8d0e29d3-5aa): 14ebb81; Windows run 48829656594: every Rust test passed on Windows (262: lib 182 incl. the race test and the 3 new; images 34 incl. EXIT-1's 3; server_client 11; windows_store 2), native checks 25/25 and 45+4 skipped. The run FAILED on copy-lifecycle case 7 (47.1 s against 30 s): M1-LC-1's control check on disk makes every rebuilding spec 1.5-1.8x as long on Windows (copy specs 20.1 -> 27.6 min; Windows job 67.6 of 100 min).
- 18:20: Side branch m1/side-fixes in /home/user/p7-m1-labels (off 79839c4): 2336d69 migration tests and the rewrite name a migration by idx (5 failing-first, 36/36 after); 1047795 case 7 holds FIND_LIMIT 15 s (replacing stage from the page's start) and REPLACE_LIMIT (30 s Linux, 75 s Windows; locally 1.7 s and 13-17 s; two mutants fail it); 145345f merges m1/window-state. Pushed to 2.0/windows-check/m1-side-fixes; Windows run 48846063970 (no package checks) watched by task b134i1ki5. Records (ADR 0024 consequences and evidence, PLAN §8 row 505 -> phase 13, a §10 row) go on the phase branch after the fix stage, to avoid colliding with fix:records. Then merge m1/side-fixes into the phase branch, then the PR swap.
- 18:22: The phase 8 and 9 designs and plans, and this log, now also live on GitHub: branch 2.0/designs-p8-p9 (b57c0b0, worktree /home/user/p89-designs-branch, docs/2.0/design/). Scanned for personal data first (none). Refresh that branch when a plan changes; it merges with phase 8's PR.
- 19:25: Side-fix Windows run 48846063970 (145345f) PASSED, both jobs. Windows (64m52s): unit 927 passed 9 skipped; cargo 262 (lib 182 incl. the race test and the 3 retry tests); specs 72 passed 2 skipped in 43.9 min (copy-lifecycle 21.7 min desktop-client + 5.3 min release); native 25/25 and 45 + 4 skipped; migration-comments 36/36. Case 7 on Windows: replacing began 1.7 s after the page's start, replaced 44.8 s and 45.8 s later (limit 75 s). Linux: 1.6 s, 7.4 s and 7.2 s.
- 19:40: Side branch: 26d1ae8 (R-BLD1-1, the names test's six-character `\u` escape; a mutant fails it) pushed to 2.0/windows-check/m1-side-fixes. One independent review of the side fixes running (wf_4fc2b6e8-577, task wmghjslz0), case 7's bounds judged hard. Records branch m1/side-records (/home/user/p7-m1-records, pushed to 2.0/windows-check/m1-side-records): side fixes + phase head 7bf171c merged (be818d1), then 1728845: ADR 0024's Windows measurement (cases running the control check 1.5-1.8x vs run 48780772937, non-check cases 0.94-1.05x; both projects 27.4 vs 20.5 min; case 7 47.1 s) and case 7's two bounds; PLAN §8 row 505 -> phase 13. The fix stage's validate step applies the check's other nits itself (R-VER3-1, R-BLD3-1, SRV-1-R1 tracking; its PLAN says 0001-0027: check for an ADR 0027). Drafts: scratchpad/pr-phase7-ledger.md, scratchpad/m1-side-row.md. Next: after validate commits, merge the phase branch into m1/side-records, add TESTING (run 48846063970; §2 Recovery row; criterion 2; §5 times) and the §10 row, then merge into the phase branch, then the PR swap.
- 20:04: Side review wf_4fc2b6e8-577 done: LBL-1, LBL-2 (test failures that print the module or entries 9/55), REC-1, REC-2 (records), WS-1 (no real Windows refusal test), all minor; C7-1 (nit). Verdicts: case 7 not weakened in what it names, the read retry and the unicode test correct. Fix workflow wf_4748de44-202 (task wopt3tyel) runs lanes window (held-file cfg(windows) tests, fixed + mutant runs dispatched, which I read and cancel), case7 (retitle, comment, rebuild times in the boot record, then a review) and leaks. REC-1/REC-2 done by me: 40418bd on m1/side-records (pushed): ADR 0024 (missed bound 47.1/47.2 s, the 75 s tripwire's basis, test flavor), PLAN:197, the phase 13 row (target, trigger, constraints, first step), PERFORMANCE.md §4's replacement row (30 s). The validate step dispatched its Windows run on the phase branch at 19:59 and writes ADR 0027 in p7-m1-merge (do not touch until it finishes). Designs branch refreshed with PLAN-phase8's M1 edits.
- 20:18: WS-1 fixed run 48865830629 (08db700): Windows cargo test step passed; both held-without-sharing tests ok, lib 184 passed (182 + 2), the race test (a_save_replaces_the_file_while_another_handle_reads_it) ok; run cancelled after the step as planned (its spec step was cut by the cancel). Mutant run 48865931268 awaited. Leaks branch pushed to its check ref with upstreams set (local fetch refspec for 2.0/windows-check/* added).
- 20:20: WS-1 mutant run 48865931268 (ee85f52): cargo test FAILED as it should: held-for-a-moment (None instead of the save) and the two injected-error tests; throughout and race tests ok. Cancelled. Merged m1/fix-window-read into m1/side-records (c83c4ab) + ADR 0016 evidence line, pushed.
- 20:44: review:case7: no findings, behaviour unchanged; 3 nits (commit message basis: corrected in the merge commit a690f2b, not amended; two comments fixed in the next commit). Records branch renamed locally to 2.0/windows-check/m1-side-records (the stop hook wants origin/<same name>).
- 20:46: wf_4748de44-202 DONE (4 agents). Leaks lane e2b1608 (LBL-1 f4adc75, LBL-2 b8e8b9d, sweep e2b1608: the lifecycle spec's applied via e2e/applied-migrations.ts; reviewed by me, no weakening). All three lanes merged into 2.0/windows-check/m1-side-records (77c57f5): desktop typecheck clean, cargo fmt clean, desktop unit 62 files 922 passed 32 skipped. Pushed. Next: the validate step (Windows run 48864002641) finishes, then the phase branch merges in.
- 21:45: Phase branch 061035d merged into 2.0/windows-check/m1-side-records (ad3d494): conflicts in PLAN (local-copy evidence; §8 one phase 13 row "A rebuild's cost on Windows", imageNavigation row dropped) and ADR 0024 (Windows evidence in three sub-bullets, Defender's real-time protection off during the specs). §10 side-fixes row added; PLAN row for migration 0055 (phase 14) notes what can still print the tag: checked with a marked error that Vitest 4.1.12 prints causes (so Drizzle's "Failed query" statement) in the terminal, and on GitHub Actions its annotation adds the error's own properties (StageError.tag). 2b3dfe8 corrects case 7's limit comment ("under Defender's scan" was wrong). pnpm verify on 2b3dfe8: 254 files, 2,341 passed, 1 skipped; doc-reading tests pass.
- 21:45: Records merged into 2.0/phase-7-desktop-foundation (470f929, tree identical to 2b3dfe8), pushed. uniiverse-2.0 has no ruleset or protection, so D6's checks are all of the PR's: CI and both Desktop jobs. Draft #387 closed with a comment; ready PR #398 opened (body from scratchpad pr-phase7-body.md). Runs: CI 48882168316, Desktop 48882168283, Workflow lint 48882168278 passed. Watcher task b0sbqi3zm.
- 22:47: PR #398 (phase 7) MERGED into uniiverse-2.0 as 9ab3281 under D6 (merge method, sha 470f929), after CI 48882168316, Desktop 48882168283 (Windows 60m22s: unit 945 passed 9 skipped; cargo 264; specs 72 passed 2 skipped in 40.4 min; native 25/25 and 45 + 4 skipped; Linux 24m13s) and Workflow lint 48882168278 passed. Case 7 on Windows: replacing began 1.7 s after the page's start, replaced in 37.5 s (control 24.3/23.5 s, removal 1.3/1.4 s, new copy 11.9/12.4 s), with Defender's real-time protection off on the runner; Linux 6.7/6.8 s.
- 22:53: Records PR #399 (2.0/phase-7-ci-record, bc02fad) MERGED as f1df919 after CI gate 48892880592: TESTING.md (phase 7 tested in CI; exit criteria met at 470f929), PLAN.md (phase 7 Done, M1; two phase-7 §8 rows closed; the phase 13 row's first step done on the runner), ADR 0024 and PERFORMANCE.md §4 (the rebuild's parts), DECISION_REGISTER (#388 and #389 ready).
- 22:55: Phase 8 set up: branch 2.0/phase-8-desktop-sessions at f1df919 (pushed); lane worktrees p8h/p8s/p8n/p8f/p8p/p8g fast-forwarded to f1df919, pnpm install done; stale cargo targets removed (uniiverse-p7, p7-m1-check-target) and p7-m1-merge's moved to lane N; 36 GB free. Kickoff notes: scratchpad/p8-kickoff-notes.txt (ADR 0023-0027, Defender off during the specs, 37-46 s replacements, migration-list printing, per-lane Rust targets, 60-68 min jobs).
- 22:56: Phase 8 wave 1 launched in two workflows of scratchpad/p8-lanes.js: lanes G, N, F (wf_cfb0a19b-fbc, task w4x6jt0rz) and lanes H, S, P (wf_abe7b1a6-2b7, task wogy7yw3u), wave "01", base f1df919.

## 12 Dec 2026, 00:48 UTC: container restart during phase 8 wave 1
- The restart stopped both wave 1 workflows (wf_cfb0a19b-fbc: G, N, F; wf_abe7b1a6-2b7: H, S, P). Postgres was down after it (started again).
- State found: H 8a DONE (a62142d; F0 passed on Windows, run 48898101090). N 8j at 84bd68e, its Windows run 48900248620 passed (not yet recorded). S 8d at 917d49c, run 48900792056 failed on copy-lifecycle case 15 (Linux and Windows specs; since 0077 the upgrade's empty tables fit in the copy's existing space) and on the Linux pwsh parse test (pwsh crashed; 8d does not touch it); the agent's uncommitted fix makes e2e-slow write 100,000 rows after its wait. G 8aa at f5494c6, run 48903867832 with three failed Windows steps (desktop unit tests, MSVC clippy, cargo test); clippy's is Rust 1.100.1's new lint chunks_exact_to_as_chunks, fixed uncommitted (as_chunks). P 8r: two test files written first, untracked. F 8n not started.
- The runner's Rust is now 1.100.1 (local stable 1.97.0; 1.100.1 installed here by lane G).
- p8-lanes.js gained A.resume (a note per interrupted sub-step, replacing step 1) and A.done (a sub-step finished before the restart is not run again). Interrupted transcripts kept in scratchpad/p8-interrupted/ (8a-report.md is 8a's report).
- 00:55: relaunched fresh: wf_6024cb38-1f3 (task wsqlaxynb; G, N, F with resume notes for 8aa and 8j) and wf_9018cc31-db0 (task wlhc43s8z; H, S, P with 8a done and resume notes for 8d and 8r).
- 02:40: The owner approved (12 Dec) merging #388, #395 and #389 into main in that order, with conditions, production health verified after each deploying change; the Windows 11 Arm job as an optional by-hand workflow on free runners (x64 primary; Arm must not delay the release); phase 8 continues; next report to give overall and phase completion %, owner actions, the critical path and a calendar ETA, implemented vs tested. Approvals are for these changes only.
- 02:44: #388's conditions: production's live /privacy headers (12 Dec 02:44 UTC): img-src 'self' data: blob: https://ddragon.leagueoflegends.com https://raw.communitydragon.org; Referrer-Policy strict-origin-when-cross-origin; the wording matches the code's image sources (Data Dragon champion, spell, perk-images, passive, item; CommunityDragon only rank-emblem and role-icons in the browser; augments are names only, server-side). #395: diff limited to page-error.tsx, the two error.tsx pages and tests. #389: Store private audience, certification testers' restricted account, CommunityDragon position (D9) all in RIOT_COMPLIANCE.md.
- 02:50: Stack pushed: #388 437362d (main merged; notice dated 12 December 2026), #395 acdcf52 (merges #388), #389 135ce16 (merges #395; STATUS says merged in #389). Local: pnpm verify on all three trees (240/2,240; 241/2,246; 241/2,257, 1 skipped each); stacked build; privacy.spec + page-error.spec 13 passed, 15 skipped by design. CI 48921891393, 48921895536, 48921897514 (watcher bo8cgb7ei). Merges go one at a time, with the deploy and the Production check read after #388 and after #395.
- 02:55: Windows 11 Arm job delegated to one agent (worktree /home/user/uniiverse-arm, branch 2.0/windows-11-arm-probe): a dispatch input and a job in desktop.yml (a new dispatch-only file would not be registered until it reached main), the probe script made client-OS aware, tests, one dispatch, a PR into uniiverse-2.0.

## 12 Dec 2026, 03:06 UTC: phase 8 wave 2 starts in lanes N and P
- Wave 1 results read: 8j (N a8c4fbc, run 48900248620 green), 8n (F bd32be8, Windows green), 8aa (G 26d2113, run 48912658378 green on 7e88ba2; GUID form on in 26d2113, not yet on Windows), 8d (S 416a3bf, run 48911151828), 8r (P 83c5070, no Windows by plan), 8b (H 1a2a75d, run 48914236729 green). RV-G1 found a major (the by-hand probe's "39 of 39 equal" counts 4 cells that read a different state): fix:RV-G1 running in wf_6024cb38-1f3; 8e running in wf_9018cc31-db0.
- New script scratchpad/p8-lanes-w2.js (p8-lanes.js kept unchanged for the running runs' resume): RV-N1, RV-S1, RV-S2, RV-F2, RV-P added in the plan's places (N wave 2 ends RV-N1; S wave 3 ends RV-S2, RV-S1; F wave 3 ends RV-F2; P wave 3 ends RV-P); reviews read the lane's own first-parent commits since args.reviewBase or the base (wave merges into the phase branch no longer hide earlier sub-steps); args.after makes a step wait for another lane's step in the same run; args.mergeFirst merges named lane branches first.
- Launched wf_24fc0dd5-3bc (task wej0gzr8b): lanes N (8k, RV-N2, 8l, 8m, RV-N1) and P (8s after N's 8k, merging 2.0/phase-8-shell first; then 8t). Args: scratchpad/p8-args-NP-w2-launch.json; notes in scratchpad/p8-notes-w2.md. (A first launch, wf_a41f4359-e77, had placeholder args and stopped at once with no agent.)
- Freed disk: deleted lane F's target (idle until wave 3): 23 GB free.
- Wave 1 merge into the phase branch waits for 8e (S) and RV-G1's fix and recheck plus 8ac (G). 8c and RV-H (H) follow G's merge (8c's disk pass needs gate_probe).
- 03:19: Wave 1 integration started in /home/user/uniiverse-p8 (branch p8/wave1-merge, pushed as 2.0/phase-8-desktop-sessions at 7c52220): merged H 1a2a75d, N a8c4fbc, F bd32be8, P 83c5070 (all clean; the trial merge-tree shows G will conflict in tests/config.rs only). pnpm verify 256 files 2,353 passed 1 skipped; desktop typecheck; desktop unit found native-check-attach.test.ts's deadline test flaky (2 of 6 alone). Fixed in lane H by me: 222edcc (retryUntil ends once an unanswered attempt's own bound reached the deadline; failing-first test with a fake setTimeout and a lagging Date.now; 8 of 8 after), merged into the integration branch (7c52220). S (8e) and G (RV-G1 fix, recheck) merge next; 8ac and 8c follow with wave 2.

## 19 Dec 2026 (after the weekly usage limit of 12 Dec, 03:20 UTC; the allowance reset on 17 Dec at 21:00)

- 2026-12-19 06:05 UTC: resumed. main is still 7d514e6. #388's notice re-dated to 19 Dec (0f97a56, verify 2,240 passed); #395 merges it (4179d9b); #389 merges #395 and names 19 Dec as its merge day (e7c2f8d, verify 241 files, 2,257 passed, 1 skipped). All three pushed; CI watcher bkdowq5kb. Merging in order once green, with the Production check after each deploying merge.
- 2026-12-19 06:05 UTC: S's stopped 8e work kept as WIP commit 5f6c661 (pushed); G's RV-G1-1 and RV-G1-2 fixes pushed (d861cdf). p8-lanes-w2.js gained args.steps (per-lane steps) and args.reviewDone (a review finished before a stop: only its open findings go to a new fix round; the recheck reads all); dry-run checked (dry-w2b.mjs). Notes file gained the 19 Dec state and a commit-often rule.
- 2026-12-19 06:05 UTC: launched wf_d69d3d89-70e (lanes N, P: 8k, RV-N2, 8l, 8m, RV-N1; 8s after 8k with the shell merged, 8t) and wf_19e23781-ac9 (G: RV-G1-3's fix, the recheck, 8ac; S: 8e resumed, 8f, 8g; H: 8c after RV-G1 with G merged, RV-H).
- 2026-12-19 06:05 UTC: Arm agent adf9489c046999d34 resumed: its run 48924214429 passed the Arm job and Linux, but its new client-OS PowerShell test failed on Windows PowerShell 5.1 (ConvertTo-Json of an OrderedDictionary); it fixes, re-runs and opens its PR into uniiverse-2.0.
- 2026-12-19 06:05 UTC: scheduled resume message for 24 Dec 21:10 UTC (trig_016dSFL4fSkWrd5noCMYJWNm), so the next allowance is used without waiting.
- 06:35-06:42 UTC: main moved during CI (another session merged #401, #400 and #403; Production check for dc9bc31 passed at 06:21). Restacked: #388 merged main (aff178f, verify 242 files, 2,254 passed), #395 merged it (1ccd628; e2e/desktop-only.ts auto-merged, both entries kept; 243 files, 2,260 passed), #389 merged that (bcdb631; STATUS.md auto-merged; 243 files, 2,271 passed). CI: 11 of 11 checks passed on each, CI gate included.
- 07:27 UTC: #388 merged into main (9855a04); Production check run 50459907351 passed with the member pages; live /privacy dated 19 December 2026 with the CommunityDragon sentence.
- 07:35 UTC: #395 merged (efa1f65); Production check run 50460618025 passed: 845 passed, 0 failed, 0 warnings.
- 07:42 UTC: #389 merged (096bda9); no deployment and no Production check, as expected (docs and a test only). main is 096bda9.
- 07:48 UTC: Arm agent done: #404 (2.0/windows-11-arm-probe, 67a9daa) passed every check, the Desktop Windows job included; the Arm job passed in runs 48924214429 and 50452794601 (BitLocker built in; administrator's readings matched fveapi at every step; unelevated and standard-user shell readings empty; no UNSAFE). Merged into uniiverse-2.0 under D6 as 298dbae (low risk: a by-hand job and test tooling). Tracked: build-shells.test.ts's real cargo test took 18.6 s on the Windows runner in run 50452794601 against vitest's 5 s default (PLAN §8); give it its own time limit before phase 8's PR CI.
- 07:48 UTC: lanes: N's 8k at 967379c (native check passes locally in both modes); S's 8e at 123255c (done locally, Windows run next); G's RV-G1 fix round done (eb09b24..8f7fa14, run 50453379580), recheck left RV-G1-R1 (major: the probe's pass counts a paused row as active), R2 (minor: two of four shell-letter cases untested) and R3 (nit: a log line not forwarded), and D4's evidence is 11 of 13 states as all three readers; G now runs 8ac, H runs 8c (merged G at 8f7fa14). Next for G after 8ac: a second fix round for R1-R3 with the conversion held per reader, one bitlocker_probe run, then a recheck.
- 08:21 UTC: #407 (records of 19 Dec: ADR 0022 confirmed; Q1b and A6) merged into uniiverse-2.0 as 5863210 under D6.
- 09:35 UTC: #408 (main into uniiverse-2.0: #400, #401, #403, #388, #395, #389, #406, #404's Arm job) merged as a41ca98, 14 of 14 checks green at a725260; merge-tree gave the tested tree.
- 10:10 UTC: #410 (rank-audit-2027 order flake: two accounts linked a day apart; tied times failed 4 of 8 PGlite runs, the fix passed 8 of 8 PGlite and 4 of 4 PostgreSQL 16) merged as 4ad0222. main keeps the same test and gets the fix when 2.0 merges into it.
- 10:26 UTC: #409 (ADR 0028: window_state::read retries every error, NotFound included, after 2, 5, 10 and 20 ms) merged as a068c5f, 13 of 13 green with Windows; merged without a further update after merge-tree and a diff showed #410's test file was the only addition.
- Phase branch 2.0/phase-8-desktop-sessions: 2.0 merged forward (a547136, 791056b), then H's 8c (5c212ab), N's 8k with RV-N2's first round (876f5a8), S's 8f (b72759c), G's 8ac (9183b34, desktop.yml and its test merged as unions; the memory_prototype input sets a 180-minute job limit), P's 8s (5e999d8).
- 11:00 UTC: PR #411 opened ready (phase branch into uniiverse-2.0; merges at M2).
- 11:19 UTC: #411's database job failed at 9183b34: tests/db/desktop-action-client.test.ts, two cases. Cause: 8k made the page act only on a reply's `ended` (K3) and 8e's stand-in shell still answered without it. Fixed in the stand-in (2a97327), test-only; the whole tests/db folder then passed on PostgreSQL 16 locally (153 files, 1,250 passed). The 8s merge also needed 8d's hand-written seal to name the account (5e999d8). Lane notes now say both, and that a lane merging the phase branch runs the whole tests/db folder.
- 11:20 UTC: disk at 6.5 GB free with six lanes building: removed the incremental folders of G, H, N and S and H's release folder while no compiler ran; 12 GB free after.
- Lanes at 11:30 UTC: N runs 8l (then 8m, RV-N1); P finished 8s (34a9d90, run 50474341855: N1 passed on Windows) and runs 8t; S runs 8g; H's RV-H found one minor (RV-H-1: the reset decides from reads taken before the app ends) and a nit, and its fix round runs; F runs 8o (critical path); G runs RV-G1's second round from the phase branch (wf_7848b65d-e38). RV-N2's second round (R1 option A, R2 race tests) waits for N's RV-N1.
