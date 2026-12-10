/*
  What the desktop leaves to the server. A seam that takes server-only code out of the desktop's
  bundle (riot-client.ts, jobs.ts) keeps the web module's exports, so every module that imports them
  still builds; the parts that only the server can do refuse with this error when called.

    - `what` says what is the server's, in words a page can show.
    - `phase` is the phase of docs/2.0/PLAN.md that brings it to the desktop, as the server's own
      answer (a snapshot or the sync); null when it stays on the server for good, as Riot's API
      does (docs/2.0/decisions/0007-riot-server-only.md).
*/

export class ServerOnlyError extends Error {
  constructor(
    readonly what: string,
    readonly phase: number | null,
  ) {
    super(phase === null ? `Server only: ${what}.` : `Server only until phase ${phase}: ${what}.`);
    this.name = "ServerOnlyError";
  }
}
