/*
  Nothing of the page is dragged out of the window (RV-G2-C2). The shell leaves drags and drops to
  the web view (src-tauri/tauri.conf.json, dragDropEnabled: false, so a file dropped on the page
  reaches it as in a browser), and the web view runs a drag that starts in the page as a browser
  does: Chromium, which WebView2 is, hands a dragged image's bytes, or a link, to the window it is
  dropped on, and a folder or the desktop writes it there as a file (from Chromium's drag data, not
  watched in WebView2 here: the native check's dragOut checks the page's half on each shell's web
  view, and a drop onto a folder is a look by hand on the runner). A player's picture or an OP.GG
  link could so be written to a drive the app does not control, in Memory as in Disk.

  The page has no drag of its own (its reordering is by pointer, sortable-pool.tsx), so start.ts
  installs stopDragsOut before anything else: every dragstart is cancelled in the capture phase on
  the document, before any handler of the page, whatever it starts on (an image, a link, a
  selection). Its propagation is not stopped, so the page's own handlers still see it, cancelled.
  The desktop's style sheet makes images and links not draggable at all (styles.css,
  -webkit-user-drag: none), so a press on them does not start a drag to cancel. Drops into the
  window, which start no drag in the page, are left alone.
*/

/** Cancels every drag that starts in `document`, in the capture phase, before the page's own handlers. Returns the uninstall. */
export function stopDragsOut(document: Document): () => void {
  const cancel = (event: Event) => event.preventDefault();
  document.addEventListener("dragstart", cancel, true);
  return () => document.removeEventListener("dragstart", cancel, true);
}
