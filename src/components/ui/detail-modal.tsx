"use client";

import * as React from "react";
import { flushSync } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";
import { focusWindow, lastInput, letGoWhenPressed, opensFocusingItself } from "./input-kind";
import { noteModalAtRest, noteModalClosed, noteModalOpened } from "./top-layer";
import { LABELLED_CLOSE, WINDOW_CONTROL_TOUCH } from "./window-control";

/**
 * How much room a detail needs: compact for a short note, standard for a player or a champion,
 * wide for a match (scoreboards, timelines), full for content that genuinely needs the screen.
 * `sheet` is a choice to make (a list to pick from, then Save or Cancel): on a phone it rises from
 * the bottom edge, within reach of the thumb, and the page stays visible above it; wider screens
 * get a compact centred window. `form` is a few fields to type in (signing in): the whole screen on
 * phones, upright or sideways, with its header pinned and the rest scrolling under it, so the
 * on-screen keyboard (see useKeyboardFit) never leaves a field or the button out of reach; wider
 * screens get a compact centred window. `screen` is a whole screen of its own wherever it is used
 * (the phone's account menu): fixed to the screen's four edges, its header in place under the
 * status bar and only its body scrolling, when it must. `workspace` is a one-screen workspace's
 * window (docs/RESPONSIVE.md, "Windows in the workspace": the game window, All Champions' pane window,
 * the Matchup notes editor): as tall as its content, at most the window it opens in less 1rem above
 * and below, centred, up to 56.25rem wide (or a game's 76rem), whose content (in measured pages where
 * it would not fit) never scrolls. It only grows while it is open, so stepping through games never
 * makes it jump (useGrowOnly).
 *
 * Every size is placed and sized by the screen it is fixed to (its containing block: insets, and
 * percentages of it), not by viewport units (vh, svh, dvh, lvh, vw) or by measuring the viewport
 * from script, so a window's size and its place come from the same box and can never disagree. The
 * one exception is useKeyboardFit: while a field in the window is typed in, it fits the window above
 * the on-screen keyboard from the visual viewport. overlay-sizing.test.ts keeps it so. A window's body grows from its content, never from nothing:
 * see BODY_SCROLLS, the reason the account menu was a strip on the owner's iPhone.
 */
export type ModalSize = "compact" | "standard" | "wide" | "full" | "sheet" | "form" | "screen" | "workspace";

/**
 * What asked a window to close, as `canClose` hears it: its close button, Escape, a click (or a tap)
 * on the dimmed page around it, a pull down, or a control inside it (useModalClose: a sheet's Done).
 * A window that goes back a step before it closes (All Champions' workspace window: an opponent's
 * games back to the grid) does so for Escape only; every other request closes it, as ever.
 */
export type CloseRequest = "button" | "escape" | "backdrop" | "drag" | "control";

/**
 * A window's body: as tall as its content, growing into whatever room the window has to spare, and
 * shrinking to scroll once the window is as tall as it may be (flex: 1 1 auto, with min-height 0).
 *
 * Never `flex-1`, a body that grows from nothing (a zero flex basis). Safari 26 and earlier (iOS,
 * iPadOS and macOS 26) work out the height of a window that is as tall as its content (a dialog's
 * own fit-content height: every sheet, the compact windows, and the centred windows of wider
 * screens) as if such a body were empty, so the window collapses to its header, its paddings and
 * its footer. That is what the owner's iPhone showed on 10 Nov: the account menu a 95pt strip (its
 * border, 65pt header and 28pt of body padding, nothing else) and, before it, the account sheet a
 * 124pt strip at the foot of the screen. WebKit 26.0 draws exactly that, and collapses most other
 * sheets, the compact windows and the centred windows of wider screens the same way (the
 * scroll-as-one fallback, SHEET_SPARE_REM, sometimes redrew a collapsed sheet whole); the iOS 26
 * Simulator showed the panel at 95px and the filter sheet at 189px in Safari's tab. WebKit 27 and
 * Chromium draw both bodies alike, which is why no test saw it (docs/RESPONSIVE.md, "Safari 26").
 * overlay-sizing.test.ts keeps it so.
 */
const BODY_SCROLLS = "min-h-0 flex-auto overflow-y-auto overscroll-contain";

/**
 * The whole screen: phones, and any short window (a phone held sideways), where a centred window
 * would leave its content a strip. Stretched between the dialog's own top and bottom insets (the
 * browser's `inset-block: 0` for a modal dialog), so the screen it is fixed to gives its height.
 */
const WHOLE_SCREEN = "short:h-auto short:w-full short:max-h-none short:rounded-none short:border-0";

const SIZE: Record<ModalSize, string> = {
  // Phones: a centred card with a margin (short content), at most 85% of the screen's height.
  compact: "w-[calc(100%-1.5rem)] max-h-[85%] rounded-card sm:w-[min(30rem,calc(100%-2rem))] short:max-h-[calc(100%-1rem)]",
  // Phones: the whole screen (a small window would be hard to use), stretched between the dialog's
  // top and bottom insets; wider screens: a centred window as tall as its content (fit-content:
  // `auto` would stretch it there too, leaving a short window mostly empty), up to most of the
  // screen, then the body scrolls.
  standard: `h-auto w-full max-h-none rounded-none max-sm:pt-safe sm:h-fit sm:max-h-[min(88%,56rem)] sm:w-[min(42rem,calc(100%-3rem))] sm:rounded-card ${WHOLE_SCREEN}`,
  // A fixed height on wide screens, so switching tabs inside never makes the window jump.
  wide: `h-auto w-full max-h-none rounded-none max-sm:pt-safe sm:h-[min(90%,58rem)] sm:w-[min(76rem,calc(100%-3rem))] sm:rounded-card ${WHOLE_SCREEN}`,
  full: `h-auto w-full max-h-none rounded-none max-sm:pt-safe sm:h-[calc(100%-3rem)] sm:w-[calc(100%-3rem)] sm:rounded-card ${WHOLE_SCREEN}`,
  // Phones, and any short window (a phone held sideways): docked to the bottom edge, as tall as its
  // content up to the screen's height less a strip of the page above it (to tap away). The cap is a
  // share of the screen the sheet is fixed to, which does not move while a sheet is open (the page
  // behind cannot scroll), rather than svh, which iOS has reported less the safe areas in installed
  // apps (WebKit bug 254868). Sideways it spans up to 44rem, centred. Taller wider screens: a compact
  // centred window.
  sheet: "w-full max-h-[calc(100%-env(safe-area-inset-top)-2.5rem)] rounded-t-[1.25rem] border-b-0 max-sm:mb-0 max-sm:mt-auto sm:w-[min(30rem,calc(100%-2rem))] sm:max-h-[min(88%,52rem)] sm:rounded-card sm:border-b short:mb-0 short:mt-auto short:w-[min(44rem,100%)] short:max-h-[calc(100%-0.5rem)] short:rounded-b-none short:border-b-0",
  // As tall as its fields on wider screens (fit-content, the browser's own size for a dialog:
  // `auto` would stretch it between the dialog's top and bottom insets).
  form: `h-auto w-full max-h-none rounded-none border-0 max-sm:pt-safe sm:h-fit sm:max-h-[min(88%,44rem)] sm:w-[min(30rem,calc(100%-2rem))] sm:rounded-card sm:border ${WHOLE_SCREEN} short:pt-safe`,
  // The whole screen at every width it is used at: fixed to its four edges (inset 0, no height of
  // its own, nothing measured), under the status bar and the Dynamic Island (pt-safe), clear of the
  // notch sideways (the dialog's px-safe). Its content keeps a readable width (mobile-nav.tsx).
  screen: "inset-0 h-auto w-auto max-h-none rounded-none border-0 pt-safe",
  // A workspace window (the game window, All Champions' pane window, the Matchup notes editor): as tall as its content (fit,
  // don't fill: 30 Nov 2026), at most the box it is fixed to less 1rem above and below (WORKSPACE_WINDOW_INSET_REM; m-auto
  // centres it). Its measured pages are counted against that most height (fit-rows.tsx, cardEdge), never against its own box,
  // and it only grows while it is open (useGrowOnly).
  workspace: "h-fit max-h-[calc(100%-2rem)] w-[min(56.25rem,calc(100%-2rem))] rounded-card",
};

/**
 * A workspace window only grows while it is open (decision of 30 Nov 2026, with its content-sized height: SIZE.workspace): it
 * holds a min-height of the tallest it has been drawn (data-ws-held), so Previous and Next through games of other lengths never
 * make it jump; it lets go when it closes and when the window it opens in is resized (the screen's room changed: it is sized
 * to its content again). The measures inside it read it with that height let go (fit-rows.tsx, readNatural), so the hold never
 * feeds back into what it holds. A loading placeholder is not content (an element marked data-ws-loading: the game window's
 * skeleton, the champion picker's grid while the window opens): its height is never recorded, so a window that opens on a
 * shorter result (a game that cannot be shown: its message) is as tall as that result, and a step to the next game keeps the
 * last game's height while the next one loads. data-ws-held is the hold in px, which can be the window's own height: the
 * hole check reads the window with the hold let go (scripts/one-screen-facts.mjs, readHoles).
 */
function useGrowOnly(ref: React.RefObject<HTMLDialogElement | null>, active: boolean) {
  React.useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || !active) return;
    let held = 0;
    const release = () => {
      held = 0;
      dialog.style.minHeight = "";
      delete dialog.dataset.wsHeld;
    };
    const grow = () => {
      if (!dialog.open) return;
      // A placeholder is not content: read again a frame or two on, until what it stands for is drawn (whose height may be the
      // placeholder's own, which no resize would then report).
      if (dialog.querySelector("[data-ws-loading]")) return later();
      const h = dialog.getBoundingClientRect().height;
      if (h <= held + 0.5) return;
      held = h;
      dialog.style.minHeight = `${h}px`;
      dialog.dataset.wsHeld = String(Math.round(h));
    };
    // Read a frame later: a measure's own render (every row drawn for an instant, never painted: useRowBreaks) can reach the
    // observer as a size the window never shows; held, it would keep the window at the screen's height.
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(grow);
      });
    };
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(later) : null;
    observer?.observe(dialog);
    const resized = () => {
      release();
      later();
    };
    window.addEventListener("resize", resized);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", resized);
      release();
    };
  }, [ref, active]);
}

/**
 * The workspace window's widths (`workspaceWidth`): `pane`, All Champions' (the docked pane's narrow form,
 * up to 56.25rem: SIZE.workspace's own); `game`, a game's (the match window's wide 76rem, so the post-game
 * view keeps its two columns: under 56rem it takes its taller tablet grid), at the same fixed height.
 */
const WORKSPACE_WIDTH = { pane: "w-[min(56.25rem,calc(100%-2rem))]", game: "w-[min(76rem,calc(100%-2rem))]" } as const;
export type WorkspaceWidth = keyof typeof WORKSPACE_WIDTH;

/**
 * The motion of each size: a sheet slides up from the bottom edge on phones, a screen rises a little
 * into place, every window else rises into the centre. A screen drops its motion once it has run
 * (`data-entered`, see DetailModal), so whatever the browser does with an animation, the screen
 * rests where its styles put it; no frame of its motion is more than 1rem from there. Each fades its
 * dimmed backdrop out as it closes, so the page is never left dimmed for a frame and then bright.
 */
const MOTION: Partial<Record<ModalSize, string>> = {
  sheet: "motion-safe:sheet-in data-[closing=true]:sheet-out sm:motion-safe:modal-in sm:data-[closing=true]:modal-out short:motion-safe:sheet-in short:data-[closing=true]:sheet-out backdrop:transition-opacity backdrop:duration-150 data-[closing=true]:backdrop:opacity-0",
  screen: "motion-safe:not-data-[entered=true]:screen-in data-[closing=true]:screen-out backdrop:transition-opacity backdrop:duration-150 data-[closing=true]:backdrop:opacity-0",
  // A fade only: its row budgets measure it as it mounts, and modal-in's scale(0.97) would give them a box 3% short that
  // nothing measures again.
  workspace: "motion-safe:fade-in data-[closing=true]:modal-out backdrop:transition-opacity backdrop:duration-150 data-[closing=true]:backdrop:opacity-0",
};
/**
 * How long a screen's opening motion may take before it is dropped regardless (screen-in runs
 * 200 ms): the screen is then at rest even if the browser never reported the motion's end.
 */
const SCREEN_ENTER_MS = 400;

/**
 * On a phone those windows take the whole screen. One whose own header would fill more than this
 * share of it (the Team player window on a small phone) scrolls as one instead, as every window
 * does in a short window, so its content is never left a strip below the header.
 */
const FLOW_SHARE = 0.4;
/** Phones: below Tailwind's `sm`, where the windows above take the whole screen. */
const PHONE_QUERY = "(max-width: 39.99rem)";
/**
 * A docked sheet keeps its header and footer in place and only its body scrolls. Where they would
 * leave the body less room than the tallest control in it needs, with this much to spare (in rem),
 * the whole sheet scrolls as one instead, like a page, its header and footer included: large text,
 * or a page zoomed in, on a phone held sideways, where the account sheet's header and footer took
 * most of its height and its tiles, in the strip between them, could never be shown whole.
 */
const SHEET_SPARE_REM = 0.25;
/** What a sheet's body holds that must be seen whole to be used: its controls. */
const SHEET_CONTROLS = "a[href], button, input, select, textarea, [tabindex]:not([tabindex='-1'])";

/**
 * The backdrop and motion every modal on the site shares (detail windows and editors alike). The
 * page behind is dimmed, not blurred: a full-screen backdrop filter is redrawn on every frame of the
 * opening motion and was the largest drawing cost measured (see docs/UNIIVERSE_TECHNICAL_HANDOVER.md).
 */
export const MODAL_BACKDROP = "backdrop:bg-[rgb(2_6_23/0.7)] motion-safe:backdrop:fade-in";
export const MODAL_MOTION = "motion-safe:modal-in data-[closing=true]:modal-out data-[closing=true]:backdrop:opacity-0 backdrop:transition-opacity backdrop:duration-150";

/**
 * The close button keeps the top-right corner to itself: a custom header's content stays this far
 * from the corner's controls (the close button, and any Back or previous/next beside it), measured
 * by DetailModal because the close button is larger on touch screens. `CLEAR_OF_CONTROLS` is for
 * content beside them, `BELOW_CONTROLS` for content that starts under them (a header drawn as a
 * picture), `BELOW_CONTROLS_ON_PHONES` for a header that does so only on phones.
 */
const CLEARANCE_PX = 12;
export const CLEAR_OF_CONTROLS = "pr-[var(--modal-clear-right,4.5rem)]";
export const BELOW_CONTROLS = "pt-[var(--modal-clear-top,4.5rem)]";
export const BELOW_CONTROLS_ON_PHONES = "max-sm:pr-4 max-sm:pt-[var(--modal-clear-top,4.5rem)] sm:pr-[var(--modal-clear-right,4.5rem)]";

/** How long the closing motion runs before the window is removed (matches modal-out). */
const EXIT_MS = 140;
/**
 * How long a window's opening motion may take before it counts as at rest regardless (sheet-in, the
 * longest, runs 220 ms): what waits for it (the toasts, top-layer.ts) never waits for a motion the
 * browser did not report the end of.
 */
const REST_MS = 400;
/**
 * The opening motions a window's own animationend reports (MOTION, MODAL_MOTION): `fade-in` is the
 * workspace window's only (MOTION.workspace). Every window's ::backdrop fades in too (MODAL_BACKDROP),
 * and its animationend is dispatched on the dialog itself (its pseudoElement "::backdrop"): that one
 * never counts, or a sheet would be at rest (the toasts moved into it) while it still slides in.
 */
const OPENING_MOTIONS = new Set(["modal-in", "sheet-in", "screen-in", "fade-in"]);
/** Whether an animationend on the dialog is its own opening motion's end (never its backdrop's, never a fade it does not open with). */
export function opensWith(size: ModalSize, e: { animationName: string; pseudoElement?: string | null }): boolean {
  if (e.pseudoElement) return false;
  if (e.animationName === "fade-in") return size === "workspace";
  return OPENING_MOTIONS.has(e.animationName);
}
/**
 * When the window counts as open for its content (see AfterOpen): modal-in runs 180 ms on an
 * ease-out curve, which is over 90% of the way by 120 ms; the rest is a barely visible settle.
 */
const SETTLE_MS = 120;

/** True once the window has finished opening (immediately for reduced motion). */
const SettledContext = React.createContext(true);

/** Closes the window this is rendered in, with its closing motion, as the close button does. */
const CloseContext = React.createContext<() => void>(() => undefined);

/**
 * The way a window's own controls close it (a sheet's Done, a form's Cancel): the same request as
 * the close button and Escape, so the window leaves with its motion (and asks `canClose` first)
 * instead of vanishing when its owner stops rendering it.
 */
export function useModalClose(): () => void {
  return React.useContext(CloseContext);
}

/**
 * What opened a window that has just closed, for a window opened in the same render: one that
 * replaces another (a game opened from a player's Encounters, and Back to them) finds focus on the
 * page itself, the window before it gone, so it takes that window's opener and focus still goes
 * back there when the last of them closes. It takes the window's `refocus` too, where it had one:
 * a game opened from All Champions' workspace window, which steps aside for it, gives the focus
 * back where the preview's owner puts it (the pane that took the window's place on a resize), not
 * to the row the preview was first opened from (until 28 Nov 2026). Cleared on the next frame.
 */
let handedOver: { el: HTMLElement | null; refocus: (() => void) | null } | null = null;

/**
 * Heavy window content waits until the opening motion is over, so the first frames hold only the
 * window's shell and the motion never stalls on rendering, layout or images. Until then (and for
 * as long as the content itself is not ready) `fallback` is shown: a light loading state. The
 * content then renders as a transition (it can yield to input) and fades in.
 */
export function AfterOpen({ children, fallback = null, ready = true }: { children: React.ReactNode; fallback?: React.ReactNode; /** False while the content's data is still loading. */ ready?: boolean }) {
  const settled = React.useContext(SettledContext);
  return settled && ready ? <div className="motion-safe:fade-in">{children}</div> : <>{fallback}</>;
}

/** Where a sheet is docked to the bottom edge (SIZE.sheet): phones, and short windows. */
const DOCKED_QUERY = "(max-width: 39.99rem), (max-height: 480px)";
/** Distance a finger must travel before a touch counts as a drag (or a scroll), in px. */
const DRAG_SLOP = 6;
/** A sheet pulled down further than this share of its height (or 140px) closes when let go. */
const DISMISS_SHARE = 0.3;
/** ... or flicked down faster than this, in px per ms, over the last VELOCITY_WINDOW ms of the pull. */
const DISMISS_VELOCITY = 0.5;
const VELOCITY_WINDOW = 100;

/**
 * A docked sheet follows a finger pulling it down, and closes when let go far enough down or with a
 * flick (with its closing motion, from where the finger left it); otherwise it settles back. A pull
 * that starts in the sheet's body while the body is scrolled away from its top scrolls the body
 * instead, as a native sheet does. Touches that would move nothing inside the sheet (on its header,
 * on content that does not scroll, on the dimmed page around it) are kept from moving the page
 * behind: no rubber band, no browser toolbars sliding, which on iOS also resized the sheet. Taps are
 * untouched, so a tap on the dimmed page still closes the sheet and every link still works.
 *
 * Without `pull` (a screen, which has nothing to pull) only that last part stays, at every width: a
 * touch scrolls the screen's body where the body scrolls, and moves nothing anywhere else.
 */
function useSheetDrag(ref: React.RefObject<HTMLDialogElement | null>, enabled: boolean, onDismiss: () => boolean | void, pull = true, handles?: string, native = false) {
  React.useEffect(() => {
    const d = ref.current;
    if (!enabled || !d) return;
    const docked = window.matchMedia(DOCKED_QUERY);
    let startX = 0;
    let startY = 0;
    let dy = 0;
    // The pull's recent positions, for its speed as the finger leaves (a flick is judged by its end).
    let samples: Array<{ t: number; y: number }> = [];
    // idle: no touch; pending: too small a move to tell; drag: the sheet follows the finger; pass:
    // the browser scrolls the sheet's body; block: nothing moves, for the rest of the touch.
    let mode: "idle" | "pending" | "drag" | "pass" | "block" = "idle";
    let scroller: HTMLElement | null = null;
    // This touch may pull the window down: anywhere on a docked sheet, or on a handle (HANDLE) of a
    // window that takes the whole screen.
    let pullable = false;
    let onHandleTouch = false;
    let settleTimer = 0;
    const reset = () => {
      d.style.removeProperty("transform");
      d.style.removeProperty("transition");
      d.style.removeProperty("animation");
      d.style.removeProperty("opacity");
    };
    const canScroll = (el: HTMLElement | null) => !!el && el.scrollHeight > el.clientHeight + 1;
    // A page pinched to zoom: a finger pans the zoomed view to the part out of sight (the browser's
    // own move), so nothing is pulled or held while it is zoomed in.
    const zoomed = () => (window.visualViewport?.scale ?? 1) > 1.01;
    const onStart = (e: TouchEvent) => {
      const t = e.touches[0];
      // What floats over the window without being part of it (the toasts, data-floating) is not the
      // sheet: a finger on it pulls nothing.
      if ((pull && !docked.matches) || e.touches.length !== 1 || !t || zoomed() || (e.target as Element | null)?.closest?.("[data-floating]")) {
        mode = "pass";
        return;
      }
      // A whole-screen window pulls from its header only, and only where it takes the whole screen
      // (phones, short windows); anywhere else a touch is the browser's own, as it always was.
      const onHandle = !!handles && docked.matches && !!(e.target as Element | null)?.closest?.(handles);
      if (native && !onHandle) {
        mode = "pass";
        return;
      }
      pullable = pull || onHandle;
      onHandleTouch = onHandle;
      window.clearTimeout(settleTimer);
      startX = t.clientX;
      startY = t.clientY;
      dy = 0;
      samples = [{ t: e.timeStamp, y: t.clientY }];
      mode = "pending";
      // The dimmed page around the sheet is the dialog itself (its ::backdrop); content is inside it.
      scroller = e.target === d ? null : ((e.target as Element | null)?.closest?.("[data-sheet-scroll]") as HTMLElement | null);
      // A whole-screen window that scrolls as one (a small phone, large text, a short window) is
      // its own scroller: scrolled away from its top, a pull on its header scrolls it back up.
      if (onHandle && d.scrollHeight > d.clientHeight + 1) scroller = d;
    };
    const onMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (mode === "idle" || mode === "pass" || !t) return;
      const moveX = t.clientX - startX;
      const moveY = t.clientY - startY;
      if (mode === "pending") {
        if (Math.abs(moveX) < DRAG_SLOP && Math.abs(moveY) < DRAG_SLOP) return;
        const scrollable = canScroll(scroller);
        const onBackdrop = e.target === d;
        if (pullable && !onBackdrop && moveY > 0 && Math.abs(moveY) > Math.abs(moveX) && !(scrollable && scroller!.scrollTop > 0)) {
          mode = "drag";
          d.style.transition = "none";
        } else {
          // Not a pull down: a scrollable body scrolls itself; anything else moves nothing (on a
          // whole-screen window's header, the browser's own: a row in it may scroll sideways).
          mode = (native && onHandleTouch) || (scrollable && !onBackdrop) ? "pass" : "block";
        }
      }
      if (mode === "pass") return;
      if (e.cancelable) e.preventDefault();
      if (mode === "block") return;
      dy = Math.max(0, moveY);
      samples.push({ t: e.timeStamp, y: t.clientY });
      if (samples.length > 8) samples.shift();
      d.style.transform = `translateY(${dy}px)`;
    };
    const onEnd = () => {
      const was = mode;
      mode = "idle";
      if (was !== "drag") return;
      const last = samples[samples.length - 1]!;
      const from = samples.find((p) => last.t - p.t <= VELOCITY_WINDOW) ?? last;
      const velocity = (last.y - from.y) / Math.max(1, last.t - from.t);
      if (dy > Math.min(140, d.offsetHeight * DISMISS_SHARE) || velocity > DISMISS_VELOCITY) {
        // A whole-screen window carries on down from where the finger left it (its own closing
        // motion, a fade towards the centre, would jump back first); then it closes as any does.
        // Asked first: a window with unsaved edits may stay (canClose), and then settles back.
        const closes = onDismiss() !== false;
        if (closes && handles && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          d.style.animation = "none";
          d.style.transition = "transform 140ms var(--ease-emphasized), opacity 140ms linear";
          d.style.transform = "translateY(100%)";
          d.style.opacity = "0";
        }
        // Closes with sheet-out from this offset (its keyframes have no start), or at once for reduced motion.
        if (closes) return;
      }
      d.style.transition = "transform 180ms var(--ease-emphasized)";
      d.style.removeProperty("transform");
      settleTimer = window.setTimeout(reset, 200);
    };
    d.addEventListener("touchstart", onStart, { passive: true });
    d.addEventListener("touchmove", onMove, { passive: false });
    d.addEventListener("touchend", onEnd);
    d.addEventListener("touchcancel", onEnd);
    return () => {
      window.clearTimeout(settleTimer);
      d.removeEventListener("touchstart", onStart);
      d.removeEventListener("touchmove", onMove);
      d.removeEventListener("touchend", onEnd);
      d.removeEventListener("touchcancel", onEnd);
      reset();
    };
  }, [ref, enabled, onDismiss, pull, handles, native]);
}

/** What a whole-screen window is pulled down by: its header, and the bar it collapses to. */
const HANDLE = "[data-modal-handle]";
/**
 * The bar a whole-screen phone window's header collapses to once its body scrolls: 56px at every
 * text size, its one line of title cut short where it must (in rem it was 112px at 200%, over a
 * quarter of a phone held sideways).
 */
const COMPACT_BAR = "min-h-[56px]";
const COMPACT_BAR_PX = 56;
/** How far the body scrolls before the header collapses, in px (back at its top it opens again). */
const COMPACT_AFTER_PX = 8;

/**
 * The page behind a window stays exactly where it is: no scrolling, no rubber
 * band or pull-to-refresh (iOS and Android browsers), and no shift sideways when its scrollbar goes.
 * The scrollbar's width is the window's less the root's, believed only up to a scrollbar's width
 * (24px): a phone has none, and a browser that reports the window's size wrongly cannot push the
 * page sideways. Returns the way back.
 */
export function lockPage(): () => void {
  const root = document.documentElement;
  const body = document.body;
  const gap = Math.min(24, window.innerWidth - root.clientWidth);
  const prev = { overflow: root.style.overflow, overscroll: root.style.overscrollBehavior, padding: body.style.paddingRight };
  root.style.overflow = "hidden";
  root.style.overscrollBehavior = "none";
  if (gap > 0) body.style.paddingRight = `${gap}px`;
  return () => {
    root.style.overflow = prev.overflow;
    root.style.overscrollBehavior = prev.overscroll;
    body.style.paddingRight = prev.padding;
  };
}

/**
 * The padding lockPage gave the body in place of the page's scrollbar while a window holds the page
 * (0 when none does, or the page had no scrollbar): a box's room with the page's scrollbar given back
 * counts it too (All Champions' pane, useRoomForPane), so a window opening or closing never changes it.
 */
export function pageLockGap(): number {
  return parseFloat(document.body.style.paddingRight) || 0;
}

/**
 * The site's one window for contextual details (a player, a match, an analysis): it rises into
 * the centre of the screen over a dimmed page, which stays where it was underneath. Built on the
 * native <dialog>, so focus is trapped and the rest of the page is inert. Escape, the close button
 * and a click on the backdrop close it with a short fade (instant for reduced motion), the owner's
 * `onClose` committed at once as the fade ends (flushSync), as a close in an event is; focus then
 * returns to whatever opened it, and the page behind never scrolls or shifts while it is open.
 * `canClose` lets a window with unsaved edits ask first.
 *
 * Where the focus starts: a window opened by a tap or a click takes it itself (drawn without a
 * ring), as the account screen always does, so nothing in it is lit up as it opens; Safari ringed
 * the close button of every other window, the loudest thing in it. Opened from the keyboard (or by
 * nothing the reader did: a link to a game), its close button has the focus, ringed, so a keyboard
 * user sees where they are (input-kind.ts). Tab then reaches the window's controls in order. A
 * window that then focuses a field of its own (sign-in's username, from the effect of the component
 * that renders the window, which runs after this one's) keeps it. The window holds that focus only
 * until it is pressed or the focus moves on (focusWindow), and a press inside it on nothing
 * focusable, whenever it comes, leaves nothing focused (letGoWhenPressed): a click on its text
 * leaves the focus where a page leaves it, and the keys scroll its body. The browser focuses a
 * dialog itself at such a press, tabindex or not, and the keys then scrolled nothing.
 *
 * Whatever must show over the window is drawn inside it, the dialog being in the browser's top
 * layer: an ⓘ's bubble (InfoTip), and the toasts (Toaster), which come in once the window is at rest
 * and leave as its closing motion starts: its motion would carry them along (top-layer.ts).
 */
export function DetailModal({
  open,
  onClose,
  canClose,
  title,
  description,
  children,
  className,
  testId,
  size = "standard",
  headerExtra,
  header,
  headerClassName,
  titleId: titleIdProp,
  closeTestId,
  closeLabel,
  bodyTestId,
  headerTestId,
  bodyClassName,
  footer,
  footerTight = false,
  onSettled,
  innerScroll = false,
  sheetWidth = "standard",
  compactTitle,
  returnFocus,
  refocus,
  headless = false,
  headlessClose,
  workspaceWidth = "pane",
  fitHeight = false,
}: {
  open: boolean;
  onClose: () => void;
  /**
   * Return false to keep the window open (e.g. after declining to discard unsaved edits). It hears
   * what asked (CloseRequest), so a window can go back a step on Escape alone and still close at
   * once from a click on the dimmed page around it.
   */
  canClose?: (via: CloseRequest) => boolean;
  /** The window's name; shown unless a custom header is given (then it labels the dialog only). */
  title: string;
  description?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  testId?: string;
  size?: ModalSize;
  /** The window's own navigation (Back, previous / next): left of the close button, set apart from it by a divider. */
  headerExtra?: React.ReactNode;
  /** A custom header (e.g. a match result); it must contain an element with id={titleId}. */
  header?: React.ReactNode;
  headerClassName?: string;
  titleId?: string;
  closeTestId?: string;
  /**
   * The close button's word, shown beside its ✕ ("Close"): the labelled, outlined button
   * (LABELLED_CLOSE) instead of the quiet ✕, for a window whose close is its most prominent action
   * (All Champions' preview sheet, as its pane beside the list). Its name stays "Close".
   */
  closeLabel?: string;
  bodyTestId?: string;
  headerTestId?: string;
  bodyClassName?: string;
  footer?: React.ReactNode;
  /**
   * A compact footer on phones and in short windows (the game window's Previous/Next row): 0.375rem above its controls and
   * 0.5rem below, or the home indicator's inset where larger. Its controls keep their 44px. Every other window keeps the
   * footer's usual padding.
   */
  footerTight?: boolean;
  /** Called once the opening motion is over (see AfterOpen), e.g. to show content kept back until then. */
  onSettled?: () => void;
  /**
   * A sheet's width where it is a centred window (taller wider screens), from the Task dialog's
   * sizes (TASK_DIALOG_REM): standard for a form or a confirmation (30rem), picker for a choice
   * among many or an editor with a table (42rem), filters for a filter sheet (34rem: the five role
   * segments in view, no sideways scroller).
   */
  sheetWidth?: "standard" | "picker" | "filters" | "table";
  /**
   * The content scrolls itself (an editor with a fixed preview and toolbar): the body is a
   * fixed-height column that never scrolls, on every screen, short windows and phones included,
   * and the content gives one area of its own `min-h-0 flex-1 overflow-y-auto`. Only with a size
   * whose height is fixed (wide, full): in a window as tall as its content (compact, sheet, standard
   * and form from sm) that area would grow from nothing, which Safari 26 draws empty (BODY_SCROLLS).
   */
  innerScroll?: boolean;
  /** What the 56px bar a phone window's header collapses to shows (default: the title). */
  compactTitle?: React.ReactNode;
  /** Where the focus goes back to when nothing on the page opened the window (a window restored by Back, or opened by a deep link): its row in the list, say. */
  returnFocus?: () => HTMLElement | null;
  /**
   * The owner puts the focus back itself once the window has closed or left the page, on the next
   * frame (what the page draws in its place is there by then), instead of the window focusing what
   * opened it: for a window whose item changes while it is open, the row of the one it shows now
   * (All Champions' preview, whose ‹ › step from champion to champion), or the same control in the
   * pane that took its place. A window opened in its place still takes over what opened this one.
   */
  refocus?: () => void;
  /**
   * No header at all (neither the title bar nor a custom header, so no close button of its own): the
   * content holds the element with id={titleId} (focused as the window opens from the keyboard) and its
   * own labelled Close. The body is a column with no padding and no overflow of its own, for a window
   * of a fixed height (the workspace window): never one as tall as its content (BODY_SCROLLS).
   */
  headless?: boolean;
  /**
   * With `headless`: the content's own labelled Close (a selector inside the window), which takes the
   * focus as the window opens from the keyboard or by a link, as every other window's close button
   * does, ringed (the game window's "Close this game"). Without it the heading has that focus: All
   * Champions' workspace window, as its docked pane's heading does.
   */
  headlessClose?: string;
  /** With size="workspace": the window's width (WORKSPACE_WIDTH), All Champions' pane by default. */
  workspaceWidth?: WorkspaceWidth;
  /**
   * With size="full": as tall as its content on wider screens, at most the screen less 1.5rem above and below, its body
   * scrolling only past that (fit, don't fill: 30 Nov 2026; the profile's pools editor, whose short pools left a band of nothing
   * above its footer). The phone's whole screen is unchanged.
   */
  fitHeight?: boolean;
}) {
  const generated = React.useId();
  const titleId = titleIdProp ?? `modal-title-${generated}`;
  const descriptionId = description ? `modal-desc-${generated}` : undefined;
  const ref = React.useRef<HTMLDialogElement>(null);
  const opener = React.useRef<HTMLElement | null>(null);
  /** The refocus of the window this one took over from (handedOver), used where it has none of its own. */
  const inherited = React.useRef<(() => void) | null>(null);
  const returnFocusRef = React.useRef(returnFocus);
  const refocusRef = React.useRef(refocus);
  React.useLayoutEffect(() => {
    returnFocusRef.current = returnFocus;
    refocusRef.current = refocus;
  });

  const [closing, setClosing] = React.useState(false);
  const [settled, setSettled] = React.useState(false);
  // A window that closes (or hides behind another) opens with its motion again next time.
  const [wasOpen, setWasOpen] = React.useState(open);
  const headerRef = React.useRef<HTMLDivElement>(null);
  const grabberRef = React.useRef<HTMLDivElement>(null);
  const bodyRef = React.useRef<HTMLDivElement>(null);
  const footerRef = React.useRef<HTMLDivElement>(null);
  const closeRef = React.useRef<HTMLButtonElement>(null);
  // Scroll as one on a phone (see FLOW_SHARE), or a docked sheet with too little room for its body
  // (SHEET_SPARE_REM); measured once the window is on the page.
  const [flow, setFlow] = React.useState(false);
  // A screen's opening motion has run (or been given up on): its styles drop the motion (MOTION.screen).
  const [entered, setEntered] = React.useState(false);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (!open) {
      setSettled(false);
      setFlow(false);
      setEntered(false);
    }
    // A window kept on the page and opened again starts afresh: its last closing motion (held at its
    // end, out of sight, until the window was removed) is over. Left set, it ran again at once and
    // held the window out of sight while the page behind was inert.
    else setClosing(false);
  }
  const latest = React.useRef({ onClose, canClose, onSettled });
  React.useLayoutEffect(() => {
    latest.current = { onClose, canClose, onSettled };
  });
  useGrowOnly(ref, open && size === "workspace");
  const settle = React.useCallback(
    () =>
      React.startTransition(() => {
        setSettled(true);
        latest.current.onSettled?.();
      }),
    [],
  );
  const timer = React.useRef<number | null>(null);
  /** Set while this component closes the dialog itself, so the native close event is not a second request. */
  const selfClosing = React.useRef(false);

  const custom = header != null;
  /** The header stays put on every screen, short windows included, and only the body scrolls (see `form`). */
  const pinned = size === "form";
  /**
   * A sheet is docked to the bottom edge on phones and in short windows, its header and footer in
   * place and only its body scrolling (one scroll area, inside the sheet). Where that would leave
   * its body too little room (SHEET_SPARE_REM), the whole sheet is the one scroll area instead.
   */
  const docked = size === "sheet";
  /**
   * A screen fills the screen it is fixed to (SIZE.screen), its header in place under the status bar
   * and only its body scrolling when it must (large text, a phone held sideways, a 320pt screen), so
   * the close button never scrolls away. Nothing to pull: a touch that would move nothing inside it
   * moves nothing behind it (useSheetDrag without `pull`).
   */
  const screen = size === "screen";
  /** A window that takes the whole screen on phones and in short windows (SIZE): the phone window shell. */
  const whole = size === "standard" || size === "wide" || size === "full";
  // The phone window shell's header has collapsed to its 56px bar: the body (or, scrolling as one,
  // the window) has scrolled. Back at the top it opens again.
  const [compact, setCompact] = React.useState(false);
  if (!open && compact) setCompact(false);
  // The page behind keeps its place while a screen is open, whatever a browser does as the screen
  // opens or while it is open (revealing the control it focuses, a viewport that settles): the page's
  // position is noted before the screen is shown (layout effects run before the effect that shows
  // it) and put back whenever anything moves it while the screen is on the page. No browser run here
  // moved it; this makes "the page never moves" a guarantee rather than an observation. The page
  // cannot be scrolled by hand meanwhile (the scroll lock below), so nothing a member did is undone.
  React.useLayoutEffect(() => {
    const d = ref.current;
    if (!open || !screen || !d) return;
    const x = window.scrollX;
    const y = window.scrollY;
    const keep = () => {
      if (d.isConnected && (window.scrollX !== x || window.scrollY !== y)) window.scrollTo({ left: x, top: y, behavior: "instant" });
    };
    window.addEventListener("scroll", keep);
    const frame = requestAnimationFrame(keep);
    return () => {
      window.removeEventListener("scroll", keep);
      cancelAnimationFrame(frame);
    };
  }, [open, screen]);
  // The screen's opening motion is dropped once it has run, or after SCREEN_ENTER_MS whatever happened
  // to it (onAnimationEnd below ends it sooner): a motion the browser left unfinished, or drew
  // part-way, can never hold the screen anywhere but where its styles put it. At once for reduced motion.
  React.useEffect(() => {
    if (!open || !screen) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const t = window.setTimeout(() => setEntered(true), reduce ? 0 : SCREEN_ENTER_MS);
    return () => window.clearTimeout(t);
  }, [open, screen]);
  // How much room the corner controls take, for CLEAR_OF_CONTROLS and BELOW_CONTROLS: measured
  // before the window is first drawn, because the close button is larger on touch screens and a
  // Back label varies. Layout sizes, not on-screen boxes, so the opening motion's scale is no matter.
  const controlsRef = React.useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => {
    const d = ref.current;
    const c = controlsRef.current;
    if (!open || !custom || !d || !c) return;
    const measure = () => {
      const style = getComputedStyle(c);
      // An absolute cluster is placed within the header. A fixed one (a short window, or a phone
      // window that scrolls as one) is placed within the whole-screen window, whose padding keeps
      // the header clear of the notch, so that padding is not the header's to clear.
      const dialogStyle = style.position === "fixed" ? getComputedStyle(d) : null;
      const right = (parseFloat(style.right) || 0) - (dialogStyle ? parseFloat(dialogStyle.paddingRight) || 0 : 0);
      const top = (parseFloat(style.top) || 0) - (dialogStyle ? parseFloat(dialogStyle.paddingTop) || 0 : 0);
      d.style.setProperty("--modal-clear-right", `${Math.max(0, right) + c.offsetWidth + CLEARANCE_PX}px`);
      d.style.setProperty("--modal-clear-top", `${Math.max(0, top) + c.offsetHeight + CLEARANCE_PX}px`);
    };
    measure();
    // The cluster's own size (a Back label arriving), and the screen's (turning a phone moves the
    // cluster between placements). Not the window's size: the header's padding changes that.
    const observer = new ResizeObserver(measure);
    observer.observe(c);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [open, custom, flow]);
  React.useLayoutEffect(() => {
    const d = ref.current;
    const h = headerRef.current;
    if (!open || !custom || innerScroll || pinned || docked || screen || size === "compact" || !d || !h) return;
    const phone = window.matchMedia(PHONE_QUERY);
    // A ResizeObserver reports the first sizes before the window is first drawn, then every change
    // (content arriving in the header, the phone turning).
    const check = () => setFlow(phone.matches && h.offsetHeight > d.clientHeight * FLOW_SHARE);
    const observer = new ResizeObserver(check);
    observer.observe(d);
    observer.observe(h);
    phone.addEventListener("change", check);
    return () => {
      observer.disconnect();
      phone.removeEventListener("change", check);
    };
  }, [open, custom, innerScroll, pinned, docked, screen, size]);
  // A docked sheet whose header and footer would leave its body less room than the body's tallest
  // control needs, with SHEET_SPARE_REM to spare, scrolls as one. The room is the sheet less its
  // handle, header and footer, which is the same whichever way it scrolls, so the choice holds once
  // made; it is made again on every change of size (the text size, the phone turning, content
  // arriving), reported before the sheet is first drawn.
  React.useLayoutEffect(() => {
    const d = ref.current;
    const body = bodyRef.current;
    if (!open || !docked || innerScroll || !d || !body) return;
    const query = window.matchMedia(DOCKED_QUERY);
    const check = () => {
      const room = d.clientHeight - [grabberRef.current, headerRef.current, footerRef.current].reduce((sum, el) => sum + (el?.offsetHeight ?? 0), 0);
      const overflows = d.scrollHeight > d.clientHeight + 1 || body.scrollHeight > body.clientHeight + 1;
      let tallest = 0;
      for (const el of body.querySelectorAll<HTMLElement>(SHEET_CONTROLS)) tallest = Math.max(tallest, el.offsetHeight);
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setFlow(query.matches && overflows && room < tallest + SHEET_SPARE_REM * rem);
    };
    const observer = new ResizeObserver(check);
    for (const el of [d, body, ...body.children, headerRef.current, footerRef.current]) if (el) observer.observe(el);
    query.addEventListener("change", check);
    return () => {
      observer.disconnect();
      query.removeEventListener("change", check);
    };
  }, [open, docked, innerScroll]);

  // The phone window shell (PLAN S4a, container 8): on a phone, a whole-screen window's header
  // collapses to a 56px bar once its content scrolls, so the content gets the screen and the close
  // button stays in reach; back at the top the header opens again. It collapses only when the
  // content would still scroll with the header collapsed, so collapsing never takes away the very
  // scroll that collapsed it (and opens it again, and so on).
  React.useLayoutEffect(() => {
    const d = ref.current;
    const h = headerRef.current;
    const body = bodyRef.current;
    if (!open || !whole || innerScroll || !d || !h || !body) return;
    const phone = window.matchMedia(PHONE_QUERY);
    // A short window (a phone held sideways) takes the whole screen too, and scrolls the window as one
    // (short:overflow-y-auto; the body's own overflow is then visible): a plain title bar, sticky at its
    // top, collapses there as well, on the window's scroll (at 568 x 320 and 200% text it kept 44% of
    // the screen). A custom header scrolls away there instead, under its floating controls.
    const short = window.matchMedia("(max-height: 480px)");
    let frame = 0;
    const check = () => {
      frame = 0;
      if (!phone.matches && (custom || !short.matches)) return setCompact(false);
      const scroller = flow || (!custom && getComputedStyle(body).overflowY === "visible") ? d : body;
      const top = scroller.scrollTop;
      if (top <= 0) return setCompact(false);
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      // The header's own height, whether collapsed or not (scrollHeight: its content's).
      const full = h.scrollHeight;
      if (flow) {
        // Scrolling as one, nothing collapses: the bar comes once the header has gone up under it.
        if (top > Math.max(COMPACT_AFTER_PX, full - COMPACT_BAR_PX)) setCompact(true);
        else setCompact(false);
        return;
      }
      // A header no taller than the bar has nothing to give back: no bar over it.
      if (custom && full <= COMPACT_BAR_PX + 1) return setCompact(false);
      const saved = Math.max(0, full - 2.5 * rem);
      if (top > COMPACT_AFTER_PX && scroller.scrollHeight - scroller.clientHeight > saved + 3 * COMPACT_AFTER_PX) setCompact(true);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    d.addEventListener("scroll", onScroll, { passive: true });
    body.addEventListener("scroll", onScroll, { passive: true });
    phone.addEventListener("change", check);
    short.addEventListener("change", check);
    return () => {
      cancelAnimationFrame(frame);
      d.removeEventListener("scroll", onScroll);
      body.removeEventListener("scroll", onScroll);
      phone.removeEventListener("change", check);
      short.removeEventListener("change", check);
    };
  }, [open, whole, innerScroll, flow, custom]);

  // The window is out of the top layer as it closes or leaves the page, said while it is still on
  // the page (a layout effect's cleanup), so the toasts drawn in it are back in place before the
  // next frame (top-layer.ts); a window that closes with its motion says so as the motion starts
  // (requestClose), so they never ride it out. It says it is open once shown, and at rest once its
  // opening motion is over, in the effect below and onAnimationEnd.
  React.useLayoutEffect(() => {
    const d = ref.current;
    if (!open || !d) return;
    return () => noteModalClosed(d);
  }, [open]);

  React.useEffect(() => {
    const d = ref.current;
    if (!d) return;
    let letGo: () => void = () => undefined;
    if (open && !d.open) {
      const active = document.activeElement;
      const fromPage = active instanceof HTMLElement && active !== document.body;
      opener.current = fromPage ? active : (handedOver?.el ?? null);
      inherited.current = fromPage ? null : (handedOver?.refocus ?? null);
      d.showModal();
      // Where the focus starts (see above): the window itself after a tap or a click, and always for
      // a screen, until it is pressed or the focus moves on; else the close button, ringed for the
      // keyboard.
      if (screen || opensFocusingItself(lastInput())) letGo = focusWindow(d);
      // A headless window has no close button of its own: the content's labelled Close where it names one (the game
      // window), else its heading, as the pane's takes the focus opened from the keys (All Champions' workspace window).
      else if (headless) ((headlessClose ? d.querySelector<HTMLElement>(headlessClose) : null) ?? d.querySelector<HTMLElement>(`[id="${CSS.escape(titleId)}"]`))?.focus({ preventScroll: true });
      else closeRef.current?.focus({ preventScroll: true });
    }
    if (!open && d.open) {
      selfClosing.current = true;
      // The browser's own close puts the focus back on what had it before the window opened, and
      // may scroll that into view: a row partly under the phone's tab bar moved the list 70–109px
      // (UM.X4). With nothing inside focused it leaves the focus alone, and the cleanup below puts
      // it back without scrolling (preventScroll). Nothing is scrolled back afterwards, so a scroll
      // made on purpose as the window closes (a filter's Done, a link to a section) stands.
      if (d.contains(document.activeElement) && document.activeElement instanceof HTMLElement) document.activeElement.blur();
      d.close();
    }
    if (!open) return;
    noteModalOpened(d);
    // A press on nothing focusable in it leaves nothing focused, as on a page (see above).
    const presses = letGoWhenPressed(d);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const settleTimer = window.setTimeout(settle, reduce ? 0 : SETTLE_MS);
    // At rest once its opening motion has ended (onAnimationEnd), at once without one, and after
    // REST_MS whatever the browser reported: what is fixed inside it (the toasts) waits until then.
    let restTimer = 0;
    if (reduce) noteModalAtRest(d);
    else restTimer = window.setTimeout(() => noteModalAtRest(d), REST_MS);
    const unlock = lockPage();
    return () => {
      window.clearTimeout(settleTimer);
      window.clearTimeout(restTimer);
      unlock();
      presses();
      letGo();
      // Back to what opened the window, whether it was closed or removed from the page (or to the
      // window replacing it, see handedOver), or where its owner puts it (refocus). What opened it
      // counts only while it is still on the page: a row a paged list has drawn away since (Accounts'
      // person view stepped to someone on another page, the list following them) gives way to
      // returnFocus (the row of the one shown), read again on the next frame where it is gone by then.
      const back = (opener.current?.isConnected ? opener.current : null) ?? returnFocusRef.current?.() ?? null;
      const own = refocusRef.current ?? inherited.current;
      const handed = { el: back, refocus: own ?? null };
      handedOver = handed;
      requestAnimationFrame(() => {
        if (handedOver === handed) handedOver = null;
        if (own) return own();
        const el = back?.isConnected ? back : (returnFocusRef.current?.() ?? null);
        if (el?.isConnected) el.focus({ preventScroll: true });
      });
    };
  }, [open, settle, screen, headless, headlessClose, titleId]);

  React.useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  /** Asks to close (`via`: what asked, for canClose); false when the owner keeps it open (canClose: unsaved edits). */
  const requestClose = React.useCallback((via: CloseRequest): boolean => {
    if (timer.current !== null) return true;
    if (latest.current.canClose && !latest.current.canClose(via)) return false;
    const reduce = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      latest.current.onClose();
      return true;
    }
    setClosing(true);
    // Out of the top layer from now: the toasts drawn in it go back in place as its closing motion
    // starts, rather than riding it out of the screen (top-layer.ts).
    if (ref.current) noteModalClosed(ref.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      // The owner's close is committed at once, as a close in an event is (reduced motion's,
      // above). From a timer React would render it in a task of its own, and a frame can come
      // first: the window still open, the page under it inert, so a focus the owner gives back on
      // that frame went nowhere (Match History's game opened by a link, which has no opener to go
      // back to: e2e/matches-workspace.spec.ts, 28 Nov 2026).
      flushSync(() => latest.current.onClose());
    }, EXIT_MS);
    return true;
  }, []);
  const closeFromPull = React.useCallback(() => requestClose("drag"), [requestClose]);
  const closeFromControl = React.useCallback(() => void requestClose("control"), [requestClose]);
  // Sheets are pulled down from anywhere on them; whole-screen windows from their header (the
  // shell's bar included), on phones and in short windows, where they take the whole screen (PLAN
  // S4a: pull-down closes every full-screen phone window, not only sheets). The account screen is a
  // screen, not a window over an item: nothing on it pulls, and a touch moves nothing behind it.
  useSheetDrag(ref, open && (docked || screen), closeFromPull, docked);
  // Not a window whose content scrolls itself (Card Studio's editor: innerScroll), which has its own touch handling.
  useSheetDrag(ref, open && whole && !innerScroll, closeFromPull, false, HANDLE, true);

  // The close button alone in the top-right corner: the window's own navigation sits left of it,
  // past a divider, and nothing in the header comes within CLEARANCE_PX of either.
  const controls = (
    <>
      {headerExtra}
      {headerExtra ? <span aria-hidden className="mx-1.5 h-5 w-px shrink-0 bg-border-strong" data-testid="modal-controls-divider" /> : null}
      {/* A screen's close button is a quiet 36px circle whose touch area reaches 44px (touch-target),
          and it is not focused as the screen opens (the screen itself is): it once sat in a 48px
          ring of accent at the top of the account menu, the loudest thing on it. Any other window's
          close button has the focus as the window opens from the keyboard (the effect above). */}
      <button
        ref={closeRef}
        type="button"
        onClick={() => requestClose("button")}
        aria-keyshortcuts="Escape"
        className={
          closeLabel && !screen
            ? LABELLED_CLOSE
            : cn(
                "grid shrink-0 place-items-center transition-colors hover:text-fg focus-visible:outline-2 focus-visible:outline-accent",
                screen ? "touch-target h-9 w-9 rounded-full bg-surface-2/70 text-fg-muted hover:bg-surface-2" : `h-9 w-9 rounded-md text-fg-subtle hover:bg-surface-2 ${WINDOW_CONTROL_TOUCH}`,
              )
        }
        aria-label="Close"
        data-testid={closeTestId}
        data-labelled={closeLabel && !screen ? "" : undefined}
      >
        <X className={screen ? "h-[1.125rem] w-[1.125rem]" : "h-4 w-4"} aria-hidden={closeLabel && !screen ? true : undefined} />
        {closeLabel && !screen ? closeLabel : null}
      </button>
    </>
  );
  return (
    <dialog
      ref={ref}
      // Escape asks to close (so the motion runs and unsaved edits can be kept). This window's own
      // cancel and close only: React hands a window the cancel and close events of the windows opened
      // inside it too (a confirmation in the person view), which would close it with them.
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        requestClose("escape");
      }}
      // A close the browser forced (e.g. a repeated Escape) still reaches the owner.
      onClose={(e) => {
        if (e.target !== e.currentTarget) return;
        if (selfClosing.current) {
          selfClosing.current = false;
          return;
        }
        if (timer.current === null) latest.current.onClose();
      }}
      // A click (or a tap) on the dimmed page around it: the dialog itself is the target (its ::backdrop is its own).
      onClick={(e) => {
        if (e.target === ref.current) requestClose("backdrop");
      }}
      onAnimationEnd={(e) => {
        // The dialog's own motions only: not a descendant's, not its backdrop's (dispatched on the dialog, e.pseudoElement set).
        if (e.target !== ref.current || e.pseudoElement) return;
        // The opening motion is over: the content may render, and the window is at rest (the toasts
        // come into it, top-layer.ts).
        if (opensWith(size, e)) {
          settle();
          noteModalAtRest(e.currentTarget);
        }
        if (e.animationName === "screen-in") setEntered(true);
      }}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      data-closing={closing || undefined}
      // Closing ends the opening motion too, so the closing one is the only one left to run.
      data-entered={screen && (entered || closing) ? "true" : undefined}
      className={cn(
        // The workspace window has the pane's surface (its P1 is the pane's own, bg-surface), panel-depth's sheen, hairline and
        // shadow included: one surface or the other, never both, as cn does not merge classes (shadow-2xl and panel-depth both
        // set box-shadow, and the stylesheet's order would pick one).
        "max-w-none border p-0 text-fg open:flex open:flex-col",
        size === "workspace" ? "border-border bg-surface panel-depth" : "border-border-strong bg-bg-elevated shadow-2xl shadow-black/50",
        // A screen is fixed to the screen's edges (SIZE.screen): no auto margins. The window's own
        // focus (it takes the focus as it opens after a tap or a click, and always for a screen)
        // draws no ring: nothing in it is lit up.
        screen ? "m-0 px-safe outline-none" : "m-auto px-safe outline-none",
        !innerScroll && !pinned && !docked && !screen && size !== "workspace" && "short:overflow-y-auto short:overscroll-contain",
        // The workspace window holds measured pages counted against its most height: its overflow is visible, so anything that ever did not fit would show, not be cut.
        size === "workspace" ? "overflow-visible" : flow ? "overflow-y-auto overscroll-contain" : "overflow-hidden",
        MODAL_BACKDROP,
        MOTION[size] ?? MODAL_MOTION,
        // A table's sheet (the one-screen workspace's data windows: System Health's page speed and job runs): 60rem, its columns whole.
        // A workspace window's width (WORKSPACE_WIDTH): All Champions' pane by default, a game's or an editor's wide window.
        size === "sheet" && sheetWidth !== "standard" ? SIZE.sheet.replace("sm:w-[min(30rem,calc(100%-2rem))]", sheetWidth === "picker" ? "sm:w-[min(42rem,calc(100%-2rem))]" : sheetWidth === "table" ? "sm:w-[min(60rem,calc(100%-2rem))]" : "sm:w-[min(34rem,calc(100%-2rem))]") : size === "workspace" && workspaceWidth !== "pane" ? SIZE.workspace.replace(WORKSPACE_WIDTH.pane, WORKSPACE_WIDTH[workspaceWidth]) : size === "full" && fitHeight ? SIZE.full.replace("sm:h-[calc(100%-3rem)]", "sm:h-fit sm:max-h-[calc(100%-3rem)]") : SIZE[size],
        className,
      )}
      data-testid={testId}
      data-size={size}
      data-width={size === "workspace" ? workspaceWidth : undefined}
      data-flow={flow || undefined}
      // What a pull on a docked sheet scrolls before it drags the sheet (useSheetDrag): the body, or
      // the whole sheet while it scrolls as one.
      data-sheet-scroll={docked && flow ? "" : undefined}
    >
      {open ? (
        <CloseContext.Provider value={closeFromControl}>
          {/* Short windows (a phone held sideways) scroll as one: a large header would otherwise leave
              the body a strip. So does a phone window whose header would fill much of the screen
              (FLOW_SHARE). A custom header then scrolls away while its controls float at the top
              (under a bar that covers the status bar of the installed app); a plain title bar
              stays pinned, and so does the footer. A docked sheet scrolls as one only where its
              header and footer would leave its body too little room (SHEET_SPARE_REM), and then
              like a page: its header, the close button with it, goes up with the body, and its
              footer comes after the body's last line (a sheet is docked below the status bar, so
              no bar covers it). */}
          {flow && !docked ? <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-20 h-[env(safe-area-inset-top)] bg-bg-elevated/90" /> : null}
          {/* A docked sheet's handle: it can be pulled down to close (useSheetDrag). */}
          {docked ? (
            <div ref={grabberRef} aria-hidden className="flex shrink-0 justify-center pt-2 sm:hidden short:flex" data-testid="sheet-grabber">
              <span className="h-1 w-9 rounded-full bg-border-strong" />
            </div>
          ) : null}
          {/* The phone window shell's bar (see compact): a custom header (a game's result, a player's
              picture) collapses under it to 56px, or scrolls away under it where the window scrolls
              as one; the window's name and its controls stay in place, and it is a handle to pull
              the window down by. A plain title bar collapses to its title instead. */}
          {header && whole && !innerScroll ? (
            <div
              aria-hidden
              data-modal-handle=""
              data-testid="modal-compact-bar"
              data-compact={compact || undefined}
              className={cn(
                // The name beside the controls' room (a spacer as wide as they are), on one line, cut
                // short with an ellipsis where it would wrap: on its own line under the controls at a
                // large text size, the bar reached 224px of 568 (39%) at 320 and 200%.
                "pointer-events-none fixed inset-x-0 top-[env(safe-area-inset-top)] z-10 flex touch-none items-center border-b border-border bg-bg-elevated px-4 invisible opacity-0 transition-[opacity,visibility] duration-150 data-[compact=true]:pointer-events-auto data-[compact=true]:visible data-[compact=true]:opacity-100 sm:hidden",
                COMPACT_BAR,
              )}
            >
              <span className="min-w-0 grow truncate py-1 text-base font-semibold leading-tight">{compactTitle ?? title}</span>
              <span aria-hidden className="ml-auto h-px w-[calc(var(--modal-clear-right,4.5rem)-1rem)] shrink-0" />
            </div>
          ) : null}
          {headless ? null : header ? (
            <div ref={headerRef} className={cn("relative shrink-0 border-b border-border", compact && !flow && "max-h-[56px] overflow-hidden", headerClassName)} data-testid={headerTestId} data-modal-handle={whole ? "" : undefined} data-compact={compact || undefined}>
              {header}
              <span
                ref={controlsRef}
                data-testid="modal-controls"
                className={cn(
                  // Never past the screen's edge: where the controls are wider than the room (many
                  // actions, a large text size), they wrap, the close button last on the top row's right.
                  "flex max-w-[calc(100%-1rem)] flex-wrap-reverse items-center justify-end gap-1",
                  flow && !docked
                    ? "fixed right-[max(0.5rem,env(safe-area-inset-right))] top-[calc(env(safe-area-inset-top)+0.5rem)] z-20 rounded-lg bg-bg-elevated/85 shadow-lg backdrop-blur"
                    : screen
                      ? // Centred in the account screen's 52px bar at every width it opens at.
                        "absolute right-2 top-2"
                      : innerScroll || pinned || docked
                        ? "absolute right-2 top-2 sm:right-3 sm:top-3"
                        : "absolute right-2 top-2 z-20 sm:right-3 sm:top-3 short:fixed short:right-[max(0.5rem,env(safe-area-inset-right))] short:top-2 short:z-20 short:rounded-lg short:bg-bg-elevated/85 short:shadow-lg short:backdrop-blur",
                )}
              >
                {controls}
              </span>
            </div>
          ) : (
            // With the window's own navigation beside the close button (headerExtra: ‹ ›), the title keeps
            // 7rem at least: where that leaves the controls no room (a phone at a large text size), they
            // take a row of their own above it (wrap-reverse; items-end is then the top), the close
            // button first on its right, rather than be drawn over the title or past the screen's edge
            // (R6 review BX4). Without one the title and the close button always share the row.
            // Collapsed (the phone window shell, see compact), the title bar keeps its title on one line,
            // cut short with an ellipsis where it would wrap (the whole title stays the window's name:
            // aria-labelledby reads the text, not what is drawn), and the description goes to screen
            // readers only: at 320px with 200% text the bar takes under a quarter of the screen.
            <div ref={headerRef} className={cn("flex shrink-0 justify-between border-b border-border bg-bg-elevated px-4 sm:px-5 sm:py-4", compact ? "py-1.5" : "py-3", headerExtra ? cn("flex-wrap-reverse items-end gap-x-3", compact ? "gap-y-1" : "gap-y-2") : compact ? "items-center gap-3" : "items-start gap-3", !(docked && flow) && "short:sticky short:top-0 short:z-10", headerClassName)} data-testid={headerTestId} data-modal-handle={whole ? "" : undefined} data-compact={compact || undefined}>
              <div className={cn("min-w-0", headerExtra && "grow basis-28")}>
                <h2 id={titleId} className={cn("text-lg font-semibold leading-tight [overflow-wrap:anywhere]", compact && "truncate")} data-testid="modal-title">
                  {title}
                </h2>
                {description ? (
                  <p id={descriptionId} className={cn("mt-1 text-sm text-fg-muted", compact && "sr-only")}>
                    {description}
                  </p>
                ) : null}
              </div>
              <span className={cn("flex shrink-0 items-center gap-1", headerExtra && "ml-auto max-w-full flex-wrap-reverse justify-end")} data-testid="modal-controls">
                {controls}
              </span>
            </div>
          )}
          <div
            ref={bodyRef}
            className={cn(
              innerScroll
                ? "flex min-h-0 flex-auto flex-col overflow-hidden"
                : headless
                  ? "flex flex-auto flex-col"
                  : [
                    "px-4 sm:px-6",
                    // The last line keeps clear of the bottom edge, and of the home indicator where
                    // there is one (pb-safe-N: N steps, or the inset where larger; pb-safe alone was
                    // 0 px in a browser, with the text on the edge). With a footer, the footer keeps
                    // that clearance instead. A safe padding is the only one for its edge
                    // (globals.css), so the top is padded on its own beside it.
                    footer ? "py-4 sm:py-5" : "pt-4 pb-safe-4 sm:pt-5 sm:pb-safe-5",
                    flow ? "flex-none" : pinned || docked || screen ? BODY_SCROLLS : `${BODY_SCROLLS} short:flex-none short:overflow-y-visible`,
                  ],
              bodyClassName,
            )}
            data-testid={bodyTestId}
            data-sheet-scroll={(docked || screen) && !flow ? "" : undefined}
          >
            <SettledContext.Provider value={settled}>{children}</SettledContext.Provider>
          </div>
          {/* The footer's actions keep clear of the bottom edge: 1rem where a sheet is docked to it
              (phones and short windows), as a body's last line does, 0.75rem in a centred window and
              in the other windows, or the home indicator's inset where it is larger; a tight footer
              (footerTight) 0.5rem on phones and in short windows. */}
          {footer ? <div ref={footerRef} className={cn("flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border bg-bg-elevated px-4 sm:px-6", footerTight ? "pt-3 pb-safe-3 max-sm:pt-1.5 max-sm:pb-safe-2 short:pt-1.5 short:pb-safe-2" : docked ? "pt-3 pb-safe-4 sm:pb-safe-3 short:pb-safe-4" : "pt-3 pb-safe-3", !innerScroll && !pinned && !(docked && flow) && "short:sticky short:bottom-0 short:z-10 short:mt-auto", flow && !docked && "sticky bottom-0 z-10 mt-auto")}>{footer}</div> : null}
        </CloseContext.Provider>
      ) : null}
    </dialog>
  );
}
