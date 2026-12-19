import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import AdminError from "@/app/(admin)/error";
import AppError from "@/app/(app)/error";
import { PageError } from "./page-error";

/*
  The error screen's Try again (page-error.tsx) is Next's retry, which asks the server for the page
  again; reset, which only draws the same answer again, is used only where a host passes no retry
  (the 2.0 desktop's own router passes reset alone). Both route groups' error pages pass Next's
  props through. The browser test, a page whose server render fails once and then comes back, is
  e2e/page-error.spec.ts.
*/

// Markup has no clicks: the screen's button hands its click handler to the test instead.
const button = vi.hoisted(() => ({ onClick: undefined as (() => void) | undefined }));
vi.mock(import("@/components/ui/button"), async (original) => {
  const { createElement: h } = await import("react");
  const actual = await original();
  const Button = ({ onClick, children }: { onClick?: () => void; children?: ReactNode }) => {
    button.onClick = onClick;
    return h("button", { type: "button" }, children);
  };
  return { ...actual, Button: Button as unknown as typeof actual.Button };
});

const error = Object.assign(new Error("The page's query failed"), { digest: "1234567890" });
const back = { href: "/team", label: "Go to Team" };

/** Draws the screen, presses Try again and returns the markup. */
function pressTryAgain(screen: ReactElement): string {
  button.onClick = undefined;
  const html = renderToStaticMarkup(screen);
  expect(html).toContain(">Try again</button>");
  button.onClick!();
  return html;
}

describe("the error screen's Try again", () => {
  it("is Next's retry, which asks the server for the page again, and never reset, which draws the same failed answer", () => {
    const reset = vi.fn();
    const retry = vi.fn();
    const html = pressTryAgain(createElement(PageError, { error, reset, retry, back }));
    expect(retry).toHaveBeenCalledOnce();
    expect(reset).not.toHaveBeenCalled();
    expect(html).toContain("reference 1234567890");
  });

  it("is reset where the host passes no retry (the 2.0 desktop's own router)", () => {
    const reset = vi.fn();
    pressTryAgain(createElement(PageError, { error, reset, back }));
    expect(reset).toHaveBeenCalledOnce();
  });

  it.each([
    ["Player Mode", AppError],
    ["Admin Mode", AdminError],
  ])("%s's error page passes Next's retry through", (_mode, ErrorPage) => {
    const reset = vi.fn();
    const retry = vi.fn();
    pressTryAgain(createElement(ErrorPage, { error, reset, retry }));
    expect(retry).toHaveBeenCalledOnce();
    expect(reset).not.toHaveBeenCalled();
  });

  it("draws any thrown value, as Next passes what a Client Component threw: no reference without Next's digest", () => {
    const html = pressTryAgain(createElement(PageError, { error: null, reset: vi.fn(), retry: vi.fn(), back }));
    expect(html).toContain("This page hit a problem");
    expect(html).not.toContain("reference");
  });
});
