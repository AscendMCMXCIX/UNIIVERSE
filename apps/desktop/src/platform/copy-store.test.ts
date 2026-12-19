import { describe, expect, it } from "vitest";
import { chooseStore } from "./copy-store";

/* Where the copy is kept (copy-store.ts): on disk only when the status said "disk" (K17). */

describe("the copy's store", () => {
  it("is the disk only when the status gave it and the flavor did not ask for memory", () => {
    expect(chooseStore("disk")).toBe("opfs");
    expect(chooseStore("disk", "opfs")).toBe("opfs");
    expect(chooseStore("disk", "memory")).toBe("memory");
    // Never the disk where the status did not give it, whatever the flavor asked.
    expect(chooseStore("memory")).toBe("memory");
    expect(chooseStore("memory", "opfs")).toBe("memory");
  });
});
