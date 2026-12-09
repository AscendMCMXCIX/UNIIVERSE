/*
  The desktop's answer to src/server/riot/configured.ts, which the desktop build swaps for this
  module: the server's own answer, from the member's snapshot (server-facts.ts). The device never
  holds the key (docs/2.0/decisions/0007-riot-server-only.md).
*/
import type * as Web from "../../../../src/server/riot/configured";
import type * as Self from "./riot-configured";
import { serverFacts } from "./server-facts";

export function riotKeyConfigured(): boolean {
  return serverFacts()?.riotConfigured ?? false;
}

/** The same exports as the web module, checked when the desktop is type-checked. */
type Provides<T extends typeof Web> = T;
export type ProvidesWebExports = Provides<typeof Self>;
