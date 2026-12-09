/*
  next/cache in the desktop. revalidatePath()/revalidateTag() ask for the current page to be rendered
  again from the local database once the action that called them has finished, which is what the web
  app gets from them after a server action. unstable_cache() has no shared cache to fill here: the
  local database is the cache, so the function simply runs.
*/
import { currentRouter } from "../router/context";

let refreshQueued = false;

function queueRefresh(): void {
  if (refreshQueued) return;
  refreshQueued = true;
  queueMicrotask(() => {
    refreshQueued = false;
    currentRouter()?.refresh();
  });
}

export function revalidatePath(_path: string, _type?: "page" | "layout"): void {
  queueRefresh();
}

export function revalidateTag(_tag: string, _profile?: unknown): void {
  queueRefresh();
}

export function updateTag(_tag: string): void {
  queueRefresh();
}

export function refresh(): void {
  queueRefresh();
}

export function unstable_cache<A extends unknown[], R>(fn: (...args: A) => Promise<R>, _keys?: string[], _options?: { revalidate?: number | false; tags?: string[] }): (...args: A) => Promise<R> {
  return fn;
}

export function unstable_noStore(): void {}
