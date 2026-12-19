/*
  The start's session screens (8s; 7o's start screen gains them; desktop-session.md §3.11,
  encryption-gate.md §5, ADR 0022 decisions 1 and 2), kept apart from React so each rule is tested as
  it is: a title, a body and the actions each offers, in order (the first is focused). No wording
  names the product or the member (encryption-gate.md §5; PLAN-phase8 8s): on a shared Windows
  account the next person to start the app reads them.
    - connectionNeeded: the reason, in ADR 0022 decision 2's words, Try again, and Sign out on this
      PC, which never waits on the network; the start tries again by itself (retryDelay below);
    - accountEnded (K3): data from an earlier session was removed from this PC, with Continue to the
      sign-in. It does not say that an account ended: a reactivation with a new temporary password
      gives the same answer;
    - encryptionNotice (D4 #1; row 13, Disk only): encryption-gate.md §5.5's text, with Continue and
      Sign out on this PC; Memory shows §5.1's line instead (MEMORY_LINE);
    - foreignCopy (row 9): the copy on disk is sealed for another account, or for none;
    - protection (row 3, 8ab): the web view could not be set up to keep the team's data off the
      drive, in encryption-gate.md §5.7's words, with no action: only reopening the app can change
      it, and nothing of the session was read (8u);
    - signingOut and signOutUnfinished (8u, sign-out.ts): the sign-out's own screens; the second's
      one button, Sign out on this PC, is its Retry, which signs out again.
*/
import { PROTECTION_ADVICE } from "./device-advice";

/** Why the check failed, as ADR 0022 decision 2 names it. */
export type ConnectionReason = "noConnection" | "noAnswer" | "notServer";

/** ADR 0022 decision 2's messages. A captive portal breaks TLS and lands on no connection, so its message adds the portal's line. */
export const CONNECTION_MESSAGES: Record<ConnectionReason, string> = {
  noConnection: "No connection to the server. If this network asks you to sign in, as in a hotel or café, open a web browser first.",
  noAnswer: "The server did not answer in time. Check your connection; if it works, the server may be down.",
  notServer: "The server is not answering properly; your internet connection is working.",
};

/** encryption-gate.md §5.1: a Memory start's progress line. */
export const MEMORY_LINE = "Loading your team's data into memory. This PC's drive is not confirmed encrypted, so the app keeps none of it on the drive, and starts more slowly.";

/** encryption-gate.md §5.4: the line under the page header after a change mid-session, by its reason. */
export const CHANGED_LINES = {
  suspended: "Windows has paused this drive's encryption, usually to finish an update. Restart the PC when you can, and the app keeps its copy. To go on now, close and reopen the app: it then keeps the data in memory only until the restart.",
  notConfirmed: "This PC's drive is no longer confirmed encrypted, so the app has stopped saving team data to it. Close and reopen the app: it will then keep the data in memory only.",
} as const;

/** ADR 0022 decision 1: what the frame adds after 2 s (index.html's frame script says it too). */
export const CONNECTING_LINE = "Connecting to the server…";

export type SessionAction = "tryAgain" | "signOut" | "continue" | "openWebsite";

export type SessionScreenKind =
  | "credentialStore"
  | "updateNeeded"
  | "dataFolder"
  | "protection"
  | "storage"
  | "connectionNeeded"
  | "encryptionNotice"
  | "setupOnWebsite"
  | "signingOut"
  | "signOutUnfinished"
  | "accountEnded"
  | "foreignCopy";

export interface SessionScreen {
  title: string;
  /** Paragraphs, in order. */
  body: readonly string[];
  /** In order: the first is focused. */
  actions: readonly SessionAction[];
}

/** The labels of the actions. */
export const ACTION_LABELS: Record<SessionAction, string> = {
  tryAgain: "Try again",
  signOut: "Sign out on this PC",
  continue: "Continue",
  openWebsite: "Open the website",
};

const SCREENS: Record<Exclude<SessionScreenKind, "connectionNeeded">, SessionScreen> = {
  credentialStore: { title: "Your sign-in could not be read", body: ["Windows' credential store did not answer, so nothing was opened. Restart the PC if this happens again."], actions: ["tryAgain"] },
  updateNeeded: { title: "An update is needed", body: ["This version of the app does not match the server's, or the data on this PC. Update the app to continue."], actions: [] },
  dataFolder: { title: "The app's folder on this PC could not be prepared", body: ["Sign out on this PC to start again with a new, empty folder."], actions: ["signOut"] },
  protection: { title: "The app could not start safely", body: [PROTECTION_ADVICE.stop], actions: [] },
  storage: { title: "The data on this PC could not be read", body: ["Something on this PC is blocking the app's files. Try again, or sign out on this PC."], actions: ["tryAgain", "signOut"] },
  encryptionNotice: {
    title: "Your team's data on this PC",
    body: [
      "This app keeps a copy of your team's data on this PC, so that its pages open quickly. It shows the copy only after the server has answered, and hides it 10 minutes after it was last brought up to date.",
      "The app does not encrypt the copy itself, but this PC's drive is encrypted: taken out of the PC, the drive cannot be read. On the PC itself, the copy is as safe as your Windows sign-in. Anyone who uses your Windows account, the PC's administrators and programs you run can still read it.",
      "Use your own Windows account, with a password or PIN, and lock the PC when you leave it. On a PC that other people use, sign out of the app when you finish.",
    ],
    actions: ["continue", "signOut"],
  },
  setupOnWebsite: { title: "Finish setting up on the website", body: ["Your account's first setup is done on the website. Finish it there, then come back to the app and choose Continue."], actions: ["openWebsite", "continue", "signOut"] },
  signingOut: { title: "Signing out…", body: [], actions: [] },
  signOutUnfinished: { title: "Signing out did not finish", body: ["This PC could not finish signing out. Try again."], actions: ["signOut"] },
  accountEnded: { title: "Data from an earlier session was removed", body: ["Data from an earlier session was removed from this PC."], actions: ["continue"] },
  foreignCopy: { title: "The data on this PC is from another sign-in", body: ["Nothing of it was opened or changed. Sign out on this PC to continue."], actions: ["signOut"] },
};

/** A session screen; connectionNeeded's body is its reason's message. */
export function sessionScreen(kind: SessionScreenKind, reason: ConnectionReason = "noAnswer"): SessionScreen {
  if (kind === "connectionNeeded") return { title: "The server is needed to continue", body: [CONNECTION_MESSAGES[reason]], actions: ["tryAgain", "signOut"] };
  return SCREENS[kind];
}

/*
  connectionNeeded's own attempts (ADR 0022 decision 1; K1): after 5, 10, 20 and 40 s, then every
  60 s until 10 minutes have passed since the first failure, then every 5 minutes. Try again, the
  window's restore and Windows' online event ask for one at once, at most once every 10 s.
*/
export const RETRY_DELAYS_MS = [5_000, 10_000, 20_000, 40_000] as const;
export const RETRY_EVERY_MS = 60_000;
export const RETRY_SLOWER_AFTER_MS = 10 * 60_000;
export const RETRY_SLOW_EVERY_MS = 5 * 60_000;
export const RETRY_FLOOR_MS = 10_000;

/** The wait before the next attempt by itself: `failures` failed attempts so far, the first `sinceFirst` ms ago. */
export function retryDelay(failures: number, sinceFirst: number): number {
  const early = RETRY_DELAYS_MS[failures - 1];
  if (early !== undefined) return early;
  return sinceFirst < RETRY_SLOWER_AFTER_MS ? RETRY_EVERY_MS : RETRY_SLOW_EVERY_MS;
}
