/*
  The route pattern (8s; ADR 0022 decision 1): what the router keeps of the page the start opened, for
  index.html's frame script to draw that page's outline at the next start. A pattern is the route's
  own (`/players/[id]`), never an address: no id, no query. The outline is the page's layout's:
    - "app": the member's pages, in the app's frame ((app)/);
    - "plain": the pages that stand alone, in a centred frame (the sign-in, the password step, the
      privacy notice, setup, recovery, invitations, previews);
    - "neutral": anything else: the routes whose layout depends on rights ((admin)/), the website's
      public pages, the start page (which only sends on), and a missing pattern.
  index.html's frame script holds the same rule, written out for a classic script; frame.test.ts
  holds the two equal for every route.
*/
import type { Route } from "./routes";

export type FrameOutline = "neutral" | "app" | "plain";

/** The route's pattern: its parts joined, a parameter as [name], a catch-all as [...name] or [[...name]]. */
export function patternOf(route: Pick<Route, "pattern">): string {
  const parts = route.pattern.map((part) => (typeof part === "string" ? part : "param" in part ? `[${part.param}]` : part.optional ? `[[...${part.catchAll}]]` : `[...${part.catchAll}]`));
  return `/${parts.join("/")}`;
}

/** The outline of a route's layout, by its folder below src/app. */
export function outlineOf(route: Pick<Route, "dir">): FrameOutline {
  const dir = route.dir;
  if (dir === "(app)" || dir.startsWith("(app)/")) return "app";
  if (dir === "" || dir.startsWith("(") || dir === "public" || dir.startsWith("public/")) return "neutral";
  return "plain";
}
