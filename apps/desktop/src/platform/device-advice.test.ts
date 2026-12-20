import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CERTIFICATION_NOTES } from "@/lib/certification-notes";
import { textLiterals } from "../../build/source-scan.ts";
import { DEVICE_ADVICE, PROTECTION_ADVICE, PROTECTION_REASONS, RESIDUAL_KINDS, type ProtectionReason } from "./device-advice";
import { ACTION_LABELS, sessionScreen } from "./session-screens";

/*
  The advice about the data the app keeps on this PC (device-advice.ts; PLAN-phase8 8r,
  encryption-gate.md §5): the install instructions carry the same text as the app, but for the
  sentences only they add: how to check the drive's encryption, each reason's condition, the
  firmware sentences the app does not show (§5.7), Windows 10's updates and the leads of What the
  app keeps (RV-X-A6); the notes for certification say what each kind of start shows of it
  (RV-X-B1); every reason has its steps, its removed text and its mid-session text; and no text
  names the product, or tells the member to do what §5.6 rules out.
*/

const INSTALL = readFileSync(new URL("../../../../docs/2.0/INSTALL.md", import.meta.url), "utf8");
const TESTING = readFileSync(new URL("../../../../docs/2.0/TESTING.md", import.meta.url), "utf8");
const PLAN = readFileSync(new URL("../../../../docs/2.0/PLAN.md", import.meta.url), "utf8");
const TAURI_CONFIG = JSON.parse(readFileSync(new URL("../../src-tauri/tauri.conf.json", import.meta.url), "utf8")) as { productName: string };

/**
 * The sentences only the install instructions add to the off steps: firmware settings are not
 * changed from an in-app panel (§5.7). They follow System Information's Device Encryption Support
 * line, which the off step names, by its answers (Microsoft's "Device Encryption in Windows"; RV-X-A4).
 */
const FIRMWARE =
  "If that line says **TPM is not usable** or **PCR7 binding is not supported**, and **System Information** shows **BIOS Mode: UEFI**, device encryption may appear once the TPM and Secure Boot are turned on in the PC's firmware settings. **PCR7 binding is not supported** can also come from a device plugged in at start-up, such as a docking station: start the PC without it. If the line says **WinRE is not configured**, device encryption needs Windows' recovery environment set up first, which an administrator or the PC's maker can restore.";

/**
 * How to check the drive's encryption, which the install instructions open with (RV-X-A6; ADR 0019's
 * D4 #1): Windows' own pages, and the app's check. Settings shows device encryption on only once the
 * drive is encrypted (Microsoft Learn).
 */
const HOW_TO_CHECK =
  "The app keeps a copy of your team's data on this PC only while it can confirm that the drive Windows is on is encrypted. To check, on Windows 11 open **Settings**, then **Privacy & security**, then **Device encryption** (on Windows 10, **Settings**, **Update & Security**, **Device encryption**): it shows **On** once the drive is encrypted. On Windows Pro, **Manage BitLocker** shows **BitLocker on** for the drive. The app checks too, each time it starts: if it cannot confirm the encryption, it keeps the data in memory only, and shows what an administrator can do for the reason it found, as below.";

/** Each reason's condition, before its steps: the install instructions list every reason, where the app shows the one it found (RV-X-A6). */
const LABELS: Record<ProtectionReason, string> = {
  off: "If encryption is off:",
  clearKey: "If the drive is waiting for activation:",
  converting: "If Windows is still encrypting the drive:",
  decrypting: "If Windows is decrypting the drive:",
  suspended: "If BitLocker protection is paused:",
  locked: "If the drive is locked:",
  unknown: "If the app cannot read the drive's encryption:",
};

/** Windows 10's security updates (DECISION_REGISTER.md, D4: the install instructions ask members on Windows 10 to enrol, or to move to Windows 11). */
const WINDOWS_10 =
  "Windows 10 gets security updates only on a PC enrolled in Microsoft's Extended Security Updates, until 12 October 2027, and the app's protections assume a Windows that still gets them. On Windows 10, enrol the PC, or move it to Windows 11.";

/** What the app keeps: when the app shows the notice, and the heading of the panel's paragraph (RV-X-A6). */
const NOTICE_LEAD = "When the app confirms that the drive is encrypted, it shows this before it keeps a copy:";
const MEMORY_HEADING = "If the app cannot confirm the drive is encrypted";

const START = "<!-- device-advice:start -->";
const END = "<!-- device-advice:end -->";

/** The text between the install instructions' markers, which must each appear once, in order. */
function adviceSection(text: string): string {
  const from = text.indexOf(START);
  const to = text.indexOf(END);
  expect(from, "the start marker").toBeGreaterThanOrEqual(0);
  expect(to, "the end marker, after the start").toBeGreaterThan(from);
  expect(text.indexOf(START, from + 1), "a second start marker").toBe(-1);
  expect(text.indexOf(END, to + 1), "a second end marker").toBe(-1);
  return text.slice(from + START.length, to).trim();
}

/** The off steps as the install instructions give them: the firmware sentences after the Device Encryption Support line's, before the last one. */
function withFirmware(steps: string): string {
  const last = " The app keeps working, with the data in memory.";
  expect(steps.split(last)).toHaveLength(2);
  return steps.replace(last, ` ${FIRMWARE}${last}`);
}

/**
 * The section as the install instructions write the module's text (§5.7): "Before you install", how
 * to check, every reason's steps for the drive Windows is on under its condition, the closing and
 * Windows 10's updates; then "What the app keeps": the notice, and the panel's paragraph for a PC
 * whose drive the app cannot confirm encrypted (RV-X-A6).
 */
function expectedSection(): string {
  const steps = PROTECTION_REASONS.map((reason) => {
    const text = PROTECTION_ADVICE.panel.steps(reason, null);
    return `- **${LABELS[reason]}** ${reason === "off" ? withFirmware(text) : text}`;
  });
  return [
    "## Before you install",
    HOW_TO_CHECK,
    `**${PROTECTION_ADVICE.panel.stepsHeading}**`,
    steps.join("\n"),
    PROTECTION_ADVICE.panel.closing,
    WINDOWS_10,
    "## What the app keeps",
    NOTICE_LEAD,
    `### ${DEVICE_ADVICE.title}`,
    ...DEVICE_ADVICE.paragraphs,
    `### ${MEMORY_HEADING}`,
    PROTECTION_ADVICE.panel.paragraph,
  ].join("\n\n");
}

const DRIVES = [null, "D"] as const;

/** Every text the app can show, for every reason, drive and residual kind. */
function appTexts(): string[] {
  const texts: string[] = [
    PROTECTION_ADVICE.loading,
    PROTECTION_ADVICE.line,
    PROTECTION_ADVICE.panel.title,
    PROTECTION_ADVICE.panel.paragraph,
    PROTECTION_ADVICE.panel.stepsHeading,
    PROTECTION_ADVICE.panel.closing,
    PROTECTION_ADVICE.panel.confirmed,
    PROTECTION_ADVICE.stop,
    PROTECTION_ADVICE.signInOff,
    DEVICE_ADVICE.title,
    ...DEVICE_ADVICE.paragraphs,
  ];
  for (const reason of PROTECTION_REASONS) {
    texts.push(PROTECTION_ADVICE.changed(reason));
    for (const drive of DRIVES) texts.push(PROTECTION_ADVICE.panel.steps(reason, drive), PROTECTION_ADVICE.removed(reason, drive));
  }
  for (const reason of [...PROTECTION_REASONS, null]) for (const drive of DRIVES) texts.push(PROTECTION_ADVICE.panel.afterUse(reason, drive));
  for (const kind of RESIDUAL_KINDS) {
    const line = PROTECTION_ADVICE.residual(kind, "D");
    if (line) texts.push(line);
  }
  return texts;
}

describe("the install instructions", () => {
  const section = adviceSection(INSTALL);

  it("carry the module's steps and notice, in order, word for word", () => {
    expect(section).toBe(expectedSection());
  });

  it("differ from the app only by the sentences they add, which no screen shows: how to check, each reason's condition, the firmware sentences, Windows 10 and the leads (RV-X-A6)", () => {
    for (const added of [HOW_TO_CHECK, FIRMWARE, WINDOWS_10, NOTICE_LEAD, `### ${MEMORY_HEADING}`, ...Object.values(LABELS).map((label) => `**${label}**`)]) expect(section.split(added), added).toHaveLength(2);
    for (const text of appTexts()) {
      expect(text).not.toContain("BIOS Mode");
      expect(text).not.toContain("firmware");
      expect(text).not.toContain("Extended Security Updates");
      expect(text).not.toContain("**BitLocker on**");
    }
  });

  it("name no product: not the installation's name, nor the web's neutral fallback", () => {
    for (const text of [section, ...appTexts()]) {
      expect(text).not.toMatch(/uniiverse/i);
      expect(text).not.toMatch(/team hub/i);
      expect(text.toLowerCase()).not.toContain(TAURI_CONFIG.productName.toLowerCase());
    }
  });
});

/*
  The notes for certification (src/lib/certification-notes.ts; docs/2.0/CERTIFICATION.md carries the
  same text, which certification-notes.test.ts holds equal) tell Microsoft's testers what the app
  shows about the PC's drive, so they must say what each kind of start does (RV-X-B1). On a drive the
  app confirms encrypted, a Disk start first shows the notice, DEVICE_ADVICE's title with Continue
  first, and then keeps the copy on the drive (start.test.ts, "row 13, Disk only"). Any other start
  is a Memory start: no notice, only §5.1's line under its progress, and nothing to choose
  (start.test.ts, "a start in Memory (K17)").
*/
describe("the notes for certification (RV-X-B1)", () => {
  const sentences = CERTIFICATION_NOTES.split(/\n+/).flatMap((paragraph) => paragraph.split(/(?<=[.!?])\s+/));
  const notice = sessionScreen("encryptionNotice");
  /** The notice as the notes name it: its title, quoted. */
  const named = `"${DEVICE_ADVICE.title}"`;
  const chooseContinue = `choose ${ACTION_LABELS.continue}`;
  /** A sentence about a drive the app cannot confirm encrypted. */
  const NOT_CONFIRMED = /\b(cannot|can't|could not|does not|doesn't) confirm\b|\bnot confirmed\b/i;
  const IN_MEMORY = /\bmemory\b/i;

  it("name the notice by its title, in the one sentence that says to choose what it offers first: Continue", () => {
    expect(notice.title).toBe(DEVICE_ADVICE.title);
    expect(notice.actions[0]).toBe("continue");
    const naming = sentences.filter((sentence) => sentence.includes(named));
    expect(naming, "the sentences that name the notice").toHaveLength(1);
    expect(naming[0]).toContain(chooseContinue);
  });

  it("say to choose Continue only for that notice, on a drive the app confirms encrypted, and never with the data in memory", () => {
    const continuing = sentences.filter((sentence) => sentence.includes(chooseContinue));
    expect(continuing, "the sentences that say to choose Continue").not.toHaveLength(0);
    for (const sentence of continuing) {
      expect(sentence).toContain(named);
      expect(sentence).toMatch(/\bencrypted\b/);
      expect(sentence).not.toMatch(NOT_CONFIRMED);
      expect(sentence).not.toMatch(IN_MEMORY);
    }
  });

  it("keep the data in memory only where the drive is not confirmed encrypted, with nothing to choose there", () => {
    const inMemory = sentences.filter((sentence) => IN_MEMORY.test(sentence));
    expect(inMemory, "the sentences that keep the data in memory").not.toHaveLength(0);
    for (const sentence of inMemory) {
      expect(sentence).toMatch(NOT_CONFIRMED);
      expect(sentence).not.toMatch(/\bchoose\b/i);
    }
  });

  it("say that the start on a confirmed drive keeps a copy on the drive", () => {
    const onDrive = sentences.filter((sentence) => /\bcopy\b/.test(sentence) && /\bdrive\b/.test(sentence) && !IN_MEMORY.test(sentence) && !NOT_CONFIRMED.test(sentence));
    expect(onDrive, "the sentences that keep a copy on the drive").not.toHaveLength(0);
  });
});

describe("the install instructions say when each text applies (RV-X-A6)", () => {
  const section = adviceSection(INSTALL);
  const before = (marker: string) => section.slice(0, section.indexOf(marker));

  it("open with how to check the drive's encryption: Settings' Device encryption page, Manage BitLocker on Windows Pro, and the app's own check", () => {
    const opening = before(`**${PROTECTION_ADVICE.panel.stepsHeading}**`);
    expect(opening).toContain("**Privacy & security**, then **Device encryption**");
    expect(opening).toContain("it shows **On** once the drive is encrypted");
    expect(opening).toContain("**Manage BitLocker** shows **BitLocker on** for the drive");
    expect(opening).toContain("The app checks too, each time it starts");
  });

  it("give each reason's steps under its condition, never as a statement about every PC", () => {
    for (const reason of PROTECTION_REASONS) {
      expect(LABELS[reason], reason).toMatch(/^If .+:$/);
      expect(section, reason).toContain(`\n- **${LABELS[reason]}** ${PROTECTION_ADVICE.panel.steps(reason, null).slice(0, 30)}`);
    }
    expect(section.match(/^- /gm), "one item per reason").toHaveLength(PROTECTION_REASONS.length);
  });

  it("carry the panel's paragraph, for a PC whose drive the app cannot confirm encrypted, after the notice", () => {
    expect(section).toContain(`\n\n### ${MEMORY_HEADING}\n\n${PROTECTION_ADVICE.panel.paragraph}`);
    expect(section.indexOf(PROTECTION_ADVICE.panel.paragraph)).toBeGreaterThan(section.indexOf(DEVICE_ADVICE.paragraphs[0]));
  });

  it("ask members on Windows 10 to enrol in Extended Security Updates, which end on 12 October 2027, or to move to Windows 11 (DECISION_REGISTER.md, D4)", () => {
    expect(before("## What the app keeps")).toContain(WINDOWS_10);
    expect(WINDOWS_10).toContain("Extended Security Updates, until 12 October 2027");
    expect(WINDOWS_10).toContain("move it to Windows 11");
  });
});

describe("the off step and the clear key, as Microsoft words them (RV-X-A4)", () => {
  it("no step says that Windows cannot encrypt the drive: device encryption turns itself on once the PC qualifies", () => {
    for (const drive of DRIVES) for (const reason of PROTECTION_REASONS) expect(PROTECTION_ADVICE.panel.steps(reason, drive), reason).not.toContain("cannot encrypt");
  });

  it("the off step sends an administrator to System Information's Device Encryption Support line, which says why the PC does not qualify, and gives no firmware step there (§5.7)", () => {
    for (const drive of DRIVES) {
      expect(PROTECTION_ADVICE.panel.steps("off", drive)).toContain(
        " If neither is there, this PC does not meet device encryption's requirements as it is set up now: **System Information**, opened as an administrator, says why in its **Device Encryption Support** line. The app keeps working, with the data in memory.",
      );
    }
  });

  it("the install instructions' firmware sentences follow that line's answers: the TPM, PCR7 binding (Secure Boot, or a device at start-up) and WinRE", () => {
    expect(adviceSection(INSTALL)).toContain(`says why in its **Device Encryption Support** line. ${FIRMWARE} The app keeps working, with the data in memory.`);
    for (const answer of ["**TPM is not usable**", "**PCR7 binding is not supported**", "**WinRE is not configured**", "**BIOS Mode: UEFI**", "start-up"]) expect(FIRMWARE, answer).toContain(answer);
  });

  it("clearKey: a Microsoft account backs the recovery key up, and a PC joined to Entra ID or Active Directory only under its policy", () => {
    for (const drive of DRIVES) {
      const steps = PROTECTION_ADVICE.panel.steps("clearKey", drive);
      expect(steps).toContain(
        "Windows removes the clear key once it has backed up the recovery key: when an administrator of this PC signs in to Windows with a Microsoft account, or, on a PC joined to Microsoft Entra ID or Active Directory, once its policy backs the recovery key up there.",
      );
      expect(steps).not.toContain("joins the PC to");
    }
  });
});

describe("every reason", () => {
  it("is one of the status's reasons (encryption-gate.md §3.11), each once", () => {
    expect([...PROTECTION_REASONS]).toEqual(["off", "clearKey", "converting", "decrypting", "suspended", "locked", "unknown"]);
  });

  it("has its own steps, a removed text and a mid-session text, for the drive Windows is on and for another", () => {
    for (const drive of DRIVES) {
      const steps = PROTECTION_REASONS.map((reason) => PROTECTION_ADVICE.panel.steps(reason, drive));
      expect(new Set(steps).size).toBe(PROTECTION_REASONS.length);
      for (const reason of PROTECTION_REASONS) {
        expect(PROTECTION_ADVICE.panel.steps(reason, drive).length, reason).toBeGreaterThan(40);
        expect(PROTECTION_ADVICE.removed(reason, drive).length, reason).toBeGreaterThan(40);
        expect(PROTECTION_ADVICE.changed(reason).length, reason).toBeGreaterThan(40);
      }
    }
  });

  // RV-X-A2 changed §5.3's rule: the free-space advice also follows converting and unknown, for a
  // drive whose encryption may have been turned off since the copy was made. The panel still opens
  // by itself only after encryption was turned off.
  it("removed: the free-space advice after encryption was turned off, and if it may have been (converting, unknown); the panel opens by itself only after it was (§5.3, RV-X-A2)", () => {
    const turnedOff: ProtectionReason[] = ["off", "decrypting"];
    const mayHaveBeen: ProtectionReason[] = ["converting", "unknown"];
    const wipe =
      "to wipe the drive's free space once encryption is on, an administrator can try `manage-bde -w C:` in a command prompt run as administrator; if Windows says it is not available, what was deleted can be read back until it is overwritten.";
    for (const reason of PROTECTION_REASONS) {
      const off = turnedOff.includes(reason);
      const maybe = mayHaveBeen.includes(reason);
      expect(PROTECTION_ADVICE.removedOpensPanel(reason), reason).toBe(off);
      expect(PROTECTION_ADVICE.removedWipes(reason), reason).toBe(off || maybe);
      expect(PROTECTION_ADVICE.removed(reason, null), reason).toBe(
        off
          ? `The app removed its data from this drive, because the drive is no longer confirmed encrypted. When encryption is turned back on, an administrator can choose to encrypt the entire drive, in **Manage BitLocker** (Windows Pro), so that nothing deleted can be read back. Otherwise, ${wipe}`
          : maybe
            ? `The app removed its copy from this drive because it could not confirm the drive's encryption when it started. If this drive's encryption was turned off at any time since the app made its copy, then ${wipe} Otherwise nothing else is needed: once the drive is confirmed encrypted, the app keeps a copy again from its next start.`
            : "The app removed its copy from this drive because it could not confirm the drive's encryption when it started. Nothing else is needed: once the drive is confirmed encrypted, the app keeps a copy again from its next start.",
      );
      expect(PROTECTION_ADVICE.removed(reason, "D").includes(" can try `manage-bde -w D:` in a command prompt"), reason).toBe(off || maybe);
    }
  });

  it("changed: a paused drive's own text, and one text for every other reason, which names the web view's crash report as Memory's texts do (§5.4, RV-G2-CR1)", () => {
    for (const reason of PROTECTION_REASONS) {
      expect(PROTECTION_ADVICE.changed(reason), reason).toBe(
        reason === "suspended"
          ? "Windows has paused this drive's encryption, usually to finish an update. Restart the PC when you can, and the app keeps its copy. To go on now, close and reopen the app: it then keeps the data in memory only until the restart."
          : "This PC's drive is no longer confirmed encrypted, so the app has stopped saving team data to it. If the app's web view crashes, its crash report stays on the drive until the app deletes it, within 2 minutes while the app stays open; what is deleted can be read back until it is overwritten. Close and reopen the app: it will then keep the data in memory only.",
      );
    }
  });
});

describe("what the app's run may leave in the drive's free space (RV-X-A2)", () => {
  const CRASH_REPORT = "If the app's web view crashes, its crash report stays on the drive until the app deletes it, within 2 minutes while the app stays open; what is deleted can be read back until it is overwritten.";

  it("the panel's paragraph and the Memory start's line name the web view's crash report, which the app deletes within 2 minutes while it stays open (webview_env.rs)", () => {
    expect(PROTECTION_ADVICE.panel.paragraph).toContain(CRASH_REPORT);
    expect(PROTECTION_ADVICE.loading).toContain(CRASH_REPORT);
  });

  // The deletions after a crash run in the app's own process (webview_env.rs, Guards::deletions), so an
  // app ended from Task Manager, or a PC that loses power, leaves the report until a later start removes
  // its folder: the 2 minutes are the open app's (RV-X-AR4).
  it("limit the 2 minutes to the open app, and promise nothing once it has stopped (RV-X-AR4)", () => {
    for (const text of [PROTECTION_ADVICE.panel.paragraph, PROTECTION_ADVICE.loading]) {
      expect(text).toContain("within 2 minutes while the app stays open");
      expect(text).not.toMatch(/for up to 2 minutes/);
    }
  });

  it("the panel, once the app has run, gives the entire drive while encryption is off, and the free-space wipe for every reason and once confirmed, on the drive it names", () => {
    for (const drive of DRIVES) {
      const words = drive ? `drive ${drive}:` : "the drive Windows is on";
      for (const reason of [...PROTECTION_REASONS, null]) {
        const text = PROTECTION_ADVICE.panel.afterUse(reason, drive);
        const off = reason === "off" || reason === "decrypting";
        expect(text, String(reason)).toMatch(/^Because the app has already run on this PC, /);
        expect(text, String(reason)).toContain(`\`manage-bde -w ${drive ?? "C"}:\``);
        expect(text, String(reason)).toContain(off ? `an administrator turning encryption on for ${words} can choose to encrypt the entire drive` : `if ${words} was not encrypted at any time while it ran, `);
      }
    }
  });

  it("removed: converting and unknown give the free-space wipe, for a drive whose encryption was turned off since the copy was made", () => {
    for (const reason of ["converting", "unknown"] as const) {
      expect(PROTECTION_ADVICE.removed(reason, null), reason).toContain("`manage-bde -w C:`");
      expect(PROTECTION_ADVICE.removed(reason, null), reason).toContain("If this drive's encryption was turned off at any time since the app made its copy, ");
    }
  });
});

/*
  What the system browser keeps (RV-G2-B4). The shell hands every public https address the page opens
  to the member's default browser, in every mode (src-tauri/src/links.rs, opener.rs: ShellExecuteW
  on Windows), and an OP.GG profile's address carries the player's Riot ID (src/domain/opgg.ts). The
  browser keeps it in its history and cache, on a drive that in Memory the app could not confirm
  encrypted, outside every folder the app controls. The panel says so, as it says what Windows keeps.
*/
describe("what the browser keeps of the pages the app opens in it (RV-G2-B4)", () => {
  const BROWSER = "Pages the app opens in your browser, such as a player's OP.GG page, may stay in that browser's history and cache on the drive.";

  it("the Memory panel's paragraph says it, after what Windows itself may keep", () => {
    const paragraph = PROTECTION_ADVICE.panel.paragraph;
    expect(paragraph).toContain(BROWSER);
    expect(paragraph.indexOf(BROWSER)).toBeGreaterThan(paragraph.indexOf("Windows itself may still save parts of the app's memory on the drive"));
  });
});

describe("the drive the steps name", () => {
  it("is the drive Windows is on when the status names none, with C: in a command", () => {
    for (const reason of PROTECTION_REASONS) {
      const steps = PROTECTION_ADVICE.panel.steps(reason, null);
      expect(steps, reason).toMatch(/\b[Tt]he drive Windows is on\b/);
      expect(steps, reason).not.toMatch(/\bdrive [A-Z]:/);
    }
    expect(PROTECTION_ADVICE.panel.steps("converting", null)).toContain("`manage-bde -resume C:`");
    expect(PROTECTION_ADVICE.panel.steps("suspended", null)).toContain("`manage-bde -protectors -enable C:`");
  });

  it("is drive D: when the status names D, in the prose and in a command, and C: appears nowhere", () => {
    for (const reason of PROTECTION_REASONS) {
      const steps = PROTECTION_ADVICE.panel.steps(reason, "D");
      expect(steps, reason).toMatch(/\b[Dd]rive D:/);
      expect(steps, reason).not.toContain("Windows is on");
      expect(steps, reason).not.toContain("C:");
    }
    expect(PROTECTION_ADVICE.panel.steps("converting", "D")).toContain("`manage-bde -resume D:`");
    expect(PROTECTION_ADVICE.panel.steps("suspended", "D")).toContain("`manage-bde -protectors -enable D:`");
    expect(PROTECTION_ADVICE.panel.steps("locked", "D")).toBe("Drive D: is locked. Unlock it in File Explorer.");
    expect(PROTECTION_ADVICE.panel.steps("locked", "d")).toBe("Drive D: is locked. Unlock it in File Explorer.");
  });

  it("reads anything but a single letter as no drive: nothing the status holds reaches the text unchecked", () => {
    for (const odd of ["", "CD", "D:", "D:\\", "1", "<b>", " D", "Ä"]) {
      for (const reason of PROTECTION_REASONS) {
        expect(PROTECTION_ADVICE.panel.steps(reason, odd), JSON.stringify(odd)).toBe(PROTECTION_ADVICE.panel.steps(reason, null));
        expect(PROTECTION_ADVICE.removed(reason, odd), JSON.stringify(odd)).toBe(PROTECTION_ADVICE.removed(reason, null));
      }
      for (const reason of [...PROTECTION_REASONS, null]) expect(PROTECTION_ADVICE.panel.afterUse(reason, odd), JSON.stringify(odd)).toBe(PROTECTION_ADVICE.panel.afterUse(reason, null));
      for (const kind of RESIDUAL_KINDS) expect(PROTECTION_ADVICE.residual(kind, odd), JSON.stringify(odd)).toBeNull();
    }
  });
});

describe("the other texts, as encryption-gate.md §5 words them", () => {
  it("the Memory start's line, the account menu's line and its panel (§5.1, §5.2)", () => {
    expect(PROTECTION_ADVICE.loading).toBe(
      "Loading your team's data into memory. This PC's drive is not confirmed encrypted, so the app keeps none of it on the drive, and starts more slowly. If the app's web view crashes, its crash report stays on the drive until the app deletes it, within 2 minutes while the app stays open; what is deleted can be read back until it is overwritten.",
    );
    expect(PROTECTION_ADVICE.line).toBe("Kept in memory only: this PC's drive is not confirmed encrypted.");
    expect(PROTECTION_ADVICE.panel.title).toBe("Your team's data is kept in memory only");
    expect(PROTECTION_ADVICE.panel.paragraph).toBe(
      "The app could not confirm that this PC's drive is encrypted, so it keeps none of your team's data on the drive. It loads the data again each time it starts, which is slower. If the app's web view crashes, its crash report stays on the drive until the app deletes it, within 2 minutes while the app stays open; what is deleted can be read back until it is overwritten. Windows itself may still save parts of the app's memory on the drive, in its paging file, hibernation file or crash dumps. The app cannot prevent that. Pages the app opens in your browser, such as a player's OP.GG page, may stay in that browser's history and cache on the drive.",
    );
    expect(PROTECTION_ADVICE.panel.stepsHeading).toBe("What an administrator of this PC can do");
    expect(PROTECTION_ADVICE.panel.closing).toBe("Once the drive is encrypted, the app keeps a copy on it from its next start, and starts faster.");
    expect(PROTECTION_ADVICE.panel.confirmed).toBe("This PC's drive is now confirmed encrypted. From the app's next start, it keeps a copy on the drive and starts faster.");
  });

  it("the residual line, one per kind, only for a drive the status names (§5.5)", () => {
    const names: Record<string, string> = { pagingFile: "paging file", hibernation: "hibernation file", crashDump: "crash dumps" };
    expect([...RESIDUAL_KINDS]).toEqual(["pagingFile", "hibernation", "crashDump"]);
    for (const kind of RESIDUAL_KINDS) {
      expect(PROTECTION_ADVICE.residual(kind, "D")).toBe(`Windows keeps its ${names[kind]} on drive D:, which is not confirmed encrypted, and may write parts of the app's memory there. An administrator can encrypt drive D: too.`);
      expect(PROTECTION_ADVICE.residual(kind, null)).toBeNull();
    }
  });

  it("the Disk notice: the Windows sign-in protects the copy, but does not make it safe, and a PC taken asleep or locked has its own limit (RV-X-A1)", () => {
    const notice = DEVICE_ADVICE.paragraphs.join(" ");
    // TPM-only protection, the default, "doesn't offer a high level of data protection" (Microsoft;
    // DECISION_REGISTER.md D4): no sentence may promise that the copy is safe.
    expect(notice).not.toMatch(/as safe as/i);
    expect(notice).toContain("On the PC itself, your Windows sign-in protects it: anyone who uses your Windows account, the PC's administrators and programs you run can still read it.");
    // The limit Q1a must state, and what closes most of it.
    expect(notice).toMatch(/\basleep or locked\b/);
    expect(notice).toContain("start-up PIN, with hibernating or shutting down instead of sleeping");
  });

  it("the stop for a start whose protection could not be set up (§5.7)", () => {
    expect(PROTECTION_ADVICE.stop).toBe(
      "The app cannot start safely on this PC: its web view could not be set up to keep your team's data off the drive. Make sure Windows is up to date, then reopen the app. If this happens again, an administrator of this PC can check its policies for Microsoft Edge WebView2.",
    );
  });

  // A start with no record shows the sign-in form, not the stop, so a WebView2 policy that blocks the
  // start meets the member at the sign-in: its refusal gives the stop's steps, the administrator's,
  // which leads to the policy, among them (RV-G2-A2).
  it("the sign-in's refusal for the same reason: its own first sentence, then the stop's steps, word for word (RV-G2-A2)", () => {
    expect(PROTECTION_ADVICE.signInOff).toBe(
      "Signing in is turned off on this PC: the app's web view could not be set up to keep your team's data off the drive. Make sure Windows is up to date, then reopen the app. If this happens again, an administrator of this PC can check its policies for Microsoft Edge WebView2.",
    );
    const steps = (text: string) => text.split(/(?<=\.)\s+/).slice(1);
    expect(steps(PROTECTION_ADVICE.signInOff)).toEqual(steps(PROTECTION_ADVICE.stop));
    expect(steps(PROTECTION_ADVICE.stop)).toHaveLength(2);
  });
});

/**
 * What no text may suggest (encryption-gate.md §5.6; PLAN-phase8 8r), each with a sentence it must
 * catch, so a pattern that catches nothing fails too.
 */
const NEVER: { what: string; pattern: RegExp; caught: string }[] = [
  { what: "running the app as an administrator", pattern: /\b(run|start|open)s?\s+(the|this)\s+(app|program)\s+as\s+(an?\s+)?admin/i, caught: "Run the app as an administrator." },
  { what: "running anything as administrator but a command prompt", pattern: /(?<!command prompt )\brun\s+as\s+(an?\s+)?administrator\b/i, caught: "Right-click the app and choose Run as administrator." },
  {
    what: "opening anything as an administrator but System Information, whose Device Encryption Support line needs it (RV-X-A4)",
    pattern: /(?<!\*\*System Information\*\*, )\bopen(s|ed)?\b[^.]*\bas\s+(an?\s+)?administrator\b/i,
    caught: "Open the app's folder as an administrator.",
  },
  {
    what: "turning the check off",
    pattern: /\b(turn|switch)\s+(off\s+)?(the\s+)?(encryption\s+)?(check|gate)\b|\b(disable|bypass|skip|override|ignore)\s+(the\s+)?(encryption\s+)?(check|gate|protection)\b/i,
    caught: "Turn off the encryption check in the settings.",
  },
  { what: "keeping a copy anyway: there is no override", pattern: /\banyway\b|\boverride\b|\bkeep\s+(a|the)\s+copy\s+(even|regardless)\b/i, caught: "Keep a copy anyway." },
  {
    what: "moving, shrinking or deleting the paging or hibernation file",
    pattern: /\b(move|shrink|delete|remove|disable|turn\s+off|relocate|resize)\b[^.]*\b(paging|page|swap|hibernation)\s+file|\bpowercfg\b|\bhiberfil|\bpagefile|\bhibernation\s+off\b/i,
    caught: "An administrator can move the paging file to another drive.",
  },
  {
    what: "turning off the TPM, Secure Boot, Defender or SmartScreen",
    pattern: /\b(turn\s+off|disable|clear|reset|switch\s+off)\b[^.]*\b(TPM|Secure Boot|Defender|SmartScreen)\b|\b(TPM|Secure Boot|Defender|SmartScreen)\b[^.]*\b(off|disabled?|cleared?)\b/i,
    caught: "Turn off Secure Boot in the firmware settings.",
  },
  { what: "using or switching to a local account", pattern: /\blocal\s+(windows\s+|user\s+)?account\b/i, caught: "Switch to a local account." },
  { what: "suspending BitLocker", pattern: /\bsuspend|\bpause\s+(the\s+)?(bitlocker|protection|encryption)\b/i, caught: "Suspend BitLocker before the update." },
  {
    what: "turning off BitLocker or the drive's encryption",
    pattern:
      /\b(turn|switch)\s+off\s+(the\s+)?(bitlocker|(device\s+|drive's\s+)?encryption)\b|\b(turn|switch)\s+(bitlocker|(the\s+)?(device\s+|drive's\s+)?encryption)\s+off\b|\b(disable|decrypt)\s+(the\s+)?(bitlocker|drive|encryption)\b|disable-bitlocker|suspend-bitlocker|manage-bde\s+(-\S+\s+)*-off\b|-protectors\s+-disable\b/i,
    caught: "Run `manage-bde -off C:` to turn BitLocker off.",
  },
];

describe("what no text suggests (§5.6)", () => {
  const texts = [adviceSection(INSTALL), ...appTexts()];

  it("each rule catches its own example", () => {
    for (const { what, pattern, caught } of NEVER) expect(caught, what).toMatch(pattern);
  });

  it("no text in the app or the install instructions breaks one", () => {
    for (const text of texts) {
      for (const { what, pattern } of NEVER) expect(pattern.test(text), `${what}: ${text}`).toBe(false);
    }
  });

  it("the commands an administrator may run are in a command prompt run as administrator, never the app", () => {
    const commands = texts.flatMap((text) => text.match(/`[^`]+`/g) ?? []);
    expect(commands.length).toBeGreaterThan(0);
    for (const command of commands) expect(command).toMatch(/^`manage-bde -(resume|protectors -enable|w) [A-Z]:`$/);
  });
});

/**
 * The commands the texts give an administrator. Microsoft documents BitLocker, and these commands,
 * for Windows Pro, Enterprise and Education; no one has yet run them on Windows Home (RV-X-A5).
 * Phase 18 runs each on Windows 11 Home, on real hardware, and records its exit code and
 * `manage-bde -status` before and after it in TESTING.md. Until a command's run is recorded, its
 * text is an attempt with a fallback, and PLAN.md §8 tracks it.
 */
const COMMANDS = ["manage-bde -protectors -enable", "manage-bde -resume", "manage-bde -w"];

/**
 * Whether TESTING.md records a run of the command on Windows Home that worked, as phase 18 records it:
 * a table row whose first cell names the command, on Windows 11 Home, with exit code 0 and
 * `manage-bde -status` before and after. A line that says the command was not run never counts, nor
 * a failed run: its text stays an attempt (RV-X-AR3).
 */
function ranOnHome(command: string, testing = TESTING): boolean {
  return testing.split("\n").some((line) => {
    const cells = line.trim().startsWith("|") ? line.trim().slice(1).split("|") : [];
    if (cells.length < 2 || !cells[0]!.includes(`\`${command} `)) return false;
    const rest = cells.slice(1).join("|");
    return /\bWindows 11 Home\b/.test(rest) && /\bexit code 0\b/.test(rest) && /`manage-bde -status`[^|]*\bbefore\b[^|]*\bafter\b/.test(rest) && !/\bnot (yet )?(run|tested)\b|\bnot run yet\b|\bunconfirmed\b|\buntested\b/i.test(rest);
  });
}

/** Whether PLAN.md's §8 ("Found and tracked") names the command. */
function trackedInPlan(command: string): boolean {
  const from = PLAN.indexOf("\n## 8. ");
  const to = PLAN.indexOf("\n## 9. ", from);
  expect(from, "PLAN.md §8").toBeGreaterThan(0);
  expect(to, "PLAN.md §9, after §8").toBeGreaterThan(from);
  return PLAN.slice(from, to).includes(command);
}

describe("the commands for Windows Home, which no one has run there yet (RV-X-A5)", () => {
  const texts = [adviceSection(INSTALL), ...appTexts()];

  it("are the only commands the texts give", () => {
    const named = texts.flatMap((text) => text.match(/`[^`]+`/g) ?? []).map((command) => command.slice(1, -1).replace(/ [A-Z]:$/, ""));
    expect([...new Set(named)].sort()).toEqual([...COMMANDS].sort());
  });

  it("are each given as an attempt with a fallback, and tracked, until TESTING.md records a run on Windows Home", () => {
    for (const command of COMMANDS) {
      if (ranOnHome(command)) continue;
      expect(trackedInPlan(command), `${command}: PLAN.md §8 tracks it until phase 18 records its run (RV-X-AR2)`).toBe(true);
      const sentences = texts.flatMap((text) => text.split(/(?<=\.)\s+/)).filter((sentence) => sentence.includes(`\`${command} `));
      expect(sentences.length, command).toBeGreaterThan(0);
      const attempt = new RegExp(`\\bcan try \`${command} [A-Z]:\` in a command prompt run as administrator; if Windows says it is not available, \\S`);
      for (const sentence of sentences) expect(sentence, command).toMatch(attempt);
    }
  });

  // A line that says a command was not run must never read as its run: it would turn off the wording
  // check above, and a sure step would pass (RV-X-AR3). A run counts only as phase 18 records it: a row
  // of TESTING.md's whose first cell names the command, on Windows 11 Home, with exit code 0 and
  // `manage-bde -status` before and after.
  it("count as run on Windows Home only a recorded run that worked, never a line that says it was not run (RV-X-AR3)", () => {
    const notRun = "- Not tested on Windows Home: `manage-bde -resume C:`, `manage-bde -protectors -enable C:` and `manage-bde -w C:` (the runner is Windows Server; phase 18).";
    const plannedRow = "| `manage-bde -resume C:` | Not run yet on Windows 11 Home: phase 18 records its exit code and `manage-bde -status` before and after | — |";
    const failedRow = "| `manage-bde -resume C:` | Windows 11 Home 24H2, on real hardware | exit code 1 | `manage-bde -status` before: Protection Off; after: Protection Off |";
    const recordedRow = "| `manage-bde -resume C:` | Windows 11 Home 24H2, on real hardware | exit code 0 | `manage-bde -status` before: Protection Off; after: Protection On |";
    for (const command of COMMANDS) {
      expect(ranOnHome(command, notRun), `${command}: a line that says it was not run`).toBe(false);
      expect(ranOnHome(command, plannedRow.replace("manage-bde -resume", command)), `${command}: a planned row`).toBe(false);
      expect(ranOnHome(command, failedRow.replace("manage-bde -resume", command)), `${command}: a run that failed`).toBe(false);
      expect(ranOnHome(command, recordedRow.replace("manage-bde -resume", command)), `${command}: a recorded run`).toBe(true);
    }
    // Another command's run is not this one's.
    expect(ranOnHome("manage-bde -w", recordedRow)).toBe(false);
  });
});

/** The page's own source: every module but this one's and the tests, where the app's code may hold text. */
const SRC = new URL("../", import.meta.url);
function pageModules(): string[] {
  return readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .map((path) => path.split("\\").join("/"))
    .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) && path !== "platform/device-advice.ts")
    .sort();
}

/** A text as a screen shows it: its marks drawn, its spaces one. */
const plain = (text: string) =>
  text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

/** The sentences of the advice long enough to be its own, five words or more: "Restart the PC." could be any screen's. */
const ADVICE_SENTENCES = [...new Set(appTexts().flatMap((text) => plain(text).split(/(?<=[.!?])\s+/)))].filter((sentence) => sentence.split(" ").length >= 5);

/** The advice's sentences a module's source writes out itself, each with its line. */
function copiesIn(source: string): Array<{ line: number; sentence: string }> {
  return textLiterals(source).flatMap(({ text, line }) => ADVICE_SENTENCES.filter((sentence) => plain(text).includes(sentence)).map((sentence) => ({ line, sentence })));
}

// No module is an exception (RV-G2-A2): sign-in.ts's refusal for the start's protection, which once
// wrote out the stop's first step and left out the administrator's, now takes its whole text from
// here (PROTECTION_ADVICE.signInOff), and the scan holds it like every other module.
describe("where the advice is written (RV-P-3)", () => {
  it("finds a sentence of it written out in a string, a template or JSX, and none in a comment", () => {
    expect(ADVICE_SENTENCES.length).toBeGreaterThan(40);
    const [first, second] = DEVICE_ADVICE.paragraphs;
    const source = [
      `export const NOTICE = ${JSON.stringify(first)};`,
      `export const Line = () => <p>${PROTECTION_ADVICE.changed("off")}</p>;`,
      `export const LOADING = \`\${"x"} ${PROTECTION_ADVICE.loading}\`;`,
      `// ${second}`,
    ].join("\n");
    expect(new Set(copiesIn(source).map(({ line }) => line))).toEqual(new Set([1, 2, 3]));
  });

  it("is this module alone: no other module of the page writes one of its sentences out, so no screen can drift from it or from INSTALL.md", () => {
    const modules = pageModules();
    // The screens that draw the advice are among the modules read.
    expect(modules).toEqual(expect.arrayContaining(["platform/session-screens.ts", "platform/start-screen.tsx", "platform/protection-line.tsx", "platform/protection-state.ts"]));
    // The sign-in's form is read too: its refusals are the page's texts (RV-G2-A2).
    expect(modules).toContain("platform/sign-in.ts");
    const copies = modules.flatMap((path) => copiesIn(readFileSync(new URL(path, SRC), "utf8")).map(({ line, sentence }) => `${path}, line ${line}: ${sentence}`));
    expect(copies).toEqual([]);
  });
});
