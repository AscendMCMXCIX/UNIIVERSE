# ADR 0022: the desktop requires the internet; its local data serves performance

- **Status:** Accepted, 11 Dec 2026, under the owner's requirement of 11 Dec 2026 (ADR 0021). Confirmed by the owner, unchanged, on 19 Dec 2026 (The owner's confirmation).
- **Risk:** high (ADR 0020). This record decides what shows without the server, and it touches privacy, Riot compliance, synchronisation and data integrity. Two adversarial reviews read the draft, and their findings are settled below (Review).
- **Needs the owner:** nothing now. The change of scope is the owner's own. The rest is engineering within it. No part meets a criterion in `docs/2.0/DECISION_REGISTER.md` (How "needs you" is judged), so no part is Proposed. Each decision says what would bring it back to the owner:
  - the start targets missed at phase 18's measuring run (decision 1);
  - a grace other than 10 minutes (decision 2);
  - offline writes (decision 3);
  - a paid plan (decision 4);
  - a hidden copy kept longer than 30 days (decision 5);
  - more PCs without confirmed encryption than the egress allows (decision 6).
- **Settles** the requirement that [ADR 0021](0021-owner-decisions-11-december.md) records under "Connectivity", and the register's NET entry.
- **Amends** these records where they assume offline use: [ADR 0002](0002-desktop-shell.md), [ADR 0003](0003-renderer.md), [ADR 0004](0004-local-database.md), [ADR 0005](0005-sync.md), [ADR 0006](0006-desktop-auth.md), [ADR 0007](0007-riot-server-only.md), [ADR 0010](0010-website-preservation.md), [ADR 0011](0011-on-demand-cache-follows-the-log.md), [ADR 0012](0012-desktop-action-call.md) and [ADR 0019](0019-decisions-under-delegation.md). It also amends ADR 0016, on the phase 7 branch, for the first frame. Each amended record says so at the top.

## The owner's confirmation (19 Dec 2026)

The owner wrote on 19 Dec 2026:

> "Confirmed. Keep ADR 0022 as currently defined:
> * A maximum 10-minute read-only grace period after the last successful sync when connectivity is lost.
> * No offline editing or queued writes.
> * Preserve unsaved input during a failed save and retry safely when connectivity returns.
> * Require server connectivity when launching the application.
> * Continue prioritising persistent local caching, fast navigation and minimal unnecessary network requests.
> * Retain local data only under the agreed encryption and retention safeguards.
> * Clearly communicate offline status and prevent outdated information from appearing current.
> This confirms the intended offline scope for UNIIVERSE 2.0. No further expansion of offline functionality is required."

Nothing in this record changes. The directive's "offline functionality", which the owner's earlier message of the same day listed among its requirements, is this record's: the read-only grace of decision 2 and the input kept through a failed save of decision 3. The Riot registration text (A6, merged into `main` on 19 Dec 2026) already says what this record says: an internet connection is required, a performance cache, no offline mode and no offline queue of changes. It needs no change.

## Context

The owner wrote on 11 Dec 2026:

> "The current register describes offline reading and offline queued changes. My original requirement was that the desktop application requires internet connectivity, with locally cached data primarily serving performance purposes. Reconcile this discrepancy before progressing further into the sync architecture. I want local-first performance without unrestricted offline access."

ADR 0021 records the requirement. It holds back further sync design until this record is accepted (`0021-owner-decisions-11-december.md:94-103`).

**The plan had read "local-first" as offline use:**
- **Offline reading** lasted until 24 hours after each PC's sign-in. After that the copy was hidden (ADR 0019, D1: `0019-decisions-under-delegation.md:25`; `docs/2.0/DECISION_REGISTER.md:112`).
- **Offline writes:**
  - consequential writes were refused;
  - a short list of personal writes was queued in a crash-safe outbox, replayed with its row's version, and shown as a conflict if the row had changed (`docs/2.0/SYNC.md:126-127`; `0005-sync.md:23-27`);
  - each action's offline class (O, Q, N or R) decided which of these applied (`src/lib/desktop-actions.ts:13-23, :47`; `docs/2.0/FEATURE_PARITY.md:49-57`).
- **The queue's lifecycle:** it was kept across an expiry (`0019-decisions-under-delegation.md:26`), and offered at sign-out (`0004-local-database.md:18`; D4 addition 4, `DECISION_REGISTER.md:234`).
- **Elsewhere:**
  - phase 12, "Offline functionality" (`docs/2.0/PLAN.md:96, :291-301`);
  - the acceptance check "Go offline" (`docs/2.0/TESTING.md:139-142`);
  - ADR 0005's rejection of an online-only client as against the directive (`0005-sync.md:43`), although the directive's sync requirements name no offline use (`0005-sync.md:8`).

No queue exists in code. A call made without a connection fails as `offline`, and nothing is kept (`0012-desktop-action-call.md:120`; `apps/desktop/src/platform/server-actions.ts:147-160`). What does exist stays: the copy and its sync (`docs/2.0/SYNC.md`), the action call (ADR 0012), and phase 8's design for sessions.

**What the code and the designs already hold:**
- **The order of a sync request.** The phase 9 server design is the stopped run's judgement (section B5). It answers in this order:
  1. the token bucket's 429;
  2. the body's 413 and 400;
  3. the protocol's and `ahead`'s 409;
  4. the session check, which alone answers 401;
  5. 403 for unfinished setup.

  So a 429 or a 409 says nothing about the session, the account or the scope.
- **Where the sync state lives.** The sync state (cursor and held scope) lives page-side, inside the copy, and is written with the copy's rows (`src/sync/client.ts:43-52`). The copy runs with fsync off, so after a power loss the state regresses with the copy. Phase 7's design relies on that (`local-db-lifecycle.md:472-475`).
- **The lineup's guard.** It works only on the bench path (`src/server/repositories/team.ts:388-390`). `setLineupSubstitute` replaces whatever is there (`:415-433`).
- **The window (ADR 0016, on the phase 7 branch, `0016-window-and-shell.md:34-38`).**
  - The window shows when its first document has loaded, or after 5 s.
  - Its first frame is `index.html`'s "Opening UNIIVERSE…", styled by the design tokens' classes alone. `index.html` may hold no `<style>` element.
  - On WebKitGTK the window showed 0.48–0.98 s into the process (`:161`).
- **Memory is not disk-free.** On a PC without confirmed encryption, Windows can write memory to paging, hibernation and crash-dump files (`DECISION_REGISTER.md:252`; the D4 investigation's notes).

**Constraints kept:**
- **The server is the authority.** The copy is a cache the server fills (`docs/2.0/SYNC.md:3`). Nothing implies freshness it does not have (`:13`). A copy holds exactly what its viewer may see on the web (`:10`).
- **Vercel Hobby:**
  - 4 hours of Active CPU in 30 days, about 480 CPU-s a day for everything. 1.0 uses about 100–150 of them on a day without deploys (`docs/HOSTING_USAGE.md:407, :421`).
  - 360 GB-hours of provisioned memory, counted as wall time × 2 GB, waits on the database included.
  - Exceeding any allowance pauses the deployment (`:383-385`).
- **Supabase egress:** 5 GB a month, about 167 MB a day.
  - The alert line of 120 MB a day covers the whole project, 1.0 included (`docs/HOSTING_USAGE.md:505`).
  - Production went over the month's allowance in October, and a repeat gets no further grace (AW5).
- **The team and the stack:**
  - about 11 members;
  - no peer-to-peer;
  - no new paid service (ADR 0009);
  - one codebase: the desktop renders the web's own pages (ADR 0003).
- **D4, as the owner accepted it.** Member data is written to a PC's disk only where its encryption is confirmed, and is kept in memory elsewhere. Whether a standard user's process can confirm encryption is still being investigated, so this record works for both outcomes (`0021-owner-decisions-11-december.md:48-59`).

**Where a start's time goes.**
- **The local path.** A later start takes 2.4–2.7 s to the first page: about 1.1 s of scripts, with the database's 0.6 s opening beside them, then 1.4 s for the first render (`docs/2.0/PERFORMANCE.md:83, :89-95`). The targets are 1.5 s median and 2.5 s at p95 (`:129`).
- **The server.**
  - Production's functions run in Sydney (syd1), beside the database (`docs/PERFORMANCE.md:39, :59`), and the members are in Australia.
  - A cold instance costs about 0.6 s to start (`docs/HOSTING_USAGE.md:435`).
  - 1.0's `/api/health` answered in 790 ms on its first request and in 350 ms warm (`docs/PERFORMANCE.md:53`).
  - Most of 1.0's visits start a new instance (`:858`).

## Decisions

### 1. The start: a frame at once, member data after the server's answer and an applied pull

At a start with a live session record:

1. **The shell sends the session check as the app starts.**
   - The check is phase 8's native refresh (`GET /api/desktop/session`). The shell sends it as soon as the native start finds a live record, before the window exists. The page's own refresh joins it.
   - It carries no cursor, and the shell sends no pull, for two reasons. A cursor mirrored outside the copy would not regress with the copy after a power loss. And a pull applied outside the copy's lock could skip entries, deletes and erasures included, or race the page's own pull.
2. **The window shows a frame with no member data.**
   - `index.html`'s first frame becomes the outline of the page the start opens, drawn with the design tokens' classes only. A small script ahead of the bundle picks the outline from a stored route pattern.
   - The pattern has no ids and no query: it is `/players/[id]`, never a player's id. It is kept in the member's web folder, so sign-out deletes it.
   - On a PC without confirmed encryption, the pattern is kept in memory only, so a start there shows the neutral outline. Routes whose layout depends on rights, such as `/admin`'s, also get the neutral outline, and so does a start with no stored pattern.
   - Nothing comes from the copy or from the session snapshot: no name, no picture, no team branding, and no navigation that depends on rights. After 2 s the frame adds "Connecting to the server…".
   - ADR 0016's show rule stays. Phase 8 measures it on Windows against the frame's target of 1 s median. If the rule misses the target, the window shows at the frame's first paint instead, which amends ADR 0016.
3. **Meanwhile the copy opens, and the page sends the first pull.** It sends it from the copy's own state and inside the copy's lock (`docs/2.0/SYNC.md:98`), as for every pull.
4. **The page is mounted only when both of these have happened:**
   - **The check has answered 200 for the stored account.** Phase 8's start rows 11–13 (the password step, setup on the website, the notice) are decided from this fresh answer, not from the stored snapshot, because `/welcome` shows the member's username (`src/app/welcome/page.tsx:39`).
   - **A pull has been applied up to the first pull's horizon.** That means the scope enforced (`enforceScope`, `SYNC.md` §7), deletes and erasure entries applied, whatever the scope gained read, and `more` false.
     - One pull is the usual case. If more are needed, the first sync's progress screen shows until the copy reaches that horizon.
     - A floor resync brings a fresh snapshot behind the same screen.

   So nothing that a member may no longer see shows at a start, whatever changed while the app was closed or the copy was hidden (`0005-sync.md:22`).

   In phase 8, before pulls exist, the check's 200 alone is the gate. Only test builds exist then: members install at phase 18.
5. **Otherwise no member data shows:**

| Answer to the check or the first pull | What the start shows |
|---|---|
| 401, from the session check | Sign-in; the copy stays hidden (ADR 0006) |
| `account-ended` | The member's data is removed from the PC (phase 8) |
| 426, or the pull's 409 `protocol` | The update screen |
| The pull's 409 `ahead` | "The server is being updated." |
| 403 `setup` | Setup on the website (phase 8) |
| 429 | A wait if its `wait` ends within 15 s; otherwise as no answer |
| 400 or 413 | An error screen, reported as a fault |
| No connection, a 5xx, an answer that is not the server's, or no answer in time (15 s for the check) | `connectionNeeded` |

   `connectionNeeded` is now the ordinary start without a connection.
   - It shows the reason (decision 2's messages), **Try again**, and **Sign out on this PC**, which never waits on the network.
   - It tries again by itself:
     - after 5, 10, 20 and 40 s;
     - then every 60 s, until 10 minutes have passed;
     - then every 5 minutes;
     - and at once on **Try again**, when the window is restored, or when Windows reports the network back, at most once every 10 s.
6. **A document reload starts the same way.** Phase 8 reloads the document after a password change, for example.

**What the start costs.**
- **Warm, nothing.** The check runs beside the window's creation and the scripts (about 1.1 s). The pull leaves when the copy is open, and runs beside the first render (about 1.4 s) (`docs/2.0/PERFORMANCE.md:89-95`).
- **Cold, the pull sets the time.**
  - The pull leaves only once the copy is open.
  - A cold instance takes about 0.6 s to start, plus its first database connection.
  - Once phase 13's levers bring the local path near 1 s, a cold pull adds about 0.5–1 s. That falls in the p95, which counts cold starts.
- **Lever 3 is lost.** It drew the last page at start from a snapshot of its rendered output (`docs/2.0/PERFORMANCE.md:157`), which would show member data before the server's answer. The frame replaces it, and does not shorten the time to the first page.
- **How the cost is measured.**
  - Until a measurement exists, the estimate comes from 1.0's figures above. No production request is made for it.
  - Phase 8's isolated runs and phase 13 measure the local path only, and say so: they include neither the network nor a cold start.
  - The first figure with both is phase 18's measuring run on the owner's PC (D7).

**Back to the owner if** phase 18's measuring run misses the start targets with the check and the pull included. The only other remedy, showing data before the server's answer, would change the requirement.

### 2. A connection lost while the app runs: ten minutes, then the lock

**The rule.** A member's data is on screen only while the copy's last applied pull is less than 10 minutes old. The limit is `CONNECTION_GRACE_MS`, a constant in the desktop's build.
- **Only an applied pull resets the age.**
  - An applied pull is a sync answer of 200 that the copy has applied, including the idle fast path's answer.
  - It is the only answer that confirms the session, the account and the scope together, and it is the only one that brings erasures.
  - The refresh and the action call carry no scope, and the sync's refusals (429, 409, 413 and 400) apply nothing. These answers only choose the message.
- **The shell holds the age,** one value per session for every window.
  - The value is the wall-clock time and the monotonic time of the last applied pull.
  - The age is the larger of the two differences, so neither sleep nor a clock moved back can extend it.
  - If the wall clock reads more than 5 minutes before the last applied pull, the age ends at once (phase 8's tolerance).
  - The page reports each applied pull through a named command. Phase 9 adds that command, with its own permission, tests and record (ADR 0002).
- **Visible** means not minimised, not hidden, and the Windows session not locked. Focus does not count, and neither does another window covering it: a window on a second monitor during a game is visible.

**Under the rule:**
- **Writes go to the server in every state.** A write that cannot reach the server is refused at once, with its input kept (decision 3).
- **Within the 10 minutes,** after a failed attempt:
  - the page stays, and the member can move between the copy's pages;
  - a banner says since when the copy has not been brought up to date, and when the next attempt runs;
  - the freshness line keeps the copy's last catch-up time, so nothing reads as current.
- **At 10 minutes the lock applies, in every window.**
  - The page is hidden (`inert`, `aria-hidden`, not displayed). It stays mounted, so a form's unsent input survives.
  - The lock screen shows:
    - the installation name, as the signed-out sign-in page does;
    - "Last brought up to date at 14:32";
    - the reason;
    - the time of the next attempt;
    - **Try again** and **Sign out on this PC**.

    It shows no name, picture or other member data.
- **The lock lifts only after an applied pull.**
  - Each page then renders again under its own `requirePageAccess` before it shows.
  - If the session's digest changed during the lock, the kept page is discarded, with its unsent input, and prepared again.
  - A 401, `account-ended`, 426 or 409 leads where it does at the start.
- **On minimise, a locked Windows session, or suspend** (`PBT_APMSUSPEND`), the shell hides the web view (`IsVisible` false).
  - The shell shows the web view again only after checking the age itself. If the 10 minutes have passed, it waits until the page has drawn the lock. A restored window therefore never shows the page first, whatever the page's timers did while the PC slept.
  - The shell sends an attempt on the native restore, activate, unlock or resume event, before the web view hears of it.
  - After more than 10 minutes away, the window shows the lock's "Reconnecting…" state until that attempt's pull applies.
- **The copy is untouched.** On disk it is the cache, still sealed to its member, and it shows again only under the rule. On a PC without confirmed encryption, the copy lives in the app's memory and goes when the app closes (ADR 0021).
- **The action call's JSON 500s are not a lost connection.**
  - `failed` and `unanswerable` come after the call's session check, and after the action ran (`src/server/desktop/action-call.ts:212, :222`). After `unanswerable`, the change stands.
  - They keep their own messages (`apps/desktop/src/platform/server-actions.ts:169-171`), never the banner's.

**Why ten minutes:**
- **It tolerates brief failures.**
  - While a window is visible, pulls are at most 8 minutes apart (decision 4), and every 3 minutes by default.
  - An outage that begins just after a pull is ridden out for 7–10 minutes at the default pace, and for 2–10 minutes at the slowest.
  - So a Wi-Fi drop, a restarting router, a move between networks or a server restart usually passes without hiding the page a member is reading, and nothing can be changed meanwhile.
- **It is far short of offline use.** No start shows data without the server, and a running window shows nothing 10 minutes after its last applied pull, whatever the cause.
  - This is the "dropped connection's grace" that A6 and the Riot registration text leave without a length (`DECISION_REGISTER.md:456`; `docs/RIOT_COMPLIANCE.md:50` on `riot-registration-text`).
  - Their "no offline mode" stays true.
- **Locking at once would protect nothing more.** It would hide pages on every brief failure. Yet the session, the account and the scope were confirmed minutes before, and writes fail anyway.
- **A longer grace would be offline reading** by another name.

**Telling the cases apart.** Every case obeys the same rule. They differ only in the message, and in when the next attempt runs:

| Case | How it is told | Message |
|---|---|---|
| No connection | DNS, TCP or TLS failed, so nothing was sent | "No connection to the server." A captive portal breaks TLS and lands here, so the message adds: "If this network asks you to sign in, as in a hotel or café, open a web browser first." If a certificate is refused for its dates, the message adds instead: "Check this PC's date and time." The app probes no other host. |
| No answer in time | The request was sent, and nothing came back in time | "The server did not answer in time. Check your connection; if it works, the server may be down." |
| Not the server's answer | A 5xx, or a page that is not the endpoint's, such as a hosting pause | "The server is not answering properly; your internet connection is working." |
| Answering, but no pull applies | Pulls are refused (429, 400 or 413) or fail, while the refresh or an action call succeeds | "The server is answering, but this PC's copy could not be brought up to date." |
| A server behind the desktop | The pull's 409 `ahead`, as after a rollback | "The server is being updated." |

A slow answer counts when it comes.

**How it is tested.** The Windows runner cannot show sleep, Wi-Fi or Narrator (`DECISION_REGISTER.md:480`), so phase 12 simulates each case there:
- the clocks: the shell's wall clock and monotonic clock injected in tests, and `Set-Date` for a clock moved back;
- sleep: a synthetic suspend and resume event;
- a lost connection: a Windows Firewall rule that blocks the app's outbound traffic;
- a captive portal: a hosts entry that points the server's name at a local TLS server with an untrusted certificate;
- an outage: a local server that answers 503, or an HTML page;
- two windows;
- a document reload;
- a visible window without focus for 30 minutes, which must not lock while the server answers.

Real sleep and a real Wi-Fi drop are the owner's checks, at phase 18's measuring run and in phase 19's acceptance list.

**Back to the owner if** the owner wants no grace, or a longer one. Either is a change to a constant in the build. With no grace, the first failed attempt becomes the lock's condition.

### 3. Writes: online only, through the action call

- **Every write runs on the server when it is made,** through `POST /api/desktop/actions/run` (ADR 0012).
  - If the write cannot reach the server, it is refused at once. The form keeps the member's input and offers to try again.
  - Nothing is queued, stored for later or replayed.
- **The messages stay as built** (`apps/desktop/src/platform/server-actions.ts:38-60`).
  - `offline` means nothing was sent, so trying again is safe.
  - After `no-answer`, the change "may or may not have been saved. Check before trying again."
  - A call id that the endpoint runs at most once would make trying again safe in that case too (`0012-desktop-action-call.md:109`). It stays with phase 12, now as failure handling.
- **Writes behave as the website's.**
  - The server's current rows and the web's own checks decide.
  - While a desktop page shows, it is at most one pull behind the server, as a web page shows what it loaded.
  - So a write made from a page that is behind can overwrite a teammate's newer value, as on the web, unless its action guards against that.
- **Consequential writes get guards, in the shared actions, for both clients.**
  - **Today the lineup is guarded only on the bench path.**
    - `setLineupSlot` refuses a stale change only when the change carries `bench.replacing` (`src/server/repositories/team.ts:388-390`).
    - `setLineupSubstitute` replaces whatever is there (`:415-433`).
    - The roster's pickers send only the new choice (`src/components/team/team-roster.tsx:307`).
  - **The fix.** Both actions take the slot's expected current player, as the bench path does (`:595`). They refuse a stale change with the bench path's message, "The lineup changed since this page was loaded. It has been refreshed: check it and try again." (`team.ts:389`). The website gains the same guard.
  - **A teammate's profile edit** already has its `version` guard (`src/server/actions/players.ts:125-127`).
  - **Phase 10's inventory** goes through the 13 writes marked consequential, that profile edit, and the admin writes that were class N. It gives each that needs one a guard and a regression test.
- **The offline classes go; the marks stay.**
  - Each catalogued action is marked a read or a write: `kind: "read" | "write"`.
  - `stores` stays.
  - `consequential` stays, with a new meaning: a write that another member's change can make stale, which its shared action guards. It no longer means "refused offline".
  - `mayWrite` becomes `kind === "write" || stores === true`. That gives the same answer as before for each of the 79 actions: true for the 64 writes and for the 3 reads marked `stores`. A test holds it.
  - The message choice in `server-actions.ts` reads `kind === "read"` (`:130`).
- **ADR 0012's offline items close.**
  - "Offline, nothing queues yet" (`0012-desktop-action-call.md:120`) becomes "nothing queues".
  - Two class-O actions could have queued an edit of another member's profile (`:120`, `:168`; `docs/2.0/PLAN.md:471`). They need no queue rule.
- **The outbox exists only in plans and comments,** and both lose it (decision 8). The copy's durability serves the copy alone: the copy holds nothing the server lacks, and it is rebuilt if damaged (phase 7).
- **Phase 12 becomes "Connectivity and failure handling".** It covers:
  - decision 2's rule, its screens and their checks;
  - the call id;
  - recovery;
  - the failure modes the directive lists.

**Back to the owner if** offline writes are ever wanted. That would reverse the requirement.

### 4. Detection, cadence and cost

- **Detection rides on the pulls.**
  - Pulls run at start, on focus, after the member's own writes, and every few minutes while a window is visible (`docs/2.0/SYNC.md:205-208`, as amended).
  - Windows' and WebView2's online and offline events are hints only. "Online" brings an attempt forward, at most once every 10 s. "Offline" changes nothing by itself.
  - There is no heartbeat.
- **While a window is visible, pulls are at most 8 minutes apart.**
  - Two things are capped at 480 s for a visible window:
    - the server's pace (`desktop_sync_pace`), which the phase 9 server design capped at 3,600 s (section B8);
    - every `wait` the server sends: a random 0–600 s on a reset, and a 429's.
  - A reset's spread becomes 0–480 s. That still spreads 11 desktops' fresh snapshots (AW5).
- **No rule stops pulls on a window that nobody touches.** The phase 9 client design stopped timed pulls after 15 minutes without input. That rule goes, so an untouched visible window keeps its pulls and does not lock while connected.
- **The pace lever narrows.**
  - The owner can still slow every desktop without an update (D7), but only to 8 minutes between pulls for a visible window.
  - A slower pace shortens the tolerance for brief failures (decision 2).
  - It also saves CPU only while pulls stay warm. An instance left idle longer is more likely to have stopped, and a cold start costs as much as about 60 idle pulls (`docs/2.0/SYNC.md:212`).
- **After a failure, while a window is visible, attempts follow:**
  - after 5, 10, 20 and 40 s;
  - then every 60 s until 10 minutes after the first failure;
  - then every 5 minutes;
  - and at once on **Try again**, or on return to the window.

**The cost.** These are estimates, from `docs/HOSTING_USAGE.md` and the phase 9 server design's unit costs. Phase 9 measures them. `docs/HOSTING_USAGE.md` records the arithmetic (11 Dec 2026).

| Item | Arithmetic | Result |
|---|---|---|
| Idle pulls, one desktop, 4 h visible | 4 × 3,600 ÷ 180 = 80 pulls × 7–10 ms | 0.56–0.80 CPU-s |
| Returns to the window | 20 × 10 ms | 0.20 |
| Start checks and first pulls, 2 starts | 2 × (10 + 10 ms) | 0.04 |
| One desktop, ordinary day, warm | | 0.80–1.04, about 100 requests |
| 11 desktops, ordinary day | 11 × 0.80–1.04, plus the phase 9 judgement's 10–40 cold starts × 0.6 s | 14.8–35.4 (3–7% of 480) |
| 11 desktops, heavy day (8 h, 3 starts, 40 returns) | 11 × 1.58–2.06, plus 6–24 | 23.4–46.7 (5–10%) |
| If 5%, 10% or 25% of the team's 880 idle pulls were cold | 44, 88 or 220 × 0.6 s | +26, +53 or +132 |
| A lone window whose every idle pull is cold | 80 × 0.6 s | 48 in 4 h: the whole of limit B7 |
| A 480 s pace instead of 180 s, warm | 30 pulls instead of 80 in 4 h | saves 0.35–0.50 per desktop |
| Egress, 11 desktops | 11 × (80 × 1.2 KB + 20 × 2.5 KB) = 1.6 MB, plus the pulls after writes and the morning catch-ups | 2–5 MB a day |
| Retries in an outage, 11 visible windows | At most 22 retries each in the first hour (12 before the lock), then 12 an hour; × 10 ms | 2.4 CPU-s in the first hour, then 1.3 an hour |
| Memory-time in a database outage | Each attempt can wait 15 s (`connect_timeout`, `src/server/db/create.ts:57`) at 2 GB: 242 × 15 s × 2 GB | 2.0 GB-h in the first hour, then 1.1 an hour; a whole day 27.3 GB-h, 2.3 days of the 12 GB-h a day |
| A heartbeat every 60 s (rejected) | 11 × 4 h × 60 = 2,640 requests × 7–10 ms | 18.5–26.4 CPU-s a day more |

- **An ordinary day:** with 1.0's 100–150 CPU-s added, it comes to 115–185 of 480 (24–39%).
- **A day with six deploys:** 1.0 runs at 190–270 (`docs/HOSTING_USAGE.md:378`), so the day comes to 205–305 (43–64%). A heavy desktop day with six deploys comes to 213–317. Above about 300 a day, the same entry brings the deploy limit back down.
- **Cold pulls** beyond the judgement's estimate add to all of these. Phase 9 measures how often pulls land cold at 180 s and at 480 s spacing: locally first, then in D8's measuring run.
- **Without the 5-minute step,** one attempt a minute in a database outage would cost 5.5 GB-h an hour. The website's own polls have the same exposure.

**Back to the owner if** measurements show that a paid plan would be needed (ADR 0009; AW5).

### 5. Sessions and accounts

- **D1 loses its offline reading.**
  - The session still lasts 24 hours from sign-in, absolute (ADR 0019, D1).
  - The device-clock rules stay, as rules of validity. A record ends at 24 hours plus 5 minutes by the device's clock, and at once if the clock moves back.
  - Those rules no longer bound any reading without the server: every start asks the server, and decision 2 bounds a running window.
- **D1's queue across an expiry goes.** So does phase 12's rule for a queue when another member signs in (`0019-decisions-under-delegation.md:26`; `DECISION_REGISTER.md:113`).
- **Sign-out follows phase 8's design (K2), with nothing to offer first.**
  - The shell takes the session record natively.
  - Its token is kept only in a pending-end list, of at most four entries in Credential Manager. It stays there until the server ends the session: at once if the server answers, otherwise at the next start with a connection, or at the session's own 24-hour end.
  - The member's web folder is deleted at the restart that follows. It holds the copy, WebView2's storage, local storage and the stored route pattern.
  - The members' pictures are emptied.
  - Sign-out never waits on the network.
  - D4 addition 4 is restated to match.
- **D4 addition 5 is unchanged,** apart from its clause "unsent changes follow phase 12's rule" (`DECISION_REGISTER.md:240`), which goes.
- **A hidden copy has its own bound.**
  - `HIDDEN_COPY_MAX_DAYS` is 30, a constant in the desktop's build and in the sync protocol's code.
  - A copy hidden longer than that bound, or longer than the change log's retention if the retention is shorter, is deleted at the next start, before anything shows (D4 addition 6).
  - The server can shorten that time through the retention it sends, but never lengthen it. So the retention can follow cost (decision 6) without lengthening how long a copy that missed erasures and narrowings stays on a PC.
  - P8-R's recommended note window follows the hidden bound.
- **The hidden copy after an expiry stays, on PCs with confirmed encryption.** It is a cache for the same member's next sign-in, which then pulls only the changes.
  - It shows only through decision 1's gate: after the sign-in, the check and an applied pull. So its scope, deletes and erasures are current before anything of it shows.
  - It goes at sign-out, at another member's sign-in, under the hidden bound, or on `account-ended`.
  - Deleting it at every expiry instead would make every daily sign-in a first sync: 2.5–4 MB and up to 30 s for each member, or 27.5–44 MB a day for 11 members (`docs/2.0/SYNC.md:193`; `docs/2.0/PERFORMANCE.md:131`).
- **Phase 8's ended-account answer** (`account-ended`) comes from the session check: on the refresh and on the action call, and from phase 9 on the pull too.
  - A deactivated, deleted or erased member's PC is told at its next start with a connection, before anything shows.
  - A running window is told at its next pull, or locks within 10 minutes.
  - Phase 8's end check for an expired record does not change, nor do its stated limits or the owner's open question P8-R.
  - A PC that never connects again keeps a hidden copy on its disk (Q1a), but shows nothing of it.

**Back to the owner if** a hidden copy should be kept longer than 30 days. That changes D4 addition 6.

### 6. The local copy: a performance cache

- **Pages read the copy first.** Opening a page needs no network: no cold function and no round trip for each page (`docs/2.0/PERFORMANCE.md:116-118`). Incremental pulls keep the copy current (`SYNC.md` §7), and the interface says how fresh it is (§11).
- **Retention is a cache policy.**
  - How much the copy holds (the current season, §8) does not change.
  - How long the server keeps its change log is `CHANGE_LOG_RETENTION_DAYS`: 30 days from phase 8, sent by the server, in the range 1–365. It weighs the log's size against the cost of fresh snapshots.
  - Egress is the scarcer resource. The phase 9 server design limits the compacted log to 15 MB at 30 days (limit B11), and each fresh snapshot costs 2.5–4 MB of egress.
  - So phase 9 may lengthen the log to save snapshots. The hidden bound (decision 5) stops that from lengthening what a PC keeps.
- **D4's memory-only mode works under the same rules.** On a PC whose encryption cannot be confirmed, the copy and the members' pictures live in the app's memory (ADR 0021). The check, the 10 minutes and online-only writes apply there as everywhere.
  - **Nothing of the copy is written to the app's files.** Windows itself may still write memory to its paging file, a hibernation file or crash dumps, which are not encrypted on such a PC.
  - **Two questions belong to the D4 investigation,** which names both as the owner's product decisions:
    - how WebView2's own storage (local storage, cache, crash reports) stays off the disk in that mode;
    - whether the most sensitive fields are downloaded at all on such a PC.

    Memory-only mode meets this record once both are settled.
  - **Phase 8's marker check extends to WebView2's folder.** That check confirms that a memory-only session leaves no member marker on disk.
  - **Every loss of the in-memory copy costs a full sync:** at a start, a document reload or a renderer crash. Phase 9 budgets 3 a day per PC: 7.5–12 MB of egress and about 9 CPU-s.
  - **These syncs get a limit of their own** in phase 9, beside its day limits for pulls (limits B7 and B8). They would break those limits on their own: two such PCs already exceed B8's 12 MB.
- **How many PCs can be memory-only.** 1.0's own egress counts here, at its 30-day p90 from the `egress` Data job. A day stays under 96 MB, 80% of the alert line, only while N × 12 MB + the pulls' 2–5 MB + that p90 ≤ 96 MB.
  - At a p90 of 20–60 MB, N is about 4 (2–6). At a p90 of 90 MB, N is 0.
  - If all 11 PCs were memory-only:
    - their full syncs would come to 82.5–132 MB a day;
    - with the pulls and a typical 1.0 day of 20–40 MB, that makes 104.5–177 MB a day, above the alert line, and at the top above the 167 MB a day that 5 GB a month allows;
    - they would also add 99 CPU-s a day, making 304–404 of 480 on a six-deploy day (63–84%).
- **The lever is a smaller first snapshot.** The games table is about 1.9 MB of the 2.5–4 MB (`SYNC.md:193`), and could come on demand.
- **The start target for a memory-only PC** is set after a prototype of PGlite in memory, with a production-scale snapshot and with the 400 MB memory check (`docs/2.0/PERFORMANCE.md:137`). With Chromium's origin-private file system in memory, creating the database took 13.7 s and opening it 1.2 s, against 3.2 s and 0.6 s on disk (`:31`).

**Back to the owner if** more PCs than N run memory-only, in either outcome of the encryption investigation. The server counts full syncs each day. The count is checked as phase 8's protection check reports each PC, and before members install at phase 18.

### 7. What stays of the sync design

`docs/2.0/SYNC.md` stays, apart from the parts that assumed offline use. These are unchanged:
- the change log and its horizon (§5);
- the scope, decided by the server on each request (§3), and redaction (§4);
- erasures, which reach every copy, the on-demand data included (ADR 0011);
- compaction after a narrowing or an erasure (D4 addition 5);
- the idle fast path (§12), and the cadence, with decision 4's cap;
- fresh snapshots on `resync: "floor"` and `"foreign"` (§5);
- the rules for an interrupted run, and one run at a time per copy (§7);
- the first sync's progress screen, and the status and freshness (§11).

**The order of a sync request changes once.**
- The token bucket's 429 and the body's 413 and 400 stay before any database work.
- The protocol's and `ahead`'s 409 move after the session check. So a session or account that has ended is told so even while the protocols differ.
- After a 409 `ahead`, the client keeps showing the copy only within decision 2's 10 minutes (the server design's section B9).

**The conflict model.**
- Every write runs against the server's current rows, with the web's own checks, as a write from the website does.
- After a write, the client pulls up to the write's cursor before the page renders again (`SYNC.md:122`).
- Nothing written earlier is replayed later, so the version checks and conflict screens that the outbox needed are not built.
- "No blind last-write-wins for consequential data" (`0005-sync.md:8`) is met by decision 3's guards, which phase 10 adds for both clients, not by the absence of a queue.

### 8. The documents this changes

The change set that applies this record holds each change's exact text:
- **`docs/2.0/PLAN.md`:**
  - §2's "What needs what";
  - phases 7–12 and 19;
  - milestone M3;
  - §7's risks and §8's rows;
  - the documentation map and the progress log.
- **`docs/2.0/SYNC.md`:**
  - a new rule in §1;
  - §9, retitled "Writes";
  - parts of §3, §10, §11, §12 and §14.
- **`docs/2.0/TESTING.md`:**
  - the status line;
  - the conflict and connectivity rows;
  - items 3 and 4 of the owner's acceptance list.
- **`docs/2.0/FEATURE_PARITY.md`:**
  - the marks W, W† and R in place of O, Q and N;
  - the desktop plan's wording;
  - the notes on the marks;
  - the sign-out row;
  - the desktop-only additions.
- **`docs/2.0/PERFORMANCE.md`:**
  - the start targets, with the check and the pull;
  - new targets for the frame, the return and the memory-only start;
  - the memory check;
  - lever 3.
- **`docs/2.0/FEASIBILITY.md`:** three lines.
- **`docs/2.0/DECISION_REGISTER.md`:**
  - NET;
  - D1;
  - D4's needs-you text, and additions 4 and 6 with their limits;
  - D7 and D9;
  - Q1a and AW5.

  A6 needs no change. Riot is told of no offline mode and no offline queue, and of no length for a dropped connection's grace.
- **`docs/HOSTING_USAGE.md`:** an entry of 11 Dec 2026 with this record's cost arithmetic.
- **The decision records:** the records named at the top, `decisions/README.md`, and ADR 0016 on the phase 7 branch.
- **The catalogue and the code's comments** (decision 3).

`CLAUDE.md` §9 needs no change. The privacy notice's wording, through Q1a, stays the owner's.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Verify, then show, in series | It adds the check's whole time to every start (1 s or more when the function is cold), and gains nothing over the same check run beside the start. |
| Show the copy at once, verify after | It shows member data before the server's answer, and even with no connection at all. The requirement rules it out. |
| Mount on the check's 200 alone, with the pull after | The check carries no scope. Rows a member may no longer see (rights narrowed, a member gone, a teammate erased) could show until the pull lands, against ADR 0005's "before it shows anything" (`0005-sync.md:22`). |
| A first pull sent natively at launch | The cursor and the held scope live in the copy, and regress with it after a power loss. A native mirror could skip entries, and applying a pull outside the copy's lock races the page's pull. Without a cursor, it is the refresh, which the shell already sends. |
| Count any answer as contact (the refresh, an action call, a 429 or 409) | These answers come before the session check or carry no scope. A window whose pulls are all refused, as after a rollback, would stay up with no session, scope or erasure confirmed. |
| Stop timed pulls on a window untouched for 15 minutes | An untouched visible window would lock while connected, to save less than 1 CPU-s per 4 hours. |
| Lock at once on the first failure | It hides the page on every brief failure and protects nothing more: the session, account and scope were confirmed minutes before, and writes fail anyway. |
| A longer grace (an hour, or the whole session) | It is offline reading by another name, against "without unrestricted offline access". |
| A separate heartbeat | 2,640 more requests a day, 18.5–26.4 CPU-s, and more cold starts, to detect what the pulls already detect. |
| Delete the copy at every expiry | A first sync at every daily sign-in: 27.5–44 MB a day, and up to 30 s for each member. Hidden copies are part of D4 as the owner accepted it. |
| A short queue of personal writes | It is offline writing, against the requirement. It also needs version checks, conflict screens and a lifecycle for the queue. |
| Keep the offline classes as documentation | They would describe behaviour that does not exist. |

## Consequences

- **Less to build:**
  - the outbox and its rules;
  - version-checked replay and conflict screens;
  - the queue across expiry, member switches and sign-out;
  - offline reading;
  - the tests of all of these.

  Phase 12 shrinks to connectivity and failure handling.
- **More to build:**
  - phase 8: the check sent at launch, the frame and its stored pattern, rows 10–14 behind the check, and `connectionNeeded` with its retries;
  - phase 9: the pull gate, the age held by the shell and its command, the new order of a sync request, the caps on pace and `wait`, and the memory-only limit and count;
  - phase 10: the read and write marks, and the guards;
  - phase 12: the banner, the lock in every window, hiding on minimise, session lock and suspend, and the runner's simulations.
- **The desktop cannot be used while the server cannot be reached,** in an outage or a Vercel pause, just as the website cannot.
  - Nothing is lost, because nothing waits on the device.
  - Retries cost little CPU, but they cost memory-time if the database hangs (decision 4).
  - `PLAN.md` §7 gains both risks.
- **Every start waits for the server.** Warm, that costs nothing. A cold pull adds about 0.5–1 s, which falls in the p95. Lever 3 is lost.
- **A return after more than 10 minutes away waits for one pull,** often cold, behind the lock's "Reconnecting…". A ranked game alone lasts longer than 10 minutes. `PERFORMANCE.md` gains a target for the return, which phase 9 measures.
- **The pace lever stops at 8 minutes for a visible window** (D7), and a slower pace shortens the tolerance for brief failures.
- **The website gains the lineup guards,** which it lacked.
- **A memory-only PC costs a full sync for every loss of its copy,** and the number of such PCs is bounded (decision 6).
- **Less is shown without the server:** at most 10 minutes after the last applied pull, against up to 24 hours before. What is stored at rest is unchanged from D4, except that a hidden copy now lasts at most 30 days.
- **Every start that shows data hears from the server and applies a pull first.** That strengthens D4 additions 5 and 6: an ended account, a narrowing and an erasure reach a PC before anything of its copy shows.

## Evidence

- The owner's message of 11 Dec 2026, quoted above and recorded in ADR 0021.
- Three branches, at these commits. Each line cited is at them.
  - `2.0/phase-7-decision-register` at ff9e7bc, for the documents and records;
  - `2.0/phase-7-desktop-foundation` at c62be2b, for the code and ADR 0016;
  - `riot-registration-text` at da5bbec, for the Riot registration text.
- Phase 8's implementation plan of 11 Dec 2026. It is kept outside the repository, and phase 8 builds from it. The parts used here:
  - its start table (K1);
  - sign-out (K2);
  - the ended-account answer (K3);
  - retention (K4);
  - the native refresh (K6);
  - the call id (K11);
  - the clock rules (8j);
  - the watch (8v).
- The phase 9 design run of 11 Dec 2026, which stopped before it finished. These figures are estimates, which phase 9 measures (D7).
  - Its server judgement:
    - the order of a request and its statuses (section B5);
    - the pace and `wait` (section B8);
    - version handling (section B9);
    - limits B4 to B11;
    - the unit costs, and a team day of about 880 pulls at 14–34 CPU-s with 10–40 cold starts.
  - Its client designs.
- The D4 investigation's notes of 11 Dec 2026. Memory is not disk-free on an unprotected PC. WebView2's storage in memory mode, and the most sensitive fields, are the owner's product decisions.
- 1.0's figures: `docs/HOSTING_USAGE.md` (the allowances, costs and alert line) and `docs/PERFORMANCE.md` (field timings).

## Review

This record is high risk (ADR 0020). It decides what shows without the server, and it touches privacy, Riot compliance, synchronisation and data integrity.

Two adversarial reviews read its draft on 11 Dec 2026, against the owner's words, the code and each cited line. They raised 33 findings: 5 high, 15 medium and 13 low. All were accepted, some in a narrower form, and this text settles them. Among them:
- only an applied pull resets the age, and nothing the server sends before its session check counts;
- the mount waits for an applied pull, both at start and when the lock lifts;
- the lineup guards, with `consequential` kept;
- the age held by the shell, and the web view hidden on minimise, session lock and suspend;
- the caps on the server's pace and `wait`, and the input rule dropped;
- the memory-only bound, with 1.0's egress counted, and the hidden bound.

One independent check of the change set against this text comes before it merges.

The code this record shapes is reviewed with phases 8, 9, 10 and 12, each at its own risk. Phases 8, 9 and 12 are high risk (`docs/2.0/PLAN.md:131`).
