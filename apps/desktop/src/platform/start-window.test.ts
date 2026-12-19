import { afterEach, describe, expect, it, vi } from "vitest";
import { hideWindowOpfs, onRestoreOrOnline, online, openWebsite } from "./start-window";
import { websiteAddress } from "./website-address";

/*
  What the start asks of the window (start-window.ts; 8s, ADR 0022 decision 1): connectionNeeded
  tries again when the window is shown again and on Windows' online event, and stops listening when
  it stops; the web view's own knowledge of no network; the website in the system browser; the
  private file system taken away in Memory.
*/

/** A stand-in target that records its listeners. */
function target() {
  const listeners = new Map<string, Set<() => void>>();
  return {
    listeners,
    addEventListener: (type: string, listener: () => void) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(listener),
    removeEventListener: (type: string, listener: () => void) => void listeners.get(type)?.delete(listener),
    fire: (type: string) => listeners.get(type)?.forEach((listener) => listener()),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("the start's window", () => {
  it("calls back when the window is shown again and on the online event, not when it is hidden, and stops on unsubscribe", () => {
    const page = { ...target(), visibilityState: "hidden" };
    const view = { ...target(), open: vi.fn() };
    vi.stubGlobal("document", page);
    vi.stubGlobal("window", view);
    const listener = vi.fn();
    const unsubscribe = onRestoreOrOnline(listener);
    page.fire("visibilitychange");
    expect(listener).not.toHaveBeenCalled();
    page.visibilityState = "visible";
    page.fire("visibilitychange");
    view.fire("online");
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    page.fire("visibilitychange");
    view.fire("online");
    expect(listener).toHaveBeenCalledTimes(2);
    expect([...page.listeners.values(), ...view.listeners.values()].every((set) => set.size === 0)).toBe(true);
  });

  it("knows of no network only when the web view says so", () => {
    vi.stubGlobal("navigator", { onLine: false });
    expect(online()).toBe(false);
    vi.stubGlobal("navigator", { onLine: true });
    expect(online()).toBe(true);
    vi.stubGlobal("navigator", {});
    expect(online()).toBe(true);
  });

  it("opens the website's start page in the system browser, with no opener", () => {
    const open = vi.fn();
    vi.stubGlobal("window", { open });
    openWebsite();
    expect(open).toHaveBeenCalledWith(`${websiteAddress()}/`, "_blank", "noopener,noreferrer");
  });

  it("opens the page of the website it is given: the first setup's /welcome (8v)", () => {
    const open = vi.fn();
    vi.stubGlobal("window", { open });
    openWebsite("/welcome");
    expect(open).toHaveBeenCalledWith(`${websiteAddress()}/welcome`, "_blank", "noopener,noreferrer");
  });

  it("takes the private file system away from the window", async () => {
    const getDirectory = vi.fn();
    vi.stubGlobal("navigator", { storage: { getDirectory } });
    hideWindowOpfs();
    await expect(Promise.resolve().then(() => navigator.storage.getDirectory())).rejects.toThrow();
    expect(getDirectory).not.toHaveBeenCalled();
  });
});
