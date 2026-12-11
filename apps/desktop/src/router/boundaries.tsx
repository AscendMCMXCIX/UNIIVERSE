/*
  The boundaries a route renders inside, as the App Router places them:
    - SegmentErrorBoundary: a folder's error.tsx, around everything below that folder's layout. The
      redirect and not-found signals pass through it untouched. Its Try again asks the router for a
      new render, which clears the error when it arrives.
    - SignalBoundary: at the top, turns redirect() into a navigation and notFound() into the not-found
      page. A redirect that has already navigated (a server action's) only remounts what is below it.
      Any other error that reaches it shows the last resort.

  What React caught is logged once, by reportCaught (the root's onCaughtError, src/platform/start.ts),
  not by the boundaries themselves: the signals not at all, an error a boundary of the router's caught
  with its prefix, any other with React's own line.
*/
import { Component, createElement, type ComponentType, type ReactNode } from "react";
import { markClient } from "../platform/client-marker";
import { currentRouter } from "./context";
import { lastResort } from "./prepare";
import { isControlSignal, NotFoundSignal, RedirectSignal } from "./signals";

interface ErrorProps {
  /** The folder's error.tsx component. */
  fallback: ComponentType<{ error: Error & { digest?: string }; reset: () => void }>;
  /**
   * New for every render the router makes (app.tsx's renderKey): a navigation, or a refresh, Try
   * again's among them. An error caught in one render is cleared by the next, whose children show.
   */
  resetKey: string;
  children?: ReactNode;
}

export class SegmentErrorBoundary extends Component<ErrorProps, { error: unknown; resetKey: string }> {
  override state = { error: null as unknown, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  static getDerivedStateFromProps(props: ErrorProps, state: { error: unknown; resetKey: string }) {
    return props.resetKey !== state.resetKey ? { error: null, resetKey: props.resetKey } : null;
  }

  /**
   * The error page's Try again (its reset): the router's refresh, which reads the data again and
   * imports again any module that failed. Its render brings a new reset key, which clears the error;
   * until it arrives the error page stays. Clearing the error here would render the children that
   * failed again at once (the same stand-in, or the same rejected server render), so the same error,
   * said a second time, while the refresh's render stayed hidden behind it.
   */
  private readonly tryAgain = () => currentRouter()?.refresh();

  override render() {
    const { error } = this.state;
    if (error === null) return this.props.children;
    // Not an error: a redirect or not-found for the boundary above.
    if (isControlSignal(error)) throw error;
    return createElement(this.props.fallback, { error: error instanceof Error ? error : new Error(String(error)), reset: this.tryAgain });
  }
}

interface SignalProps {
  notFound: ReactNode;
  resetKey: string;
  children?: ReactNode;
}

export class SignalBoundary extends Component<SignalProps, { error: unknown; resetKey: string }> {
  override state = { error: null as unknown, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: unknown) {
    // Caught, and the children rendered again: React mounts them afresh after an error it caught, so
    // the component that called the action loses its state, as on the web.
    if (error instanceof RedirectSignal && error.handled) return { error: null };
    return { error };
  }

  static getDerivedStateFromProps(props: SignalProps, state: { error: unknown; resetKey: string }) {
    return props.resetKey !== state.resetKey ? { error: null, resetKey: props.resetKey } : null;
  }

  override componentDidCatch(error: unknown) {
    if (!(error instanceof RedirectSignal) || error.handled) return;
    const router = currentRouter();
    if (error.mode === "push") router?.push(error.url);
    else router?.replace(error.url);
  }

  override render() {
    const { error } = this.state;
    if (error === null) return this.props.children;
    if (error instanceof NotFoundSignal) return this.props.notFound;
    if (error instanceof RedirectSignal) return null;
    // Outside every error.tsx (there is no app-wide one): the App Router's own last-resort screen.
    return lastResort();
  }
}

markClient(SegmentErrorBoundary, SignalBoundary);

/** What React passes the root's onCaughtError: the component stack, and the boundary that caught. */
export interface CaughtErrorInfo {
  componentStack?: string | null;
  errorBoundary?: unknown;
}

/**
 * The root's onCaughtError (src/platform/start.ts), called by React once for each error a boundary
 * catches, before its componentDidCatch. One line for each error, never two:
 *   - a redirect or a not-found signal is control flow, not an error: nothing;
 *   - caught by a folder's error page: "[desktop] page error:", with the component stack;
 *   - caught by SignalBoundary, outside every error page: "[desktop] unhandled render error:";
 *   - caught by any other boundary (the web's own): React's default line.
 * A page's or a layout's module that failed to load is logged here, as the error its Failure throws.
 */
export function reportCaught(error: unknown, info: CaughtErrorInfo): void {
  if (isControlSignal(error)) return;
  if (info.errorBoundary instanceof SegmentErrorBoundary) console.error("[desktop] page error:", error, info.componentStack);
  else if (info.errorBoundary instanceof SignalBoundary) console.error("[desktop] unhandled render error:", error, info.componentStack);
  else console.error(error);
}
