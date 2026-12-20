/*
  What the app tells the member about the team's data it keeps on this PC (PLAN-phase8 8r;
  encryption-gate.md §5, which replaces local-protection.md §3.9's text), in one module, so that the
  screens and the install instructions say the same: docs/2.0/INSTALL.md carries the steps and the
  notice between its device-advice markers, and device-advice.test.ts holds the two equal. No text
  names the product (Q4) or the member, and none offers a way around the encryption gate (§5.6).

  Screen names are marked **like this**, and commands `like this`, as INSTALL.md writes them; the
  screens that show a text draw its marks (8s, 8u).

  "The drive" in the steps is the drive the status names (session_status's `drive`: a letter):
  "drive D:" when it names one, otherwise "the drive Windows is on"; and in a command, that letter,
  or C: (§5.2). Anything but a single letter reads as no drive.
*/

/** Why the drive is not confirmed encrypted: session_status's `reason` (encryption-gate.md §3.11). */
export type ProtectionReason = "off" | "clearKey" | "converting" | "decrypting" | "suspended" | "locked" | "unknown";
export const PROTECTION_REASONS: readonly ProtectionReason[] = ["off", "clearKey", "converting", "decrypting", "suspended", "locked", "unknown"];

/** Where Windows may write parts of the app's memory: session_status's `residual[].kind` (§3.11). */
export type ResidualKind = "pagingFile" | "hibernation" | "crashDump";
export const RESIDUAL_KINDS: readonly ResidualKind[] = ["pagingFile", "hibernation", "crashDump"];

interface DriveWords {
  /** Within a sentence: "the drive Windows is on", or "drive D:". */
  drive: string;
  /** The same, starting a sentence. */
  Drive: string;
  /** In a command: "C:", or "D:". */
  command: string;
}

/** The drive's letter, upper case, or null for anything but a single letter. */
function driveLetter(drive: string | null | undefined): string | null {
  return typeof drive === "string" && /^[A-Za-z]$/.test(drive) ? drive.toUpperCase() : null;
}

function driveWords(drive: string | null | undefined): DriveWords {
  const letter = driveLetter(drive);
  if (!letter) return { drive: "the drive Windows is on", Drive: "The drive Windows is on", command: "C:" };
  return { drive: `drive ${letter}:`, Drive: `Drive ${letter}:`, command: `${letter}:` };
}

/** What an administrator of this PC can do, for each reason (§5.2). */
const STEPS: Record<ProtectionReason, (words: DriveWords) => string> = {
  off: ({ drive }) =>
    `Encryption is off on ${drive}. On Windows 11, open **Settings**, then **Privacy & security**, then **Device encryption**, and turn it on. On Windows 10, it is **Settings**, **Update & Security**, **Device encryption**. If that page is not there, Windows Pro can use BitLocker: search the Start menu for **Manage BitLocker**, and choose **Turn on BitLocker** for ${drive}. Then let it finish. If neither is there, this PC does not meet device encryption's requirements as it is set up now: **System Information**, opened as an administrator, says why in its **Device Encryption Support** line. The app keeps working, with the data in memory.`,
  clearKey: ({ Drive }) =>
    `${Drive} is encrypted, but its key is still stored in the clear, waiting for activation. Windows removes the clear key once it has backed up the recovery key: when an administrator of this PC signs in to Windows with a Microsoft account, or, on a PC joined to Microsoft Entra ID or Active Directory, once its policy backs the recovery key up there. A standard user's Microsoft account is not enough. On Windows Pro, **Manage BitLocker** can turn protection on too.`,
  converting: ({ drive, command }) =>
    `Windows is still encrypting ${drive}. Let it finish. If it is paused, an administrator resumes it in **Manage BitLocker**. On Windows Home, an administrator can try \`manage-bde -resume ${command}\` in a command prompt run as administrator; if Windows says it is not available, leave the PC on and plugged in until encryption finishes.`,
  // §5.2 says "turning the drive's encryption off": the drive's name does not take a possessive.
  decrypting: ({ drive }) => `Windows is turning off the encryption of ${drive}. An administrator can turn it on again, in **Device encryption** or **Manage BitLocker**.`,
  suspended: ({ drive, command }) =>
    `BitLocker protection is paused on ${drive}, usually until Windows restarts after an update. Restart the PC. If it is still paused afterwards, an administrator chooses **Resume protection** in **Manage BitLocker** (Windows Pro). On Windows Home, an administrator can try \`manage-bde -protectors -enable ${command}\` in a command prompt run as administrator; if Windows says it is not available, the app keeps working, with the data in memory.`,
  locked: ({ Drive }) => `${Drive} is locked. Unlock it in File Explorer.`,
  unknown: ({ drive }) =>
    `The app could not read whether ${drive} is encrypted. This happens with encryption by another product, with a network location, and with a Windows version the app does not know yet. The app keeps working, with the data in memory.`,
};

/** The reasons whose removal follows encryption turned off: their removed text adds the free-space advice, and 8u's panel opens by itself for them (§5.3). */
const TURNED_OFF: ReadonlySet<ProtectionReason> = new Set<ProtectionReason>(["off", "decrypting"]);

/**
 * The reasons whose removal may follow encryption turned off and on again (RV-X-A2): a copy that was
 * decrypted where it lies, and deleted while Windows encrypts the drive again, stays in the free
 * space, which encryption of the used space alone leaves as it is; and the app cannot tell what a
 * drive it cannot read went through. Their removed text adds the free-space advice, for that case. A
 * paused or locked drive stayed encrypted, and one waiting for activation has finished encrypting
 * what it holds.
 */
const MAY_HAVE_BEEN_OFF: ReadonlySet<ProtectionReason> = new Set<ProtectionReason>(["converting", "unknown"]);

/**
 * The free-space wipe, as an attempt with a fallback until it has run on Windows Home (RV-X-A5):
 * the rest of a sentence that says "to" before it.
 */
const wipeFreeSpace = (command: string): string =>
  `wipe the drive's free space once encryption is on, an administrator can try \`manage-bde -w ${command}\` in a command prompt run as administrator; if Windows says it is not available, what was deleted can be read back until it is overwritten.`;

/**
 * The web view's crash report, which the app deletes within 2 minutes of the crash while it runs
 * (webview_env.rs, CLEANUP_AFTER_FAILURE; the register's fact 7): RV-X-A2. An app that stops first
 * leaves it until a later start removes its folder, so the 2 minutes are the open app's (RV-X-AR4).
 */
const CRASH_REPORT = "If the app's web view crashes, its crash report stays on the drive until the app deletes it, within 2 minutes while the app stays open; what is deleted can be read back until it is overwritten.";

const RESIDUAL_NAMES: Record<ResidualKind, string> = { pagingFile: "paging file", hibernation: "hibernation file", crashDump: "crash dumps" };

/**
 * What the member's browser keeps (RV-G2-B4): the shell hands every public https address the page
 * opens to the default browser, in every mode (src-tauri/src/links.rs, opener.rs), and an OP.GG
 * profile's address carries the player's Riot ID (src/domain/opgg.ts). The browser keeps it in its
 * own history and cache, outside every folder the app controls.
 */
const BROWSER_KEEPS = "Pages the app opens in your browser, such as a player's OP.GG page, may stay in that browser's history and cache on the drive.";

/**
 * What the member can do when the web view could not be set up to keep the team's data off the drive
 * (§5.7): the stop's closing sentences, which the sign-in's refusal gives too (RV-G2-A2). The last
 * is the one that leads to a WebView2 policy's block, which updating Windows and reopening the app
 * never clear.
 */
const PROTECTION_STEPS = "Make sure Windows is up to date, then reopen the app. If this happens again, an administrator of this PC can check its policies for Microsoft Edge WebView2.";

/** The Disk-mode notice (D4 #1; the encryptionNotice start screen, decideStart's row 13): encryption-gate.md §5.5. */
export const DEVICE_ADVICE = {
  title: "Your team's data on this PC",
  paragraphs: [
    // ADR 0022's paragraph.
    "This app keeps a copy of your team's data on this PC, so that its pages open quickly. It shows the copy only after the server has answered, and hides it 10 minutes after it was last brought up to date.",
    "The app does not encrypt the copy itself, but this PC's drive is encrypted: taken out of the PC, the drive cannot be read. On the PC itself, your Windows sign-in protects it: anyone who uses your Windows account, the PC's administrators and programs you run can still read it.",
    // The register's D4 limit (DECISION_REGISTER.md, "Even when encrypted"), which Q1a states too (RV-X-A1).
    "A PC taken while it is asleep or locked is protected only by its lock screen, and on some PCs the drive's default protection can be bypassed. On Windows Pro, a BitLocker start-up PIN, with hibernating or shutting down instead of sleeping, closes most of that.",
    "Use your own Windows account, with a password or PIN, and lock the PC when you leave it. On a PC that other people use, sign out of the app when you finish.",
  ],
} as const;

/** What the app says while the drive is not confirmed encrypted, and when its protection cannot be set up: encryption-gate.md §5.1-5.5 and §5.7. */
export const PROTECTION_ADVICE = {
  /** A Memory start: the start screen's line, under its progress (§5.1). */
  loading: `Loading your team's data into memory. This PC's drive is not confirmed encrypted, so the app keeps none of it on the drive, and starts more slowly. ${CRASH_REPORT}`,
  /** The account menu's line, always shown in Memory (§5.2). */
  line: "Kept in memory only: this PC's drive is not confirmed encrypted.",
  /** The panel the line opens (§5.2). */
  panel: {
    title: "Your team's data is kept in memory only",
    paragraph: `The app could not confirm that this PC's drive is encrypted, so it keeps none of your team's data on the drive. It loads the data again each time it starts, which is slower. ${CRASH_REPORT} Windows itself may still save parts of the app's memory on the drive, in its paging file, hibernation file or crash dumps. The app cannot prevent that. ${BROWSER_KEEPS}`,
    stepsHeading: "What an administrator of this PC can do",
    /** The steps for the status's reason and drive. */
    steps: (reason: ProtectionReason, drive: string | null): string => STEPS[reason](driveWords(drive)),
    closing: "Once the drive is encrypted, the app keeps a copy on it from its next start, and starts faster.",
    /** The closing once the latest reading confirms the drive (reason: null). */
    confirmed: "This PC's drive is now confirmed encrypted. From the app's next start, it keeps a copy on the drive and starts faster.",
    /**
     * After the closing, in the panel alone: the app has run on this PC, and what it deleted may be in
     * the drive's free space (RV-X-A2; ADR 0019). For the reason the panel reads (null: confirmed)
     * and the drive the app's data is on. The install instructions, read before the app has run,
     * leave it out.
     */
    afterUse: (reason: ProtectionReason | null, drive: string | null): string => {
      const words = driveWords(drive);
      return reason !== null && TURNED_OFF.has(reason)
        ? `Because the app has already run on this PC, an administrator turning encryption on for ${words.drive} can choose to encrypt the entire drive, in **Manage BitLocker** (Windows Pro). Otherwise, to ${wipeFreeSpace(words.command)}`
        : `Because the app has already run on this PC, if ${words.drive} was not encrypted at any time while it ran, then to ${wipeFreeSpace(words.command)}`;
    },
  },
  /** After a Memory start that removed a copy from the drive (`removed`), the panel's paragraph for the reason (§5.3). */
  removed: (reason: ProtectionReason, drive: string | null): string => {
    const { command } = driveWords(drive);
    if (TURNED_OFF.has(reason)) {
      return `The app removed its data from this drive, because the drive is no longer confirmed encrypted. When encryption is turned back on, an administrator can choose to encrypt the entire drive, in **Manage BitLocker** (Windows Pro), so that nothing deleted can be read back. Otherwise, to ${wipeFreeSpace(command)}`;
    }
    const removed = "The app removed its copy from this drive because it could not confirm the drive's encryption when it started.";
    const again = "once the drive is confirmed encrypted, the app keeps a copy again from its next start.";
    return MAY_HAVE_BEEN_OFF.has(reason)
      ? `${removed} If this drive's encryption was turned off at any time since the app made its copy, then to ${wipeFreeSpace(command)} Otherwise nothing else is needed: ${again}`
      : `${removed} Nothing else is needed: ${again}`;
  },
  /** Whether the removed text for the reason gives the free-space wipe: the panel then leaves its own out (RV-X-A2). */
  removedWipes: (reason: ProtectionReason): boolean => TURNED_OFF.has(reason) || MAY_HAVE_BEEN_OFF.has(reason),
  /** Whether the panel opens by itself, once, at a start that removed a copy for this reason (§5.3). */
  removedOpensPanel: (reason: ProtectionReason): boolean => TURNED_OFF.has(reason),
  /**
   * A change mid-session (`changed`): in the account menu, and as a line under the page header (§5.4).
   * From then on the process deletes its web view's crash reports as a Memory start does (RV-G2-C1),
   * so a text that says the app stopped saving names the crash report, as Memory's texts do (RV-G2-CR1).
   */
  changed: (reason: ProtectionReason): string =>
    reason === "suspended"
      ? "Windows has paused this drive's encryption, usually to finish an update. Restart the PC when you can, and the app keeps its copy. To go on now, close and reopen the app: it then keeps the data in memory only until the restart."
      : `This PC's drive is no longer confirmed encrypted, so the app has stopped saving team data to it. ${CRASH_REPORT} Close and reopen the app: it will then keep the data in memory only.`,
  /** In Disk mode, on the notice and in the account menu: one residual entry's line, or null when it names no drive (§5.5). */
  residual: (kind: ResidualKind, drive: string | null): string | null => {
    const letter = driveLetter(drive);
    if (!letter) return null;
    return `Windows keeps its ${RESIDUAL_NAMES[kind]} on drive ${letter}:, which is not confirmed encrypted, and may write parts of the app's memory there. An administrator can encrypt drive ${letter}: too.`;
  },
  /** The stop screen for a start blocked by its protection (`blocked: "protection"`; §5.7). */
  stop: `The app cannot start safely on this PC: its web view could not be set up to keep your team's data off the drive. ${PROTECTION_STEPS}`,
  /**
   * The sign-in form's refusal for the same reason (sign-in.ts; the shell's `protection` kind, 8ab).
   * A start with no record shows the sign-in form, never the stop: the shell's status blocks only a
   * recorded live or ended record (commands.rs, `status`). So the form gives the stop's steps, the
   * administrator's included (RV-G2-A2).
   */
  signInOff: `Signing in is turned off on this PC: the app's web view could not be set up to keep your team's data off the drive. ${PROTECTION_STEPS}`,
} as const;
