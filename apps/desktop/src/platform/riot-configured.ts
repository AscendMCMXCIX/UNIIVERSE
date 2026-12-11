/*
  The desktop's answer to src/server/riot/configured.ts, which the desktop build swaps for this
  module: the server's own answers, from the member's snapshot (server-facts.ts). The device never
  holds the key (docs/2.0/decisions/0007-riot-server-only.md), and reads no setting of the server's.
*/
import { DEFAULT_RIOT_PLATFORM, isRiotPlatform } from "@/domain/riot-platforms";
import type * as Web from "../../../../src/server/riot/configured";
import type * as Self from "./riot-configured";
import { serverFacts } from "./server-facts";

export function riotKeyConfigured(): boolean {
  return serverFacts()?.riotConfigured ?? false;
}

/**
 * The server the sign-up region selector starts on: the server's setting, as its facts say it, if
 * it names a Riot platform; otherwise the web's default (oc1), as until the server has said.
 */
export function defaultPlatform(): string {
  const platform = serverFacts()?.defaultRiotPlatform;
  return platform !== undefined && isRiotPlatform(platform) ? platform.toLowerCase() : DEFAULT_RIOT_PLATFORM;
}

/** The same exports as the web module, checked when the desktop is type-checked. */
type Provides<T extends typeof Web> = T;
export type ProvidesWebExports = Provides<typeof Self>;
