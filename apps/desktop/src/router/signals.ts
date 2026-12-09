/*
  Control flow that pages and layouts signal by throwing, as Next.js's redirect() and notFound() do.
  The router catches these (src/router/boundaries.tsx) and navigates or shows the not-found page;
  error boundaries pass them on rather than showing an error.
*/

export class RedirectSignal extends Error {
  constructor(
    readonly url: string,
    readonly mode: "push" | "replace" = "replace",
  ) {
    super(`Redirect to ${url}`);
    this.name = "RedirectSignal";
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
