# Phase 9 brief: additions from the encryption gate and the certification account

**What this is.** Every insert into the phase 9 brief that the two final phase 8 designs of 11 Dec 2026 ask for, with its exact text and its source. The designs' phase 8 inserts are applied to `PLAN-phase8.md`; these are not applied to the brief here.

- **The brief:** the corrected brief of 11 Dec 2026 (premises 1–12), the key `phase9_brief` of `/tmp/claude-0/s/855806610513/scratchpad/adr0022-final.json` (a temporary copy). Brief line numbers below are that text's, counted from 1; each anchor was found exactly once.
- **The sources:** `certification-account.md` ("To apply", B, lines 849–910, and C1, lines 914–916) and `encryption-gate.md` (§10 "To apply", C, lines 2228–2247).
- **Order:** the inserts touch different places in the brief, so they apply in any order. Premise 13 (§1.2) and the new premise 8 (§2.1) refer to each other: premise 13's day-model line sits outside premise 8's N.
- **Texts:** each fenced block is the design's text as written (the certification design's blockquote marks removed). Where an item joins an indented list, it is shown with that list's indentation.

---

## 1. From the certification account (`certification-account.md`, "To apply", B)

### 1.1 Premise 12: the one-check rule gets an exception (B1; `certification-account.md:851-853`)

In premise 12 (brief line 130), replace its second bullet (brief line 132):

~~~text
- The catalogue's delta gets one check, not a panel (ADR 0020).
~~~

with:

~~~text
- The catalogue's delta gets one check, not a panel (ADR 0020), except premise 13's certification map, which step 4a of WHAT TO RERUN attacks (ADR 0021's D2 is high risk).
~~~

### 1.2 Premise 13, new (B2; `certification-account.md:855-874`)

Insert after premise 12 (brief lines 130–132), before "WHAT STAYS VALID FROM THE STOPPED RUN", with a blank line before and after:

~~~text
13. The certification account (ADR 0021's D2; phase 8's 8z; the design is `/home/user/p8-designs/certification-account.md`, filed as `docs/2.0/CERTIFICATION.md`).
- The server decides its scope and projection. The copy holds only them. Nothing in the client decides either.
- The member path refuses it: `syncScope` is null for a certification session (8z), and the member scope code throws if one reaches it. A separate `certificationScope` serves it, only while its window is open; with none, the request gets the ended account's answer. Its routes pass the prelude's `{certification: "allow"}` and join `desktop-routes.test.ts`'s allowlist.
  - R: current members only (`team_member` true, `archived_at` NULL); D and St: R; K, C, CA and M: empty; L and SA: R's `player` accounts; self: none; admin: false; rights: the four views;
  - LU and T: the current lineup, its name sent as "Active lineup"; slots and substitutes whose player is in R.
- Every column of every replicated table has a certification rule in the catalogue: send, never, a fixed value, a pseudonym, or the day. A column without one is never sent to it, and CI fails until it is classified. A table without one is hidden from it. The map is the design's §3.4:
  - every uuid column is the window's pseudonym, its kind the table it names, so joins hold and no raw row id reaches the device;
  - names, usernames, Riot IDs, PUUIDs, match ids and pictures are replaced or left out (the design's §3.3);
  - `league_points`, `ranked_wins`, `ranked_losses` and `sync_cursor`: NULL; `account_mastery.points`: its default, never shown; `rank_snapshots`: not sent; every other time column: the start of its day in the team's time zone; `updated_at`: the epoch;
  - `app_settings` `resources`: not sent (the page then shows `DEFAULT_RESOURCES`, as with no stored document);
  - on-demand rows: never (the action call refuses their reads: 8z).
- Labels and pseudonyms are made in the server process under the window key: HMAC-SHA256 of `"window:" + window_id`, under HMAC-SHA256(`sessionSecretValue()`, `"uniiverse:certification:v1"`). The key never enters the database. Match ids become `CERT_` + 20 digits; player labels "Player " + 4 characters; PUUIDs the `~1.` stand-in form under the window key.
- Every id in the start answer, every pull and the ScopeView (its `userId` included) is the window's pseudonym, and so is every key and `del` key. The digest is computed over the mapped view and the window id. Every id the client sends (`owners`, `after`, digests) must be the current window's: the server maps it back from the in-scope set, and anything else gets 400. A digest from another window gets the floor: a fresh snapshot behind the progress screen, never a narrowing pass. The snapshot's `next` is sealed (AES-256-GCM under a key from the window key), and only a sealed `after` is accepted.
- The client re-applies the map: it blanks every hidden column and stores the rest as sent.
- The session snapshot's `certification` flag tells pages to show dates without times and to show "Not shown to this account" for every figure that needs a cut value (LP and its changes, ranked wins and losses and the win rates from them, mastery points, Ranked progress, times of day, streaks and other figures that depend on the order of games within a day). Phase 10 builds the pages' part. No figure is computed from a cut value (invariant 6).
- The day model gives this account's full syncs a line of their own, outside premise 8's N: testers' PCs × starts a day × 2.5–4 MB, for each day of a window (for example, 3 PCs × 4 starts: 30–48 MB a day, about 0.21–0.34 GB for a 7-day window). Certification days may cross the 96 MB line. The daily count shows the line.
- SYNC.md:10 gains the exception (the design's "To apply", C1), in phase 9's change set.
- Pages that parse a match id treat an unknown prefix as "no external link". No page offers an OP.GG or League of Graphs link for this account.
~~~

### 1.3 Premise 11: the certification account's tests (B3; `certification-account.md:876-891`)

Add to premise 11 ("Tests, in addition to the existing ones", brief line 120), after its last item ("- A synthetic suspend and resume.", brief line 128):

~~~text
- The certification account (premise 13), in `tests/db/sync-certification.test.ts`, on PostgreSQL 16 and PGlite:
  - for every table, the start answer, the snapshot and the pulls hold only premise 13's rows, and every column follows the map;
  - markers seeded into every member's name, username, display name, Riot ID, PUUID, match id and real row id, a custom resource, an edited default resource and the lineup's name are found nowhere: not in the start answer, a snapshot page, a pull, a pull after a scope change, or the device's stored sync state, searched as JSON;
  - no LP, win, loss or mastery points value, and no time finer than a day, appears;
  - the joins hold inside the payload (accounts to players, users to players, games to accounts, slots to players, pools to players);
  - a game deleted on the server arrives as a `del` key equal to the pseudonym the snapshot sent;
  - `next` reveals no raw key; a tampered `after` gets 400; `owners` holding a real player id gets 400; an id from another window gets 400; a digest from another window gets the floor;
  - a new window: every id and label differs;
  - an archived member, a personal-use profile, a kept lineup player outside R, the verification account and the certification account itself never appear;
  - with the certification branch removed, the account gets a refusal, never member rows;
  - every column has a certification rule (the catalogue test), and a new table or column is absent until it is classified;
  - no Riot request (a counter on Riot's fetch).
- The client: `apply.test.ts` stores a certification row without its hidden columns; an e2e spec (the release flavor, a stand-in shell) signed in as the account shows Team, Players, a profile, Matches and Leaderboards with labels, dates without times, no member picture request, and no external game or Riot ID link.
- Windows: a certification sync against synthetic data whose names, usernames, Riot IDs, PUUIDs, match ids, resource entries and lineup name carry random per-run markers. After the first sync, no marker is in the member's web folder or the picture folders, and labelled rows are present (a count). Counts and booleans only.
~~~

### 1.4 "WHAT STAYS VALID", "Catalogue and privacy": a fifth delta item (B4; `certification-account.md:893-895`)

Under "- Make one delta revision only:" (brief line 145), add a fifth item after its fourth (brief line 149), indented as the others:

~~~text
  - add premise 13's certification map: a rule for every column of every table (the design's §3.4), the certification sets, and the id mapping. It is high risk (ADR 0021's D2): step 4a attacks it after this revision.
~~~

### 1.5 "WHAT STAYS VALID", "Server": premise 13 in the corrections (B5; `certification-account.md:897-899`)

Under "- Correct it for:", add after the premise 9 item (brief line 162), indented as the others. The premise 9 item is then no longer the last, so its final "." becomes ";", as in the items before it:

~~~text
  - premise 13: the certification scope; the mapped ids, keys and `del` keys; the ScopeView and the client's ids; the sealed snapshot cursor; the floor on a window change; and the day model's certification line.
~~~

### 1.6 "WHAT TO RERUN": step 4a (B6; `certification-account.md:901-910`)

Replace the list under "WHAT TO RERUN" (brief lines 195–201, the end of the brief):

~~~text
- In order:
  1. judge:client;
  2. attack:server and attack:client;
  3. revise:server and revise:client;
  4. the catalogue's delta revision (one agent, one check);
  5. plan:phase9.
- Do not rerun the maps or the designs.
~~~

with:

~~~text
- In order:
  1. judge:client;
  2. attack:server and attack:client;
  3. revise:server and revise:client; revise:server also writes premise 13's server part;
  4. the catalogue's delta revision (one agent, one check); it also writes premise 13's certification map;
  4a. attack:certification: one attacker, on premise 13 as steps 3 and 4 wrote it, with the brief "as the certification account, learn a member's name, username, Riot ID, PUUID, picture, real row id or match id, an administrator's free text, or an exact LP, win or loss count, mastery points or time of day, from rows, keys, cursors, deletes, scope answers, counts or timing; or get a page to show a figure computed from a cut value"; then one revision each of premise 13's server part and its map, each finding proven by a test that fails first;
  5. plan:phase9, after 4a.
- Do not rerun the maps or the designs.
~~~

---

## 2. From the encryption gate (`encryption-gate.md`, §10 "To apply", C)

### 2.1 Premise 8, replaced (`encryption-gate.md:2228-2247`)

Replace premise 8 and its seven bullets (brief lines 98–105):

~~~text
8. Memory-only PCs (ADR 0021).
- One interface for an on-disk and an in-memory copy, chosen from phase 8's protection state.
- A full sync for every loss of the in-memory copy: at a start, a document reload or a renderer crash. Budget 3 a day per PC: 7.5–12 MB and about 9 CPU-s.
- A limit row of their own for these syncs, outside limits B7 and B8. Do not count them into limits they would break on their own.
- The server counts full syncs each day.
- The owner trigger: N = floor((96 − pulls' MB − 1.0's 30-day egress p90) ÷ 12). That is about 4 (2–6) at a p90 of 20–60 MB.
- Before setting the memory-only start target, prototype PGlite in memory with a production-scale snapshot, with the 400 MB check.
- The lever: a smaller first snapshot, with the rest on demand. The games table is about 1.9 MB (SYNC.md:193).
~~~

with:

~~~text
8. Memory-only PCs (ADR 0021; phase 8's protection record and encryption-gate.md).
- One interface for an on-disk and an in-memory copy, chosen from session_status's `copy`: "disk" or "memory". Anything else, a missing field included, means memory.
- The shell marks every relayed answer with `disk` (encryption-gate.md §2.5): true only in a Disk process, with `changed` false, under a full confirming reading no older than 60 s. The copy worker writes W1–W4 (apply, snapshot page, refill swap, on-demand answer; catalogue-privacy.md:584-593) to an on-disk copy only from answers marked `disk`, and none once `changed` or `protectionChanged` is seen. W5 and W6 stay allowed. An on-demand answer not marked is shown from memory only.
- The copy-only routes (pulls, snapshot pages, refill pages) are refused in such a process with the kind `protectionChanged` (a refusing reading: the page stops applying and shows phase 8's mid-session line) or `protectionUnread` (a failed reading: treated as a failed pull). A Memory process never writes the copy to disk.
- No field is withheld from a memory-only PC while the owner decides P8-M: the catalogue's rules apply as on any PC (encryption-gate.md §4). If the owner answers otherwise, "not downloaded" or "display only" becomes a catalogue rule for memory-only PCs.
- A full sync for every loss of the in-memory copy: at a start, a document reload or a renderer crash. Budget 3 a day per PC: 7.5–12 MB and about 9 CPU-s. Members' pictures are fetched again at each memory start, from the database's image tables, avatars as the WebP copy of at most 288 px (images/check.rs:28-30). P, their bytes per memory start, is measured by phase 8 (8w; 2 MB until then), and they join the limit row.
- A limit row of their own for these syncs, outside limits B7 and B8. Do not count them into limits they would break on their own. At that row the server never refuses a start; where the lever is built, it serves the smaller first snapshot from then on.
- The server counts, per UTC day: full syncs by cause (memory start, memory loss, rebuild, first), with their bytes; memory starts by reason class (off, clearKey, converting, decrypting, suspended, locked, unknown), which the desktop sends with the full sync's request; and the desktop sessions that made a memory start, by reason class. Counts only: no account, session id or address is kept with them.
- The owner triggers: N = floor((96 − pulls' MB − 1.0's 30-day egress p90) ÷ (12 + 3 × P)). That is about 2–3 (1–4) at P = 2 MB and a p90 of 20–60 MB. More PCs than N memory-only, now or as the owner's survey before phase 18 predicts, go to the owner; so, at once, do more than N desktop sessions in one day starting in memory with reason unknown.
- The lever: a smaller first snapshot, with the rest on demand. The games table is about 1.9 MB (SYNC.md:194). Pull it before phase 18 if the predicted count reaches N − 1.
- Phase 8's prototype (8ac) sets the memory-only start target (≤ 10 s median and ≤ 15 s p95 on 10 Mbit/s, with the check and the full sync, or lower) and measures memory after an hour against 400 MB. Phase 9 measures its own snapshot's apply against that target, in PGlite's memory file system opened from the empty-schema image.
- Tests: W1–W4 refuse an answer without `disk`; the counts by cause and by reason class. Windows row (the native check, in the disk pass): after `changed` (Suspend-BitLocker on the VHDX), a game not in the copy is opened; its on-demand answer is shown, and its marker is found in no file.
~~~

The design's note on the lever's line (`encryption-gate.md:2247`): The brief's own "SYNC.md:193" is corrected to :194 here (`SYNC.md:194` at 52b0473 holds the 4,951 games and the 1.9 MB).

---

## 3. Not the brief: phase 9's change set

### 3.1 `docs/2.0/SYNC.md:10` (C1; `certification-account.md:914-916`)

Premise 13 (§1.2) points to this; it is made in phase 9's change set, not in the brief. After "Rows, columns and parts of values the web filters on the server are filtered before they leave the server.", add:

~~~text
The certification account is the one exception: the website refuses it, and its copy holds only the server's certification projection, which is narrower than any member's view (ADR 0021's D2; `docs/2.0/CERTIFICATION.md`).
~~~

---

## 4. Notes for whoever applies these

- **Not phase 9 brief inserts, so not here:** the certification design's C2 (`docs/RIOT_COMPLIANCE.md` on the riot branch, a session note) and C3 (phase 10's plan takes its §8.1); the encryption gate's B (the register, applied by 8x), D1 (`d4-encryption-verification.md`, applied) and D2 (`PERFORMANCE.md` through 8x; `RIOT_COMPLIANCE.md:47` unchanged).
- **Left as they are, because neither design changes them:** "Read these first" (brief lines 9–13); the "Server" item for premise 8 (brief line 161, "the memory-only limit row and the daily count"), although the new premise 8 also adds the `disk` mark, the copy-only routes' refusals and the counts by cause and reason class; and the "Client" list.
- **Phase 8's side:** `PLAN-phase8.md` §7 carries the two phase 9 rows these premises answer ("Memory-only PCs (the brief's premise 8)" and "The certification account's scope and projection (the phase 9 brief's premise 13)").
