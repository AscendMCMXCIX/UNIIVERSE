import { useSyncExternalStore } from "react";
import type { CopyMode } from "./copy-store";
import { PROTECTION_ADVICE, type ProtectionReason, type ResidualKind } from "./device-advice";
import { readProtection, type ProtectionChange, type ProtectionRead, type ResidualRead } from "./start-status";

/*
  What the page knows of this PC's protection while the app is open (8u; encryption-gate.md
  §5.2-5.5), for the account menu's line and its panel and the line under the page header
  (protection-line.tsx):
    - the start sets it from its first status read, which fixes the copy's mode (it never changes
      within a process: K17) and what this start removed (§5.3); the check's read and every status
      the session's watch reads (session-watch.ts) update the rest: the reason, the drive, the
      residual places and a Disk process's change mid-session (§5.4), which stays once read, as it
      stays in native until the app restarts;
    - the panel reads the status again when it opens, for its own text alone (8u): its steps and its
      closing follow that reading, everything else stays the start's;
    - after a Memory start that removed a copy for `off` or `decrypting`, the panel opens by itself
      once in the process: a session flag (PanelFlag) keeps a reload, or the sign-in's new document,
      from opening it again. A flag that cannot be kept opens it all the same: the panel then says
      more, never less.
  Nothing here can dismiss the line or turn the protection off: the panel only closes.
*/

/** The panel: open or not, and what its own reading gave (null until it answers, or when it failed). */
export interface PanelState {
  open: boolean;
  read: { reason: ProtectionReason | null; drive: string | null } | null;
}

export interface ProtectionView {
  /** Where the copy is kept, as the start read it (K17). */
  mode: CopyMode;
  /** The latest reading's reason (null: confirmed, or none given) and drive. */
  reason: ProtectionReason | null;
  drive: string | null;
  /** This start removed a copy from the drive (§5.3), with the reason and the drive the start read. */
  removed: boolean;
  removedReason: ProtectionReason | null;
  removedDrive: string | null;
  /** A change mid-session, by the latest reason's line; null while nothing changed. */
  changed: ProtectionChange | null;
  /** The residual places that are not confirmed (§5.5). */
  residual: readonly ResidualRead[];
  panel: PanelState;
}

let current: ProtectionView | null = null;
const listeners = new Set<() => void>();
/** How the panel reads the status again (start.ts gives native's status, without the server). */
let reader: (() => Promise<unknown>) | null = null;
/** Each opening's number: a reading that answers after the panel closed, or opened again, is dropped. */
let opening = 0;

function update(next: ProtectionView | null): void {
  current = next;
  for (const listener of [...listeners]) listener();
}

/** The start's reading, then the check's: the first fixes the mode and what this start removed. */
export function setProtection(read: ProtectionRead): void {
  if (!current) {
    update({
      mode: read.mode,
      reason: read.reason,
      drive: read.drive,
      removed: read.removed,
      removedReason: read.reason,
      removedDrive: read.drive,
      changed: read.changed,
      residual: read.residual,
      panel: { open: false, read: null },
    });
    return;
  }
  update({ ...current, reason: read.reason, drive: read.drive, residual: read.residual, changed: read.changed ?? current.changed });
}

/** A status read while the app is open (the session's watch): ignored unless it is an object, and before the start set anything. */
export function noteProtection(raw: unknown): void {
  if (!current || typeof raw !== "object" || raw === null || Array.isArray(raw)) return;
  setProtection(readProtection(raw));
}

/** How the panel reads the status again when it opens. */
export function setProtectionReader(read: (() => Promise<unknown>) | null): void {
  reader = read;
}

/** Opens the panel, which reads the status again for its own text. */
export function openProtectionPanel(): void {
  if (!current) return;
  const mine = ++opening;
  update({ ...current, panel: { open: true, read: null } });
  const read = reader;
  if (!read) return;
  void (async () => {
    let raw: unknown;
    try {
      raw = await read();
    } catch {
      // No reading: the panel says what the page read last.
      return;
    }
    if (mine !== opening || !current?.panel.open || typeof raw !== "object" || raw === null) return;
    const fresh = readProtection(raw);
    update({ ...current, panel: { open: true, read: { reason: fresh.reason, drive: fresh.drive } } });
  })();
}

export function closeProtectionPanel(): void {
  if (!current) return;
  opening += 1;
  update({ ...current, panel: { open: false, read: null } });
}

/** Where the panel's one opening by itself is kept for the process: the web view's session storage, by default. */
export interface PanelFlag {
  opened(): boolean;
  open(): void;
}

const PANEL_FLAG_KEY = "uniiverse:protection-panel";

/** The session storage's flag: it lasts while this process's web view does, across its documents. */
export function sessionPanelFlag(): PanelFlag {
  return {
    opened: () => sessionStorage.getItem(PANEL_FLAG_KEY) === "opened",
    open: () => sessionStorage.setItem(PANEL_FLAG_KEY, "opened"),
  };
}

/**
 * After a Memory start that removed a copy for `off` or `decrypting` (§5.3): opens the panel, once in
 * the process. Whether it opened it.
 */
export function openPanelIfRemoved(flag: PanelFlag = sessionPanelFlag()): boolean {
  const view = current;
  if (!view || view.mode !== "memory" || !view.removed || view.removedReason === null || !PROTECTION_ADVICE.removedOpensPanel(view.removedReason)) return false;
  let opened = false;
  try {
    opened = flag.opened();
  } catch {
    // No flag to read: open it.
  }
  if (opened) return false;
  try {
    flag.open();
  } catch {
    // Not kept: a later document of this process opens it again.
  }
  openProtectionPanel();
  return true;
}

/** The panel's text (§5.2, §5.3): its own reading's reason and drive when it has one, else the page's latest. */
export interface PanelText {
  title: string;
  paragraph: string;
  /** After a start that removed the copy: the start's reason's text. */
  removed: string | null;
  /** The steps for the reason, under their heading; none once the drive is confirmed. */
  stepsHeading: string | null;
  steps: string | null;
  closing: string;
  /** After the closing: what the app's run may have left in the drive's free space (RV-X-A2); none when the removed text gives it. */
  afterUse: string | null;
  /** The reason the text is for; null when confirmed. */
  reason: ProtectionReason | null;
}

export function panelText(view: ProtectionView): PanelText {
  const { reason, drive } = view.panel.read ?? { reason: view.reason, drive: view.drive };
  return {
    title: PROTECTION_ADVICE.panel.title,
    paragraph: PROTECTION_ADVICE.panel.paragraph,
    removed: view.removed ? PROTECTION_ADVICE.removed(view.removedReason ?? "unknown", view.removedDrive) : null,
    stepsHeading: reason ? PROTECTION_ADVICE.panel.stepsHeading : null,
    steps: reason ? PROTECTION_ADVICE.panel.steps(reason, drive) : null,
    closing: reason ? PROTECTION_ADVICE.panel.closing : PROTECTION_ADVICE.panel.confirmed,
    // A confirmed reading names no drive: the app's data is on the drive the start read.
    afterUse: view.removed && PROTECTION_ADVICE.removedWipes(view.removedReason ?? "unknown") ? null : PROTECTION_ADVICE.panel.afterUse(reason, reason ? drive : view.removedDrive),
    reason,
  };
}

/** In Disk mode, a line for each residual place that names a drive (§5.5): on the notice and in the account menu. */
export function residualLines(view: { mode: CopyMode; residual: readonly ResidualRead[] }): Array<{ kind: ResidualKind; text: string }> {
  if (view.mode !== "disk") return [];
  return view.residual.flatMap(({ kind, drive }) => {
    const text = PROTECTION_ADVICE.residual(kind, drive);
    return text === null ? [] : [{ kind, text }];
  });
}

export function subscribeProtection(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** What the page knows now; null before the start set it. */
export function protectionNow(): ProtectionView | null {
  return current;
}

/** The protection, for a component: it renders again as it changes. */
export function useProtection(): ProtectionView | null {
  return useSyncExternalStore(subscribeProtection, protectionNow, protectionNow);
}

/** Forgets everything: for tests. */
export function resetProtection(): void {
  current = null;
  reader = null;
  opening += 1;
  listeners.clear();
}
