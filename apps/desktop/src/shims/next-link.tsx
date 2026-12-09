"use client";

/*
  next/link for the desktop router: a real <a href> (so the address, middle-click and keyboard
  behaviour stay as on the web), with plain left clicks handled by the router. Prefetching is not
  needed: pages render from the local database.
*/
import { createContext, forwardRef, useContext, useState, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { useRouterValue } from "../router/context";

const LinkStatusContext = createContext<{ pending: boolean }>({ pending: false });

/** Inside a Link: whether the navigation it started is still on its way, as next/link reports it. */
export function useLinkStatus(): { pending: boolean } {
  return useContext(LinkStatusContext);
}

type UrlObject = { pathname?: string | null; query?: Record<string, string | number | boolean | readonly string[] | null | undefined> | string | null; hash?: string | null };

export interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  href: string | UrlObject;
  replace?: boolean;
  scroll?: boolean;
  prefetch?: boolean | "auto" | null;
  shallow?: boolean;
  passHref?: boolean;
  legacyBehavior?: boolean;
  locale?: string | false;
  onNavigate?: (event: { preventDefault: () => void }) => void;
}

export function hrefOf(href: string | UrlObject): string {
  if (typeof href === "string") return href;
  let query = "";
  if (typeof href.query === "string") query = href.query.replace(/^\?/, "");
  else if (href.query) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(href.query)) {
      if (value === null || value === undefined) continue;
      if (Array.isArray(value)) for (const v of value) params.append(key, String(v));
      else params.append(key, String(value));
    }
    query = params.toString();
  }
  const hash = href.hash ? (href.hash.startsWith("#") ? href.hash : `#${href.hash}`) : "";
  return `${href.pathname ?? ""}${query ? `?${query}` : ""}${hash}`;
}

function isInternal(url: string): boolean {
  try {
    return new URL(url, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(props, ref) {
  const { href, replace, scroll, prefetch: _prefetch, shallow: _shallow, passHref: _passHref, legacyBehavior: _legacy, locale: _locale, onNavigate, onClick, target, ...rest } = props;
  const { router, location } = useRouterValue();
  const url = hrefOf(href);
  // Pending from the click until the router shows another location (a new address or render).
  const [clickedAt, setClickedAt] = useState<typeof location | null>(null);
  const pending = clickedAt !== null && clickedAt === location;
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented) return;
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (target && target !== "_self") return;
    if (rest.download !== undefined || !isInternal(url)) return;
    let cancelled = false;
    onNavigate?.({ preventDefault: () => (cancelled = true) });
    event.preventDefault();
    if (cancelled) return;
    setClickedAt(location);
    if (replace) router.replace(url, { scroll });
    else router.push(url, { scroll });
  };
  return (
    <LinkStatusContext value={{ pending }}>
      <a ref={ref} href={url} target={target} onClick={handleClick} {...rest} />
    </LinkStatusContext>
  );
});

export default Link;
