/*
  Which link clicks the router keeps in the window (docs/2.0/decisions/0016-window-and-shell.md).

  The desktop has one window. A link to one of the app's own pages that asks for a new window (a
  target such as _blank, Ctrl, Meta or Shift held, or the middle button) opens in that window,
  through the router (app.tsx's listeners), rather than as a request for a new window that the shell
  denies. The Link shim leaves these clicks to the browser without preventDefault
  (src/shims/next-link.tsx), and raw anchors have no handler at all, so a listener on the document
  sees them all; an ordinary Link click arrives already defaultPrevented and is left alone.

  Every other click keeps the browser's default. In particular a link anywhere but the app's own
  pages (another origin, a blob: or data: address, an address with credentials) is never handled
  here: the shell refuses it or hands it to the system browser (src-tauri/src/links.rs). The router
  opens an address in place by the same rule, sameApp(), and asks for a new window otherwise.

  Written over structural types, so it can be tested in node (link-target.test.ts).
*/

/** The parts of a click or auxclick event read here. */
export interface ClickLike {
  type: string;
  button: number;
  defaultPrevented: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  target: unknown;
}

/** The parts of a link element (<a> or <area>) read here. */
interface LinkLike {
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
}

interface ElementLike {
  closest(selector: string): LinkLike | null;
}

/**
 * Whether an address is one of the app's own pages: the page's own scheme, host and port, with no
 * credentials, as the shell's rule for the app's pages (src-tauri/src/links.rs). Compared part by
 * part, not by origin: the URL standard gives a custom scheme such as tauri: an opaque origin, which
 * WebKitGTK does not follow, and a blob: address takes the origin of the address inside it. A page
 * with no host (data:, about:, blob:, file:) has no pages of its own.
 */
export function sameApp(url: URL, page: URL): boolean {
  return page.host !== "" && url.protocol === page.protocol && url.host === page.host && url.username === "" && url.password === "";
}

/**
 * The address to open in this window, for a click on a link to one of the app's own pages that asks
 * for a new window; null for every other click, which keeps the browser's default. `here` is the
 * page's own address (window.location.href), which a relative href is resolved against.
 */
export function inAppTarget(event: ClickLike, here: string): URL | null {
  const primary = event.type === "click" && event.button === 0;
  // The middle button opens a link in a new tab, wherever the browser reports it.
  const middle = (event.type === "auxclick" || event.type === "click") && event.button === 1;
  // Alt asks for a download; other buttons (the right one, back and forward) are not link clicks.
  if (!(primary || middle) || event.defaultPrevented || event.altKey) return null;
  const start = event.target as Partial<ElementLike> | null | undefined;
  const link = typeof start?.closest === "function" ? start.closest("a[href], area[href]") : null;
  if (!link || link.hasAttribute("download")) return null;
  let page: URL;
  let url: URL;
  try {
    page = new URL(here);
    url = new URL(link.getAttribute("href") ?? "", page);
  } catch {
    return null;
  }
  if (!sameApp(url, page)) return null;
  const target = (link.getAttribute("target") ?? "").trim().toLowerCase();
  const newWindow = (target !== "" && target !== "_self") || event.ctrlKey || event.metaKey || event.shiftKey || middle;
  return newWindow ? url : null;
}
