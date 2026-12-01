"use client";

import * as React from "react";
import Link from "next/link";
import { fromEarlierVersion, reloadForNewVersion } from "@/components/new-version";
import { Button, buttonClass } from "@/components/ui/button";

/**
 * A page that threw (a route group's `error.tsx`): what happened, Try again, and a way back, inside
 * the app's shell, so navigation and the rest of the app stay usable instead of a blank screen.
 * A Server Action of an earlier build (the page was open across a deploy) reloads the page once
 * instead (components/new-version.tsx); where that reload is refused, it says so and Try again
 * becomes Reload page, since trying the same action again cannot work.
 */
export function PageError({ error, reset, back }: { error: Error & { digest?: string }; reset: () => void; back: { href: string; label: string } }) {
  const earlier = fromEarlierVersion(error);
  React.useEffect(() => {
    if (earlier) reloadForNewVersion();
  }, [earlier, error]);
  return (
    <div className="mx-auto max-w-xl space-y-3 py-10" data-testid="page-error">
      <h1 className="text-lg font-bold">This page hit a problem</h1>
      <p className="text-sm text-fg-muted" data-testid="page-error-message">
        {earlier ? "The app was updated while this page was open. Reload the page to continue with the new version." : process.env.NODE_ENV !== "production" ? error.message : "Something went wrong while loading this page. It has been logged; nothing you entered was lost unless it was mid-save."}
      </p>
      {error.digest ? <p className="font-mono text-xs text-fg-subtle">reference {error.digest}</p> : null}
      <div className="flex gap-2">
        <Button variant="primary" onClick={earlier ? () => window.location.reload() : reset}>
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
