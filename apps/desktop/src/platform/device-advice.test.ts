import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CERTIFICATION_NOTES } from "@/lib/certification-notes";
import { textLiterals } from "../../build/source-scan.ts";
import { DEVICE_ADVICE, PROTECTION_ADVICE, PROTECTION_REASONS, RESIDUAL_KINDS, type ProtectionReason } from "./device-advice";
import { ACTION_LABELS, sessionScreen } from "./session-screens";

/*
  The advice about the data the app keeps on this PC (device-advice.ts; PLAN-phase8 8r,
  encryption-gate.md §5): the install instructions carry the same text as the app, but for the one
  firmware sentence the app does not show (§5.7); the notes for certification say what each kind of
  start shows of it (RV-X-B1); every reason has its steps, its removed text and its mid-session text;
  and no text names the product, or tells the member to do what §5.6 rules out.
*/

const INSTALL = readFileSync(new URL("../../../../docs/2.0/INSTALL.md", import.meta.url), "utf8");
const TAURI_CONFIG = JSON.parse(readFileSync(new URL("../../src-tauri/tauri.conf.json", import.meta.url), "utf8")) as { productName: string };

/** The sentence only the install instructions add to the off steps: firmware settings are not changed from an in-app panel (§5.7). */
const FIRMWARE = "If **System Information** shows **BIOS Mode: UEFI**, device encryption may appear only once the TPM and Secure Boot are turned on in the PC's firmware settings.";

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

/** The off steps as the install instructions give them: the firmware sentence before the last resort. */
function withFirmware(steps: string): string {
  const lastResort = " If neither is there,";
  expect(steps.split(lastResort)).toHaveLength(2);
  return steps.replace(lastResort, ` ${FIRMWARE}${lastResort}`);
}

/**
 * The section as the install instructions write the module's text (§5.7): "Before you install",
 * with every reason's steps for the drive Windows is on; then "What the app keeps", the notice.
 */
function expectedSection(): string {
  const steps = PROTECTION_REASONS.map((reason) => {
    const text = PROTECTION_ADVICE.panel.steps(reason, null);
    return `- ${reason === "off" ? withFirmware(text) : text}`;
  });
  return [
    "## Before you install",
    `**${PROTECTION_ADVICE.panel.stepsHeading}**`,
    steps.join("\n"),
    PROTECTION_ADVICE.panel.closing,
    "## What the app keeps",
    `### ${DEVICE_ADVICE.title}`,
    ...DEVICE_ADVICE.paragraphs,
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
    DEVICE_ADVICE.title,
    ...DEVICE_ADVICE.paragraphs,
  ];
  for (const reason of PROTECTION_REASONS) {
    texts.push(PROTECTION_ADVICE.changed(reason));
    for (const drive of DRIVES) texts.push(PROTECTION_ADVICE.panel.steps(reason, drive), PROTECTION_ADVICE.removed(reason, drive));
  }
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

  it("differ from the app only by the firmware sentence, which no screen shows", () => {
    expect(section.split(FIRMWARE)).toHaveLength(2);
    for (const text of appTexts()) {
      expect(text).not.toContain("BIOS Mode");
      expect(text).not.toContain("firmware");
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

  it("removed: the free-space advice, and the panel opening by itself, only after encryption was turned off (§5.3)", () => {
    const turnedOff: ProtectionReason[] = ["off", "decrypting"];
    for (const reason of PROTECTION_REASONS) {
      const off = turnedOff.includes(reason);
      expect(PROTECTION_ADVICE.removedOpensPanel(reason), reason).toBe(off);
      expect(PROTECTION_ADVICE.removed(reason, null), reason).toBe(
        off
          ? "The app removed its data from this drive, because the drive is no longer confirmed encrypted. Once encryption is back on, an administrator can choose to encrypt the entire drive, or wipe its free space (`manage-bde -w C:`, in a command prompt run as administrator), so that nothing deleted can be read back."
          : "The app removed its copy from this drive because it could not confirm the drive's encryption when it started. Nothing else is needed: once the drive is confirmed encrypted, the app keeps a copy again from its next start.",
      );
      if (off) expect(PROTECTION_ADVICE.removed(reason, "D")).toContain("(`manage-bde -w D:`,");
    }
  });

  it("changed: a paused drive's own text, and one text for every other reason (§5.4)", () => {
    for (const reason of PROTECTION_REASONS) {
      expect(PROTECTION_ADVICE.changed(reason), reason).toBe(
        reason === "suspended"
          ? "Windows has paused this drive's encryption, usually to finish an update. Restart the PC when you can, and the app keeps its copy. To go on now, close and reopen the app: it then keeps the data in memory only until the restart."
          : "This PC's drive is no longer confirmed encrypted, so the app has stopped saving team data to it. Close and reopen the app: it will then keep the data in memory only.",
      );
    }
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
      for (const kind of RESIDUAL_KINDS) expect(PROTECTION_ADVICE.residual(kind, odd), JSON.stringify(odd)).toBeNull();
    }
  });
});

describe("the other texts, as encryption-gate.md §5 words them", () => {
  it("the Memory start's line, the account menu's line and its panel (§5.1, §5.2)", () => {
    expect(PROTECTION_ADVICE.loading).toBe("Loading your team's data into memory. This PC's drive is not confirmed encrypted, so the app keeps none of it on the drive, and starts more slowly.");
    expect(PROTECTION_ADVICE.line).toBe("Kept in memory only: this PC's drive is not confirmed encrypted.");
    expect(PROTECTION_ADVICE.panel.title).toBe("Your team's data is kept in memory only");
    expect(PROTECTION_ADVICE.panel.paragraph).toBe(
      "The app could not confirm that this PC's drive is encrypted, so it keeps none of your team's data on the drive. It loads the data again each time it starts, which is slower. Windows itself may still save parts of the app's memory on the drive, in its paging file, hibernation file or crash dumps. The app cannot prevent that.",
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

  it("the stop for a start whose protection could not be set up (§5.7)", () => {
    expect(PROTECTION_ADVICE.stop).toBe(
      "The app cannot start safely on this PC: its web view could not be set up to keep your team's data off the drive. Make sure Windows is up to date, then reopen the app. If this happens again, an administrator of this PC can check its policies for Microsoft Edge WebView2.",
    );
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

/**
 * A sentence of the advice another module writes out, with its reason. sign-in.ts's `protection`
 * message (8ab) is the sign-in form's own refusal, which no design text words: it repeats the stop's
 * advice to update Windows (encryption-gate.md §5.7). The screens' copies were RV-P-3's; this one is
 * the sign-in's, outside it.
 */
const WRITTEN_ELSEWHERE: ReadonlyArray<{ path: string; sentence: string }> = [{ path: "platform/sign-in.ts", sentence: "Make sure Windows is up to date, then reopen the app." }];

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
    const copies = modules.flatMap((path) =>
      copiesIn(readFileSync(new URL(path, SRC), "utf8"))
        .filter(({ sentence }) => !WRITTEN_ELSEWHERE.some((allowed) => allowed.path === path && allowed.sentence === sentence))
        .map(({ line, sentence }) => `${path}, line ${line}: ${sentence}`),
    );
    expect(copies).toEqual([]);
    // An exception stays only while its module still writes the sentence out.
    for (const allowed of WRITTEN_ELSEWHERE) {
      expect(
        copiesIn(readFileSync(new URL(allowed.path, SRC), "utf8")).map(({ sentence }) => sentence),
        `${allowed.path} no longer writes it out: drop it from WRITTEN_ELSEWHERE`,
      ).toContain(allowed.sentence);
    }
  });
});
