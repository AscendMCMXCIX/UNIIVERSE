"use client";

import * as React from "react";
import Link from "next/link";
import type { ErrorInfo } from "next/error";
import { fromEarlierVersion, reloadForNewVersion } from "@/components/new-version";
import { Button, buttonClass } from "@/components/ui/button";

/**
 * What a route group's `error.tsx` is given: Next's own props for it (ErrorInfo: what was thrown,
 * reset and retry), with retry optional. Next passes retry since 16.3; a host that draws the same
 * error pages without it (the 2.0 desktop's own router passes only reset) still gets a working
 * Try again, which then falls back to reset.
 */
export type ErrorPageProps = Omit<ErrorInfo, "retry"> & Partial<Pick<ErrorInfo, "retry">>;

/**
 * A page that threw (a route group's `error.tsx`): what happened, Try again, and a way back, inside
 * the app's shell, so navigation and the rest of the app stay usable instead of a blank screen.
 * Try again is Next's retry: it asks the server for the page again, then clears the screen, so a
 * failure that has passed recovers in place. Next's reset only clears the screen and draws the same
 * answer again, which after a Server Component's error is the same failure.
 * A Server Action of an earlier build (the page was open across a deploy) reloads the page once
 * instead (components/new-version.tsx); where that reload is refused, it says so and Try again
 * becomes Reload page, since trying the same action again cannot work.
 */
export function PageError({ error, reset, retry, back }: ErrorPageProps & { back: { href: string; label: string } }) {
  const earlier = fromEarlierVersion(error);
  React.useEffect(() => {
    if (earlier) reloadForNewVersion();
  }, [earlier, error]);
  // What was thrown: an Error from a Server Component (with Next's digest), any value from a Client Component.
  const thrown = error instanceof Error ? (error as Error & { digest?: string }) : null;
  return (
    <div className="mx-auto max-w-xl space-y-3 py-10" data-testid="page-error">
      <h1 className="text-lg font-bold">This page hit a problem</h1>
      <p className="text-sm text-fg-muted" data-testid="page-error-message">
        {earlier ? "The app was updated while this page was open. Reload the page to continue with the new version." : process.env.NODE_ENV !== "production" ? (thrown?.message ?? String(error)) : "Something went wrong while loading this page. It has been logged; nothing you entered was lost unless it was mid-save."}
      </p>
      {thrown?.digest ? <p className="font-mono text-xs text-fg-subtle">reference {thrown.digest}</p> : null}
      <div className="flex gap-2">
        {/* retry ?? reset: Next passes retry (16.3 on); a host that passes only reset (the 2.0 desktop's router) keeps a working Try again. */}
        <Button variant="primary" onClick={earlier ? () => window.location.reload() : (retry ?? reset)}>
          {earlier ? "Reload page" : "Try again"}
        </Button>
        <Link href={back.href} className={buttonClass("outline")}>
          {back.label}
        </Link>
      </div>
    </div>
  );
}

/** A page that does not exist (a `not-found.tsx`): said plainly, with a way back. */
export function PageNotFound({ back }: { back: { href: string; label: string } }) {
  return (
    <div className="mx-auto max-w-xl space-y-3 px-4 py-10" data-testid="not-found">
      <h1 className="text-lg font-bold">This page does not exist</h1>
      <p className="text-sm text-fg-muted">It may have been removed, or the address is mistyped.</p>
      <Link href={back.href} className={buttonClass("outline")}>
        {back.label}
      </Link>
    </div>
  );
}
