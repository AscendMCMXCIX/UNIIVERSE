import { createContext, useContext } from "react";

export interface Location {
  pathname: string;
  /** Without the leading "?". */
  search: string;
}

export interface NavigateOptions {
  scroll?: boolean;
}

export interface DesktopRouter {
  push(href: string, options?: NavigateOptions): void;
  replace(href: string, options?: NavigateOptions): void;
  refresh(): void;
  back(): void;
  forward(): void;
  prefetch(href: string): void;
}

export interface RouterValue {
  location: Location;
  params: Record<string, string | string[]>;
  router: DesktopRouter;
}

export const RouterContext = createContext<RouterValue | null>(null);

export function useRouterValue(): RouterValue {
  const value = useContext(RouterContext);
  if (!value) throw new Error("UNIIVERSE desktop: navigation hooks need the desktop router");
  return value;
}

/*
  A router outside React (server actions run outside the component tree): the mounted router registers
  itself here, so revalidatePath() and redirect() from an action reach it.
*/
let current: DesktopRouter | null = null;

export function registerRouter(router: DesktopRouter | null): void {
  current = router;
}

export function currentRouter(): DesktopRouter | null {
  return current;
}
