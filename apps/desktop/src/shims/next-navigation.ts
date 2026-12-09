/*
  next/navigation for the desktop router. The hooks read the desktop router (src/router), and
  redirect()/notFound() throw the same kind of control signal Next.js uses, caught by the router's
  boundaries.
*/
import { useMemo } from "react";
import { useRouterValue, type DesktopRouter } from "../router/context";
import { NotFoundSignal, RedirectSignal } from "../router/signals";

export class ReadonlyURLSearchParams extends URLSearchParams {
  override append(): never {
    throw new Error("ReadonlyURLSearchParams cannot be changed");
  }
  override delete(): never {
    throw new Error("ReadonlyURLSearchParams cannot be changed");
  }
  override set(): never {
    throw new Error("ReadonlyURLSearchParams cannot be changed");
  }
  override sort(): never {
    throw new Error("ReadonlyURLSearchParams cannot be changed");
  }
}

export function useRouter(): DesktopRouter {
  return useRouterValue().router;
}

export function usePathname(): string {
  return useRouterValue().location.pathname;
}

export function useSearchParams(): ReadonlyURLSearchParams {
  const search = useRouterValue().location.search;
  return useMemo(() => new ReadonlyURLSearchParams(search), [search]);
}

export function useParams<T extends Record<string, string | string[]> = Record<string, string | string[]>>(): T {
  return useRouterValue().params as T;
}

export enum RedirectType {
  push = "push",
  replace = "replace",
}

export function redirect(url: string, type: RedirectType | "push" | "replace" = RedirectType.replace): never {
  throw new RedirectSignal(url, type === "push" ? "push" : "replace");
}

export function permanentRedirect(url: string): never {
  throw new RedirectSignal(url, "replace");
}

export function notFound(): never {
  throw new NotFoundSignal();
}

export function unstable_isUnrecognizedActionError(_error: unknown): boolean {
  return false;
}
