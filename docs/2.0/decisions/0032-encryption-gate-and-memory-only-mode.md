# ADR 0032: the encryption gate and memory-only mode (D4 under ADR 0021, as built)

- **Status:** Draft, 19 Dec 2026 (phase 8): the structure, written as built at `55b5b82`. It is not accepted. It becomes final once 8w has measured the figures marked "to be measured (8w)", RV-G2 has reviewed the gate and Memory mode together, and RV-E has checked this text against the code. No figure here is estimated.
- **Implements** [ADR 0021](0021-owner-decisions-11-december.md)'s D4 requirement: no member data on a disk whose protection is not confirmed. **Records** the answers to [ADR 0022](0022-connectivity-required.md)'s two questions (decision 6) as built, while the owner decides P8-M (`docs/2.0/DECISION_REGISTER.md`).
- **Amends, once accepted** (each gets its "Amended by" line then):
  - [ADR 0016](0016-window-and-shell.md): the window's WebView2 environment is the shell's own, with custom crash reporting, the web view's Save As and Print off, and InPrivate in Memory mode;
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
- the drive letter still names the volume read, before and after the reading;
- the shell property `System.Volume.BitLockerProtection`, where it gives a value, reads `VT_I4` 1.

When a gate volume lies off the system volume, the system volume must read on or off. Everything else, every error and every timeout included, is "not confirmed".

### When it reads

- At every start, before any member data is downloaded or written.
- In a Disk process, before every write of member data, which needs a full confirming reading no older than 60 s.
- A reading that refuses sets `changed`: no new member data from the server reaches the disk (every relayed answer is marked, and phase 9's copy-only routes are refused), and the next start condemns the folder. A reading that fails holds only the write it guards.

### Memory mode

- A fresh WebView2 folder in InPrivate mode at each start. A start is blocked if InPrivate, the crash-report folder or WebView2's overrides cannot be confirmed.
- The copy in PGlite's memory file system; members' pictures in the shell's memory; no snapshot in the credential record; the route pattern in memory.
- WebView2's crash reports kept on the PC, and deleted every 60 s and within 2 minutes of a crash.
- The start says in one line that the team's data loads into memory because the drive is not confirmed encrypted. The reason and what an administrator of the PC can do are in the account menu's panel (8u). No text offers a way around the gate.
- A fresh folder at each Memory start stays only while the Memory start and the frame meet their targets (Measurements). Otherwise one kept Memory folder takes its place, its crash-report folder emptied at each start, by the path LM24 verified.

On every PC, the web view's Save As and Print are off.

### P8-M, as built until the owner answers

- **WebView2's storage:** InPrivate, a fresh folder at each start, and the crash reports' deletion. The calibration (run 50530357965, a throwaway commit never merged) turned InPrivate off and found every store's marker on the disk under the folder's `EBWebView\Default`: local storage, session storage, IndexedDB, Cache Storage, and another document's origin-private file system. The member's name and username did not reach the disk even then, so this record claims nothing for those two. The page's own origin-private file system refused the write. Neither `--disable-crash-reporter` nor `--disable-breakpad` stopped a dump, so neither is used.
- **The fields:** none is withheld from a memory-only PC. Phase 9's catalogue already limits the copy to the website's view of the same member, and memory-only is the protection.

## Measurements

ADR 0022's four measurements, in the isolated runs on the Windows runner. Each figure is labelled "local: no network, no cold start", and the last two "local: synthetic data, no network, no cold start", as `docs/2.0/PERFORMANCE.md` labels local figures.

| What | Target | Figure |
|---|---|---|
| The window's show time under ADR 0016's rule | The frame's 1 s median (ADR 0022). If the rule misses it, the window shows at the frame's first paint, which amends ADR 0016 | to be measured (8w) |
| Launch to the first page with the check, warm and cold | 1.5 s median and 2.5 s p95 (ADR 0022) | to be measured (8w) |
| A Memory start, launch to the first page with the check, warm and cold, with 8ac's synthetic data. Within it: the gate's time inside the frame, the fresh folder's cost, and P, the bytes of members' pictures fetched | 10 s median and 15 s p95 at 10 Mbit/s, as 8ac kept it | to be measured (8w). 8ac's prototype, from the data's arrival to the first page: 1.86 s median, 1.87 s p95 (run 50466646710) |
| The whole app's memory in Memory mode after an hour of use | 400 MB | to be measured (8w). 8ac's prototype after its first sync: 620.6 MB, missed (run 50466646710) |

P replaces the 2 MB that the gate's design assumed in N, the number of PCs that may run memory-only: N = floor((96 − pulls − p90) ÷ (12 + 3 × P)), ADR 0022's count (decision 6) with members' pictures added.

## Residual

- Windows' paging file, hibernation file and crash dumps, which the app reports but cannot prevent.
- A deleted crash report's contents in the free space of a drive that is not encrypted.
- A report of the shell's own crash, which Windows may keep and send as its diagnostic settings allow.
- Until the next start, a Disk process whose protection was lost may still write what it already held: PGlite's checkpoints, and the web's own items in local and session storage.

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

Each run at its lane's commit, merged by `55b5b82`; the levels are `PLAN.md` §1's. Each ran on the Windows runner, with Defender's real-time protection off.

- **Tested on Windows:**
  - the reader in BitLocker's states, by the by-hand probe: 13 of 13 states read alike by all three readers, with no mismatch (run 50483176697);
  - the gate and Memory mode in the shell (8ab): `cargo test` 461 passed, and N15, a Memory start with InPrivate on, in both shells (run 50515280778);
  - LM23 to LM28 in local mode B, 7 of 7 (run 50546667108): a Memory session leaves no marker on the disk, during the session or after it (LM23); a change of protection at a start (LM25) and mid-session (LM26); Memory to Disk (LM27); crash reports (LM24); the gate's paths (LM28).
- **To be measured (8w):** the four rows above.
- **Not yet:** a client Windows, real hardware, Defender on and a standard user (phase 18); the protection's texts on the page (8u).
