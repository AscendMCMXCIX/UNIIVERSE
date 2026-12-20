import { describe, expect, it } from "vitest";
import { DEFAULT_INSTALLATION_NAME } from "../../build/installation-name";
import { DEVICE_ADVICE, PROTECTION_ADVICE, PROTECTION_REASONS } from "./device-advice";
import {
  ACTION_LABELS,
  CHANGED_LINES,
  CONNECTING_LINE,
  CONNECTION_MESSAGES,
  MEMORY_LINE,
  RETRY_FLOOR_MS,
  retryDelay,
  sessionScreen,
  type ConnectionReason,
  type SessionScreenKind,
} from "./session-screens";

/*
  The start's session screens and connectionNeeded's schedule (session-screens.ts; 8s, ADR 0022
  decisions 1 and 2, encryption-gate.md §5): each reason in decision 2's words; no wording names the
  product or the member, so the next person on a shared Windows account learns nothing from them; and
  the attempts by themselves after 5, 10, 20 and 40 s, then every minute until 10 minutes have passed
  since the first failure, then every 5 minutes.
*/

const KINDS: SessionScreenKind[] = ["credentialStore", "updateNeeded", "dataFolder", "protection", "storage", "connectionNeeded", "encryptionNotice", "setupOnWebsite", "signingOut", "signOutUnfinished", "accountEnded", "foreignCopy"];
const REASONS: ConnectionReason[] = ["noConnection", "noAnswer", "notServer"];

describe("the session screens", () => {
  it.each(REASONS)("connectionNeeded (%s): the reason in decision 2's words, Try again first, then Sign out on this PC", (reason) => {
    expect(sessionScreen("connectionNeeded", reason)).toEqual({ title: "The server is needed to continue", body: [CONNECTION_MESSAGES[reason]], actions: ["tryAgain", "signOut"] });
  });

  it("says decision 2's three messages, a captive portal's line with no connection", () => {
    expect(CONNECTION_MESSAGES.noConnection).toBe("No connection to the server. If this network asks you to sign in, as in a hotel or café, open a web browser first.");
    expect(CONNECTION_MESSAGES.noAnswer).toBe("The server did not answer in time. Check your connection; if it works, the server may be down.");
    expect(CONNECTION_MESSAGES.notServer).toBe("The server is not answering properly; your internet connection is working.");
  });

  it("names neither the product nor the installation, on any screen or line", () => {
    const words = [...KINDS.flatMap((kind) => REASONS.map((reason) => sessionScreen(kind, reason))).flatMap((screen) => [screen.title, ...screen.body]), MEMORY_LINE, CONNECTING_LINE, ...Object.values(CHANGED_LINES)];
    for (const text of words) {
      expect(text).not.toMatch(/uniiverse/i);
      expect(text).not.toContain(DEFAULT_INSTALLATION_NAME);
    }
  });

  it("accountEnded offers Continue alone, and says that data was removed, not that an account ended", () => {
    const screen = sessionScreen("accountEnded");
    expect(screen.actions).toEqual(["continue"]);
    expect([screen.title, ...screen.body].join(" ")).not.toMatch(/account|ended/i);
  });

  it("offers Sign out on this PC wherever the start cannot go on by itself, and labels every action", () => {
    for (const kind of ["connectionNeeded", "dataFolder", "storage", "encryptionNotice", "setupOnWebsite", "signOutUnfinished", "foreignCopy"] as const) expect(sessionScreen(kind).actions, kind).toContain("signOut");
    for (const kind of KINDS) for (const action of sessionScreen(kind).actions) expect(ACTION_LABELS[action]).toBeTruthy();
    expect(ACTION_LABELS.signOut).toBe("Sign out on this PC");
  });

  it("stops a start blocked by its protection with encryption-gate.md §5.7's text, and offers nothing: only reopening the app can change it (8ab, 8u)", () => {
    const stop = sessionScreen("protection");
    expect(stop.body).toEqual([PROTECTION_ADVICE.stop]);
    expect(stop.actions).toEqual([]);
    expect(stop.title).toBe("The app could not start safely");
  });

  it("signs out again from signOutUnfinished: its one button is the sign-out's Retry (8u)", () => {
    expect(sessionScreen("signOutUnfinished").actions).toEqual(["signOut"]);
    expect(sessionScreen("signingOut").actions).toEqual([]);
  });

  it("shows encryption-gate.md §5.5's notice, with the limit of a PC taken asleep or locked (RV-X-A1), and Continue first", () => {
    const notice = sessionScreen("encryptionNotice");
    expect(notice.title).toBe("Your team's data on this PC");
    expect(notice.body).toHaveLength(4);
    expect(notice.actions).toEqual(["continue", "signOut"]);
  });

  it("says device-advice.ts's own texts, which INSTALL.md carries too: the notice, the Memory line and each change's line (RV-P-3)", () => {
    const notice = sessionScreen("encryptionNotice");
    expect(notice.title).toBe(DEVICE_ADVICE.title);
    expect(notice.body).toEqual(DEVICE_ADVICE.paragraphs);
    expect(MEMORY_LINE).toBe(PROTECTION_ADVICE.loading);
    // start-status.ts's changeOf: a paused drive's change is "suspended", any other reason's "notConfirmed".
    for (const reason of PROTECTION_REASONS) expect(CHANGED_LINES[reason === "suspended" ? "suspended" : "notConfirmed"], reason).toBe(PROTECTION_ADVICE.changed(reason));
  });
});

describe("connectionNeeded's attempts by themselves (retryDelay)", () => {
  it("waits 5, 10, 20 and 40 s after the first four failures", () => {
    expect([1, 2, 3, 4].map((failures) => retryDelay(failures, 0))).toEqual([5_000, 10_000, 20_000, 40_000]);
  });

  it("then a minute, until 10 minutes have passed since the first failure, then 5 minutes", () => {
    expect(retryDelay(5, 75_000)).toBe(60_000);
    expect(retryDelay(13, 599_999)).toBe(60_000);
    expect(retryDelay(14, 600_000)).toBe(300_000);
    expect(retryDelay(40, 3_600_000)).toBe(300_000);
  });

  it("asks at once at most once every 10 s", () => {
    expect(RETRY_FLOOR_MS).toBe(10_000);
  });
});
