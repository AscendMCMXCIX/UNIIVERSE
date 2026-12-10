import { displayTimeZone } from "@/lib/format";
import { defaultPlatform } from "@/server/auth/signup";
import { publicRiotDataAllowed } from "@/server/public/access";
import { riotKeyConfigured } from "@/server/riot/configured";

/*
  What this server tells an installed desktop about itself: the answers its own pages get from its
  environment, which the device cannot read (docs/2.0/decisions/0013-platform-differences.md). The
  desktop holds no value of the server's environment (apps/desktop/build/env.ts); its swaps of the
  modules that read these settings answer from the facts instead
  (apps/desktop/src/platform/server-facts.ts, which reads them with readServerFacts and checks, when
  the desktop is type-checked, that it takes what this returns).

  Phase 8's session snapshot sends them, and phase 9's sync answers may repeat them (docs/2.0/PLAN.md);
  nothing sends them yet. The field names are a contract with installed desktops: a field is never
  renamed or given another meaning, and a new one is optional for the device, which ignores what it
  does not know.
*/

export interface DesktopServerFacts {
  /** This server holds a Riot API key (riotKeyConfigured). */
  riotConfigured: boolean;
  /** Its public pages may show Riot data (publicRiotDataAllowed). */
  publicRiotData: boolean;
  /** The time zone its pages write dates in, resolved by format.ts's rule (displayTimeZone): Sydney when unset, UTC for a name the runtime does not know. */
  timeZone: string;
  /** The server its sign-up region selector starts on (defaultPlatform). */
  defaultRiotPlatform: string;
}

export function desktopServerFacts(): DesktopServerFacts {
  return { riotConfigured: riotKeyConfigured(), publicRiotData: publicRiotDataAllowed(), timeZone: displayTimeZone(), defaultRiotPlatform: defaultPlatform() };
}
