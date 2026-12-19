import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CopyStop, type StopCopy } from "./copy-lifecycle";
import { CHANGED_LINES, MEMORY_LINE } from "./session-screens";
import { ChangedLine, StartScreen, startScreen, type StartView } from "./start-screen";

/*
  The start screen (start-screen.tsx): what it draws for each view, read from the markup React
  renders, and when it draws, with fake timers: nothing before 1.5 s (index.html's first frame
  stays, K6), the stage line from then on, the notice at 15 s, a stop screen at once, and a failure
  in React's root only once something was drawn (K21). In the app, in e2e/copy-lifecycle.spec.ts.
*/

const actions = { tryAgain: () => {}, copy: async () => {} };
const markup = (view: StartView, repair?: () => void) => renderToStaticMarkup(createElement(StartScreen, { view, actions: { ...actions, ...(repair ? { repair } : {}) } }));
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

describe("what the start screen draws", () => {
  it("a session screen (8s): its title as the heading, its body, its actions labelled, the first focused, with its kind and reason", () => {
    const html = markup({ kind: "session", screen: "connectionNeeded", reason: "notServer" });
    expect(html).toContain('data-testid="start-session"');
    expect(html).toContain('data-kind="connectionNeeded"');
    expect(html).toContain('data-reason="notServer"');
    expect(text(html)).toBe("The server is needed to continue The server is not answering properly; your internet connection is working. Try again Sign out on this PC");
    expect(html).toMatch(/<button[^>]*autofocus[^>]*data-testid="start-tryAgain"/);
    expect(html).toContain('data-testid="start-signOut"');
    // A screen with no action focuses its heading instead.
    const signingOut = markup({ kind: "session", screen: "signingOut" });
    expect(signingOut).toMatch(/<h1[^>]*tabindex="-1"[^>]*>Signing out…<\/h1>/);
    expect(signingOut).not.toContain("<button");
  });

  it("a Memory start's line: encryption-gate.md §5.1's, in place of the stage's (8s)", () => {
    expect(text(markup({ kind: "stage", stage: "opening", slow: false, memory: true }))).toBe(MEMORY_LINE);
  });

  it("the line after a change mid-session (8s): §5.4's, by its reason, as a status", () => {
    for (const change of ["suspended", "notConfirmed"] as const) {
      const html = renderToStaticMarkup(createElement(ChangedLine, { change }));
      expect(html).toContain('role="status"');
      expect(html).toContain(`data-change="${change}"`);
      expect(text(html)).toBe(text(CHANGED_LINES[change]));
    }
  });

  it("the stage line, as a polite status, with the replacement's reason and the notice at 15 s", () => {
    const line = markup({ kind: "stage", stage: { replacing: "damaged" }, slow: true });
    expect(line).toContain('role="status"');
    expect(line).toContain('aria-live="polite"');
    expect(line).toContain('data-stage="replacing-damaged"');
    expect(text(line)).toBe("Replacing your local copy… It was damaged. This is taking longer than usual. UNIIVERSE is still working.");
    expect(text(markup({ kind: "stage", stage: "updating", slow: false }))).toBe("Updating your local copy for this version…");
  });

  it("a stop screen: its title as the page's heading, its body, Try again first, Repair, and the reason in a details block with Copy details", () => {
    const html = markup({ kind: "stop", reason: "storage-unavailable", copy: "kept", shown: "The local database could not be opened: NotReadableError", actions: ["retry", "repair"], details: async () => "" }, () => {});
    expect(html).toContain('data-testid="start-stop"');
    expect(html).toContain('data-reason="storage-unavailable"');
    expect(html).toMatch(/<h1[^>]*>UNIIVERSE couldn&#x27;t read your local copy<\/h1>/);
    expect(text(html)).toBe("UNIIVERSE couldn't read your local copy Something on this computer is blocking its files. Try again Repair Details The local database could not be opened: NotReadableError Copy details");
    expect(html).toMatch(/<details[^>]*data-testid="start-details"/);
    // The first action takes the focus as it mounts.
    expect(html.indexOf("autofocus")).toBeLessThan(html.indexOf("Repair"));
  });

  it("no Repair without a copy to repair, and no buttons at all for an unsupported web view", () => {
    const withoutCopy = markup({ kind: "stop", reason: "storage-unavailable", copy: "none", shown: "The local database could not be opened: x", actions: ["retry", "repair"], details: async () => "" });
    expect(text(withoutCopy)).not.toContain("Repair");
    const unsupported = markup({ kind: "stop", reason: "unsupported", copy: "none", shown: "The local database could not be opened: this web view has no private file system for it", actions: [], details: async () => "" });
    expect(text(unsupported)).toBe(
      "UNIIVERSE needs a newer Microsoft Edge WebView2 Update Windows, then start UNIIVERSE again. Details The local database could not be opened: this web view has no private file system for it Copy details",
    );
    expect(unsupported).toContain('tabindex="-1"');
  });

  it("the full disk's and the broken build's screens say the copy has not been changed only when the start kept it (7O-UNCHANGED)", () => {
    const stop = (reason: "storage-full" | "app-broken", copy: StopCopy) =>
      text(markup({ kind: "stop", reason, copy, shown: "The local database could not be opened: x", actions: ["retry"], details: async () => "" }));
    const rest = "Try again Details The local database could not be opened: x Copy details";
    expect(stop("storage-full", "kept")).toBe(`There isn't enough free disk space Free up some space, then try again. Your local copy has not been changed. ${rest}`);
    // After a rebuild deleted the copy, or an unfinished one was removed: it is gone.
    expect(stop("storage-full", "removed")).toBe(`There isn't enough free disk space Free up some space, then try again. UNIIVERSE will set up your local copy again. ${rest}`);
    // A first start: there was none.
    expect(stop("storage-full", "none")).toBe(`There isn't enough free disk space UNIIVERSE needs space to set up your local copy. Free up some space, then try again. ${rest}`);
    expect(stop("app-broken", "kept")).toBe(`UNIIVERSE couldn't prepare your local copy Your local copy has not been changed. Install the latest version of UNIIVERSE. ${rest}`);
    expect(stop("app-broken", "removed")).toBe(`UNIIVERSE couldn't prepare your local copy Install the latest version of UNIIVERSE. It will set up your local copy again. ${rest}`);
    expect(stop("app-broken", "none")).toBe(`UNIIVERSE couldn't prepare your local copy Install the latest version of UNIIVERSE. It will set up your local copy. ${rest}`);
  });

  it("a failure after it was drawn, in showStartFailure's words", () => {
    const html = markup({ kind: "failed", message: "the first page could not be prepared" });
    expect(html).toContain('role="alert"');
    expect(text(html)).toBe("UNIIVERSE could not start: the first page could not be prepared");
  });
});

/** The views a root was given, in order. */
function recordingRoot() {
  const views: StartView[] = [];
  const repairs: Array<(() => void) | undefined> = [];
  return {
    views,
    repairs,
    render(children: ReactNode) {
      if (!isValidElement<{ view: StartView; actions: { repair?: () => void } }>(children)) throw new Error("not an element");
      views.push(children.props.view);
      repairs.push(children.props.actions.repair);
    },
  };
}

describe("when the start screen draws", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("nothing before 1.5 s, then the current stage, each new stage, and the notice at 15 s", () => {
    const root = recordingRoot();
    const screen = startScreen(root, { ...actions, repair: () => {} });
    screen.stage("opening");
    vi.advanceTimersByTime(1499);
    expect(root.views).toEqual([]);
    screen.stage("updating");
    expect(root.views).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(root.views).toEqual([{ kind: "stage", stage: "updating", slow: false }]);
    screen.stage({ replacing: "cannot-upgrade" });
    screen.stage("creating");
    vi.advanceTimersByTime(15_000 - 1500);
    expect(root.views.slice(1)).toEqual([
      { kind: "stage", stage: { replacing: "cannot-upgrade" }, slow: false },
      { kind: "stage", stage: { replacing: "cannot-upgrade" }, slow: false },
      { kind: "stage", stage: { replacing: "cannot-upgrade" }, slow: true },
    ]);
    screen.done();
  });

  it("measures its 1.5 s and 15 s from the start's beginning, not from when it is made (8s: the status and its check come first)", () => {
    // Made 1 s into the start: the line half a second later, the notice 14 s later.
    const late = recordingRoot();
    const one = startScreen(late, { ...actions, repair: () => {} }, { elapsedMs: 1000 });
    vi.advanceTimersByTime(499);
    expect(late.views).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(late.views).toEqual([{ kind: "stage", stage: "opening", slow: false }]);
    vi.advanceTimersByTime(14_000 - 500);
    expect(late.views.slice(1)).toEqual([{ kind: "stage", stage: "opening", slow: true }]);
    one.done();
    // Made 2 s in: the line at once, as it is made; made 16 s in, with the notice.
    const due = recordingRoot();
    const two = startScreen(due, { ...actions, repair: () => {} }, { elapsedMs: 2000 });
    expect(due.views).toEqual([{ kind: "stage", stage: "opening", slow: false }]);
    two.done();
    const slow = recordingRoot();
    const three = startScreen(slow, { ...actions, repair: () => {} }, { elapsedMs: 16_000, memory: true });
    expect(slow.views).toEqual([{ kind: "stage", stage: "opening", slow: true, memory: true }]);
    three.stage("creating");
    expect(slow.views.slice(1)).toEqual([{ kind: "stage", stage: "creating", slow: true, memory: true }]);
    three.done();
    vi.advanceTimersByTime(60_000);
    expect([late.views.length, due.views.length, slow.views.length]).toEqual([2, 1, 2]);
  });

  it("says it is setting up a copy when there is none yet, or only an unfinished one, until the worker says more", () => {
    for (const state of [{ state: "none" }, { state: "incomplete" }] as const) {
      const root = recordingRoot();
      const screen = startScreen(root, { ...actions, repair: () => {} });
      screen.found(state);
      vi.advanceTimersByTime(1500);
      expect(root.views.at(-1), state.state).toEqual({ kind: "stage", stage: "creating", slow: false });
      screen.done();
    }
    // A sealed copy is opened: the line says so until the worker says more.
    const root = recordingRoot();
    const screen = startScreen(root, { ...actions, repair: () => {} });
    screen.found({ state: "sealed", seal: { format: 1, copyId: "copy-1", createdAt: "2026-12-01T00:00:00.000Z", createdBy: "empty", pgMajor: 19, app: "2.0.0", account: null } });
    vi.advanceTimersByTime(1500);
    expect(root.views.at(-1)).toEqual({ kind: "stage", stage: "opening", slow: false });
    screen.done();
  });

  it("draws nothing once done: the app renders next", () => {
    const root = recordingRoot();
    const screen = startScreen(root, { ...actions, repair: () => {} });
    screen.done();
    vi.advanceTimersByTime(60_000);
    expect(root.views).toEqual([]);
  });

  it("a stop screen at once, before 1.5 s, with Repair for its copy, and nothing after it", () => {
    const root = recordingRoot();
    const repaired: string[] = [];
    const screen = startScreen(root, { ...actions, repair: (copyId) => void repaired.push(copyId) });
    const details = async () => "details";
    screen.stop(new CopyStop("unknown", { stage: "open", message: "it failed" }, "copy-1", "kept"), details);
    expect(root.views).toEqual([{ kind: "stop", reason: "unknown", copy: "kept", shown: "The local database could not be opened: it failed", actions: ["retry", "repair"], details }]);
    root.repairs[0]?.();
    expect(repaired).toEqual(["copy-1"]);
    vi.advanceTimersByTime(60_000);
    expect(root.views).toHaveLength(1);
  });

  it("no Repair for a stop with no copy", () => {
    const root = recordingRoot();
    const screen = startScreen(root, { ...actions, repair: () => {} });
    screen.stop(new CopyStop("storage-unavailable", { stage: "seal", message: "the seal cannot be read" }, null, "none"), async () => "");
    expect(root.repairs).toEqual([undefined]);
  });

  it("a stop after the start deleted the copy draws the body for a copy removed, never that it has not been changed (7O-UNCHANGED)", () => {
    for (const [reason, failure, body] of [
      ["storage-full", { stage: "create", name: "QuotaExceededError", message: "The quota has been exceeded." }, "Free up some space, then try again. UNIIVERSE will set up your local copy again."],
      ["app-broken", { stage: "create", name: "TypeError", message: "Cannot read properties of undefined" }, "Install the latest version of UNIIVERSE. It will set up your local copy again."],
    ] as const) {
      const root = recordingRoot();
      const screen = startScreen(root, { ...actions, repair: () => {} });
      screen.stop(new CopyStop(reason, failure, null, "removed"), async () => "");
      expect(root.views).toMatchObject([{ kind: "stop", reason, copy: "removed" }]);
      const drawn = text(markup(root.views[0]!));
      expect(drawn, reason).toContain(body);
      expect(drawn, reason).not.toContain("has not been changed");
    }
  });

  it("leaves a failure to showStartFailure while nothing is drawn, and draws it once the line is up", () => {
    const early = recordingRoot();
    const before = startScreen(early, { ...actions, repair: () => {} });
    expect(before.failed(new Error("too early"))).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(early.views).toEqual([]);

    const late = recordingRoot();
    const after = startScreen(late, { ...actions, repair: () => {} });
    vi.advanceTimersByTime(1500);
    expect(after.failed(new Error("the first page could not be prepared"))).toBe(true);
    expect(late.views.at(-1)).toEqual({ kind: "failed", message: "the first page could not be prepared" });
    vi.advanceTimersByTime(60_000);
    expect(late.views).toHaveLength(2);
  });
});
