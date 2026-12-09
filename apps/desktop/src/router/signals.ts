/*
  Control flow that pages and layouts signal by throwing, as Next.js's redirect() and notFound() do.
  The router catches these (src/router/boundaries.tsx) and navigates or shows the not-found page;
  error boundaries pass them on rather than showing an error.
*/

export class RedirectSignal extends Error {
  /**
   * The navigation has already started: a server action's redirect, which the call navigates before
   * rejecting with it (src/platform/server-actions.ts). The boundary then only remounts what was
   * below it, so the component that called the action starts afresh, and does not navigate again:
   * Next's RedirectBoundary does the same for the redirect error its action call marks as handled.
   */
  readonly handled: boolean;

  constructor(
    readonly url: string,
    readonly mode: "push" | "replace" = "replace",
    options: { handled?: boolean } = {},
  ) {
    super(`Redirect to ${url}`);
    this.name = "RedirectSignal";
    this.handled = options.handled === true;
  }
}

export class NotFoundSignal extends Error {
  constructor() {
    super("Not found");
    this.name = "NotFoundSignal";
  }
}

export function isControlSignal(error: unknown): error is RedirectSignal | NotFoundSignal {
  return error instanceof RedirectSignal || error instanceof NotFoundSignal;
}
