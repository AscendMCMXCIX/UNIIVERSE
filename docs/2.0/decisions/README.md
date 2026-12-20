# UNIIVERSE 2.0: decision records

Each record states one decision: its context, what was decided, the alternatives and why they lost, the consequences, and the evidence. A record is **Accepted** when the evidence settles it within routine engineering, or **Proposed** while it waits for the owner. A record is never edited to say something else: a later record supersedes or amends it, and the old one says so at the top.

| # | Decision | Status |
|---|---|---|
| [0001](0001-monorepo-and-branch.md) | One repository; 2.0 on the `uniiverse-2.0` branch | Accepted |
| [0002](0002-desktop-shell.md) | Tauri 2 as the desktop shell, with a narrow native surface | Accepted; amended by 0014, 0016, 0018, 0022 and 0030 |
| [0003](0003-renderer.md) | The desktop renders the web app's own pages | Accepted; amended by 0013, 0015 and 0022 |
| [0004](0004-local-database.md) | PGlite in a worker, on the origin-private file system | Accepted; amended by 0017, 0019, 0021 and 0022 |
| [0005](0005-sync.md) | Hybrid replication, scope decided by the server | Accepted (open items in `docs/2.0/SYNC.md` §14); amended by 0011 and 0022 |
| [0006](0006-desktop-auth.md) | Desktop sign-in: device sessions, token in the OS store | Accepted with option A by 0019; amended by 0022 and 0030 |
| [0007](0007-riot-server-only.md) | Riot's key and Riot's API stay on the server | Accepted; the Riot registration update is the owner's; where the key lives corrected by 0019; amended by 0022 |
| [0008](0008-updates-and-signing.md) | Signed updates; code-signing and distribution options | Amended by 0018 and 0019; the route settled by 0021: the Microsoft Store |
| [0009](0009-infrastructure-and-budget.md) | No new paid service; the free plans' limits shape the design | Accepted; one premise corrected by 0011 |
| [0010](0010-website-preservation.md) | The website stays first-class, with one-to-one parity | Accepted; amended by 0022 |
| [0011](0011-on-demand-cache-follows-the-log.md) | Cached on-demand data follows the change log | Accepted; amended by 0022 |
| [0012](0012-desktop-action-call.md) | The desktop's action call: the web's own actions, run on the server through one endpoint | Accepted; amended by 0015, 0018, 0022 and 0030 |
| [0013](0013-platform-differences.md) | Where the desktop differs inside shared code: one platform flag, the server's facts, nine seams | Accepted; amended by 0014, 0015, 0018 and 0030 |
| [0014](0014-desktop-images.md) | Images on the desktop: one URI scheme in front of a disk cache, with no remote image host in the page's policy | Accepted; amended by 0023, 0025, 0030 and 0031 |
| [0015](0015-release-build.md) | The desktop's release build: none of the test flavor's hooks, data or source maps, a scan that refuses them, and a policy within budget | Accepted; amended by 0026 |
| [0016](0016-window-and-shell.md) | The window and shell: native, with nothing new the web view can call | Accepted; amended by 0022, 0028, 0030, 0031 and 0032 |
| [0017](0017-local-copy-lifecycle.md) | The local copy's lifecycle: one sealed copy, migrated, checked, and replaced when it cannot be used | Accepted; amended by 0024 and 0031 |
| [0018](0018-build-settings-and-version-gate.md) | Build-time settings from the server's word, and the server's minimum desktop version | Accepted; where the minimum version lives corrected by 0025 |
| [0019](0019-decisions-under-delegation.md) | Decisions taken under the owner's delegation of 9 Dec 2026 | Accepted; amended by 0020, 0021, 0022 and 0031 |
| [0020](0020-risk-scaled-review-and-merge-approval.md) | Review scaled to risk, and the standing approval to merge into `uniiverse-2.0` (D6) | Accepted, by the owner |
| [0021](0021-owner-decisions-11-december.md) | The owner's decisions of 11 Dec 2026: the Store, D4 with protection before download, D7, D8's approach, AW6, D9 for now, and the connectivity requirement | Accepted, by the owner |
| [0022](0022-connectivity-required.md) | The desktop requires the internet; its local data serves performance | Accepted, under the owner's requirement (0021) |
| [0023](0023-image-loads-only-and-sign-out-clean-up.md) | The image scheme answers image loads only, and sign-out's clean-up works when the store cannot write, tries again and says what it left | Accepted; one sentence of its Consequences corrected by 0027 |
| [0024](0024-control-check-on-disk-and-repairs-counted.md) | The control check makes a copy on disk and opens it again before any deletion, and a Repair counts toward the daily limit | Accepted |
| [0025](0025-desktop-endpoint-failures-and-the-minimum-version.md) | The desktop's endpoints answer a failure 503 and log it by its code alone, and the minimum version lives in `src/server/desktop/client-version.ts` | Accepted; one sentence of its Decision corrected by 0027 |
| [0026](0026-owner-only-account-migrations-left-out.md) | The desktop's builds leave out the statements of the two owner-only account migrations, and the release scan refuses a data: URL that is not an image or a font | Accepted |
| [0027](0027-two-sentences-restated-after-the-fixes-review.md) | Two sentences restated as the runs and the code bear them out: what the Windows runs show of a navigation to an image address (ADR 0023), and what the failure code's shapes keep out (ADR 0025) | Accepted |
| [0028](0028-window-state-read-retries-a-missing-file.md) | The window state's read tries a missing file again too, within the same bound of 37 ms | Accepted; one sentence of its Consequences and one of its Evidence corrected by 0029 |
| [0029](0029-window-state-race-test-bounds-a-rare-windows-absence.md) | The window state's race test allows a rare absence on Windows: at most one read in 10,000 missing the file over the 37 ms; half saves never | Accepted |
| [0030](0030-desktop-sign-in-and-sessions.md) | Desktop sign-in and sessions: `d1.` bearer tokens on three endpoints, the record in Credential Manager, `account-ended` as the one answer that deletes, and the certification account (as built in phase 8) | Accepted; amended by 0032; P8-R's three parts built as recommended, until the owner answers |
| [0031](0031-one-web-folder-per-member-session.md) | One WebView2 data folder per member session, chosen by the start before the window exists, removed whole after a restart; D4's additions as built (phase 8) | Accepted; brought up to date with RV-F1's and RV-F2's fixes; amended by 0032 |
| [0032](0032-encryption-gate-and-memory-only-mode.md) | The encryption gate and memory-only mode: fveapi's reading confirms a drive's protection, and a PC it does not confirm keeps member data in memory only (D4 under ADR 0021, as built in phase 8) | Accepted at phase 8's close, after RV-G2 and RV-E; P8-M built as recorded, until the owner answers |

The plan that ties them together is `docs/2.0/PLAN.md`. The open decisions are in `docs/2.0/DECISION_REGISTER.md`.
