import { displayTimeZone } from "@/lib/format";
import { publicRiotDataAllowed } from "@/server/public/access";
import { defaultPlatform, riotKeyConfigured } from "@/server/riot/configured";
import { CHANGE_LOG_RETENTION_DAYS } from "@/sync/protocol";

/*
  What this server tells an installed desktop about itself: the answers its own pages get from its
  environment, which the device cannot read (docs/2.0/decisions/0013-platform-differences.md). The
  desktop holds no value of the server's environment (apps/desktop/build/env.ts); its swaps of the
  modules that read these settings answer from the facts instead
  (apps/desktop/src/platform/server-facts.ts, which reads them with readServerFacts and checks, when
  the desktop is type-checked, that it takes what this returns).

  The desktop's sign-in and its refresh send them (src/server/desktop/session-endpoints.ts; docs/2.0/PLAN.md,
  phase 8), and phase 9's sync answers may repeat them. The field names are a contract with installed
  desktops: a field is never renamed or given another meaning, and a new one is optional for the
  device, which ignores what it does not know. One is the shell's alone: changeLogRetentionDays, which
  it keeps beside the member's copy; the page's reader leaves it out (PLAN-phase8 K4).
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
  /** The days the server keeps its change log (D4 #4; src/sync/protocol.ts): a device removes a copy hidden this long, or HIDDEN_COPY_MAX_DAYS if fewer. */
  changeLogRetentionDays: number;
}

export function desktopServerFacts(): DesktopServerFacts {
  return { riotConfigured: riotKeyConfigured(), publicRiotData: publicRiotDataAllowed(), timeZone: displayTimeZone(), defaultRiotPlatform: defaultPlatform(), changeLogRetentionDays: CHANGE_LOG_RETENTION_DAYS };
}
