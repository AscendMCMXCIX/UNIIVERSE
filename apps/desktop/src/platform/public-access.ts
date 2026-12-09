/*
  The desktop's answer to src/server/public/access.ts, which the desktop build swaps for this
  module: whether Riot-derived figures may appear on public pages is the server's deployment
  setting, so the device reads the server's answer from the member's snapshot (server-facts.ts).
*/
import type * as Web from "../../../../src/server/public/access";
import type * as Self from "./public-access";
import { serverFacts } from "./server-facts";

export function publicRiotDataAllowed(_env?: Record<string, string | undefined>): boolean {
  return serverFacts()?.publicRiotData ?? false;
}

/** The same exports as the web module, checked when the desktop is type-checked. */
type Provides<T extends typeof Web> = T;
export type ProvidesWebExports = Provides<typeof Self>;
