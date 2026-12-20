# Installing the desktop app

<!--
  Phase 16 writes the rest of these instructions (docs/2.0/PLAN.md, phase 16): getting the app,
  installing it and keeping it up to date. The text between the device-advice markers is the app's
  own, from apps/desktop/src/platform/device-advice.ts, and device-advice.test.ts holds it equal to
  that module, but for the sentences only these instructions add, which the app does not show: how
  to check the drive's encryption, each reason's condition, the firmware sentences in the first
  step, Windows 10's updates and the leads of What the app keeps. Change the module first, then this
  section.
-->

<!-- device-advice:start -->
## Before you install

The app keeps a copy of your team's data on this PC only while it can confirm that the drive Windows is on is encrypted. To check, on Windows 11 open **Settings**, then **Privacy & security**, then **Device encryption** (on Windows 10, **Settings**, **Update & Security**, **Device encryption**): it shows **On** once the drive is encrypted. On Windows Pro, **Manage BitLocker** shows **BitLocker on** for the drive. The app checks too, each time it starts: if it cannot confirm the encryption, it keeps the data in memory only, and shows what an administrator can do for the reason it found, as below.

**What an administrator of this PC can do**

- **If encryption is off:** Encryption is off on the drive Windows is on. On Windows 11, open **Settings**, then **Privacy & security**, then **Device encryption**, and turn it on. On Windows 10, it is **Settings**, **Update & Security**, **Device encryption**. If that page is not there, Windows Pro can use BitLocker: search the Start menu for **Manage BitLocker**, and choose **Turn on BitLocker** for the drive Windows is on. Then let it finish. If neither is there, this PC does not meet device encryption's requirements as it is set up now: **System Information**, opened as an administrator, says why in its **Device Encryption Support** line. If that line says **TPM is not usable** or **PCR7 binding is not supported**, and **System Information** shows **BIOS Mode: UEFI**, device encryption may appear once the TPM and Secure Boot are turned on in the PC's firmware settings. **PCR7 binding is not supported** can also come from a device plugged in at start-up, such as a docking station: start the PC without it. If the line says **WinRE is not configured**, device encryption needs Windows' recovery environment set up first, which an administrator or the PC's maker can restore. The app keeps working, with the data in memory.
- **If the drive is waiting for activation:** The drive Windows is on is encrypted, but its key is still stored in the clear, waiting for activation. Windows removes the clear key once it has backed up the recovery key: when an administrator of this PC signs in to Windows with a Microsoft account, or, on a PC joined to Microsoft Entra ID or Active Directory, once its policy backs the recovery key up there. A standard user's Microsoft account is not enough. On Windows Pro, **Manage BitLocker** can turn protection on too.
- **If Windows is still encrypting the drive:** Windows is still encrypting the drive Windows is on. Let it finish. If it is paused, an administrator resumes it in **Manage BitLocker**. On Windows Home, an administrator can try `manage-bde -resume C:` in a command prompt run as administrator; if Windows says it is not available, leave the PC on and plugged in until encryption finishes.
- **If Windows is decrypting the drive:** Windows is turning off the encryption of the drive Windows is on. An administrator can turn it on again, in **Device encryption** or **Manage BitLocker**.
- **If BitLocker protection is paused:** BitLocker protection is paused on the drive Windows is on, usually until Windows restarts after an update. Restart the PC. If it is still paused afterwards, an administrator chooses **Resume protection** in **Manage BitLocker** (Windows Pro). On Windows Home, an administrator can try `manage-bde -protectors -enable C:` in a command prompt run as administrator; if Windows says it is not available, the app keeps working, with the data in memory.
- **If the drive is locked:** The drive Windows is on is locked. Unlock it in File Explorer.
- **If the app cannot read the drive's encryption:** The app could not read whether the drive Windows is on is encrypted. This happens with encryption by another product, with a network location, and with a Windows version the app does not know yet. The app keeps working, with the data in memory.

Once the drive is encrypted, the app keeps a copy on it from its next start, and starts faster.

Windows 10 gets security updates only on a PC enrolled in Microsoft's Extended Security Updates, until 12 October 2027, and the app's protections assume a Windows that still gets them. On Windows 10, enrol the PC, or move it to Windows 11.

## What the app keeps

When the app confirms that the drive is encrypted, it shows this before it keeps a copy:

### Your team's data on this PC

This app keeps a copy of your team's data on this PC, so that its pages open quickly. It shows the copy only after the server has answered, and hides it 10 minutes after it was last brought up to date.

The app does not encrypt the copy itself, but this PC's drive is encrypted: taken out of the PC, the drive cannot be read. On the PC itself, your Windows sign-in protects it: anyone who uses your Windows account, the PC's administrators and programs you run can still read it.

A PC taken while it is asleep or locked is protected only by its lock screen, and on some PCs the drive's default protection can be bypassed. On Windows Pro, a BitLocker start-up PIN, with hibernating or shutting down instead of sleeping, closes most of that.

Use your own Windows account, with a password or PIN, and lock the PC when you leave it. On a PC that other people use, sign out of the app when you finish.

### If the app cannot confirm the drive is encrypted

The app could not confirm that this PC's drive is encrypted, so it keeps none of your team's data on the drive. It loads the data again each time it starts, which is slower. If the app's web view crashes, its crash report stays on the drive until the app deletes it, within 2 minutes while the app stays open; what is deleted can be read back until it is overwritten. Windows itself may still save parts of the app's memory on the drive, in its paging file, hibernation file or crash dumps. The app cannot prevent that. Pages the app opens in your browser, such as a player's OP.GG page, may stay in that browser's history and cache on the drive.
<!-- device-advice:end -->
