/*
  What the start screen and the copy's notices say (start-screen.tsx draws them), kept apart from
  React so each rule is tested as it is:
    - the stage line, shown once the start has taken 1.5 s, and the notice at 15 s;
    - the stop screens, one per StopReason (copy-lifecycle.ts): a title, a body and the actions it
      offers. Repair is never offered where it cannot help: a busy copy (another window holds it, so
      it cannot be deleted), a full disk (a new copy could not be made), an unsupported web view and
      a broken build (this build cannot make one). The full disk's and the broken build's bodies
      follow what the start did with the copy (CopyStop.copy): only a copy it kept "has not been
      changed";
    - the reason shown on the device, in ADR 0013's words ("The local database could not be opened:
      <reason>"), and the details "Copy details" copies: an allowlist of keys and of the values'
      shapes, never the message, a hint, a row, the account or the copy's id, since a reason can
      echo a value (22P02 does). Nothing is sent anywhere;
    - after a rebuild, the toast; while the app runs, the dialogs for damage and a crash, and the
      toast for a full disk, with the recovery log marked for damage before anything is shown.
*/
import { COPY_PG_MAJOR } from "./copy-files";
import type { CopyFailure, RebuildKind, StartStage, StopCopy, StopReason } from "./copy-lifecycle";
import type { DbRuntime } from "./db-messages";
import type { RecoveryLogStore } from "./recovery-log";

/** How long a start runs before its line shows (ms): until then index.html's first frame stays (K6). */
export const START_SCREEN_DELAY_MS = 1500;
/** When the line adds that the start is taking longer than usual (ms from the start). */
export const SLOW_NOTICE_MS = 15_000;
/** How long the toast after a rebuild stays (ms). */
export const REPLACED_TOAST_MS = 10_000;
/** The PGlite the copy runs on (the pinned version: package.json); start-screen-model.test.ts holds it equal to the installed one. */
export const PGLITE_VERSION = "0.6.1";

/** The start of every reason shown: ADR 0013's report, which the copy's recovery starts from. */
export const OPENING = "The local database could not be opened: ";

const REBUILT: Record<RebuildKind, string> = {
  damaged: "It was damaged.",
  incompatible: "It was made by a different version of UNIIVERSE.",
  "cannot-upgrade": "It couldn't be updated for this version.",
  member: "You chose Repair.",
};

/** The sentence that says why the copy was replaced: on the stage line while it is, and in the toast after. */
export const replacedSentence = (kind: RebuildKind): string => REBUILT[kind];

/** The stage line: what the start is doing, and, while it replaces the copy, why. */
export function stageLine(stage: StartStage): { line: string; sentence?: string } {
  if (typeof stage === "object") return { line: "Replacing your local copy…", sentence: replacedSentence(stage.replacing) };
  if (stage === "creating") return { line: "Setting up your local copy…" };
  if (stage === "updating") return { line: "Updating your local copy for this version…" };
  return { line: "Opening your local copy…" };
}

/** The stage to show next. A replacement keeps its line while its new copy is made: "Setting up" would hide why. */
export function nextStage(current: StartStage, incoming: StartStage): StartStage {
  return typeof current === "object" && incoming === "creating" ? current : incoming;
}

export const SLOW_NOTICE = "This is taking longer than usual. UNIIVERSE is still working.";

export type StopAction = "retry" | "repair";

export interface StopScreen {
  title: string;
  body?: string;
  /** In order: the first is focused. */
  actions: readonly StopAction[];
}

const SCREENS: Record<StopReason, StopScreen> = {
  busy: { title: "Your local copy is in use", body: "Another UNIIVERSE window may still be open or closing. Close it, then try again.", actions: ["retry"] },
  // Its body says what became of the copy: ABOUT_THE_COPY.
  "storage-full": { title: "There isn't enough free disk space", actions: ["retry"] },
  resources: { title: "UNIIVERSE ran out of memory", body: "Close some other programs, then try again.", actions: ["retry"] },
  unsupported: { title: "UNIIVERSE needs a newer Microsoft Edge WebView2", body: "Update Windows, then start UNIIVERSE again.", actions: [] },
  "storage-unavailable": { title: "UNIIVERSE couldn't read your local copy", body: "Something on this computer is blocking its files.", actions: ["retry", "repair"] },
  stuck: { title: "Opening your local copy is taking too long", body: "UNIIVERSE stopped waiting for it. Try again, or choose Repair to replace it.", actions: ["retry", "repair"] },
  // Its body says what became of the copy: ABOUT_THE_COPY.
  "app-broken": { title: "UNIIVERSE couldn't prepare your local copy", actions: ["retry"] },
  // The limit counts every replacement of the last 24 hours, the member's Repairs included
  // (recovery-log.ts): what it says must hold after two Repairs and no damage, and after three
  // replacements, so it blames neither damage nor the disk, and gives no count (M1-LC-2).
  limit: { title: "Your local copy needs to be replaced again", body: "It has been replaced more than once in the last 24 hours, so UNIIVERSE won't replace it on its own yet. Try again later, or choose Repair to replace it now.", actions: ["retry", "repair"] },
  unknown: { title: "UNIIVERSE couldn't open your local copy", body: "Try again, or choose Repair to replace it.", actions: ["retry", "repair"] },
  // The start shows its session screen instead (session-screens.ts, foreignCopy), with Sign out on
  // this PC; this one stands for it where a stop screen is asked for by reason.
  foreign: { title: "The data on this PC is from another sign-in", body: "Sign out on this PC, then sign in again.", actions: [] },
};

/**
 * The bodies of the two screens that speak of the copy, a full disk and a broken build, by what the
 * start did with it (CopyStop.copy). Only a copy the start kept "has not been changed": both stops
 * also come after a rebuild or an unfinished copy's removal deleted it, and on a first start, when
 * there was none (7O-UNCHANGED).
 */
const ABOUT_THE_COPY: Partial<Record<StopReason, Record<StopCopy, string>>> = {
  "storage-full": {
    kept: "Free up some space, then try again. Your local copy has not been changed.",
    removed: "Free up some space, then try again. UNIIVERSE will set up your local copy again.",
    none: "UNIIVERSE needs space to set up your local copy. Free up some space, then try again.",
  },
  "app-broken": {
    kept: "Your local copy has not been changed. Install the latest version of UNIIVERSE.",
    removed: "Install the latest version of UNIIVERSE. It will set up your local copy again.",
    none: "Install the latest version of UNIIVERSE. It will set up your local copy.",
  },
};

/** The stop screen for a reason: its title, its body (for some reasons, by what the start did with the copy) and its actions. */
export function screenFor(reason: StopReason, copy: StopCopy): StopScreen {
  const body = ABOUT_THE_COPY[reason]?.[copy];
  return body === undefined ? SCREENS[reason] : { ...SCREENS[reason], body };
}

/** What a stop says when nothing was met: the window's own checks. */
const UNMET: Partial<Record<StopReason, string>> = {
  unsupported: "this web view has no private file system for it",
  limit: "it has already been replaced more than once in the last 24 hours",
  foreign: "it is sealed for another sign-in",
};

/** The reason shown on the device, in ADR 0013's words. */
export function reasonFor({ reason, failure }: { reason: StopReason; failure: CopyFailure | null }): string {
  const met = failure?.message ?? UNMET[reason] ?? "no reason was given";
  return met.startsWith(OPENING) ? met : OPENING + met;
}

/** The keys Copy details may hold, in the order it writes them, each with its label. */
export const DETAIL_KEYS = {
  app: "App version",
  pglite: "PGlite",
  pgMajor: "PostgreSQL",
  engine: "Engine",
  persisted: "Persistent storage",
  kind: "Stopped as",
  stage: "Stage",
  error: "Error",
  sqlstate: "SQLSTATE",
  routine: "Routine",
  migration: "Migration",
  sealAgeDays: "Copy age (days)",
  rebuilds24h: "Rebuilds in 24 hours",
  checkMs: "Opening check (ms)",
} as const;

export type DetailKey = keyof typeof DETAIL_KEYS;
export type CopyDetails = Partial<Record<DetailKey, string | number | boolean>>;

/** What the window knows besides the failure. */
export interface DetailsContext {
  app: string;
  userAgent: string;
  /** navigator.storage.persisted(), when it answered. */
  persisted?: boolean;
  /** When the copy on disk was sealed (its seal's createdAt), when there was one. */
  sealedAt?: string;
  now: number;
  /** Rebuilds in the last 24 hours (the recovery log). */
  rebuilds: number;
  /** How long the opening check took (ms), when it ran. */
  checkMs?: number;
}

/** A value kept only in a shape that cannot carry data: a name, a SQLSTATE, a C routine, a migration tag. */
const SHAPES = {
  error: /^[A-Za-z][A-Za-z0-9]{0,63}$/,
  sqlstate: /^[0-9A-Z]{5}$/,
  routine: /^[A-Za-z_][A-Za-z0-9_]{0,63}$/,
  migration: /^[A-Za-z0-9_-]{1,80}$/,
} as const;

const shaped = (key: keyof typeof SHAPES, value: string | undefined): string | undefined => (value !== undefined && SHAPES[key].test(value) ? value : undefined);

const DAY_MS = 24 * 60 * 60 * 1000;

/** The web view's engine and its major version, from the user agent: "Edge 131", "Chrome 131", "WebKit 605". */
export function engineOf(userAgent: string): string | undefined {
  const engines: Array<[string, RegExp]> = [
    ["Edge", /\bEdg\/(\d+)/],
    // HeadlessChrome/ too.
    ["Chrome", /Chrome\/(\d+)/],
    ["WebKit", /\bAppleWebKit\/(\d+)/],
  ];
  for (const [name, pattern] of engines) {
    const major = pattern.exec(userAgent)?.[1];
    if (major) return `${name} ${major}`;
  }
  return undefined;
}

/** Copy details: the allowlisted keys, each value kept only in its shape. */
export function detailsFor(kind: StopReason, failure: CopyFailure | null, context: DetailsContext): CopyDetails {
  const details: CopyDetails = { app: context.app, pglite: PGLITE_VERSION, pgMajor: COPY_PG_MAJOR };
  const engine = engineOf(context.userAgent);
  if (engine) details.engine = engine;
  if (context.persisted !== undefined) details.persisted = context.persisted;
  details.kind = kind;
  if (failure) {
    details.stage = failure.stage;
    const fields = { error: shaped("error", failure.name), sqlstate: shaped("sqlstate", failure.code), routine: shaped("routine", failure.routine), migration: shaped("migration", failure.tag) };
    for (const [key, value] of Object.entries(fields)) if (value !== undefined) details[key as keyof typeof fields] = value;
  }
  const sealed = context.sealedAt === undefined ? NaN : Date.parse(context.sealedAt);
  if (Number.isFinite(sealed) && context.now >= sealed) details.sealAgeDays = Math.floor((context.now - sealed) / DAY_MS);
  details.rebuilds24h = context.rebuilds;
  if (context.checkMs !== undefined && Number.isFinite(context.checkMs)) details.checkMs = Math.round(context.checkMs);
  return details;
}

/** The text Copy details writes: one line per key, in DETAIL_KEYS' order. */
export function detailsText(details: CopyDetails): string {
  const lines = ["UNIIVERSE start details"];
  for (const [key, label] of Object.entries(DETAIL_KEYS) as Array<[DetailKey, string]>) {
    const value = details[key];
    if (value !== undefined) lines.push(`${label}: ${typeof value === "boolean" ? (value ? "yes" : "no") : String(value)}`);
  }
  return lines.join("\n");
}

export const REPLACED_TITLE = "Your local copy was replaced";

export type RuntimeDialog = "damaged" | "crashed";

export const RUNTIME_DIALOGS: Record<RuntimeDialog, { title: string; body: string }> = {
  damaged: { title: "Your local copy needs to be replaced", body: "UNIIVERSE found damage in the copy of your team's data on this computer. Restart to replace it." },
  crashed: { title: "UNIIVERSE needs to restart", body: "It will check your local copy as it starts." },
};

export const DISK_FULL_TOAST = { title: "Your disk is nearly full", description: "Free up some space so UNIIVERSE can keep working." } as const;

/** What the copy's worker met while the app runs, as the notices show it: a dialog, and the disk-full toast once. */
export interface RuntimeNotices {
  receive(message: DbRuntime): void;
  subscribe(listener: () => void): () => void;
  /** The dialog to show: damage before a crash, since damage was marked for the next start. */
  dialog(): RuntimeDialog | null;
  /** Later: the dialog closes and the app goes on. */
  dismiss(): void;
  /** How many disk-full messages came: the toast shows once for each. */
  diskFull(): number;
}

export function runtimeNotices(): RuntimeNotices {
  let dialog: RuntimeDialog | null = null;
  let diskFull = 0;
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) listener();
  };
  return {
    receive(message) {
      if (message.kind === "disk-full") diskFull += 1;
      else if (message.kind === "damaged") dialog = "damaged";
      else if (dialog !== "damaged") dialog = "crashed";
      changed();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    dialog: () => dialog,
    dismiss() {
      dialog = null;
      changed();
    },
    diskFull: () => diskFull,
  };
}

/**
 * The runtime subscriber: damage marks the recovery log for this copy at once (the next start
 * rebuilds it, whatever the member chooses), then the notice is shown; a crash and a full disk only
 * show theirs. A message that comes before the start knows its copy waits for it. A copy in memory
 * has no id, and nothing is marked: the next start makes a new one anyway.
 */
export function copyRuntime(log: Pick<RecoveryLogStore, "markDamaged">, notices: Pick<RuntimeNotices, "receive">): { receive(message: DbRuntime): void; opened(copyId: string | null): void } {
  let copy: { copyId: string | null } | null = null;
  const waiting: DbRuntime[] = [];
  const handle = (message: DbRuntime, copyId: string | null) => {
    if (message.kind === "damaged" && copyId !== null) log.markDamaged(copyId, message.code);
    notices.receive(message);
  };
  return {
    receive(message) {
      if (copy) handle(message, copy.copyId);
      else waiting.push(message);
    },
    opened(copyId) {
      copy = { copyId };
      for (const message of waiting.splice(0)) handle(message, copyId);
    },
  };
}
