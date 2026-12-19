import { describe, expect, it } from "vitest";
import { refusalMessage } from "./action-refusals";
import { DesktopActionError } from "./server-actions";

/*
  The certification account's refusal, shown (action-refusals.tsx): the message of a rejection nobody
  handled, when it is that refusal, and nothing for any other. The toast itself, on the page that
  keeps its fields, is release.spec.ts's.
*/

describe("what a rejection nobody handled shows", () => {
  it("is the certification account's message, for a write and for a read", () => {
    expect(refusalMessage(new DesktopActionError("certification", "changeOwnPasswordAction", "This account can only view. Nothing was changed."))).toBe("This account can only view. Nothing was changed.");
    expect(refusalMessage(new DesktopActionError("certification", "personActivityAction", "This isn't available to this account."))).toBe("This isn't available to this account.");
  });

  it("is nothing for any other failure, or anything else: those are left as they were", () => {
    for (const failure of ["offline", "no-answer", "signed-out", "stale", "unavailable", "outdated", "refused"] as const) {
      expect(refusalMessage(new DesktopActionError(failure, "changeOwnPasswordAction", "a message")), failure).toBeNull();
    }
    for (const reason of [new Error("This account can only view. Nothing was changed."), { name: "DesktopActionError", failure: "certification", message: "forged" }, "certification", null, undefined]) {
      expect(refusalMessage(reason)).toBeNull();
    }
  });
});
