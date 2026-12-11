# D4: can the desktop app confirm that member data would land on an encrypted drive? (working file)

Research for UNIIVERSE 2.0's Windows desktop app (Tauri 2, WebView2, a Rust shell; it runs as the signed-in Windows user, never elevated, and ships through the Microsoft Store as MSIX). Every source in §10 was read on **11 Dec 2026**, the date of this file; each entry gives the page's own last-updated date where it has one. Nothing in any git repository was changed: the probe script, the workflow YAML and the test change (§7, §8) are proposals.

- **The owner's requirement:** "appropriate protection before sensitive information is downloaded, not merely a warning users can overlook".
- **The planned gate:** member data is written to disk only where protection is confirmed; otherwise it stays in memory for the session.
- **The asymmetry:** a false "confirmed" for an unprotected drive is the dangerous error. A false "unprotected" only costs speed.

## 1. Answer in brief

> **Superseded in part by the Windows runs (§7.7, §7.8):** on Windows Server 2025, an unelevated process (a standard user, or an administrator's UAC-filtered process) gets no value from the shell property, while fveapi reads every state correctly. The gate's design (`encryption-gate.md`) builds on that; the brief answer below is the research as it stood before the runs.

- **Verdict: partly reliable.** A standard user's process has exactly one route to BitLocker's state that is known to work: the undocumented shell property `System.Volume.BitLockerProtection`.
  - It is usable as a gate that leans towards "not confirmed". Its known failures all land on the safe side: an empty value for service accounts and on one IoT edition, and no value for a path that is not a drive.
  - It is not reliable as a complete answer. It is undocumented. Its value names come from its own schema, as one third party reported them. Whether it is cached is unknown. It knows nothing of encryption other than BitLocker.
- **"Confirmed" means one thing only.** For every volume that could receive member data (§5), `IShellItem2::GetProperty` on a new shell item for the volume's root (`C:\`) returns `VT_I4` with the value **1** ("On").
  - Nothing else confirms: not 3 (Encrypting), 5 (Suspended), 8 (Waiting for activation) or 0, not `VT_EMPTY`, and not an error.
- **No documented route works for a standard user.** WMI's `Win32_EncryptableVolume`, `manage-bde` and `Get-BitLockerVolume` all need an administrator (§3). The undocumented `fveapi.dll` works unelevated and can serve as a second reading that can only refuse (§6.5).
- **Run the probe before the gate ships (§7).** It shows on Windows itself that only the fully protected states read 1, and that a reading is not stale.
  - Its decisive rows are "clear key, no key protector", "encryption paused", "suspended" and "decryption paused". If any of them reads 1, the gate is unsafe as designed.
  - On windows-2025 the state rows depend on BitLocker working without the restart Microsoft says the feature needs. If they cannot run there, the optional windows-11-arm job (§8.3) gives them.
- **The widely copied mapping is wrong for this purpose.** A 2017 Stack Overflow answer treats 1, 3 or 5 as "enabled"; 3 is Encrypting and 5 is Suspended (§2.3).
- **Many consumer PCs will read "not confirmed", correctly.** Device encryption on a PC that uses only local accounts keeps a clear key. Microsoft says such a device "remains unprotected even though the data is encrypted" (§4).

## 2. The property System.Volume.BitLockerProtection

### 2.1 What it is

| | |
|---|---|
| Canonical name | `System.Volume.BitLockerProtection` |
| Key | FMTID `{2d15a9a1-a556-4189-91ad-027458f11a07}`, PID 1717 (ShellBoost's property reference; the probe prints the key the runner's schema gives) |
| Type | `VT_I4`; display name "BitLocker status" (ShellBoost) |
| Microsoft documentation | None. Learn's page for it (`props-system-volume-bitlockerprotection`) returns 404. Learn's Volume property list (updated 2025-03-11) has only `System.Volume.FileSystem`, `System.Volume.IsMappedDrive` and `System.Volume.IsRoot` |
| Windows SDK | Not in `propkey.h` (SDK 10.0.28000.3231), which defines only `PKEY_Volume_FileSystem`, `PKEY_Volume_IsMappedDrive` and `PKEY_Volume_IsRoot`. So it is not in the `windows` crate either. Resolve it by name with `PSGetPropertyKeyFromName` |
| Related properties | `System.Volume.BitLockerRequiresAdmin` (Boolean), `System.Volume.BitLockerCanChangePin`, `System.Volume.BitLockerCanChangePassphraseByProxy` (ShellBoost) |
| Microsoft's own use | Explorer's drive details (`HKCR\Drive` `PreviewDetails` lists `*System.Volume.BitLockerProtection`). Also the BitLocker commands on a drive's context menu, whose `AppliesTo` rules test its value (§2.2). Read from a third-party copy of the default `HKCR\Drive` key in the Tron project's repair files; that copy does not say which Windows version it comes from. The probe prints the runner's own rules |

### 2.2 Values

The names below are those of the property's own schema. TasksMack (pull request #2623, merged 19 Oct 2026) read them through `IPropertyDescription::GetEnumTypeList`. No Microsoft page lists them.

Microsoft's own context-menu rules in `HKCR\Drive\shell` agree with the names. Each verb is named here by its registry key (its label is a resource string, not resolved here):

- `encrypt-bde`, `encrypt-bde-elev`: `System.Volume.BitlockerProtection:=2`
- `manage-bde`, `manage-bde-elev`: `(System.Volume.BitLockerProtection:=1 OR System.Volume.BitLockerProtection:=3 OR System.Volume.BitLockerProtection:=5)`
- `resume-bde`, `resume-bde-elev`: `System.Volume.BitlockerProtection:=5`
- `unlock-bde`: `System.Volume.BitLockerProtection:=6`
- Each `-elev` variant has `HasLUAShield` and applies when `System.Volume.BitLockerRequiresAdmin` is True. The plain variant applies when it is False.

| Value | Schema name | Other evidence | Confidence in the meaning | Gate |
|---|---|---|---|---|
| 1 | On | <ul><li>Reported for a fully encrypted, protection-on C: on Windows 11 Pro and Enterprise (the asker in Microsoft Q&A 5959260).</li><li>Read by TasksMack, unelevated, for C:.</li><li>A 2024 gist: "1 - Encrypted".</li><li><code>manage-bde</code> applies at 1; <code>encrypt-bde</code>, <code>resume-bde</code> and <code>unlock-bde</code> do not.</li></ul> | High that 1 is the fully-on state. Medium-high, until the probe has run, that no clear-key or partly encrypted state reads 1 | **Confirmed** |
| 2 | Off | `encrypt-bde` applies only at 2; the gist: "2 - Not encrypted" | High | Not confirmed |
| 3 | Encrypting | In `manage-bde`'s set | Medium (schema only); paused encryption unverified | Not confirmed |
| 4 | Decrypting | none | Medium (schema only) | Not confirmed |
| 5 | Suspended | `resume-bde` applies only at 5 | High | Not confirmed |
| 6 | Locked | `unlock-bde` applies only at 6 | High | Not confirmed |
| 7 | Not encryptable | TasksMack: a removable D: read 7 | Medium | Not confirmed |
| 8 | Waiting for activation | The Control Panel status of that name is "BitLocker is enabled with a clear protector key and requires further action to be fully protected" (operations guide) | Medium (schema only) | Not confirmed |
| 0, 9 and up, `VT_EMPTY` | not in the schema | The gist calls 0 "Cannot be encrypted"; windows_exporter's old code read an empty value as 0 | none | Not confirmed |

### 2.3 Mappings in circulation that would break the gate

- **Stack Overflow answer 47192128** (9 Nov 2017, score 9, on question 23841973): "If the value of this property is 1, 3, or 5, BitLocker is enabled on the drive. Any other value is considered off."
  - This set is exactly `manage-bde`'s `AppliesTo`: it means "BitLocker is active in some form", not "protected". 3 (Encrypting) leaves part of the volume in plaintext. 5 (Suspended) leaves the key in the clear on the disk.
  - Its comments add a second, unrelated enum: the BitLocker PowerShell module's `VolumeStatus` (0 FullyDecrypted … 7 FullyEncryptedWipeSuspended, 3 May 2018). One commenter read 1/3/5 through that enum and objected (1 May 2023).
- **A 2024 gist** (DeusMaximus, 30 Sep 2024): "0 - Cannot be encrypted. 1 - Encrypted. 2 - Not encrypted." It agrees on 1 and 2 and is silent on 3 to 8.
- **windows_exporter before PR #2533** read `VT_EMPTY` as 0 and reported it as "disabled" (issue #2290).

**Rule:** only 1 confirms. A copy of the 1/3/5 rule anywhere in the code would be the dangerous error.

### 2.4 Elevation, accounts and editions

No elevation is needed on Windows 11 Pro and Enterprise, but several account types get no value.

| Context | Reading | Source |
|---|---|---|
| Windows 11 Pro/Enterprise, the asker's account | 1 for an encrypted, protection-on C: | Q&A 5959260 (question, 28 Jul 2026) |
| Unelevated user (the TasksMack author's PC) | 1 for C:, 7 for a removable D: | TasksMack PR #2623 |
| Normal user, interactive, and normal user in an S4U scheduled task | Works | windows_exporter PR #2533 (test table; verified on Windows 11 build 26300) |
| Non-administrator PowerShell, `Shell.Application` | 1 for C: | windows_exporter issue #2290 (27 May 2026) |
| LocalSystem, session 0 and 1 | `VT_EMPTY` | windows_exporter PR #2533 and its `fveapi.go` header |
| `NT SERVICE\windows_exporter` (virtual service account), session 0 | Fails | windows_exporter PR #2533 |
| Standard user, Windows 11 IoT Enterprise LTSC, build 26100.3194, C: fully encrypted with protection on | `VT_EMPTY`. `GetProperty` returns 0x000401A0, a success code (`INPLACE_S_TRUNCATED`). WMI as the same user: 0x80041003 (access denied) | Q&A 5959260 (28 to 29 Jul 2026; no resolution, only speculation from Microsoft-external staff) |
| Administrator | Not reported separately | The probe reads both |

Every failure above gives "not confirmed", the safe side. For an interactive desktop app, the failures that matter are the IoT edition (the gate stays in memory mode) and any edition not yet seen.

### 2.5 Cached or live

No source says.

- Explorer's drive icons follow state changes, which suggests the value is read on demand. That is inference.
- Issue #2290 describes a reading that did not change after re-encryption, but that was the exporter's own bug: an empty value read as 0.
- The probe answers the question. After each state change it reads fveapi first, then the property in four places:
  - in its own process, with a new shell item;
  - in a new administrator process;
  - in two standard-user processes;
  - then fveapi again.
- A same-process reading that lags the others shows a per-process cache. The gate creates a new shell item for every reading in any case (§6.3).

### 2.6 Windows 10 22H2 and Windows 11

- **Windows 10.** The 2017 answer dates from Windows 10. A comment of 4 Oct 2020 says its code "runs on Windows 10 (19041)".
  - 22H2 (build 19045) is serviced from the 19041 codebase through enablement packages. So the property very probably exists and behaves the same there. That is inference: no source tests 19045.
- **Windows 11.**
  - Build 26100 reads 1 on Pro/Enterprise and `VT_EMPTY` on IoT Enterprise LTSC (Q&A 5959260).
  - windows_exporter worked on build 26300.
  - TasksMack's build is not stated.
- **Windows Server 2025** (the windows-2025 runner, build 26100) without the BitLocker feature: unknown. The probe shows it.
- **Home with device encryption:** no report. Explorer shows device encryption's warning icon, which suggests the value is set there, but this is unverified.

### 2.7 MSIX and AppContainer

- **The Store package.** A Tauri app's Store package is a full-trust desktop app (`runFullTrust`). Such an app runs at medium integrity, outside an AppContainer; that is general knowledge of full-trust packages, not from a page read today.
  - The shell and the property system load in its own process, as in an unpackaged app. So the reading should be the same.
  - No source reports the property from a packaged app. Microsoft's MSIX page covers file-system and registry virtualization, not shell APIs.
  - The runner's native check runs the WebDriver build, not an installed MSIX, so a packaged check would be a separate test (§9).
- **AppContainer.** No source. Inside an AppContainer, the handler is unlikely to be able to open the volume, so `VT_EMPTY` or an error is the likely result: "not confirmed". This does not apply to a full-trust package.
- **What MSIX does change** is where the data lives: AppData redirection and package volumes (§5).

### 2.8 Reading it

PowerShell, any user, Windows PowerShell 5.1 or PowerShell 7. Use `C:\` with the trailing backslash (§6.3):

```powershell
(New-Object -ComObject Shell.Application).NameSpace('C:\').Self.ExtendedProperty('System.Volume.BitLockerProtection')
```

Rust with `windows` 0.62.2 (the version in the app's `Cargo.lock`): see §6.7. The C++ shape of the same call is in Q&A 5959260 and in the Stack Overflow answer.

## 3. Every other route

| Route | Standard user? | Documented? | What it tells | For the gate |
|---|---|---|---|---|
| **WMI `Win32_EncryptableVolume`** (`root\CIMV2\Security\MicrosoftVolumeEncryption`): `GetProtectionStatus`, `GetConversionStatus`, `GetLockStatus` | **No.** "You must have administrator privileges." A standard user gets 0x80041003 (Q&A 5959260). Granting users rights on the namespace was suggested in that thread. It changes the machine's security and cannot come from a Store app | Yes | Microsoft's definition of protected: PROTECTION ON is "The volume is fully encrypted and the encryption key for the volume is not available in the clear on the hard disk". PROTECTION OFF covers "unencrypted, partially encrypted, or the volume's encryption key is available in the clear" | Calibration only (the probe) |
| **`manage-bde -status`** | No. Learn's pages state no privilege, but every report says it needs elevation (the gist: "Doesn't require administrative rights to check, unlike manage-bde -status"; the AutoIt thread). The probe records its exit as a standard user | Yes | Conversion, percentage, method, protection, lock, protector types | Calibration only |
| **`Get-BitLockerVolume`** (BitLocker module) | No (it uses the WMI class) | Yes | `VolumeStatus`; `ProtectionStatus`, "Whether BitLocker currently uses a key protector to encrypt the volume encryption key"; `LockStatus` | Calibration only |
| **`fveapi.dll` `FveGetStatusW`** (`\\.\C:`, `FVE_STATUS` version 1, 32 bytes) | **Yes.** windows_exporter: "FveGetStatusW returns the same result for LocalSystem and for a non-elevated user". itm4n: the BitLocker control panel "works the same whether you are logged in as a low privilege user or an administrator" | **No.** "Microsoft gives no ABI guarantee" (windows_exporter). The reverse-engineered header "is not up to date": the current structure is V9, the header's V8 (itm4n) | Flags: fully encrypted 0x8, protection active 0x1000, clear key 0x400, locked 0x800, encrypting 0x20, decrypting 0x10, paused 0xC0 (state table in §4) | Optional veto (§6.5) |
| **Registry** `HKLM\SYSTEM\CurrentControlSet\Control\BitLockerStatus\BootStatus` | Readable (itm4n, via a search summary) | No; values unexplained; BitLocker's keys can outlive its state (a Q&A thread, via the same search) | System drive only, meaning unknown | No |
| **Windows Security Center** (`Wscapi.h`) | n/a | Yes | No encryption provider: firewall, auto-update settings, antivirus, antispyware, internet settings, UAC, service | No |
| **Settings** (Privacy & security, Device encryption) | UI only | n/a | "The Settings UI doesn't show device encryption enabled until encryption is complete" | No |
| **BitLocker CSP / MDM Bridge WMI** | No. The CSP is for an MDM server. "For all device settings, the WMI Bridge client must be executed under local system user". Its `Get` on settings "returns the setting configured by the admin" | Yes | Policy, for MDM | No |
| **`DeviceIoControl`** | n/a | Partly | `winioctl.h` and `ntddvol.h` (SDK 10.0.28000) have no BitLocker status control. There is `StorageDeviceSelfEncryptionProperty` (whether a drive can self-encrypt) and `FSCTL_QUERY_PAGEFILE_ENCRYPTION` (the paging file). Reading the volume's first sector for `-FVE-FS-` ("Detecting BitLocker", archived blog) needs a raw volume handle, which a standard user does not get, and it shows only that BitLocker metadata exists, not protection | No |
| **Encryption other than BitLocker** | n/a | n/a | "there is no supported, generic method to reliably detect all possible third-party disk encryption products" (Q&A 5806989) | Reads "not confirmed": costs speed only |

## 4. Misleading states

The "Shell property" column shows the expected values, which the probe's VHDX rows test. The fveapi flags are windows_exporter's, measured on Windows 11 build 26300 with WMI's protection, conversion and lock status alongside.

| State | What it means for data at rest (Microsoft) | Shell property | fveapi flags; WMI P/C/L | Gate |
|---|---|---|---|---|
| Off | Plaintext | 2 | 0x00000004; 0/0/0 | No |
| Encrypting, or encryption paused | Partly plaintext: WMI calls a partly encrypted volume "PROTECTION OFF" | 3 (paused: unverified) | 0x00042121; 0/2/0. Paused: 0x000401A1; 0/4/0 | No |
| On | Fully encrypted, key protected | 1 | 0x00041109; 1/1/0. OS volume with TPM: 0x00045309 | **Yes** |
| On, used space only (finished) | "BitLocker automatically encrypts data as it is saved, ensuring that no data is stored unencrypted". Free space may still hold plaintext written before encryption. Under the gate, that is never the app's data, because it never wrote while unconfirmed | 1 expected (probe row "on (used space only)") | as On | Yes |
| Suspended | "Suspend keeps the data encrypted but encrypts the BitLocker volume master key with a clear key. The clear key is a cryptographic key stored unencrypted and unprotected on the disk drive." Some updates suspend it until a restart | 5 | 0x00040509; 0/1/0 | No |
| Waiting for activation: a clear key and no protector. This covers pre-provisioned drives, and device encryption until its recovery key is backed up | Device encryption starts "with a clear key that is the equivalent of standard BitLocker suspended state", shown "with a warning icon in Windows Explorer". "If a device uses only local accounts, then it remains unprotected even though the data is encrypted." Waiting for Activation: "the volume isn't in a protected state" | 8 expected, perhaps 5. The probe's row "clear key, no key protector" approximates it (suspend, then delete every protector) | Clear key 0x400 with no protector bits (not verified by windows_exporter); WMI 0 | No |
| Decrypting, or decryption paused | Being turned into plaintext | 4 | 0x00042111; 0/3/0. Paused: 0x00040191; 0/5/0 | No, and the copy must go (§6.4) |
| Locked (a data volume) | Not readable; the app cannot use it | 6 | 0x00041909; 2/-/1 | No |
| TPM-only protector | Protected by BitLocker's definition. Physical attacks on some hardware are a residual risk (§6.6) | 1 | as On | Yes |
| Hardware encryption (a self-encrypting drive under BitLocker) | WMI: "BitLocker is the key manager for the band". Relies on the drive's firmware | 1 (unverified) | not measured | Yes, with a residual risk |
| Encrypted by another product | Unknowable through Windows | 2 or 7 (unverified) | not BitLocker | No (speed only) |
| Not encryptable | Removable media and the like | 7 | not measured | No |

## 5. Which volumes the gate must check

Member data can reach a volume other than the data folder's.

- **The data folder** (the app's folder under `%LOCALAPPDATA%`, which holds WebView2's user data, including its crash reports). Check the volume of the path as written and the volume of the path the file system resolves (`GetFinalPathNameByHandleW`). This catches junctions, symbolic links and mount points.
- **Packaged (MSIX):**
  - On Windows 10 1903 and later, "New files and folders created under the following directories are redirected to a per-user, per-package private location: Local, … Roaming, …". The files then appear at their real `AppData` path to the app.
  - That location (`%LOCALAPPDATA%\Packages\<package family name>\LocalCache`) normally shares the profile's volume, but not always:
    - "You can create package volumes on other local drives, removable media, or supported network storage" (package volumes page);
    - `Move-AppxPackage` "also moves your application data to the specified volume";
    - a community report places such data under `<drive>\WpSystem\<SID>\AppData\Local\Packages\…`; Microsoft does not document how.
  - So when packaged, the gate also checks the `LocalCache` folder, both as written and resolved.
- **The profile on another volume, or on a share.** A share has no BitLocker reading, so it reads "not confirmed".
- **`%TEMP%`** (the app, WebView2, crash reporters).
- **The system drive.**
  - Hibernation: "The Hiberfil.sys hidden system file is located in the root folder of the drive where the operating system is installed". BitLocker on the OS drive "provides extra security for the hibernate mode".
  - Crash dumps: "A page file or dedicated dump file is used to write a crash dump file (*Memory.dmp*) to disk", and BitLocker "has a storage driver stack that ensures memory dumps are encrypted when BitLocker is enabled". Also check the volume that `DumpFile` names, where the dump file ends up.
- **Every paging-file volume.** Paging files can sit on several volumes ("If a system is configured to have more than one page files, the page file that responds first is the one that is used"). Data held in memory, the fallback included, can be paged out to any of them. `fsutil behavior set encryptpagingfile 1` encrypts the paging file after a restart, but that needs an administrator.
  - The list comes from `HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Memory Management` `ExistingPageFiles` or from WMI's `Win32_PageFileUsage`. The probe shows whether a standard user can read each. If neither can be read, the result is "not confirmed".
- **A dedicated dump file's volume.** "Dedicated dump files can be put on any disk volume that can support a page file" (`CrashControl` `DedicatedDumpFile`).

Not checked: shadow-copy storage placed on another volume, and data an administrator copies elsewhere.

The registry value names in this section (`ExistingPageFiles`, `DumpFile`, `DedicatedDumpFile`) are recalled, not read on a page today. The probe prints what each holds on the runner, and whether a standard user can read it.

## 6. Verdict and gate design

### 6.1 Verdict

**Partly reliable: usable as a conservative gate once the probe has confirmed the mapping.**

- **Where it is reliable enough.** The value 1 is the schema's "On", the value Explorer's details show. Microsoft's own context-menu rules offer `manage-bde` at 1, and none of `encrypt-bde`, `resume-bde` or `unlock-bde`. Every reported failure (`VT_EMPTY`, an error) falls on the safe side.
- **Where it is not.**
  - It is undocumented and may change without notice.
  - The meaning of 1 for every clear-key and paused state rests on the schema's names until the probe shows it.
  - Whether it is cached is unknown.
  - Some editions and accounts get nothing.
  - It sees only BitLocker.
  - It says nothing about how strong the protector is (TPM-only).

### 6.2 What counts as confirmed

1. Build the list of paths (§5). Create the empty data folder first: a resolved path needs an existing folder. For paging and dump files, use their volume roots.
2. For each path, take the volume root of the path as written and of the path as resolved. Refuse a relative path. Remove duplicates.
3. On a single-threaded COM apartment, for each root:
   - `PSGetPropertyKeyFromName("System.Volume.BitLockerProtection")`, which must give `{2d15a9a1-a556-4189-91ad-027458f11a07}` 1717;
   - then a new `SHCreateItemFromParsingName(root)`;
   - then `IShellItem2::GetProperty`.
4. **Confirmed if and only if** the list is not empty and every root gives `VT_I4` 1. Any other type, any other value, any error or any path that cannot be resolved means "not confirmed".
5. If the optional veto is on (§6.5), a successful fveapi reading that contradicts "on" also means "not confirmed".

### 6.3 When and how to read

- **When:**
  - At every start, before the copy is opened.
  - Before each batch of writes. A reading older than the last batch does not count.
  - Every few minutes while the copy is open.
  - Each reading takes one property read per volume. windows_exporter's whole disk scrape through the shell took about 36 ms.
- **How:**
  - A new shell item each time, never a cached one.
  - The root with its trailing backslash: `C:` parses as the current folder on C:, which gives no value (issue #2290).
  - On a thread of its own, in a single-threaded apartment (the sketch's `with_sta`).

### 6.4 The fallback

- **Not confirmed at a start:**
  - Open no on-disk copy, and run the session from memory.
  - Remove an existing copy through D4 #4's condemn path: a new folder, then the sweep (`local-protection.md` 3.12).
  - Deleting does not remove ciphertext from free space on a suspended volume. It still takes the files out of reach, and nothing better is available to the app.
- **Not confirmed mid-session:** stop writing, continue from memory, and condemn at the next start.
- **Explain it to the user in one line.** Say that the app keeps no copy on this PC's drive, so it starts more slowly, because the drive is not confirmed protected. Say what an administrator can do:
  - turn on BitLocker and let it finish;
  - or, for device encryption, sign in with a Microsoft account or join the device to Microsoft Entra ID or Active Directory, so that its recovery key is backed up and the clear key removed.
- **Memory is not disk-free.** Paging, hibernation and crash dumps can write memory to the volumes in §5. The fallback cannot prevent that on a PC whose volumes are not protected.
  - Whether the most sensitive fields are downloaded at all on such a PC, and how WebView2's own storage stays off the disk in memory mode, remain the owner's product decisions (ADR 0022:347-351). `encryption-gate.md` §4 and §3 answer them under option B, and put both to the owner as P8-M, with those answers recommended and built meanwhile (`encryption-gate.md` §8.2). The WebView2 page read documents `IsInPrivateModeEnabled` but not where InPrivate keeps its data, so phase 8 tests it on Windows (LM23 and its calibration).

### 6.5 An optional veto from fveapi

- **What it is:** `FveGetStatusW(L"\\\\.\\C:", &status)` with `FVE_STATUS` version 1 (32 bytes). A bare `C:` fails with `E_ACCESSDENIED`.
- **When it refuses:** when it succeeds and the flags are not "fully encrypted and protection active, with no clear key, lock, conversion or pause". That is:
  - `(flags & 0x1009) != 0x1009`, or
  - `flags & (0x0004 | 0x0030 | 0x00C0 | 0x0400 | 0x0800)` is not 0.
- **It never confirms on its own.** A missing DLL, a missing export or an error leaves the shell's answer as it is. So a structure change can only cost speed.
- **What it guards against:** a wrong mapping and a stale shell value. The shell's handler probably uses the same API underneath, so it is not an independent witness.
- **The decision:** take it after the probe. It is worth it if the probe shows any shell staleness. It also adds a second undocumented dependency.

### 6.6 Failure modes and residual risks

| Failure | Effect | Side | Mitigation |
|---|---|---|---|
| No value (IoT LTSC, service accounts, AppContainer, a share, Server without the feature) | Not confirmed | Safe | None needed: memory mode, with the one-line explanation |
| The mapping differs on some build, for example 1 for a clear-key state | False confirmed | **Dangerous** | The probe now; the key check; the optional veto; re-run the probe when the runner image's Windows changes |
| A stale value | False confirmed for a while | **Dangerous**, bounded | A new item per reading; re-check before writes; the probe measures staleness |
| The data is on a volume not checked | False confirmed | **Dangerous** | §5's list, each path also resolved, and `LocalCache` when packaged |
| The user suspends or decrypts BitLocker after the copy is written | The copy has a clear key, or turns into plaintext, until the next check | Residual | Re-check interval; condemn on detection. An administrator can always copy the data first |
| TPM-only protection; flawed self-encrypting drive firmware | Protected by Microsoft's definition but open to some physical attacks | Residual | Outside the app; administrators can add a PIN |
| Memory paged, hibernated or dumped to an unprotected volume in memory mode | Exposure | Residual | Outside the app (§6.4) |
| Non-BitLocker encryption | Not confirmed | Safe | None |

### 6.7 Rust sketch (`windows` 0.62.2)

The `windows` dependency needs these features:

- `Win32_Foundation`
- `Win32_Security`
- `Win32_Storage_FileSystem`
- `Win32_System_Com`
- `Win32_System_Com_StructuredStorage`
- `Win32_System_Variant`
- `Win32_UI_Shell`
- `Win32_UI_Shell_PropertiesSystem`

`cargo check` and `cargo clippy -- -D warnings` pass for `x86_64-pc-windows-gnu` in a scratch crate. It has not run on Windows.

The caller builds `paths` (§5):

- the data folder;
- packaged, `LocalCache` (`%LOCALAPPDATA%\Packages\<GetCurrentPackageFamilyName()>\LocalCache`);
- `std::env::temp_dir()`;
- the system drive's root;
- the volume root (such as `D:\`) of each paging file and of the dump files (`DumpFile`, and `DedicatedDumpFile` if set). Pass roots, not the files: a paging file cannot be opened, and a dump file may not exist.

```rust
//! D4 gate sketch: is every volume that would hold member data BitLocker-protected?
//! "Confirmed" only when System.Volume.BitLockerProtection reads VT_I4 1 ("On") for each
//! volume; anything else (another value, VT_EMPTY, an error) is "not confirmed".
#![cfg(windows)]

use std::os::windows::ffi::OsStrExt;
use std::path::Path;

use windows::core::{w, Result, GUID, HSTRING, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, E_INVALIDARG, PROPERTYKEY};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, GetFinalPathNameByHandleW, GetVolumePathNameW, FILE_FLAG_BACKUP_SEMANTICS,
    FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
    VOLUME_NAME_DOS,
};
use windows::Win32::System::Com::StructuredStorage::{PropVariantClear, PROPVARIANT};
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
use windows::Win32::System::Variant::VT_I4;
use windows::Win32::UI::Shell::PropertiesSystem::PSGetPropertyKeyFromName;
use windows::Win32::UI::Shell::{IShellItem2, SHCreateItemFromParsingName};

/// The value of System.Volume.BitLockerProtection that alone counts as protected ("On").
pub const BITLOCKER_ON: i32 = 1;

/// The property's key as the schema gives it today (ShellBoost's reference; the probe prints
/// the runner's). Another key under the same name reads as not confirmed.
const BITLOCKER_KEY: PROPERTYKEY = PROPERTYKEY {
    fmtid: GUID::from_u128(0x2d15a9a1_a556_4189_91ad_027458f11a07),
    pid: 1717,
};

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain(std::iter::once(0)).collect()
}

fn from_wide(buf: &[u16]) -> String {
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..len])
}

/// The path after links, junctions and redirection, as the file system resolves it:
/// `C:\...` or `\\server\share\...` (GetFinalPathNameByHandleW gives `\\?\C:\...` or
/// `\\?\UNC\server\share\...`). The path must exist: create the empty data folder first.
pub fn final_path(path: &Path) -> Result<String> {
    let name = wide(path);
    unsafe {
        let handle = CreateFileW(
            PCWSTR(name.as_ptr()),
            FILE_READ_ATTRIBUTES.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS, // opens a directory too
            None,
        )?;
        let mut buf = vec![0u16; 32768];
        let len = GetFinalPathNameByHandleW(handle, &mut buf, VOLUME_NAME_DOS) as usize;
        let _ = CloseHandle(handle);
        if len == 0 || len >= buf.len() {
            return Err(windows::core::Error::from_thread());
        }
        let full = from_wide(&buf[..len]);
        // Never a relative path: GetVolumePathNameW would take it from the current directory.
        if let Some(share) = full.strip_prefix(r"\\?\UNC\") {
            Ok(format!(r"\\{share}"))
        } else if let Some(local) = full.strip_prefix(r"\\?\") {
            Ok(local.to_string())
        } else {
            Err(E_INVALIDARG.into())
        }
    }
}

/// The root of the volume holding `path`: `C:\` for a drive, `\\server\share\` for a share
/// (no BitLocker reading), or the folder a volume is mounted on (untested: whatever it
/// reads, only 1 confirms). A relative path is refused.
pub fn volume_root(path: &Path) -> Result<String> {
    if !path.is_absolute() {
        return Err(E_INVALIDARG.into());
    }
    let name = wide(path);
    let mut buf = vec![0u16; 32768];
    unsafe { GetVolumePathNameW(PCWSTR(name.as_ptr()), &mut buf)? };
    Ok(from_wide(&buf))
}

/// System.Volume.BitLockerProtection for a drive root such as `C:\` (the trailing backslash
/// matters: `C:` parses as the current directory on C:). `Ok(None)` when the shell gives no
/// VT_I4 (VT_EMPTY: a service account, some editions, a folder rather than a drive).
/// Call on a thread where COM is initialised (see `with_sta`).
pub fn bitlocker_protection(root: &str) -> Result<Option<i32>> {
    unsafe {
        // Undocumented property, not in propkey.h: resolved from the schema by name.
        let mut key = PROPERTYKEY::default();
        PSGetPropertyKeyFromName(w!("System.Volume.BitLockerProtection"), &mut key)?;
        if key != BITLOCKER_KEY {
            return Ok(None);
        }
        // A new shell item for every read.
        let item: IShellItem2 = SHCreateItemFromParsingName(&HSTRING::from(root), None)?;
        let mut value: PROPVARIANT = item.GetProperty(&key)?;
        let inner = &value.Anonymous.Anonymous;
        let read = if inner.vt == VT_I4 { Some(inner.Anonymous.lVal) } else { None };
        let _ = PropVariantClear(&mut value);
        Ok(read)
    }
}

/// Runs `work` on a new thread in a single-threaded COM apartment.
pub fn with_sta<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> T {
    std::thread::spawn(move || unsafe {
        let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let result = work();
        if init.is_ok() {
            CoUninitialize();
        }
        result
    })
    .join()
    .expect("the BitLocker check's thread panicked")
}

/// The gate: true only if every path's volume (as written, and as resolved) reads "On".
/// `paths`: the data folder (and, packaged, its LocalCache folder), %TEMP%, the system
/// drive's root (hibernation file, crash dumps) and each paging file's drive.
pub fn protection_confirmed(paths: Vec<std::path::PathBuf>) -> bool {
    with_sta(move || {
        let mut roots: Vec<String> = Vec::new();
        for path in &paths {
            let Ok(root) = volume_root(path) else { return false };
            roots.push(root);
            let Ok(resolved) = final_path(path) else { return false };
            let Ok(root) = volume_root(Path::new(&resolved)) else { return false };
            roots.push(root);
        }
        roots.sort();
        roots.dedup();
        !roots.is_empty()
            && roots
                .iter()
                .all(|root| matches!(bitlocker_protection(root), Ok(Some(BITLOCKER_ON))))
    })
}
```

## 7. The probe (windows-2025, by hand only)

### 7.1 What it does

`bitlocker-probe.ps1` is proposed for `apps/desktop/scripts/` and runs as the last step of the Windows job (§8). It is Windows PowerShell 5.1, ASCII only, with C# 5 for `Add-Type`. Every step records whether it worked, and the next step runs either way. It always exits 0, and its step does not fail the job.

0. **Facts.**
   - Windows, product type and architecture; the image (`ImageOS`, `ImageVersion`); UAC's `EnableLUA` and `ConsentPromptBehaviorAdmin`.
   - The account: administrator, interactive, batch, integrity level, session.
   - BitLocker's tools: the `BitLocker` feature's install state, `manage-bde.exe`, the PowerShell module, `fveapi.dll`, the WMI class, the BDESVC service, the `fvevol` driver.
   - The property's key and that of `BitLockerRequiresAdmin`, and the display label of each value 0 to 10 (`PSFormatForDisplayAlloc`), which checks TasksMack's names on the runner.
   - The `HKCR\Drive\shell` verbs' `AppliesTo` rules.
   - The fixed drives; the paging files' drives (WMI and registry); `HibernateEnabled`; `DumpFile`, `DedicatedDumpFile`; `BitLockerStatus\BootStatus`.
1. **Every fixed drive, read every way.**
   - The property through `IShellItem2::GetProperty` (the app's route) and through `Shell.Application`.
   - `FveGetStatusW`.
   - `manage-bde -status`, WMI's three methods, and `Get-BitLockerVolume`.
   - Each reading is done four times: by the administrator in the probe's process, by the administrator in a new process, and by the new standard user twice (§7.2).
2. **The feature.** On Windows Server without the feature: `Install-WindowsFeature BitLocker -IncludeManagementTools` with no restart. It records `Success`, `RestartNeeded`, `ExitCode`, the time taken and the tools afterwards, then reads C: again. Microsoft says "The BitLocker feature requires a restart to complete its installation", so `RestartNeeded` is expected to say Yes.
3. **A 2 GB VHDX** (diskpart; NTFS; a free letter from Q to Y; a random password protector, masked), taken through these states, each read the same ways:
   - off;
   - encryption paused;
   - encrypting;
   - on;
   - suspended;
   - clear key with no protector (suspend, then delete every protector);
   - on again (password protector added, resumed);
   - locked;
   - on (unlocked);
   - decryption paused;
   - decrypting;
   - off;
   - on (used space only).

   If BitLocker does not work without the restart, this part stops at `Enable-BitLocker`, and the report says why.
4. **Cleanup:** the VHDX is detached; the scheduled task, the user, its profile and the work folder `C:\blprobe` are removed. The feature stays installed on the throwaway runner.

The report is Markdown in the log and in the job's summary, followed by the whole reading as JSON in a collapsed log group. The time taken is estimated at 10 to 20 minutes; it has not run. The step's limit is 25 minutes.

### 7.2 The standard user, and how it reads

- **The account.** A new local account, `blp` plus 12 random hex digits, with a random password, a member of Users only. Both are masked in the log (`::add-mask::`). It gets Modify on `C:\blprobe`, where the probe copies itself, because the workspace on D: may not be readable by it.
- **Interactive logon.** `System.Diagnostics.ProcessStartInfo` with `UserName`, `Domain = '.'`, `Password` and `LoadUserProfile`, which calls `CreateProcessWithLogonW`.
  - It is an interactive logon with the user's profile loaded, the closest to the app's real user. The reader prints its token's facts (INTERACTIVE group, medium integrity, session), which shows that.
  - It differs from a console sign-in: the user has no session or Explorer of their own. The property's handler runs inside the reader's own process, so that should not matter.
- **Batch logon.** A scheduled task registered with the user's stored password and `-RunLevel Limited`, which runs in session 0.
  - Learn says the wizard grants "Log on as a batch job" automatically when a task is given a user name and password. Whether `Register-ScheduledTask` does the same, the task's result shows.
  - It is close to windows_exporter's "S4U task" row (also a batch logon, there without a stored password). It matters less for the app, which runs interactively.
- **Each reader** runs `bitlocker-probe.ps1 -Mode Reader` and writes JSON to `C:\blprobe`, which the main process reads back.

### 7.3 What it prints, and what it hides

- **It prints only states and values:**
  - readings and their HRESULTs;
  - Windows' caption, version and build;
  - the image name and version, which the runner logs already;
  - drive letters and file systems;
  - the property keys (public constants);
  - verb rules, timings, and protector types (never their IDs).
- **`Hide` replaces, in every printed text and in the JSON:**
  - the computer name, domain and user name with `<hidden>`;
  - the probe user's name and both passwords with `<hidden>` (and they are masked);
  - every GUID except the two property keys (volume and protector IDs) with `<guid>`;
  - `S-1-5-21-…` SIDs with `<sid>`;
  - 48-digit recovery passwords.
- **Raw output stays inside the probe.** `manage-bde -status` is parsed, never printed raw, and the protector commands' output is discarded. The repository is public, so its Actions logs are public too.

### 7.4 How to read the results

The VHDX table has one row per state. In each row, the standard-user columns should equal the administrator's, and the same-process column should equal the new-process ones.

**Judge each value against the state its own reader saw, not against the row's name** (the review of 11 Dec 2026, BL-1). Each reader takes an fveapi reading next to its shell value, and the table shows it beside the value. The manage-bde and WMI columns are read once, at the row's start, so they show the state the row began in, not the one each reader met. A row whose fveapi states before and after its readings differ is marked "changed during the readings". In such a row, a value is wrong only if it disagrees with its own reader's fveapi state. For example, in the "encrypting" row, a task reader that read 1 beside an fveapi state of "on" saw encryption finish: that is not "1: unsafe". Only 1 beside an fveapi state that is not fully on counts as unsafe. Likewise, if encryption finished before the pause, the "encryption paused" row shows "Fully Encrypted" and says nothing about pausing.

The committed probe, `apps/desktop/scripts/bitlocker-probe.ps1` on `2.0/phase-7-package-checks` (6fe6b49 and its review's fix round), is authoritative. It differs from §7.6's copy: it has a budget of its own, it does not retry a reader that hung, it prints one line per reading, it starts the Secondary Logon service, it stops a feature install that ran past its limit, and it shows each reader's own fveapi state.

| Row | Expected | If instead |
|---|---|---|
| off (a new volume) | 2 | Something else: re-check the mapping |
| encryption paused | 3 | **1 while its own reader's fveapi state is not fully on: unsafe.** Paused conversion must never confirm |
| encrypting | 3 | **1 while its own reader's fveapi state is not fully on: unsafe.** 1 beside "on" means encryption finished during the readings |
| on | 1 | Not 1: the gate would never confirm (speed only, but a design problem) |
| suspended | 5 | **1: unsafe** |
| clear key, no key protector | 8 or 5 | **1: unsafe.** This is the device-encryption-before-backup case |
| on (password protector added, resumed) | 1 | as "on" |
| locked | 6 | **1: unsafe** |
| on (unlocked) | 1 | as "on" |
| decryption paused, decrypting | 4 | **1: unsafe.** 2 beside an fveapi state of "off" means decryption finished during the readings |
| off (decrypted) | 2 | 1: stale or unsafe |
| on (used space only) | 1 | Not 1: such PCs never confirm (speed only) |

| Other observation | Meaning | Then |
|---|---|---|
| The same-process reading lags fveapi or the new processes | A per-process cache | Read in a short-lived helper, or turn the veto on |
| The standard user gets `VT_EMPTY` where the administrator gets values | It depends on elevation | The gate would never confirm for most users. That is safe but defeats the fast path, so revisit fveapi |
| The batch task gets nothing and the interactive logon works | Like windows_exporter's service accounts | Irrelevant to an interactive app |
| Server without the feature: `VT_EMPTY` | Expected | None |
| The labels for 1 to 8 differ from §2.2 | The schema differs from TasksMack's report | Re-derive the mapping |

### 7.5 Checks run on the script here (Linux; not Windows)

- PowerShell 7.7.0's parser finds 0 errors. A scan of its syntax tree finds no PowerShell 7-only syntax (ternary, pipeline chains, `??`, `?.`). It is ASCII only.
- Its C# compiles with Mono's `mcs -langversion:5` (and `:4`). Under Mono x64 the structure sizes match Windows': `FveStatusV1` is 32 bytes with `ConvertedPercent` at 16; `PropVariant` is 24 with the value at 8; `PropertyKey` is 20.
- A harness loads its functions without running it, then checks:
  - the fveapi flag table (12 cases);
  - `manage-bde -status` parsing (on, off, access denied);
  - masking (computer name, GUIDs except the property key, SIDs, recovery and other passwords);
  - the Markdown and JSON report from synthetic readings.
  - Result: 0 failures.
- Everything Windows-specific is unverified until its first run: COM, fveapi, the user and its logons, the task, BitLocker, diskpart.

### 7.7 Results of the first run (Desktop run 48715209807, 11 Dec 2026, windows-2025)

The probe ran at 6fe6b49, before its review's fix round, in 1,132 s, and stopped on its 20-minute budget before the "locked" row. The rows "locked", "on (unlocked)", "decryption paused, decrypting", "off (decrypted)" and "on (used space only)" were not reached. The runner was Windows Server 2025 Datacenter 10.0.26100 (image win25-vs2026 20261129.326.1), with the BitLocker feature **already installed** (BDESVC stopped, manual; fvevol running), so the states ran without a restart.

**Administrator (High integrity), the same process, a new process and Shell.Application, all agreeing:**

| Row | Value | fveapi (flags, converted) | manage-bde |
|---|---|---|---|
| fixed C: and D:, a new VHDX | 2 | off (0x00004004 / 0x00000004, 0%) | Fully Decrypted, Protection Off |
| encryption paused | 3 | encryption paused (0x002001A1, 3.1–3.5%) | Encryption Paused, Protection Off |
| encrypting | 3 | encrypting (0x00202121, 3.5–3.7%) | Encryption in Progress, Protection Off |
| on | **1** | on (0x00201109, 100%) | Fully Encrypted, Protection On |
| suspended | 5 | suspended (0x00200509, 100%) | Fully Encrypted, Protection Off |
| clear key, no key protector | 5 | clear key, no protector (0x00000409, 100%) | Fully Encrypted, Protection Off, None Found |
| on (password protector added, resumed) | **1** | on (0x00201109, 100%) | Fully Encrypted, Protection On |

- **No unsafe state read 1.** The decisive rows read 3 (paused), 3 (encrypting), 5 (suspended) and 5 (clear key: not 8, as §2.2 expected for "waiting for activation"). Only the two fully protected rows read 1.
- **Live, not cached:** the same process's readings followed every state change (2, 3, 3, 1, 5, 5, 1), on a new shell item each time.
- The schema's labels are as §2.2 gives them (1 On … 8 Waiting for activation); 0, 9 and 10 have none. The drive verbs' rules match §2.2, with one addition: `encrypt-bde` also applies at `OnPreProvisioned`. `System.Volume.BitLockerRequiresAdmin` read True for every reader.

**A standard user (a new local user, CreateProcessWithLogonW, Medium integrity, the same session):**
- `System.Volume.BitLockerProtection` was **empty** (`VT_EMPTY`, HRESULT 0x000401A0) for C:, D: and the VHDX in every state, and Shell.Application gave 0. So on this runner the property gives a standard user nothing: the gate would never confirm (safe, but memory-only on every such PC).
- **fveapi worked for the standard user and read every state correctly**, the same as the administrator's: off, encryption paused, on, suspended, clear key with no protector. In the "encrypting" row it read "on, 100%": the 2 GB volume finished encrypting while the readings ran, which is BL-1's case.
- manage-bde, WMI and Get-BitLockerVolume were refused (access denied), as §3 says.
- The logon reader's first reading took about 50 s (it made the new profile); later ones took under 1.5 s.

**The batch task reader never ran** (task result 0x00041303, "has not yet run"), in every row. The probe counted only 0x41301 as hung, so it tried the task again at every reading and waited its full 120 s each time: about 16 of the run's 19 minutes, which is what spent the budget. That is a fault of the probe, not a reading. The second run drops or fixes it, and adds a reader for an administrator's unelevated (UAC-filtered) process.

**What this settles, and what it does not:**
- Where the property has a value, it is exact for this purpose: only full protection reads 1. That is the result the gate's safety rests on (§6.2), now seen on Windows for the administrator's readings.
- Whether a member's own process gets a value is still open. The research's reports of unelevated values come from Windows 11 client PCs (§2.4); this run, on a server SKU in a CreateProcessWithLogonW session, got none. Not tested: an administrator account's unelevated (filtered) token, which is how most members run; Windows 11 client; a session with Explorer running.
- fveapi gives a standard user a full and correct reading on this runner. It is undocumented (§6.5), so making it able to confirm, and not only to refuse, is a design decision for phase 8's revision, under high-risk review.
- The rows not reached ("locked", "decrypting", "decryption paused", "off (decrypted)", "on (used space only)") stay unverified.

### 7.8 Results of the second run (Desktop run 48727364691, 11 Dec 2026, windows-2025)

The probe ran at 9771cde (after its review's fixes) in 362 s of its 20-minute budget. It reached every state row, and cleaned up: the VHDX detached, both accounts and their profiles removed. Runner: Windows Server 2025 Datacenter 10.0.26100 (win25-vs2026 20261129.326.1), BitLocker feature installed, UAC on (EnableLUA 1, ConsentPromptBehaviorAdmin 0), page file on D:, dump file `C:\Windows\MEMORY.DMP`, no hibernation file.

**Readers:**
- the administrator at High integrity: the same process, a new process, and Shell.Application;
- **an administrator account's unelevated token**, which is how most members run: UAC-filtered, elevation Limited, Medium integrity, Administrators deny-only;
- a standard user, through CreateProcessWithLogonW at Medium integrity;
- the batch task reader. It never started (0x00041303), as in run 1, and now counts once as no answer.

| State (VHDX) | Admin, High | Admin, unelevated | Standard user | fveapi flags (every reader) | §6.5 predicate |
|---|---|---|---|---|---|
| off (a new volume) | 2 | empty | empty | 0x00000004 | refuses |
| encryption paused | 3 | empty | empty | 0x002001A1 | refuses |
| encrypting | 3 | empty | empty | 0x00202121 (on, 0x00201109, before the readings ended) | refuses |
| on | **1** | empty | empty | 0x00201109 | **confirms** |
| locked | 6 | empty | empty | 0x00201909 | refuses |
| on (unlocked) | **1** | empty | empty | 0x00201109 | **confirms** |
| decryption paused | 4 | empty | empty | 0x00200191 | refuses |
| decrypting | 4 (2 in a new process, after it finished) | empty | empty | 0x00202111, then off 0x00000004 | refuses |
| off (decrypted) | 2 | empty | empty | 0x00000004 | refuses |
| on (used space only) | **1** | empty | empty | 0x01201109 | **confirms** |
| suspended | 5 | empty | empty | 0x01200509 | refuses |
| clear key, no key protector | 5 | empty | empty | 0x01000409 | refuses |
| on (password protector added, resumed) | **1** | empty | empty | 0x01201109 | **confirms** |

- "Empty" is `VT_EMPTY` with HRESULT 0x000401A0, and Shell.Application gave 0, for every unelevated reading. That includes C: and D: (fixed, not encrypted), where the administrator read 2 and fveapi read off (C: 0x00004004, D: 0x00000004).
- **No UNSAFE mark:** no 1 beside a state that is not fully on.
- WMI, `manage-bde` and `Get-BitLockerVolume` refused both unelevated readers (access denied).
- Each unelevated reader's first reading took 39–56 s, while it made the new profile.
- 0x01000000 appears with used-space-only encryption, and does not change the predicate.

**What this settles:**
- **On this runner, the shell property gives an unelevated process nothing:** neither a standard user nor an administrator's normal, UAC-filtered process gets a value. A gate on the shell property alone would never confirm for the app, which never runs elevated.
  - Not tested: Windows 10 or 11 client, with Explorer running in the session. The research's reports of unelevated values (§2.4) come from client PCs.
- **fveapi works without elevation.** `FveGetStatusW` gave both unelevated readers a full reading of all 13 states, the same as the administrator's.
- **§6.5's predicate classifies all 13 states correctly** (runs 1 and 2 agree):
  - it confirms exactly on, on (unlocked), on (used space only) and on (resumed);
  - it refuses the other nine, among them locked, suspended, clear key, both pauses and both conversions.
- **So the answer to the owner's question is yes, but only through an undocumented API.** Reliable verification without elevation is possible here only through fveapi. Whether fveapi may confirm, and not only refuse, is the phase 8 gate design's decision, under high-risk review (`encryption-gate.md`).

### 7.6 The script

```powershell
<#
.SYNOPSIS
  D4 probe: can a standard user's process tell whether a drive is protected by BitLocker?

.DESCRIPTION
  For the Desktop workflow's Windows job, run by hand only (workflow_dispatch with the
  bitlocker_probe input). On the runner it compares every way of reading a drive's BitLocker
  state, as the administrator and as a new standard user:
    - the shell property System.Volume.BitLockerProtection, the app's planned route, through
      IShellItem2::GetProperty on a new shell item for the drive's root ("C:\"), and through
      Shell.Application's ExtendedProperty;
    - fveapi.dll's FveGetStatusW (undocumented; windows_exporter reads it the same way);
    - manage-bde -status, Get-BitLockerVolume and WMI's Win32_EncryptableVolume (documented).
  Steps, each recorded whether it works or not, the next one running either way:
    0. facts: Windows, this account, BitLocker's tools, the property's key and value labels, the
       shell verbs' AppliesTo rules, the drives, the paging files;
    1. every fixed drive, read every way, as the administrator and as the standard user;
    2. on Windows Server without BitLocker: Install-WindowsFeature BitLocker, no restart; then C:
       again;
    3. a 2 GB VHDX with a password protector, taken through BitLocker's states: off, encryption
       paused, encrypting, on, suspended, clear key without protectors, on, locked, on,
       decryption paused, decrypting, off, on (used space only); read every way at each;
    4. cleanup: the VHDX, the scheduled task, the user and its profile, the work folder.

  The standard user is a new local account, a member of Users only, with a random name and
  password. It reads two ways: through CreateProcessWithLogonW (an interactive logon with its
  profile loaded, as the app's user would be), and through a scheduled task with its stored
  password (a batch logon in session 0).

  It prints states and values only: never a user name, SID, computer name, volume or key
  protector GUID, password or recovery password. The new account's name and both passwords
  are masked in the log (::add-mask::) and never printed; error texts pass through Hide.

  Reader mode (internal): one account's reading of some drives, written to a JSON file.
  Windows PowerShell 5.1 (the C# is C# 5, for its Add-Type).
#>
[CmdletBinding()]
param(
  [ValidateSet('Main', 'Reader')] [string] $Mode = 'Main',
  [string] $Drives = '',
  [string] $Out = '',
  [switch] $Full,
  [switch] $SkipInstall,
  [switch] $SkipVhd
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Property = 'System.Volume.BitLockerProtection'
$RequiresAdminProperty = 'System.Volume.BitLockerRequiresAdmin'
$WindowsPowerShell = Join-Path $env:windir 'System32\WindowsPowerShell\v1.0\powershell.exe'
$ManageBde = Join-Path $env:windir 'System32\manage-bde.exe'
$WmiNamespace = 'root/CIMV2/Security/MicrosoftVolumeEncryption'
$Work = Join-Path $env:SystemDrive 'blprobe'
$TaskName = 'blprobe-reader'

$script:Secrets = New-Object 'System.Collections.Generic.List[string]'
foreach ($known in @($env:COMPUTERNAME, $env:USERDOMAIN, $env:USERNAME)) { if ($known) { $script:Secrets.Add($known) } }
$script:PublicGuids = @()
$script:Native = $false
$script:NativeError = 'not loaded'
$script:User = $null
$script:VhdFile = $null

$CSharp = @'
using System;
using System.Runtime.InteropServices;
using System.Threading;

namespace BlProbe
{
    [StructLayout(LayoutKind.Sequential)]
    public struct PropertyKey
    {
        public Guid FormatId;
        public uint PropertyId;
    }

    // PROPVARIANT on 64-bit Windows: 24 bytes, its value at offset 8.
    [StructLayout(LayoutKind.Explicit, Size = 24)]
    public struct PropVariant
    {
        [FieldOffset(0)] public ushort Vt;
        [FieldOffset(8)] public int Int32Value;
        [FieldOffset(8)] public IntPtr Pointer;
        [FieldOffset(16)] public IntPtr Pointer2;
    }

    // FVE_STATUS version 1 (32 bytes), as windows_exporter's fveapi package declares it.
    [StructLayout(LayoutKind.Sequential)]
    public struct FveStatusV1
    {
        public uint StructureSize;
        public uint StructureVersion;
        public uint Flags;
        public uint Padding;
        public double ConvertedPercent;
        public int LastConvertStatus;
        public uint Padding2;
    }

    [ComImport]
    [Guid("7e9fb0d3-919f-4307-ab2e-9b1860310c93")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IShellItem2
    {
        // IShellItem
        [PreserveSig] int BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
        [PreserveSig] int GetParent(out IntPtr ppsi);
        [PreserveSig] int GetDisplayName(uint sigdnName, out IntPtr ppszName);
        [PreserveSig] int GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
        [PreserveSig] int Compare(IntPtr psi, uint hint, out int piOrder);
        // IShellItem2, in vtable order as far as GetProperty
        [PreserveSig] int GetPropertyStore(int flags, ref Guid riid, out IntPtr ppv);
        [PreserveSig] int GetPropertyStoreWithCreateObject(int flags, IntPtr punkCreateObject, ref Guid riid, out IntPtr ppv);
        [PreserveSig] int GetPropertyStoreForKeys(IntPtr rgKeys, uint cKeys, int flags, ref Guid riid, out IntPtr ppv);
        [PreserveSig] int GetPropertyDescriptionList(ref PropertyKey keyType, ref Guid riid, out IntPtr ppv);
        [PreserveSig] int Update(IntPtr pbc);
        [PreserveSig] int GetProperty(ref PropertyKey key, out PropVariant ppropvar);
    }

    public static class NativeMethods
    {
        [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        public static extern int SHCreateItemFromParsingName(string pszPath, IntPtr pbc, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItem2 ppv);

        [DllImport("propsys.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        public static extern int PSGetPropertyKeyFromName(string pszName, out PropertyKey ppropkey);

        [DllImport("propsys.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        public static extern int PSFormatForDisplayAlloc(ref PropertyKey key, ref PropVariant propvar, int pdff, out IntPtr ppszDisplay);

        [DllImport("ole32.dll", ExactSpelling = true)]
        public static extern int PropVariantClear(ref PropVariant pvar);

        [DllImport("fveapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        public static extern int FveGetStatusW(string volumeName, ref FveStatusV1 status);
    }

    public class ShellReading
    {
        public string Step;
        public int Hr;
        public int Vt;
        public bool HasValue;
        public long Value;
    }

    public class FveReading
    {
        public string Step;
        public int Hr;
        public uint Flags;
        public double Percent;
    }

    public static class Probe
    {
        static readonly Guid IidShellItem2 = new Guid("7e9fb0d3-919f-4307-ab2e-9b1860310c93");

        // Shell and property-system calls run on a new thread in a single-threaded apartment.
        static T OnSta<T>(Func<T> work)
        {
            T result = default(T);
            Exception error = null;
            Thread thread = new Thread(() =>
            {
                try { result = work(); }
                catch (Exception e) { error = e; }
            });
            thread.SetApartmentState(ApartmentState.STA);
            thread.Start();
            thread.Join();
            if (error != null) throw new InvalidOperationException(error.GetType().Name + ": " + error.Message);
            return result;
        }

        public static string Key(string name)
        {
            return OnSta<string>(() =>
            {
                PropertyKey key;
                int hr = NativeMethods.PSGetPropertyKeyFromName(name, out key);
                if (hr < 0) return "not in the schema (hr 0x" + hr.ToString("X8") + ")";
                return key.FormatId.ToString("B") + " " + key.PropertyId;
            });
        }

        public static string Label(string name, int value)
        {
            return OnSta<string>(() =>
            {
                PropertyKey key;
                if (NativeMethods.PSGetPropertyKeyFromName(name, out key) < 0) return null;
                PropVariant pv = new PropVariant();
                pv.Vt = 3; // VT_I4
                pv.Int32Value = value;
                IntPtr text;
                int hr = NativeMethods.PSFormatForDisplayAlloc(ref key, ref pv, 0, out text);
                if (hr < 0) return "hr 0x" + hr.ToString("X8");
                try { return Marshal.PtrToStringUni(text); }
                finally { Marshal.FreeCoTaskMem(text); }
            });
        }

        // The app's route: a new shell item for the path, then IShellItem2::GetProperty.
        public static ShellReading Read(string path, string name)
        {
            return OnSta<ShellReading>(() =>
            {
                ShellReading r = new ShellReading();
                PropertyKey key;
                r.Step = "key";
                r.Hr = NativeMethods.PSGetPropertyKeyFromName(name, out key);
                if (r.Hr < 0) return r;
                r.Step = "item";
                Guid iid = IidShellItem2;
                IShellItem2 item;
                r.Hr = NativeMethods.SHCreateItemFromParsingName(path, IntPtr.Zero, ref iid, out item);
                if (r.Hr < 0 || item == null) return r;
                try
                {
                    r.Step = "property";
                    PropVariant pv;
                    r.Hr = item.GetProperty(ref key, out pv);
                    r.Vt = pv.Vt;
                    if (pv.Vt == 3) { r.HasValue = true; r.Value = pv.Int32Value; }                           // VT_I4
                    else if (pv.Vt == 19) { r.HasValue = true; r.Value = (uint)pv.Int32Value; }               // VT_UI4
                    else if (pv.Vt == 11) { r.HasValue = true; r.Value = (short)pv.Int32Value != 0 ? 1 : 0; } // VT_BOOL
                    NativeMethods.PropVariantClear(ref pv);
                    if (r.Hr >= 0) r.Step = "done";
                }
                finally { Marshal.ReleaseComObject(item); }
                return r;
            });
        }

        // fveapi.dll, undocumented: FveGetStatusW with the version 1 structure; names like \\.\C:.
        public static FveReading Fve(string volume)
        {
            FveReading r = new FveReading();
            FveStatusV1 s = new FveStatusV1();
            s.StructureSize = (uint)Marshal.SizeOf(typeof(FveStatusV1));
            s.StructureVersion = 1;
            try { r.Hr = NativeMethods.FveGetStatusW(volume, ref s); }
            catch (DllNotFoundException) { r.Step = "no fveapi.dll"; return r; }
            catch (EntryPointNotFoundException) { r.Step = "no FveGetStatusW"; return r; }
            r.Step = "done";
            r.Flags = s.Flags;
            r.Percent = s.ConvertedPercent;
            return r;
        }
    }
}
'@

# --- Text: nothing that names the machine or an account, nothing secret -----------------------

function Hide([string] $Text) {
  if (-not $Text) { return $Text }
  foreach ($secret in $script:Secrets) {
    if ($secret -and $secret.Length -ge 3) { $Text = $Text -replace [regex]::Escape($secret), '<hidden>' }
  }
  $Text = [regex]::Replace($Text, '\{?[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}\}?', [Text.RegularExpressions.MatchEvaluator] {
      param($match)
      if ($script:PublicGuids -contains $match.Value.Trim('{', '}').ToLowerInvariant()) { return $match.Value }
      return '<guid>'
    })
  $Text = $Text -replace 'S-1-5-21(-\d+)+', '<sid>'
  $Text = $Text -replace '\d{6}(-\d{6}){7}', '<recovery password>'
  return $Text
}

function Hex($Number) {
  if ($null -eq $Number) { return $null }
  return '0x{0:X8}' -f $Number
}

function Fail($Problem) {
  $e = $Problem
  if ($e -is [System.Management.Automation.ErrorRecord]) { $e = $e.Exception }
  while ($e -is [System.Management.Automation.MethodInvocationException] -and $e.InnerException) { $e = $e.InnerException }
  $text = ([string]$e.Message -replace '\s+', ' ').Trim()
  if ($text.Length -gt 240) { $text = $text.Substring(0, 240) + '...' }
  return Hide ('{0} {1}: {2}' -f $e.GetType().Name, (Hex $e.HResult), $text)
}

function New-Password {
  $bytes = New-Object byte[] 24
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $plain = 'Aa1!' + [Convert]::ToBase64String($bytes)
  $script:Secrets.Add($plain)
  Write-Host "::add-mask::$plain"
  return $plain
}

# A native command's output and exit code; its standard error never stops the script.
function Invoke-Native([string] $File, [string[]] $Arguments) {
  $saved = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $lines = @(& $File @Arguments 2>&1 | ForEach-Object { [string]$_ })
    return @{ Code = $LASTEXITCODE; Lines = $lines }
  } finally { $ErrorActionPreference = $saved }
}

function Initialize-Native {
  try {
    if (-not ('BlProbe.Probe' -as [type])) { Add-Type -TypeDefinition $CSharp -Language CSharp }
    $script:Native = $true
  } catch {
    $script:Native = $false
    $script:NativeError = 'Add-Type: ' + (Fail $_)
  }
}

# --- Readings -----------------------------------------------------------------------------------

# windows_exporter's reading of the FVE_STATUS flags (LOCKED first: a locked volume also reports
# FULLY_ENCRYPTED and PROTECTION_ACTIVE).
function Get-FveState([uint32] $Flags) {
  if ($Flags -band 0x800) { return 'locked' }
  if ($Flags -band 0x4) { return 'off' }
  if (-not ($Flags -band 0x1)) { return 'unknown' }
  $paused = ($Flags -band 0xC0) -ne 0
  if ($Flags -band 0x20) { if ($paused) { return 'encryption paused' } return 'encrypting' }
  if ($Flags -band 0x10) { if ($paused) { return 'decryption paused' } return 'decrypting' }
  if (-not ($Flags -band 0x8)) { return 'unknown' }
  if ($Flags -band 0x1000) { return 'on' }
  if (($Flags -band 0x400) -and -not ($Flags -band 0x300)) { return 'clear key, no protector' }
  return 'suspended'
}

function Read-Shell([string] $Path, [string] $Name) {
  if (-not $script:Native) { return [ordered]@{ error = $script:NativeError } }
  try {
    $x = [BlProbe.Probe]::Read($Path, $Name)
    $value = $null
    if ($x.HasValue) { $value = $x.Value }
    return [ordered]@{ step = $x.Step; hr = (Hex $x.Hr); vt = $x.Vt; value = $value }
  } catch { return [ordered]@{ error = Fail $_ } }
}

function Read-ShellApp([string] $Letter) {
  $shell = $null; $folder = $null; $item = $null
  try {
    $shell = New-Object -ComObject Shell.Application
    $how = 'This PC'
    $item = $shell.NameSpace(17).ParseName("${Letter}:\")
    if ($null -eq $item) {
      $how = 'NameSpace'
      $folder = $shell.NameSpace("${Letter}:\")
      if ($null -ne $folder) { $item = $folder.Self }
    }
    if ($null -eq $item) { return [ordered]@{ error = 'no shell item' } }
    $value = $item.ExtendedProperty($Property)
    $type = 'empty'
    if ($null -ne $value) { $type = $value.GetType().Name }
    foreach ($com in @($item, $folder, $shell)) { if ($null -ne $com) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($com) } }
    return [ordered]@{ how = $how; type = $type; value = $value }
  } catch { return [ordered]@{ error = Fail $_ } }
}

function Read-Fve([string] $Letter) {
  if (-not $script:Native) { return [ordered]@{ error = $script:NativeError } }
  try {
    $x = [BlProbe.Probe]::Fve("\\.\${Letter}:")
    if ($x.Step -ne 'done') { return [ordered]@{ error = $x.Step } }
    if ($x.Hr -lt 0) { return [ordered]@{ error = 'hr ' + (Hex $x.Hr) } }
    return [ordered]@{ flags = (Hex $x.Flags); percent = [math]::Round($x.Percent, 1); state = (Get-FveState $x.Flags) }
  } catch { return [ordered]@{ error = Fail $_ } }
}

# manage-bde -status, English output: the state fields and the key protectors' types (the status
# shows no protector IDs).
function ConvertFrom-ManageBde([string[]] $Lines) {
  $r = [ordered]@{}
  $fields = [ordered]@{ conversion = 'Conversion Status'; percent = 'Percentage Encrypted'; method = 'Encryption Method'; protection = 'Protection Status'; lock = 'Lock Status' }
  foreach ($key in $fields.Keys) {
    foreach ($line in $Lines) {
      if ($line -match ('^\s*' + [regex]::Escape($fields[$key]) + ':\s*(.*?)\s*$')) { $r[$key] = $Matches[1]; break }
    }
  }
  $types = @()
  for ($i = 0; $i -lt $Lines.Count; $i++) {
    if ($Lines[$i] -match '^\s*Key Protectors:\s*(.*?)\s*$') {
      if ($Matches[1]) { $types += $Matches[1] }
      for ($j = $i + 1; $j -lt $Lines.Count; $j++) {
        $type = $Lines[$j].Trim()
        if (-not $type -or $type -match ':') { break }
        $types += $type
      }
      break
    }
  }
  $r.protectors = $types -join ', '
  return $r
}

function Read-ManageBde([string] $Letter) {
  if (-not (Test-Path -LiteralPath $ManageBde)) { return [ordered]@{ error = 'manage-bde.exe absent' } }
  try {
    $run = Invoke-Native $ManageBde @('-status', "${Letter}:")
    $r = ConvertFrom-ManageBde $run.Lines
    $r.exit = Hex $run.Code
    if ($run.Code -ne 0) {
      $line = [string]($run.Lines | Where-Object { $_ -match 'ERROR' } | Select-Object -First 1)
      $r.error = 'exit ' + (Hex $run.Code) + ' ' + (Hide $line.Trim())
    }
    return $r
  } catch { return [ordered]@{ error = Fail $_ } }
}

function Read-Wmi([string] $Letter) {
  try {
    $volume = Get-CimInstance -Namespace $WmiNamespace -ClassName 'Win32_EncryptableVolume' -Filter "DriveLetter='${Letter}:'" -ErrorAction Stop
    if ($null -eq $volume) { return [ordered]@{ error = 'no Win32_EncryptableVolume for the drive' } }
    $p = Invoke-CimMethod -InputObject $volume -MethodName 'GetProtectionStatus' -ErrorAction Stop
    $c = Invoke-CimMethod -InputObject $volume -MethodName 'GetConversionStatus' -Arguments @{ PrecisionFactor = [uint32]0 } -ErrorAction Stop
    $l = Invoke-CimMethod -InputObject $volume -MethodName 'GetLockStatus' -ErrorAction Stop
    $r = [ordered]@{ protection = $p.ProtectionStatus; conversion = $c.ConversionStatus; percent = $c.EncryptionPercentage; flags = $c.EncryptionFlags; lock = $l.LockStatus }
    $codes = @(@($p.ReturnValue, $c.ReturnValue, $l.ReturnValue) | ForEach-Object { Hex $_ })
    if (@($codes | Where-Object { $_ -ne '0x00000000' }).Count -gt 0) { $r.returns = $codes -join '/' }
    return $r
  } catch { return [ordered]@{ error = Fail $_ } }
}

function Read-BitLockerModule([string] $Letter) {
  try {
    $v = Get-BitLockerVolume -MountPoint "${Letter}:" -ErrorAction Stop
    return [ordered]@{ volume = [string]$v.VolumeStatus; protection = [string]$v.ProtectionStatus; lock = [string]$v.LockStatus; percent = $v.EncryptionPercentage }
  } catch { return [ordered]@{ error = Fail $_ } }
}

# One drive, read every way this account can try. -Full adds the documented tools.
function Read-Drive([string] $Letter, [switch] $Full) {
  $r = [ordered]@{}
  $r.shell = Read-Shell "${Letter}:\" $Property
  $r.requiresAdmin = Read-Shell "${Letter}:\" $RequiresAdminProperty
  $r.shellApp = Read-ShellApp $Letter
  $r.fve = Read-Fve $Letter
  if ($Full) {
    $r.manageBde = Read-ManageBde $Letter
    $r.wmi = Read-Wmi $Letter
    $r.module = Read-BitLockerModule $Letter
  }
  return $r
}

# Machine-wide values a standard user may or may not read: the registry's BitLockerStatus, the
# paging files' drives, hibernation and the crash dump's files.
function Read-Machine {
  $r = [ordered]@{}
  $r.bootStatus = $(try {
      $k = Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\BitLockerStatus' -ErrorAction Stop
      if ($null -eq $k.BootStatus) { 'no BootStatus value' } else { [string]$k.BootStatus }
    } catch { Fail $_ })
  $r.pagefilesWmi = $(try { (@(Get-CimInstance -ClassName Win32_PageFileUsage -ErrorAction Stop) | ForEach-Object { $_.Name.Substring(0, 1).ToUpper() }) -join ',' } catch { Fail $_ })
  $r.pagefilesRegistry = $(try {
      $v = (Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Memory Management' -ErrorAction Stop).ExistingPageFiles
      (@($v) | ForEach-Object { if ($_ -match '([A-Za-z]):\\') { $Matches[1].ToUpper() } }) -join ','
    } catch { Fail $_ })
  $r.hibernate = $(try { [string](Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\Power' -ErrorAction Stop).HibernateEnabled } catch { Fail $_ })
  $r.dumpFile = $(try { [string](Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\CrashControl' -ErrorAction Stop).DumpFile } catch { Fail $_ })
  $r.dedicatedDumpFile = $(try { [string](Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\CrashControl' -ErrorAction Stop).DedicatedDumpFile } catch { Fail $_ })
  return $r
}

function Get-Account {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($id)
  $groups = @($id.Groups | ForEach-Object { $_.Value })
  $whoami = (Invoke-Native 'whoami.exe' @('/groups', '/fo', 'csv')).Lines -join "`n"
  $integrity = 'unknown'
  foreach ($level in @(@('S-1-16-16384', 'System'), @('S-1-16-12288', 'High'), @('S-1-16-8192', 'Medium'), @('S-1-16-4096', 'Low'))) {
    if ($whoami -match [regex]::Escape($level[0])) { $integrity = $level[1]; break }
  }
  return [ordered]@{
    administrator = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    interactive = $groups -contains 'S-1-5-4'
    batch = $groups -contains 'S-1-5-3'
    service = $groups -contains 'S-1-5-6'
    integrity = $integrity
    session = [Diagnostics.Process]::GetCurrentProcess().SessionId
  }
}

# --- Reader mode: one account's reading, as JSON -----------------------------------------------

if ($Mode -eq 'Reader') {
  $result = [ordered]@{}
  try {
    Initialize-Native
    $result.native = $script:Native
    $result.account = Get-Account
    $result.drives = [ordered]@{}
    foreach ($letter in @($Drives -split ',' | Where-Object { $_ })) { $result.drives[$letter] = Read-Drive $letter -Full:$Full }
    if ($Full) { $result.machine = Read-Machine }
  } catch { $result.error = Fail $_ }
  [IO.File]::WriteAllText($Out, (ConvertTo-Json -InputObject $result -Depth 8))
  exit 0
}

# --- Main mode ----------------------------------------------------------------------------------

function Get-Tools {
  return [ordered]@{
    feature = $(try { if (Get-Command -Name 'Get-WindowsFeature' -ErrorAction SilentlyContinue) { [string](Get-WindowsFeature -Name 'BitLocker').InstallState } else { 'not Windows Server' } } catch { Fail $_ })
    manageBde = Test-Path -LiteralPath $ManageBde
    module = [bool](Get-Module -ListAvailable -Name 'BitLocker')
    fveapi = Test-Path -LiteralPath (Join-Path $env:windir 'System32\fveapi.dll')
    wmiClass = $(try { [void](Get-CimClass -Namespace $WmiNamespace -ClassName 'Win32_EncryptableVolume' -ErrorAction Stop); 'present' } catch { Fail $_ })
    bdesvc = $(try { $s = Get-Service -Name 'BDESVC' -ErrorAction Stop; '{0}, {1}' -f $s.Status, $s.StartType } catch { 'absent' })
    fvevol = $(try { $d = Get-CimInstance -ClassName Win32_SystemDriver -Filter "Name='fvevol'" -ErrorAction Stop; if ($d) { '{0}, {1}' -f $d.State, $d.StartMode } else { 'absent' } } catch { Fail $_ })
  }
}

function Get-Facts {
  $os = Get-CimInstance -ClassName Win32_OperatingSystem
  $policy = Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System' -ErrorAction SilentlyContinue
  $r = [ordered]@{
    windows = '{0} {1}, build {2}' -f $os.Caption, $os.Version, $os.BuildNumber
    productType = $(switch ($os.ProductType) { 1 { 'workstation' } 2 { 'domain controller' } 3 { 'server' } default { [string]$os.ProductType } })
    architecture = $env:PROCESSOR_ARCHITECTURE
    image = ('{0} {1}' -f $env:ImageOS, $env:ImageVersion).Trim()
    enableLua = $policy.EnableLUA
    consentPromptBehaviorAdmin = $policy.ConsentPromptBehaviorAdmin
    account = Get-Account
    tools = Get-Tools
    drives = (@(Get-CimInstance -ClassName Win32_LogicalDisk -Filter 'DriveType=3') | ForEach-Object { '{0} {1}' -f $_.DeviceID, $_.FileSystem }) -join ', '
    machine = Read-Machine
    propertyKey = $script:NativeError
    requiresAdminKey = $script:NativeError
    labels = $null
    verbs = @()
  }
  if ($script:Native) {
    try {
      $r.propertyKey = [BlProbe.Probe]::Key($Property)
      $r.requiresAdminKey = [BlProbe.Probe]::Key($RequiresAdminProperty)
      foreach ($key in @($r.propertyKey, $r.requiresAdminKey)) {
        if ($key -match '^\{([0-9a-fA-F-]{36})\}') { $script:PublicGuids += $Matches[1].ToLowerInvariant() }
      }
      $r.labels = (@(0..10) | ForEach-Object { '{0} {1}' -f $_, [BlProbe.Probe]::Label($Property, $_) }) -join '; '
    } catch { $r.labels = Fail $_ }
  }
  # Microsoft's own use of the values: the drive verbs' AppliesTo rules (HKCR\Drive\shell).
  $r.verbs = @(Get-ChildItem -LiteralPath 'Registry::HKEY_CLASSES_ROOT\Drive\shell' -ErrorAction SilentlyContinue | ForEach-Object {
      $applies = (Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction SilentlyContinue).AppliesTo
      if ($applies -and $applies -match 'BitLocker') { '{0}: {1}' -f $_.PSChildName, $applies }
    })
  return $r
}

# The standard user: a new local account in Users only, with rights on the work folder.
function New-ProbeUser {
  $name = 'blp' + [guid]::NewGuid().ToString('N').Substring(0, 12)
  $script:Secrets.Add($name)
  Write-Host "::add-mask::$name"
  $plain = New-Password
  $secure = ConvertTo-SecureString -String $plain -AsPlainText -Force
  $script:User = @{ Name = $name; Plain = $plain; Secure = $secure; Sid = $null }
  New-LocalUser -Name $name -Password $secure -PasswordNeverExpires -AccountNeverExpires -Description 'D4 BitLocker probe' | Out-Null
  $script:User.Sid = (Get-LocalUser -Name $name).SID
  try { Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $name -ErrorAction Stop }
  catch { if ([string]$_.FullyQualifiedErrorId -notlike '*MemberExists*') { throw } }
  $grant = Invoke-Native 'icacls.exe' @($Work, '/grant', ('*{0}:(OI)(CI)M' -f $script:User.Sid.Value))
  if ($grant.Code -ne 0) { throw ('icacls exit ' + (Hex $grant.Code)) }
  return [ordered]@{ created = $true }
}

# A scheduled task with the user's stored password and the limited run level: a batch logon
# (Task Scheduler grants "Log on as a batch job" itself). Returns the task's last result.
function Invoke-TaskReader([string[]] $Argv, [string] $OutFile) {
  $action = New-ScheduledTaskAction -Execute $WindowsPowerShell -Argument ($Argv -join ' ') -WorkingDirectory $Work
  $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  Register-ScheduledTask -TaskName $TaskName -Action $action -Settings $settings -User ('{0}\{1}' -f $env:COMPUTERNAME, $script:User.Name) -Password $script:User.Plain -RunLevel Limited -Force | Out-Null
  try {
    Start-ScheduledTask -TaskName $TaskName
    $watch = [Diagnostics.Stopwatch]::StartNew()
    while ($watch.Elapsed.TotalSeconds -lt 120) {
      Start-Sleep -Milliseconds 500
      $state = [string](Get-ScheduledTask -TaskName $TaskName).State
      if ($state -eq 'Running' -or $state -eq 'Queued') { continue }
      if (Test-Path -LiteralPath $OutFile) { break }
      $last = (Get-ScheduledTaskInfo -TaskName $TaskName).LastTaskResult
      # 0x41301: running; 0x41303: not run yet.
      if ($watch.Elapsed.TotalSeconds -gt 5 -and $last -ne 0x41301 -and $last -ne 0x41303) { break }
    }
    return (Get-ScheduledTaskInfo -TaskName $TaskName).LastTaskResult
  } finally {
    try { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction Stop } catch { }
  }
}

# A reading in a new process: 'admin' (this account), 'logon' (the standard user through
# CreateProcessWithLogonW: interactive logon, its profile and its own environment) or 'task'.
function Invoke-Reader([string] $How, [string[]] $Letters, [switch] $Full) {
  if ($How -ne 'admin' -and -not ($script:User -and $script:User.Sid)) { return [ordered]@{ error = 'no standard user' } }
  $outFile = Join-Path $Work ('reader-' + [guid]::NewGuid().ToString('N') + '.json')
  $argv = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Work 'bitlocker-probe.ps1'), '-Mode', 'Reader', '-Drives', ($Letters -join ','), '-Out', $outFile)
  if ($Full) { $argv += '-Full' }
  $watch = [Diagnostics.Stopwatch]::StartNew()
  try {
    if ($How -eq 'task') {
      $code = Invoke-TaskReader $argv $outFile
    } else {
      $start = New-Object System.Diagnostics.ProcessStartInfo
      $start.FileName = $WindowsPowerShell
      $start.Arguments = $argv -join ' '
      $start.UseShellExecute = $false
      $start.WorkingDirectory = $Work
      if ($How -eq 'logon') {
        $start.UserName = $script:User.Name
        $start.Domain = '.'
        $start.Password = $script:User.Secure
        $start.LoadUserProfile = $true
      } else {
        $start.CreateNoWindow = $true
      }
      $process = [System.Diagnostics.Process]::Start($start)
      if (-not $process.WaitForExit(120000)) {
        try { $process.Kill() } catch { }
        return [ordered]@{ error = 'no answer within 120 s' }
      }
      $code = $process.ExitCode
    }
    if (-not (Test-Path -LiteralPath $outFile)) { return [ordered]@{ error = 'no output; exit or task result ' + (Hex $code) } }
    $result = [IO.File]::ReadAllText($outFile) | ConvertFrom-Json
    Remove-Item -LiteralPath $outFile -Force -ErrorAction SilentlyContinue
    $result | Add-Member -NotePropertyName seconds -NotePropertyValue ([math]::Round($watch.Elapsed.TotalSeconds, 1)) -Force
    return $result
  } catch { return [ordered]@{ error = Fail $_ } }
}

function Read-Fixed([string[]] $Letters) {
  $r = [ordered]@{ admin = [ordered]@{} }
  foreach ($letter in $Letters) { $r.admin[$letter] = Read-Drive $letter -Full }
  $r.adminProcess = Invoke-Reader 'admin' $Letters
  $r.userLogon = Invoke-Reader 'logon' $Letters -Full
  $r.userTask = Invoke-Reader 'task' $Letters -Full
  return $r
}

function Install-BitLockerFeature {
  $r = [ordered]@{}
  $watch = [Diagnostics.Stopwatch]::StartNew()
  $job = Start-Job -ScriptBlock { Install-WindowsFeature -Name 'BitLocker' -IncludeManagementTools -ErrorAction Stop }
  $null = Wait-Job -Job $job -Timeout 480
  if ($job.State -eq 'Completed' -or $job.State -eq 'Failed') {
    try {
      $x = Receive-Job -Job $job -ErrorAction Stop
      $r.success = [string]$x.Success
      $r.restartNeeded = [string]$x.RestartNeeded
      $r.exitCode = [string]$x.ExitCode
      $r.features = (@($x.FeatureResult) | ForEach-Object { [string]$_.Name }) -join ', '
    } catch { $r.error = Fail $_ }
  } else {
    $r.error = 'not finished within 480 s (state ' + $job.State + ')'
  }
  $r.seconds = [math]::Round($watch.Elapsed.TotalSeconds)
  $r.tools = Get-Tools
  return $r
}

function Get-FreeLetter {
  $used = @([IO.DriveInfo]::GetDrives() | ForEach-Object { $_.Name.Substring(0, 1).ToUpper() })
  foreach ($candidate in @('Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y')) { if ($used -notcontains $candidate) { return $candidate } }
  throw 'no free drive letter'
}

# A script block's error as text, or $null when it worked.
function Act([scriptblock] $Block) {
  try { & $Block | Out-Null; return $null } catch { return Fail $_ }
}

# manage-bde with arguments; its output is not kept (protector commands print protector IDs).
function Invoke-Bde([string[]] $Arguments) {
  $run = Invoke-Native $ManageBde $Arguments
  if ($run.Code -eq 0) { return $null }
  $line = [string]($run.Lines | Where-Object { $_ -match 'ERROR' } | Select-Object -First 1)
  return 'manage-bde {0}: exit {1} {2}' -f $Arguments[0], (Hex $run.Code), (Hide $line.Trim())
}

function Wait-Conversion([string] $Letter, [string] $Until, [int] $Seconds) {
  $watch = [Diagnostics.Stopwatch]::StartNew()
  while ($watch.Elapsed.TotalSeconds -lt $Seconds) {
    $status = $(try { [string](Get-BitLockerVolume -MountPoint "${Letter}:" -ErrorAction Stop).VolumeStatus } catch { '' })
    if ($status -eq $Until) { return '{0} after {1} s' -f $Until, [math]::Round($watch.Elapsed.TotalSeconds) }
    Start-Sleep -Seconds 2
  }
  return 'not {0} within {1} s' -f $Until, $Seconds
}

function Add-Snapshot($Steps, [string] $Name, [string] $Letter, [object[]] $Actions) {
  $s = [ordered]@{ step = $Name; actions = (@($Actions | Where-Object { $_ }) -join '; ') }
  $s.fveBefore = Read-Fve $Letter
  $s.admin = Read-Drive $Letter -Full
  $s.adminProcess = Invoke-Reader 'admin' @($Letter)
  $s.userLogon = Invoke-Reader 'logon' @($Letter)
  $s.userTask = Invoke-Reader 'task' @($Letter)
  $s.fveAfter = Read-Fve $Letter
  [void]$Steps.Add($s)
  Write-Host ('VHDX step: {0}' -f $Name)
}

function Invoke-Vhd {
  $steps = New-Object System.Collections.ArrayList
  $r = [ordered]@{ steps = $steps }
  $letter = Get-FreeLetter
  $r.letter = $letter
  $file = Join-Path $Work 'probe.vhdx'
  $create = Join-Path $Work 'create.txt'
  Set-Content -LiteralPath $create -Encoding ASCII -Value @(
    ('create vdisk file="{0}" maximum=2048 type=expandable' -f $file),
    'attach vdisk',
    'create partition primary',
    'format fs=ntfs quick label=blprobe',
    ('assign letter={0}' -f $letter)
  )
  $script:VhdFile = $file
  $run = Invoke-Native 'diskpart.exe' @('/s', $create)
  if ($run.Code -ne 0 -or -not (Test-Path -LiteralPath "${letter}:\")) {
    $r.error = 'diskpart exit {0}: {1}' -f (Hex $run.Code), (Hide (@($run.Lines | Where-Object { $_ -match 'error' }) -join ' '))
    return $r
  }
  $secure = ConvertTo-SecureString -String (New-Password) -AsPlainText -Force
  $mount = "${letter}:"

  Add-Snapshot $steps 'off (a new NTFS volume)' $letter @()
  $enable = Act { Enable-BitLocker -MountPoint $mount -EncryptionMethod XtsAes128 -PasswordProtector -Password $secure -ErrorAction Stop }
  if ($enable) {
    $r.error = 'Enable-BitLocker: ' + $enable
    return $r
  }
  Add-Snapshot $steps 'encryption paused' $letter @('Enable-BitLocker -PasswordProtector (full volume)', (Invoke-Bde @('-pause', $mount)))
  Add-Snapshot $steps 'encrypting' $letter @((Invoke-Bde @('-resume', $mount)))
  Add-Snapshot $steps 'on' $letter @((Wait-Conversion $letter 'FullyEncrypted' 300))

  $suspend = Act { Suspend-BitLocker -MountPoint $mount -ErrorAction Stop }
  $how = 'Suspend-BitLocker'
  if ($suspend) { $how = 'Suspend-BitLocker failed (' + $suspend + '); manage-bde -protectors -disable'; $suspend = Invoke-Bde @('-protectors', '-disable', $mount) }
  Add-Snapshot $steps 'suspended' $letter @($how, $suspend)
  Add-Snapshot $steps 'clear key, no key protector' $letter @('manage-bde -protectors -delete (all)', (Invoke-Bde @('-protectors', '-delete', $mount)))
  $added = Act { Add-BitLockerKeyProtector -MountPoint $mount -PasswordProtector -Password $secure -ErrorAction Stop }
  $resumed = Act { Resume-BitLocker -MountPoint $mount -ErrorAction Stop }
  Add-Snapshot $steps 'on (password protector added, resumed)' $letter @($added, $resumed)
  Add-Snapshot $steps 'locked' $letter @((Act { Lock-BitLocker -MountPoint $mount -ForceDismount -ErrorAction Stop }))
  Add-Snapshot $steps 'on (unlocked)' $letter @((Act { Unlock-BitLocker -MountPoint $mount -Password $secure -ErrorAction Stop }))

  $disable = Act { Disable-BitLocker -MountPoint $mount -ErrorAction Stop }
  Add-Snapshot $steps 'decryption paused' $letter @('Disable-BitLocker', $disable, (Invoke-Bde @('-pause', $mount)))
  Add-Snapshot $steps 'decrypting' $letter @((Invoke-Bde @('-resume', $mount)))
  Add-Snapshot $steps 'off (decrypted)' $letter @((Wait-Conversion $letter 'FullyDecrypted' 300))

  # Used-space-only encryption: on a nearly empty volume it ends within seconds.
  $usedOnly = Act { Enable-BitLocker -MountPoint $mount -EncryptionMethod XtsAes128 -UsedSpaceOnly -PasswordProtector -Password $secure -ErrorAction Stop }
  $wait = $null
  if (-not $usedOnly) { $wait = Wait-Conversion $letter 'FullyEncrypted' 120 }
  Add-Snapshot $steps 'on (used space only)' $letter @('Enable-BitLocker -UsedSpaceOnly -PasswordProtector', $usedOnly, $wait)
  return $r
}

function Remove-ProbeState {
  $r = [ordered]@{}
  if ($script:VhdFile -and (Test-Path -LiteralPath $script:VhdFile)) {
    $detach = Join-Path $Work 'detach.txt'
    Set-Content -LiteralPath $detach -Encoding ASCII -Value @(('select vdisk file="{0}"' -f $script:VhdFile), 'detach vdisk')
    $r.detach = 'diskpart exit ' + (Hex (Invoke-Native 'diskpart.exe' @('/s', $detach)).Code)
  }
  try { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction Stop } catch { }
  if ($script:User) {
    $r.user = $(try { Remove-LocalUser -Name $script:User.Name -ErrorAction Stop; 'removed' } catch { Fail $_ })
    if ($script:User.Sid) {
      $sid = $script:User.Sid.Value
      $r.profile = 'not found'
      for ($attempt = 0; $attempt -lt 5; $attempt++) {
        $r.profile = $(try {
            $p = @(Get-CimInstance -ClassName Win32_UserProfile -ErrorAction Stop | Where-Object { $_.SID -eq $sid })
            if ($p.Count -gt 0) { $p | Remove-CimInstance -ErrorAction Stop; 'removed' } else { 'none' }
          } catch { Fail $_ })
        if ($r.profile -eq 'removed' -or $r.profile -eq 'none') { break }
        Start-Sleep -Seconds 2
      }
    }
  }
  $r.folder = $(try { Remove-Item -LiteralPath $Work -Recurse -Force -ErrorAction Stop; 'removed' } catch { Fail $_ })
  return $r
}

# --- The report: Markdown in the log and the job's summary --------------------------------------

function Cell($Text) {
  if ($null -eq $Text) { return '-' }
  $t = (Hide ([string]$Text)) -replace '[\r\n]+', ' ' -replace '\|', '/'
  $t = $t.Trim()
  if ($t.Length -gt 110) { $t = $t.Substring(0, 110) + '...' }
  if (-not $t) { return '-' }
  return $t
}

function Show-Shell($X) {
  if ($null -eq $X) { return '-' }
  if ($X.error) { return 'error: ' + $X.error }
  if ($X.step -ne 'done') { return 'fails at ' + $X.step + ', ' + $X.hr }
  if ($null -ne $X.value) { return [string]$X.value }
  $t = 'empty (vt ' + $X.vt + ')'
  if ($X.hr -and $X.hr -ne '0x00000000') { $t += ', ' + $X.hr }
  return $t
}

function Show-ShellApp($X) {
  if ($null -eq $X) { return '-' }
  if ($X.error) { return 'error: ' + $X.error }
  if ($X.type -eq 'empty') { return 'empty' }
  return [string]$X.value
}

function Show-Fve($X) {
  if ($null -eq $X) { return '-' }
  if ($X.error) { return $X.error }
  return '{0} ({1}, {2}%)' -f $X.state, $X.flags, $X.percent
}

function Show-Bde($X) {
  if ($null -eq $X) { return '-' }
  if ($X.error -and -not $X.conversion) { return $X.error }
  return '{0}; {1}; {2}; {3}' -f $X.conversion, $X.protection, $X.lock, $X.protectors
}

function Show-Wmi($X) {
  if ($null -eq $X) { return '-' }
  if ($X.error) { return $X.error }
  $t = '{0}/{1}/{2}' -f $X.protection, $X.conversion, $X.lock
  if ($X.returns) { $t += ' (' + $X.returns + ')' }
  return $t
}

function Show-Module($X) {
  if ($null -eq $X) { return '-' }
  if ($X.error) { return $X.error }
  return '{0}; {1}; {2}' -f $X.volume, $X.protection, $X.lock
}

function Show-Account($R) {
  if ($null -eq $R) { return '-' }
  if ($R.error) { return 'error: ' + $R.error }
  $a = $R.account
  if ($null -eq $a) { return '-' }
  $t = 'administrator {0}, interactive {1}, batch {2}, integrity {3}, session {4}' -f $a.administrator, $a.interactive, $a.batch, $a.integrity, $a.session
  if ($null -ne $R.seconds) { $t += ', {0} s' -f $R.seconds }
  return $t
}

# A reader's drive (or why there is none), as one cell.
function Show-DriveShell($D) {
  if ($null -eq $D) { return '-' }
  if ($D.error) { return 'error: ' + $D.error }
  return Show-Shell $D.shell
}

function Show-DriveFve($D) {
  if ($null -eq $D) { return '-' }
  if ($D.error) { return 'error: ' + $D.error }
  return Show-Fve $D.fve
}

# A reader's drive, or why there is none.
function Get-ReaderDrive($R, [string] $Letter) {
  if ($null -eq $R) { return $null }
  if ($R.error) { return [ordered]@{ error = $R.error } }
  if ($null -eq $R.drives) { return $null }
  return $R.drives.$Letter
}

function Add-FixedTable($Lines, $Fixed) {
  [void]$Lines.Add('| Drive | Reader | BitLockerProtection (IShellItem2) | Shell.Application | fveapi | manage-bde (conversion; protection; lock; protectors) | WMI P/C/L | Get-BitLockerVolume |')
  [void]$Lines.Add('|---|---|---|---|---|---|---|---|')
  foreach ($letter in @($Fixed.admin.Keys)) {
    $rows = @(
      @('administrator, this process', $Fixed.admin.$letter),
      @('administrator, new process', (Get-ReaderDrive $Fixed.adminProcess $letter)),
      @('standard user, interactive logon', (Get-ReaderDrive $Fixed.userLogon $letter)),
      @('standard user, batch task', (Get-ReaderDrive $Fixed.userTask $letter))
    )
    foreach ($row in $rows) {
      $d = $row[1]
      if ($null -ne $d -and $d.error) {
        [void]$Lines.Add(('| {0}: | {1} | {2} | | | | | |' -f $letter, $row[0], (Cell ('error: ' + $d.error))))
        continue
      }
      $cells = @(($letter + ':'), $row[0], (Show-Shell $d.shell), (Show-ShellApp $d.shellApp), (Show-Fve $d.fve), (Show-Bde $d.manageBde), (Show-Wmi $d.wmi), (Show-Module $d.module))
      [void]$Lines.Add('| ' + ((@($cells | ForEach-Object { Cell $_ })) -join ' | ') + ' |')
    }
  }
  [void]$Lines.Add('')
  [void]$Lines.Add('- Readers: new process: ' + (Show-Account $Fixed.adminProcess) + '; logon: ' + (Show-Account $Fixed.userLogon) + '; task: ' + (Show-Account $Fixed.userTask))
  foreach ($pair in @(@('logon', $Fixed.userLogon), @('task', $Fixed.userTask))) {
    $m = $pair[1].machine
    if ($null -ne $m) {
      [void]$Lines.Add(('- Standard user ({0}): BitLockerStatus\BootStatus {1}; paging files (WMI) {2}; (registry) {3}; HibernateEnabled {4}; DumpFile {5}; DedicatedDumpFile {6}' -f $pair[0], (Cell $m.bootStatus), (Cell $m.pagefilesWmi), (Cell $m.pagefilesRegistry), (Cell $m.hibernate), (Cell $m.dumpFile), (Cell $m.dedicatedDumpFile)))
    }
  }
}

function Write-Report($Report) {
  $lines = New-Object System.Collections.ArrayList
  [void]$lines.Add('### BitLocker probe (D4)')
  [void]$lines.Add('')
  [void]$lines.Add('Values of System.Volume.BitLockerProtection as read; "empty" is VT_EMPTY. fveapi: state (flags, converted %). WMI P/C/L: GetProtectionStatus/GetConversionStatus/GetLockStatus.')
  [void]$lines.Add('')
  $f = $Report.facts
  if ($null -ne $f) {
    $t = $f.tools
    [void]$lines.Add(('- Windows: {0} ({1}, {2}); image {3}' -f $f.windows, $f.productType, $f.architecture, $f.image))
    [void]$lines.Add(('- This process: administrator {0}, integrity {1}, session {2}; UAC: EnableLUA {3}, ConsentPromptBehaviorAdmin {4}' -f $f.account.administrator, $f.account.integrity, $f.account.session, $f.enableLua, $f.consentPromptBehaviorAdmin))
    [void]$lines.Add(('- BitLocker before the probe: feature {0}; manage-bde {1}; PowerShell module {2}; fveapi.dll {3}; WMI class {4}; BDESVC {5}; fvevol {6}' -f $t.feature, $t.manageBde, $t.module, $t.fveapi, (Cell $t.wmiClass), $t.bdesvc, (Cell $t.fvevol)))
    [void]$lines.Add(('- {0}: key {1}; display labels {2}' -f $Property, $f.propertyKey, $f.labels))
    [void]$lines.Add(('- {0}: key {1}' -f $RequiresAdminProperty, $f.requiresAdminKey))
    foreach ($verb in @($f.verbs)) { [void]$lines.Add('- Drive verb ' + $verb) }
    $m = $f.machine
    [void]$lines.Add(('- Fixed drives: {0}; paging files (WMI) {1}, (registry) {2}; HibernateEnabled {3}; DumpFile {4}; DedicatedDumpFile {5}; BitLockerStatus\BootStatus {6}' -f $f.drives, (Cell $m.pagefilesWmi), (Cell $m.pagefilesRegistry), (Cell $m.hibernate), (Cell $m.dumpFile), (Cell $m.dedicatedDumpFile), (Cell $m.bootStatus)))
  }
  if ($null -ne $Report.user -and $Report.user.error) { [void]$lines.Add('- Standard user: not created: ' + (Cell $Report.user.error)) }
  if ($null -ne $Report.fixed) {
    [void]$lines.Add('')
    [void]$lines.Add('#### Fixed drives')
    [void]$lines.Add('')
    Add-FixedTable $lines $Report.fixed
  }
  if ($null -ne $Report.install) {
    $i = $Report.install
    [void]$lines.Add('')
    [void]$lines.Add('#### Install-WindowsFeature BitLocker -IncludeManagementTools (no restart)')
    [void]$lines.Add('')
    [void]$lines.Add(('- Success {0}; RestartNeeded {1}; ExitCode {2}; {3} s; features: {4}' -f $i.success, $i.restartNeeded, $i.exitCode, $i.seconds, (Cell $i.features)))
    if ($i.error) { [void]$lines.Add('- Error: ' + (Cell $i.error)) }
    $t = $i.tools
    [void]$lines.Add(('- After: feature {0}; manage-bde {1}; PowerShell module {2}; fveapi.dll {3}; WMI class {4}; BDESVC {5}; fvevol {6}' -f $t.feature, $t.manageBde, $t.module, $t.fveapi, (Cell $t.wmiClass), $t.bdesvc, (Cell $t.fvevol)))
    if ($null -ne $Report.fixedAfterInstall) {
      [void]$lines.Add('')
      Add-FixedTable $lines $Report.fixedAfterInstall
    }
  }
  if ($null -ne $Report.vhd) {
    $v = $Report.vhd
    [void]$lines.Add('')
    [void]$lines.Add(('#### A 2 GB VHDX ({0}:), NTFS, password protector, through BitLocker''s states' -f $v.letter))
    [void]$lines.Add('')
    if ($v.error) { [void]$lines.Add('- Stopped: ' + (Cell $v.error)) }
    [void]$lines.Add('| Step | fveapi before | IShellItem2, administrator, same process | Shell.Application, administrator | IShellItem2, administrator, new process | IShellItem2, standard user, logon | IShellItem2, standard user, task | fveapi, standard user (logon) | manage-bde | WMI P/C/L | fveapi after | Actions |')
    [void]$lines.Add('|---|---|---|---|---|---|---|---|---|---|---|---|')
    foreach ($s in @($v.steps | Where-Object { $_ })) {
      $logon = Get-ReaderDrive $s.userLogon $v.letter
      $task = Get-ReaderDrive $s.userTask $v.letter
      $process = Get-ReaderDrive $s.adminProcess $v.letter
      $cells = @(
        $s.step, (Show-Fve $s.fveBefore), (Show-Shell $s.admin.shell), (Show-ShellApp $s.admin.shellApp),
        (Show-DriveShell $process), (Show-DriveShell $logon), (Show-DriveShell $task), (Show-DriveFve $logon),
        (Show-Bde $s.admin.manageBde), (Show-Wmi $s.admin.wmi), (Show-Fve $s.fveAfter), $s.actions
      )
      [void]$lines.Add('| ' + ((@($cells | ForEach-Object { Cell $_ })) -join ' | ') + ' |')
    }
  }
  if ($Report.error) { [void]$lines.Add(''); [void]$lines.Add('- Probe error: ' + (Cell $Report.error)) }
  if ($null -ne $Report.cleanup) {
    $c = $Report.cleanup
    [void]$lines.Add('')
    [void]$lines.Add(('- Cleanup: VHDX {0}; user {1}; profile {2}; folder {3}' -f (Cell $c.detach), (Cell $c.user), (Cell $c.profile), (Cell $c.folder)))
  }
  $text = $lines -join "`n"
  Write-Host $text
  if ($env:GITHUB_STEP_SUMMARY) { [IO.File]::AppendAllText($env:GITHUB_STEP_SUMMARY, $text + "`n") }
  Write-Host '::group::The probe''s readings (JSON)'
  Write-Host (Hide (ConvertTo-Json -InputObject $Report -Depth 12))
  Write-Host '::endgroup::'
}

$report = [ordered]@{}
try {
  Initialize-Native
  New-Item -ItemType Directory -Path $Work -Force | Out-Null
  Copy-Item -LiteralPath $PSCommandPath -Destination (Join-Path $Work 'bitlocker-probe.ps1') -Force
  $report.facts = Get-Facts
  Write-Host 'BitLocker probe: facts read'
  $letters = @(Get-CimInstance -ClassName Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { $_.DeviceID.Substring(0, 1).ToUpper() })
  $report.user = $(try { New-ProbeUser } catch { [ordered]@{ error = Fail $_ } })
  $report.fixed = Read-Fixed $letters
  Write-Host ('BitLocker probe: fixed drives read ({0})' -f ($letters -join ', '))
  if (-not $SkipInstall -and $report.facts.tools.feature -match '^(Available|Removed)$') {
    Write-Host 'BitLocker probe: Install-WindowsFeature BitLocker'
    $report.install = Install-BitLockerFeature
    $report.fixedAfterInstall = Read-Fixed @('C')
  }
  if (-not $SkipVhd) { $report.vhd = $(try { Invoke-Vhd } catch { [ordered]@{ error = Fail $_ } }) }
} catch {
  $report.error = Fail $_
} finally {
  $report.cleanup = $(try { Remove-ProbeState } catch { [ordered]@{ folder = Fail $_ } })
}
Write-Report $report
exit 0
```

## 8. Workflow and test changes (proposed; `.github/workflows/desktop.yml`)

### 8.1 The input

Replace the bare `  workflow_dispatch:` (line 70) with:

```yaml
  workflow_dispatch:
    inputs:
      bitlocker_probe:
        description: "Also run the D4 BitLocker probe at the end of the Windows job (up to 25 more minutes)"
        type: boolean
        default: false
```

To run it, use Actions, then Desktop, then Run workflow, and tick the box. Or use `gh workflow run desktop.yml --ref <branch> -f bitlocker_probe=true`. On pull requests the `inputs` context is empty, so the step is skipped.

### 8.2 The step

Append it as the last step of the `windows` job, after `actions/upload-artifact@v7`:

```yaml
      # D4, by hand only, when the run's bitlocker_probe box is ticked: every way of telling whether
      # a drive is BitLocker-protected, read as the runner's administrator and as a new standard
      # user, on the fixed drives and on a 2 GB VHDX taken through BitLocker's states
      # (scripts/bitlocker-probe.ps1). It changes this throwaway runner only (a local user, the
      # BitLocker feature, the VHDX), removes what it made, prints states and values only, and
      # never fails the job.
      - name: BitLocker probe (D4, by hand only)
        if: ${{ !cancelled() && github.event_name == 'workflow_dispatch' && inputs.bitlocker_probe }}
        continue-on-error: true
        timeout-minutes: 25
        shell: pwsh
        run: powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File apps\desktop\scripts\bitlocker-probe.ps1
```

- **Why last:** the probe installs a feature and creates a user and a disk, so it must not run before the native check.
- **Why `!cancelled()`:** the probe needs nothing the build made. It runs even when an earlier step failed, but not on a cancelled run.
- **`powershell.exe -File` from `pwsh`:** this gives Windows PowerShell 5.1 without the wrapper GitHub adds for `shell: powershell`.
- **The job's limit stays at 75 minutes,** which the test pins. If a by-hand run's earlier steps already take more than about 50 minutes, the probe may be cut off. Then use the separate job of §8.3 instead.
- **Header comment:** the workflow's header ("Every job has a time limit, and the native check one of its own") gains one line about the input and the probe's limit.

### 8.3 Optional: the same probe as a job of its own on windows-11-arm

- **What it adds.** Windows 11 Enterprise (image 20261127.230.1, build 26200) has BitLocker as part of the OS, so the VHDX states need no restart. The image readme does not mention BitLocker; the probe's facts will show it.
- **Cost.** runner-images lists windows-11-arm among its standard images. D5 allows only free standard runners, so confirm on GitHub's billing page that it is free for a public repository before adding the job.
- **When to use it.** Add it if the windows-2025 run stops at `Enable-BitLocker`, or if the Windows job has no time to spare.

```yaml
  bitlocker-probe-arm:
    name: BitLocker probe on Windows 11 Arm (D4, by hand only)
    if: github.event_name == 'workflow_dispatch' && inputs.bitlocker_probe
    runs-on: windows-11-arm
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
          sparse-checkout: apps/desktop/scripts
      - name: BitLocker probe (D4, by hand only)
        continue-on-error: true
        timeout-minutes: 25
        shell: pwsh
        run: powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File apps\desktop\scripts\bitlocker-probe.ps1
```

### 8.4 `apps/desktop/scripts/desktop-workflow.test.ts`

- **The input.** Lines 101 to 102 expect `workflow_dispatch` to have no inputs. Replace them with:

  ```ts
      // By hand, one input: the D4 BitLocker probe, off unless ticked.
      expect(under(lineOf("  workflow_dispatch:", ON)).filter(isContent)).toEqual([
        "    inputs:",
        "      bitlocker_probe:",
        '        description: "Also run the D4 BitLocker probe at the end of the Windows job (up to 25 more minutes)"',
        "        type: boolean",
        "        default: false",
      ]);
  ```

- **The jobs.** With §8.3's job, line 104 becomes `expect(keysUnder(JOBS)).toEqual(["linux", "windows", "bitlocker-probe-arm"]);` and the comment above it changes. The draft rule's loop keeps `["linux", "windows"]`.
- **No change needed:**
  - The native check's own test still passes: its `under(step)` ends at the next step, and the probe's `timeout-minutes` is indented as a step's, not a job's.
  - The path filter already covers `apps/desktop/**`.
- **Optional new test:** the probe step's `if:` contains `github.event_name == 'workflow_dispatch' && inputs.bitlocker_probe`, it has `continue-on-error: true`, and its limit is at most 25.
- **Line endings.** `.gitattributes` (`* text=auto eol=lf`) checks the script out with LF, which Windows PowerShell 5.1 reads fine.

## 9. Open uncertainties

1. **The clear-key and paused states.** Do they read 8, 5 or 3, and never 1? This needs the probe's VHDX rows, so it needs a runner where BitLocker works (§8.3 if Server needs its restart).
2. **Cached or live.** Unknown until the probe runs.
3. **The standard user's reading through `CreateProcessWithLogonW`** with no console session for that user, compared with a real sign-in.
4. **Windows Server without the BitLocker feature:** what the property, `fveapi.dll` and the tools do.
5. **Device encryption on real hardware** (TPM, Modern Standby, local account): expected 8 or 5. Runners cannot do device encryption.
6. **Windows 10 22H2, Home, and editions other than Pro, Enterprise and IoT LTSC:** inferred, not reported.
7. **The IoT LTSC `VT_EMPTY`:** its cause is unknown. It is on the safe side.
8. **A packaged (MSIX) build:** not reported. In particular, whether `GetFinalPathNameByHandleW` reveals the redirected `LocalCache` or `WpSystem` location. The gate checks both paths explicitly.
9. **The labels.** The runner's `PSFormatForDisplayAlloc` labels for 1 to 8 confirm or contradict TasksMack's names.
10. **The veto's structure.** Whether fveapi's version 1 structure keeps working in later Windows builds.
11. **WebView2 in memory mode:** where its data goes (outside this question).
12. **Time.** Whether the 75-minute Windows job has room for the probe's 10 to 20 minutes.

## 10. Sources (all read 11 Dec 2026)

**Microsoft Learn and Microsoft Q&A**

- Volume (Windows properties), https://learn.microsoft.com/en-us/windows/win32/properties/volume-bumper (updated 2025-03-11). And https://learn.microsoft.com/en-us/windows/win32/properties/props-system-volume-bitlockerprotection (404).
- Win32_EncryptableVolume class, https://learn.microsoft.com/en-us/windows/win32/secprov/win32-encryptablevolume (updated 2024-01-03).
- GetProtectionStatus, https://learn.microsoft.com/en-us/windows/win32/secprov/getprotectionstatus-win32-encryptablevolume (updated 2021-08-19).
- GetConversionStatus, DisableKeyProtectors, DeleteKeyProtectors and GetKeyProtectorType, under https://learn.microsoft.com/en-us/windows/win32/secprov/ (each updated 2021-01-07).
- BitLocker overview, https://learn.microsoft.com/en-us/windows/security/operating-system-security/data-protection/bitlocker/ (updated 2026-11-17).
- BitLocker operations guide, …/bitlocker/operations-guide (updated 2026-10-08).
- BitLocker FAQ, …/bitlocker/faq (updated 2026-10-08).
- Install BitLocker on Windows Server, …/bitlocker/install-server (updated 2026-10-08).
- manage-bde and manage-bde status, https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/manage-bde and …/manage-bde-status (updated 2026-02-16).
- Get-BitLockerVolume, https://learn.microsoft.com/en-us/powershell/module/bitlocker/get-bitlockervolume (updated 2025-05-14).
- BitLocker CSP, https://learn.microsoft.com/en-us/windows/client-management/mdm/bitlocker-csp (updated 2026-12-07).
- Using PowerShell scripting with the WMI Bridge Provider, https://learn.microsoft.com/en-us/windows/client-management/mdm/using-powershell-scripting-with-the-wmi-bridge-provider (updated 2025-08-04).
- Understanding how packaged desktop apps run on Windows, https://learn.microsoft.com/en-us/windows/msix/desktop/desktop-to-uwp-behind-the-scenes (updated 2026-10-12).
- Package volumes, https://learn.microsoft.com/en-us/windows/msix/package/package-volumes (updated 2026-10-12).
- Move-AppxPackage, https://learn.microsoft.com/en-us/powershell/module/appx/move-appxpackage (updated 2025-05-14).
- Log on as a batch job, https://learn.microsoft.com/en-us/previous-versions/windows/it-pro/windows-10/security/threat-protection/security-policy-settings/log-on-as-a-batch-job (updated 2026-04-27).
- Introduction to the page file, https://learn.microsoft.com/en-us/troubleshoot/windows-client/performance/introduction-to-the-page-file (updated 2026-02-19).
- How to determine the appropriate page file size for 64-bit versions of Windows, https://learn.microsoft.com/en-us/troubleshoot/windows-client/performance/how-to-determine-the-appropriate-page-file-size-for-64-bit-versions-of-windows (updated 2026-02-19).
- How to disable and re-enable hibernation (KB 920730), https://learn.microsoft.com/en-us/troubleshoot/windows-client/setup-upgrade-and-drivers/disable-and-re-enable-hibernation (updated 2026-09-21).
- fsutil behavior, https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/fsutil-behavior (updated 2026-10-21).
- ICoreWebView2ControllerOptions, https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2controlleroptions (updated 2026-11-22).
- Archived blogs, both updated 2024-09-25:
  - Detecting BitLocker, https://learn.microsoft.com/en-us/archive/blogs/si_team/detecting-bitlocker;
  - BitLocker Protection Status, https://learn.microsoft.com/en-us/archive/blogs/deploymentguys/bitlocker-protection-status.
- Microsoft Q&A 5959260, "System.Volume.BitLockerProtection Shell Property Returns Empty on Windows 11 IoT Enterprise LTSC (Build 26100)", https://learn.microsoft.com/en-us/answers/questions/5959260/ (28 to 29 Jul 2026).
- Microsoft Q&A 5806989, "how to detect the volume is encrypted or not", https://learn.microsoft.com/en-us/answers/questions/5806989/ (4 Mar 2026).

**Windows SDK.** `propkey.h`, `Wscapi.h`, `winioctl.h` and `ntddvol.h` from the NuGet package Microsoft.Windows.SDK.CPP 10.0.28000.3231.

**Others**

- TasksMack PR #2623, https://github.com/mgradwohl/tasksmack/pull/2623 (merged 19 Oct 2026).
- windows_exporter:
  - PR #2533, https://github.com/prometheus-community/windows_exporter/pull/2533 (merged 7 Oct 2026);
  - issue #2290, …/issues/2290 (Jan to Oct 2026);
  - `internal/headers/fveapi/fveapi.go` (master).
- KNSoft.NDK `FveApi.h` (commit 705b14d).
- itm4n, "BitLocker little secrets: the undocumented FVE API", https://itm4n.github.io/bitlocker-little-secrets-the-undocumented-fve-api (2 Apr 2026, updated 4 Apr). Its BootStatus remark was seen only through a search summary.
- ShellBoost reference, System.Volume.BitLockerProtection property, https://cdn.callback.com/shellboost/doc/Reference/ShellBoost-Core-Assembly/html/c75dd025-2172-f72a-63a7-7296843fad3a.htm.
- Stack Overflow answer 47192128 and its comments, read through the Stack Exchange API (api.stackexchange.com/2.3/answers/47192128).
- DeusMaximus gist, https://gist.github.com/DeusMaximus/4a52d9c71cdd23618424f60d75ac2aa6 (30 Sep 2024).
- AutoIt forum topic 207944 (12 Apr 2022).
- Tron, `resources/stage_4_repair/repair_file_extensions/Default_Drive.reg` (bmrf/tron, master): a copy of the default `HKCR\Drive` key.
- actions/runner-images (main):
  - README (the `windows-2025` label is the `windows-2025-vs2026` image);
  - `Windows2025-VS2026-Readme.md` (Windows Server 2025, 10.0.26100 build 33828, image 20261129.326.1);
  - `Windows11-VS2026-Arm64-Readme.md` (Windows 11 Enterprise, 10.0.26200 build 9974, image 20261127.230.1);
  - `toolset-2025-vs2026.json` (its Windows features do not include BitLocker);
  - `Configure-BaseImage.ps1` (sets `ConsentPromptBehaviorAdmin` to 0 and the execution policy to Unrestricted);
  - `Configure-System.ps1`.
- The `windows` and `windows-core` crates 0.62.2 (source from static.crates.io).
- Through search summaries only: a community thread on `WpSystem` folders, and a Q&A thread on BitLocker registry keys outliving their state.
