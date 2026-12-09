/*
  The desktop's answer to src/lib/platform.ts, which the desktop build swaps for this module
  (apps/desktop/vite.config.ts).
*/
import type * as Web from "../../../../src/lib/platform";
import type * as Self from "./platform";

export type { Platform } from "../../../../src/lib/platform";

export const PLATFORM = "desktop" as const;

/** The same exports as the web module, checked when the desktop is type-checked. */
type Provides<T extends typeof Web> = T;
export type ProvidesWebExports = Provides<typeof Self>;
