import { createElement, Fragment, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { linesOfAQuickStart, QUICK_START_MS, type SeenEntry } from "../../e2e/start-marks";
import type { StartView } from "./start-screen";
import { START_SCREEN_DELAY_MS } from "./start-screen-model";
import { NativeError } from "./native";
import { PROTECTION_ADVICE, PROTECTION_REASONS } from "./device-advice";
import { CHANGED_LINES, CONNECTION_MESSAGES, sessionScreen, type ConnectionReason } from "./session-screens";

/*
  The desktop's start (start.ts), the same in both flavors, on inputs given here in place of
  ./start-inputs (the module the test flavor swaps) and with the copy's lifecycle and the window's
  dependencies stood in for (copy-lifecycle.ts, copy-window.ts: tested on their own and in
  tests/db): the store is chosen once and given to the copy; the copy is open and made the app's
  before anyone is signed in; the session and the server's facts are set before the first page is
  prepared; nothing is rendered before there is something to show (K6); a stop shows its screen; a
  failure is left to showStartFailure until something was rendered, and shown in React's root after
  (K21); and the copy's notices render beside the app. The browser tests run it on both flavors'
  real inputs (e2e/). Before anything else, the start takes the sign-out forms' submits (sign-out.ts,
  8u): a form's sign-out is the start's own, through native's sign_out, with the watch and the retries
  stopped first; and each status the start, its check and the watch read tells the page what it knows
  of the drive's protection (protection-state.ts), for the line under the page header and the panel
  rendered beside the app.
*/

const { log, nodes, inputs, element, held, reportCaught, windowLog, opening, shell, folder, windowSide, watching } = vi.hoisted(() => {
  const log: unknown[][] = [];
  /** What each render was given, as it was given. */
  const nodes: unknown[] = [];
  const element = { id: "app" };
  /** The router's caught-error logger (boundaries.tsx), which the root must be given. */
  const reportCaught = () => {};
  /** A first page still being prepared, while a test holds it. */
  const held: { page: Promise<unknown> | null } = { page: null };
  const copyInputs = { release: false, startWorker: () => null, store: undefined as string | undefined };
  /**
   * The stand-in shell: the status it gives without and with the check (refresh), or what it throws,
   * and its sign-out's answer.
   */
  const shell = {
    status: null as unknown,
    checked: null as unknown,
    checkFails: null as unknown,
    checkHangs: false,
    /** How long the check takes to answer (ms of the clock), when it answers. */
    checkTakes: 0,
    signOut: { restarting: false } as unknown,
  };
  const inputs = {
    copy: () => (log.push(["copy"]), copyInputs),
    sessionStatus: async ({ refresh }: { refresh: boolean }) => {
      log.push(["sessionStatus", refresh]);
      if (!refresh) return shell.status;
      if (shell.checkHangs) return new Promise(() => {});
      if (shell.checkTakes) await new Promise((resolve) => setTimeout(resolve, shell.checkTakes));
      if (shell.checkFails) throw shell.checkFails;
      return shell.checked;
    },
    signOut: async () => {
      log.push(["signOut"]);
      if (shell.signOut instanceof Error) throw shell.signOut;
      return shell.signOut;
    },
    session: async (db: unknown) => (log.push(["session", db]), "session"),
    opened: (client: unknown) => void log.push(["opened", client]),
    started: (report: unknown) => void log.push(["started", report]),
  } as Record<string, unknown>;
  const windowLog = { requestRepair: (copyId: string) => void log.push(["requestRepair", copyId]), markDamaged: (copyId: string, code?: string) => void log.push(["markDamaged", copyId, code]), read: () => ({ rebuilds: [] }) };
  /** What openCopy does in a test: by default, the sealed copy, opened. */
  const opening: { run: (deps: Record<string, (...args: unknown[]) => void>) => Promise<unknown> } = { run: async () => undefined };
  /** The web folder: the notice's marker, and what the copy's seal says. */
  const folder = { noticeShown: true, finding: { state: "sealed", account: "" } as unknown };
  /** The window's side: its restore and online listeners, and whether it knows of a network. */
  const windowSide = { listeners: [] as Array<() => void>, online: true };
  /** The session's watch (session-watch.ts) the start began, and native's ended-session listeners. */
  const watching = { started: [] as Array<{ session: unknown; deps: Record<string, (...args: unknown[]) => unknown> }>, checks: 0, stops: 0, signedOut: [] as Array<() => void> };
  return { log, nodes, inputs, element, held, reportCaught, windowLog, opening, shell, folder, windowSide, watching };
});

const ACCOUNT = "4b3a2c1d-0e9f-4a8b-8c7d-6e5f4a3b2c1d";
const SNAPSHOT = { userId: ACCOUNT, role: "player", label: "A", playerId: null, username: "u", hasPassword: true, mustChangePassword: false, setupComplete: true };
const FACTS = { riotConfigured: true, publicRiotData: false };
const COMMON = { server: "https://server.invalid", updates: false };
/** A live record on a PC whose drive is confirmed (copy "disk"): checked when the check answered. */
const live = (fields: Record<string, unknown> = {}) => ({ ...COMMON, state: "live", userId: ACCOUNT, signedInAt: 1, expiresAt: 2, snapshot: SNAPSHOT, facts: FACTS, copy: "disk", ...fields });
const SEAL = { format: 1, copyId: "copy-1", createdAt: "2026-12-10T12:00:00.000Z", createdBy: "image", pgMajor: 19, app: "2.0.0-test", account: ACCOUNT };
const OPENED = { store: "opfs", client: "client", report: { type: "uniiverse:db-ready", mode: "open", applied: [], checkMs: 3.5 }, seal: SEAL };

vi.mock("./start-inputs", () => ({ startInputs: inputs }));
vi.mock(import("./copy-lifecycle"), async (importOriginal) => ({
  ...(await importOriginal()),
  openCopy: vi.fn((deps: never) => (log.push(["openCopy", deps]), opening.run(deps))) as never,
}));
vi.mock(import("./copy-store"), async (importOriginal) => {
  const { chooseStore } = await importOriginal();
  return { chooseStore: vi.fn((mode: Parameters<typeof chooseStore>[0], requested?: Parameters<typeof chooseStore>[1]) => (log.push(["chooseStore", mode, requested]), chooseStore(mode, requested))) };
});
vi.mock("./copy-window", () => ({
  windowLog: () => windowLog,
  windowCopyDeps: (copyInputs: unknown, store: unknown, given: unknown, handlers: Record<string, unknown>) => (log.push(["windowCopyDeps", copyInputs, store, given === windowLog, handlers.account]), { store, ...handlers }),
  readCopyFinding: async () => (log.push(["readCopyFinding"]), folder.finding),
  stopDetails: async () => (log.push(["stopDetails"]), "the details"),
  copyText: async () => {},
  reloadWindow: () => void log.push(["reloadWindow"]),
}));
vi.mock("./web-folder", () => ({
  setFolderMode: (mode: unknown) => void log.push(["setFolderMode", mode]),
  noticeShown: () => (log.push(["noticeShown"]), folder.noticeShown),
  markNoticeShown: () => void log.push(["markNoticeShown"]),
}));
vi.mock("./start-window", () => ({
  onRestoreOrOnline: (listener: () => void) => (windowSide.listeners.push(listener), () => void windowSide.listeners.splice(windowSide.listeners.indexOf(listener), 1)),
  online: () => windowSide.online,
  openWebsite: (path?: string) => void log.push(["openWebsite", path]),
  hideWindowOpfs: () => void log.push(["hideWindowOpfs"]),
}));
vi.mock("./refusing-db", () => ({ refusingDb: () => (log.push(["refusingDb"]), Promise.resolve({ db: "refusing" })) }));
vi.mock("../router/document", () => ({
  loadDocument: (path: string) => (log.push(["loadDocument", path]), new Promise(() => {})),
  toSignIn: () => (log.push(["toSignIn"]), new Promise(() => {})),
}));
vi.mock("./session-watch", () => ({
  watchSession: (session: unknown, deps: Record<string, (...args: unknown[]) => unknown>) => {
    watching.started.push({ session, deps });
    return { check: () => void (watching.checks += 1), stop: () => void (watching.stops += 1, log.push(["stopWatch"])) };
  },
}));
vi.mock(import("./native"), async (importOriginal) => ({
  ...(await importOriginal()),
  onSignedOut: (listener: () => void) => (watching.signedOut.push(listener), () => void watching.signedOut.splice(watching.signedOut.indexOf(listener), 1)),
}));
vi.mock("./db-create", () => ({ openDesktopDb: (client: unknown, options: unknown) => (log.push(["openDesktopDb", client, options]), Promise.resolve({ db: "db" })) }));
vi.mock("./db-client", () => ({ setDbHandle: (handle: unknown) => void log.push(["setDbHandle", handle instanceof Promise]) }));
vi.mock("./session-state", () => ({ setDesktopSession: (session: unknown) => void log.push(["setDesktopSession", session]) }));
vi.mock("./server-facts", async (importOriginal) => ({ ...(await importOriginal<typeof import("./server-facts")>()), setServerFacts: (facts: unknown) => void log.push(["setServerFacts", facts]) }));
vi.mock("./root-layout", () => ({ default: function RootLayout() {}, rootMetadata: async () => ({}) }));
vi.mock("../router/app", () => ({
  DesktopApp: function DesktopApp() {},
  prepareInitial: async (options?: unknown) => (log.push(options && Object.keys(options).length ? ["prepareInitial", options] : ["prepareInitial"]), (await held.page) ?? "initial"),
}));
vi.mock("../router/boundaries", () => ({ reportCaught }));
vi.mock("react-dom/client", () => ({
  createRoot: (at: unknown, options: unknown) => (log.push(["createRoot", at, options]), { render: (node: unknown) => void (nodes.push(node), log.push(["render", describeNode(node)])) }),
}));

/** What a render was given: the app with its notices, the app alone, or the start screen's view. */
function describeNode(node: unknown): unknown {
  if (!isValidElement(node)) return node;
  const element = node as ReactElement<Record<string, unknown>>;
  if (element.type === Fragment) {
    const children = element.props.children as Array<ReactElement<Record<string, unknown>>>;
    return children.map((child) => {
      const name = (child.type as { name: string }).name;
      if (name === "DesktopApp") return [name, Object.keys(child.props).sort(), child.props.initial];
      if (name === "ProtectionNotices") return [name, child.props];
      const { notices: _notices, restart, ...rest } = child.props;
      return [name, { ...rest, restart: typeof restart }];
    });
  }
  if ((element.type as { name?: string }).name === "DesktopApp") return ["DesktopApp", element.props.initial];
  return ["StartScreen", element.props.view as StartView];
}

const { start, showStartFailure } = await import("./start");
const { openCopy, CopyStop } = await import("./copy-lifecycle");
const { chooseStore } = await import("./copy-store");
const { openProtectionPanel, protectionNow, resetProtection } = await import("./protection-state");
const { ProtectionNotices } = await import("./protection-line");

const original = { ...inputs };
/** The document's listeners, each with the number of steps the start had logged when it was added. */
const listeners: Array<{ type: string; listener: (event: unknown) => void; capture: unknown; at: number }> = [];
const page = {
  body: { textContent: "" },
  URL: "tauri://localhost/",
  baseURI: "tauri://localhost/",
  getElementById: (id: string) => (id === "app" ? element : null),
  addEventListener: (type: string, listener: (event: unknown) => void, capture: unknown) => void listeners.push({ type, listener, capture, at: log.length }),
  removeEventListener: (type: string, listener: (event: unknown) => void) => {
    const at = listeners.findIndex((entry) => entry.type === type && entry.listener === listener);
    if (at >= 0) listeners.splice(at, 1);
  },
};
/** A submit of a form that posts to `action` (the form's own attributes, no submitter), through the document's submit listeners. */
const submit = (action: string) => {
  const form = { localName: "form", ownerDocument: page, getAttribute: (name: string) => ({ method: "post", action })[name] ?? null };
  const event = { target: form, submitter: null, prevented: 0, preventDefault: () => void (event.prevented += 1) };
  for (const { type, listener } of [...listeners]) if (type === "submit") listener(event);
  return event;
};
/** The web view's session storage, kept for a test: the panel's one opening by itself in a process (protection-state.ts). */
const storage = () => {
  const kept = new Map<string, string>();
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, String(value)), removeItem: (key: string) => void kept.delete(key), clear: () => kept.clear() };
};
const steps = () => log.map(([step]) => step as string);
/** Lets the start's promises settle, without moving the clock. */
const settle = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};
const renders = () => log.filter(([step]) => step === "render").map(([, node]) => node);

beforeEach(() => {
  vi.mocked(chooseStore).mockClear();
  vi.mocked(openCopy).mockClear();
  log.length = 0;
  nodes.length = 0;
  held.page = null;
  opening.run = async () => OPENED;
  Object.assign(inputs, original);
  Object.assign(shell, { status: live(), checked: live({ refreshed: true }), checkFails: null, checkHangs: false, checkTakes: 0, signOut: { restarting: false } });
  Object.assign(folder, { noticeShown: true, finding: { state: "sealed", account: ACCOUNT } });
  windowSide.listeners.length = 0;
  windowSide.online = true;
  watching.started.length = 0;
  watching.checks = 0;
  watching.stops = 0;
  watching.signedOut.length = 0;
  page.body.textContent = "";
  listeners.length = 0;
  resetProtection();
  vi.stubGlobal("document", page);
  vi.stubGlobal("sessionStorage", storage());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the start", () => {
  it("reads the status, the seal and the notice's marker, waits for the check, chooses the store once, opens the copy for the account, makes it the app's, sets the session and the server's facts, then renders the first page with the copy's notices", async () => {
    await start();
    expect(log.map(([step, ...rest]) => (step === "openCopy" ? [step] : step === "windowCopyDeps" ? [step, rest[1], rest[2], rest[3]] : [step, ...rest]))).toEqual([
      ["createRoot", element, { onCaughtError: reportCaught }],
      ["copy"],
      ["sessionStatus", false],
      ["setFolderMode", "disk"],
      ["readCopyFinding"],
      ["noticeShown"],
      ["sessionStatus", true],
      ["chooseStore", "disk", undefined],
      ["windowCopyDeps", "opfs", true, ACCOUNT],
      ["openCopy"],
      ["opened", "client"],
      ["openDesktopDb", "client", { description: "Local database" }],
      ["setDbHandle", true],
      ["session", "db"],
      ["setDesktopSession", "session"],
      ["setServerFacts", FACTS],
      ["prepareInitial"],
      ["render", [["DesktopApp", ["RootLayout", "initial", "rootMetadata"], "initial"], ["CopyNotices", { restart: "function" }], ["ProtectionNotices", {}]]],
      ["started", { marks: expect.objectContaining({ fetched: expect.any(Number), opened: expect.any(Number), prepared: expect.any(Number) }), copy: { store: "opfs", created: false, applied: [], checkMs: 3.5, copyId: "copy-1" } }],
    ]);
  });

  it("gives the copy the store the one choice made, whatever the inputs asked", async () => {
    vi.mocked(chooseStore).mockImplementationOnce((mode, requested) => (log.push(["chooseStore", mode, requested]), "memory"));
    opening.run = async () => ({ store: "memory", client: "client", report: { type: "uniiverse:db-ready", mode: "create", applied: [], checkMs: 2 } });
    await start();
    expect(vi.mocked(chooseStore)).toHaveBeenCalledTimes(1);
    expect(log.filter(([step]) => step === "windowCopyDeps").map(([, , store]) => store)).toEqual(["memory"]);
    expect((vi.mocked(openCopy).mock.lastCall?.[0] as { store: string }).store).toBe("memory");
    expect(log.at(-1)).toEqual(["started", { marks: expect.any(Object), copy: { store: "memory", created: true, applied: [], checkMs: 2 } }]);
  });

  it("leaves the server's facts alone while the status holds none, and runs without hooks: the session the app sees is the check's", async () => {
    shell.checked = live({ refreshed: true, facts: undefined });
    Object.assign(inputs, { session: undefined, opened: undefined, started: undefined });
    await start();
    expect(steps()).toEqual(["createRoot", "copy", "sessionStatus", "setFolderMode", "readCopyFinding", "noticeShown", "sessionStatus", "chooseStore", "windowCopyDeps", "openCopy", "openDesktopDb", "setDbHandle", "setDesktopSession", "prepareInitial", "render"]);
    expect(log.find(([step]) => step === "setDesktopSession")).toEqual(["setDesktopSession", SNAPSHOT]);
  });

  it("renders nothing until the first page is ready when that takes under 1.5 s, then the app once: the window's first frame stays until then", async () => {
    vi.useFakeTimers();
    let ready!: (page: unknown) => void;
    held.page = new Promise((resolve) => (ready = resolve));
    const started = start();
    await settle();
    expect(log.at(-1)).toEqual(["prepareInitial"]);
    // Everything before the first page has run; while it is prepared, nothing is rendered: no
    // placeholder, empty or invisible, takes the place of the window's first frame.
    await vi.advanceTimersByTimeAsync(1499);
    expect(renders()).toEqual([]);
    ready("initial");
    await started;
    expect(renders()).toEqual([[["DesktopApp", ["RootLayout", "initial", "rootMetadata"], "initial"], ["CopyNotices", { restart: "function" }], ["ProtectionNotices", {}]]]);
    // The start screen's timers ended with the start.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(renders()).toHaveLength(1);
  });

  it("counts the stage line's 1.5 s from the start's beginning: after a check that took 1 s, the line shows half a second into the copy's opening (8s)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
    shell.checkTakes = 1000;
    opening.run = (deps) => {
      deps.onStage!("opening");
      return new Promise(() => {});
    };
    void start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(steps().at(-1)).toBe("openCopy");
    await vi.advanceTimersByTimeAsync(499);
    expect(renders()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(renders()).toEqual([["StartScreen", { kind: "stage", stage: "opening", slow: false }]]);
    await vi.advanceTimersByTimeAsync(13_500);
    expect(renders().at(-1)).toEqual(["StartScreen", { kind: "stage", stage: "opening", slow: true }]);
  });

  it("shows the stage line once the copy has taken 1.5 s, each stage the copy reaches, then the app", async () => {
    vi.useFakeTimers();
    let opened!: (copy: unknown) => void;
    opening.run = (deps) => {
      deps.onStage!("opening");
      return new Promise((resolve) => (opened = resolve));
    };
    const started = start();
    await vi.advanceTimersByTimeAsync(1500);
    expect(renders()).toEqual([["StartScreen", { kind: "stage", stage: "opening", slow: false }]]);
    (vi.mocked(openCopy).mock.lastCall?.[0] as unknown as { onStage(stage: unknown): void }).onStage("updating");
    expect(renders().at(-1)).toEqual(["StartScreen", { kind: "stage", stage: "updating", slow: false }]);
    opened({ ...OPENED, report: { ...OPENED.report, applied: ["0076_x"] } });
    await started;
    expect(renders().at(-1)).toEqual([["DesktopApp", ["RootLayout", "initial", "rootMetadata"], "initial"], ["CopyNotices", { restart: "function" }], ["ProtectionNotices", {}]]);
  });

  it("tells the notices why the copy was replaced, for the toast once the app has rendered, and the inputs how long the replacement's steps took", async () => {
    const rebuildMs = { control: 1250, remove: 300, create: 4020 };
    opening.run = async () => ({ ...OPENED, report: { ...OPENED.report, mode: "create" }, repaired: "damaged", rebuildMs });
    await start();
    // The page is told why, and nothing of the times: they go to the inputs' report alone.
    expect(renders().at(-1)).toEqual([["DesktopApp", ["RootLayout", "initial", "rootMetadata"], "initial"], ["CopyNotices", { replaced: "damaged", restart: "function" }], ["ProtectionNotices", {}]]);
    expect(log.at(-1)).toEqual(["started", { marks: expect.any(Object), copy: { store: "opfs", created: true, applied: [], checkMs: 3.5, copyId: "copy-1", repaired: "damaged", rebuildMs } }]);
  });

  it("marks damage met while the app runs for the copy it opened, before the notice", async () => {
    let onRuntime!: (message: unknown) => void;
    opening.run = async (deps) => {
      onRuntime = deps.onRuntime!;
      // Before the start knows its copy: held until it does.
      onRuntime({ type: "uniiverse:db-runtime", kind: "damaged", code: "XX001" });
      return OPENED;
    };
    await start();
    expect(log.filter(([step]) => step === "markDamaged")).toEqual([["markDamaged", "copy-1", "XX001"]]);
  });
});

describe("a start that stops", () => {
  it("shows its stop screen at once, logs it, and goes no further; Copy details asks for the details only when pressed", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const stop = new CopyStop("busy", { stage: "open", name: "NoModificationAllowedError", message: "held" }, "copy-1", "kept");
    opening.run = async () => Promise.reject(stop);
    await start();
    expect(steps()).toEqual(["createRoot", "copy", "sessionStatus", "setFolderMode", "readCopyFinding", "noticeShown", "sessionStatus", "chooseStore", "windowCopyDeps", "openCopy", "render"]);
    const [, view] = renders()[0] as [string, Extract<StartView, { kind: "stop" }>];
    expect(view).toMatchObject({ kind: "stop", reason: "busy", copy: "kept", shown: "The local database could not be opened: held", actions: ["retry"] });
    expect(logged).toHaveBeenCalledWith("[desktop] the local copy stopped the start:", stop);
    expect(await view.details()).toBe("the details");
    expect(steps().at(-1)).toBe("stopDetails");
  });

  it("Repair asks for the stopped copy's repair, then loads the page again; Try again only loads it again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    opening.run = async () => Promise.reject(new CopyStop("unknown", { stage: "open", message: "it failed" }, "copy-7", "kept"));
    await start();
    const screen = nodes.at(-1) as ReactElement<{ actions: { tryAgain(): void; repair?(): void } }>;
    log.length = 0;
    screen.props.actions.repair?.();
    expect(log).toEqual([["requestRepair", "copy-7"], ["reloadWindow"]]);
    log.length = 0;
    screen.props.actions.tryAgain();
    expect(log).toEqual([["reloadWindow"]]);
  });
});

describe("a start that fails", () => {
  it("renders nothing when it fails before anything was drawn, and leaves the failure to its caller", async () => {
    vi.useFakeTimers();
    opening.run = async () => Promise.reject(new Error("a module failed to load"));
    await expect(start()).rejects.toThrow("a module failed to load");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(renders()).toEqual([]);
  });

  it("shows the failure in React's root, in the same words, once the start screen was drawn", async () => {
    vi.useFakeTimers();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    let fail!: (error: unknown) => void;
    held.page = new Promise((_resolve, reject) => (fail = reject));
    const started = start();
    await vi.advanceTimersByTimeAsync(1500);
    expect(renders()).toEqual([["StartScreen", { kind: "stage", stage: "opening", slow: false }]]);
    const error = new Error("the first page could not be prepared");
    fail(error);
    await expect(started).resolves.toBeUndefined();
    expect(renders().at(-1)).toEqual(["StartScreen", { kind: "failed", message: "the first page could not be prepared" }]);
    expect(logged).toHaveBeenCalledWith("[desktop] start failed:", error);
  });

  it("before React has drawn anything, shows its reason in place of the page, and logs it", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("The local database could not be opened: no space");
    showStartFailure(error);
    expect(page.body.textContent).toBe("UNIIVERSE could not start: The local database could not be opened: no space");
    expect(logged).toHaveBeenCalledWith("[desktop] start failed:", error);
    showStartFailure("a thrown string");
    expect(page.body.textContent).toBe("UNIIVERSE could not start: a thrown string");
  });
});

/** A text as React's server renderer writes it. */
const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
/** The session screen last drawn: its kind and reason. */
const lastSession = () => {
  const view = (renders().at(-1) as [string, StartView] | undefined)?.[1];
  return view && "kind" in view && view.kind === "session" ? { screen: view.screen, ...(view.reason ? { reason: view.reason } : {}) } : null;
};
/** The session screen's actions, as the last render gave them. */
const sessionActions = () => (nodes.at(-1) as ReactElement<{ actions: { session: Record<string, () => void> } }>).props.actions.session;
/** The times (ms on the fake clock) at which the check was asked. */
const checksAt: number[] = [];
const COPY_STEPS = ["readCopyFinding", "chooseStore", "windowCopyDeps", "openCopy", "openDesktopDb"];

describe("the start's decision (K1), from the status", () => {
  it("row 5 with the notice: accountEnded first, with Continue to the sign-in; nothing of the copy is asked", async () => {
    shell.status = { ...COMMON, state: "none", notice: "accountEnded" };
    await start();
    expect(lastSession()).toEqual({ screen: "accountEnded" });
    expect(steps().filter((step) => COPY_STEPS.includes(step) || step === "refusingDb")).toEqual([]);
    sessionActions().continue!();
    await settle();
    expect(log.slice(-5)).toEqual([["setDesktopSession", null], ["refusingDb"], ["setDbHandle", true], ["prepareInitial", { at: "/login" }], ["render", ["DesktopApp", "initial"]]]);
  });

  it.each([
    ["none", { state: "none" }],
    ["ended", { state: "ended", userId: ACCOUNT, endedAt: 5 }],
  ])("signed out (%s): the refusing database and the first page through the gate; no copy, no check, nothing of the disk", async (_name, status) => {
    shell.status = { ...COMMON, ...status, copy: "disk" };
    await start();
    expect(steps()).toEqual(["createRoot", "copy", "sessionStatus", "setFolderMode", "noticeShown", "setDesktopSession", "refusingDb", "setDbHandle", "prepareInitial", "render"]);
    expect(log.find(([step]) => step === "setDesktopSession")).toEqual(["setDesktopSession", null]);
  });

  it.each([
    ["a status that cannot be read: credentialStore", () => (inputs.sessionStatus = async () => Promise.reject(new NativeError("credentialStore", "no store"))), "credentialStore"],
    ["a newer app's record: updateNeeded", () => (shell.status = { ...COMMON, state: "newer" }), "updateNeeded"],
    ["a snapshot that does not parse: updateNeeded", () => (shell.status = live({ snapshot: { ...SNAPSHOT, role: "member" } })), "updateNeeded"],
    ["an unreadable copy: storage", () => (folder.finding = { state: "unreadable" }), "storage"],
    ["a copy sealed for another account: foreignCopy, nothing opened", () => (folder.finding = { state: "sealed", account: "another" }), "foreignCopy"],
    ["a copy sealed for none: foreignCopy, nothing opened", () => (folder.finding = { state: "sealed", account: null }), "foreignCopy"],
  ])("%s", async (_name, arrange, screen) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    arrange();
    await start();
    expect(lastSession()).toEqual({ screen });
    expect(steps().filter((step) => ["openCopy", "openDesktopDb", "refusingDb", "prepareInitial"].includes(step))).toEqual([]);
  });

  it("426 from the check: the update screen, and nothing opened", async () => {
    shell.checked = live({ refreshed: false, outdated: true });
    await start();
    expect(lastSession()).toEqual({ screen: "updateNeeded" });
    expect(steps()).not.toContain("openCopy");
  });

  it("the check's 401: signed out, the copy hidden and unopened", async () => {
    shell.checked = { ...COMMON, state: "ended", userId: ACCOUNT, endedAt: 9, copy: "disk" };
    await start();
    expect(steps().slice(-5)).toEqual(["setDesktopSession", "refusingDb", "setDbHandle", "prepareInitial", "render"]);
    expect(steps()).not.toContain("openCopy");
  });

  it("decides rows 11-13 from the check's fresh session, never the stored one", async () => {
    shell.status = live({ snapshot: null });
    shell.checked = live({ refreshed: true, snapshot: { ...SNAPSHOT, mustChangePassword: true } });
    await start();
    // Row 11: the refusing database, with the session, so the gate allows only /welcome and /privacy.
    expect(log.slice(-6).map(([step, value]) => (step === "setDesktopSession" ? [step, (value as { mustChangePassword: boolean }).mustChangePassword] : [step]))).toEqual([["setDesktopSession", true], ["setServerFacts"], ["refusingDb"], ["setDbHandle"], ["prepareInitial"], ["render"]]);
    expect(steps()).not.toContain("openCopy");
  });

  it("row 12: setup on the website, with no copy; Open the website opens its /welcome, and Continue loads the start page again as a new document (8v)", async () => {
    shell.checked = live({ refreshed: true, snapshot: { ...SNAPSHOT, playerId: "p-1", setupComplete: false } });
    await start();
    expect(lastSession()).toEqual({ screen: "setupOnWebsite" });
    expect(sessionScreen("setupOnWebsite").actions).toEqual(["openWebsite", "continue", "signOut"]);
    expect(steps()).not.toContain("openCopy");
    sessionActions().openWebsite!();
    expect(log.at(-1)).toEqual(["openWebsite", "/welcome"]);
    sessionActions().continue!();
    expect(log.at(-1)).toEqual(["loadDocument", "/"]);
    // Nothing of the copy, and no session to watch: the app is not mounted.
    expect(steps()).not.toContain("openCopy");
    expect(watching.started).toEqual([]);
  });

  it("row 13, Disk only: the notice before the first copy; Continue marks it shown, then opens the copy", async () => {
    folder.noticeShown = false;
    await start();
    expect(lastSession()).toEqual({ screen: "encryptionNotice" });
    expect(steps()).not.toContain("openCopy");
    sessionActions().continue!();
    await settle();
    expect(steps().slice(steps().indexOf("markNoticeShown"))).toEqual(["markNoticeShown", "chooseStore", "windowCopyDeps", "openCopy", "opened", "openDesktopDb", "setDbHandle", "session", "setDesktopSession", "setServerFacts", "prepareInitial", "render", "started"]);
  });

  it("a copy the lifecycle finds sealed for another account stops with foreignCopy, as row 9 does", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    opening.run = async () => Promise.reject(new CopyStop("foreign", null, null, "kept"));
    await start();
    expect(lastSession()).toEqual({ screen: "foreignCopy" });
    expect(steps()).not.toContain("openDesktopDb");
  });

  it("shows the mid-session line under the page in a Disk process whose reading refused (§5.4)", async () => {
    shell.checked = live({ refreshed: true, changed: true, reason: "suspended" });
    await start();
    expect((renders().at(-1) as unknown[]).at(-1)).toEqual(["ProtectionNotices", {}]);
    expect(protectionNow()?.changed).toBe("suspended");
    const html = renderToStaticMarkup(createElement(ProtectionNotices));
    expect(html).toContain('data-testid="protection-changed" data-change="suspended"');
    expect(html).toContain(escapeHtml(CHANGED_LINES.suspended));
  });
});

describe("the session while the app is open (8v)", () => {
  it("is watched once the app is mounted with the copy: the record's account, its end and the check's session", async () => {
    shell.checked = live({ refreshed: true, expiresAt: 1_766_150_000_000 });
    await start();
    expect(watching.started).toHaveLength(1);
    expect(watching.started[0]!.session).toEqual({ userId: ACCOUNT, expiresAt: 1_766_150_000_000, snapshot: SNAPSHOT });
    // After the first page: the app is on screen before anything can take it away.
    expect(steps().at(-1)).toBe("started");
  });

  it("asks native's status through the start's own inputs, loads the sign-in, and reloads the page, as the watch decides", async () => {
    await start();
    const { deps } = watching.started[0]!;
    log.length = 0;
    await deps.status!({ refresh: true });
    expect(log).toEqual([["sessionStatus", true]]);
    log.length = 0;
    deps.toSignIn!();
    expect(log).toEqual([["toSignIn"]]);
    log.length = 0;
    deps.reload!();
    expect(log).toEqual([["reloadWindow"]]);
  });

  it("is checked at once when native reports the session ended (an action call's 401 for its token)", async () => {
    await start();
    expect(watching.signedOut).toHaveLength(1);
    watching.signedOut[0]!();
    expect(watching.checks).toBe(1);
  });

  it("is watched on the password step too (row 11), with the check's session", async () => {
    const temporary = { ...SNAPSHOT, mustChangePassword: true };
    shell.checked = live({ refreshed: true, snapshot: temporary });
    await start();
    expect(steps()).not.toContain("openCopy");
    expect(watching.started.map(({ session }) => session)).toEqual([{ userId: ACCOUNT, expiresAt: 2, snapshot: temporary }]);
    expect(watching.signedOut).toHaveLength(1);
  });

  it("is watched only after Continue on the notice, once the app is mounted", async () => {
    folder.noticeShown = false;
    await start();
    expect(watching.started).toEqual([]);
    sessionActions().continue!();
    await settle();
    expect(watching.started).toHaveLength(1);
  });

  it.each([
    ["signed out", () => (shell.status = { ...COMMON, state: "none" })],
    ["a stop screen", () => (folder.finding = { state: "unreadable" })],
    ["the check's 401", () => (shell.checked = { ...COMMON, state: "ended", userId: ACCOUNT, endedAt: 9, copy: "disk" })],
    ["a copy that stops the start", () => (opening.run = async () => Promise.reject(new CopyStop("busy", { stage: "open", message: "held" }, "copy-1", "kept")))],
  ])("is not watched where no app is mounted for a live session: %s", async (_name, arrange) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    arrange();
    await start();
    expect(watching.started).toEqual([]);
    expect(watching.signedOut).toEqual([]);
  });
});

describe("nothing dragged out of the window (RV-G2-C2)", () => {
  /** A dragstart on `target`, through the document's dragstart listeners, as the web view dispatches it: the document's capture listeners first. */
  const dragStart = (target: unknown) => {
    const event = { type: "dragstart", target, prevented: 0, preventDefault: () => void (event.prevented += 1) };
    for (const { type, listener } of [...listeners]) if (type === "dragstart") listener(event);
    return event;
  };
  /** Stand-ins for what a drag can start on: an image, a link, a selection's text. */
  const TARGETS = [{ localName: "img" }, { localName: "a", getAttribute: () => "/team" }, { nodeType: 3, textContent: "a selection" }];

  it("cancels every dragstart in the page: one listener on the document, in the capture phase, so before the page's own handlers, added before the root", async () => {
    await start();
    expect(listeners.filter(({ type }) => type === "dragstart").map(({ capture, at }) => ({ capture, at }))).toEqual([{ capture: true, at: 0 }]);
    expect(log[0]?.[0]).toBe("createRoot");
    for (const target of TARGETS) expect(dragStart(target).prevented).toBe(1);
  });

  it.each([
    ["a signed-out start", () => void (shell.status = { ...COMMON, state: "none" })],
    ["a start blocked by its protection", () => void (shell.status = { ...COMMON, state: "blocked", reason: "protection" })],
    ["a start whose status cannot be read", () => void (inputs.sessionStatus = async () => Promise.reject(new NativeError("credentialStore", "no store")))],
  ])("does so whatever the start shows: %s", async (_name, arrange) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    arrange();
    await start();
    expect(listeners.filter(({ type }) => type === "dragstart")).toHaveLength(1);
    for (const target of TARGETS) expect(dragStart(target).prevented).toBe(1);
  });
});

describe("the sign-out on the page (8u; K2)", () => {
  it("takes the sign-out forms' submits before anything else: one listener on the document, in the capture phase, added before the root, with the drags' alone beside it (RV-G2-C2)", async () => {
    await start();
    expect(listeners.map(({ type, capture, at }) => ({ type, capture, at }))).toEqual([
      { type: "submit", capture: true, at: 0 },
      { type: "dragstart", capture: true, at: 0 },
    ]);
    expect(log[0]?.[0]).toBe("createRoot");
  });

  it("signs out through native when a sign-out form posts: the watch stopped, signingOut, then native's sign_out, with nothing before it; still here 15 s later, signOutUnfinished, whose button signs out again", async () => {
    vi.useFakeTimers();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    shell.signOut = { restarting: true };
    await start();
    expect(watching.started).toHaveLength(1);
    const before = log.length;
    const event = submit("/api/auth/logout");
    await settle();
    expect(event.prevented).toBe(1);
    expect(log.slice(before)).toEqual([["stopWatch"], ["render", ["StartScreen", { kind: "session", screen: "signingOut" }]], ["signOut"]]);
    // One at a time: a second submit while it runs changes nothing.
    expect(submit("/api/auth/logout").prevented).toBe(1);
    await settle();
    expect(steps().filter((step) => step === "signOut")).toHaveLength(1);
    // Native restarts the app (K2): the screen stays until it does.
    await vi.advanceTimersByTimeAsync(14_999);
    expect(lastSession()).toEqual({ screen: "signingOut" });
    await vi.advanceTimersByTimeAsync(1);
    expect(lastSession()).toEqual({ screen: "signOutUnfinished" });
    expect(logged).toHaveBeenCalledWith("[desktop] sign-out: the app did not restart within 15 s");
    sessionActions().signOut!();
    await settle();
    expect(steps().filter((step) => step === "signOut")).toHaveLength(2);
    expect(lastSession()).toEqual({ screen: "signingOut" });
    expect(steps()).not.toContain("loadDocument");
  });

  it("goes to the sign-in, in a new document, when the shell does not restart (the test flavor's stand-in)", async () => {
    await start();
    const before = log.length;
    submit("/api/auth/logout");
    await settle();
    expect(log.slice(before).filter(([step]) => step !== "render")).toEqual([["stopWatch"], ["signOut"], ["loadDocument", "/login"]]);
  });

  it("prevents a form's POST to another of the app's /api addresses, with no sign-out; leaves a page's own form and another origin's alone", async () => {
    await start();
    const before = log.length;
    expect(submit("/api/auth/sign-in").prevented).toBe(1);
    expect(submit("tauri://localhost/api").prevented).toBe(1);
    expect(submit("/settings").prevented).toBe(0);
    expect(submit("https://elsewhere.invalid/api/auth/logout").prevented).toBe(0);
    await settle();
    expect(log.slice(before)).toEqual([]);
  });
});

describe("the drive's protection on the page (8u; encryption-gate.md §5.2-5.4)", () => {
  const MEMORY_COPY = { store: "memory", client: "client", report: { type: "uniiverse:db-ready", mode: "memory", applied: [], checkMs: 2 } };
  const OPENS = PROTECTION_REASONS.filter((reason) => PROTECTION_ADVICE.removedOpensPanel(reason));

  it("opens the panel by itself for off and decrypting alone", () => {
    expect(OPENS).toEqual(["off", "decrypting"]);
  });

  it.each(OPENS)("a Memory start that removed the copy for %s opens the panel once the app is mounted, reading native's status again for its text; a later document of the process does not", async (reason) => {
    shell.status = live({ copy: undefined, removed: true, reason, drive: "D" });
    shell.checked = live({ copy: undefined, refreshed: true, removed: true, reason, drive: "D" });
    opening.run = async () => MEMORY_COPY;
    await start();
    await settle();
    const rendered = log.findIndex(([step]) => step === "render");
    expect(log.slice(rendered + 1).filter(([step]) => step === "sessionStatus")).toEqual([["sessionStatus", false]]);
    expect(protectionNow()).toMatchObject({ mode: "memory", removed: true, removedReason: reason, removedDrive: "D", panel: { open: true, read: { reason, drive: "D" } } });
    // The sign-in's new document, or a reload, in the same process: the panel stays closed.
    resetProtection();
    await start();
    await settle();
    expect(protectionNow()).toMatchObject({ removed: true, removedReason: reason, panel: { open: false } });
  });

  it.each<[string, Record<string, unknown>]>([
    ...PROTECTION_REASONS.filter((reason) => !OPENS.includes(reason)).map((reason): [string, Record<string, unknown>] => [`a Memory start that removed the copy for ${reason}`, { copy: undefined, removed: true, reason }]),
    ["a Memory start that removed nothing", { copy: undefined, reason: "off" }],
    ["a Disk start", {}],
  ])("%s leaves the panel closed", async (_name, fields) => {
    shell.status = live(fields);
    shell.checked = live({ ...fields, refreshed: true });
    if ("copy" in fields) opening.run = async () => MEMORY_COPY;
    await start();
    await settle();
    expect(protectionNow()?.panel.open).toBe(false);
    expect(log.filter(([step, refresh]) => step === "sessionStatus" && !refresh)).toHaveLength(1);
  });

  it("hears of a change mid-session from each status the watch reads, and keeps its line; the panel reads native's status again as it opens, never the server", async () => {
    await start();
    expect(protectionNow()).toMatchObject({ mode: "disk", changed: null, panel: { open: false } });
    shell.checked = live({ refreshed: true, changed: true, reason: "locked", drive: "D" });
    await watching.started[0]!.deps.status!({ refresh: true });
    expect(protectionNow()).toMatchObject({ mode: "disk", changed: "notConfirmed", reason: "locked", drive: "D" });
    // A later reading without it: the line stays, as native keeps the change until the app restarts.
    shell.status = live();
    await watching.started[0]!.deps.status!({ refresh: false });
    expect(protectionNow()).toMatchObject({ changed: "notConfirmed", reason: null, drive: null });
    log.length = 0;
    openProtectionPanel();
    await settle();
    expect(log).toEqual([["sessionStatus", false]]);
    expect(protectionNow()?.panel).toEqual({ open: true, read: { reason: null, drive: null } });
  });

  it.each([
    ["the protection (8ab)", "protection"],
    ["its data folder (8o)", "dataFolder"],
  ])("row 3, a start blocked by %s: its stop screen; no copy, no check, nothing watched", async (_name, reason) => {
    shell.status = { ...COMMON, state: "blocked", reason };
    await start();
    expect(lastSession()).toEqual({ screen: reason });
    expect(steps().filter((step) => [...COPY_STEPS, "refusingDb", "prepareInitial"].includes(step))).toEqual([]);
    expect(log.filter(([step, refresh]) => step === "sessionStatus" && refresh)).toEqual([]);
    expect(watching.started).toEqual([]);
  });
});

describe("a start in Memory (K17)", () => {
  it.each([
    ["a missing copy", undefined],
    ["a null copy", null],
    ["an unknown copy", "Disk"],
  ])("%s gives Memory: the private file system taken away, no seal read, no notice, the copy in memory with §5.1's line", async (_name, copy) => {
    vi.useFakeTimers();
    shell.status = live({ copy });
    shell.checked = live({ copy, refreshed: true });
    folder.noticeShown = false;
    let opened!: (copy: unknown) => void;
    opening.run = () => new Promise((resolve) => (opened = resolve));
    const started = start();
    await vi.advanceTimersByTimeAsync(1500);
    expect(steps()).toEqual(["createRoot", "copy", "sessionStatus", "setFolderMode", "hideWindowOpfs", "sessionStatus", "chooseStore", "windowCopyDeps", "openCopy", "render"]);
    expect(log.find(([step]) => step === "setFolderMode")).toEqual(["setFolderMode", "memory"]);
    expect(log.find(([step]) => step === "chooseStore")).toEqual(["chooseStore", "memory", undefined]);
    expect(renders().at(-1)).toEqual(["StartScreen", { kind: "stage", stage: "opening", slow: false, memory: true }]);
    opened({ store: "memory", client: "client", report: { type: "uniiverse:db-ready", mode: "memory", applied: [], checkMs: 2 } });
    await started;
    expect(log.at(-1)).toEqual(["started", { marks: expect.any(Object), copy: { store: "memory", created: true, applied: [], checkMs: 2 } }]);
  });
});

describe("connectionNeeded (ADR 0022 decisions 1 and 2)", () => {
  /** Runs the start with every check failing as `failure`, recording when each was asked. */
  async function failingStart(failure: unknown) {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    checksAt.length = 0;
    const begun = Date.now();
    inputs.sessionStatus = async ({ refresh }: { refresh: boolean }) => {
      log.push(["sessionStatus", refresh]);
      if (!refresh) return shell.status;
      checksAt.push(Date.now() - begun);
      if (shell.checkHangs) return new Promise(() => {});
      if (failure) throw failure;
      return shell.checked;
    };
    await start();
    await settle();
    return begun;
  }

  it.each([
    ["no connection", new NativeError("unreachable", "x"), "noConnection"],
    ["no answer in time", new NativeError("noAnswer", "x"), "noAnswer"],
    ["an answer that is not the server's", new NativeError("badResponse", "x"), "notServer"],
  ])("shows %s in decision 2's words, with Try again and Sign out on this PC", async (_name, failure, reason) => {
    await failingStart(failure);
    expect(lastSession()).toEqual({ screen: "connectionNeeded", reason });
    expect(sessionScreen("connectionNeeded", reason as ConnectionReason)).toEqual({ title: expect.any(String), body: [CONNECTION_MESSAGES[reason as ConnectionReason]], actions: ["tryAgain", "signOut"] });
  });

  it("gives no answer in 15 s as no answer in time", async () => {
    shell.checkHangs = true;
    vi.useFakeTimers();
    const started = start();
    await vi.advanceTimersByTimeAsync(14_999);
    expect(renders()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await started;
    expect(lastSession()).toEqual({ screen: "connectionNeeded", reason: "noAnswer" });
  });

  it("tries again by itself after 5, 10, 20 and 40 s, then every 60 s until 10 minutes have passed, then every 5 minutes", async () => {
    await failingStart(new NativeError("unreachable", "x"));
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    const gaps = checksAt.slice(1).map((at, i) => at - checksAt[i]!);
    expect(gaps.slice(0, 4)).toEqual([5_000, 10_000, 20_000, 40_000]);
    // From the first failure (0 ms): 75 s spent on the first four, then 60 s apart until 600 s.
    const minute = gaps.slice(4).filter((gap) => gap === 60_000).length;
    expect(gaps.slice(4, 4 + minute).every((gap) => gap === 60_000)).toBe(true);
    expect(checksAt[4 + minute]! - checksAt[0]!).toBeGreaterThanOrEqual(600_000);
    expect(checksAt[4 + minute - 1]! - checksAt[0]!).toBeLessThan(600_000);
    expect(gaps.slice(4 + minute).every((gap) => gap === 300_000)).toBe(true);
    expect(gaps.slice(4 + minute).length).toBeGreaterThan(0);
  });

  it("tries at once on Try again, on restore and on the online event, at most once every 10 s", async () => {
    await failingStart(new NativeError("unreachable", "x"));
    expect(checksAt).toEqual([0]);
    // Try again 3 s after the first attempt: held until 10 s after it, in place of the 5 s attempt.
    await vi.advanceTimersByTimeAsync(3_000);
    sessionActions().tryAgain!();
    await settle();
    expect(checksAt).toEqual([0]);
    await vi.advanceTimersByTimeAsync(7_000);
    expect(checksAt).toEqual([0, 10_000]);
    // The window restored 5 s after that attempt: held until 20 s, where the next attempt by itself is; one attempt there.
    await vi.advanceTimersByTimeAsync(5_000);
    for (const listener of windowSide.listeners) listener();
    await settle();
    expect(checksAt).toEqual([0, 10_000]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(checksAt).toEqual([0, 10_000, 20_000]);
    // The online event 11 s after it: at once; again 1 s later: held for 9 s, ahead of the 40 s wait.
    await vi.advanceTimersByTimeAsync(11_000);
    for (const listener of windowSide.listeners) listener();
    await settle();
    expect(checksAt).toEqual([0, 10_000, 20_000, 31_000]);
    await vi.advanceTimersByTimeAsync(1_000);
    for (const listener of windowSide.listeners) listener();
    await settle();
    await vi.advanceTimersByTimeAsync(8_999);
    expect(checksAt).toEqual([0, 10_000, 20_000, 31_000]);
    await vi.advanceTimersByTimeAsync(1);
    expect(checksAt).toEqual([0, 10_000, 20_000, 31_000, 41_000]);
  });

  it("goes on with the start once the check answers, and stops trying", async () => {
    let fail = true;
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    inputs.sessionStatus = async ({ refresh }: { refresh: boolean }) => {
      log.push(["sessionStatus", refresh]);
      if (refresh && fail) throw new NativeError("noAnswer", "x");
      return refresh ? shell.checked : shell.status;
    };
    await start();
    await settle();
    fail = false;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(steps()).toContain("openCopy");
    expect(renders().at(-1)).toEqual([["DesktopApp", ["RootLayout", "initial", "rootMetadata"], "initial"], ["CopyNotices", { restart: "function" }], ["ProtectionNotices", {}]]);
    const asked = log.filter(([step, refresh]) => step === "sessionStatus" && refresh).length;
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(log.filter(([step, refresh]) => step === "sessionStatus" && refresh).length).toBe(asked);
    expect(windowSide.listeners).toEqual([]);
  });

  it("Sign out on this PC calls native's sign_out with no network call before it, stops trying, then goes to the sign-in", async () => {
    await failingStart(new NativeError("unreachable", "x"));
    const before = log.length;
    sessionActions().signOut!();
    await settle();
    expect(log.slice(before).filter(([step]) => step !== "render")).toEqual([["signOut"], ["loadDocument", "/login"]]);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(checksAt).toEqual([0]);
  });

  it("Sign out on this PC never waits on a check in flight", async () => {
    await failingStart(new NativeError("unreachable", "x"));
    shell.checkHangs = true;
    await vi.advanceTimersByTimeAsync(6_000);
    expect(checksAt).toEqual([0, 5_000]);
    const before = log.length;
    sessionActions().signOut!();
    await settle();
    expect(log.slice(before).filter(([step]) => step !== "render")).toEqual([["signOut"], ["loadDocument", "/login"]]);
    // The check's 15 s limit passes with nothing drawn over the sign-out.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(lastSession()).toEqual({ screen: "signingOut" });
    expect(checksAt).toEqual([0, 5_000]);
  });

  it("Sign out on this PC: a restart leaves the screen to native; still here 15 s later, signOutUnfinished, whose action signs out again (K2)", async () => {
    shell.signOut = { restarting: true };
    await failingStart(new NativeError("unreachable", "x"));
    sessionActions().signOut!();
    await settle();
    expect(lastSession()).toEqual({ screen: "signingOut" });
    expect(steps()).not.toContain("loadDocument");
    await vi.advanceTimersByTimeAsync(14_999);
    expect(lastSession()).toEqual({ screen: "signingOut" });
    await vi.advanceTimersByTimeAsync(1);
    expect(lastSession()).toEqual({ screen: "signOutUnfinished" });
    sessionActions().signOut!();
    await settle();
    expect(steps().filter((step) => step === "signOut")).toHaveLength(2);
    expect(lastSession()).toEqual({ screen: "signingOut" });
    expect(checksAt).toEqual([0]);
  });

  it("Sign out on this PC: a failure says so, and its action tries again", async () => {
    shell.signOut = new NativeError("credentialStore", "no store");
    await failingStart(new NativeError("unreachable", "x"));
    sessionActions().signOut!();
    await settle();
    expect(lastSession()).toEqual({ screen: "signOutUnfinished" });
    expect(sessionScreen("signOutUnfinished").actions).toEqual(["signOut"]);
    shell.signOut = { restarting: false };
    sessionActions().signOut!();
    await settle();
    expect(steps().filter((step) => step === "signOut")).toHaveLength(2);
    expect(log.at(-1)).toEqual(["loadDocument", "/login"]);
    expect(checksAt).toEqual([0]);
  });
});

describe("the browser tests' rule for a start's line (e2e/start-marks.ts)", () => {
  /**
   * The start, its copy open after `fetched` ms and its first page prepared after `prepared`: the
   * marks it reports (__desktopBoot's), and its stage lines as e2e/copy-lifecycle.spec.ts records
   * them (watchStart), with when each was drawn (ms from the start).
   */
  async function timedStart(fetched: number, prepared: number) {
    vi.useFakeTimers();
    opening.run = () => new Promise((resolve) => setTimeout(() => resolve(OPENED), fetched));
    held.page = new Promise((resolve) => setTimeout(() => resolve("initial"), prepared));
    const started = start();
    const lines: SeenEntry[] = [];
    for (let at = 1; at <= prepared + 1; at++) {
      const before = renders().length;
      await vi.advanceTimersByTimeAsync(1);
      for (const [name, view] of renders().slice(before) as Array<[string, StartView]>) {
        if (name === "StartScreen" && view.kind === "stage") lines.push({ kind: "start-stage", detail: typeof view.stage === "object" ? `replacing-${view.stage.replacing}` : view.stage, at });
      }
    }
    await started;
    const [, report] = log.find(([step]) => step === "started") as [string, { marks: { fetched: number; opened: number; prepared: number } }];
    return { marks: report.marks, lines };
  }

  it("lets the line be drawn at 1.5 s when the copy opened before then and the first page after: the run that failed (fetched 1406 ms, prepared 1863 ms)", async () => {
    const { marks, lines } = await timedStart(1406, 1863);
    expect(marks).toMatchObject({ fetched: 1406, prepared: 1863 });
    // The start had not ended at 1.5 s, so its screen drew the line while the first page was
    // prepared, as K6 wants; the app followed once the page was.
    expect(lines).toEqual([{ kind: "start-stage", detail: "opening", at: 1500 }]);
    expect(renders().at(-1)).toEqual([["DesktopApp", ["RootLayout", "initial", "rootMetadata"], "initial"], ["CopyNotices", { restart: "function" }], ["ProtectionNotices", {}]]);
    expect(linesOfAQuickStart(marks, lines)).toEqual([]);
  });

  it("finds any line drawn by a start that ended before 1.4 s, which draws none", async () => {
    const { marks, lines } = await timedStart(900, 1399);
    expect(marks).toMatchObject({ fetched: 900, prepared: 1399 });
    expect(lines).toEqual([]);
    const line: SeenEntry = { kind: "start-stage", detail: "opening", at: 1500 };
    expect(linesOfAQuickStart(marks, [line])).toEqual([line]);
    // Only the stage line is the rule's: a toast or a stop screen has rules of its own.
    expect(linesOfAQuickStart(marks, [{ kind: "toast", detail: "a toast", at: 1200 }])).toEqual([]);
  });

  it("judges only starts that ended well before the start screen's delay: its timer starts a little after the start's beginning, from which the marks count", () => {
    expect(QUICK_START_MS).toBeLessThan(START_SCREEN_DELAY_MS);
    const line: SeenEntry = { kind: "start-stage", detail: "opening", at: 1500 };
    expect(linesOfAQuickStart({ prepared: QUICK_START_MS - 0.1 }, [line])).toEqual([line]);
    expect(linesOfAQuickStart({ prepared: QUICK_START_MS }, [line])).toEqual([]);
  });
});
