"use client";

import * as React from "react";
import { unstable_isUnrecognizedActionError } from "next/navigation";

/*
  A PAGE LEFT OPEN ACROSS A DEPLOY (docs/ARCHITECTURE.md, "Pages open across a deploy"). The browser
  calls a Server Action by an id the build gave it. The ids come from a key the build keeps in
  Next's build cache for 14 days, so they change when that key is renewed, when a build runs without
  the cache, or when an action is renamed or moved. A tab or the installed app drawn by the earlier
  build still sends the old id; the new server answers that it does not know it, and Next throws
  UnrecognizedActionError and does nothing else. Match History's game window then stayed a skeleton,
  a save stayed busy, and a form posting through an action showed an error page, until the member
  reloaded. Navigating already recovers by itself (Next loads the new version's page in full).

  Here such an error reloads the page once, wherever it surfaces: a promise nobody caught (most call
  sites await their action in an event handler or an effect), an error React reports (an async
  transition, or one reaching Next's own root error page), and the route groups' error pages
  (PageError). A call site that catches its own errors keeps its own message.
  - Loops: the reload is remembered in this tab (sessionStorage) and a second one within a minute is
    refused, so a page that fails the same way as it loads again is left as it is. Without storage
    (blocked, a private window) nothing is reloaded automatically: no loop can be ruled out.
  - Typing: when a text field on the page holds something the member typed, the reload goes through
    the browser's own "Leave site?" question first (the one the profile editor and the card studio
    already ask). Safari on iPhone and iPad never asks that question, so there the page reloads.
*/

/** sessionStorage: when this tab last reloaded itself for a new version (ms since the epoch). */
export const NEW_VERSION_RELOAD_KEY = "uniiverse.new-version-reload";
/** A second reload this soon after the first is refused (a page failing the same way as it loads). */
export const NEW_VERSION_RELOAD_PAUSE_MS = 60_000;

/** The error Next throws when the server no longer knows the page's Server Action (the page came from an earlier build). */
export function fromEarlierVersion(error: unknown): boolean {
  return unstable_isUnrecognizedActionError(error) || (error instanceof Error && error.name === "UnrecognizedActionError");
}

type ReloadStore = Pick<Storage, "getItem" | "setItem">;

/**
 * Whether the page may reload itself now, recording it when it may: not twice within the pause, and
 * never without storage (a loop could not be stopped).
 */
export function claimReload(storage: ReloadStore | null, now: number): boolean {
  if (!storage) return false;
  try {
    const last = Number(storage.getItem(NEW_VERSION_RELOAD_KEY));
    if (last > 0 && Math.abs(now - last) < NEW_VERSION_RELOAD_PAUSE_MS) return false;
    storage.setItem(NEW_VERSION_RELOAD_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

function sessionStore(): ReloadStore | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Fields whose typing counts as the member's work. */
const TYPED_INPUTS = new Set(["text", "email", "url", "tel", "password", "number"]);
/** A search box does not count: type="search", or a field that says it finds things (the champion and member finders are type="text" with role="combobox"). */
const SEARCH_ROLES = new Set(["combobox", "searchbox"]);
const typed = new WeakSet<EventTarget>();

/** What of a field decides whether typing in it counts (an element; `type` read on an input only). */
export type TypingField = Pick<Element, "tagName" | "getAttribute"> & { isContentEditable: boolean; type?: string };

/** Whether typing in this field counts as the member's work, which a reload would lose. */
export function countsAsTyping(field: TypingField): boolean {
  if (SEARCH_ROLES.has((field.getAttribute("role") ?? "").trim().toLowerCase())) return false;
  if (field.tagName === "TEXTAREA") return true;
  if (field.tagName === "INPUT") return TYPED_INPUTS.has(field.type ?? "text");
  return field.isContentEditable;
}

function isTextEntry(target: EventTarget | null): target is HTMLElement {
  return target instanceof HTMLElement && countsAsTyping(target);
}

/** A field on the page still holds something the member typed into it. */
function holdsTyping(): boolean {
  for (const el of document.querySelectorAll<HTMLElement>("input, textarea, [contenteditable]")) {
    if (!typed.has(el)) continue;
    const value = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : (el.textContent ?? "");
    if (value.trim()) return true;
  }
  return false;
}

/**
 * The browser's own question before leaving a page with unsaved typing, asked only for the reload
 * below. It listens from the first typing on: Chromium skipped the question for a listener added
 * just before the reload. Some browsers ask only when returnValue is set as well (Chromium's
 * headless shell among them), so both are. A page nobody typed on has no beforeunload listener
 * (one would keep Firefox from keeping the page for Back).
 */
let asking = false;
const askFirst = (e: BeforeUnloadEvent) => {
  if (!asking) return;
  asking = false;
  e.preventDefault();
  e.returnValue = true;
};

/** Reloads the page for the new version, unless the guard refuses; says whether it did. */
/**
 * For a call site that catches its own action errors and shows its own message (a read with nothing typed to lose: a game
 * opened under its card, a champion's preview): reloads the page for an error of an earlier build, as the page-wide
 * listeners do, and says whether the error was one. Where the reload is refused (a second within the pause, or no storage)
 * the caller shows UPDATED_WHILE_OPEN instead of its own "could not be loaded", which would send the reader round again.
 */
export function earlierVersionHandled(error: unknown): boolean {
  if (!fromEarlierVersion(error)) return false;
  reloadForNewVersion();
  return true;
}

/** What a read says where the page is from an earlier build and could not reload itself. */
export const UPDATED_WHILE_OPEN = "The app was updated while this page was open. Reload the page to continue.";

export function reloadForNewVersion(): boolean {
  if (!claimReload(sessionStore(), Date.now())) return false;
  asking = holdsTyping();
  window.location.reload();
  return true;
}

/** Mounted once by the root layout: reloads the page when an action of an earlier build fails anywhere on it. */
export function NewVersionReload() {
  React.useEffect(() => {
    let listening = false;
    const onRejection = (e: PromiseRejectionEvent) => {
      if (fromEarlierVersion(e.reason) && reloadForNewVersion()) e.preventDefault();
    };
    const onError = (e: ErrorEvent) => {
      if (fromEarlierVersion(e.error) && reloadForNewVersion()) e.preventDefault();
    };
    const onInput = (e: Event) => {
      if (!isTextEntry(e.target)) return;
      typed.add(e.target);
      if (!listening) window.addEventListener("beforeunload", askFirst);
      listening = true;
    };
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("error", onError);
    document.addEventListener("input", onInput, true);
    return () => {
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("error", onError);
      document.removeEventListener("input", onInput, true);
      window.removeEventListener("beforeunload", askFirst);
    };
  }, []);
  return null;
}
