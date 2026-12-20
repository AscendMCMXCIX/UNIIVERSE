/*
  The start screen and the copy's notices, built from the web's shared components (src/components/ui)
  and the design tokens; what they say is start-screen-model.ts's.
    - The start screen (startScreen, StartScreen) takes the window from index.html's first frame
      only when it has something to say (K6): the stage line once the start has taken 1.5 s, with
      the notice at 15 s; a stop screen at once, with its title, body and actions (the first one
      focused), the reason in a details block and Copy details; or, for a failure after it was
      drawn, the start's failure in showStartFailure's words. A failure before anything was drawn is
      left to showStartFailure (start.ts; K21).
    - The notices (CopyNotices), beside the app once it renders: the toast after a rebuild, the
      dialog for damage or a crash met while the app runs, and the toast for a full disk.
  The window is shown before the line could appear (the shell shows it on the page's first load:
  ADR 0016, K5), so an upgrade or a rebuild never runs in a hidden window.
*/
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Panel } from "@/components/ui/panel";
import { toast } from "@/components/ui/toast";
import type { CopyState } from "./copy-files";
import type { CopyStop, RebuildKind, StartStage, StopCopy, StopReason } from "./copy-lifecycle";
import {
  DISK_FULL_TOAST,
  nextStage,
  reasonFor,
  REPLACED_TITLE,
  REPLACED_TOAST_MS,
  replacedSentence,
  RUNTIME_DIALOGS,
  screenFor,
  SLOW_NOTICE,
  SLOW_NOTICE_MS,
  stageLine,
  START_SCREEN_DELAY_MS,
  type RuntimeNotices,
  type StopAction,
} from "./start-screen-model";
import { residualLines, useProtection } from "./protection-state";
import { ACTION_LABELS, CHANGED_LINES, MEMORY_LINE, sessionScreen, type ConnectionReason, type SessionAction, type SessionScreenKind } from "./session-screens";
import type { ProtectionChange } from "./start-status";

/** What the start screen shows. */
export type StartView =
  /** `memory`: a Memory start, whose line is encryption-gate.md §5.1's (session-screens.ts, MEMORY_LINE). */
  | { kind: "stage"; stage: StartStage; slow: boolean; memory?: true }
  /** A session screen (session-screens.ts): the start's own stops and steps before any copy (8s). */
  | { kind: "session"; screen: SessionScreenKind; reason?: ConnectionReason }
  | { kind: "stop"; reason: StopReason; copy: StopCopy; shown: string; actions: readonly StopAction[]; details(): Promise<string> }
  | { kind: "failed"; message: string };

export interface StartActions {
  /** Try again: the page loads again (copy-window.ts, reloadWindow). */
  tryAgain(): void;
  /** Repair, for this copy: the request goes in the recovery log, then the page loads again. */
  repair(copyId: string): void;
  /** Copy details' writing (copy-window.ts, copyText). */
  copy(text: string): Promise<void>;
}

const stageKey = (stage: StartStage) => (typeof stage === "object" ? `replacing-${stage.replacing}` : stage);

const nothing = () => {};
const NO_SESSION_ACTIONS: SessionActions = { tryAgain: nothing, signOut: nothing, continue: nothing, openWebsite: nothing };

function StopPanel({ view, actions }: { view: Extract<StartView, { kind: "stop" }>; actions: Pick<StartActions, "tryAgain" | "copy"> & { repair?: () => void } }) {
  const screen = screenFor(view.reason, view.copy);
  const heading = useRef<HTMLHeadingElement>(null);
  const [copied, setCopied] = useState<"" | "done" | "failed">("");
  const offered = view.actions.filter((action) => action !== "repair" || actions.repair);
  // Focus goes to the first action (autoFocus below); with none, to the title, so it is read first.
  const none = offered.length === 0;
  useEffect(() => {
    if (none) heading.current?.focus();
  }, [none]);
  const copy = async () => {
    try {
      await actions.copy(await view.details());
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  };
  return (
    <Panel className="w-full max-w-lg p-6" data-testid="start-stop" data-reason={view.reason}>
      <h1 ref={heading} tabIndex={none ? -1 : undefined} className="text-lg font-bold text-fg outline-none">
        {screen.title}
      </h1>
      {screen.body ? <p className="mt-2 text-sm text-fg-muted">{screen.body}</p> : null}
      {offered.length ? (
        <div className="mt-5 flex flex-wrap gap-2">
          {offered.map((action, index) =>
            action === "retry" ? (
              <Button key={action} autoFocus={index === 0} variant="primary" onClick={actions.tryAgain}>
                Try again
              </Button>
            ) : (
              <Button key={action} autoFocus={index === 0} variant="outline" onClick={actions.repair}>
                Repair
              </Button>
            ),
          )}
        </div>
      ) : null}
      <details className="mt-5 text-sm" data-testid="start-details">
        <summary className="cursor-pointer text-fg-muted hover:text-fg">Details</summary>
        <p className="mt-2 break-words font-mono text-xs text-fg-subtle" data-testid="start-reason">
          {view.shown}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" onClick={copy}>
            Copy details
          </Button>
          <span role="status" aria-live="polite" className="text-xs text-fg-muted">
            {copied === "done" ? "Copied" : copied === "failed" ? "The details could not be copied" : ""}
          </span>
        </div>
      </details>
    </Panel>
  );
}

/** The start screen: the stage line, a stop screen, or the start's failure. */
/** What the session screens' actions do (start.ts gives them). */
export type SessionActions = Record<SessionAction, () => void>;

/** A session screen: its title, its paragraphs and its actions, the first focused (or the title, with none). */
export function SessionPanel({ view, actions }: { view: Extract<StartView, { kind: "session" }>; actions: SessionActions }) {
  const screen = sessionScreen(view.screen, view.reason);
  const heading = useRef<HTMLHeadingElement>(null);
  const none = screen.actions.length === 0;
  useEffect(() => {
    if (none) heading.current?.focus();
  }, [none, view.screen]);
  return (
    <main className="fixed inset-0 grid place-items-center overflow-y-auto p-6">
      <Panel className="w-full max-w-lg p-6" data-testid="start-session" data-kind={view.screen} {...(view.reason ? { "data-reason": view.reason } : {})}>
        <h1 ref={heading} tabIndex={none ? -1 : undefined} className="text-lg font-bold text-fg outline-none">
          {screen.title}
        </h1>
        {screen.body.map((paragraph) => (
          <p key={paragraph} className="mt-2 text-sm text-fg-muted">
            {paragraph}
          </p>
        ))}
        {view.screen === "encryptionNotice" ? <NoticeResidual /> : null}
        {screen.actions.length ? (
          <div className="mt-5 flex flex-wrap gap-2">
            {screen.actions.map((action, index) => (
              <Button key={action} autoFocus={index === 0} variant={index === 0 ? "primary" : "outline"} onClick={actions[action]} data-testid={`start-${action}`}>
                {ACTION_LABELS[action]}
              </Button>
            ))}
          </div>
        ) : null}
      </Panel>
    </main>
  );
}

/** The encryption notice's residual lines (encryption-gate.md §5.5, 8u): one for each place Windows may write to on a drive that is not confirmed, when it names the drive. */
function NoticeResidual() {
  const view = useProtection();
  if (!view) return null;
  return residualLines(view).map(({ kind, text }) => (
    <p key={kind} className="mt-2 text-sm text-fg-muted" data-testid="protection-residual" data-kind={kind}>
      {text}
    </p>
  ));
}

export function StartScreen({ view, actions }: { view: StartView; actions: Pick<StartActions, "tryAgain" | "copy"> & { repair?: () => void } & { session?: SessionActions } }) {
  if (view.kind === "session") return <SessionPanel view={view} actions={actions.session ?? NO_SESSION_ACTIONS} />;
  if (view.kind === "failed") {
    return (
      <p role="alert" className="fixed inset-0 grid place-items-center p-6 text-center text-sm text-fg" data-testid="start-failed">
        UNIIVERSE could not start: {view.message}
      </p>
    );
  }
  if (view.kind === "stop") {
    return (
      <main className="fixed inset-0 grid place-items-center overflow-y-auto p-6">
        <StopPanel view={view} actions={actions} />
      </main>
    );
  }
  const { line, sentence } = view.memory ? { line: MEMORY_LINE, sentence: undefined } : stageLine(view.stage);
  return (
    <div role="status" aria-live="polite" className="fixed inset-0 grid place-items-center p-6" data-testid="start-stage" data-stage={stageKey(view.stage)}>
      <div className="max-w-md text-center text-sm text-fg-muted">
        <p>{line}</p>
        {sentence ? <p className="mt-1">{sentence}</p> : null}
        {view.slow ? (
          <p className="mt-3" data-testid="start-slow">
            {SLOW_NOTICE}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** Where the start screen draws: the app's React root (start.ts creates it). */
export interface ScreenRoot {
  render(children: ReactNode): void;
}

export interface StartScreenControl {
  /** A session screen, at once: the timers end, as for a stop. */
  session(screen: SessionScreenKind, actions: SessionActions, reason?: ConnectionReason): void;
  /** Where the copy stood: a start with no finished copy sets one up. */
  found(state: CopyState): void;
  /** A stage the start reached: drawn from 1.5 s on. */
  stage(stage: StartStage): void;
  /** The start stopped: its screen, at once. */
  stop(stop: CopyStop, details: () => Promise<string>): void;
  /**
   * A failure that is not a stop: drawn in place of the screen, as showStartFailure words it, when
   * the screen was drawn. False when nothing was drawn yet: the caller leaves it to showStartFailure.
   */
  failed(error: unknown): boolean;
  /** The start is done: the timers end, and the app renders next. */
  done(): void;
}

/**
 * The start screen's timing: the line at 1.5 s, the notice at 15 s (start-screen-model.ts), both from
 * the start's beginning. A screen made later (8s: the session's status and its check come first)
 * is told how long the start has run (elapsedMs), and draws at once what is already due.
 */
export function startScreen(
  root: ScreenRoot,
  actions: StartActions,
  { delayMs = START_SCREEN_DELAY_MS, slowMs = SLOW_NOTICE_MS, memory = false, elapsedMs = 0 }: { delayMs?: number; slowMs?: number; memory?: boolean; elapsedMs?: number } = {},
): StartScreenControl {
  let stage: StartStage = "opening";
  let reached = false;
  let visible = false;
  let slow = false;
  let drawn = false;
  let ended = false;
  const draw = (view: StartView, repair?: () => void) => {
    drawn = true;
    root.render(<StartScreen view={view} actions={{ tryAgain: actions.tryAgain, copy: actions.copy, ...(repair ? { repair } : {}) }} />);
  };
  const drawStage = () => draw({ kind: "stage", stage, slow, ...(memory ? { memory: true as const } : {}) });
  const showLine = () => {
    visible = true;
    drawStage();
  };
  const markSlow = () => {
    slow = true;
    if (visible) drawStage();
  };
  const timers: Array<ReturnType<typeof setTimeout>> = [];
  if (elapsedMs >= slowMs) slow = true;
  else timers.push(setTimeout(markSlow, slowMs - elapsedMs));
  if (elapsedMs >= delayMs) showLine();
  else timers.push(setTimeout(showLine, delayMs - elapsedMs));
  const end = () => {
    ended = true;
    for (const timer of timers) clearTimeout(timer);
  };
  return {
    found(state) {
      if (!reached && (state.state === "none" || state.state === "incomplete")) stage = "creating";
    },
    stage(next) {
      reached = true;
      stage = nextStage(stage, next);
      if (visible && !ended) drawStage();
    },
    stop(stop, details) {
      end();
      const copyId = stop.copyId;
      draw(
        { kind: "stop", reason: stop.reason, copy: stop.copy, shown: reasonFor(stop), actions: screenFor(stop.reason, stop.copy).actions, details },
        copyId === null ? undefined : () => actions.repair(copyId),
      );
    },
    session(screen, sessionActions, reason) {
      end();
      drawn = true;
      root.render(<StartScreen view={{ kind: "session", screen, ...(reason ? { reason } : {}) }} actions={{ tryAgain: actions.tryAgain, copy: actions.copy, session: sessionActions }} />);
    },
    failed(error) {
      end();
      if (!drawn) return false;
      draw({ kind: "failed", message: error instanceof Error ? error.message : String(error) });
      return true;
    },
    done: end,
  };
}

/**
 * The copy's notices beside the app: the toast after a rebuild, once the app has rendered (the
 * Toaster is the root layout's); the dialog for damage or a crash while the app runs, with Restart
 * now and Later; and the toast for a full disk.
 */
export function CopyNotices({ replaced, notices, restart }: { replaced?: RebuildKind; notices: RuntimeNotices; restart: () => void }) {
  useEffect(() => {
    if (replaced) toast.info(REPLACED_TITLE, { description: replacedSentence(replaced), duration: REPLACED_TOAST_MS });
  }, [replaced]);
  const dialog = useSyncExternalStore(notices.subscribe, notices.dialog, notices.dialog);
  const diskFull = useSyncExternalStore(notices.subscribe, notices.diskFull, notices.diskFull);
  useEffect(() => {
    if (diskFull > 0) toast.warning(DISK_FULL_TOAST.title, { description: DISK_FULL_TOAST.description });
  }, [diskFull]);
  if (!dialog) return null;
  const { title, body } = RUNTIME_DIALOGS[dialog];
  return (
    <Dialog
      open
      onClose={notices.dismiss}
      size="form"
      title={title}
      description={body}
      footer={
        <>
          <Button variant="ghost" onClick={notices.dismiss} data-testid="copy-later">
            Later
          </Button>
          <Button variant="primary" onClick={restart} data-testid="copy-restart">
            Restart now
          </Button>
        </>
      }
    />
  );
}

/**
 * The line under the page header after a change mid-session (encryption-gate.md §5.4): a Disk
 * process in which a reading of the drive refused. It stays: nothing of the app can undo it but a
 * restart. protection-line.tsx draws it beside the app from what the page last read (8u), as it
 * draws the account menu's line and panel.
 */
export function ChangedLine({ change }: { change: ProtectionChange }) {
  return (
    <p role="status" className="fixed inset-x-0 top-14 z-40 mx-auto w-fit max-w-3xl rounded-md border border-warn bg-surface px-4 py-2 text-sm text-fg" data-testid="protection-changed" data-change={change}>
      {CHANGED_LINES[change]}
    </p>
  );
}
