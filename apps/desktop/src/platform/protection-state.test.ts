import { afterEach, describe, expect, it } from "vitest";
import { PROTECTION_ADVICE, PROTECTION_REASONS, type ProtectionReason } from "./device-advice";
import {
  closeProtectionPanel,
  noteProtection,
  openPanelIfRemoved,
  openProtectionPanel,
  panelText,
  protectionNow,
  resetProtection,
  residualLines,
  setProtection,
  setProtectionReader,
  subscribeProtection,
  type PanelFlag,
} from "./protection-state";
import { readProtection, type ProtectionRead } from "./start-status";

/*
  8u (PLAN-phase8; encryption-gate.md §5.2-5.5): what the page knows of this PC's protection while
  the app is open, for the account menu's line, its panel and the line under the page header
  (protection-line.tsx). The start sets it from its status reads; the session's watch updates it
  from every status it reads; the panel reads it again when it opens, for its own text alone.
*/

const read = (fields: Partial<ProtectionRead> = {}): ProtectionRead => ({ mode: "memory", reason: "off", drive: null, removed: false, changed: null, residual: [], ...fields });

/** A flag for the panel's one opening by itself, kept in a variable as the session storage keeps it. */
function flag(): PanelFlag & { set: boolean } {
  const kept = { set: false, opened: () => kept.set, open: () => void (kept.set = true) };
  return kept;
}

afterEach(() => resetProtection());

describe("the status's protection, as the page reads it (readProtection)", () => {
  it("reads the mode, the reason, the drive, removed, a Disk process's change and the residual places", () => {
    expect(readProtection({ state: "live", copy: "memory", reason: "decrypting", drive: "D", removed: true, residual: [] })).toEqual({
      mode: "memory",
      reason: "decrypting",
      drive: "D",
      removed: true,
      changed: null,
      residual: [],
    });
    expect(readProtection({ state: "live", copy: "disk", reason: "suspended", drive: null, changed: true, residual: [{ kind: "pagingFile", drive: "E" }] })).toEqual({
      mode: "disk",
      reason: "suspended",
      drive: null,
      removed: false,
      changed: "suspended",
      residual: [{ kind: "pagingFile", drive: "E" }],
    });
  });

  it("keeps each reason native names; a reason it does not know is unknown; none, or not a string, is none", () => {
    for (const reason of PROTECTION_REASONS) expect(readProtection({ state: "none", reason }).reason).toBe(reason);
    expect(readProtection({ state: "none", reason: "quantum" }).reason).toBe("unknown");
    for (const reason of [undefined, null, 3, {}]) expect(readProtection({ state: "none", reason }).reason, String(reason)).toBeNull();
  });

  it("never reads a block's reason as the drive's: blocked's reason names the block (8o, 8ab)", () => {
    expect(readProtection({ state: "blocked", reason: "protection", copy: "memory" }).reason).toBeNull();
    expect(readProtection({ state: "blocked", reason: "dataFolder", copy: "disk" }).reason).toBeNull();
  });

  it("reads removed and changed as true only when they are; a change only in a Disk process, by its reason's line", () => {
    expect(readProtection({ state: "live", removed: "yes" }).removed).toBe(false);
    expect(readProtection({ state: "live", copy: "disk", changed: true, reason: "off" }).changed).toBe("notConfirmed");
    expect(readProtection({ state: "live", copy: "disk", changed: true }).changed).toBe("notConfirmed");
    expect(readProtection({ state: "live", copy: "memory", changed: true, reason: "suspended" }).changed).toBeNull();
    expect(readProtection({ state: "live", copy: "disk", changed: "true", reason: "suspended" }).changed).toBeNull();
  });

  it("keeps only the residual places of a known kind, with a drive letter or none", () => {
    expect(
      readProtection({
        state: "live",
        copy: "disk",
        residual: [{ kind: "hibernation", drive: "C" }, { kind: "crashDump", drive: null }, { kind: "swapfile", drive: "D" }, { kind: "pagingFile", drive: 4 }, "pagingFile", null],
      }).residual,
    ).toEqual([
      { kind: "hibernation", drive: "C" },
      { kind: "crashDump", drive: null },
    ]);
    expect(readProtection({ state: "live", residual: "pagingFile" }).residual).toEqual([]);
  });

  it("reads anything but an object as Memory with nothing known", () => {
    expect(readProtection("live")).toEqual({ mode: "memory", reason: null, drive: null, removed: false, changed: null, residual: [] });
  });
});

describe("the page's protection while the app is open", () => {
  it("is none until the start sets it; the start's first reading fixes the mode and what this start removed", () => {
    expect(protectionNow()).toBeNull();
    setProtection(read({ reason: "off", drive: "D", removed: true }));
    expect(protectionNow()).toMatchObject({ mode: "memory", reason: "off", drive: "D", removed: true, removedReason: "off", removedDrive: "D", changed: null, panel: { open: false, read: null } });
    // The check's reading, or a later one: the mode and the removal stay the start's (K17: the mode never changes within a process).
    setProtection(read({ mode: "disk", reason: "unknown", drive: "E", removed: false }));
    expect(protectionNow()).toMatchObject({ mode: "memory", reason: "unknown", drive: "E", removed: true, removedReason: "off", removedDrive: "D" });
  });

  it("keeps a change mid-session once one is read, with the latest reason's line; a status that is no object changes nothing", () => {
    setProtection(read({ mode: "disk", reason: null }));
    const seen: number[] = [];
    const unsubscribe = subscribeProtection(() => seen.push(1));
    noteProtection({ state: "live", copy: "disk", changed: true, reason: "suspended" });
    expect(protectionNow()?.changed).toBe("suspended");
    noteProtection({ state: "live", copy: "disk", changed: false, reason: null });
    expect(protectionNow()?.changed).toBe("suspended");
    noteProtection({ state: "live", copy: "disk", changed: true, reason: "off" });
    expect(protectionNow()?.changed).toBe("notConfirmed");
    noteProtection("not a status");
    noteProtection(null);
    expect(protectionNow()?.changed).toBe("notConfirmed");
    expect(seen.length).toBe(3);
    unsubscribe();
  });

  it("notes nothing before the start has set it", () => {
    noteProtection({ state: "live", copy: "disk", changed: true, reason: "suspended" });
    expect(protectionNow()).toBeNull();
  });
});

describe("the panel", () => {
  it("opens, reads the protection again for its own text, and closes; the line and the rest keep the start's", async () => {
    setProtection(read({ reason: "off", drive: null }));
    let answer: unknown = { state: "live", copy: "memory", reason: "converting", drive: "D" };
    setProtectionReader(async () => answer);
    openProtectionPanel();
    expect(protectionNow()?.panel).toEqual({ open: true, read: null });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(protectionNow()?.panel).toEqual({ open: true, read: { reason: "converting", drive: "D" } });
    expect(protectionNow()).toMatchObject({ reason: "off", drive: null });
    closeProtectionPanel();
    expect(protectionNow()?.panel).toEqual({ open: false, read: null });
    // A read that fails leaves the panel on what the page last read.
    answer = Promise.reject(new Error("no answer"));
    setProtectionReader(async () => answer);
    openProtectionPanel();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(protectionNow()?.panel).toEqual({ open: true, read: null });
  });

  it("drops a read that comes back after the panel closed", async () => {
    setProtection(read({ reason: "off" }));
    let release: (value: unknown) => void = () => {};
    setProtectionReader(() => new Promise((resolve) => (release = resolve)));
    openProtectionPanel();
    closeProtectionPanel();
    release({ state: "live", reason: "locked" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(protectionNow()?.panel).toEqual({ open: false, read: null });
  });

  it.each(PROTECTION_REASONS)("says §5.2's text with the steps for %s and the status's drive", (reason) => {
    setProtection(read({ reason, drive: "D" }));
    const text = panelText(protectionNow()!);
    expect(text).toEqual({
      title: PROTECTION_ADVICE.panel.title,
      paragraph: PROTECTION_ADVICE.panel.paragraph,
      removed: null,
      stepsHeading: PROTECTION_ADVICE.panel.stepsHeading,
      steps: PROTECTION_ADVICE.panel.steps(reason, "D"),
      closing: PROTECTION_ADVICE.panel.closing,
      afterUse: PROTECTION_ADVICE.panel.afterUse(reason, "D"),
      reason,
    });
  });

  it("says the confirmed closing, and no steps, once the panel's own reading confirms the drive", async () => {
    setProtection(read({ reason: "converting" }));
    setProtectionReader(async () => ({ state: "live", copy: "memory", reason: null }));
    openProtectionPanel();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(panelText(protectionNow()!)).toMatchObject({ stepsHeading: null, steps: null, closing: PROTECTION_ADVICE.panel.confirmed, reason: null });
  });

  it.each(PROTECTION_REASONS)("after a start that removed the copy (%s), adds that reason's removed text, with the start's drive", (reason) => {
    setProtection(read({ reason, drive: "E", removed: true }));
    expect(panelText(protectionNow()!).removed).toBe(PROTECTION_ADVICE.removed(reason, "E"));
  });

  it("after the closing, what the app's run may have left in the drive's free space: for the reason the panel reads, on the start's drive once confirmed (RV-X-A2)", async () => {
    setProtection(read({ reason: "off", drive: "D" }));
    expect(panelText(protectionNow()!).afterUse).toBe(PROTECTION_ADVICE.panel.afterUse("off", "D"));
    // A reading with a reason names its drive: none is the drive Windows is on, not the start's.
    setProtectionReader(async () => ({ state: "live", copy: "memory", reason: "unknown" }));
    openProtectionPanel();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(panelText(protectionNow()!).afterUse).toBe(PROTECTION_ADVICE.panel.afterUse("unknown", null));
    closeProtectionPanel();
    // Confirmed: the reading names no drive, and the app's data is where the start found it.
    setProtectionReader(async () => ({ state: "live", copy: "memory", reason: null }));
    openProtectionPanel();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(panelText(protectionNow()!)).toMatchObject({ reason: null, afterUse: PROTECTION_ADVICE.panel.afterUse(null, "D") });
  });

  it.each(PROTECTION_REASONS)("after a start that removed the copy (%s), gives the free-space wipe once: in the removed text when it has it, else after the closing (RV-X-A2)", (reason) => {
    setProtection(read({ reason, drive: "E", removed: true }));
    const text = panelText(protectionNow()!);
    expect(text.afterUse).toBe(PROTECTION_ADVICE.removedWipes(reason) ? null : PROTECTION_ADVICE.panel.afterUse(reason, "E"));
    expect([text.removed, text.afterUse].join(" ").split("`manage-bde -w E:`")).toHaveLength(2);
  });
});

describe("the panel's one opening by itself (§5.3)", () => {
  const opens = (reason: ProtectionReason) => PROTECTION_ADVICE.removedOpensPanel(reason);

  it.each(PROTECTION_REASONS)("after a Memory start that removed the copy for %s: opens by itself only for off and decrypting, once", (reason) => {
    setProtection(read({ reason, removed: true }));
    const once = flag();
    expect(openPanelIfRemoved(once)).toBe(opens(reason));
    expect(protectionNow()?.panel.open).toBe(opens(reason));
    expect(once.set).toBe(opens(reason));
    closeProtectionPanel();
    // The same process's next document (a reload, the sign-in's new document): not again.
    expect(openPanelIfRemoved(once)).toBe(false);
    expect(protectionNow()?.panel.open).toBe(false);
  });

  it("is only for off and decrypting", () => {
    expect(PROTECTION_REASONS.filter(opens)).toEqual(["off", "decrypting"]);
  });

  it("does not open without a removal, in a Disk start, or before the start set anything", () => {
    expect(openPanelIfRemoved(flag())).toBe(false);
    setProtection(read({ reason: "off", removed: false }));
    expect(openPanelIfRemoved(flag())).toBe(false);
    resetProtection();
    setProtection(read({ mode: "disk", reason: "off", removed: true }));
    expect(openPanelIfRemoved(flag())).toBe(false);
  });

  it("opens all the same when the flag cannot be kept: the panel says more, never less", () => {
    setProtection(read({ reason: "decrypting", removed: true }));
    const broken: PanelFlag = {
      opened: () => {
        throw new Error("no storage");
      },
      open: () => {
        throw new Error("no storage");
      },
    };
    expect(openPanelIfRemoved(broken)).toBe(true);
  });
});

describe("the residual lines (§5.5)", () => {
  it("in Disk mode, one line for each place that names a drive", () => {
    const residual = [
      { kind: "pagingFile" as const, drive: "D" },
      { kind: "hibernation" as const, drive: null },
      { kind: "crashDump" as const, drive: "e" },
    ];
    expect(residualLines({ mode: "disk", residual })).toEqual([
      { kind: "pagingFile", text: PROTECTION_ADVICE.residual("pagingFile", "D") },
      { kind: "crashDump", text: PROTECTION_ADVICE.residual("crashDump", "e") },
    ]);
    expect(residualLines({ mode: "memory", residual })).toEqual([]);
    expect(residualLines({ mode: "disk", residual: [{ kind: "pagingFile", drive: "DD" }] })).toEqual([]);
  });
});

describe("a start that item 6 sent to Memory (RV-E-B2)", () => {
  /*
    The status the shell gives now (src-tauri/tests/commands.rs, a_start_item_6_sends_to_memory_says_why):
    the first reading confirmed items 1 to 5, and the chosen folder, resolved again before the
    builder, lies on D:, whose protection is off. Until RV-E-B2 its reason and drive were null:
    the panel said the drive was now confirmed encrypted, its removed text fell back to unknown on
    the drive Windows is on, and it did not open by itself.
  */
  const status = { state: "live", copy: "memory", reason: "off", drive: "D", changed: false, removed: true, residual: [{ kind: "pagingFile", drive: "E" }] };

  it("gives off's steps for D:, off's removed text naming D:, and the panel opens by itself", () => {
    setProtection(readProtection(status));
    const text = panelText(protectionNow()!);
    expect(text).toMatchObject({
      reason: "off",
      stepsHeading: PROTECTION_ADVICE.panel.stepsHeading,
      steps: PROTECTION_ADVICE.panel.steps("off", "D"),
      closing: PROTECTION_ADVICE.panel.closing,
      removed: PROTECTION_ADVICE.removed("off", "D"),
    });
    expect(text.removed).toContain("`manage-bde -w D:`");
    const once = flag();
    expect(openPanelIfRemoved(once)).toBe(true);
    expect(protectionNow()?.panel.open).toBe(true);
  });
});
