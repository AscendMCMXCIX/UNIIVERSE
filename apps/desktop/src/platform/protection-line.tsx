/*
  The desktop's answer to src/components/account-menu-line.tsx, which the desktop build swaps for
  this module (vite.config.ts, SWAPS): how this PC keeps the team's data, at the top of the account
  menu (8u; encryption-gate.md §5.2-5.5), from what the page knows of it (protection-state.ts):
    - in Memory, one line, always: "Kept in memory only: this PC's drive is not confirmed
      encrypted." It is an item of the menu, which opens the panel (§5.2): its title, its paragraph,
      after a start that removed the copy that reason's text (§5.3), the steps for the reason and the
      drive under their heading, the closing, and what the app's run may have left in the drive's
      free space (RV-X-A2), unless the removed text said it. The panel reads the status again as it
      opens, for its own text (protection-state.ts); once that reading confirms the drive, its steps
      go and its closing says so;
    - a change mid-session (`changed`, a Disk process): the line for its reason (§5.4), here and under
      the page header (ProtectionNotices, beside the app: start.ts);
    - in Disk mode, a line for each residual place that names a drive (§5.5), as the encryption
      notice shows them (start-screen.tsx).
  Nothing in it can be dismissed, and nothing turns the protection off: the panel only closes, and the
  line is there again the next time the menu opens. No text names the product or the member.
  Test ids, kept stable for the specs and the native check: protection-line (data-reason),
  protection-menu-changed and protection-changed (data-change), protection-residual (data-kind),
  protection-panel (data-reason, data-removed), protection-removed, protection-steps,
  protection-closing and protection-after-use (RV-X-A2). release.spec.ts reads every one of them.
  In WebView2, the native check's LM25 and LM26 (8w) read protection-line, protection-panel,
  protection-removed, protection-changed and protection-menu-changed.
*/
import { Fragment, useId, type ReactNode } from "react";
import { ShieldAlert } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { MenuItem, MenuSeparator } from "@/components/ui/menu";
import type * as Web from "../../../../src/components/account-menu-line";
import { PROTECTION_ADVICE } from "./device-advice";
import { closeProtectionPanel, openProtectionPanel, panelText, residualLines, useProtection, type ProtectionView } from "./protection-state";
import type * as Self from "./protection-line";
import { CHANGED_LINES } from "./session-screens";
import { ChangedLine } from "./start-screen";

/** A text with device-advice.ts's marks drawn: **a screen's name** in bold, `a command` as code. */
export function Marked({ text }: { text: string }): ReactNode {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <strong key={index} className="font-semibold text-fg">{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) return <code key={index} className="rounded bg-surface-2 px-1 font-mono text-xs text-fg">{part.slice(1, -1)}</code>;
    return <Fragment key={index}>{part}</Fragment>;
  });
}

/** A line of the menu that is no item: a group named by its own words, as the menu's notes are. */
function MenuLine({ testId, children, ...data }: { testId: string; children: ReactNode } & Record<`data-${string}`, string>) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="px-3 py-2 text-xs leading-snug text-fg">
      <p id={id} data-testid={testId} {...data}>
        {children}
      </p>
    </div>
  );
}

/** The top of the account menu: the Memory line, a change mid-session, the residual places; nothing when none applies. */
export function AccountMenuLine(): ReactNode {
  const view = useProtection();
  if (!view) return null;
  const memory = view.mode === "memory";
  const residual = residualLines(view);
  if (!memory && !view.changed && residual.length === 0) return null;
  return (
    <>
      {memory ? (
        <MenuItem onSelect={openProtectionPanel} icon={<ShieldAlert className="h-4 w-4" />} data-testid="protection-line" data-reason={view.reason ?? "confirmed"}>
          {/* The whole line, wrapped: the menu's items cut theirs short. */}
          <span className="block whitespace-normal py-1.5 leading-snug">{PROTECTION_ADVICE.line}</span>
        </MenuItem>
      ) : null}
      {view.changed ? (
        <MenuLine testId="protection-menu-changed" data-change={view.changed}>
          {CHANGED_LINES[view.changed]}
        </MenuLine>
      ) : null}
      {residual.map(({ kind, text }) => (
        <MenuLine key={kind} testId="protection-residual" data-kind={kind}>
          {text}
        </MenuLine>
      ))}
      <MenuSeparator />
    </>
  );
}

/** The panel the Memory line opens (§5.2, §5.3): it only closes. */
function ProtectionPanel({ view }: { view: ProtectionView }) {
  const text = panelText(view);
  return (
    <Dialog open onClose={closeProtectionPanel} size="form" title={text.title}>
      <div className="space-y-3 text-sm text-fg-muted" data-testid="protection-panel" data-reason={text.reason ?? "confirmed"} data-removed={view.removed ? "true" : "false"}>
        <p>{text.paragraph}</p>
        {text.removed ? (
          <p data-testid="protection-removed">
            <Marked text={text.removed} />
          </p>
        ) : null}
        {text.steps ? (
          <section>
            <h3 className="font-semibold text-fg">{text.stepsHeading}</h3>
            <p className="mt-1" data-testid="protection-steps">
              <Marked text={text.steps} />
            </p>
          </section>
        ) : null}
        <p data-testid="protection-closing">{text.closing}</p>
        {text.afterUse ? (
          <p data-testid="protection-after-use">
            <Marked text={text.afterUse} />
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Beside the app (start.ts): the line under the page header after a change mid-session, and the panel while it is open. */
export function ProtectionNotices(): ReactNode {
  const view = useProtection();
  if (!view) return null;
  return (
    <>
      {view.changed ? <ChangedLine change={view.changed} /> : null}
      {view.panel.open ? <ProtectionPanel view={view} /> : null}
    </>
  );
}

/** The same exports as the web module, checked when the desktop is type-checked. */
type Provides<T extends typeof Web> = T;
export type ProvidesWebExports = Provides<typeof Self>;
