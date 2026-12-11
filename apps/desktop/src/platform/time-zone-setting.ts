/*
  The desktop's answer to src/lib/time-zone-setting.ts, which the desktop build swaps for this
  module: the installation's time zone is the server's setting, so the device takes the zone the
  server's own pages write dates in, from the member's snapshot (server-facts.ts). The build holds
  no value from the website's environment (build/env.ts). format.ts asks each time it writes a date
  and applies its own rule to the answer: none means Sydney, as on a website without the setting, and
  a name this runtime does not know means UTC. A zone that arrives later applies from the next date
  written, with no reload.
*/
import type * as Web from "../../../../src/lib/time-zone-setting";
import type * as Self from "./time-zone-setting";
import { serverFacts } from "./server-facts";

export function timeZoneSetting(): string | undefined {
  return serverFacts()?.timeZone;
}

/** The same exports as the web module, checked when the desktop is type-checked. */
type Provides<T extends typeof Web> = T;
export type ProvidesWebExports = Provides<typeof Self>;
