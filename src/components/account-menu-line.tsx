import type { ReactNode } from "react";

/*
  A line at the top of the account menu (account-menu.tsx). The website has none. The desktop app
  swaps this module for its own (apps/desktop/src/platform/protection-line.tsx; vite.config.ts,
  SWAPS), which says there how this PC keeps the team's data (PLAN-phase8 8u; encryption-gate.md
  §5.2-5.5): in memory only, a change mid-session, or the drives Windows may write to.
*/
export function AccountMenuLine(): ReactNode {
  return null;
}
