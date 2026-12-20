# The encryption gate and memory-only mode (D4 under ADR 0021): final design

- **Status:** final design of 11 Dec 2026, revised after the attack round. Every finding of both reviews is settled in §9. Nothing was built, committed or run on Windows for it. Every level below is a target, unless it names a probe run or a check made today.
- **As built (20 Dec 2026):** phase 8 built the gate and Memory mode; they are merged at `7badcb6` on `2.0/phase-8-desktop-sessions` (#411). ADR 0032 (a draft until RV-G2 and RV-E) records the build and 8w's measurements (Desktop run 50560316934), and where it and the text below differ, ADR 0032 holds. Of what this design left to the measurements: the Memory start and the frame met their targets, so the fresh folder at each Memory start stays and no kept Memory folder is built (§3.1); P could not be measured in phase 8, so N keeps its 2 MB until phase 9 measures P (§6.5).
- **Basis:**
  - the owner's words of 11 Dec 2026 (ADR 0021:44–59): option B, with its eight safeguards; "appropriate protection before sensitive information is downloaded, not merely a warning users can overlook";
  - the research, `/home/user/p8-designs/d4-encryption-verification.md`;
  - probe run 1, Desktop run 48715209807 (d4-encryption-verification.md §7.7), and probe run 2, Desktop run 48727364691 (§7.8). Both ran on windows-2025: Windows Server 2025 Datacenter 10.0.26100, image win25-vs2026 20261129.326.1;
  - ADR 0022's decision 6 (register branch 52b0473, `docs/2.0/decisions/0022-connectivity-required.md:337-364`);
  - the phase 8 plan, `/home/user/p8-designs/PLAN-phase8.md` (cited "PLAN-phase8"), with `local-protection.md` and `desktop-session.md` beside it, and phase 9's catalogue, `/home/user/p9-designs/catalogue-privacy.md`;
  - `/home/user/p8-designs/certification-account.md`, whose "To apply" is applied before this one (§10);
  - the two adversarial reviews of the draft: security (G1–G15) and product (16 findings);
  - the code at c62be2b in `/home/user/uniiverse-p7`;
  - the crates in `~/.cargo/registry`: wry 0.58.2, tauri 2.13.0, tauri-runtime-wry 2.13.0, webview2-com 0.39.1.
- **Names.** The sub-steps are 8aa (the protection reader), 8ab (memory-only mode in the shell) and 8ac (the memory-only prototype). They are lettered after `certification-account.md`'s 8z, so that no existing letter moves. This design's Windows rows are LM23–LM28, after that design's LM22.
- **Code paths** (file:line at c62be2b):
  - shell files (`window.rs`, `lib.rs`, `commands.rs`, `server.rs`, `secure.rs`, `instance.rs`, `images/mod.rs`, `images/check.rs`, `Cargo.toml`, `tauri.conf.json`) are under `apps/desktop/src-tauri/`;
  - page files (`db-worker-body.ts`, `db-messages.ts`, `start-inputs.ts`, `copy-files.ts`) are under `apps/desktop/src/platform/`;
  - `src/…` names the web app at the repository root.
- **Levels used below:**
  - **Tested on Windows (probe):** seen in probe run 1 or 2;
  - **Checked today:** a script or a read made on 11 Dec 2026;
  - **Documented:** a Microsoft Learn page read on 11 Dec 2026, with the page's own date;
  - **Recalled:** known, but not read on a page today;
  - **Designed:** proposed here; not built.

---

## 0. The decisions in brief

1. **fveapi confirms; the shell property can only veto** (§1). A volume is confirmed only when all of these hold:
   - `FveGetStatusW`, from System32's `fveapi.dll` with its path checked, gives a reading that passes the structure checks;
   - its flags hold all of 0x1109, none of 0x2CF4, and neither of the two low bits never seen, 0x2 and 0x8000;
   - the drive letter still names the volume read, before and after the reading;
   - the shell property `System.Volume.BitLockerProtection`, where it gives a value, reads `VT_I4` 1.

   Anything else is "not confirmed": every error, every timeout and every contradiction.
2. **The gate volumes** (§2):
   - the app's folder, `webview`, the web folder in use, `image-cache`, `%TEMP%`, `LocalCache` when packaged, and WebView2's crash-report folder when it lies outside the web folder. Each is checked as written and as resolved. A drive letter counts only from an exact `X:\` mount name;
   - when one of them lies off the system volume, the system volume must read on or off: a key in the clear there unlocks the rest;
   - the profile's AppData volumes decide only whether the credential record may hold the snapshot;
   - the paging file, hibernation file and crash-dump volumes are reported, never gating.
3. **When the gate reads** (§2):
   - at every start, before any member data is downloaded or written. The mode waits for fveapi (at most 2 s), and for the shell at most 250 ms more;
   - in a Disk process, before every write of member data: the snapshot in the credential record, a member's picture, and every answer the page's copy may store. Each write needs a full confirming reading (fveapi's, and the shell's answer or its 5 s limit) no older than 60 s.

   A reading that refuses sets `changed`: from then on no new member data from the server reaches the disk, and the next start condemns the folder. A reading that fails holds only the write it guards.
4. **Memory-only mode** (§3):
   - a fresh WebView2 folder, in InPrivate mode, at each start. A start is blocked if InPrivate, the crash-report folder or WebView2's overrides cannot be confirmed;
   - the copy in PGlite's memory file system, opened from an empty-schema image;
   - members' pictures in the shell's memory;
   - no snapshot in the credential record;
   - crash reports kept on the PC, and deleted every 60 s and within 2 minutes of a crash;
   - the route pattern in memory.

   On every PC, the web view's Save As and Print are off.
5. **No field is withheld** from a memory-only PC. Memory-only is the protection (§4). This and WebView2's storage are the two questions ADR 0022 gave the owner. They are asked as P8-M, with these answers recommended, and built meanwhile (§8).
6. **The member sees one line that cannot be dismissed**, saying why the data is kept in memory. A panel behind it says, for the reason found, what an administrator can do, and when a PC simply cannot encrypt its drive. Nothing tells a member to weaken security (§5).
7. **Cost** (§6):
   - a Memory start's target is ≤ 10 s median and ≤ 15 s p95 at 10 Mbit/s, with the check and the full sync; 8ac may lower it;
   - memory is measured after an hour of use, against 400 MB;
   - egress is ADR 0022's 7.5–12 MB a day per memory-only PC, plus members' pictures. With pictures counted, N is about 2–3, not about 4;
   - a survey before phase 18 predicts the count, and members install one at a time;
   - phase 9 counts full syncs, and Memory starts by reason.
8. **The runner is a memory-only PC** (§7). Phase 8 tests the copy on disk on a BitLocker-encrypted VHDX mounted at the app's folder (the disk pass). Memory mode is tested by N15, LM23–LM28 and a calibration run that must fail on each store.
9. **Owner** (§8): P8-M, ADR 0022's two questions with recommended answers; a survey of members' PCs before phase 18; and, optionally, approval of the windows-11-arm by-hand job. Otherwise only §8.3's triggers.

---

## 1. The readers and the confirm rule

### 1.1 The evidence

**The shell property `System.Volume.BitLockerProtection`** (d4-encryption-verification.md §2, §7.7, §7.8):
- **Elevated (the administrator at High integrity):** exactly 1 for on, on (unlocked), on (used space only) and on (resumed). Every other state read another value:
  - 2: off;
  - 3: encryption paused, encrypting;
  - 4: decryption paused, decrypting;
  - 5: suspended, and clear key with no protector;
  - 6: locked.

  The readings were live, not cached. [Tested on Windows (probe)]
- **Unelevated:** a standard user (CreateProcessWithLogonW, Medium integrity) and an administrator's UAC-filtered token (Medium integrity, Administrators deny-only) both got `VT_EMPTY`, with HRESULT 0x000401A0, in every state. Shell.Application gave 0. [Tested on Windows (probe)]
- **Reports of values for unelevated readers:**
  - Windows 11 Pro or Enterprise, build 26100: 1;
  - windows_exporter on 26300: values for a normal user.

  A standard user on IoT Enterprise LTSC 26100.3194 got `VT_EMPTY` (d4-encryption-verification.md §2.4). No Windows 10 or 11 client was tested here.

**fveapi's `FveGetStatusW`.** It is undocumented. It takes `FVE_STATUS` version 1, 32 bytes, and the path `\\.\C:` (d4-encryption-verification.md §6.5; layout at :713–724).
- Both unelevated readers got full, correct readings of all 13 states, identical to the administrator's (§7.8). [Tested on Windows (probe)]

  | State | Flags | Converted (run 1) |
  |---|---|---|
  | off | 0x00000004; C: 0x00004004 | 0% |
  | encryption paused | 0x002001A1 | 3.1–3.5% |
  | encrypting | 0x00202121 | 3.5–3.7% |
  | on, on (unlocked) | 0x00201109 | 100% |
  | on (used space only), on (resumed) | 0x01201109 | not printed |
  | locked | 0x00201909 | not printed |
  | decryption paused | 0x00200191 | not printed |
  | decrypting | 0x00202111 | not printed |
  | suspended | 0x00200509; 0x01200509 | 100% |
  | clear key, no protector | 0x00000409; 0x01000409 | 100% |

- windows_exporter's Windows 11 26300 readings (§4):
  - on 0x00041109;
  - OS volume with TPM 0x00045309;
  - encrypting 0x00042121;
  - paused 0x000401A1;
  - suspended 0x00040509;
  - decrypting 0x00042111;
  - decryption paused 0x00040191;
  - locked 0x00041909.
- WMI, `manage-bde` and `Get-BitLockerVolume` refuse both unelevated readers (§7.8). [Tested on Windows (probe)]

### 1.2 The choices, and the share of PCs each leaves memory-only

| Choice | Confirms for the app on the tested Windows? | PCs left memory-only |
|---|---|---|
| A. The shell property alone (d4-encryption-verification.md §6.2) | Never: unelevated readers get `VT_EMPTY` | Every PC on the evidence. Where client Windows gives values, the PCs not fully protected; unknown, because no client was tested |
| B. A, plus fveapi as a veto only (§6.5) | Never, as A | As A |
| C. **fveapi confirms; the shell vetoes where it has a value** | Yes, for exactly the four fully-on states | Only PCs whose gate volumes are not fully protected, plus any PC where fveapi gives no reading. The share is unknown until each PC reports (§7.6) |
| D. Both must confirm | Never, as A | As A |

**Under C, the share may still be large.** These groups read "not confirmed", correctly:
- device encryption with only local accounts, which keeps a clear key (it "remains unprotected even though the data is encrypted", d4-encryption-verification.md §1, §4);
- self-built desktops that do not qualify for device encryption (register D4, consequences);
- Windows Home without device encryption, which has no BitLocker.

How many of the 11 PCs that covers is unknown until each PC reports (§6.5).

### 1.3 Choice: C, with fveapi under strict checks

**Why fveapi may confirm, though it is undocumented:**
- **The owner's question has only this answer.** A, B and D never confirm on the tested Windows. Every PC would run memory-only: 11 PCs, against ADR 0022's bound of about 4 (about 2–3 with members' pictures, §6.5). That is ADR 0021:57's "not reliable" branch.
- **The evidence covers the cases that matter.** Every BitLocker state read correctly for both unelevated readers, in two runs. That includes the four "weak" states the research named as decisive (d4-encryption-verification.md §1).
- **A wrong "confirmed" needs Windows to change fveapi's structure or the meaning of its flags.** Each guard catches part of that:
  - the structure checks (§1.5) turn a changed structure into no reading;
  - the module's path and the drive letter are checked (§1.5): a planted DLL or a redefined letter gives no reading, never a false one;
  - the predicate requires four bits, refuses eight, and refuses the two low bits never seen;
  - the shell property, where it has a value, must agree;
  - the by-hand probe is re-run when the runner image's Windows changes, and before release (§7.5);
  - each PC reports its reading at install (§7.6).
- **Every other failure costs only speed.** A missing DLL or export, an error, a timeout or an unknown pattern lands on "not confirmed". Across the fleet it would make every PC memory-only, at ADR 0022's highest egress: phase 9's daily count shows it as Memory starts with reason `unknown`, and it goes to the owner at once (§6.4, §8.3).

**Rejected:**
- **A, B and D:** they never confirm for the app (above).
- **The shell confirming alone, when fveapi gives no reading.** A failing fveapi is itself a sign that Windows changed, and that is the moment to trust nothing. Keeping one witness also keeps one predicate to test.
- **An allowlist of exact flag values.** The bits that vary are harmless:
  - 0x200000 on 26100;
  - 0x40000 on 26300;
  - 0x4000 on an OS volume with a TPM;
  - 0x01000000 with used space only.

  An allowlist would turn protected PCs memory-only, and turn each new harmless bit into slow starts. The predicate's one exception is the two low bits never seen, 0x2 and 0x8000, which refuse: a new state would most likely show there (§1.4).
- **A helper process.** Unelevated, it reads what the app reads. Elevated, it needs a service or a scheduled task: an administrator at install, a privileged surface, and no simple route through MSIX.
- **A privileged service or task, to use WMI or `manage-bde`:** the same, plus a SYSTEM component for an app of 11 members.
- **WMI and `manage-bde` unelevated:** refused (§1.1).

### 1.4 The rule

For each gate volume (§2.1):

| fveapi | The shell property | The volume |
|---|---|---|
| A reading that passes §1.5 and the predicate confirms | `VT_I4` 1 | confirmed |
| As above | No opinion: `VT_EMPTY` (with any success HRESULT, 0x000401A0 included), a failing HRESULT, a wrong property key, its time limit, or no drive letter | confirmed |
| As above | `VT_I4` with any other value, or any other non-empty VARTYPE | **not confirmed** (reason `unknown`; logged `shellVeto`) |
| A reading the predicate refuses | Anything | **not confirmed** (reason from §1.6; a shell value of 1 is logged `shellDisagrees`) |
| No reading (§1.7) | Anything | **not confirmed** (reason `unknown`) |

**The gate confirms** only if:
- the list of gate volumes is not empty;
- every path resolved, as written and as resolved;
- every volume is confirmed;
- the system volume, when a gate volume lies elsewhere, classifies as on or `off` (§2.1).

**A full reading** holds fveapi's answer and the shell's: a value, an error, or its 5 s limit. The start may set the mode before the shell answers (§1.9). A write of member data always needs a full reading (§2.4), so the shell's veto comes before the first write.

**The predicate:**
- `REQUIRED = 0x1109`:
  - 0x1, a BitLocker volume;
  - 0x8, fully encrypted;
  - 0x1000, protection on;
  - 0x100, inferred as "has a key protector": it is set in every on, suspended and converting reading, and absent only with a clear key and no protector (0x409).
- `REFUSED = 0x2CF4`:
  - 0x4, off;
  - 0x10, decrypting;
  - 0x20, encrypting;
  - 0x40 and 0x80, paused;
  - 0x400, a clear key;
  - 0x800, locked;
  - 0x2000, inferred as "conversion in progress": it is set in encrypting and decrypting.
- `UNSEEN_LOW = 0x8002`: 0x2 and 0x8000, the only bits below 0x10000 that are neither required, refused nor seen. Every state bit seen so far lies below 0x10000, so a new state would most likely show there.
- **It confirms** iff `flags & REQUIRED == REQUIRED && flags & (REFUSED | UNSEEN_LOW) == 0`.
  - 0x200 and 0x4000 are seen and harmless: 0x4000 marks an OS volume with a TPM.
  - Bits at 0x10000 and above are ignored for the decision, and logged in hex. They vary between Windows builds: 0x40000 on 26300, 0x200000 on 26100, 0x01000000 with used space only.
  - A new low bit joins the harmless set only after `gate_probe` shows which state it marks.
- **It is stricter than d4-encryption-verification.md §6.5's**, which required 0x1009 and refused 0x0CF4.
- **Checked today by a script:**
  - all 21 readings of §1.1 classify correctly. The four fully-on states and windows_exporter's two "on" readings confirm; all others are refused, each with the right reason;
  - for every pattern of the 16 low bits, with no high bit or with each of 0x10000, 0x40000, 0x200000, 0x01000000 and 0x80000000 (393,216 patterns), §1.6's classes agree with the predicate;
  - from 0x00201109, removing a required bit, or adding a refused bit, 0x2 or 0x8000, refuses; adding 0x200, 0x4000 or any of those high bits still confirms.

  8aa's tests make all three permanent (§7.2). [Checked today]

### 1.5 fveapi: loading, the call, the structure checks

**Loading:**
- **First thing in `main`,** before any thread starts: `SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32 | LOAD_LIBRARY_SEARCH_APPLICATION_DIR)`. No DLL of the process is then looked for in the working folder or on `PATH`. 8aa's stub run shows that nothing in the app needed them.
- **At the start's reading,** before the shell reader's thread starts: `LoadLibraryExW("fveapi.dll", None, LOAD_LIBRARY_SEARCH_SYSTEM32)`.
- **The module's path is checked:** `GetModuleFileNameW(handle)` must equal `GetSystemDirectoryW()` followed by `\fveapi.dll`, ignoring case. Otherwise there is no reading.
  - Windows returns a module of the same name that is already loaded, "no matter which folder it was loaded from" (Microsoft Learn, "Dynamic-link library search order", updated 2025-04-15, as the security review read it). Loading before the shell's thread, which loads shell modules, and the check close that.
- Then `GetProcAddress("FveGetStatusW")`, typed `unsafe extern "system" fn(*const u16, *mut u8) -> i32`.
- **Never by plain name.** The per-user install folder is writable by the user, and the working folder is whatever launched the app. A planted `fveapi.dll` there must never load (`fve_dll_from_system32_only`, §7.3; `module_path_rules`, §7.2).
- The module stays loaded for the life of the process.

**The call:**
- **The volume's name.** If `fve_guid_path` (§7.3) shows that `\\?\Volume{GUID}`, with no trailing backslash, reads as `\\.\X:` does, every reading uses the GUID form, and the letter serves only the shell. Otherwise:
  - **with a drive letter** (§2.1's rule): `\\.\X:`, UTF-16, NUL-terminated. A bare `C:` fails with `E_ACCESSDENIED` (d4-encryption-verification.md §6.5);
  - **without a letter:** the GUID form. If it fails, the volume is not confirmed.
- **The letter must name the volume read.** Just before and just after each reading, `GetVolumeNameForVolumeMountPointW("X:\")` must return the GUID being checked. Otherwise there is no reading. A logon session can redefine its own drive letters (`DefineDosDevice`, recalled), while the volume list gives the mount manager's.
  - **As built (RV-G2-A1): the GUID name is bound as the letter is.** In the GUID form, the name fveapi is given must open the volume read, just before and just after the call: `GetVolumeNameForVolumeMountPointW` on the name, and the mount manager's volume of what its root opens (`GetFinalPathNameByHandleW` with `VOLUME_NAME_GUID`), which must agree where both answer (`FveCall::volume_named`). Otherwise there is no reading (`name`): a logon session can define its own `Volume{GUID}` names (`DefineDosDevice`) as it can redefine its letters. Tests: `guid_name_rules` and `guid_name_redefined_through_the_reading`; on Windows, `fve_guid_name_defined_in_session` (`tests/protection_name_windows.rs`, in the Windows job). ADR 0032 says the same.

**The buffer:** 4,096 bytes, 8-byte aligned, so a newer Windows that writes a longer structure cannot overrun it. Before the call:
- bytes 0–3 = 32, the structure's size;
- bytes 4–7 = 1, version 1;
- the flags (bytes 8–11) = 0xFFFFFFFF, a sentinel;
- `ConvertedPercent` (an f64 at byte 16) = NaN;
- bytes 32–4095 = 0xA5.

**A reading is accepted only if all of these hold:**
1. the HRESULT is exactly `S_OK` (0). `S_FALSE` and every other success code are refused;
2. bytes 0–7 still read 32 and 1;
3. bytes 32–4095 are all still 0xA5;
4. the flags are not the sentinel;
5. `ConvertedPercent` is finite, from 0 to 100;
6. if 0x8 (fully encrypted) is set, `ConvertedPercent` is within 0.5 of 100.

**Two checks wait for `gate_probe`** (§7.5):
- **Check 6** stays only if `gate_probe` reads 100 for all four on-states. Run 1 read 100 for on, suspended and clear key, but did not print used space only. If any on-state reads otherwise, check 6 is dropped, and the record says so.
- **Check 2** stays only if `gate_probe` shows that the call leaves the header as given. If the call rewrites it, the check becomes "the header reads a size of at least 32 and version 1", and the record says so.

Either way, a wrong check costs only speed, never protection.

### 1.6 The reasons

The class comes from the flags of the first volume that is not confirmed, in list order (§2.1), and then from the system volume. The first matching line wins:

| # | Flags | Class |
|---|---|---|
| 1 | 0x1 clear, or 0x4 set | `off` |
| 2 | 0x800 | `locked` |
| 3 | 0x10 | `decrypting`, the paused form included |
| 4 | Any of 0x20, 0x40, 0x80, 0x2000 | `converting`: encrypting, or paused |
| 5 | 0x400 with 0x100 | `suspended` |
| 6 | 0x400 without 0x100 | `clearKey`: device encryption waiting for activation (d4-encryption-verification.md §4) |
| 7 | 0x2 or 0x8000 | `unknown`: a bit never seen |
| 8 | All of REQUIRED (and so nothing above) | on: confirms |
| 9 | Anything else | `unknown` |

The class `unknown` also covers:
- no reading;
- a shell veto;
- an unresolved path, a share or an empty list.

When the system volume refuses (§2.1), the reason is its class and the drive is its letter.

Lines 1–7 cover every refused bit and both unseen low bits, so line 8 is exactly the predicate (checked today, §1.4).

### 1.7 What gives no fveapi reading (and so "not confirmed")

- The DLL does not load from System32, its module's path is not System32's, or it has no `FveGetStatusW`.
- Any HRESULT but `S_OK`.
- Any failed structure check (§1.5).
- A drive letter that names another volume, just before or just after the call (§1.5).
- No answer within the time limit (§1.9).
- A volume name that cannot be built.
- A panic inside the reader. It is caught on the reader's thread (`catch_unwind`), and the thread is abandoned.

### 1.8 The shell reader

- **One STA thread** (`CoInitializeEx(COINIT_APARTMENTTHREADED)`), as d4-encryption-verification.md §6.2 and §6.7 sketch it.
- **The key:** `PSGetPropertyKeyFromName("System.Volume.BitLockerProtection")`. It must give `{2d15a9a1-a556-4189-91ad-027458f11a07}` PID 1717; any other key means no opinion.
- **Each reading:** a new `SHCreateItemFromParsingName("X:\")`, with the trailing backslash (§6.3: `C:` without it parses as the current folder), then `IShellItem2::GetProperty`. No item is cached.
- **Letters only,** as §2.1's rule gives them, and checked as §1.5 checks them. A volume without a letter gets no opinion.
- It runs on its own thread, started after fveapi is loaded (§1.9), with the limits §1.9 gives.

**Why keep a veto the tested Windows never feeds.** On client Windows, where the property may give values, it is Microsoft's own reading of the volume's state. It is the one check of our flag predicate that does not depend on our reading of the flags.

### 1.9 Threads and time limits

**At start:**
- setup loads `fveapi.dll` and checks its path (§1.5), then starts each reader on a thread of its own (§2.4);
- **the mode waits for fveapi, at most 2 s,** then for the shell at most 250 ms more:
  - if fveapi has not answered by then: not confirmed, and the start is Memory;
  - if the shell has not answered: no opinion, for the mode;
- **the shell's later answer still counts** if it comes within its 5 s limit: it completes the start's reading. A veto then sets `changed` before any member data is written, because every such write needs a full reading (§1.4, §2.4);
- a thread past its limit is abandoned: its result is dropped, and it never blocks the process's exit.

**Later readings** (before writes; when the account menu's panel opens):
- a 5 s limit for each reader, off the main thread;
- a request made while a reading runs joins it.

**The 2 s limit sits inside the frame's time.** InPrivate and the environment are fixed when the window is built, so the window waits for the mode.
- A typical reading is tens of milliseconds: windows_exporter's whole scrape took about 36 ms (d4-encryption-verification.md §6.3).
- 8w measures the gate inside the frame's target (≤ 1 s median, `PERFORMANCE.md:129` at 52b0473). The 250 ms bounds the shell's share, so the frame never waits for a reader that can only veto.
- The runner cannot time the shell where it gives values: every unelevated reader there gets `VT_EMPTY`. Phase 18's install check logs the shell reader's time on members' PCs (counts only).

### 1.10 Logs

**The log carries:**
- the mode and the reason;
- the number of volumes, and how many confirmed;
- for each volume: its letter or "none", the flags in hex, the shell's VARTYPE and value;
- the milliseconds each reader took;
- booleans: the module's path checked; each `WEBVIEW2_*` variable found and removed; each WebView2 policy found; InPrivate; the crash-report folder inside the web folder;
- counts: writes held for want of a reading; Save As, Print and context-menu items stopped.

**It never carries** a path beyond a drive letter, or a volume GUID: a GUID identifies the machine.

---

## 2. Volumes and timing

### 2.1 The gate volumes

**Each path is checked as written and as resolved**, and the volumes are deduplicated by volume GUID:
- **As written:** `GetVolumePathNameW(path)`, which follows mount points, then `GetVolumeNameForVolumeMountPointW`.
- **As resolved:** `GetFinalPathNameByHandleW(VOLUME_NAME_GUID)`, on a handle opened with `FILE_FLAG_BACKUP_SEMANTICS` (d4-encryption-verification.md §5, §6.2).
  - A folder that does not exist is created first: resolution needs an existing folder.
- **Letters.** `GetVolumePathNamesForVolumeNameW` lists every mount name of a volume, mounted folders included. Only an entry of exactly the form `X:\` is a drive letter.
  - The disk pass's VHDX, for example, lists both `E:\` and `C:\Users\…\app.uniiverse.desktop\`. Taking a letter from the folder entry would read C:, the wrong volume.
  - A volume with no such entry is read through `\\?\Volume{GUID}` (§1.5), and gets no shell opinion.

**The list, in order** (the first volume not confirmed gives the reason):
1. **the app's folder,** `%LOCALAPPDATA%\app.uniiverse.desktop`:
   - the identifier is `tauri.conf.json:5`;
   - `window.rs:42` reads `app_local_data_dir`;
   - on Windows, `app_cache_dir` (`lib.rs:55`) is the same folder;
2. `<app>\webview`;
3. `<app>\image-cache`;
4. **`%TEMP%`** (`std::env::temp_dir()`): the app, WebView2 and crash reporters write there (d4-encryption-verification.md §5);
5. **when packaged:** `%LOCALAPPDATA%\Packages\<family name>\LocalCache`. "Packaged" means `GetCurrentPackageFamilyName` succeeds (d4-encryption-verification.md §5, and its §9 item 8);
6. **the web folder the start chooses,** `<app>\webview\<id>`. It is resolved again after `plan_start` (§3.1), just before the window is built.
   - In Disk mode, if it lies on a volume that is not confirmed, the start plans again in Memory mode: a fresh folder, and a sweep;
7. **WebView2's crash-report folder,** in Disk mode, when `FailureReportFolderPath` lies outside the web folder (§3.4). It is known only once the environment exists. If its volume is not confirmed, the start is blocked.

**The system volume, when a gate volume lies elsewhere.** The volume of `GetSystemDirectoryW` is read in the same reading. It must classify as on or `off` (§1.6). Any other class refuses, with that class as the reason and the system letter as the drive:
- a fixed data volume that unlocks automatically keeps its key on the system volume (recalled). With the system volume's key in the clear (0x400: `suspended` or `clearKey`), or with parts of it still plaintext (`converting`, `decrypting`), anyone who reads it can unlock the rest;
- `off` passes: Windows keeps no auto-unlock key on a system volume without BitLocker (recalled), and the runner's C: (0x00004004) must pass for the disk pass;
- no reading refuses, as `unknown`.

**The profile's volumes,** those of `%LOCALAPPDATA%` and `%APPDATA%`, are read in the same reading. They do not gate; they feed `keep_snapshot` (§2.2).

**Not confirmed, whatever the readers say:**
- a UNC path, or a drive of type `DRIVE_REMOTE`;
- a path that does not resolve (a `subst` drive fails here, the safe side);
- an empty list.

**A junction from C: to an encrypted X: reads "not confirmed".** The path as written lies on C:. That is correct, and costs only speed. The disk pass uses a mounted folder for this reason (§7.4).

**Not checked** (d4-encryption-verification.md §5):
- shadow-copy storage placed on another volume;
- data an administrator copies elsewhere;
- links a user or an administrator places inside the app's folders after the start. Scanning every folder at each start would cost too much; only the person or an administrator can make such a link.

### 2.2 The profile's volumes: a condition on the snapshot, not a gate

**The credential record lives in Windows Credential Manager** (`secure.rs:1-3`).
- Its files are under the profile's AppData: `%LOCALAPPDATA%\Microsoft\Credentials` for local entries, and `%APPDATA%` for roaming ones. [Recalled]
- DPAPI protects them only as strongly as the Windows password.
- **The record's snapshot is the whole `Session`** (`src/server/auth/permissions.ts:6-34`): the member's user id, role, label, player id, username, rights and flags. That is member data under ADR 0021:48.

**The rule (`keep_snapshot`):** the record keeps a snapshot only when all of these hold:
- the process is in Disk mode, and not `blocked`;
- `changed` is false;
- a full reading no older than 60 s confirms the volumes of `%LOCALAPPDATA%` and `%APPDATA%`. A staler one is renewed first, up to 5 s.

It is evaluated in every `fit` and every `update_if` (`desktop-session.md:399`). So after `changed`, a refresh's 200, a sign-in and an update each store `snapshot: null`. A reading that fails stores `null` that time only. Without a snapshot the record holds `snapshot: null` (`desktop-session.md:363`), and the snapshot stays in the shell's memory.

**Why it is not a gate:**
- On a member's PC, the profile and the app's folder share a volume, so the rule changes nothing there.
- On the runner's disk pass, the app's folder is on the VHDX and the profile is on C:. Gating on the profile would make the disk pass impossible.
- So in the disk pass the record has no snapshot. The page's start rows 10–14 (PLAN-phase8 K1) then wait for the check, as ADR 0022 has them anyway.

### 2.3 Residual places: read and reported, never gating

The registry names below are recalled; the probe printed the first three rows' values on the runner (d4-encryption-verification.md §5).

| Kind | Where it is read |
|---|---|
| `pagingFile` | `HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Memory Management`: `ExistingPageFiles`, then `PagingFiles` |
| `hibernation` | `HKLM\SYSTEM\CurrentControlSet\Control\Power`, `HibernateEnabled`; and the system drive's `hiberfil.sys` |
| `crashDump` | `HKLM\SYSTEM\CurrentControlSet\Control\CrashControl`: `CrashDumpEnabled`, `DumpFile`, `MinidumpDir`, `DedicatedDumpFile` |
| `crashDump` | Where `HKLM\SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps` exists: its `DumpFolder`, and the same value in its subkeys for the app's executable and for `msedgewebview2.exe`, which override it. With no `DumpFolder`, `%LOCALAPPDATA%\CrashDumps` (Microsoft's "Collecting User-Mode Dumps", recalled) |

- Each place's volume is read with the same readers.
  - A place on a volume that is not confirmed is reported as `{kind, drive}`.
  - A value that cannot be read is reported as `{kind, drive: null}`.
- **Why they do not gate:**
  - Memory mode does not help here: it puts more of the copy into pageable memory.
  - A Disk process's memory can be paged too.
  - Gating on them would only make more PCs memory-only, with more exposure, not less.
- **The runner shows the case:** page file on D:, dump file `C:\Windows\MEMORY.DMP`, no hibernation file (d4-encryption-verification.md §7.8).

### 2.4 When the gate reads

**At every start**, in `window::setup`:
1. **the instance lock** (`window.rs:40-56`);
2. **the reading starts:** `fveapi.dll` loaded and checked, then both readers' threads, beside `Sessions::load(now)` (desktop-session; 8o);
3. **the mode:** **Disk** if confirmed, otherwise **Memory**. It waits as §1.9 says;
4. **only then the early check** (K6). The server's answer carries the session snapshot, so it arrives in a process whose mode is already set. That is the owner's "before sensitive information is downloaded";
5. **`plan_start` with the mode** (§3.1). The chosen folder is resolved again (§2.1, item 6);
6. **WebView2's overrides are read, and the environment is made** (§3.2). Its crash-report folder is judged before the window (§3.4);
7. **the window** (the builder is at `window.rs:74-93`), then, in Memory, the InPrivate check (§3.2).

Nothing before step 3 writes member data that is not already on the disk:
- the instance lock and `window-state.json` hold no member data;
- `Sessions::load` writes only the ended state, which "holds no snapshot, no facts and no member text" (`desktop-session.md:345`), or deletes.

**In a Disk process, the gate reads before each write of member data.** Each write needs a full confirming reading (§1.4) no older than 60 s; a staler one is renewed first, up to 5 s:
- **the credential record's snapshot,** in `fit` and `update_if` (§2.2);
- **a member's picture written to disk** (§3.6);
- **every answer the page may store in its copy.** The shell marks each relayed answer (§2.5). From phase 9 that covers pulls, snapshot and refill pages, and on-demand and cross-game answers.

There is no timer, no resume detector and no focus trigger. While nothing is written, a change of protection puts nothing new on the disk, and the next write reads first. Pulls run every 3 minutes while a window is visible (ADR 0022:184), and none run while it is minimised (`PERFORMANCE.md:141`).

**The account menu's panel** reads when it opens, in either mode, for its text only (§5.2). **Memory never switches to Disk within a process.**

### 2.5 A change mid-session (Disk, then not confirmed)

**A reading that refuses** (a state that is not fully on, or a shell veto) **sets `changed`:**
- `changed` becomes true in `session_status`, and the reason and the drive are updated;
- members' pictures go to the memory partition at once (§3.6). The pictures already on disk stay until the next start;
- the record's snapshot is stripped (`update_if` with `snapshot: null`), and `keep_snapshot` fails from then on (§2.2);
- every relayed answer is marked `disk: false`, and phase 9's copy-only routes (pulls, snapshot pages and refill pages) are refused with the kind `protectionChanged`;
- the page learns it from that kind, and from the status through 8v's checks (on focus, and every 60 s while visible). It shows the mid-session line for the reason (§5.4).

**A reading that fails** (an error, a time limit, a failed check: no reading) **does not set `changed`.** It holds only the write it guards:
- the picture goes to the memory partition;
- the snapshot is stored as `null` that time;
- the answer is marked `disk: false`, and a copy-only route is refused with the kind `protectionUnread`, which the page treats as a failed pull.

The next write reads again. If no reading succeeds for 10 minutes, ADR 0022's rule locks the window, with its message "The server is answering, but this PC's copy could not be brought up to date."

**The relay's mark** (8ab builds it; phase 9 uses it):
- `server_request` (`commands.rs:94`) answers with `disk: boolean`. It is true only in a Disk process, with `changed` false, under a full confirming reading no older than 60 s when the answer arrives.
- Every relayed answer is marked, the action call's included: phase 10's on-demand reads may come through it (`catalogue-privacy.md:848`), and the shell relays any `/api/desktop/` path (`server.rs:44`).
- The copy worker writes to an on-disk copy through W1–W4 (apply, snapshot page, refill swap, on-demand answer; `catalogue-privacy.md:584-593`) only answers marked `disk`. W5 and W6 only remove data, and stay allowed. An on-demand answer that is not marked is shown from memory only.
- Once `changed` or any `protectionChanged` is seen, the copy worker refuses W1–W4 for the rest of the process.

**Not done, and why:**
- **No automatic restart.** It would lose what the member is typing. Saving it still works: it goes to the server, not the disk.
- **No early delete of the copy.** It gains little:
  - on a suspended volume, the deleted files' sectors keep their ciphertext beside a key in the clear (d4-encryption-verification.md §6.4);
  - on a volume being decrypted, the app cannot know which sectors BitLocker has already turned to plaintext;
  - the web view holds the open copy's files until the window closes.
- **The copy goes out of sight anyway.** ADR 0022's 10-minute rule hides the copy 10 minutes after the last applied pull. With the copy-only routes refused, it is hidden within 10 minutes. The lock then shows §5.4's text (phase 12's `protectionChanged` row).

**Residual (stated in the protection record).** Until the next start, such a process may still write:
- PGlite's checkpoints of rows it already had;
- the web's own items in the folder's local and session storage, as the member uses pages: recently picked champions, favourites, Card Studio's preview, an encounters list's return address (`src/components/match-history/encounters-view.tsx:191`) and the section memory (`src/components/mobile-nav.tsx:523`).
- **As built (RV-G2-C1, CR1):** a crash report of the web view, which holds page memory and so members' data. The process deletes it at once and within 2 minutes of a crash while it runs (§3.4). One left by a process that stopped sooner stays until a later start removes the folder it lies in, or, outside the web folder, until a later session finds the protection lost. Deleting is not erasing: a deleted report's contents can stay in the drive's free space until overwritten.

No new member data from the server's answers reaches the app's files on the disk after a refusing reading: every write of it needs a full confirming reading no older than 60 s, and `changed` refuses them all. Only a crash report of the web view can still put page memory there, and the process deletes it (above).

**At the next start:**
- **Still not confirmed:** Memory. `plan_start` condemns the folder: a fresh folder, then the sweep, then pictures out (§3.1). The status says `removed` (§5.3).
- **Confirmed again** (a suspension resumed at the restart, say): Disk, and the folder is kept.
  - Data written while the volume was suspended was encrypted under the same key all along. Once the clear key is gone, it is protected again (d4-encryption-verification.md §4, "Suspended").

### 2.6 An on-disk copy whose protection is gone (D4 #4's condemn path)

This is the start rule above, with nothing more. Any Memory start condemns every Disk folder through the path D4 #4 uses: a new folder, then the sweep (`local-protection.md` §3.12; PLAN-phase8 8q).
- The sweep never follows links. It retries for 2 minutes, and logs counts only (8n).
- `Images::signed_out()` (`images/mod.rs:391`) moves members' pictures to the trash, and empties it.
- The credential record loses its snapshot. The token stays: ADR 0006 keeps it in Credential Manager, and it is not member data.

**A transient failure condemns too:** for example, fveapi timing out at a busy start. The cost is one more full sync at the next Disk start, and the Disk notice shown again (the notice shows once per web folder, `local-protection.md:450`). The panel does not open by itself for such a reason (§5.3), and the log counts it. Keeping the folder on an unknown reading would need a second sweep rule, for a case that costs only speed.

---

## 3. Memory-only mode in this code base

### 3.1 The start: `plan_start` gains a `Mode`

The rows are `local-protection.md` §3.2's rows 1–10. They still decide the record's fate. In Memory, they always give a fresh folder:

| # | Disk (unchanged) | Memory |
|---|---|---|
| 1 (no lock) | no write, no sweep | the same |
| 2 (Newer) | no write, no sweep | the same: nothing deleted |
| 3, 5 (Reset) | new folder, owner null; sweep. In 5: end the record, pictures out | the same, with pictures out in 3 too |
| 4 (record unreadable) | keep the folder; sweep the others | **fresh folder, the same owner tag**; sweep (the old folder goes); pictures out |
| 6 (owner null, no record) | keep | **fresh folder**, owner null; sweep; pictures out; an `accountEnded` notice carries over |
| 7 (owner null, a record) | end the record; keep | end the record; **fresh folder**, owner null; sweep; pictures out |
| 8 (owner T, record T) | keep | **fresh folder, owner T**; sweep; pictures out |
| 9, 10 (Condemn) | new folder, owner null; sweep; pictures out | the same |

**Why a fresh folder at every Memory start:**
- InPrivate keeps the session's storage in memory (§3.3). WebView2 still writes its browser-wide files to the folder, and its crash reports (§3.4).
- A fresh folder plus the sweep removes whatever the last session left, without knowing where Crashpad puts its files. That includes a report left by a power loss before its deletion ran.

**Invariant F1** (`local-protection.md:201`) becomes:
> A folder has at most one owner in its whole life. The owner is set once: when a memory start creates the folder for the member it continues, or when a sign-in claims a fresh folder. Any other change of owner, to null included, makes a new folder.

**`State` gains `disk: bool`:**
- true once a Disk start keeps or claims the folder; false when a Memory start creates it;
- a Memory start that condemns an owned folder with `disk: true` sets `removed: true` in the status (§5.3);
- format 1 has not shipped, so `FORMAT` stays 1. `state_holds_tag_only` gains the field.

**Cost.** WebView2's first-run work for a new folder, at every Memory start. 8ac and 8w measure it.
- **A fresh folder at each Memory start stays only while it meets the targets:** §6.1's Memory start, and the frame's ≤ 1 s median (`PERFORMANCE.md:129`).
- **Otherwise the fallback:** one kept Memory folder, whose crash-report folder is emptied at each start before the window is built. That needs the crash-report path that LM24 verified.
- The protection record says which, with the figures.

### 3.2 WebView2's environment: made by the shell, on every PC

**`webview_env.rs` (new)** runs on the main thread in setup, as wry's `create_environment` does (wry-0.58.2 `src/webview2/mod.rs:332-410`).
- It calls `CreateCoreWebView2EnvironmentWithOptions(NULL, folder, options)`, and waits with `webview2_com::wait_with_pump`.
- **The browser arguments:**
  - the window configuration's `additionalBrowserArgs`, if it sets them. The WebDriver build sets wry's defaults plus `--remote-debugging-port=0` (`apps/desktop/scripts/webdriver-build.mjs:33`, :37, :53);
  - otherwise wry's defaults: `--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection` plus `--autoplay-policy=no-user-gesture-required`. Autoplay is on by default (wry `src/lib.rs:882`; the default string is built at `src/webview2/mod.rs:343-350`, and equals `WRY_DEFAULT_ARGS`, `webdriver-build.mjs:33`);
  - a window with a proxy and no arguments of its own is refused, as `webdriver-build.mjs:42, :49-50` refuses it: wry adds the proxy to its default arguments.
- **The other options:**
  - browser extensions off;
  - the language from `GetUserDefaultUILanguage` and `LCIDToLocaleName`;
  - the default scroll bar style;
  - **`set_is_custom_crash_reporting_enabled(true)`** (webview2-com-0.39.1 `options.rs:217`).

**WebView2's overrides** (WebView2 Globals, Microsoft Learn, updated 2026-11-22, as the security review read it). Extra browser arguments from a variable or a policy could make Chromium write page content to the disk: `--enable-logging` writes a log with console messages into the web folder, and `--log-net-log` a request log to any path (recalled).
- **The variables** `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`, `WEBVIEW2_BROWSER_EXECUTABLE_FOLDER`, `WEBVIEW2_RELEASE_CHANNELS` and `WEBVIEW2_CHANNEL_SEARCH_KIND` are removed from the process's environment at the top of `main`, before any thread starts. Each is logged as a boolean.
  - On the tested runtime, WebView2 already ignores the first when the app passes arguments of its own, and wry always does (`webdriver-build.mjs:6-8`: Desktop run 48445835574, WebView2 158). Removing it guards against a runtime that appends it.
  - The WebDriver build is unaffected: it carries `--remote-debugging-port=0` in its own configuration (`webdriver-build.mjs:37`) for that reason.
  - `WEBVIEW2_USER_DATA_FOLDER` is not removed: 8o's folder check reads it, and blocks (`Elsewhere`; LM19).
- **The policies** `AdditionalBrowserArguments` and `BrowserExecutableFolder` are read before the environment is made: under `HKLM`, then `HKCU`, `Software\Policies\Microsoft\Edge\WebView2\<policy>`, with the value names the executable's file name, the AUMID when packaged, and `*`.
  - **In Memory,** any value blocks the start (`blocked: protection`).
  - **In Disk,** a `BrowserExecutableFolder` value blocks it, and so do arguments other than the proxy switches `--proxy-server`, `--proxy-bypass-list`, `--proxy-pac-url` and `--no-proxy-server`.
  - `HKCU` is writable by the user, so a stray policy there is enough to matter.
  - `ReleaseChannels` and `ChannelSearchKind` are logged, and do not block: they choose a WebView2 channel, not where it writes.

**The builder** (`window.rs:74-93`):
- `.with_environment(env)` (tauri-2.13.0 `webview_window.rs:1476`). wry then skips its own environment (`src/webview2/mod.rs:145`), so it no longer applies the window's `additionalBrowserArgs` or `data_directory` itself;
- `.incognito(mode == Memory)` (`webview_window.rs:1119`);
- `.data_directory(folder)` stays, as Tauri's web-context key (tauri-runtime-wry `src/lib.rs:5011`). The environment carries the same folder;
- `WEBVIEW2_USER_DATA_FOLDER` still overrides the folder, and 8o's folder check still reads `Elsewhere` (LM19).

**On every PC, Save As and Print are off** (§3.10), through `with_webview`:
- **Keys.** An `AcceleratorKeyPressed` handler on the controller (webview2-com-sys `bindings.rs:9230`) takes the browser's action away from Ctrl+P, Ctrl+Shift+P, Ctrl+S and Ctrl+Shift+S: `IsBrowserAcceleratorKeyEnabled` false (`ICoreWebView2AcceleratorKeyPressedEventArgs2`, `bindings.rs:3454`), or `Handled` where that is missing.
  - wry installs no such handler of its own. Every other key keeps its browser action: find, zoom, copy and paste.
  - `.browser_accelerator_keys(false)` is not used: it would take those too.
- **The context menu.** A `ContextMenuRequested` handler (`ICoreWebView2_11`, `bindings.rs:39950`) keeps only these items, by name: cut, copy, paste, paste as plain text, select all, undo and redo. Save As, Print, saving an image, link or media, web capture and share are removed. Where `ICoreWebView2_11` is missing, default context menus are turned off (`SetAreDefaultContextMenusEnabled(FALSE)`, `bindings.rs:35427`).
  - **As built (RV-G2-B1):** the spelling suggestions this list once kept go too. WebView2 names them and Add to dictionary alike (`spellCheck`), and Add to dictionary writes the word to the profile's custom dictionary and to Windows' own (`%APPDATA%\Microsoft\Spelling`), outside every folder the app sweeps. An item is kept only as a command, so a submenu, check box, radio item or separator goes whatever its name. LM23 opens the menu over a misspelled word, and fails on any item the shell does not keep.
- **Save As itself.** A `SaveAsUIShowing` handler (`ICoreWebView2_25`, `bindings.rs:42404`) sets `Cancel` every time. Its event "is raised when save as is triggered, programmatically or manually" (Microsoft Learn, updated 2026-11-22, as the security review read it).
- Each stopped attempt is counted in the log.
- wry's defaults leave all three open: `browser_accelerator_keys` and `default_context_menus` default to true (wry-0.58.2 `src/lib.rs:1777-1778`, applied at `src/webview2/mod.rs:683`), and Tauri never changes the second (checked today).

**After `build()`:**
- **Memory: the InPrivate check.**
  - `ICoreWebView2_13::Profile()`, then `ICoreWebView2Profile::IsInPrivateModeEnabled`, must read true (webview2-com-sys `bindings.rs:40291`, :31515).
  - wry silently skips InPrivate when the environment lacks `ICoreWebView2Environment10` (`src/webview2/mod.rs:440`, the plain controller at :466).
  - If the check fails, reads false, or gives no result within 5 s, `Shell.protection` is `blocked`:
    - `session_status` answers `{state: "blocked", reason: "protection"}` for a live or ended record;
    - `sign_in` answers kind `protection` and sends nothing, as `dataFolder` does (8o).
  - `session_status` and `sign_in` wait for the check's result, up to 5 s, as they wait for 8o's folder check. It fails closed.
- **Every PC:** 8o's folder check. The crash-report folder was judged before the window (§3.4).

**Why on every PC, not only on memory-only ones.**
- Custom crash reporting keeps WebView2's crash reports on the PC. "When `IsCustomCrashReportingEnabled` is set to `TRUE`, Windows won't send crash data to Microsoft endpoint"; the default, `FALSE`, "will respect OS consent" (ICoreWebView2EnvironmentOptions3, updated 2026-11-22). [Documented]
- That keeps the Riot note true on every PC: "WebView2's crash reports, which may hold page content, stay on each PC" (`/home/user/uniiverse-riot/docs/RIOT_COMPLIANCE.md:47`, c005814).
- It also settles the register's "Crash reports" consequence. "Tauri 2.13 has no setting" holds for Tauri's own settings, but the environment the app makes carries one.
- The overrides and Save As matter on every PC: a policy applies in both modes, and Save As can write to any drive.

### 3.3 What InPrivate keeps, and where

- **Documented:** `IsInPrivateModeEnabled` turns InPrivate mode on or off (ICoreWebView2ControllerOptions, updated 2026-11-22). No WebView2 page read today says where InPrivate keeps its data: not the multi-profile page (updated 2025-11-26), and not "Manage user data folders" (updated 2026-09-02).
- **Recalled (Chromium's off-the-record profile):** these live in memory and die with the browser process:
  - local storage, session storage, IndexedDB, Cache Storage and the HTTP cache;
  - cookies, the origin-private file system and service worker registrations;
  - blob storage, which does not spill to disk.
- **Measured once:** in a throwaway Chromium context, the origin-private file system lived in memory (`docs/2.0/PERFORMANCE.md:31` at 52b0473; :32 at c62be2b).
- **Browser-wide files are still written to the folder:** `Local State`, GPU and shader caches, Crashpad. They hold no page content, except crash reports (§3.4).
- **So the design does not rest on recall alone:**
  - **LM23** (§7.4) writes markers through the page's copy, local storage, session storage, IndexedDB and Cache Storage. During a Memory session and after exit, it scans:
    - every file of the app's folder, `%APPDATA%\<identifier>`, the `%TEMP%` files newer than the run, and Downloads;
    - `%LOCALAPPDATA%\CrashDumps`, the WER queues (`%LOCALAPPDATA%\Microsoft\Windows\WER` and `%ProgramData%\Microsoft\Windows\WER`), `%SystemRoot%\Temp`, and the crash-report folder;
  - **a calibration run** with InPrivate off must make LM23 fail on each store's marker, and records which file held each. A store whose marker never reaches the disk, even then, is recorded, and the record drops its claim for that store. The same run scans, once, every file on C: and D: written after it started, except the job's workspace and the page file, for places the list misses;
  - **defence in depth:** in Memory mode the copy is not on the origin-private file system (§3.5), and the route pattern is not in local storage (§3.7).
- **No answer can put member data in the HTTP cache, in either mode:**
  - every image answer carries `Cache-Control: no-store` (`images/mod.rs:876-881`; `image()` at :807 builds on it; the test at :1043);
  - the page reaches the server only through the shell, by IPC, never by HTTP: its policy has no `https` connect source. So no route returns an answer the HTTP cache could keep. The page's own files hold no member data.

### 3.4 Crash reports

**Every PC:** custom crash reporting (§3.2).
- Reports stay on the PC, in `FailureReportFolderPath` (ICoreWebView2Environment11, updated 2026-11-22: "the path of the folder where minidump files are written"; webview2-com-sys `bindings.rs:14913`). A renderer's minidump holds page memory, and so members' data.
- That folder "could contain old minidump files", and "for unexpected crashes, a minidump file might not be generated at all" (the same page). [Documented]

**Where the folder lies is judged** as soon as the environment exists, before the window is built (§2.4, step 6). It is resolved as written and as resolved; a folder that does not exist yet is judged by its nearest existing parent.
- **Inside the web folder:** as designed.
- **Outside it, in Disk:** its volume joins the gate's list (§2.1, item 7). If that volume is not confirmed, the start is blocked (`blocked: protection`). A Memory start would be blocked too.
- **Outside it, in Memory:** the start is blocked.
- **Unreadable,** in either mode (no `ICoreWebView2Environment11`, or an error): the start is blocked.
- If the runner shows the folder outside the web folder, phase 8 stops there for the main session, as K8's gate does.

**Disk PCs:**
- the reports lie in the member's web folder, and go with it at sign-out (K1), unless, as above, they lie on another confirmed volume;
- Q1a states where they lie.
- **As built (RV-G2-C1):** they are kept, wherever they lie, only while the copy may stay. From the reading that sets `changed` (at once if it already has), or from a failed web view process the write gate does not answer `Disk` for (a stale reading is renewed first), Memory's deletions below run for the rest of the session, the first at once. The `ProcessFailed` handler is attached on every PC for this. LM26 tests it: after `changed`, a renderer crash's dump must be gone from the web folder within 2 minutes; LM24's Disk case, whose dump must stay, still holds.

**Memory PCs:**
- **Prevented from lasting:** a fresh folder at each start, and the sweep of every older one (§3.1).
- **Removed:**
  - a `ProcessFailed` handler (`ICoreWebView2::add_ProcessFailed`, webview2-com-sys `bindings.rs:1299`, attached through `with_webview`) deletes what lies under `FailureReportFolderPath` at +5 s, +30 s and +120 s, because Crashpad writes asynchronously and one deletion could miss a file;
  - the same deletion runs every 60 s for the whole session, for a dump written without any process failing (Chromium can write one without crashing; recalled), and at exit (`RunEvent::Exit`);
  - it uses the sweep's rules: `symlink_metadata`; links removed and never followed; names only from `read_dir`; counts only.
- **Residual:**
  - a report sits on the disk from the crash until its deletion: at most about 2 minutes, or 60 s for one written without a crash;
  - after a power loss, it sits there until the next start's sweep;
  - **deleting is not erasing.** On a drive that is not encrypted, a deleted report's contents can stay in free space until overwritten. Q1a states it.
- **Measured once, and adopted only if clean:** LM24's calibration launches Memory once with `--disable-crash-reporter`, and once with `--disable-breakpad`; neither is documented for WebView2. If a renderer crash then leaves no dump anywhere and the app shows no failure, Memory's arguments gain that switch, beside the deletion, never in place of it. The protection record states the result.

**The shell itself:**
- Windows Error Reporting handles a crash of the shell as it does any program's. In Memory, the shell's memory holds the snapshot and up to 32 MiB of members' pictures.
- **No exclusion is set.** What `WerAddExcludedApplication` stops (a report sent, a report kept, or both) and whether it reaches the real hive from an MSIX package are unverified; it would give up the app's crash data on every PC; and the Riot note covers WebView2's reports only (`RIOT_COMPLIANCE.md:47`).
- **Recorded, not asserted:** LM24 crashes the shell once, in Memory, and records as booleans whether a new file, and a marker, appeared in `%LOCALAPPDATA%\CrashDumps` or the WER queues.
- **Q1a states:** if the app itself crashes, Windows may keep a crash report on the PC and send it to Microsoft, as Windows' diagnostic settings allow.
- §2.3 reads the `LocalDumps` settings, which can make Windows keep full dumps of the app.

**Rejected:**
- **a file placed where Crashpad writes its reports, to block them:** Crashpad's folder layout is not documented;
- **a WER exclusion for the shell** (above).

### 3.5 PGlite in memory

- **The worker** (`db-worker-body.ts`) gains the mode `"memory"`:
  - `deps.memory()`, which is `new PGlite()`: the memory file system, already used by the `control` check (:89, :157-163);
  - then `prepareLocalDatabase` with `sealed: false` and the embedded migrations;
  - then `dbReady("memory", …)`;
  - it never calls `deps.copy` (OPFS-AHP, :88), so it needs no synchronous access handles (:126-129).
- **The types:** `DbMode` (`db-messages.ts:25`) and `MODES` (:137) gain `"memory"`.
- **The window's start** (`start-inputs.ts:41-45`) branches on the status's `copy`:
  - `"disk"`: today's path, `copyOnDisk(await navigator.storage.getDirectory(), COPY_NAME)`;
  - anything else, a missing field included, means Memory. This fails closed: a stand-in shell or an older shell that does not send `copy` gives Memory.
- **In Memory:**
  - `currentCopy`, `copyOnDisk` and the seal are never called;
  - `navigator.storage.getDirectory` is replaced, in the window and in the worker's own scope, by a function that throws `NotAllowedError`. Nothing of the page can create an OPFS entry;
  - **schema first, data later:** the empty schema may be made while the check runs; member data enters only after the check's 200, with phase 9's first pull.
- **An empty-schema image** (`new PGlite({loadDataDir})`), as the test flavour already does (`apps/desktop/src/testing/start-inputs.ts:69-72`). It is the default: 8ac reports both ways and the image's installer bytes (the installer target is 25 MB), and the image is dropped only if initdb alone meets §6.1's target.
- **The 13.7 s figure** (`PERFORMANCE.md:31`) was OPFS-AHP on Chromium's in-memory OPFS. It does not apply to PGlite's own memory file system, which 8ac measures.

### 3.6 Members' pictures

- **In Memory:**
  - `Limits::kept(Source::Member)` (`images/mod.rs:258-264`) answers false. Nothing of a member's picture is written, neither the entry nor `tmp`: the write happens only when `kept` holds (:695);
  - the shell's disk read is skipped for `Member`;
  - **a memory partition** keeps members' pictures in the shell's memory, least recently used first out, within 32 MiB. It is emptied at each generation change: sign-in and sign-out (`Partition`, :187);
  - **avatars are asked for as the WebP copy of at most 288 px** (`images/check.rs:28-30`), never the original of up to 400 KB. Banners, at most 450 KB each, come as they are (§6.3).
- **Art stays on disk** (`image-cache\v1\public`): Data Dragon, the team's branding (a public route, no credential), and CommunityDragon once D9 allows it. None of it is member data.
- Public lineup pictures are never kept anyway (:260).
- **In a Disk process,** a member's picture is written only under a full confirming reading no older than 60 s (§2.4). After `changed`, and whenever that reading fails, it goes to the same partition.

### 3.7 The credential record, and the route pattern

- **The token stays in Credential Manager** in both modes. It is not member data, and ADR 0006 keeps it there.
- **The snapshot** is stored only when `keep_snapshot` holds (§2.2). A start that does not keep it strips a stored one.
  - In Memory, `session_status` returns the snapshot from the shell's memory, refreshed by the early check.
  - The page's start table already waits for the check when no snapshot is stored (PLAN-phase8 K1, row 10).
- **The facts and the retention** stay: they are server settings, not member data.
- **The route pattern** (8s's frame) is kept in a module variable only, never in local storage (ADR 0022:90). So the frame shows the neutral outline.

### 3.8 What a memory-only PC keeps on disk

| Item | Member data? |
|---|---|
| `instance.lock`, `window-state.json`, `web-folder.json` (folder id, owner tag, `disk`, notice) | No. The tag is a hash, never an id |
| The current `webview\<id>`: WebView2's browser-wide files, removed at the next start | No. Crash reports are deleted (§3.4) |
| `image-cache\v1\public`: art | No |
| The credential record (token, user id, times, retention, facts; no snapshot), and the pending-end entry | No member text. The user id is an opaque UUID |
| The erasure-records export, if an administrator saves it (§3.10) | No: references, dates and keyed hashes |
| Logs | Classes and counts only |

### 3.9 What remains outside the app's control, and how the member is told

- **Windows' paging file, hibernation file, and kernel or memory dumps** can hold the app's memory, and they may not be encrypted on such a PC (d4-encryption-verification.md §6.4, "Memory is not disk-free").
  - The app cannot prevent that. `fsutil behavior set encryptpagingfile 1` needs an administrator and a restart (§5).
  - The app never asks anyone to turn hibernation or the paging file off (§5.6).
- **How the member is told:**
  - the panel (§5.2) says it in one sentence;
  - in Disk mode, the residual line names the drive (§5.5);
  - Q1a states it, as the register already does (D4).
- **Also outside the app's control:** what the member or an administrator copies elsewhere; screenshots; clipboard history; restore points and backups.
- **As built (RV-G2-B4): pages the app opens in the member's browser.** In every mode the shell hands each public https address the page opens to the default browser, and an OP.GG profile's address holds the player's Riot ID. The browser may keep such a page in its history and cache, on the drive the gate did not confirm, as it would from the website. The panel (§5.2) says so in one sentence (`device-advice.ts`), and Q1a states it.

### 3.10 Saving and printing

**What the web view itself could write.** WebView2's Save As, Print and Print to PDF write page content to any folder the member chooses, and printing leaves spool files on the system volume. None of them passes `on_download`.
- §3.2 turns them off on every PC: in Memory the drive is not confirmed, and in Disk the folder chosen may lie on another drive. The dialog's folder is not known before it shows, so no per-drive rule is possible.
- Nothing of the app is lost: it has no print or save function. No page calls `window.print`, and no page handles Ctrl+P or Ctrl+S; the only page shortcuts are Ctrl+Z and Ctrl+Y (`src/components/players/customise-card.tsx:392-395`) and Ctrl+\ (`src/components/collapsible-sidebar.tsx:85`) (checked today). The website in a browser keeps the browser's own.

**As built (RV-G2-C2): drags out of the window.** A drag of an image, a link or selected text out of the window, dropped on a folder, can write it as a file on any drive. So, on every PC, images and links are not draggable (`img, a { -webkit-user-drag: none; }`, `apps/desktop/src/styles.css`), and a listener on the document cancels every dragstart in the capture phase, before the page's own handlers (`stopDragsOut`, `apps/desktop/src/platform/drag-out.ts`, installed by `start.ts`). The page has no drag of its own (its reordering uses pointer events), so nothing of the app is lost, and a drop into the window from outside is not affected. The native check's dragOut row tests the page's side on each platform; a real drop onto a folder is checked by hand on real hardware (phase 18).

**Downloads.** The only one in the shared code is the administrator's erasure-records export (`src/components/admin/erasure-records.tsx:147-159`; register AW4).
- It holds random references, dates, keyed hashes and key checks: "tokens only, nothing that names anyone" (`src/server/privacy/ledger.ts:153-185`).
- That is not "what a member may see" (ADR 0021:48), so it is saved as today, in either mode, and the page says where it went ("Keep the file with your offline backups.").
- A future export of member-visible data meets the gate in its own design. The protection record says so.

### 3.11 The status

`session_status` (today `commands.rs:35-50`; reshaped by 8k) gains:

```ts
copy: "disk" | "memory";        // the mode this process started in; it never changes within a process
reason: "off" | "clearKey" | "converting" | "decrypting" | "suspended" | "locked" | "unknown" | null; // the latest reading; null when it confirms
drive: string | null;           // the drive letter the reason concerns, e.g. "D"; null when none
changed: boolean;               // a Disk process in which a reading refused (§2.5)
removed: boolean;               // this start condemned a folder used in Disk mode (§3.1)
residual: { kind: "pagingFile" | "hibernation" | "crashDump"; drive: string | null }[];
```

- `server_request`'s answer gains `disk: boolean` (§2.5), and its errors two kinds: `protectionChanged` and `protectionUnread`.
- `blocked` with reason `protection` (8o's shape) covers a failed InPrivate check, the crash-report folder's rules and WebView2's overrides. The log says which.
- There is no new command and no event.
- The page reads the status at start, through 8v's checks, and on focus.
- `native.ts` reads a missing or unknown `copy` as `"memory"`, and a missing `disk` as false.

---

## 4. The most sensitive fields on a memory-only PC

### 4.1 The fields

They are named from phase 9's classification (`catalogue-privacy.md` §3.2, §3.4–§3.6).

**(a) The member's own identifiers:**
- `users.username`: self only; others get `'@' || id`;
- `players.riot_id`: self only;
- the member's own `riot_accounts.game_name` and `tag_line`;
- the member's own full `social_links`; others get public links only;
- `users.setup_completed_at`, `role` and `is_admin`: self only.

**(b) Other members' Riot identities:**
- `riot_accounts.game_name` and `tag_line` for D ∪ self ∪ CA; others get `'~' || id`;
- `sync_error` for D ∪ self: it quotes other Riot IDs.

**(c) Activity over time,** for SA, with retention: `account_matches`, `rank_snapshots`, `account_champion_history`, `account_mastery`.

**(d) Third parties,** on demand:
- `match_details` and `match_timelines`, with every PUUID turned into its stand-in;
- `last_known_ranks` for strangers. Hidden members' ranks are never sent.

**(e) An administrator's wider sets:** D includes personal-use profiles.

**Never on any device, in either mode** (§3.5 and the omit list):
- `sessions`, `auth_failures`, `activation_codes`, `invites`, `privacy_erasures`, `audit_events`, `permission_presets`;
- `players.notes` (D4 #3);
- others' usernames and display names;
- raw PUUIDs;
- brand image bytes;
- `team_bookmarks.note`;
- `password_hash`, and the other omitted `users` columns.

The copy never holds emails or phone numbers (register D4, "What is stored").

### 4.2 The recommended answer: downloaded like the rest, into memory only

**Why:**
- **Memory-only is the protection.** It needs no member action and no warning. Nothing of these fields is written to the app's files.
- **Display-only fetching would protect nothing more.**
  - The fields would sit in the same process memory, which Windows pages the same way.
  - It would need a second read path beside the catalogue, with more egress and more cold functions (ADR 0022's budget).
- **Phase 9 already minimises each copy:**
  - the allowlist: every column has a rule, and the client stores only what its catalogue allows;
  - "parity or silence";
  - stand-ins in place of PUUIDs.

  What remains is what the website shows the same member.
- **Withholding would leave out functionality** (register criterion 5): profiles without Riot IDs, Leaderboards without history, games without names. A memory-only desktop would do less than the website in a browser on the same PC. That website holds the same fields in the browser's memory, which Windows pages the same way.
- **ADR 0021:56** says such a PC "still works online, but starts more slowly".

**Not recommended** (P8-M's other answers):
- **Not downloaded:** criterion 5 (above).
- **Display-only:** no protection gained, and more cost (above).

**Rejected:**
- **Dropping the copy when the PC sleeps:** a full sync at every wake. Sleep is not where the exposure lies; hibernation is, and the app cannot know in time.

**The owner's.** ADR 0022 gives this question, and §3's on WebView2's storage, to the owner (:347-351). P8-M asks both with these answers recommended, and phases 8 and 9 build them meanwhile (§8.2). If the owner answers otherwise, "not downloaded" or "display only" becomes a phase 9 catalogue rule for memory-only PCs, with the costs above.

---

## 5. What the member sees

No text names the product (Q4) or the member. None can be dismissed. None offers a way around the gate.

**As built (20 Dec 2026):** `apps/desktop/src/platform/device-advice.ts` holds the texts, and where they differ from this section's, they hold. RV-X-A2 added the web view's crash report to §5.1's line and §5.2's paragraph ("If the app's web view crashes, its crash report stays on the drive until the app deletes it, within 2 minutes while the app stays open; what is deleted can be read back until it is overwritten.", as RV-X-AR4 limited it), and changed §5.2's note and §5.3's rule, as below. RV-X-A5 words the Windows Home commands as attempts with a fallback until they have run there (phase 18: `PLAN.md` §8).

### 5.1 A Memory start: the progress line (the start screen, under 7o's progress)

> Loading your team's data into memory. This PC's drive is not confirmed encrypted, so the app keeps none of it on the drive, and starts more slowly.

### 5.2 The account menu, in Memory (8u)

**The line,** always shown in Memory, at the top of the account menu:

> Kept in memory only: this PC's drive is not confirmed encrypted.

**It opens the panel:**

> **Your team's data is kept in memory only**
>
> The app could not confirm that this PC's drive is encrypted, so it keeps none of your team's data on the drive. It loads the data again each time it starts, which is slower. Windows itself may still save parts of the app's memory on the drive, in its paging file, hibernation file or crash dumps. The app cannot prevent that.
>
> **What an administrator of this PC can do**
>
> *(the steps for the status's reason. "The drive" reads "the drive Windows is on", or "drive X:" when `drive` names another, and so does `C:` in a command.)*
>
> Once the drive is encrypted, the app keeps a copy on it from its next start, and starts faster.

When the latest reading confirms (`reason: null`), the last sentence becomes:

> This PC's drive is now confirmed encrypted. From the app's next start, it keeps a copy on the drive and starts faster.

**The steps, by reason:**

- **`off`:**
  > Encryption is off on the drive. On Windows 11, open **Settings**, then **Privacy & security**, then **Device encryption**, and turn it on. On Windows 10, it is **Settings**, **Update & Security**, **Device encryption**. If that page is not there, Windows Pro can use BitLocker: search the Start menu for **Manage BitLocker**, and choose **Turn on BitLocker** for the drive. Then let it finish. If neither is there, Windows cannot encrypt this PC's drive. The app keeps working, with the data in memory.
- **`clearKey`:**
  > The drive is encrypted, but its key is still stored in the clear, waiting for activation. To protect it, an administrator of this PC signs in to Windows with a Microsoft account, or joins the PC to Microsoft Entra ID or Active Directory. Windows then backs up the recovery key and removes the clear key. A standard user's Microsoft account is not enough. On Windows Pro, **Manage BitLocker** can turn protection on too.
- **`converting`:**
  > Windows is still encrypting the drive. Let it finish. If it is paused, an administrator resumes it in **Manage BitLocker**. On Windows Home, an administrator runs `manage-bde -resume C:` in a command prompt run as administrator.
- **`decrypting`:**
  > Windows is turning the drive's encryption off. An administrator can turn it on again, in **Device encryption** or **Manage BitLocker**.
- **`suspended`:**
  > BitLocker protection is paused on the drive, usually until Windows restarts after an update. Restart the PC. If it is still paused afterwards, an administrator chooses **Resume protection** in **Manage BitLocker** (Windows Pro), or runs `manage-bde -protectors -enable C:` in a command prompt run as administrator.
- **`locked`:**
  > The drive is locked. Unlock it in File Explorer.
- **`unknown`:**
  > The app could not read whether the drive is encrypted. This happens with encryption by another product, with a network location, and with a Windows version the app does not know yet. The app keeps working, with the data in memory.

**Sources:**
- The device-encryption and BitLocker steps follow Microsoft's pages, as `local-protection.md` §2.5 and §3.9 (:439) read them.
- The Microsoft account, Entra ID and AD route, and "a standard user's Microsoft account is not enough": d4-encryption-verification.md §4, and the register's D4 consequences.
- RV-X confirms each step, the Windows Home commands included, against Microsoft's documentation (PLAN-phase8 8r).

**Two corrections to `local-protection.md` §3.9:**
- **Its step 3** ("With a local account it stays off until you turn it on") is wrong. With a local account, device encryption can be on with a clear key: `clearKey` above.
- **"The entire drive"** is cited there as ADR 0019:45's wording (`local-protection.md:446`). ADR 0019 at edb894d (:47) asked for "the whole drive (not only its used space)". At 52b0473 (:48) it asks only for encryption "before the app's first sync on that PC".
  - Under the gate, data written after confirmation is encrypted, so used-space-only encryption is enough for the copy the app keeps, and the `off` steps above do not ask for the entire drive.
  - It is not enough for what the app left while the drive was not encrypted (RV-X-A2): a Memory start's crash reports, which the app deletes but whose contents can stay in the free space until overwritten, and a copy deleted after encryption was turned off. So the panel, once the app has run on the PC, adds a line after its closing (`afterUse`): while encryption is off or being turned off, an administrator turning it on can choose to encrypt the entire drive (in **Manage BitLocker**, Windows Pro), or else try the free-space wipe once encryption is on; for every other reason, and once the drive is confirmed, the same wipe if the drive was not encrypted at any time while the app ran. The install instructions, read before the app has run, leave that line out, and the panel leaves it out where §5.3's text gives the wipe.

### 5.3 After a Memory start that removed a disk copy (`removed`)

The line keeps the panel reachable. The panel adds a paragraph that depends on the reason:
- **`off` and `decrypting`:** the panel opens once by itself at that start, and says:
  > The app removed its data from this drive, because the drive is no longer confirmed encrypted. Once encryption is back on, an administrator can choose to encrypt the entire drive, or wipe its free space (`manage-bde -w C:`, in a command prompt run as administrator), so that nothing deleted can be read back.
- **Every other reason** (`suspended`, `clearKey`, `converting`, `locked`, `unknown`): the panel does not open by itself, and says:
  > The app removed its copy from this drive because it could not confirm the drive's encryption when it started. Nothing else is needed: once the drive is confirmed encrypted, the app keeps a copy again from its next start.

This keeps register D4 addition 1's free-space advice where it applies: after encryption was turned off. On a suspended drive the data stayed encrypted under the same key (§2.5), and for the other reasons, encryption was not shown to be lost (a time limit at a busy start, say).

**As built (RV-X-A2):** `converting` and `unknown` give the wipe too. A copy decrypted where it lies, and deleted while Windows encrypts the drive again, stays in the free space, which encryption of the used space alone leaves as it is; and the app cannot tell what a drive it cannot read went through. Their text adds, after its first sentence: "If this drive's encryption was turned off at any time since the app made its copy, then to wipe the drive's free space once encryption is on, an administrator can try `manage-bde -w C:` … Otherwise nothing else is needed: …". `suspended`, `clearKey` and `locked` keep "Nothing else is needed": the drive stayed encrypted, or finished encrypting what it holds. `off` and `decrypting` offer the entire drive in **Manage BitLocker** (Windows Pro), then the wipe as an attempt with a fallback. The panel still opens by itself for `off` and `decrypting` alone.

### 5.4 A change mid-session (`changed`): in the account menu, and as a line under the page header

- **`suspended`:**
  > Windows has paused this drive's encryption, usually to finish an update. Restart the PC when you can, and the app keeps its copy. To go on now, close and reopen the app: it then keeps the data in memory only until the restart.
- **Every other reason:**
  > This PC's drive is no longer confirmed encrypted, so the app has stopped saving team data to it. Close and reopen the app: it will then keep the data in memory only.
  - **As built (RV-G2-CR1):** the text names the web view's crash report, as Memory's texts do (§5.1, §5.2), because from the change on the process deletes its crash reports as a Memory start does (§3.4, RV-G2-C1): "This PC's drive is no longer confirmed encrypted, so the app has stopped saving team data to it. If the app's web view crashes, its crash report stays on the drive until the app deletes it, within 2 minutes while the app stays open; what is deleted can be read back until it is overwritten. Close and reopen the app: it will then keep the data in memory only." `suspended`'s text claims nothing the report contradicts, and stays as it is.

Phase 12's lock shows the same text when its cause is `protectionChanged`, with no Try again (ADR 0022's message table gains that row in phase 12; §10 A19). Only a reading that refuses sets `changed`; a failed reading shows nothing (§2.5).

### 5.5 Disk mode

**The notice** (D4 #1, the `encryptionNotice` start screen, row 13). It replaces `local-protection.md` §3.9's text (:434), because Disk mode means the drive is confirmed. Its first paragraph stays ADR 0022's.

> **Your team's data on this PC**
>
> This app keeps a copy of your team's data on this PC, so that its pages open quickly. It shows the copy only after the server has answered, and hides it 10 minutes after it was last brought up to date.
>
> The app does not encrypt the copy itself, but this PC's drive is encrypted: taken out of the PC, the drive cannot be read. On the PC itself, the copy is as safe as your Windows sign-in. Anyone who uses your Windows account, the PC's administrators and programs you run can still read it.
>
> Use your own Windows account, with a password or PIN, and lock the PC when you leave it. On a PC that other people use, sign out of the app when you finish.

**The residual line,** on the notice and in the account menu, only when `residual` names a drive:

> Windows keeps its paging file *(or hibernation file, or crash dumps)* on drive D:, which is not confirmed encrypted, and may write parts of the app's memory there. An administrator can encrypt drive D: too.

### 5.6 Never said

No text ever suggests:
- running the app as an administrator;
- turning the check off, or keeping a copy anyway (there is no override);
- moving, shrinking or deleting the paging or hibernation file;
- turning off the TPM, Secure Boot, Defender or SmartScreen;
- switching to a local account;
- suspending or turning off BitLocker.

`device-advice.test.ts` fails on such phrases (8r).

### 5.7 Elsewhere

- **`docs/2.0/INSTALL.md`** gets the same sections, as it gets the notice (`<!-- device-advice:start -->`, `local-protection.md` §3.9):
  - "Before you install": the reasons' steps. The `off` steps gain one sentence the app does not show, because changing firmware settings from an in-app panel is a risk: "If **System Information** shows **BIOS Mode: UEFI**, device encryption may appear only once the TPM and Secure Boot are turned on in the PC's firmware settings.";
  - "What the app keeps": §5.5.
- **The stop screen for `blocked: "protection"`:**
  > The app cannot start safely on this PC: its web view could not be set up to keep your team's data off the drive. Make sure Windows is up to date, then reopen the app. If this happens again, an administrator of this PC can check its policies for Microsoft Edge WebView2.

---

## 6. Cost

### 6.1 The Memory start's time

**A Memory start is:**
1. the gate (tens of milliseconds);
2. a fresh WebView2 folder;
3. PGlite created in memory, from the empty-schema image (§3.5);
4. the check;
5. the full sync (phase 9);
6. the apply;
7. the first page.

**8ac, a phase 8 prototype,** measures each part except the sync's network time.
- It uses synthetic data at production scale, never production data: the counts of the 3 Nov 2026 audit (`SYNC.md:194`: 4,951 account games, about 1.9 MB in that table), with ranks, mastery and history to match.
- It runs in the container first, then on the runner through 7j's test shell (`?store=memory`).

**The target:** ≤ 10 s median and ≤ 15 s p95 on 10 Mbit/s, with the check and the full sync, cold functions counted. 8ac may set it lower from its measurement, never higher. It goes into `PERFORMANCE.md`'s row "Start on a PC whose encryption is not confirmed" (52b0473 :133).
- **Why not the first-run target** (≤ 30 s, :131): that is paid once per PC, and this at every launch. A later start with the copy on disk is ≤ 1.5 s median (:128).
- A full sync is 2.5–4 MB of database egress, about a fifth of that over HTTPS (:144; `SYNC.md:194`): about 0.4–0.7 s of transfer at 10 Mbit/s.
- The empty-schema image is the default, because initdb with the migrations is the largest part that does not depend on the data. 8ac reports both ways (§3.5).

**If the prototype misses,** the levers, in order:
1. PGlite's settings: WAL sizes and buffers (§6.2);
2. phase 9's smaller first snapshot, with the games on demand (ADR 0022:361). That becomes phase 9 work.

The fresh folder's cost is measured separately (§3.1).

**If phase 18's measuring run misses it,** the miss goes to the owner (ADR 0022:137; `PLAN.md:366`).

### 6.2 Memory: the binding risk

- **PGlite's memory file system keeps the whole data folder in the worker's memory,** its WAL included.
  - The demo copy is 65.6 MB on disk for 277 games, "mostly PostgreSQL's own files" (`PERFORMANCE.md:143`).
  - PGlite 0.6.1 sets no WAL or buffer size of its own. Its bundled sample configuration lists PostgreSQL's defaults: `shared_buffers` 128MB (commented), `min_wal_size` 80MB, `max_wal_size` 1GB (`node_modules/@electric-sql/pglite/dist/pglite.data` at c62be2b; checked today).
- **The whole-app target** is ≤ 400 MB for the shell and WebView2's processes, "after an hour of use, with the copy on disk or in memory" (:139).
- **8ac measures,** after the load, and after an hour of use (scripted navigation, with an incremental pull applied every 3 minutes, ADR 0022's default pace):
  - the worker's memory, and the memory file system's size;
  - PGlite's effective `shared_buffers`, `min_wal_size`, `max_wal_size` and `wal_segment_size`;
  - the whole app's memory: private working sets, summed over the process tree, counts only.

  8w repeats the hour with the built mode. In Memory, everything that grows stays in memory: the copy and its WAL, InPrivate's caches, and the 32 MiB picture partition.
- **If it misses,** lever 1 lowers the WAL sizes and buffers for the memory file system; then lever 2. If it still misses after them, the miss goes to the owner at phase 13's exit (`PLAN.md:366`).

### 6.3 Egress per memory-only PC

- **A full sync for each loss of the in-memory copy:** a start, a document reload, a renderer crash. ADR 0022 budgets 3 a day: 7.5–12 MB of database egress and about 9 CPU-s a day per PC (ADR 0022:353; phase 9 premise 8).
- **Members' pictures are fetched again at each Memory start,** because they are not kept on disk.
  - They come through the server's bearer routes, from the database's image tables (`user_avatars`, `player_card_banners`: `catalogue-privacy.md:477`), so they count as database egress.
  - In Memory, avatars are asked for as the WebP copy of at most 288 px (`images/check.rs:28-30`), never the original of up to 400 KB. Banners, at most 450 KB each, come as they are.
  - **P**, their database egress in one Memory start, enters N (§6.5). 8w measures it with the pages a member opens first. Until then, P = 2 MB.
  - Phase 9 adds them to its limit row.

### 6.4 The server's count (phase 9)

- **Per UTC day:**
  - full syncs by cause (memory start, memory loss, rebuild, first), with their bytes;
  - Memory starts by reason class (`off`, `clearKey`, `converting`, `decrypting`, `suspended`, `locked`, `unknown`). The desktop sends its class with the full sync's request;
  - the number of desktop sessions that made a Memory start, by reason class.
- Counts only: no account, session id or address is kept with them.
- **At the memory-only limit row,** the server never refuses a start. Where phase 9 has built the lever, it serves the smaller first snapshot from then on.
- **A fleet-wide break** shows as Memory starts with reason `unknown` from many sessions at once. It goes to the owner at once (§8.3).

### 6.5 ADR 0022's bound, and what returns to the owner

- **The bound, with pictures counted:** N = floor((96 − the pulls' 2–5 MB − 1.0's 30-day egress p90) ÷ (12 + 3 × P)).
  - ADR 0022:355-356 divides by 12, the top of 3 full syncs a day. Each Memory start also fetches P of pictures.
  - With P = 2 MB and a p90 of 20–60 MB, N is about 2–3 (1–4), not about 4 (2–6).
  - Phase 8 settles P when 8w measures it.
- **When N is checked** (ADR 0022:364: "as phase 8's protection check reports each PC, and before members install at phase 18"):
  - **before phase 18, a survey.** The owner asks each member three things, and reports counts only:
    - Windows 10 or 11;
    - whether **Settings → Privacy & security → Device encryption** (Windows 10: **Settings → Update & Security → Device encryption**) shows On, Off, or is missing; on Windows Pro, whether **Manage BitLocker** shows drive C: as on;
    - whether Windows is signed in with a Microsoft account (**Settings → Accounts → Your info**).

    Off, missing, or a local account predicts memory-only (§1.2). The predicted count and N go to the owner before anyone installs;
  - **at phase 18, members install one at a time.** Each PC's mode is known from its status at install (§7.6). An install that would take memory-only PCs past N waits for the owner;
  - **afterwards,** the server's daily count shows the egress (phase 9).
- **More PCs than N memory-only, now or predicted → the owner** (ADR 0022). §1.2 says why that is plausible.
- **Before that point, the main session can:**
  - pull the lever, the smaller first snapshot: engineering. It is pulled before phase 18 if the predicted count reaches N − 1;
  - help members turn encryption on, through §5.2's steps.

  It never weakens the gate.

---

## 7. Tests

### 7.1 TypeScript unit and e2e tests (8s, 8u, 8r)

- **`start.test.ts` and `start-inputs.test.ts`:**
  - a missing, `null` or unknown `copy` gives Memory;
  - Memory never calls `currentCopy`, `copyOnDisk` or `getDirectory`, and shows no notice (row 13 is Disk-only);
  - Memory opens PGlite from the empty-schema image;
  - the stub `getDirectory` throws;
  - the route pattern is never written to local storage in Memory.
- **`db-worker-body.test.ts`:** mode `"memory"` uses `deps.memory()` and never `deps.copy()`, then posts `dbReady("memory")`. `db-messages` accepts `"memory"`.
- **`device-advice.test.ts`:**
  - every reason has its steps, its `removed` text and its mid-session text;
  - the INSTALL.md sections equal the module, but for the one firmware sentence the app does not show (§5.7);
  - no text names the product;
  - no text says what §5.6 forbids (a list of phrases).
- **e2e with a stand-in shell:**
  - each reason's panel;
  - no dismiss control;
  - the line in Memory only;
  - `removed` opens the panel by itself for `off` and `decrypting` only, each reason with its own text;
  - `changed` shows the mid-session line for its reason, `suspended`'s included;
  - `blocked` with reason `protection` shows §5.7's stop text.

  Stand-in shells that test the copy on disk return `copy: "disk"` explicitly.

### 7.2 Rust unit tests (8aa, 8n, 8ab): platform-free, with injected readers

**`classify_every_observed_state`:**

| Input | Verdict |
|---|---|
| 0x00000004, 0x00004004 | not confirmed, `off` |
| 0x002001A1, 0x00202121, 0x000401A1, 0x00042121 | not confirmed, `converting` |
| 0x00201109, 0x01201109, 0x00041109, 0x00045309 | **confirmed** |
| 0x00201909, 0x00041909 | not confirmed, `locked` |
| 0x00200191, 0x00202111, 0x00040191, 0x00042111 | not confirmed, `decrypting` |
| 0x00200509, 0x01200509, 0x00040509 | not confirmed, `suspended` |
| 0x00000409, 0x01000409 | not confirmed, `clearKey` |

**`predicate_bits`:**
- from 0x00201109, removing each required bit refuses, and adding each refused bit refuses;
- adding 0x2 or 0x8000 refuses, as `unknown`;
- adding 0x200, 0x4000, 0x10000, 0x40000, 0x200000, 0x01000000 or 0x80000000 still confirms.

**`reasons_cover_predicate`:** for every pattern of the 16 low bits, with no high bit or with each of 0x10000, 0x40000, 0x200000, 0x01000000 and 0x80000000, the class is "on" iff the predicate confirms. This is today's script as a test (§1.4).

**`structure_checks`.** Each of these gives no reading:
- HRESULT 1 (`S_FALSE`), 0x000401A0, or `E_ACCESSDENIED`;
- a changed header;
- one changed tail byte;
- the sentinel left in place;
- a NaN or 101 percentage;
- 0x8 with 50% (while check 6 stands).

**`module_path_rules`:** an injected module path in the System32 folder passes, whatever its case. A path in the application's folder, the working folder or any other folder gives no reading.

**`letter_rules`:**
- `letter_from_names`: `E:\tmp\` alone gives no letter; [`C:\Users\x\app\`, `E:\`] gives E;
- a letter that names another GUID just before or just after the reading gives no reading;
- with `fve_guid_path`'s result injected as true, fveapi gets the GUID form even when a letter exists.

**`fuse_matrix`:**
- fveapi: confirms; refuses with each class; no reading;
- the shell: `VT_I4` 1, `VT_I4` 0 and 2–8, `VT_UI4` 1, `VT_BSTR`, `VT_EMPTY` with 0x000401A0, an error, a wrong key, its time limit, no letter;
- each pair matches §1.4.

**`decide_volumes`:**
- an empty list;
- an unresolved path;
- a UNC path;
- a remote drive;
- one refusing volume among confirmed ones;
- the reason from the first volume in list order;
- duplicates collapse by GUID;
- the system volume, when a gate volume lies elsewhere: on and `off` pass; `suspended`, `clearKey`, `converting`, `decrypting` and no reading refuse, with the system letter as the drive;
- the crash-report folder's volume, when given (item 7).

**`gate_paths`:** the list built from injected `TEMP`, known-folder and package values: items 1–6, in order, each as written and as resolved. Removing an item fails the test.

**`replan_on_web_folder`:** item 6's second resolution lands on a volume that is not confirmed, so the start goes to Memory.

**`start_limit`,** on an injected clock:
- fveapi that never answers gives "not confirmed" at 2 s;
- a shell that answers later than 250 ms after fveapi has no say in the mode;
- its answer within 5 s still completes the reading, and a veto then sets `changed` before the first write;
- an answer past its limit is dropped.

**`plan_start_table`** (8n): every row × every store outcome × both modes. In Memory:
- rows 3–10 give a fresh folder;
- rows 4 and 8 keep the owner tag;
- the notice carries over;
- every row 3–10 sweeps and takes the pictures out;
- `removed` is set only for an owned folder with `disk: true`.

**8ab's tests:**
- `keep_snapshot_rules`: a snapshot is stored only in Disk, not blocked, before `changed`, under a full reading no older than 60 s that confirms the profile's volumes. After `changed`, a refresh's 200, a sign-in and an `update_if` each store `snapshot: null`. A failed reading stores `null` that time only;
- `write_freshness`, on a fake clock: a write within 60 s of a full confirming reading goes ahead; a staler one reads first; a start reading without the shell's answer serves no write;
- `relay_rules`: in Disk, each of {fresh and confirming; stale, then confirming; stale, then refusing; stale, then failing; `changed`} × {a copy-only route, another route, the action call}: the `disk` mark, and the kinds `protectionChanged` and `protectionUnread`. In Memory, `disk` is false and nothing is refused;
- `changed_after_refusal`: only a reading that refuses sets `changed`, with its effects (§2.5); a failed reading holds only its write;
- `memory_partition_bound`: 32 MiB, least recently used first out, emptied at a generation change;
- `no_member_file_in_memory`: a temporary cache; after Member fetches in Memory, no file under `v1\private` or `tmp`;
- `crash_folder_rules`: inside the web folder; outside on a confirmed volume; outside on one that is not; unreadable; each in both modes (§3.4);
- `crash_cleanup_bounds`: links not followed; on a fake clock, the deletions at +5 s, +30 s and +120 s, every 60 s, and at exit;
- `inprivate_rules`, with an injected profile reader: true gives a Memory start; false, `E_NOINTERFACE` for `ICoreWebView2_13`, an error, or no answer within 5 s each give `session_status` `{state: "blocked", reason: "protection"}` and `sign_in` kind `protection`;
- `environment_overrides`, with injected environment and registry readers: the four variables removed and logged; each policy's value names (the executable, the AUMID, `*`) under HKLM and HKCU; Memory blocks on any value; Disk passes proxy switches only, and blocks on `BrowserExecutableFolder`;
- `save_print_rules`: the key rule (Ctrl+P, Ctrl+Shift+P, Ctrl+S and Ctrl+Shift+S stopped; Ctrl+F, Ctrl+C, Ctrl+V and Ctrl+plus kept), and the context menu's allowlist by item name;
- `status_shape`;
- `environment_args`:
  - the release and WebDriver configurations' arguments hold `msSmartScreenProtection` (Q1a);
  - with no `additionalBrowserArgs`, they equal `WRY_DEFAULT_ARGS`;
  - a proxy with no arguments is refused;
  - the test fails if `Cargo.lock` holds a wry other than 0.58.2.

### 7.3 Windows cargo tests (`tests/protection_windows.rs`, 8aa)

- **`fve_reads_runner_volumes`:** C: and D: read off (C: 0x00004004, D: 0x00000004 in run 2). The gate says not confirmed, `off`.
- **`fve_dll_from_system32_only`:**
  - an invalid `fveapi.dll` (a few bytes) is placed beside the test binary and in the working folder;
  - the reader still reads;
  - the shipping path check passes: the loaded module's path (`GetModuleFileNameW`) is System32's.
- **`resolved_volume_follows_junction`:** a junction from a temporary folder on C: to a folder on D:. The as-written volume and the as-resolved volume differ, and both are in the list.
- **`fve_guid_path`:** C: read by `\\?\Volume{GUID}`. It records whether the reading equals `\\.\C:`'s, and so whether every reading uses the GUID form (§1.5). A failure must map to `unknown`.
- **`letter_names_volume`:** C:'s letter maps to the GUID read, before and after the reading.
- **`shell_reader_values_elevated`:** the job runs elevated, so C: reads `VT_I4` 2. That covers the shell reader's code path on Windows.
- **`reading_time_limit`:** a reader made to hang is abandoned within its limit.

On the unencrypted runner these can fail only on the safe side. The rules that only a protected volume can test are tested by the units above with injected readers, and by the disk pass (LM28).

### 7.4 The runner as a memory-only PC, and the disk pass (8c, 8w)

**Stub mode** (every Desktop run, in Memory):
- **N15 (new):**
  - `copy` is `memory`, `reason` is `off` and `drive` is `C`;
  - the shell's log has `inPrivate=true`, the module's path checked, and the crash-report folder inside the web folder;
  - after the start, the web folder has no `File System` folder;
  - the start screen shows §5.1's line, and no notice.
- N1–N6, N8, N9, N13 and N14 run in Memory, unchanged. N6 works with the snapshot in the shell's memory (`desktop-session.md:960`).
- N12's first half (the notice before the first copy) moves to LM3, in the disk pass.

**The disk pass** (dispatch-only steps; the job runs elevated). It reuses the probe's code (d4-encryption-verification.md §7.6):
- **Set-up:**
  - a 2 GB VHDX on D:, NTFS;
  - BitLocker with used-space-only encryption and a password protector, random per run, masked and never printed;
  - the gate's own reader (`gate_probe`) waits until it reads "on";
  - it is mounted at `%LOCALAPPDATA%\app.uniiverse.desktop` as a mounted folder (`Add-PartitionAccessPath`), and given a drive letter too;
  - the app's launches set `TEMP` and `TMP` to `<letter>:\tmp`. The scans read that folder and the runner's own `%TEMP%`;
  - for LM28, a second VHDX of 1 GB, NTFS, without BitLocker and without a letter;
  - 8c's reset empties the mounted folder instead of removing it.
- **Runs:** local modes A and B (LM0–LM22), in Disk mode.
- **The profile stays on C:,** so `hasSnapshot` reads false (§2.2).
- **Clean-up:** an `if: always()` step detaches both VHDX files and deletes them.

**If BitLocker cannot run on the runner,** the disk pass gives no results, and phase 8 stops there for the main session to decide, as K8's gate does. A test-only switch that forces Disk mode is rejected in any build: it would be a way around a privacy gate.

**Local mode, new rows** (step B; markers random per run, in the four encodings; counts and booleans only). Their checks are written in 8ab's lane against the disk pass; 8w runs them with the rest:
- **LM23 — a Memory session leaves no member data on disk.**
  - Set-up: the mounted folder's access path is removed, so the app's folder is a plain folder on C:. The launch sets `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--enable-logging --v=1`.
  - Steps:
    - `copy` is `memory`, with `reason` `off`;
    - a sign-in;
    - markers written through the page into the copy, local storage, session storage, IndexedDB and Cache Storage (attach mode's `Runtime.evaluate`);
    - an OPFS write throws;
    - a member's picture is shown;
    - the Win32 helper sends Ctrl+S, Ctrl+P and Ctrl+Shift+S, and opens the context menu.
  - Expected, during the session and after every app process has exited:
    - no marker in §3.3's places;
    - no file under `image-cache\v1\private` or `tmp`;
    - no snapshot in the credential record;
    - InPrivate true; the variable's boolean true, and no `debug.log` in the web folder;
    - no dialog opened, no new file in Downloads or Documents, the log's counts show the stopped attempts, and the menu offered no Save As or Print item.

  This is LM17's memory clause, made a row.
- **LM24 — crash reports.**
  - In Memory, a renderer crash (`Page.crash` over the DevTools protocol). From the crash, the crash-report folder is polled every 250 ms: a dump must appear, then be gone within 2 minutes. None remains after exit, and no marker is found in §3.3's places. If the calibration adopted a switch that stops dumps (§3.4), the row asserts instead that no dump ever appears.
  - In the disk pass, the same crash's report stays inside the web folder (Q1a).
  - Then, in Memory, the helper starts a thread at address 0 in the shell. The row records, as booleans, whether a new file, and a marker, appeared in `%LOCALAPPDATA%\CrashDumps` or the WER queues. It does not fail on them (§3.4).
- **LM25 — Disk to Memory at a start.**
  - A Disk session writes a marker into its copy; the app closes.
  - `Suspend-BitLocker` is run on the VHDX.
  - At the next launch:
    - `copy` is `memory` with `reason` `suspended`, and `removed` is true;
    - the panel does not open by itself, and shows `suspended`'s `removed` text;
    - the old folder is gone within 60 s;
    - the record has no snapshot;
    - `image-cache\v1\private` is empty;
    - the marker is found nowhere on the VHDX's files.
- **LM26 — a change mid-session.**
  - A Disk session runs. `Suspend-BitLocker` is run on the VHDX; then the page asks for a member's picture not yet kept.
  - Within 10 s:
    - `changed` is true, with `reason` `suspended`;
    - the mid-session line shows `suspended`'s text;
    - that picture leaves no new file, and neither does a later one;
    - the credential record holds no snapshot.
  - After `Resume-BitLocker` and a relaunch: `copy` is `disk`, and the folder is kept.
- **LM27 — Memory to Disk.**
  - After LM23, the reset removes the plain folder, and the access path is added back.
  - At the next launch:
    - `copy` is `disk`;
    - the notice shows before the first copy;
    - the copy is made in the web folder on the VHDX.
- **LM28 — the gate's paths** (the disk pass). Each case expects `copy: memory` at its launch:
  - `<app>\image-cache` is a junction to `C:\gate-j`: reason `off`, drive `C`;
  - `TEMP` and `TMP` point to `C:\gate-t`: reason `off`, drive `C`;
  - the second VHDX, unencrypted and without a letter, is mounted at `<letter>:\tmp`, and `TEMP` points there: reason `off` (or `unknown`, if `fve_guid_path` showed that the GUID form does not read), drive null.

**Calibration, once** (from 8ab's lane, on `2.0/windows-check/p8-calibration-memory`; a throwaway commit, never merged; every run id recorded):
- **The calibration build** turns off `.incognito`, the InPrivate check's enforcement (keeping its log line), the crash deletion, and any adopted crash switch.
  - LM23 must fail on each store's marker: local storage, session storage, IndexedDB and Cache Storage. The file that held each is recorded. A store whose marker never reaches the disk is recorded, and the record drops its claim for that store.
  - LM24's dump must appear and stay.
  - The run scans, once, every file on C: and D: written after it started, except the job's workspace and the page file.
  - It measures `--disable-crash-reporter`, then `--disable-breakpad`, each with a renderer crash (§3.4).
- **A second launch,** with InPrivate off and the enforcement on, must show `blocked` and write no marker.
- **A third,** with everything on (a variable read only by that throwaway build), must pass.
- That is the evidence for §3.3's recalled storage, and for the scan.

**Measurements** (8w adds two to its two):
- a Memory start, launch to first page with the check, warm and cold, with 8ac's synthetic data, against §6.1's target. Within it: the gate's time inside the frame (§1.9's limits), the fresh folder's cost, and P, the bytes of members' pictures fetched;
- the whole app's memory in Memory, after an hour of use (scripted navigation, a pull every 3 minutes), against 400 MB.

Each is labelled "local: synthetic data, no network, no cold start".

### 7.5 The by-hand probe, kept as a regression check

- `examples/gate_probe.rs` runs the shipping reader. For each volume it prints:
  - the class;
  - the flags in hex;
  - the converted percentage;
  - the header after the call;
  - the shell's VARTYPE and value.

  It prints no names, and no paths beyond drive letters.
- **The `bitlocker_probe` input** (D5) runs it as each of its three readers, in each of its 13 states, beside its PowerShell readings. The input is at `desktop.yml:113-115` and the step at :496, on `2.0/phase-7-package-checks` (9771cde).
- **Pass:** `gate_probe`'s verdicts equal §7.2's table, for all 13 states and all three readers.
- **When:** by hand only, with no new job or trigger:
  - once in 8aa;
  - whenever the runner image's Windows changes;
  - before release.
- **The windows-11-arm job** (d4-encryption-verification.md §8.3) would add Windows 11 client before phase 8 closes. It needs the owner's approval; it is offered as optional (§8.4), and nothing here depends on it.

### 7.6 Real hardware (phase 18)

- **Before phase 18:** the owner's survey predicts the count (§6.5).
- **The owner's PC (A7):** the account menu shows its mode. The install check records its mode, its reason class and the shell reader's time, with no name.
- **Each member's PC, one at a time:** the same, at install. That gives the count against N, and the first evidence on Windows 10 and 11 client, Home, a TPM and Modern Standby.
- **Expected:**
  - device encryption with a Microsoft account confirms;
  - with only a local account, `clearKey`.
- **Back to the owner:** any PC that reads "confirmed" while Windows' own BitLocker page says otherwise; an install that would take memory-only PCs past N (§8.3).

### 7.7 The levels phase 8 can claim

| Claim | Level |
|---|---|
| fveapi's 13 states, read by the shipping reader | Tested on Windows (Server 2025, by hand) |
| The gate on the runner's volumes; N15; LM23–LM28 | Tested on Windows |
| The core | Tested locally, and in CI |
| Windows 10 and 11 client, Home, ARM64, a packaged build | Not tested before phases 16 and 18 (§7 rows) |

---

## 8. The owner

### 8.1 New questions, by the criteria

Checked against the register's criteria (`DECISION_REGISTER.md:9-28`) and ADR 0021's D4. Nothing in this design raises a new question. Two old ones are already the owner's (§8.2).

| # | Criterion | Here |
|---|---|---|
| 1 | Money | None. A paid plan would be (§8.3) |
| 2 | Accounts and secrets | None. The VHDX's password is random per run, and never printed |
| 3 | Production | None. Phase 9's counts reach production under D8, later |
| 4 | Lowers agreed security | No. It enforces ADR 0021's requirement. fveapi as the witness is the investigation's answer, under ADR 0020's high-risk review |
| 5 | Leaves out functionality | No. No field is withheld, and the app has no print or save function to lose (§3.10). ADR 0021:56 records that such a PC starts more slowly; the measured wait goes to the owner (§8.4), and a missed target returns (§8.3) |
| 6 | Irreversible | No |
| 7 | Riot | Crash reports stay on the PC, which keeps `RIOT_COMPLIANCE.md:47` true |
| 8 | Reserved wording | Only facts for Q1a. The owner words the notice |
| 9 | Standing rules | No new workflow, job, trigger, schedule or matrix. The disk pass is dispatch-only steps in the existing job (K9). The probe is D5's by-hand input. The windows-11-arm job would need the owner's approval, and is optional |

### 8.2 P8-M: ADR 0022's two questions, with recommended answers

**Why they are the owner's.**
- ADR 0022, an accepted record, gives both to him: "Two questions belong to the D4 investigation, which names both as the owner's product decisions" (:347); "Memory-only mode meets this record once both are settled" (:351; also :500).
- PLAN-phase8 8s ends "the owner decides (ADR 0022, decision 6)" (line 954), and d4-encryption-verification.md §6.4 calls each "a product decision for the owner".
- The register's criteria decide which new questions reach the owner. They do not take back a question a record already gave him, and a decision changes only through a new record.
- The second question is close to his own words: "before sensitive information is downloaded" (ADR 0021:13).

**The question,** one line in the owner report:
> Memory-only PCs (ADR 0022, decision 6): (1) WebView2 keeps the session in memory (InPrivate), with a new folder at each start, and its crash reports kept on the PC and deleted within 2 minutes of a crash; (2) every field is downloaded, into memory only, so the app shows what the website shows. Recommended: yes to both. Confirm, or say otherwise.

**Meanwhile.** Phase 8 builds (1); phases 8 and 9 build (2). Nothing waits. It is tracked as "8, then the owner before 18".

**When:** by phase 14, because Q1a's draft states both; at the latest before members install (phase 18).

**Other answers:**
- to (2), "not downloaded" or "display only" becomes a phase 9 catalogue rule for memory-only PCs, with §4.2's costs;
- to (1), such PCs would use the website instead of the app until a new design.

### 8.3 What returns to the owner

- **The high-risk review (RV-G1, RV-G2) rejects fveapi as a confirming witness.** That is ADR 0021:57's "not reliable" branch. The options (memory-only on every PC, D) return before phase 8 closes.
- **A Windows run or a member's PC shows "confirmed"** beside a state that is not fully on: at once.
- **More than N desktop sessions start in Memory with reason `unknown` in one day:** at once, as a likely change in fveapi across the fleet (ADR 0021:57). Every PC would then be memory-only, at ADR 0022:357-360's egress. The main session prepares a reader fix under the high-risk review.
- **More PCs than N run memory-only, or are predicted to** (ADR 0022): the survey's count before phase 18, and any install that would pass N.
- **Measurements show that a paid plan would be needed** (ADR 0022:303).
- **Phase 18's measuring run misses a start target,** the Memory start's included (ADR 0022:137; `PLAN.md:366`).
- **The memory target is missed after the levers:** at phase 13's exit (`PLAN.md:366`).
- **Store certification objects** to the undocumented call (D2).

### 8.4 Lines for the owner report (answers, one question, one request)

- **Can the app check encryption without administrator rights?**
  - Yes on the tested Windows, through an undocumented Windows interface that reads every state correctly. No documented interface works without an administrator.
  - The app trusts the interface only when every check passes, and treats any doubt as "not encrypted".
- **On a PC it cannot confirm, the app:**
  - keeps the team's data in memory, and loads it again at each start: about X s (8ac's figure, at most 10 s median), against about 1.5 s with the copy on disk;
  - keeps no web data on the drive, and deletes WebView2's crash reports within 2 minutes;
  - says why in one line, with what an administrator can do.

  Windows' own paging file, hibernation file and crash dumps remain outside the app's control.
- **The question (P8-M):** §8.2's line.
- **The request:** before phase 18, ask each member the three questions of §6.5, and send counts only. They predict how many PCs will keep data in memory. About 2–3 is what the egress allows (phase 8 settles it when it measures members' pictures). Members then install one at a time.
- **Optional:** approve the free windows-11-arm by-hand job (d4-encryption-verification.md §8.3), so that client Windows is read before phase 8 closes. Nothing waits on it.
- **It comes back to you if:**
  - the review rejects the interface;
  - a PC ever reads "encrypted" when it is not;
  - many PCs suddenly cannot be read at all;
  - more PCs need memory-only mode than the egress allows;
  - a paid plan would be needed;
  - a start or memory target is missed.

---

## 9. Review (11 Dec 2026)

Two adversarial reviews read the draft: one with a security lens (G1–G15), one with a product lens (16 findings). Each finding was checked against the code at c62be2b, the crates, the plans and the owner's words. All 31 are settled: 27 accepted (G1 in another form, G14 made stricter), 4 accepted in a narrower form (G2, G5, G10, G15), none rejected.

**Security (G1–G15)**

| Id | Severity | Settled | How |
|---|---|---|---|
| G1 | high | Accepted, in another form | Confirmed: phase 9 stores on-demand answers through W4 (`catalogue-privacy.md:591`), and the shell relays any `/api/desktop/` path (`server.rs:44`). Every relayed answer in a Disk process now carries `disk`, true only under a full confirming reading no older than 60 s with `changed` false; the copy worker writes W1–W4 only from such answers, and refuses them for the rest of the process once `changed` is seen; W5–W6 stay allowed; phase 9's copy-only routes are refused with `protectionChanged` or `protectionUnread`. Marking every answer replaces the suggested list of exempt routes, because phase 10's on-demand reads may come through the action call (`catalogue-privacy.md:848`). The claims of §0, §2.5 and K17 are restated (§2.4, §2.5; C). Tests: `relay_rules` (8ab); phase 9's W4 refusal and its Windows row (C) |
| G2 | medium | Accepted, narrower | Confirmed in the crates (wry-0.58.2 `src/lib.rs:1777-1778`, `src/webview2/mod.rs:683`; Tauri never sets `default_context_menus`). On every PC: an `AcceleratorKeyPressed` handler takes the browser's action from Ctrl+P, Ctrl+Shift+P, Ctrl+S and Ctrl+Shift+S; the context menu keeps an allowlist; `SaveAsUIShowing` is always cancelled (§3.2, §3.10). Narrower: not `.browser_accelerator_keys(false)`, which would also take find and zoom; and no Disk exception by destination, since the dialog's folder is unknown before it shows. Nothing of the app is lost (no `window.print`, no page handler for these keys; checked today). Tests: `save_print_rules`; LM23's steps |
| G3 | medium | Accepted | The crash-report folder is judged when the environment exists, before the window. Outside the web folder: in Disk its volume joins the gate (item 7), and an unconfirmed one blocks; in Memory it blocks. Unreadable blocks in both modes. The residual branch is removed; the runner showing it outside stops phase 8 for the main session (§3.4). Test: `crash_folder_rules` |
| G4 | medium | Accepted | Deletion also every 60 s in Memory; Q1a and §3.4 state that a deleted report can stay in free space on an unencrypted drive; LM24 polls every 250 ms and requires the dump to appear, and the calibration (deletion off) must keep it; `--disable-crash-reporter` and `--disable-breakpad` are measured once and adopted in Memory only beside the deletion, if clean (§3.4, §7.4) |
| G5 | medium | Accepted, narrower | On the tested runtime WebView2 already ignores the variable when the app passes arguments, and wry always does (`webdriver-build.mjs:6-8`, run 48445835574); the policies are unverified. The four variables are removed at the top of `main` and logged; `AdditionalBrowserArguments` and `BrowserExecutableFolder` block Memory starts with any value, and Disk starts with anything but proxy switches. Narrower: `ReleaseChannels` and `ChannelSearchKind` are logged, not blocking; they choose a channel, not where it writes. The WebDriver build keeps its port in its own configuration, so its checks are unaffected (§3.2). Tests: `environment_overrides`; LM23 launches with the variable set |
| G6 | medium | Accepted | `keep_snapshot` needs Disk, not blocked, `changed` false, and a full reading no older than 60 s confirming the profile's volumes, evaluated in every `fit` and `update_if`; the profile's volumes are read in every reading. §2.2 now says the snapshot is the whole `Session` (`permissions.ts:6-34`). `keep_snapshot_rules` extended |
| G7 | medium | Accepted | 0x2 and 0x8000, the only low bits neither required, refused nor seen, now refuse as `unknown`; bits at 0x10000 and above stay ignored and logged. Re-checked today by script: all 21 readings, and 393,216 patterns (§1.4, §1.6). `predicate_bits` and `reasons_cover_predicate` changed |
| G8 | medium | Accepted | `inprivate_rules`; `session_status` and `sign_in` wait up to 5 s for the InPrivate result, and no result blocks; the calibration turns off both `.incognito` and the enforcement, and a second launch (InPrivate off, enforcement on) must show `blocked` with no marker (§3.2, §7.4) |
| G9 | medium | Accepted | The letter rule is written down: only an exact `X:\` entry is a letter (§2.1). Units `letter_rules`, `gate_paths`, `replan_on_web_folder`; LM28 in the disk pass: a junction to C:, `TEMP` on C:, an unencrypted unlettered volume mounted in a folder |
| G10 | medium | Accepted, narrower | The calibration must fail on each store's marker, and records the file; a session storage marker is added (the page writes session storage: `encounters-view.tsx:191`, `mobile-nav.tsx:523`), and session storage joins §2.5's residual; the scan adds `%LOCALAPPDATA%\CrashDumps`, the WER queues, `%SystemRoot%\Temp` and the crash-report folder; no answer can enter the HTTP cache (images `no-store`; server answers by IPC). Narrower: the scan of every new file on C: and D: runs once, in the calibration, not in every run |
| G11 | low | Accepted | The mode may rest on fveapi, but every write of member data needs a full reading: the shell's answer or its 5 s limit. A veto then sets `changed` before the first write (§1.4, §1.9, §2.4) |
| G12 | low | Accepted | `GetVolumeNameForVolumeMountPointW("X:\")` must give the GUID checked, just before and after each reading; the GUID form is used for every reading if `fve_guid_path` shows it reads (§1.5). Test: `letter_rules`. As built, the GUID name is bound the same way (RV-G2-A1, §1.5): tests `guid_name_rules`, `guid_name_redefined_through_the_reading`; on Windows, `fve_guid_name_defined_in_session` |
| G13 | low | Accepted | `SetDefaultDllDirectories` first in `main`; fveapi loaded before the shell's thread; `GetModuleFileNameW` must be System32's, or no reading (§1.5). Test: `module_path_rules` |
| G14 | low | Accepted, made stricter | When a gate volume lies off the system volume, the system volume must classify as on or `off`: 0x400, as suggested, and also `converting`, `decrypting` and no reading refuse, since auto-unlock keys there are readable while parts are plaintext (recalled). The runner's C: reads off, so the disk pass is unaffected (§2.1). In `decide_volumes` |
| G15 | low | Accepted, narrower | §2.3 reads the per-program `LocalDumps` keys, with `%LOCALAPPDATA%\CrashDumps` as the default. LM24 crashes the shell once and records what appears, as booleans; it does not fail on it. Q1a states that Windows may keep and send a report of the app's own crash (with WER-EXCLUSION). Narrower: a recorded observation, not a gate, since the app sets no exclusion whose effect it would test |

**Product (16 findings)**

| Id | Severity | Settled | How |
|---|---|---|---|
| OWNER-QUESTIONS | high | Accepted | ADR 0022:347-351 and :500, an accepted record, give both questions to the owner; the criteria decide new questions and do not take back given ones. P8-M asks both with recommended answers, tracked "8, then the owner before 18"; phase 8 builds the recommendation, and nothing waits (§8.2; A18, A19, D1) |
| START-TARGET | high | Accepted | Target ≤ 10 s median and ≤ 15 s p95 at 10 Mbit/s, with the check and the full sync, cold functions counted; 8ac may lower it, never raise it. The empty-schema image is the default. A fresh folder per start stays only while the start and the frame meet their targets. §8.3 gains ADR 0022:137 and `PLAN.md:366`; the owner report states the measured wait; §8.1's row 5 rewritten (§3.1, §3.5, §6.1) |
| COUNT-TIMING | high | Accepted | A survey before phase 18, three questions, counts only; members install one at a time, and an install that would pass N waits for the owner; the lever is pulled if the predicted count reaches N − 1; B1's timing corrected; A7's steps gain the questions; the windows-11-arm job offered as optional (§6.5, §7.6, §8.4; B1, B7) |
| N-PICTURES | high | Accepted | N = floor((96 − pulls − p90) ÷ (12 + 3 × P)), P = 2 MB until 8w measures it: about 2–3 (1–4). Avatars as the 288 px WebP copy in Memory. K17 and risk 8 state the new N, and premise 8 its formula (§6.3, §6.5; A4, A5, C) |
| MIDSESSION-SUSPENDED | medium | Accepted | The mid-session text depends on the reason, with `suspended`'s own; phase 12's lock gains a `protectionChanged` row with that text and no Try again; only a refusing reading sets `changed`, and a failed one holds its write (§2.5, §5.4; A19) |
| REMOVED-PANEL | medium | Accepted | The wipe advice, and opening by itself, only for `off` and `decrypting`; the neutral text for the rest; the cost of a transient failure states the second notice (§2.6, §5.3) |
| MEMORY-HOUR | medium | Accepted | Measured after an hour with a pull every 3 minutes; 8ac prints PGlite's WAL and buffer settings and the memory file system's size (its defaults checked today); lever 1 lowers the WAL; a miss after the levers goes to the owner at phase 13's exit (§6.2) |
| FLEET-FLIP | medium | Accepted | Memory starts counted by reason class; more than N sessions with `unknown` in a day go to the owner at once; the paid-plan trigger added; at the limit the server never refuses a start; risk 6 states the fleet-wide case (§6.4, §8.3; A5) |
| NOT-ENCRYPTED-CLAIM | medium | Accepted | The panel says Windows "may still save parts of the app's memory on the drive"; "which may not be encrypted" in §3.9, Q1a and the register (§5.2; A18, B4, B6) |
| STEPS-HOME-WIN10 | medium | Accepted | The firmware sentence leaves the panel, and stays in INSTALL.md with the "BIOS Mode: UEFI" condition; `off` ends with "If neither is there, Windows cannot encrypt this PC's drive"; Home commands for `suspended` (`manage-bde -protectors -enable`) and `converting` (`manage-bde -resume`); RV-X confirms them (§5.2, §5.7; A16) |
| DISK-NOTICE-OVERCLAIM | medium | Accepted | "taken out of the PC, the drive cannot be read. On the PC itself, the copy is as safe as your Windows sign-in." (§5.5) |
| DOWNLOADS-GATE | medium | Accepted | Dropped: the download gate, the `downloads` field, `downloads_rules`, the export's e2e and website text, and the AW4 change. The export holds references, dates and keyed hashes, "nothing that names anyone" (`ledger.ts:153-185`); a future export of member-visible data meets the gate in its own design. G2's Save As and Print rule covers page content (§3.10) |
| CRITICAL-PATH | medium | Accepted | About 2–3 days on the critical path: 8o's and 8u's shares, 8w's runs and the hour's measurement, and RV-G2's fixes with RV-E's. LM23–LM28's checks and the calibration are written in 8ab's lane, off the path. RV-G2 is at wave 4 everywhere (§11; A5, A16) |
| SHELL-WAIT | low | Accepted | The mode waits for fveapi up to 2 s, then the shell 250 ms more; with G11, a later answer still guards the first write; the measurement-based choice is dropped; phase 18's install check logs the shell's time (§1.9) |
| RECHECK-TRIGGERS | low | Accepted | No timer, resume detector or focus trigger: every write of member data reads first (60 s freshness); the panel reads when it opens; `recheck_triggers` becomes `write_freshness`; LM26 brings the change about through a picture (§2.4, §7.4) |
| WER-EXCLUSION | low | Accepted | `WerAddExcludedApplication` is removed everywhere (§0, §3.4, 8ab, §3.8, B3, phase 16's row); Q1a states that Windows may keep and send a report of the app's own crash (§3.4; A18) |

---

## 10. To apply

**How to read this section:**
- **Apply `certification-account.md`'s "To apply" first.** This section is written to follow it: the letters after its 8z (8aa, 8ab, 8ac), the rows after its LM22 (LM23–LM28), and the anchors it changes (the third wave, the critical path, 8w's row count, 8x's register line, Q1a's facts, P8-C) are quoted here as they read once it is applied. Each such anchor says so.
- Each change gives its anchor, quoted exactly, and the line it is on today, before either section is applied. Every anchor was checked on 11 Dec 2026 to occur exactly once in the file as it will stand when the change is made.
- Fenced blocks hold the exact text, with the indentation it must have in the file. `~~~text` blocks show text to find; `~~~markdown` blocks show text to insert, or to put in its place.
- A is for the integrator (`PLAN-phase8.md`). B is for 8x (the register). C is for `phase9-brief-additions.md`. D lists other files.

### A. `/home/user/p8-designs/PLAN-phase8.md`

**A1 · Basis.** After the bullet that begins `- ADR 0022 (the desktop requires the internet; accepted 11 Dec 2026)` (line 5), insert:

~~~markdown
- The encryption gate's design, `encryption-gate.md` (D4 under ADR 0021), from the Windows probe runs 48715209807 and 48727364691 of 11 Dec 2026, revised after its security and product reviews. It decides what confirms a drive's protection, and how a PC whose protection is not confirmed keeps member data in memory only. K17 and K18 carry it into this plan; P8-M (§6) puts ADR 0022's two questions about it to the owner.
~~~

**A2 · Corrections.** After the line ending "This shapes K3's note." (line 29; item 9's last line), insert, after one blank line:

~~~markdown
10. **The Windows runner is a memory-only PC.** Its C: and D: are not encrypted: fveapi read off on both (probe run 48727364691). Under the encryption gate (K17), every launch on the runner keeps member data in memory, unless a check mounts an encrypted volume at the app's folder (K18's disk pass). Local modes A and B test the copy on disk, so they run on that volume.
11. **Tauri accepts a WebView2 environment the app makes.** `WebviewWindowBuilder::with_environment` (tauri-2.13.0 `webview_window.rs:1476`, Windows with wry) hands wry an environment, and wry then skips its own `create_environment` (wry-0.58.2 `src/webview2/mod.rs:145`). So the window's `additionalBrowserArgs` and `data_directory` no longer reach WebView2 through wry. The shell's environment (8ab) copies both, and turns on WebView2's custom crash reporting, for which Tauri has no setting of its own (register D4, "Crash reports").
~~~

**A3 · Record numbers.** Seven replacements.

(a) Correction 4 (line 15). Find:

~~~text
0023, 0024 and 0025 at the time of writing (K14), unless the encryption check's record or a phase 9 record lands first. The plan names them by role: the sessions record, the folders record and the P8-R record.
~~~

Replace with:

~~~markdown
0023, 0024, 0025 and 0026 at the time of writing (K14), unless a phase 9 record lands first. The plan names them by role: the sessions record, the folders record, the protection record and the P8-R record.
~~~

(b) K14's resolution (lines 388–393). Find:

~~~text
- **Resolution.** Phase 8 writes three records, each with the next free number when 8x writes it:
  - the sessions record, sign-in and sessions (0023 at the time of writing);
  - the folders record, web folders and D4 (0024);
  - the P8-R record, only after the owner answers P8-R (0025).

  A record written first elsewhere (the encryption check's, ADR 0021's D4, or phase 9's) moves these numbers on. 8x then updates the pointers it writes.
~~~

Replace with:

~~~markdown
- **Resolution.** Phase 8 writes four records, each with the next free number when 8x writes it:
  - the sessions record, sign-in and sessions (0023 at the time of writing);
  - the folders record, web folders and D4 (0024);
  - the protection record, the encryption gate and memory-only mode (0025; K17);
  - the P8-R record, only after the owner answers P8-R (0026).

  A record written first elsewhere (phase 9's, for example) moves these numbers on. 8x then updates the pointers it writes. P8-M's answer, if it differs from the recommendation, amends the protection record.
~~~

(c) K14's Why (line 396). Find `0023–0025 are the numbers unless the encryption check's record or a phase 9 record lands first`. Replace with `0023–0026 are the numbers unless a phase 9 record lands first`.

(d) §5's opening (line 1146). Find `("Amended by" the sessions record or the folders record, with its number)`. Replace with `("Amended by" the sessions record, the folders record or the protection record, with its number)`.

(e) The same paragraph. Find `0023, 0024 and 0025 at the time of writing.`. Replace with `0023, 0024, 0025 and 0026 at the time of writing.`.

(f) §5 (line 1152). Find `**The P8-R record (0025):`. Replace with `**The P8-R record (0026):`.

(g) 8x (line 1096). Find `the sessions record and the folders record, with the next free numbers (K14; 0023 and 0024 at the time of writing)`. Replace with `the sessions record, the folders record and the protection record, with the next free numbers (K14; 0023, 0024 and 0025 at the time of writing)`.

**A4 · K17 and K18.** After K16's last line, `- **Why.** It means fewer conflicts in one large file, and the test sits where both sides already exist.` (line 415), and before the `---` above `## 2. Order of work`, insert, after one blank line:

~~~markdown
**K17. The encryption gate: what confirms a drive's protection, and memory-only mode (ADR 0021's D4).**
- **The question.**
  - ADR 0021 enforces D4's addition 1: member data reaches a PC's disk only where the drive's protection is confirmed. local-protection §3.9 only advised, and 8s left two questions open (`d4-encryption-verification.md` §6.4).
  - The Windows probe settled what a member's process can read (runs 48715209807 and 48727364691, windows-2025):
    - the shell property `System.Volume.BitLockerProtection` gives values only to an elevated process, and then reads exactly 1 only for the fully protected states. A standard user and an administrator's UAC-filtered process got `VT_EMPTY` in every state;
    - fveapi's undocumented `FveGetStatusW` gave both unelevated readers every one of the 13 states correctly;
    - WMI, `manage-bde` and `Get-BitLockerVolume` refuse unelevated readers.
- **Resolution: fveapi confirms; the shell property can only veto** (`encryption-gate.md` §1).
  - **A volume is confirmed** only if:
    - `FveGetStatusW`, from System32's `fveapi.dll` with its loaded path checked, gives a reading that passes the structure checks;
    - its flags hold 0x1109, none of 0x2CF4, and neither 0x2 nor 0x8000, the two low bits never seen;
    - the drive letter still names the volume read, before and after the reading;
    - the shell property, where it gives a value, reads `VT_I4` 1.
  - **The gate confirms** only if every gate volume is confirmed, as written and as resolved: the app's folder, `webview`, `image-cache`, `%TEMP%`, `LocalCache` when packaged, the web folder the start chooses, and, in Disk, WebView2's crash-report folder when it lies outside the web folder. When one of them lies off the system volume, the system volume must read on or off: a key in the clear there unlocks the rest (`encryption-gate.md` §2.1).
  - **Anything else is "not confirmed":** no reading, a refusal, a veto, a path that cannot be resolved, a share, an empty list, or 2 s without fveapi's answer at start.
  - `SetDefaultDllDirectories` runs first in `main`, and `fveapi.dll` loads from System32 only.
- **The two modes.** Every start reads before any member data is downloaded or written, and before the window is built. The mode waits for fveapi at most 2 s, and for the shell at most 250 ms more.
  - **Disk** (confirmed): as the rest of this plan describes, with two conditions:
    - every write of member data (the credential record's snapshot, a member's picture, an answer the page's copy may store) needs a full confirming reading no older than 60 s: fveapi's, and the shell's answer or its 5 s limit;
    - the credential record keeps its snapshot only if the profile's AppData volumes are confirmed too.
  - **Memory** (not confirmed), built by 8ab:
    - a fresh WebView2 folder in InPrivate mode at each start. A start is blocked if InPrivate, the crash-report folder or WebView2's overrides cannot be confirmed;
    - the copy in PGlite's memory file system, opened from an empty-schema image;
    - members' pictures in the shell's memory;
    - no snapshot in the credential record;
    - crash reports kept on the PC, and deleted every 60 s and within 2 minutes of a crash;
    - the route pattern in memory.

    `session_status` reports the mode, the reason and the drive, and the page explains it in one line that cannot be dismissed (8s, 8u).
  - **On every PC,** the shell makes WebView2's environment, with custom crash reporting (correction 11), and the web view's Save As and Print are off: they could write page content to any drive.
- **A change mid-session.** A reading that refuses sets `changed`: from then on no new member data from the server reaches the disk (every relayed answer is marked `disk: false`, and phase 9's copy-only routes are refused with `protectionChanged`), and the next start condemns the folder. A reading that fails holds only the write it guards. There is no timer: the next write reads first.
- **ADR 0022's two questions** (decision 6) are the owner's (ADR 0022:347-351). P8-M (§6) asks them with answers recommended, and this plan builds the recommendation meanwhile:
  - WebView2's storage stays off the disk through InPrivate mode, a fresh folder at each start, and the crash reports' deletion;
  - the most sensitive fields are downloaded like the rest, into memory only.
- **Cost.** A Memory start's target is ≤ 10 s median and ≤ 15 s p95 at 10 Mbit/s, with the check and the full sync (8ac may lower it). Memory is measured after an hour of use, against 400 MB. With members' pictures counted, ADR 0022's bound N is about 2–3, not about 4 (`encryption-gate.md` §6.5).
- **Why.**
  - A gate on the shell property alone, or on fveapi as a veto only, would never confirm for the app on the tested Windows. Every PC would run memory-only: more than ADR 0022's bound.
  - fveapi read all 13 states correctly for both unelevated readers, and the predicate refuses every state that is not fully on. A wrong "confirmed" would need Windows to change fveapi's structure or the meaning of its flags.
  - Against that: the structure checks, the shell's veto, the by-hand probe (re-run when the runner image changes, and before release) and each PC's report at install.
  - Every failure lands on "not confirmed", which costs speed, never protection. A failure across the fleet shows in phase 9's daily count as Memory starts with reason `unknown`, and goes to the owner at once.

**K18. The Windows runner is a memory-only PC; the copy on disk is tested on an encrypted volume (the disk pass).**
- **The conflict.** Local modes A and B, LM9, LM13–LM17, LM21 and LM22 test the copy and the folder on disk. On the runner the gate chooses Memory (correction 10), so they would test nothing of the disk.
- **Resolution.**
  - **Stub mode runs as the runner is,** in Memory. N15 (new) asserts it. N12's first half moves to LM3, because the notice shows only in Disk mode.
  - **The disk pass** (8c; dispatch-only steps):
    - a BitLocker-encrypted VHDX (used space only, with a password protector that is random per run and never printed) is mounted at the app's folder as a mounted folder, not a junction, and also given a drive letter;
    - the app's launches set `TEMP` and `TMP` to a folder on it;
    - local modes A and B (LM0–LM22) run there, in Disk mode.
  - **The profile stays on C:,** so in the disk pass the record keeps no snapshot, and the page's start rows 10–14 wait for the check, as ADR 0022 has them.
  - **LM23–LM28** test Memory mode, crash reports, the changes between modes and the gate's paths. Their checks are written in 8ab's lane, and 8w runs them. A calibration run with InPrivate off must make LM23 fail on each store's marker.
  - **If BitLocker cannot run on the runner,** the disk pass gives no results, and phase 8 stops there for the main session to decide, as K8's gate does. A test-only switch that forces Disk mode in any build is rejected.
- **Why.**
  - A test-only switch would be a way around a privacy gate.
  - A mounted folder is the only layout in which both the path as written and the path as resolved lie on the encrypted volume. A junction from C: reads "not confirmed", correctly.
~~~

**A5 · Lane G, dependencies, waves, critical path, risks.**

(a) The lanes table. After the row that begins `| Page (P) |` (line 442), insert:

~~~markdown
| Protection (G) | `/home/user/uniiverse-p8g` | `2.0/phase-8-protection` | 8aa, 8ab, 8ac | 8aa now, off windows-ci (8acfd90 or later) | 8ab: 8o, and 8c's disk pass for its Windows rows. 8ac: M1 |
~~~

(b) Dependencies. Find `- **F:** 8n → 8o (with 8k and 8c) → 8p. 8q needs 8j and 8g.` (line 449). Replace with `- **F:** 8n → 8o (with 8k, 8c and 8aa) → 8p. 8q needs 8j and 8g.`.

(c) After the line that begins `- **P:**` (line 450), insert:

~~~markdown
- **G:** 8aa before 8o. 8ab needs 8o. 8ac needs M1.
~~~

(d) Find `- **Phase branch:** 8w needs all of them; then 8x; then 8y.` (line 451). Replace with `- **Phase branch:** 8w needs all of them, 8ab included; then 8x; then 8y.`.

(e) Waves:
- line 455: find `8a and 8b (H), 8j (N) and 8n (F), each dispatched`; replace with `8a and 8b (H), 8j (N), 8n (F) and 8aa (G), each dispatched`;
- line 456: find `H, N and F merge it forward (bringing 7s, 7q and 7o) and dispatch once each.`; replace with `H, N, F and G merge it forward (bringing 7s, 7q and 7o) and dispatch once each.`;
- line 457: find `8a–8c, 8d–8e, 8j, 8n, 8r.`; replace with `8a–8c, 8d–8e, 8j, 8n, 8r, 8aa and 8ac.`;
- line 459, as `certification-account.md`'s A4 leaves it (the text is the same before it): find `8o–8q, 8v, then 8u after 8p.`; replace with `8o–8q, 8v, 8ab beside 8p, then 8u after 8p.`;
- line 460: find `the panels RV-S3, RV-D, RV-X and RV-E`; replace with `the panels RV-S3, RV-D, RV-G2, RV-X and RV-E`.

(f) The critical path. After the line that begins `- M1 → 8d → 8e → 8f → 8g` (line 464; `certification-account.md`'s A4 extends it), insert:

~~~markdown
- 8ab runs beside 8p and 8u, after 8o, and 8w waits for it. It stays off the critical path while 8p and 8u together take at least as long as it does (about 4–4.5 agent-days). The gate still adds about 2–3 days to the first chain: 8o's reading before the check, 8u's protection line, 8w's new rows and the hour's measurement, and RV-G2's fixes beside RV-E's (`encryption-gate.md` §11).
~~~

(g) Risks. After risk 5 (the line that begins `5. **The runner differs from members' PCs.**`, line 474), insert:

~~~markdown
6. **fveapi is undocumented.** A Windows update could change its structure or its flags. The structure checks turn a changed structure into "not confirmed", which costs speed, not protection; across the fleet it would make every PC memory-only, at ADR 0022's highest egress. Phase 9's daily count shows it as Memory starts with reason `unknown`: more than N such sessions in a day go to the owner at once. The by-hand probe is re-run when the runner image's Windows changes, and before release. A "confirmed" beside a state that is not fully on goes to the owner at once (K17).
7. **Memory-only PCs may be slow or heavy.** A Memory start downloads the copy and members' pictures at every launch, against a target of ≤ 10 s median. The in-memory copy holds PostgreSQL's own files and its WAL (the demo copy is 65.6 MB on disk for 277 games), against the 400 MB whole-app target after an hour. 8ac measures both in wave 1, before 8ab builds on it. The levers: PGlite's settings, then phase 9's smaller first snapshot.
8. **More PCs than N may be memory-only.** With members' pictures counted, N is about 2–3. A survey before phase 18 predicts the count, members install one at a time, and the smaller first snapshot is pulled before phase 18 if the prediction reaches N − 1 (`encryption-gate.md` §6.5).
~~~

**A6 · 8c.**

(a) Files. After the bullet on line 543, which begins:

~~~text
  - **`native-check-win32.cs` and its test:**
~~~

insert:

~~~markdown
  - **The disk pass (K18),** in `native-check-local.mjs` and `desktop.yml`'s dispatch-only steps; the job runs elevated. It reuses the BitLocker probe's code (`d4-encryption-verification.md` §7.6):
    - before local mode A:
      - create a 2 GB VHDX on D:, and format it NTFS;
      - turn BitLocker on, with used-space-only encryption and a password protector, random per run, held in memory, masked and never printed;
      - wait until `gate_probe` (8aa) reads it as on;
      - create a second VHDX of 1 GB, NTFS, without BitLocker and without a drive letter, for LM28;
    - mount the first at `%LOCALAPPDATA%\app.uniiverse.desktop` as a mounted folder (`Add-PartitionAccessPath`), and give it a drive letter too;
    - the app's launches set `TEMP` and `TMP` to `<letter>:\tmp`. The scans read that folder as well as the runner's own `%TEMP%`;
    - the reset empties the mounted folder instead of removing it, and never removes the mount point;
    - the rows that need Memory (LM23, and LM24's Memory half) remove the access path first, so that the app's folder is a plain folder on C:. LM27 removes that plain folder, and adds the access path back to an empty folder of the same name;
    - an `if: always()` step detaches both VHDX files and deletes them.
  - **The helper** also:
    - reports `hasSnapshot`: whether the credential record holds a snapshot, as a boolean;
    - sends Ctrl+S, Ctrl+P and Ctrl+Shift+S to the window, opens its context menu, and reports the menu's items by name (LM23);
    - starts a thread at address 0 in the shell, for LM24's recorded observation.
~~~

(b) Tests. After `    - F0;` (line 549), insert:

~~~markdown
    - the disk pass: the status reads `copy: "disk"` with the mounted folder, and `copy: "memory"` with `reason: "off"` once the access path is removed;
~~~

**A7 · Lane G's section.** Before the line `### Phase branch` (line 1045), insert, followed by one blank line:

~~~markdown
### Protection lane (G)

**8aa. The protection reader.** Wave 0, off windows-ci; merged forward at M1. Applies K17 (`encryption-gate.md` §1–§2).
- **Files:**
  - **`src-tauri/src/protection.rs` (new).**
    - **The platform-free core:**
      - `classify(flags)`: `REQUIRED` 0x1109, `REFUSED` 0x2CF4 and `UNSEEN_LOW` 0x8002, and the reasons `off`, `clearKey`, `converting`, `decrypting`, `suspended`, `locked` and `unknown` (§1.4, §1.6);
      - the structure checks (§1.5);
      - `fuse(fve, shell)` (§1.4);
      - `decide(volumes)`, with the system volume's condition (§2.1);
      - the gate list, items 1–7, each as written and as resolved, and the letter rule: only an exact `X:\` mount name is a drive letter (§2.1).
    - **On Windows:**
      - **the loading:** `SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32 | LOAD_LIBRARY_SEARCH_APPLICATION_DIR)` first in `main`, before any thread starts; `LoadLibraryExW` with `LOAD_LIBRARY_SEARCH_SYSTEM32`, before the shell reader's thread starts; the loaded module's path (`GetModuleFileNameW`) must be System32's;
      - **the fveapi reader:** a 4,096-byte buffer with sentinels; `S_OK` only; the GUID form for every reading if `fve_guid_path` shows that it reads, otherwise `\\.\X:`, with `GetVolumeNameForVolumeMountPointW("X:\")` naming the volume just before and just after the reading, and, as built, the GUID name bound to the same volume (RV-G2-A1, §1.5);
      - **the shell reader:** one STA thread; `PSGetPropertyKeyFromName`, which must give `{2d15a9a1-a556-4189-91ad-027458f11a07}` 1717; a new `SHCreateItemFromParsingName` for each reading;
      - **volume resolution:** as written and as resolved, deduplicated by volume GUID. A UNC path, a remote drive and a path that does not resolve are not confirmed;
      - **the residual places:** paging files, hibernation, crash dumps, and the per-program `LocalDumps` keys (§2.3);
      - **time limits:** at start, the mode waits for fveapi at most 2 s and for the shell at most 250 ms more, and the shell's answer within 5 s still completes the reading; later readings, 5 s for each reader. Each reader runs on a thread of its own;
      - `Protection::read(paths)` never panics, and never blocks past its limit.
    - **Logs:** classes, counts, drive letters and flags in hex only; never a path beyond a drive letter, or a volume GUID (§1.10).
  - **`Cargo.toml`:** a direct `windows = "0.62"` dependency for Windows (0.62.2 is already locked through webview2-com). Its features are `d4-encryption-verification.md` §6.7's, plus `Win32_System_LibraryLoader` and `Win32_System_Registry`.
  - **`examples/gate_probe.rs`:** runs the shipping reader. For each volume it prints the class, the flags in hex, the converted percentage, the header after the call, and the shell's VARTYPE and value. It prints no names, and no paths beyond drive letters.
  - **The by-hand probe** (the `bitlocker_probe` input, D5) gains a run of `gate_probe` as each of its readers, in each state.
- **Tests** (`encryption-gate.md` §7.2, §7.3):
  - `classify_every_observed_state`: the 13 states of runs 1 and 2, and windows_exporter's eight Windows 11 readings, each to its verdict;
  - `predicate_bits` and `reasons_cover_predicate`;
  - `structure_checks`, `module_path_rules`, `letter_rules`, `guid_name_rules` (as built, RV-G2-A1), `fuse_matrix`, `decide_volumes`, `gate_paths`, `start_limit`;
  - on Windows (`tests/protection_windows.rs`):
    - `fve_reads_runner_volumes`;
    - `fve_dll_from_system32_only`: an invalid `fveapi.dll` beside the test binary and in the working folder is not loaded, and the module's path check passes;
    - `resolved_volume_follows_junction`;
    - `fve_guid_path`;
    - `letter_names_volume`;
    - `shell_reader_values_elevated`;
    - `reading_time_limit`.
- **Windows:**
  - `cargo test` on `2.0/windows-check/p8-protection`, and the job's stub mode, which shows the app starts with `SetDefaultDllDirectories` in place;
  - then one by-hand probe run with `gate_probe`. Its verdicts must equal the probe's 13 rows, for all three readers. It also settles the structure checks that wait on it (`encryption-gate.md` §1.5).
- **Level:** Tested on Windows (the runner's volumes; the 13 states through `gate_probe`); the core Tested locally.
- **Review:** RV-G1.

**8ab. Memory-only mode in the shell.** Wave 3, after 8o, beside 8p. Applies K17 (`encryption-gate.md` §2–§3).
- **Files:**
  - **`main.rs`:** after 8aa's `SetDefaultDllDirectories`, and before any thread starts, `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`, `WEBVIEW2_BROWSER_EXECUTABLE_FOLDER`, `WEBVIEW2_RELEASE_CHANNELS` and `WEBVIEW2_CHANNEL_SEARCH_KIND` are removed from the process's environment, each logged as a boolean. `WEBVIEW2_USER_DATA_FOLDER` stays, for 8o's folder check (§3.2).
  - **`src-tauri/src/webview_env.rs` (new).** It makes the WebView2 environment for the window on every PC, on the main thread, as wry's `create_environment` does (wry-0.58.2 `src/webview2/mod.rs:332-410`):
    - the folder;
    - the window's `additionalBrowserArgs` if the configuration sets them, otherwise wry's defaults (`WRY_DEFAULT_ARGS`, `webdriver-build.mjs:33`). A proxy with no arguments is refused;
    - extensions off;
    - the user's language;
    - the default scroll bar style;
    - `set_is_custom_crash_reporting_enabled(true)` (webview2-com-0.39.1 `options.rs:217`).

    Before it, the WebView2 policies `AdditionalBrowserArguments` and `BrowserExecutableFolder` are read under `HKLM`, then `HKCU`, with the value names the executable's file name, the AUMID when packaged, and `*`. In Memory any value blocks the start. In Disk, a `BrowserExecutableFolder` value blocks it, and so do arguments other than the proxy switches. `ReleaseChannels` and `ChannelSearchKind` are logged only (§3.2). `Cargo.toml` adds the `windows` feature `Win32_Globalization`.
  - **`window.rs`:**
    - the builder gets `.with_environment(env)` and `.incognito(mode == Memory)`. `.data_directory` stays, as the web context's key;
    - after `build()`, in Memory, `ICoreWebView2_13::Profile().IsInPrivateModeEnabled()` must read true within 5 s. Otherwise the protection state is `blocked`. wry skips InPrivate silently when the environment lacks `ICoreWebView2Environment10` (`src/webview2/mod.rs:440`). `session_status` and `sign_in` wait for the result, up to 5 s, as they wait for 8o's folder check;
    - **Save As and Print off on every PC,** through `with_webview` (§3.2, §3.10): an `AcceleratorKeyPressed` handler takes the browser's action from Ctrl+P, Ctrl+Shift+P, Ctrl+S and Ctrl+Shift+S; a `ContextMenuRequested` handler keeps only cut, copy, paste, paste as plain text, select all, undo and redo, as commands (without `ICoreWebView2_11`, default context menus are off; as built, RV-G2-B1: §3.2); a `SaveAsUIShowing` handler cancels every time. Each stopped attempt is counted in the log.
  - **`web_folder.rs`:** in Disk, the chosen folder is resolved again before the builder. If it lies on a volume that is not confirmed, the start plans again in Memory.
  - **Crash reports** (§3.4):
    - the crash-report folder (`FailureReportFolderPath`, `ICoreWebView2Environment11`) is judged once the environment exists, before the window. Outside the web folder, in Disk, its volume joins the gate, and one that is not confirmed blocks the start; in Memory, outside blocks the start. Unreadable blocks in both modes;
    - in Memory, a `ProcessFailed` handler deletes what lies under that folder at +5 s, +30 s and +120 s; the same deletion runs every 60 s, and at exit. It follows no link, and logs counts only. As built (RV-G2-C1: §3.4), a Disk process runs the same deletions once its copy may not stay.
  - **`session.rs`:** `keep_snapshot` holds only in Disk, not blocked, with `changed` false, under a full reading no older than 60 s that confirms the profile's volumes (`%LOCALAPPDATA%`, `%APPDATA%`). It is evaluated in every `fit` and `update_if`. Otherwise `fit` stores `snapshot: null`, the snapshot stays in `Shell`'s memory, and a start strips a stored one.
  - **`images/mod.rs`:** in Memory, in Disk after `changed`, and when the reading before a write fails, `Limits::kept(Member)` is false. Members' pictures go to a memory partition (least recently used first out, 32 MiB), emptied at each generation. In Memory, avatars are asked for as the WebP copy of at most 288 px. Art stays on disk.
  - **`commands.rs`:**
    - `session_status` gains `changed`, `removed` and `residual` (§3.11);
    - `server_request` answers with `disk`: true only in a Disk process, with `changed` false, under a full confirming reading no older than 60 s when the answer arrives. Its errors gain the kinds `protectionChanged` and `protectionUnread`, which phase 9's copy-only routes use (§2.5);
    - `{state: "blocked", reason: "protection"}`, and the `protection` kind for `sign_in`, work as `dataFolder` does (8o);
    - before each write of member data in a Disk process, a full reading no older than 60 s; a staler one is renewed first, up to 5 s. There is no timer, resume detector or focus trigger (§2.4);
    - a reading that refuses sets `changed`, sends new pictures to memory, strips the record's snapshot, and marks every later answer `disk: false`. A reading that fails holds only the write it guards (§2.5).
  - **`error.rs` and `native.ts`:** the fields and the kinds. `native.ts` reads a missing or unknown `copy` as `"memory"`, and a missing `disk` as false.
  - **The checks of LM23–LM28 and the calibration,** in `native-check-local.mjs`, written in this lane against the disk pass. 8w runs them.
- **Tests** (`encryption-gate.md` §7.2):
  - `plan_start_memory_rows` (with 8n's table);
  - `keep_snapshot_rules`, `write_freshness`, `relay_rules`, `changed_after_refusal`, `memory_partition_bound`, `no_member_file_in_memory`, `crash_folder_rules`, `crash_cleanup_bounds`, `inprivate_rules`, `environment_overrides`, `save_print_rules`, `status_shape`;
  - `environment_args`:
    - the release and WebDriver configurations' arguments hold `msSmartScreenProtection` (Q1a);
    - without `additionalBrowserArgs` they equal `WRY_DEFAULT_ARGS`;
    - a proxy with no arguments is refused;
    - the test fails if `Cargo.lock` holds a wry other than 0.58.2.
- **Windows:** `cargo test`; the stub check with N15; LM23–LM28 and the calibration by dispatch (8w).
- **Level:** Tested on Windows.
- **Review:** RV-F1 (the environment, the overrides and the deletion), and RV-G2.

**8ac. The memory-only prototype.** Wave 1, after M1. Applies ADR 0022's decision 6 (`encryption-gate.md` §6).
- **What:** PGlite in memory (`new PGlite()`), filled with synthetic data at production scale, never production data. The scale is the counts of the 3 Nov 2026 audit (`SYNC.md:194`: about 4,951 account games), with ranks, mastery and history to match. It measures:
  - the time to create the database, from the empty-schema image (`loadDataDir`) and by initdb with the embedded migrations, and the image's installer bytes;
  - the time to load the data;
  - after the load, and after an hour of scripted navigation with an incremental pull applied every 3 minutes: the worker's memory; the memory file system's size; PGlite's effective `shared_buffers`, `min_wal_size`, `max_wal_size` and `wal_segment_size`; and the whole app's memory (the shell and WebView2's processes, private working sets summed over the process tree), against PERFORMANCE.md's 400 MB.
- **Where:** in the container (Chromium) first, then on the runner through 7j's test shell (`?store=memory`).
- **Outcome:**
  - the memory-only start's target in PERFORMANCE.md: ≤ 10 s median and ≤ 15 s p95 at 10 Mbit/s, with the check and the full sync, cold functions counted. 8ac may set it lower from its measurement, never higher;
  - the empty-schema image stays the default, unless initdb alone meets that target.

  If the memory or the time misses, the levers, in order: PGlite's settings (the WAL sizes and buffers), then phase 9's smaller first snapshot (ADR 0022).
- **Level:** Tested locally; Tested on Windows. Every figure is labelled "local: synthetic data, no network".
- **Review:** routine; RV-G2 reads the figures.
~~~

**A8 · 8n.**

(a) Find the line (line 839):

~~~text
    - `plan_start`, pure: rows 1–10;
~~~

Replace it with:

~~~markdown
    - `plan_start`, pure: rows 1–10, with a `Mode` input (K17). In Memory:
      - rows 3–10 always give a fresh folder, with the same owner tag in rows 4 and 8, and none otherwise;
      - every row 3–10 sweeps and takes the pictures out;
      - an `accountEnded` notice carries over.
    - `State` gains `disk`: true once a Disk start keeps or claims the folder. A Memory start that condemns an owned folder with `disk` set reports `removed`. Local-protection's invariant F1 reads: "The owner is set once: when a memory start creates the folder for the member it continues, or when a sign-in claims a fresh folder";
~~~

(b) Tests (line 845). Find `` `plan_start_table`: every row, with every store outcome; ``. Replace with `` `plan_start_table`: every row, with every store outcome, in both modes; ``.

**A9 · 8o.**

(a) Find the line on line 857 that begins:

~~~text
    - `start`: `Sessions::load(now)` through `block_on`, then the fixed order:
~~~

Replace the whole line with:

~~~markdown
    - `start`: the protection reading (8aa) starts first: `fveapi.dll` loaded and its path checked, then both readers' threads, beside `Sessions::load(now)` through `block_on`. The mode is decided (K17: fveapi at most 2 s, the shell at most 250 ms more) before the early check and before `plan_start`. Then the fixed order: the state; `take_to_pending`; `Images::signed_out()` when the pictures go out; the sweep thread; the window;
~~~

(b) Line 858. Find:

~~~text
as soon as `start` finds a live record after `Sessions::load(now)`, the shell sends the refresh natively, before the window exists.
~~~

Replace with:

~~~markdown
as soon as `start` finds a live record after `Sessions::load(now)` and the mode is decided, the shell sends the refresh natively, before the window exists. The answer arrives in a process whose mode is set, so its snapshot is written only where K17 allows.
~~~

(c) After the line (line 862):

~~~text
    - `Shell.data_folder`;
~~~

insert:

~~~markdown
    - `Shell.protection`: the mode and the latest full reading, with its time. `session_status` reports `copy` (`"disk"` or `"memory"`), `reason` and `drive` (8ab adds the rest);
~~~

(d) Line 865. Find `` `dataFolder` and `blocked`. ``. Replace with `` `dataFolder` and `blocked`; the protection fields, with a missing or unknown `copy` read as `"memory"`. ``.

(e) Line 869. Find `LM19 (F1) and the relaunch half of LM9 (F2) in local mode`. Replace with `LM19 (F1) and the relaunch half of LM9 (F2) in local mode, in the disk pass (K18)`.

**A10 · 8p.** Line 893. Find `(local mode; sign-in through the page`. Replace with `(local mode, in the disk pass (K18); sign-in through the page`.

**A11 · 8r.**

(a) Replace the whole line on line 918 that begins:

~~~text
  - `platform/device-advice.ts`: `DEVICE_ADVICE`, local-protection §3.9's text, with no product name.
~~~

with:

~~~markdown
  - `platform/device-advice.ts`, with no product name:
    - `DEVICE_ADVICE`: the Disk-mode notice of `encryption-gate.md` §5.5. Its first paragraph stays ADR 0022's (`local-protection.md:434`). It replaces local-protection §3.9's text, whose step 3 is wrong: with a local account, device encryption can be on with a clear key;
    - `PROTECTION_ADVICE`: the Memory line, the panel and the steps for each reason (§5.2); the `removed` text for each reason (§5.3); the mid-session text for each reason (§5.4); the residual line (§5.5); and the `protection` stop (§5.7).
~~~

(b) Line 919. Find `the same section, between`. Replace with `the same sections, between`.

(c) Tests. Replace the line (line 927):

~~~text
  - `device-advice.test.ts`: the INSTALL.md section equals the module, and names no product.
~~~

with:

~~~markdown
  - `device-advice.test.ts`:
    - the INSTALL.md sections equal the module, but for the one firmware sentence the app does not show (`encryption-gate.md` §5.7), and name no product;
    - every reason has its steps, its `removed` text and its mid-session text;
    - no text tells the member to run the app as an administrator, turn the check off, keep a copy anyway, move or delete the paging or hibernation file, turn off the TPM, Secure Boot, Defender or SmartScreen, use a local account, or suspend or turn off BitLocker.
~~~

(d) Level (line 931). Find `against Microsoft's BitLocker documentation (local-protection §3.9).`. Replace with `against Microsoft's BitLocker documentation (local-protection §3.9), the device-encryption wording (a Microsoft account, Entra ID or Active Directory backs the recovery key up; a standard user's Microsoft account is not enough), and the Windows Home commands (`manage-bde -resume`, `manage-bde -protectors -enable`).`.

**A12 · 8s.**

(a) Replace the memory-only block (lines 950–954), from `  - **Memory-only PCs (ADR 0021's D4).**` through the line ending `the owner decides (ADR 0022, decision 6).`, with:

~~~markdown
  - **Memory-only PCs (ADR 0021's D4; K17).**
    - The start reads `copy` from the status. Anything but `"disk"`, a missing field included, means Memory.
    - **In Memory:**
      - `currentCopy` and `copyOnDisk` are not called;
      - `navigator.storage.getDirectory` is replaced, in the window and in the worker's scope, by a function that throws;
      - the worker opens the new mode `"memory"` (`DbMode` and `MODES`, `db-messages.ts:25` and `:137`): PGlite in memory, from the empty-schema image (`loadDataDir`), with `prepareLocalDatabase`, and no seal;
      - the empty schema may be made while the check runs; member data enters only after the check's 200.
    - Row 13's notice is Disk-only. In Memory, the start screen shows `encryption-gate.md` §5.1's line instead.
    - The stored route pattern stays in a module variable, never in web storage, so the frame shows the neutral outline.
    - The account menu's line and panel are 8u's. A `changed` status shows the mid-session line for its reason under the page header (§5.4).
    - Both outcomes of the encryption investigation pass the same start gate.
    - The two questions the D4 investigation left (`d4-encryption-verification.md` §6.4) are the owner's (ADR 0022, decision 6). P8-M (§6) asks them, with `encryption-gate.md` §3 and §4's answers recommended, and phases 8 and 9 build those meanwhile:
      - WebView2's storage stays off the disk through InPrivate mode, a fresh folder at each start and the crash reports' deletion (8ab);
      - the most sensitive fields are downloaded like the rest, into memory only.
~~~

(b) Tests. After the line (line 963):

~~~text
  - the start's units, with row 5's notice: `accountEnded`, then `/login`;
~~~

insert:

~~~markdown
  - the start in Memory:
    - a missing, `null` or unknown `copy` gives Memory;
    - no `currentCopy`, `copyOnDisk` or `getDirectory` call, no seal read, no notice;
    - PGlite opens from the empty-schema image, and the worker's `"memory"` mode never touches OPFS;
    - the route pattern is never written to local storage.

    Stand-in shells return `copy: "disk"` explicitly where they test the copy on disk;
~~~

(c) Line 967. Find `(LM17's marker method)`. Replace with `(LM23's marker method)`.

(d) Windows. Replace the line `  - N12's first half: the notice on a fresh folder, and no copy before Continue.` (line 978) with:

~~~markdown
  - N15's page half (8w): a Memory start shows `encryption-gate.md` §5.1's line and no notice. N12's first half (the notice on a fresh folder, and no copy before Continue) moves to LM3, in the disk pass (K18).
~~~

(e) Level (line 979). Find `(N1, N12)`. Replace with `(N1, N15; LM3 in the disk pass)`.

**A13 · 8u.**

(a) Files. Before the line (line 1018):

~~~text
  - **`start.ts`:** installs the listener first.
~~~

insert:

~~~markdown
  - **`platform/protection-line.tsx`:**
    - In Memory, the account menu shows one line: "Kept in memory only: this PC's drive is not confirmed encrypted." It opens the panel "Your team's data is kept in memory only", with the steps for the status's reason and drive (`encryption-gate.md` §5.2). The panel reads the protection again when it opens, for its text only.
    - With `removed`, the panel shows the reason's `removed` text, and opens once by itself only for `off` and `decrypting` (§5.3).
    - In Disk, the residual line shows when `residual` names a drive (§5.5).
    - A `changed` status shows the mid-session line for its reason, in the account menu and under the page header (§5.4).
    - Nothing in it can be dismissed, and nothing in it turns the protection off.
~~~

(b) Tests. After the line (line 1021):

~~~text
  - e2e: the account menu's sign-out calls native; a failing `sign_out` shows `signOutUnfinished`.
~~~

insert:

~~~markdown
  - e2e: each reason's panel; the line in Memory only; no dismiss control; `removed` opens the panel by itself for `off` and `decrypting` only, each reason with its own text; `changed` shows the mid-session line for its reason, `suspended`'s included; `blocked` with reason `protection` shows the stop text.
~~~

**A14 · 8w.**

(a) Files (line 1049), as `certification-account.md`'s A9 leaves it. Find `` `native-check-local.mjs`: LM1–LM22 complete and in order ``. Replace with `` `native-check-local.mjs`: LM1–LM28 complete and in order (LM0–LM22 in the disk pass, K18; LM23–LM28's checks written in 8ab's lane) ``.

(b) Stub mode (line 1053). Find:

~~~text
phase 7's checks, F0, N1–N6, N8, N9, N12 (first half), N13 and N14 (8o). N7, N10 and N11 became LM13, LM17 and LM16.
~~~

Replace with:

~~~markdown
phase 7's checks, F0, N1–N6, N8, N9, N13, N14 (8o) and N15 (8ab), all in Memory (correction 10). N7, N10 and N11 became LM13, LM17 and LM16. N12's first half is now part of LM3, in the disk pass.
  - **N15:**
    - `copy` is `memory`, `reason` is `off` and `drive` is `C`;
    - the shell's log has InPrivate true, the module's path checked, and the crash-report folder inside the web folder;
    - after the start, the web folder has no `File System` folder;
    - the start screen shows the Memory line, and no notice.
~~~

(c) Line 1054. Find `- **Local mode** (dispatch-only):`. Replace with `- **Local mode** (dispatch-only; LM0–LM22 run in the disk pass, K18):`.

(d) LM17's row (line 1077). Find `On a memory-only PC (ADR 0021's D4), a session leaves no member marker in WebView2's folder (local storage, cache, crash reports) either`. Replace with `LM23 covers a Memory session`.

(e) After the row that begins `  | LM22 |` (`certification-account.md`'s A12 adds it after LM21c), and before the LM20 row, insert:

~~~markdown
  | LM23 | A Memory session (the mounted folder's access path removed, so the app's folder is a plain folder on C:; the launch sets `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--enable-logging --v=1`): `copy` is `memory` with `reason` `off`, and InPrivate is true. After a sign-in, markers go through the page into the copy, local storage, session storage, IndexedDB and Cache Storage; an OPFS write throws; a member's picture is shown; the helper sends Ctrl+S, Ctrl+P and Ctrl+Shift+S and opens the context menu. During the session and after every app process has exited: no marker in the app's folder (every web folder), `%APPDATA%\<identifier>`, the `%TEMP%` files newer than the run, Downloads, `%LOCALAPPDATA%\CrashDumps`, the WER queues, `%SystemRoot%\Temp` or the crash-report folder; no file under `image-cache\v1\private` or `tmp`; no snapshot in the credential record; the variable logged as removed, and no `debug.log` in the web folder; no dialog, no new file in Downloads or Documents, the stopped attempts counted, and no Save As or Print item in the menu | LM17's memory clause | 8ab | B |
  | LM24 | Crash reports. In Memory, a renderer crash (`Page.crash` over the DevTools protocol), with the crash-report folder polled every 250 ms: a dump appears, then is gone within 2 minutes; none remains after exit; no marker is found (if the calibration adopted a crash switch, no dump ever appears). In the disk pass, the same crash's report stays inside the web folder. Then, in Memory, the helper crashes the shell once: whether a new file, and a marker, appeared in `%LOCALAPPDATA%\CrashDumps` or the WER queues is recorded as booleans, and does not fail the row | – | 8ab | B |
  | LM25 | Disk to Memory at a start: a Disk session writes a marker into its copy, and the app closes; `Suspend-BitLocker` on the VHDX. At the next launch, `copy` is `memory` with `reason` `suspended`, and `removed` is true; the panel does not open by itself, and shows `suspended`'s `removed` text; the old folder is gone within 60 s; the record has no snapshot; `image-cache\v1\private` is empty; the marker is found nowhere on the VHDX's files | – | 8ab, 8u | B |
  | LM26 | A change mid-session: a Disk session; `Suspend-BitLocker` on the VHDX, then the page asks for a member's picture not yet kept. Within 10 s, `changed` is true with `reason` `suspended`, and the mid-session line shows `suspended`'s text; that picture leaves no new file, and neither does a later one; the record holds no snapshot. After `Resume-BitLocker` and a relaunch, `copy` is `disk` and the folder is kept | – | 8ab, 8u | B |
  | LM27 | Memory to Disk: after LM23, the plain folder is removed and the access path added back. At the next launch, `copy` is `disk`, the notice shows before the first copy, and the copy is made in the web folder on the VHDX | – | 8ab, 8s | B |
  | LM28 | The gate's paths, in the disk pass; each case expects `copy: memory` at its launch: `<app>\image-cache` a junction to `C:\gate-j` (reason `off`, drive `C`); `TEMP` and `TMP` on `C:\gate-t` (reason `off`, drive `C`); the second VHDX, unencrypted and without a letter, mounted at `<letter>:\tmp` with `TEMP` there (reason `off`, or `unknown` if `fve_guid_path` showed that the GUID form does not read; drive null) | – | 8aa, 8ab | B |
~~~

(f) After the table's last row (`  | LM20 | …`, line 1081), insert, after one blank line:

~~~markdown
- **Calibration of LM23 and LM24, once** (from 8ab's lane, on `2.0/windows-check/p8-calibration-memory`; a throwaway commit, never merged; every run id recorded):
  - the calibration build turns off `.incognito`, the InPrivate check's enforcement (keeping its log line), the crash deletion and any adopted crash switch. LM23 must fail on each store's marker (local storage, session storage, IndexedDB, Cache Storage), and the file that held each is recorded; a store whose marker never reaches the disk is recorded, and the protection record drops its claim for that store. LM24's dump must appear and stay. The run scans, once, every file on C: and D: written after it started, except the job's workspace and the page file. It measures `--disable-crash-reporter`, then `--disable-breakpad`, each with a renderer crash (`encryption-gate.md` §3.4);
  - a second launch, with InPrivate off and the enforcement on, must show `blocked` and write no marker;
  - a third, with everything on (a variable read only by that throwaway build), must pass.
~~~

(g) Line 1083. Find `- **Two measurements (ADR 0022),** added to the isolated runs:`. Replace with `- **Four measurements (ADR 0022),** added to the isolated runs:`.

(h) After the line `  - launch to first page with the check, warm and cold.` (line 1085), insert:

~~~markdown
  - a Memory start, launch to first page with the check, warm and cold, with 8ac's synthetic data, against the target 8ac set. Within it: the gate's time inside the frame (K17's limits), the fresh folder's cost, and P, the bytes of members' pictures fetched;
  - the whole app's memory in Memory, after an hour of use (scripted navigation, a pull every 3 minutes), against 400 MB.

  A fresh folder at each Memory start stays only while the Memory start and the frame meet their targets; otherwise one kept Memory folder, whose crash-report folder is emptied at each start, using the path LM24 verified (`encryption-gate.md` §3.1). P replaces the 2 MB assumed in N (§6.5). The protection record states the figures.
~~~

(i) Level (line 1091), as `certification-account.md`'s A11 leaves it. Find `LM0–LM22, SC1–SC17`. Replace with `LM0–LM28, SC1–SC17`.

**A15 · 8x.**

(a) Find the line (line 1098):

~~~text
  - `TESTING.md`;
~~~

Replace it with:

~~~markdown
  - `TESTING.md`, with the disk pass, N15, LM23–LM28, the calibration and the by-hand probe's `gate_probe`;
  - `docs/2.0/PERFORMANCE.md`: in the row "Start on a PC whose encryption is not confirmed", "set after phase 9's prototype of PGlite in memory (ADR 0022)" becomes "set by phase 8's prototype (8ac): ≤ 10 s median, ≤ 15 s p95 on 10 Mbit/s, with the check and the full sync", or the lower figures 8ac set; and the memory measured after an hour (8ac, 8w);
~~~

(b) Line 1099, as `certification-account.md`'s A13 leaves it. Find `Q1a's eight facts, P8-R and P8-C, as §6 words them.`. Replace with:

~~~markdown
Q1a's ten facts, P8-R, P8-C and P8-M, as §6 words them; D4's "Needs you", addition 1, its "Crash reports" and "The cost" consequences and a new consequence, Q1a's bullets, and A7's "Your steps now", as `encryption-gate.md` §10 B words them.
~~~

**A16 · §4 Reviews.**

(a) After the RV-P row (the row that begins `| RV-P |`, line 1131), insert:

~~~markdown
| RV-G1 | Independent reviewer 8: the protection reader (high: a privacy gate) | G's diff for 8aa | Every failure lands on "not confirmed"; the predicate against both runs and windows_exporter's readings, with the bits never seen refused; the structure checks; the DLL loaded from System32 only, its path checked, and `SetDefaultDllDirectories` first; the letter rule and the letter checked against the volume read; the volumes as written and as resolved, and the system volume's condition; time limits and abandoned threads; no personal data in output |
| RV-G2 | Adversarial skeptic panel, 3 skeptics: memory-only mode | 8o's gate wiring, 8ab, 8s's Memory start, 8u's line and 8ac's figures, at wave 4 | One attacker brief each: make the gate confirm a drive that is not protected (a stale reading, a junction, a mounted folder, a redefined drive letter, a moved folder, `LocalCache`, the system volume, the DLL, a changed structure); make a Memory session put member data on the disk (WebView2's storage, a variable or a policy that adds browser arguments, Save As and Print, crash reports and where they lie, `%TEMP%`, logs, the credential record, pictures); make a Disk process write new member data after its protection is lost (the relay's mark, a failed reading, the snapshot, pictures, phase 9's write paths) |
~~~

(b) RV-F1's row (line 1129). Find `F's diff for 8n and 8o |`. Replace with:

~~~markdown
F's diff for 8n and 8o, and G's for 8ab's `webview_env.rs`, its overrides and its crash-report deletion |
~~~

In the same row, find `the folder check's comparison and its failure modes |`. Replace with `the folder check's comparison and its failure modes; the deletion's bounds; the environment matching wry's |`.

(c) RV-X's row (line 1133). Find `LM17's counts`. Replace with `LM17's and LM23–LM26's counts`. In the same row, find `what remains after sign-out (restore points, crash reports) stated, not hidden |`. Replace with `what remains after sign-out (restore points, crash reports) stated, not hidden; the protection texts (8r, 8u) against Microsoft's documentation, the Windows Home commands included, and none telling a member to weaken security; Windows' paging file, hibernation file and crash dumps, and deleted crash reports in free space, stated, not hidden |`.

(d) RV-E's row (line 1134). Find `the records against the code |`. Replace with:

~~~markdown
the records against the code; the protection fields and `server_request`'s `disk` mark against `native.ts`, with a missing `copy` read as Memory and a missing `disk` as false |
~~~

**A17 · §5 Records.**

(a) Before the paragraph that begins `**The P8-R record (` (line 1152; it reads 0026 once A3 (f) is applied), insert, followed by one blank line:

~~~markdown
**The protection record (0025 at the time of writing): The encryption gate and memory-only mode (D4 under ADR 0021, as built).**

New. It implements ADR 0021's D4 requirement, and records the answers to ADR 0022's two questions (decision 6) as built while the owner decides P8-M. It amends:
- 0016: the window's WebView2 environment is the shell's own, with custom crash reporting, the web view's Save As and Print off, and InPrivate in Memory;
- the folders record: a Memory start's fresh folder, `disk` in the state, and the notice in Disk mode only;
- the sessions record: no snapshot in the credential record unless the profile's volumes are confirmed, by a reading no older than 60 s.

**The verdict:** on the tested Windows, a standard user's process can read a drive's protection reliably, but only through fveapi's undocumented `FveGetStatusW` (probe runs 48715209807 and 48727364691).

**What confirms:** for every gate volume, as written and as resolved:
- `FveGetStatusW`, from System32's `fveapi.dll` with its path checked, gives a reading that passes the structure checks;
- its flags hold 0x1109, none of 0x2CF4, and neither 0x2 nor 0x8000;
- the drive letter still names the volume read, before and after the reading;
- the shell property `System.Volume.BitLockerProtection`, where it gives a value, reads `VT_I4` 1.

When a gate volume lies off the system volume, the system volume must read on or off. Everything else, every error and every timeout included, is "not confirmed".

**When it reads:** at every start, before any member data is downloaded or written; and in a Disk process before every write of member data, which needs a full confirming reading no older than 60 s. A reading that refuses sets `changed`: no new member data from the server reaches the disk (every relayed answer is marked, and phase 9's copy-only routes are refused), and the next start condemns the folder. A reading that fails holds only the write it guards.

**Memory mode:**
- a fresh WebView2 folder in InPrivate mode at each start. A start is blocked if InPrivate, the crash-report folder or WebView2's overrides cannot be confirmed;
- the copy in PGlite's memory file system;
- members' pictures in the shell's memory;
- no snapshot in the credential record;
- crash reports kept on the PC, and deleted every 60 s and within 2 minutes of a crash;
- the route pattern in memory.

On every PC, the web view's Save As and Print are off. The app says so in one line, with what an administrator can do, and never offers a way around it.

**P8-M, as built until the owner answers:**
- WebView2's storage: InPrivate, a fresh folder at each start, and the crash reports' deletion. The calibration's results are stated: which stores reached the disk with InPrivate off, and any store whose claim is dropped;
- the fields: none is withheld from a memory-only PC. Phase 9's catalogue already limits the copy to the website's view of the same member, and memory-only is the protection.

**Residual:**
- Windows' paging file, hibernation file and crash dumps, which the app reports but cannot prevent;
- a deleted crash report's contents in free space, on a drive that is not encrypted;
- a report of the shell's own crash, which Windows may keep and send as its diagnostic settings allow;
- until the next start, a Disk process whose protection was lost may still write what it already held: PGlite's checkpoints, and the web's own items in local and session storage.

**Rejected:**
- the shell property alone, or fveapi as a veto only: no PC would confirm;
- the shell confirming alone;
- an allowlist of exact flags;
- a helper process, or a privileged service;
- WMI and `manage-bde`: refused unelevated;
- a test-only switch;
- a placeholder file to block crash reports;
- excluding the app from Windows Error Reporting: its effect is unverified, and it would give up the app's crash data on every PC;
- a gate on downloads: the only download, the erasure-records export, names no one. A future export of member-visible data meets the gate in its own design;
- timers, resume and focus triggers: every write of member data reads first.

**Back to the owner if:**
- the high-risk review rejects fveapi as a confirming witness (ADR 0021's "not reliable" branch, before phase 8 closes);
- any Windows run or member's PC shows "confirmed" beside a state that is not fully on: at once;
- more than N desktop sessions start in Memory with reason `unknown` in one day: at once;
- more PCs than N run memory-only, or are predicted to (ADR 0022);
- a paid plan would be needed (ADR 0022:303);
- a start or memory target is missed after the levers (ADR 0022:137; `PLAN.md:366`);
- P8-M is answered otherwise than recommended;
- Store certification objects to the undocumented call (D2).
~~~

(b) The folders record (line 1150). Find `a folder has one owner for life`. Replace with `a folder has one owner for life, set when a sign-in claims it or when a Memory start creates it for the member it continues (the protection record)`.

(c) The same paragraph. Find:

~~~text
D4 #1: the advice shows in the app before the first copy in each folder, and the same text is in `INSTALL.md`.
~~~

Replace with:

~~~markdown
D4 #1: in Disk mode the notice shows before the first copy in each folder; in Memory mode the app explains in one line why it keeps no copy, and what an administrator can do (the protection record). The same texts are in `INSTALL.md`.
~~~

(d) Register and documents (line 1157), as `certification-account.md`'s A13 leaves it. Find `Q1a gains the eight facts of §6, and P8-R and P8-C are entered with §6's content`. Replace with:

~~~markdown
Q1a gains the ten facts of §6, and P8-R, P8-C and P8-M are entered with §6's content; D4, Q1a's bullets and A7's steps change as the protection record says (`encryption-gate.md` §10 B)
~~~

**A18 · §6 The owner's decisions.**

(a) Line 1201, as `certification-account.md`'s A17 leaves it. Find `gains eight facts to word:**`. Replace with `gains ten facts to word:**`.

(b) Replace fact 7, the line `7. Whether WebView2's crash reports live inside the removed folder (8o logs it), for phase 14's draft.` (line 1208), with:

~~~markdown
7. WebView2's crash reports stay on the PC. The app turns on WebView2's custom crash reporting, so none is sent to Microsoft ("ICoreWebView2EnvironmentOptions3", Microsoft Learn, updated 2026-11-22). They lie in the member's web folder (8o logs it, LM24 tests it), so sign-out removes them. On a PC whose drive is not confirmed encrypted, they are deleted every 60 s and within 2 minutes of a crash; on such a drive, a deleted report's contents can stay in its free space until overwritten. If the app itself crashes, Windows may keep a crash report on the PC and send it to Microsoft, as Windows' diagnostic settings allow.
~~~

(c) After fact 8 (the line that begins `8. Microsoft's certification testers sign in`, which `certification-account.md`'s A17 adds after fact 7), insert:

~~~markdown
9. On a PC whose drive is not confirmed encrypted (the protection record):
   - the copy, members' pictures and the session's details stay in the app's memory;
   - WebView2 keeps nothing of the session on the disk;
   - each start downloads the copy again;
   - the app says so in one line, with what an administrator can do.

   Windows itself may write parts of the app's memory to its paging file, hibernation file or crash dumps, which may not be encrypted there. On every PC, the app's web view offers no Save As or Print.
10. How the app decides: it reads the drive's state through a Windows interface that Microsoft does not document, and that works without administrator rights. When it cannot read the state, or the state is not fully protected, it keeps the data in memory.
~~~

(d) Before the line that begins `**D8 (open; asked when phase 14 closes;` (line 1183), and so after the P8-C block that `certification-account.md`'s A15 inserts there, insert, followed by one blank line:

~~~markdown
**A third new question, in two parts: P8-M. Memory-only PCs: ADR 0022's two questions (decision 6).**
- **What phases 8 and 9 build without waiting** (`encryption-gate.md` §3, §4): on a PC whose drive is not confirmed encrypted, WebView2 keeps the session in memory (InPrivate), with a new folder at each start, and its crash reports are kept on the PC and deleted within 2 minutes of a crash; every field is downloaded, into memory only, so the app shows what the website shows.
- **Part 1: WebView2's storage.** Recommended: as built. Otherwise such PCs would use the website instead of the app until a new design.
- **Part 2: the most sensitive fields.** Recommended: downloaded like the rest, into memory only. Otherwise "not downloaded" or "display only" becomes a phase 9 catalogue rule for memory-only PCs: profiles without Riot IDs, Leaderboards without history, games without names, and more egress for display-only reads, with no protection gained, since the fields would sit in the same memory.
- **Why it is yours:** ADR 0022, an accepted record, gives both questions to you (:347-351; also :500). The second is close to your own words, "before sensitive information is downloaded" (ADR 0021:13).
- **Reply:** "P8-M: recommended". Otherwise name the part you want differently.
- **When:** by phase 14, because Q1a's draft states both; at the latest before members install (phase 18). Until then phases 8 and 9 build the recommendation.
~~~

(e) "Not the owner's". Before the line that begins `- **Nothing else meets a criterion:**` (line 1220; after the bullet that `certification-account.md`'s A18 inserts there), insert:

~~~markdown
- **The encryption gate's engineering** (K17, the protection record): fveapi as the confirming witness, the predicate, the gate volumes, the write-time readings, the relay's mark, Save As and Print off, WebView2's overrides and the crash-report rules. This is within the owner's option B and ADR 0021's requirement; fveapi as the witness is the investigation's answer, under ADR 0020's high-risk review. It returns to the owner only on the protection record's triggers. ADR 0022's two questions are the owner's, as P8-M.
~~~

**A19 · §7 PLAN.md §8 rows** (the "New rows" table, `| Phase | Row |`).

(a) Replace the row `| 14 | Whether removing a web folder removes WebView2's crash reports (8o logs a boolean), for Q1a's draft |` (line 1271) with:

~~~markdown
| 14 | Q1a facts 7, 9 and 10: WebView2's crash reports kept on the PC (8o's boolean, LM24), memory-only PCs, and how the app decides; P8-M's answer applied |
~~~

(b) After the row that begins `| 8, then the owner before 18 | P8-R (§6)` (line 1261), insert:

~~~markdown
| 8, then the owner before 18 | P8-M (§6): ADR 0022's two memory-only questions (built as recommended: InPrivate with a fresh folder and the crash reports' deletion; every field downloaded, into memory only) |
~~~

(c) After the row that begins `| 8 | The session check sent at launch` (line 1263), insert:

~~~markdown
| 8, 16, 18 | The by-hand probe with `gate_probe`, re-run when the runner image's Windows changes and before release (K17) |
~~~

(d) After the row that begins `| 9 | D4 #3 on Windows` (line 1265), insert:

~~~markdown
| 9 | Memory-only PCs (the brief's premise 8): the copy chosen from `copy`; W1–W4 write only answers the shell marks `disk`, and none after `protectionChanged`; copy-only routes refused with `protectionChanged` or `protectionUnread`; full syncs counted per day by cause, with their bytes, and Memory starts by reason class; members' pictures (P) in the limit row; the lever pulled before phase 18 if the predicted count reaches N − 1 |
~~~

(e) After the row that begins `| 12 | The connection rule (ADR 0022)` (line 1268), insert:

~~~markdown
| 12 | The lock's `protectionChanged` row: `encryption-gate.md` §5.4's text for the reason, with no Try again; the mid-session line (8u) beside the banner and the lock, one screen at a time, the lock first |
~~~

(f) After the row that begins `| 16 | The update check and the proxy's desktop rules` (line 1273), insert:

~~~markdown
| 16 | The gate in a packaged build: `LocalCache` in the gate list, the WebView2 policies' AUMID value name, and where the crash-report folder lies, with D2's packaging check |
~~~

(g) After the row that begins `| 18 (A7, #31) |` (line 1276), insert:

~~~markdown
| 18 | Before members install, the owner's survey (three questions, counts only) predicts the memory-only count against N; members then install one at a time, and each PC reports its mode, its reason class and the shell reader's time at install, with no name. Device encryption on real hardware: a Microsoft account (expected to confirm) and a local account (expected `clearKey`). Windows 10, Home and ARM64, untested on the runner |
~~~

**A20 · §8 Exit check.**

(a) Line 1323, as `certification-account.md`'s A11 leaves it. Find `LM0–LM22, dispatched on the phase head`. Replace with `LM0–LM28, dispatched on the phase head (LM0–LM22 in the disk pass)`.

(b) Line 1332. Find `` `device-advice.test.ts`; the e2e spec; LM3 (the notice before the first copy) ``. Replace with `` `device-advice.test.ts`; the e2e spec; LM3 in the disk pass (the notice before the first copy); N15 and LM23 (Memory's line) ``.

(c) After the row that begins `| D4 #5 | LM17, with its control and its calibration |` (line 1336), insert:

~~~markdown
| D4 under ADR 0021: protection confirmed before member data reaches the disk | 8aa's tests (every observed state; `fve_dll_from_system32_only`; `module_path_rules`; `letter_rules`); the by-hand probe with `gate_probe` (13 states × 3 readers); 8ab's `write_freshness` and `relay_rules` | Tested on Windows | N15; LM28; the disk pass |
| D4 under ADR 0021: memory-only mode leaves no member data on the disk | LM23–LM27, with the calibration | Tested on Windows | Yes |
| ADR 0022 decision 6: the memory-only start's cost | 8ac's prototype; 8w's third and fourth measurements | Tested locally; Tested on Windows | Yes |
~~~

(d) Line 1337. Find `RV-S1–S3, RV-N1–N2, RV-F1–F2, RV-P, RV-D, RV-X, RV-E (§4)`. Replace with `RV-S1–S3, RV-N1–N2, RV-F1–F2, RV-G1–G2, RV-P, RV-D, RV-X, RV-E (§4)`.

(e) "What the check cannot prove". After the bullet that begins `- **The certification account's copy and pages:**` (which `certification-account.md`'s A20 adds after line 1349), insert:

~~~markdown
- **Members' Windows:** the gate is tested on Windows Server 2025 only. Windows 10 and 11 client, Home's device encryption, a TPM, Modern Standby and ARM64 are not; the survey predicts, and each member's PC reports its mode at install (phase 18).
- **The shell property's veto on client Windows,** where it may give values to an unelevated process: never fed on the runner.
- **Windows' own copies of memory** on a memory-only PC (the paging file, the hibernation file and crash dumps), and a deleted crash report's contents in free space.
- **P8-M's answer,** until the owner gives it: phases 8 and 9 build the recommendation.
~~~

### B. The register: `docs/2.0/DECISION_REGISTER.md` (register branch, 52b0473; applied in 8x)

The integrator does not edit the register. 8x applies these after the Windows results: where 8o's boolean or LM24 shows that crash reports do not lie in the web folder, 8x states where they lie instead.

**B1 · D4 "Needs you"** (line 227). Find:

~~~text
Whether a standard user's process can confirm the protection reliably is being investigated first, with a test on the Windows runner. If no reliable check exists, the options, among them memory-only on every PC and D, come back to you before phase 8 closes.
~~~

Replace with:

~~~markdown
The investigation found a reliable check on the Windows runner. It works through an undocumented Windows interface (fveapi), without administrator rights; every documented interface needs an administrator. Phase 8 builds the gate on it under the high-risk review (the protection record). If that review rejects the interface, the options, among them memory-only on every PC and D, come back to you before phase 8 closes; if a PC ever reads "confirmed" for a drive that is not fully protected, they come back to you at once. Two product questions about memory-only PCs are yours (ADR 0022), asked as P8-M with answers recommended and built meanwhile. Before members install (phase 18), you are asked to survey their PCs with three questions, counts only, to predict how many will keep their data in memory; members then install one at a time.
~~~

**B2 · D4 addition 1** (line 230). It keeps the owner's words. After its last sentence:

~~~text
A member who turned encryption on after a sync is told how to wipe the drive's free space (`manage-bde -w C:`, as an administrator).
~~~

append, after one space:

~~~markdown
Under ADR 0021 the app writes no member data before the protection is confirmed, so this applies after a loss of protection: the app removes its data at the next start, and gives this advice then (the protection record).
~~~

*As built (RV-E-B3, `08470dd`): the register says "at the next start that still cannot confirm the protection". A start whose own reading confirms again is Disk and keeps the folder (§2.5; LM26's relaunch). RV-E-B4 (`910449f`) also names the one exception to "no member data before the protection is confirmed": the web view's crash report (B4, below).*

**B3 · The "Crash reports" consequence** (line 261). Replace the bullet with:

~~~markdown
- **Crash reports.** The app keeps WebView2's crash reports on the PC: its own WebView2 environment turns on WebView2's custom crash reporting, so none is sent to Microsoft. They lie in the member's web folder, and go with it. On a PC whose drive is not confirmed encrypted, the app deletes them every 60 s and within 2 minutes of a crash; on such a drive, a deleted report's contents can stay in free space until overwritten. If the app itself crashes, Windows may keep a crash report and send it to Microsoft, as Windows' diagnostic settings allow. Q1a states it.
~~~

**B4 · A new consequence,** after "Crash reports":

~~~markdown
- **Windows' own copies of memory.** On a memory-only PC the app writes no member data to its files, but Windows may write parts of the app's memory to its paging file, hibernation file or crash dumps, which may not be encrypted there. The app cannot prevent that. Its panel says so, and Q1a states it.
~~~

*As built (RV-E-B4, `910449f`): the register names the one exception to "no member data to its files": after a crash of the web view, its crash report, which holds page memory, until the app deletes it (within 2 minutes of the crash while it runs; a deleted report's contents can stay in the drive's free space until overwritten). Its "Needs you" paragraph says the same.*

**B5 · "The cost" consequence** (line 263). Find `The app checks the drive's protection (ADR 0021). How it does, and whether that takes a new native command, with its own record, permission and tests, follows from the investigation.`. Replace with:

~~~markdown
The app checks the drive's protection (ADR 0021) with no new native command: the start reads it, and the session's status reports it, under the protection record, with its own tests. The gate and memory-only mode add an estimated 14–17 agent-days to phase 8.
~~~

**B6 · Q1a "What it must state".**

(a) Replace the bullet that begins `- on a PC where the app cannot confirm that protection,` (line 500) with:

~~~markdown
- on a PC where the app cannot confirm that protection, the copy, members' pictures and the session's details are kept in the app's memory and never written to its files, and WebView2 keeps nothing of the session on the disk; the app says so in one line; Windows itself may write parts of memory to its paging file, hibernation file or crash dumps, which may not be encrypted on such a PC (D4, ADR 0021);
~~~

(b) Line 505. Find `WebView2's profile data; WebView2's crash reports, the other files D4 lists,`. Replace with `WebView2's profile data and crash reports; the other files D4 lists,`.

(c) Line 508. Find:

~~~text
required diagnostic data whatever Windows' Diagnostic data setting says, optional diagnostic data only if that setting allows it, and a crash report whenever one of its processes crashes, unless phase 8 keeps the reports on the PC with WebView2's custom crash reporting, for which Tauri has no setting (D4).
~~~

Replace with:

~~~markdown
required diagnostic data whatever Windows' Diagnostic data setting says, and optional diagnostic data only if that setting allows it. WebView2's crash reports stay on the PC: the app turns on WebView2's custom crash reporting, so none is sent to Microsoft. If the app itself crashes, Windows may keep a crash report and send it to Microsoft, as Windows' diagnostic settings allow (D4).
~~~

**B7 · A7 "Your steps now"** (line 482). After `and whether a Windows 10 PC can be borrowed.`, append, after one space:

~~~markdown
Also, for your PC: whether **Settings → Privacy & security → Device encryption** shows On, Off, or is missing (on Windows Pro, whether **Manage BitLocker** shows drive C: as on), and whether Windows is signed in with a Microsoft account (**Settings → Accounts → Your info**). The same questions, with Windows 10 or 11, go to each member before phase 18, with counts only (D4).
~~~

AW4 stays as it is: the export names no one (`encryption-gate.md` §3.10).

### C. The phase 9 brief (`adr0022-final.json`, key `phase9_brief`): premise 8, for `phase9-brief-additions.md`

Replace premise 8 ("8. Memory-only PCs (ADR 0021)." and its seven bullets) with:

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

The brief's own "SYNC.md:193" is corrected to :194 here (`SYNC.md:194` at 52b0473 holds the 4,951 games and the 1.9 MB).

### D. Other files

**D1 · `/home/user/p8-designs/d4-encryption-verification.md` §6.4.** The two bullets are at lines 241–242 today, not 238–240 as the workflow's brief says. Find:

~~~text
  - Whether the most sensitive fields should be downloaded at all on such a PC is a product decision for the owner.
  - So is how WebView2's own storage stays off the disk in memory mode. The WebView2 page read documents `IsInPrivateModeEnabled` but not where InPrivate keeps its data. That is outside this file's question.
~~~

Replace with:

~~~markdown
  - Whether the most sensitive fields are downloaded at all on such a PC, and how WebView2's own storage stays off the disk in memory mode, remain the owner's product decisions (ADR 0022:347-351). `encryption-gate.md` §4 and §3 answer them under option B, and put both to the owner as P8-M, with those answers recommended and built meanwhile (`encryption-gate.md` §8.2). The WebView2 page read documents `IsInPrivateModeEnabled` but not where InPrivate keeps its data, so phase 8 tests it on Windows (LM23 and its calibration).
~~~

**D2 · Others:**
- **`docs/2.0/PERFORMANCE.md`** (8x, A15): the memory-only start row, as A15 (a) words it.
- **`RIOT_COMPLIANCE.md:47`** (c005814) stays true as written: WebView2's crash reports stay on each PC. No change.

---

## 11. Notes

**Effort.** About 14–17 agent-days inside phase 8's lanes, up from the draft's 10–12: the reviews added the relay's mark, the WebView2 overrides, Save As and Print, the crash-report folder's rules, the letter and module checks, LM28, the calibration's extra launches and the hour's measurement.

| Work | Agent-days |
|---|---|
| 8aa: the reader, its checks and `gate_probe` | 2.5–3 |
| 8ab: the environment, overrides, Save As and Print, crash reports, the write-time readings, the relay's mark, and LM23–LM28's checks | 4–4.5 |
| 8ac: the prototype, with the hour | 1–1.5 |
| The disk pass (8c), with the second VHDX and the helper's additions | 1–1.5 |
| 8n's and 8o's share | 0.75 |
| 8r's, 8s's and 8u's share | 1 |
| 8w: the runs, the calibration and the two new measurements | 2–2.5 |
| RV-G1, RV-G2 and their fixes | 1.5–2 |
| 8x, with P8-M's lines | 0.5 |

**The critical path.** About 2–3 of those days lie on it: 8o's reading before the check, 8u's protection line, 8w's new rows and the hour's measurement, and RV-G2's fixes beside RV-E's. 8ab (about 4–4.5 days after 8o) stays off the path only while 8p and 8u together take at least as long; LM23–LM28's checks and the calibration are written in 8ab's lane for that reason. With `certification-account.md`'s 5–7 agent-days, the two designs add about 19–24 agent-days to phase 8.

**Sequencing with `certification-account.md`.** Its "To apply" goes first (§10). If it were not applied, the anchors marked "as `certification-account.md` leaves it" read in their original form: `LM1–LM21c complete and in order` (A14 a), `LM0–LM21c, SC1–SC14` (A14 i), `Q1a's seven facts and P8-R, as §6 words them.` (A15 b), `Q1a gains the seven facts of §6, and P8-R is entered with §6's content` (A17 d), `gains seven facts to word:**` (A18 a), `LM0–LM21c, dispatched on the phase head` (A20 a); facts 9–10 would follow fact 7, the rows LM23–LM28 would follow LM21c, A20 (e) would follow line 1349's bullet, and the fact numbers would shift by one. The names 8aa–8ac and LM23–LM28 would stand as they are.

**Corrections found while designing:**
- **ADR 0022:362** cites `PERFORMANCE.md:137` for the 400 MB row. It is :139 at 52b0473 (:166 at c62be2b). The 13.7 s line is :31 at 52b0473, :32 at c62be2b.
- **`PERFORMANCE.md:133`** (52b0473) says "phase 9's prototype". This design puts the prototype in phase 8 (8ac), as the task asks.
- **ADR 0022:355-356's N** leaves members' pictures out. With them, N is about 2–3, not about 4 (§6.5).
- **`local-protection.md` §3.9:**
  - its step 3 is wrong about local accounts (§5.2);
  - its "the entire drive" (sources line, :446) cites ADR 0019:45. That wording was ADR 0019's at edb894d (:47), and is gone at 52b0473 (:48). Under the gate, used-space-only encryption suffices for the app's data (§5.2).
- **wry's default arguments include `--autoplay-policy=no-user-gesture-required`** (autoplay defaults to true: wry `src/lib.rs:882`; the string at `src/webview2/mod.rs:343-350`). Q1a's SmartScreen test must compare the full string.
- **The register's "Tauri 2.13 has no setting to stop that"** (crash reports) is true of Tauri's own settings only: `with_environment` lets the app turn custom crash reporting on (B3).
- **The phase 9 brief's `SYNC.md:193`** is :194.
- **The workflow brief's "d4-encryption-verification.md lines 238–240"** are lines 241–242 (D1).
- **Line numbers at c62be2b:**
  - `commands.rs`: `Shell` :20–23, `SessionStatus` :35–39, `session_status` :41–50, `server_request` :94;
  - `server.rs:44`: the relay's path prefix;
  - the erasure-records export: `erasure-records.tsx:147-159`, its blob download :152–157;
  - the test flavour's inputs: `apps/desktop/src/testing/start-inputs.ts`.
- **ADR 0022's questions** are at :347-351 (and :500); its egress and N at :353 and :355–356; the lever at :361; the trigger at :364.

**The owner's questions** (§8.2). The draft settled ADR 0022's two questions as engineering, by the register's criteria. The product review showed that ADR 0022:347, :351 and :500, an accepted record, give them to the owner; P8-M asks them, and nothing waits on the answer.

**Checked today (11 Dec 2026):**
- every anchor in §10 A against `PLAN-phase8.md`, as it stands today or, where marked, as `certification-account.md`'s "To apply" leaves it; the register anchors in §10 B at 52b0473; D1's lines; premise 8 in `adr0022-final.json`;
- the predicate and reason classes, by a script, against all 21 readings and 393,216 bit patterns (§1.4);
- each review finding against the code at c62be2b, the crates in `~/.cargo/registry` and the plans (§9);
- PGlite 0.6.1's bundled configuration (§6.2), the page's keyboard shortcuts and storage writes (§2.5, §3.10), and the image size limits (§3.6).

**Read today, on Microsoft Learn:**
- ICoreWebView2EnvironmentOptions3 (updated 2026-11-22);
- ICoreWebView2Environment11 (2026-11-22);
- ICoreWebView2ControllerOptions (2026-11-22);
- the WebView2 multi-profile page (2025-11-26);
- "Manage user data folders" (2026-09-02);
- WerAddExcludedApplication (2024-02-22).

**Read by the security review, and cited as it quotes them:** "Dynamic-link library search order" (2025-04-15), WebView2 Globals and the `SaveAsUIShowing` event (2026-11-22).

**Recalled, not read today** (each marked where used):
- Chromium's off-the-record storage, which LM23 and its calibration test;
- what `--enable-logging` and `--log-net-log` write, which LM23's launch tests for the first;
- a dump written without a crash;
- auto-unlock keys kept on the system volume (§2.1);
- per-logon drive letters (`DefineDosDevice`);
- the registry value names of §2.3, which the probe printed on the runner;
- Credential Manager's file locations;
- what a WER exclusion stops (the reason none is set);
- MSIX's virtualisation of HKCU writes.

**Uncertainties carried** (d4-encryption-verification.md §9, updated):
- **`\\?\Volume{GUID}` with fveapi:** `fve_guid_path` settles it.
- **`ConvertedPercent` and the header after the call,** for used space only: `gate_probe` settles them.
- **The shell property on client Windows** for unelevated processes, and its time: the phase 18 reports.
- **A packaged build's `LocalCache`** and the policies' AUMID value name: phase 16.
- **Where WebView2 puts crash reports,** and whether `--disable-crash-reporter` or `--disable-breakpad` stops them: 8o's boolean, LM24 and the calibration.
- **P, and so N:** 8w's measurement; the count: the survey, then each install.

**Memory.** No stored memory note was used.

**Personal data.** This file holds none. Tests and logs print counts, booleans, classes, drive letters and flag values only.
