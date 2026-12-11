import { Component, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportCaught, SegmentErrorBoundary, SignalBoundary } from "./boundaries";
import { registerRouter, type DesktopRouter } from "./context";
import { ModuleLoadError } from "./prepare";
import { NotFoundSignal, RedirectSignal } from "./signals";

/*
  What React's caught errors log (reportCaught, the root's onCaughtError in src/platform/start.ts):
  one line for each error, never two, and nothing for the redirect and not-found signals, which are
  control flow. The browser tests hold the lines a real page gives (e2e/router-errors.spec.ts,
  e2e/read-paths.spec.ts).

  And what an error page's Try again does: it asks the router for a new render, and the error page
  stays until that render's reset key clears it. The browser test holds the page it then shows, at
  the first click, with nothing more logged (e2e/router-errors.spec.ts).
*/

const segment = new SegmentErrorBoundary({ fallback: () => null, resetKey: "/team?|0" });
const signal = new SignalBoundary({ notFound: null, resetKey: "/team?|0" });
class OtherBoundary extends Component {
  override render() {
    return null;
  }
}
const stack = "\n    at Page\n    at SegmentErrorBoundary";

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  logged.mockRestore();
  registerRouter(null);
});

describe("reportCaught", () => {
  it("says nothing of a redirect or a not-found signal, handled or not, whoever caught it", () => {
    const signals = [new RedirectSignal("/team"), new RedirectSignal("/team", "push", { handled: true }), new NotFoundSignal()];
    for (const error of signals) for (const errorBoundary of [segment, signal, new OtherBoundary({}), undefined]) reportCaught(error, { componentStack: stack, errorBoundary });
    expect(logged).not.toHaveBeenCalled();
  });

  it("says an error a folder's error page caught once, as a page error, with the component stack", () => {
    const error = new ModuleLoadError("(app)/players/page.tsx", new TypeError("Failed to fetch dynamically imported module"));
    reportCaught(error, { componentStack: stack, errorBoundary: segment });
    expect(logged.mock.calls).toEqual([["[desktop] page error:", error, stack]]);
  });

  it("says an error outside every error page once, as an unhandled render error", () => {
    const error = new Error("the root layout threw");
    reportCaught(error, { componentStack: stack, errorBoundary: signal });
    expect(logged.mock.calls).toEqual([["[desktop] unhandled render error:", error, stack]]);
  });

  it("gives an error any other boundary caught React's own line, once", () => {
    const first = new Error("a card failed");
    const second = new Error("no boundary named");
    reportCaught(first, { componentStack: stack, errorBoundary: new OtherBoundary({}) });
    reportCaught(second, { componentStack: stack });
    reportCaught("a thrown string", { errorBoundary: null });
    expect(logged.mock.calls).toEqual([[first], [second], ["a thrown string"]]);
  });
});

describe("the boundaries themselves", () => {
  it("log nothing of their own, so an error is said once, by reportCaught", () => {
    expect(SegmentErrorBoundary.prototype.componentDidCatch).toBeUndefined();
    signal.componentDidCatch(new Error("the root layout threw"));
    signal.componentDidCatch(new NotFoundSignal());
    expect(logged).not.toHaveBeenCalled();
  });

  it("an error page's Try again asks the router for a new render, and never renders the tree that failed again: the new render's reset key clears the error", () => {
    const router = { refresh: vi.fn() } as unknown as DesktopRouter;
    registerRouter(router);
    const props = { fallback: () => null, resetKey: "/leaderboards?|3", children: "the page" };
    const boundary = new SegmentErrorBoundary(props);
    // The page threw: React hands the boundary the error, and it renders the folder's error page.
    boundary.state = { ...boundary.state, ...SegmentErrorBoundary.getDerivedStateFromError(new Error("a read failed")) };
    const errorPage = boundary.render() as ReactElement<{ reset: () => void }>;
    expect(errorPage.type).toBe(props.fallback);
    const setState = vi.spyOn(boundary, "setState");
    const forceUpdate = vi.spyOn(boundary, "forceUpdate");

    errorPage.props.reset();
    expect(vi.mocked(router.refresh)).toHaveBeenCalledTimes(1);
    // Clearing the error here would render the same children again at once (the same stand-in, the
    // same rejected server render), which throw the same error, before the refresh's render arrives.
    expect(setState).not.toHaveBeenCalled();
    expect(forceUpdate).not.toHaveBeenCalled();
    expect(boundary.render()).toMatchObject({ type: props.fallback });
    // The error goes when the router's next render arrives, with a reset key of its own; not before.
    expect(SegmentErrorBoundary.getDerivedStateFromProps(props, boundary.state)).toBeNull();
    expect(SegmentErrorBoundary.getDerivedStateFromProps({ ...props, resetKey: "/leaderboards?|4" }, boundary.state)).toEqual({ error: null, resetKey: "/leaderboards?|4" });
  });

  it("SignalBoundary turns a redirect into a navigation, unless it has already navigated", () => {
    const router = { push: vi.fn(), replace: vi.fn() } as unknown as DesktopRouter;
    registerRouter(router);
    signal.componentDidCatch(new RedirectSignal("/a"));
    signal.componentDidCatch(new RedirectSignal("/b", "push"));
    signal.componentDidCatch(new RedirectSignal("/c", "push", { handled: true }));
    signal.componentDidCatch(new Error("not a redirect"));
    expect(vi.mocked(router.replace).mock.calls).toEqual([["/a"]]);
    expect(vi.mocked(router.push).mock.calls).toEqual([["/b"]]);
  });
});
