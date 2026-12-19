"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Copy } from "lucide-react";
import type { AccountView } from "@/server/auth/account-admin";
import type { CertificationView } from "@/server/auth/certification-account";
import { closeCertificationWindowAction, createCertificationAccountAction, extendCertificationWindowAction, openCertificationWindowAction } from "@/server/actions/certification";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { useNow } from "@/components/ui/relative-time";
import { toast } from "@/components/ui/toast";
import { fillCertificationNotes } from "@/lib/certification-notes";
import { copyText } from "@/lib/copy-text";
import { formatCount, formatDate, formatDateTime } from "@/lib/format";
import { PLATFORM } from "@/lib/platform";

/*
  The certification account in Admin → People (ADR 0021's D2; auth/certification-account.ts): its
  badge and state for everyone who manages accounts, and for the Owner on the website its four
  switches: Create (in the Add account sheet), "Switch on for certification", "Extend by 7 days"
  and "Switch off now". The switches are drawn on the website alone (PLATFORM): their actions are
  in NOT_ON_DESKTOP, because switching on answers with the window's password, which never crosses
  the desktop's action call. That password reaches this page once, inside the notes the switch-on
  dialog fills in, and lives in that dialog's state alone: never the address, the browser's storage,
  a log or a notification. Closing the dialog drops it. Never how many sessions the account has:
  Admin never shows that of any account (docs/PRIVACY.md, "Sign-in sessions in Admin").
*/

const HOUR_MS = 3_600_000;

/**
 * The sentence a page writes for the account's state, read against `now`; an open window whose end has
 * passed reads as ended. The hours left are to the nearest hour (the end's date and time are exact): the
 * page's clock (useNow) moves each minute, so a window just opened reads 168 hours whichever side of
 * the minute its clock is.
 */
export function certificationState(view: CertificationView, now: Date): { state: CertificationView["state"]; words: string; tone: BadgeTone } {
  if (view.state === "off" || !view.endsAt) return { state: "off", words: "Off", tone: "neutral" };
  const left = new Date(view.endsAt).getTime() - now.getTime();
  if (view.state === "ended" || left <= 0) return { state: "ended", words: `Ended ${formatDate(view.endsAt)}: closing at the next housekeeping`, tone: "warn" };
  const hours = Math.round(left / HOUR_MS);
  const remaining = hours < 1 ? "less than an hour" : `${formatCount(hours)} ${hours === 1 ? "hour" : "hours"}`;
  return { state: "on", words: `On until ${formatDateTime(view.endsAt)}, ${remaining} left`, tone: "good" };
}

/** The state's words, by the browser's clock once the page has hydrated (useNow), so the hours left stay right. */
export function CertificationStateWords({ view, testId = "certification-state" }: { view: CertificationView; testId?: string }) {
  const { words } = certificationState(view, useNow());
  return (
    <span suppressHydrationWarning data-testid={testId}>
      {words}
    </span>
  );
}

/** The row's chip: the state in its tone. */
export function CertificationStateBadge({ view, className }: { view: CertificationView; className?: string }) {
  const { tone, words } = certificationState(view, useNow());
  return (
    <Badge tone={tone} className={className}>
      <span suppressHydrationWarning data-testid="certification-row-state">
        {words}
      </span>
    </Badge>
  );
}

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/**
 * The person view's switches, under the account's state. The Owner on the website: "Switch on for
 * certification" while off; "Extend by 7 days" and "Switch off now" while on; "Switch off now" once
 * ended (the housekeeping would close it). Anyone else, and the Owner in the desktop app, reads who
 * switches it and where. The server checks the Owner again, and the window's state, whatever this shows.
 */
export function CertificationControls({ account, viewerIsOwner }: { account: Pick<AccountView, "userId" | "certification">; viewerIsOwner: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [confirmOff, setConfirmOff] = React.useState(false);
  // The filled notes, the window's password in them: this dialog's alone, dropped when it closes.
  const [notes, setNotes] = React.useState<string | null>(null);
  const view = account.certification;
  if (!view) return null;
  if (!viewerIsOwner) {
    return (
      <p className="text-xs text-fg-subtle" data-testid="certification-owner-only">
        Only the Owner switches it on and off.
      </p>
    );
  }
  if (PLATFORM !== "web") {
    return (
      <p className="text-xs text-fg-subtle" data-testid="certification-website-only">
        Switch it on and off on the website.
      </p>
    );
  }

  const run = async <T,>(fn: () => Promise<Result<T>>): Promise<T | null> => {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    if (!r.ok) {
      toast.error("That did not work", { description: r.error });
      return null;
    }
    router.refresh();
    return r.data;
  };
  const switchOn = async () => {
    const opened = await run(openCertificationWindowAction);
    if (opened) setNotes(fillCertificationNotes({ date: formatDate(new Date()), username: opened.username, password: opened.password }));
  };
  const extend = async () => {
    const extended = await run(extendCertificationWindowAction);
    if (extended) toast.success(`Extended: on until ${formatDateTime(extended.endsAt)}.`);
  };
  const switchOff = async () => {
    const result = await run(closeCertificationWindowAction);
    setConfirmOff(false);
    if (result) toast.success(result.closed ? "Switched off: its password no longer works, and its desktop sign-ins have ended." : "It was already off. Nothing was changed.");
  };

  return (
    <div className="space-y-2" data-testid="certification-controls">
      <div className="flex flex-wrap gap-2">
        {view.state === "off" ? (
          <Button size="sm" variant="primary" wrap disabled={busy} onClick={() => void switchOn()} data-testid="certification-switch-on">
            Switch on for certification
          </Button>
        ) : null}
        {view.state === "on" ? (
          <Button size="sm" variant="outline" wrap disabled={busy} onClick={() => void extend()} data-testid="certification-extend">
            Extend by 7 days
          </Button>
        ) : null}
        {view.state !== "off" ? (
          <Button size="sm" variant="ghost" className="text-bad" wrap disabled={busy} onClick={() => setConfirmOff(true)} data-testid="certification-switch-off">
            Switch off now
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-fg-subtle">
        {view.state === "off" ? "Switch it on immediately before you submit: it opens for 7 days with a new password, shown once in the notes for certification." : "A window lasts 7 days and extends to 21 at most. Switch it off when the result arrives."}
      </p>
      <ConfirmDialog
        open={confirmOff}
        busy={busy}
        title="Switch the certification account off now?"
        description="Its password stops working at once, and every desktop app signed in with it is signed out. Switching it on again gives a new password."
        confirmLabel="Switch off now"
        onCancel={() => setConfirmOff(false)}
        onConfirm={() => void switchOff()}
      />
      <CertificationNotesDialog notes={notes} onClose={() => setNotes(null)} />
    </div>
  );
}

/** The notes for certification, filled in, shown once, with "Copy the notes" for the whole block. */
function CertificationNotesDialog({ notes, onClose }: { notes: string | null; onClose: () => void }) {
  const [copy, setCopy] = React.useState<"idle" | "copied" | "failed">("idle");
  const close = () => {
    setCopy("idle");
    onClose();
  };
  // Copies exactly the notes shown. If the browser refuses, it says so: the clipboard would
  // otherwise still hold whatever was copied before.
  const onCopy = async () => {
    if (notes === null) return;
    const ok = await copyText(notes);
    setCopy(ok ? "copied" : "failed");
  };
  return (
    <Dialog
      size="form"
      open={notes !== null}
      onClose={close}
      title="Notes for certification"
      description="Shown only once. Switching off and on again gives a new password."
      footer={
        <Button variant="primary" onClick={close} data-testid="certification-notes-done">
          Done
        </Button>
      }
    >
      {notes !== null ? (
        <div className="space-y-3 text-sm">
          <div className="whitespace-pre-wrap rounded-lg border border-border bg-bg-elevated p-3 text-fg [overflow-wrap:anywhere]" data-testid="certification-notes">
            {notes}
          </div>
          <Button size="sm" variant="outline" onClick={() => void onCopy()} data-testid="certification-copy">
            {copy === "copied" ? <Check className="h-3.5 w-3.5 text-good" /> : <Copy className="h-3.5 w-3.5" />} {copy === "copied" ? "Notes copied" : "Copy the notes"}
          </Button>
          {copy === "failed" ? (
            <p className="text-bad" role="alert">
              Could not copy automatically. Select the notes above and copy them by hand.
            </p>
          ) : null}
          <p className="text-fg-muted" data-testid="certification-paste">
            Paste it into Partner Center&apos;s Notes for certification, and nowhere else. If this computer keeps a clipboard history, clear it after pasting.
          </p>
          <p className="text-xs text-fg-subtle">Complete the line &ldquo;Changes in this release&rdquo; there.</p>
        </div>
      ) : null}
    </Dialog>
  );
}

/**
 * Create, for the Owner on the website, at the foot of the Add account sheet while there is no
 * certification account (the page passes it only then). It starts switched off, with no window.
 */
export function CreateCertificationAccount() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  if (PLATFORM !== "web") return null;
  const create = async () => {
    setBusy(true);
    const r = await createCertificationAccountAction();
    setBusy(false);
    if (!r.ok) return toast.error("That did not work", { description: r.error });
    toast.success("Certification account created.", { description: "It is off. Open it under Certification account to switch it on when a submission is ready." });
    router.refresh();
  };
  return (
    <section className="space-y-2 border-t border-border pt-3" data-testid="certification-create">
      <h3 className="text-sm font-semibold text-fg">Certification account</h3>
      <p className="text-sm text-fg-muted">A view-only account for Microsoft Store certification: its testers sign in to the desktop app with it, and only while you switch it on for a submission. It starts switched off.</p>
      <Button size="sm" variant="outline" wrap disabled={busy} onClick={() => void create()} data-testid="certification-create-button">
        {busy ? "Creating…" : "Create the certification account"}
      </Button>
    </section>
  );
}
