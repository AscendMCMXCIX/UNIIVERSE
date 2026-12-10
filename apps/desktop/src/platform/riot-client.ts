/*
  The desktop's answer to src/server/riot/api/client.ts, which the desktop build swaps for this
  module (vite.config.ts, SWAPS). Riot's API is called only by the server, with the server's key: the
  device never holds a key or calls Riot (docs/2.0/decisions/0007-riot-server-only.md). So the
  client's code, its address and its key header, stays out of the desktop's bundle, and what the
  web's modules read from client.ts besides the client comes from where client.ts takes it:
    - Riot's routing (routing.ts), its errors and what they mean for a run (errors.ts), and the
      key's shape (key.ts), re-exported unchanged;
    - createRiotClient() answers null, the web's own answer when the server holds no key, so a
      caller does what the web does without one;
    - RiotApiClient cannot be built and riotKeyTier() cannot be asked: both refuse with
      ServerOnlyError. Only server code (the jobs, the global builds' collector) uses them.
*/
import type * as Web from "../../../../src/server/riot/api/client";
import type * as Self from "./riot-client";
import { ServerOnlyError } from "./server-only";

export * from "../../../../src/server/riot/api/routing";
export * from "../../../../src/server/riot/api/errors";
export * from "../../../../src/server/riot/api/key";
export type { RiotClientOptions } from "../../../../src/server/riot/api/client";

/** What the device never does. */
const RIOT_API = "Riot's API is called only by the server, with the server's key";

export function createRiotClient(_overrides?: Parameters<typeof Web.createRiotClient>[0]): null {
  return null;
}

/** Never built on the desktop: there is no key to build it with. */
class NoRiotApiClient {
  constructor() {
    throw new ServerOnlyError(RIOT_API, null);
  }
}
export const RiotApiClient = NoRiotApiClient as unknown as typeof Web.RiotApiClient;
export type RiotApiClient = Web.RiotApiClient;

export function riotKeyTier(_reported: string | undefined): never {
  throw new ServerOnlyError(RIOT_API, null);
}

/** The same exports as the web module, checked when the desktop is type-checked. */
type Provides<T extends typeof Web> = T;
export type ProvidesWebExports = Provides<typeof Self>;
