import { sameApp } from "../router/link-target";
import { NativeError } from "./native";

/*
  Sign-out on the page (8u; PLAN-phase8 K2; desktop-session.md §3.13, with local-protection.md
  §3.4's desktopSignOut). The website's sign-out forms (the account menu's, the account screen's,
  Settings') post to /api/auth/logout, which only the website's server answers. In the app,
  installSignOutForms, which start.ts installs before anything else, takes such a submit in the
  capture phase on the document, so before any handler of the page:
    - the method and the address are the submitter's formmethod and formaction when it has them, else
      the form's method and action, read from their attributes as the browser reads them (a control
      named "action" or "method" cannot stand in for them);
    - a POST to the app's own /api/auth/logout is prevented, then signs out on this PC;
    - any other POST to the app's own /api, which nothing serves here, is prevented only;
    - everything else is left alone: a GET, a dialog, another origin, a page of the app, and React's
      function-action forms, whose action is React's javascript: address and which React prevents
      itself (react-dom 19's form actions);
    - the event's propagation is never stopped, so the forms' own onSubmit handlers still run (the
      account menu's tells the other windows of an account change).
  A form that escapes the listener (form.submit(), which fires no submit event) is the shell's to
  stop: it refuses the app's origin at /api and below (src-tauri/src/links.rs; N8, whose form half
  the native check runs).

  The sign-out itself (signOutFlow), as K2 has it: the signingOut screen, then native's sign_out,
  before anything touches the page's storage or the network. Native forgets the session on this PC,
  leaves the member's web folder for a new one, and restarts the app, which ends this document.
  Still here RESTART_LIMIT_MS later, the restart did not happen: signOutUnfinished, whose Retry signs
  out again; so does a sign_out that fails. A shell that does not restart (the test flavor's
  stand-in answers restarting: false) gets the sign-in, in a new document. One sign-out at a time:
  a second submit, or a press of the screen's button, while one runs changes nothing.
*/

/** How long the page waits for native's restart after the sign-out (K2: a new process within 15 s). */
export const RESTART_LIMIT_MS = 15_000;

/** The website's sign-out route, which the sign-out forms post to. */
export const SIGN_OUT_PATH = "/api/auth/logout";

/** A submit's method (lower case: get, post or dialog) and the address it goes to, resolved. */
export interface Submission {
  method: string;
  action: string;
}

/** What the listener does with a submit: sign out (and prevent it), prevent it only, or nothing. */
export type SubmitTarget = "signOut" | "prevent" | null;

/** What a submission asks of the app: a POST to its own /api/auth/logout signs out; any other POST to its /api is prevented; the rest is left alone. */
export function submitTarget(submission: Submission, page: URL): SubmitTarget {
  if (submission.method !== "post") return null;
  let url: URL;
  try {
    url = new URL(submission.action);
  } catch {
    return null;
  }
  if (!sameApp(url, page)) return null;
  if (url.pathname === SIGN_OUT_PATH) return "signOut";
  return url.pathname === "/api" || url.pathname.startsWith("/api/") ? "prevent" : null;
}

/** A form method attribute's state, as HTML reads it: post or dialog, else get (the missing and the invalid value's default). */
function methodOf(value: string | null): string {
  const method = (value ?? "").trim().toLowerCase();
  return method === "post" || method === "dialog" ? method : "get";
}

/**
 * The method and address a submit sends, as the browser works them out (HTML's form submission
 * algorithm): the submitter's formmethod and formaction attributes when it has them, else the form's
 * method and action; an empty action is the document's own address; resolved against the document's
 * base. Attributes, not properties: a control named "action" shadows the form's action property.
 */
function submissionOf(form: Element, submitter: Element | null): Submission | null {
  const own = (name: string, formName: string) => (submitter?.hasAttribute(name) ? submitter.getAttribute(name) : form.getAttribute(formName));
  const method = methodOf(own("formmethod", "method"));
  const document = form.ownerDocument;
  const action = own("formaction", "action") || document.URL;
  try {
    return { method, action: new URL(action, document.baseURI).href };
  } catch {
    return null;
  }
}

/**
 * Takes the sign-out forms' submits in the capture phase on `document`, before any handler of the
 * page: `signOut` runs for a POST to the app's own /api/auth/logout. Returns the uninstall.
 */
export function installSignOutForms(document: Document, signOut: () => void): () => void {
  const listener = (event: Event) => {
    const form = event.target;
    if (!form || typeof (form as Element).getAttribute !== "function" || (form as Element).localName !== "form") return;
    const submitter = (event as SubmitEvent).submitter ?? null;
    const submission = submissionOf(form as Element, submitter);
    if (!submission) return;
    let page: URL;
    try {
      page = new URL(document.URL);
    } catch {
      return;
    }
    const target = submitTarget(submission, page);
    if (target === null) return;
    event.preventDefault();
    if (target === "signOut") signOut();
  };
  document.addEventListener("submit", listener, true);
  return () => document.removeEventListener("submit", listener, true);
}

/** The screens the sign-out draws (session-screens.ts). */
export type SignOutScreen = "signingOut" | "signOutUnfinished";

export interface SignOutDeps {
  /** Stops what would act on the session's end meanwhile: the session's watch, the start's retries. */
  before?(): void;
  /** Draws `screen`: signingOut, with no actions; signOutUnfinished, whose button is `retry`. */
  show(screen: SignOutScreen, retry: () => void): void;
  /** Native's sign_out (start-inputs.ts): whether the app restarts now. */
  signOut(): Promise<{ restarting: boolean }>;
  /** The sign-in, in a new document: for a shell that does not restart. */
  toSignIn(): unknown;
}

/** The page's sign-out (desktopSignOut): one at a time; the function it gives runs it. */
export function signOutFlow(deps: SignOutDeps): () => Promise<void> {
  let running = false;
  const retry = () => void run();
  const unfinished = () => {
    running = false;
    deps.show("signOutUnfinished", retry);
  };
  async function run(): Promise<void> {
    if (running) return;
    running = true;
    deps.before?.();
    deps.show("signingOut", retry);
    let restarting: boolean;
    try {
      ({ restarting } = await deps.signOut());
    } catch (error) {
      console.error("[desktop] sign-out did not finish:", error instanceof NativeError ? error.kind : "error");
      unfinished();
      return;
    }
    if (!restarting) {
      await deps.toSignIn();
      return;
    }
    // Native restarts the app (K2): this document ends with its process.
    await new Promise((resolve) => setTimeout(resolve, RESTART_LIMIT_MS));
    console.error(`[desktop] sign-out: the app did not restart within ${RESTART_LIMIT_MS / 1000} s`);
    unfinished();
  }
  return run;
}
