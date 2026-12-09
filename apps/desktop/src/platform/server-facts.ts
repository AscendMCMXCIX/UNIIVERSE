/*
  What the web's pages read from the server's environment, which the device cannot know: whether
  the server holds a Riot API key, and whether its public pages may show Riot data. The server sends
  them with the member's snapshot (docs/2.0/PLAN.md: the session in phase 8, each sync in phase 9);
  the desktop's swaps of src/server/riot/configured.ts and src/server/public/access.ts read them here.

  Until the server has said, both read as off: the pages then show the web's notice that Riot data
  is not available, with no Refresh or rank checks, rather than offering what the server may not be
  able to do. The link form stays, as on the web; its action runs on the server, which may hold a
  key and link the account while the notice says it cannot (docs/2.0/PLAN.md §8, until the server's
  word arrives). The server decides again for any action they lead to.
*/
export interface ServerFacts {
  /** The server holds a Riot API key (src/server/riot/configured.ts). */
  riotConfigured: boolean;
  /** The server's public pages may show Riot data (src/server/public/access.ts). */
  publicRiotData: boolean;
}

let facts: ServerFacts | null = null;

export function setServerFacts(next: ServerFacts | null): void {
  facts = next;
}

export function serverFacts(): ServerFacts | null {
  return facts;
}
