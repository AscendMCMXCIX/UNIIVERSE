// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installSignOutForms, RESTART_LIMIT_MS, signOutFlow, submitTarget, type SignOutDeps } from "./sign-out";
import { startInputs } from "./start-inputs";

/*
  8u (PLAN-phase8; K2; desktop-session.md §3.13, local-protection.md §3.4): the page's sign-out. The
  sign-out forms (the account menu's, the account screen's, Settings') post to /api/auth/logout,
  which the website's server answers: in the app, a capture-phase listener takes such a submit,
  prevents it and signs out through native's sign_out, before anything else of the page runs; any
  other POST to the app's /api/ is prevented, since nothing serves it; everything else is left as it
  was, React's function-action forms included. The page's own origin here is jsdom's
  (http://localhost:3000), as the app's is tauri://localhost or https://tauri.localhost.
*/

/** What happened, in order: the listener's sign-out, native's commands, storage calls, the page's later handlers. */
let log: string[];
const uninstallers: Array<() => void> = [];

/** A form in the document, with its attributes and a submit button with its own; returns both. */
function form(attributes: Record<string, string>, button: Record<string, string> = {}, tag: "button" | "input" = "button") {
  const element = document.createElement("form");
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  const submit = document.createElement(tag);
  submit.setAttribute("type", "submit");
  for (const [name, value] of Object.entries(button)) submit.setAttribute(name, value);
  element.append(submit);
  document.body.append(element);
  return { element, submit };
}

/**
 * Submits `element` as a person does, with `submitter` (requestSubmit fires the submit event), and
 * says what the page's own later handler saw: whether the default was already prevented, and that it
 * ran at all (propagation not stopped). It then prevents the default itself, as React's handlers do
 * for their function actions: jsdom would otherwise try to navigate, which it does not implement.
 */
function submit(element: HTMLFormElement, submitter?: HTMLElement): { reached: boolean; prevented: boolean | null } {
  const seen = { reached: false, prevented: null as boolean | null };
  const later = (event: Event) => {
    seen.reached = true;
    seen.prevented = event.defaultPrevented;
    log.push("page:onSubmit");
    event.preventDefault();
  };
  element.addEventListener("submit", later);
  try {
    element.requestSubmit(submitter);
  } finally {
    element.removeEventListener("submit", later);
  }
  return seen;
}

/** The listener, with a sign-out that records itself. */
function listen(): { signOuts: () => number } {
  let count = 0;
  uninstallers.push(
    installSignOutForms(document, () => {
      count += 1;
      log.push("signOut");
    }),
  );
  return { signOuts: () => count };
}

beforeEach(() => {
  log = [];
  document.body.replaceChildren();
});

afterEach(() => {
  for (const uninstall of uninstallers.splice(0)) uninstall();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  delete (navigator as { storage?: unknown }).storage;
});

describe("the submit listener (installSignOutForms)", () => {
  it("takes a POST to the app's own /api/auth/logout: prevents it, signs out once, and leaves the page's own handlers to run", () => {
    const listener = listen();
    for (const action of ["/api/auth/logout", "http://localhost:3000/api/auth/logout", "/api/auth/logout?next=%2F", "/api/auth/../auth/logout"]) {
      const { element, submit: button } = form({ action, method: "post" });
      expect(submit(element, button), action).toEqual({ reached: true, prevented: true });
    }
    expect(listener.signOuts()).toBe(4);
    // The sign-out runs before the page's own onSubmit (the account menu's markAccountChange and announceAccountChange).
    expect(log.slice(0, 2)).toEqual(["signOut", "page:onSubmit"]);
  });

  it("reads the method and the address from the submitter's formmethod and formaction when it has them, else from the form's", () => {
    const listener = listen();
    // The button's own target: a sign-out from a form that posts elsewhere, or is a GET.
    const fromButton = form({ action: "/settings", method: "get" }, { formaction: "/api/auth/logout", formmethod: "post" });
    expect(submit(fromButton.element, fromButton.submit)).toEqual({ reached: true, prevented: true });
    expect(listener.signOuts()).toBe(1);
    // An input as the submitter, the same.
    const fromInput = form({ action: "/settings" }, { formaction: "/api/auth/logout", formmethod: "POST" }, "input");
    expect(submit(fromInput.element, fromInput.submit)).toEqual({ reached: true, prevented: true });
    expect(listener.signOuts()).toBe(2);
    // The button's formaction names another API route: prevented, no sign-out.
    const elsewhere = form({ action: "/api/auth/logout", method: "post" }, { formaction: "/api/team" });
    expect(submit(elsewhere.element, elsewhere.submit)).toEqual({ reached: true, prevented: true });
    // The button's formmethod is GET: left alone, whatever the form says.
    const asGet = form({ action: "/api/auth/logout", method: "post" }, { formmethod: "get" });
    expect(submit(asGet.element, asGet.submit)).toEqual({ reached: true, prevented: false });
    // A button with neither: the form's own.
    const plain = form({ action: "/api/auth/logout", method: "post" });
    expect(submit(plain.element, plain.submit)).toEqual({ reached: true, prevented: true });
    // No submitter (requestSubmit() alone): the form's own.
    const none = form({ action: "/api/auth/logout", method: "post" });
    expect(submit(none.element)).toEqual({ reached: true, prevented: true });
    expect(listener.signOuts()).toBe(4);
  });

  it("goes by the attributes, not the form's named controls: an input named action or method changes nothing", () => {
    const listener = listen();
    const { element, submit: button } = form({ action: "/api/auth/logout", method: "post" });
    for (const name of ["action", "method"]) {
      const shadow = document.createElement("input");
      shadow.name = name;
      shadow.value = "/somewhere";
      element.prepend(shadow);
    }
    expect(submit(element, button)).toEqual({ reached: true, prevented: true });
    expect(listener.signOuts()).toBe(1);
  });

  it("prevents any other POST to the app's own /api, and signs out for none of them", () => {
    const listener = listen();
    for (const action of ["/api/team", "/api", "/api/", "/api/auth/logout/", "/api/auth/logout2", "/api/desktop/session"]) {
      const { element, submit: button } = form({ action, method: "post" });
      expect(submit(element, button), action).toEqual({ reached: true, prevented: true });
    }
    expect(listener.signOuts()).toBe(0);
  });

  it("leaves alone a GET, a dialog, another origin, a path outside /api and a form with no action", () => {
    const listener = listen();
    for (const [attributes, why] of [
      [{ action: "/api/auth/logout" }, "a GET (the default method)"],
      [{ action: "/api/auth/logout", method: "get" }, "a GET"],
      [{ action: "/api/auth/logout", method: "dialog" }, "a dialog"],
      [{ action: "/api/auth/logout", method: "nonsense" }, "an unknown method, read as GET"],
      [{ action: "https://elsewhere.example/api/auth/logout", method: "post" }, "another origin"],
      [{ action: "http://localhost:3001/api/auth/logout", method: "post" }, "another port"],
      [{ action: "/apiary", method: "post" }, "a path that only starts with api"],
      [{ action: "/settings", method: "post" }, "an app page"],
      [{ method: "post" }, "no action: the document's own address"],
    ] as const) {
      const { element, submit: button } = form(attributes);
      expect(submit(element, button), why).toEqual({ reached: true, prevented: false });
    }
    expect(listener.signOuts()).toBe(0);
  });

  it("leaves React's function-action forms alone: their javascript: action, on the form or on the button", () => {
    const listener = listen();
    // React 19 writes this action for a form or a button whose action is a function, and prevents the default itself.
    const reactAction = "javascript:throw new Error('A React form was unexpectedly submitted. If you called form.submit() manually, consider using form.requestSubmit() instead.')";
    const onForm = form({ action: reactAction, method: "post" });
    expect(submit(onForm.element, onForm.submit)).toEqual({ reached: true, prevented: false });
    const onButton = form({ action: "/api/auth/logout", method: "post" }, { formaction: reactAction });
    expect(submit(onButton.element, onButton.submit)).toEqual({ reached: true, prevented: false });
    expect(listener.signOuts()).toBe(0);
  });

  it("listens in the capture phase on the document: a form's own handler that stops the event's propagation is too late to hide it", () => {
    const listener = listen();
    const { element, submit: button } = form({ action: "/api/auth/logout", method: "post" });
    let prevented: boolean | null = null;
    element.addEventListener(
      "submit",
      (event) => {
        prevented = event.defaultPrevented;
        event.stopPropagation();
        event.preventDefault();
      },
      true,
    );
    element.requestSubmit(button);
    expect(prevented).toBe(true);
    expect(listener.signOuts()).toBe(1);
  });

  it("is gone once uninstalled", () => {
    let count = 0;
    const uninstall = installSignOutForms(document, () => (count += 1));
    uninstall();
    const { element, submit: button } = form({ action: "/api/auth/logout", method: "post" });
    expect(submit(element, button)).toEqual({ reached: true, prevented: false });
    expect(count).toBe(0);
  });

  it("names each submit's target: sign out, prevent, or nothing", () => {
    const page = new URL("tauri://localhost/team");
    const target = (method: string, action: string) => submitTarget({ method, action }, page);
    expect(target("post", "tauri://localhost/api/auth/logout")).toBe("signOut");
    expect(target("post", "tauri://localhost/api/x")).toBe("prevent");
    expect(target("get", "tauri://localhost/api/auth/logout")).toBeNull();
    expect(target("post", "https://tauri.localhost/api/auth/logout")).toBeNull();
    expect(target("post", "tauri://user@localhost/api/auth/logout")).toBeNull();
    expect(target("post", "not a url")).toBeNull();
    const windows = new URL("https://tauri.localhost/team");
    expect(submitTarget({ method: "post", action: "https://tauri.localhost/api/auth/logout" }, windows)).toBe("signOut");
    expect(submitTarget({ method: "post", action: "tauri://localhost/api/auth/logout" }, windows)).toBeNull();
  });
});

/** Native's internals as the shell defines them, recording each command; sign_out answers `answer`. */
function shell(answer: () => Promise<unknown>) {
  (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
    invoke: (command: string) => {
      log.push(`native:${command}`);
      return command === "sign_out" ? answer() : Promise.reject({ kind: "refused", message: "not here" });
    },
  };
}

/** Every storage the page has, recording each call: the web storages, cookies, IndexedDB, Cache Storage, the private file system, and fetch. */
function watchStorage(): void {
  for (const method of ["getItem", "setItem", "removeItem", "clear", "key"] as const) {
    const real = Storage.prototype[method] as (...args: unknown[]) => unknown;
    vi.spyOn(Storage.prototype, method).mockImplementation(function (this: Storage, ...args: unknown[]) {
      log.push(`storage:${this === window.localStorage ? "local" : "session"}.${method}`);
      return real.apply(this, args);
    });
  }
  const cookie = Object.getOwnPropertyDescriptor(Document.prototype, "cookie")!;
  vi.spyOn(document, "cookie", "get").mockImplementation(() => {
    log.push("storage:cookie.get");
    return cookie.get!.call(document) as string;
  });
  vi.spyOn(document, "cookie", "set").mockImplementation((value: string) => {
    log.push("storage:cookie.set");
    cookie.set!.call(document, value);
  });
  const recorder = (name: string) => () => {
    log.push(`storage:${name}`);
    return Promise.reject(new Error("not here"));
  };
  vi.stubGlobal("indexedDB", { open: recorder("indexedDB.open"), deleteDatabase: recorder("indexedDB.deleteDatabase"), databases: recorder("indexedDB.databases") });
  vi.stubGlobal("caches", { open: recorder("caches.open"), delete: recorder("caches.delete"), keys: recorder("caches.keys") });
  vi.stubGlobal("fetch", recorder("fetch"));
  Object.defineProperty(navigator, "storage", { configurable: true, value: { getDirectory: recorder("opfs.getDirectory"), estimate: recorder("storage.estimate") } });
}

/** The flow as start.ts makes it: its screens and the sign-in recorded, native's sign_out through the release start's inputs. */
function flow(overrides: Partial<SignOutDeps> = {}) {
  const shown: Array<{ screen: string; retry: () => void }> = [];
  const deps: SignOutDeps = {
    before: () => log.push("before"),
    show: (screen, retry) => {
      log.push(`show:${screen}`);
      shown.push({ screen, retry });
    },
    signOut: startInputs.signOut,
    toSignIn: () => {
      log.push("toSignIn");
    },
    ...overrides,
  };
  return { run: signOutFlow(deps), shown };
}

describe("the sign-out (signOutFlow), from the account menu's form", () => {
  it("calls native's sign_out first: the screen is drawn, and nothing reaches any storage or the network before native", async () => {
    vi.useFakeTimers();
    shell(async () => ({ restarting: true }));
    watchStorage();
    const { run } = flow();
    uninstallers.push(installSignOutForms(document, () => void run()));
    const { element, submit: button } = form({ action: "/api/auth/logout", method: "post" });
    // The page's own onSubmit, as the account menu's: it may write storage, after native was asked.
    element.addEventListener("submit", () => {
      sessionStorage.setItem("uniiverse:after", "1");
    });
    expect(submit(element, button)).toEqual({ reached: true, prevented: true });
    const native = log.indexOf("native:sign_out");
    expect(native).toBeGreaterThan(-1);
    expect(log.slice(0, native).filter((entry) => entry.startsWith("storage:"))).toEqual([]);
    expect(log.slice(0, native + 1)).toEqual(["before", "show:signingOut", "native:sign_out"]);
    // The page's own handler did run, after native.
    expect(log.indexOf("page:onSubmit")).toBeGreaterThan(native);
    await vi.advanceTimersByTimeAsync(0);
    expect(log.filter((entry) => entry === "native:sign_out")).toHaveLength(1);
  });

  it("waits for native's restart: the screen stays; with no restart within 15 s, signOutUnfinished, whose Retry signs out again", async () => {
    vi.useFakeTimers();
    shell(async () => ({ restarting: true }));
    const { run, shown } = flow();
    void run();
    await vi.advanceTimersByTimeAsync(RESTART_LIMIT_MS - 1);
    expect(shown.map((s) => s.screen)).toEqual(["signingOut"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(shown.map((s) => s.screen)).toEqual(["signingOut", "signOutUnfinished"]);
    expect(RESTART_LIMIT_MS).toBe(15_000);
    // Retry: the whole sign-out again, native first.
    shown[1]!.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(log.filter((entry) => entry === "native:sign_out")).toHaveLength(2);
    expect(shown.map((s) => s.screen)).toEqual(["signingOut", "signOutUnfinished", "signingOut"]);
  });

  it("shows signOutUnfinished at once when native's sign_out fails, and its Retry runs the sign-out again", async () => {
    vi.useFakeTimers();
    let fail = true;
    shell(async () => {
      if (fail) throw { kind: "credentialStore", message: "the store did not answer" };
      return { restarting: true };
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { run, shown } = flow();
    await run();
    expect(shown.map((s) => s.screen)).toEqual(["signingOut", "signOutUnfinished"]);
    // The kind alone is logged: never a message the shell wrote.
    expect(vi.mocked(console.error).mock.calls.flat().join(" ")).toContain("credentialStore");
    expect(vi.mocked(console.error).mock.calls.flat().join(" ")).not.toContain("the store did not answer");
    fail = false;
    shown[1]!.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(log.filter((entry) => entry === "native:sign_out")).toHaveLength(2);
    expect(shown.map((s) => s.screen)).toEqual(["signingOut", "signOutUnfinished", "signingOut"]);
  });

  it("asks native once while a sign-out runs: a second submit or a second press changes nothing", async () => {
    vi.useFakeTimers();
    shell(async () => ({ restarting: true }));
    const { run, shown } = flow();
    uninstallers.push(installSignOutForms(document, () => void run()));
    const { element, submit: button } = form({ action: "/api/auth/logout", method: "post" });
    submit(element, button);
    submit(element, button);
    void run();
    await vi.advanceTimersByTimeAsync(0);
    expect(log.filter((entry) => entry === "native:sign_out")).toHaveLength(1);
    expect(shown.map((s) => s.screen)).toEqual(["signingOut"]);
  });

  it("loads the sign-in, in a new document, when the shell does not restart (the test flavor's stand-in answers restarting: false)", async () => {
    vi.useFakeTimers();
    const { run, shown } = flow({ signOut: async () => ({ restarting: false }) });
    await run();
    expect(log).toEqual(["before", "show:signingOut", "toSignIn"]);
    await vi.advanceTimersByTimeAsync(RESTART_LIMIT_MS);
    expect(shown.map((s) => s.screen)).toEqual(["signingOut"]);
  });
});
