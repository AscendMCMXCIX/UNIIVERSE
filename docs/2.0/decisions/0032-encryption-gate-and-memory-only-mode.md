# ADR 0032: the encryption gate and memory-only mode (D4 under ADR 0021, as built)

- **Status:** Accepted, 20 Dec 2026 (phase 8), as built at `8d56774`, the phase branch's head at phase 8's exit run (8y). Written on 19 Dec 2026 as a draft of the structure as built at `55b5b82`, with 8w's measurements added on 20 Dec 2026 (run 50560316934). RV-G2 (three skeptics) reviewed the gate and Memory mode together, and RV-E checked this text against the code and corrected one sentence, the next start after a loss of protection (RV-E-B3); every finding of both is settled in pull request #411's ledger. P8-M stays the owner's: Memory mode is built as recorded here until the owner answers (`docs/2.0/DECISION_REGISTER.md`). No figure here is estimated, except the transfer that the composite under Measurements names as one.
- **Implements** [ADR 0021](0021-owner-decisions-11-december.md)'s D4 requirement: no member data on a disk whose protection is not confirmed. **Records** the answers to [ADR 0022](0022-connectivity-required.md)'s two questions (decision 6) as built, while the owner decides P8-M (`docs/2.0/DECISION_REGISTER.md`).
- **Amends** (each says so at the top):
  - [ADR 0016](0016-window-and-shell.md): the window's WebView2 environment is the shell's own, with custom crash reporting, the web view's Save As and Print off, its context menu cut to the editing commands and nothing dragged out of the window (RV-G2-B1, RV-G2-C2), and InPrivate in Memory mode;
  - [ADR 0031](0031-one-web-folder-per-member-session.md): a Memory start's fresh folder, `disk` in the state file, and the encryption notice in Disk mode only;
  - [ADR 0030](0030-desktop-sign-in-and-sessions.md): the credential record keeps no snapshot unless the profile's volumes are confirmed, by a reading no older than 60 s.
- **Risk:** high under [ADR 0020](0020-risk-scaled-review-and-merge-approval.md): privacy at rest, and an undocumented Windows interface.

## Context

The owner accepted D4's option B with one requirement: protection before anything sensitive is downloaded (ADR 0021). ADR 0022 makes the local copy a performance cache, so a PC can work without one, and leaves two questions to the owner: how WebView2's own storage stays off the disk in memory-only mode, and whether the most sensitive fields are downloaded there at all.

## Decision

### The verdict

On the tested Windows, a standard user's process can read a drive's protection reliably, but only through fveapi's undocumented `FveGetStatusW` (probe runs 48715209807 and 48727364691).

### What confirms

For every gate volume, as written and as resolved:

- `FveGetStatusW`, loaded from System32's `fveapi.dll` with its path checked, gives a reading that passes the structure checks;
- its flags hold 0x1109, none of 0x2CF4, and neither 0x2 nor 0x8000;
- the name fveapi is given, the drive letter or the volume's GUID name, still names the volume read, before and after the reading (the GUID name since RV-G2-A1);
- the shell property `System.Volume.BitLockerProtection`, where it gives a value, reads `VT_I4` 1.

When a gate volume lies off the system volume, the system volume must read on or off. Everything else, every error and every timeout included, is "not confirmed".

### When it reads

- At every start, before any member data is downloaded or written.
- In a Disk process, before every write of member data, which needs a full confirming reading no older than 60 s.
- A reading that refuses sets `changed`: no new member data from the server reaches the app's files on the disk (every relayed answer is marked, and phase 9's copy-only routes are refused). Only a crash report of the web view, which holds page memory, can still reach the disk, and the app deletes it (the next bullet; Residual). The next start condemns the folder if its reading still does not confirm; if that reading confirms again (a suspension resumed at the restart, say), the start is Disk and keeps the folder (RV-E-B3). A reading that fails holds only the write it guards.
- A Disk process keeps WebView2's crash reports only while its copy may stay. From the reading that sets `changed`, or a failed web view process the write gate does not answer Disk for, it deletes them as Memory does, the first at once (RV-G2-C1).

### Memory mode

- A fresh WebView2 folder in InPrivate mode at each start. A start is blocked if InPrivate, the crash-report folder or WebView2's overrides cannot be confirmed.
- The copy in PGlite's memory file system; members' pictures in the shell's memory; no snapshot in the credential record; the route pattern in memory.
- WebView2's crash reports kept on the PC, and deleted every 60 s and within 2 minutes of a crash while the app runs; a report left when the app stopped sooner stays until a later start removes its folder.
- The start says in one line that the team's data loads into memory because the drive is not confirmed encrypted. The reason and what an administrator of the PC can do are in the account menu's panel (8u). No text offers a way around the gate.
- A fresh folder at each Memory start stays only while the Memory start and the frame meet their targets (Measurements). Otherwise one kept Memory folder takes its place, its crash-report folder emptied at each start, by the path LM24 verified. As measured, both meet their targets, so the fresh folder stays and no kept folder is built.

On every PC, the web view's Save As and Print are off, and its context menu keeps only cut, copy, paste, paste as plain text, select all, undo and redo, as commands: no spelling item, since Add to dictionary writes the word to Windows' own dictionary, outside every folder the app sweeps (RV-G2-B1). Nothing is dragged out of the window, where a drop on a folder could write it as a file on any drive: images and links are not draggable, and every dragstart is cancelled (RV-G2-C2).

### P8-M, as built until the owner answers

- **WebView2's storage:** InPrivate, a fresh folder at each start, and the crash reports' deletion. The calibration (run 50530357965, a throwaway commit never merged) turned InPrivate off and found every store's marker on the disk under the folder's `EBWebView\Default`: local storage, session storage, IndexedDB, Cache Storage, and another document's origin-private file system. The member's name and username did not reach the disk even then, so this record claims nothing for those two. The page's own origin-private file system refused the write. Neither `--disable-crash-reporter` nor `--disable-breakpad` stopped a dump, so neither is used.
- **The fields:** none is withheld from a memory-only PC. Phase 9's catalogue already limits the copy to the website's view of the same member, and memory-only is the protection.

## Measurements

ADR 0022's four measurements, made by 8w in Desktop run 50560316934 at lane G's `87d11b1` (inputs `local_server` and `memory_prototype`).

**How they were measured.**

- **Where:** on the Windows runner, with Defender's real-time protection off. The run read that with `Get-MpComputerStatus`; it did not assume it.
- **The build:** the release shell's WebDriver build, with its DevTools port open, not the release build that members get. The Win32 tool's watch launched it with the attach environment: no `WEBVIEW2_*` variable, the refusing proxy, and TEMP on the disk pass's volume.
- **The server:** the local one, the website's production build on PostgreSQL 17 behind the recording proxy. No production request was made.
- **When:** in the disk pass, at local mode A's end. A Memory start is the volume's access path removed.
- **Counting:** 30 counted launches and 6 purges of Windows' standby list, in 190 s. Times run from the process's creation. "Cold" means after a purge.
- **Labels:** every figure is "local: no network, no cold start", and the last two rows' "local: synthetic data, no network, no cold start", as `docs/2.0/PERFORMANCE.md` labels local figures.

| What | Target | Figure |
|---|---|---|
| The window's show time under ADR 0016's rule (NavigationCompleted) | The frame's 1 s median (ADR 0022). If the rule missed it, the window would show at the frame's first paint, amending ADR 0016 | **Met; the rule stays.** Disk, warm: 531 ms median, 572 ms p95 (507–572 ms, 7 launches). Within those launches the document arrived at 427 ms, its load ended at 503 ms, and the first paint came at 531 ms; showing at the document's arrival would have saved about 76 ms. Memory, warm: 579 ms median, 781 ms p95. Cold: Disk 2,249 ms median (p95 2,469, 3 launches), Memory 3,997 ms (p95 4,099) |
| A Disk start, launch to the first page with the check, warm and cold | 1.5 s median and 2.5 s p95; 3 s after a reboot (ADR 0022) | **Missed.** Warm: 5,285 ms median, 5,902 ms p95 (7 of 7). Cold: 7,169 ms median, 7,527 ms p95 (3 of 3). The check answered at 589 ms warm and 2,316 ms cold; about 4.7 s and 4.9 s came after it, and these figures do not show where. The page's own check took 2–4 ms, because the shell's early check (K6) had answered. The first page counted is the app's shell at `/team` with the account's name; with the copy empty, it shows the "not synced" error (`PLAN.md` §8). Phase 9 adds the pull and finds where the time goes (`PLAN.md` §8) |
| A Memory start, launch to the first page with the check, warm and cold, with 8ac's synthetic data. Within it: the gate's time inside the frame, the fresh folder's cost, and P, the bytes of members' pictures fetched | 10 s median and 15 s p95 at 10 Mbit/s, as 8ac kept it | **Met**, as a composite: 4,487 ms median and 4,671 ms p95; cold 7,940 and 7,996 ms. It is the sum of four parts. The start's own part (empty copy, gate, fresh folder, check) took 3,271 ms median warm (p95 3,435, 7 of 7) and 6,724 ms cold (p95 6,760). The transfer is an estimate: 493 ms at 10 Mbit/s for 8ac's 616,244 gzipped bytes. The prototype's apply took 679 ms (p95 697) and its first page after the data 44 ms (p95 46). Phase 8 has no sync, hence the composite. **The gate** (`gate_probe --start`, the start's own request and K17's limits): in Disk the mode was set after 21 ms median (max 22), fveapi answered at 6 ms (max 7) and the web folder's second reading took 3 ms; 24 ms in all before the web view (max 25). In Memory it took 22 ms median (max 24), and fveapi answered at 7 ms. K17's limits are met. **The fresh folder:** signed out, launch to `/login`, 1,009 ms median with a fresh folder at each start (p95 1,237; 4 of 5 counted, 1 late) against 919 ms with one kept folder (p95 986; 5 of 5): 90 ms at the median. **P:** 0 members' pictures were asked for, and P cannot be measured in phase 8. 8ac's data has no avatars or banners, the picture tables are not synced, and the prototype's image fetches are refused. N keeps its 2 MB until phase 9 measures P |
| The whole app's memory in Memory mode after an hour of use | 400 MB | **Not settled.** The hour ran in 8ac's prototype page in the test shell, with PGlite's defaults: 683 navigations, none stalled; 20 pulls (median 26 ms, max 35); no page error. It did not run in the built Memory mode, which has no sync in phase 8. Over the app's 7 processes, the private working set was 576.7 MB after the load and **238.4 MB after 60 minutes** (22 readings, median 233.2). The committed private bytes were 649.1 MB after the load and **668.9 MB after 60 minutes** (max 676.2, median 647.0): PGlite 256.8 MB (its heap 191.1), the memory file system 64.0 MB, and the JavaScript heap 113.5 MB. The working set is under the target and the committed bytes over it. The target does not say which Windows measure it means, and until phase 13 settles that, the larger counts (`PLAN.md` §8). 8ac had measured 620.6 MB after its first sync |

P replaces the 2 MB that the gate's design assumed in N, the number of PCs that may run memory-only: N = floor((96 − pulls − p90) ÷ (12 + 3 × P)), ADR 0022's count (decision 6) with members' pictures added. Until P is measured, N is computed with 2 MB.

## Residual

- Windows' paging file, hibernation file and crash dumps, which the app reports but cannot prevent.
- A deleted crash report's contents in the free space of a drive that is not encrypted.
- A report of the shell's own crash, which Windows may keep and send as its diagnostic settings allow.
- Pages the app opens in the member's browser, such as a player's OP.GG page, whose address holds that player's Riot ID: the browser may keep them in its history and cache, unencrypted on such a PC, as it would from the website. The account menu's panel says so (RV-G2-B4).
- Until the next start, a Disk process whose protection was lost may still write what it already held: PGlite's checkpoints, and the web's own items in local and session storage.
- After a reading that refuses, a crash report of the web view, which holds page memory and so members' data, lies on that drive until the app deletes it: at once, and within 2 minutes of a crash while the session runs. One left by an app that stopped sooner stays until a later start removes the folder it lies in, or, outside the web folder, until a later session finds the protection lost. Deleting is not erasing: a deleted report's contents can stay in the drive's free space until overwritten (RV-G2-C1). The line the member reads after the change says so.

## Alternatives rejected

- The shell property alone, or fveapi as a veto only: no PC would confirm.
- The shell confirming alone.
- An allowlist of exact flags.
- A helper process, or a privileged service.
- WMI and `manage-bde`: refused unelevated.
- A test-only switch.
- A placeholder file to block crash reports.
- Excluding the app from Windows Error Reporting: its effect is unverified, and it would give up the app's crash data on every PC.
- A gate on downloads: the only download, the erasure records' export, names no one. A future export of member-visible data meets the gate in its own design.
- Timers, resume and focus triggers: every write of member data reads first.

## Back to the owner if

- the high-risk review rejects fveapi as a confirming witness (ADR 0021's "not reliable" branch, before phase 8 closes);
- any Windows run or member's PC shows "confirmed" beside a state that is not fully on: at once;
- more than N desktop sessions start in Memory with reason `unknown` in one day: at once;
- more PCs than N run memory-only, or are predicted to (ADR 0022, decision 6): the survey's count before phase 18, and any install that would pass N, which waits for the owner;
- a paid plan would be needed;
- a start or memory target is missed after the levers;
- P8-M is answered otherwise than recommended;
- Store certification objects to the undocumented call (D2).

## Evidence

The levels are `PLAN.md` §1's. Every run is on GitHub's Windows runner (Windows Server 2025), with Defender's real-time protection off.

- **Tested on Windows:**
  - the reader in BitLocker's states, by the by-hand probe: 13 of 13 states read alike by all three readers, with no mismatch (run 50483176697);
  - the gate and Memory mode in the shell (8ab): `cargo test` 461 passed, and N15, a Memory start with InPrivate on, in both shells (run 50515280778, at lane G's commit). On the merged phase branch the shell's tests passed on every Windows run, RV-G2's among them at `d770acb` (run 50601216977: the GUID name bound to its volume, the context menu's rule that keeps no spelling item, the crash reports deleted once a Disk process's copy may not stay, nothing dragged out of the window) and RV-E-B2's at `8d56774` (run 50624847327: item 6's refusing reading in the status, with the runner's own reading);
  - LM23 to LM28 in local mode B: 7 of 7 at lane G's commit (run 50546667108), and on the merged phase branch at `d770acb` (50601239016), `328f87c` (50611680324) and `8d56774`, the exit head (run 50624844559): a Memory session leaves no marker on the disk, during the session or after it (LM23, with Windows' spelling dictionaries among its places since RV-G2-B1; it has not read the context menu's items in WebView2, so the spelling item's absence there is Implemented); a change of protection at a start (LM25) and mid-session (LM26, with a crash after `changed` since RV-G2-C1); Memory to Disk (LM27); crash reports (LM24); the gate's paths (LM28);
  - the page's protection line in WebView2 (8u): LM25 reads the account menu's line and the panel it opens, and LM26 the line under the page header and the menu's, against `device-advice.ts`'s texts (RV-E-B1; run 50624844559).
- **Measured on Windows:** the four rows above, in run 50560316934 at lane G's `87d11b1`.
- **Tested locally:** the protection line's other states and texts, in the release specs, which run in Playwright's Chromium, not WebView2 (RV-P-2).
- **Not yet:** a client Windows, real hardware, Defender on and a standard user (phase 18); the hour in the built Memory mode, and P, once phase 9 syncs.
