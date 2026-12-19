import { describe, expect, it, vi } from "vitest";
import type { StartReport } from "../platform/start-inputs";

/*
  The test flavor's boot record (start-inputs.ts here: __desktopBoot), as the start's report sets it
  once the first page is rendered (src/platform/start.ts): the start's marks and its copy, as the
  browser tests, the native check and the performance checks read them. Its keys are pinned, so the
  record holds what they name and nothing more of the copy: a replacement's times (rebuildMs) only
  after a replacement. The release build has no such record (src/platform/start-inputs.test.ts).
*/

// The router's timings are read once the module loads; the router itself is the browser tests'.
vi.mock("../router/app", () => ({ navTimings: [] }));

/** The page the module sets its hooks on. */
const page: Record<string, unknown> = {};
vi.stubGlobal("window", page);
const { startInputs } = await import("./start-inputs");

const marks = { fetched: 410, opened: 520, prepared: 900 };
const report = (copy: StartReport["copy"]): StartReport => ({ marks, copy });

describe("the test flavor's boot record (__desktopBoot)", () => {
  it("a copy on disk opened: that it was there, the start's marks and the copy, and no replacement's times", () => {
    startInputs.started?.(report({ store: "opfs", created: false, applied: [], checkMs: 3.5, copyId: "copy-1" }));
    expect(page.__desktopBoot).toStrictEqual({ existing: 1, ...marks, store: "opfs", created: false, applied: [], checkMs: 3.5, repaired: null, copyId: "copy-1" });
  });

  it("a copy replaced: why, and how long each of the replacement's three steps took (rebuildMs)", () => {
    const rebuildMs = { control: 1250, remove: 300, create: 4020 };
    startInputs.started?.(report({ store: "opfs", created: true, applied: [], checkMs: 3.5, copyId: "copy-2", repaired: "damaged", rebuildMs }));
    expect(page.__desktopBoot).toStrictEqual({ existing: 0, ...marks, store: "opfs", created: true, applied: [], checkMs: 3.5, repaired: "damaged", copyId: "copy-2", rebuildMs });
  });

  it("a copy in memory: neither existing nor a copy id, and no replacement's times", () => {
    startInputs.started?.(report({ store: "memory", created: true, applied: [], checkMs: 2 }));
    expect(page.__desktopBoot).toStrictEqual({ ...marks, store: "memory", created: true, applied: [], checkMs: 2, repaired: null, copyId: null });
  });
});

/*
  The stand-in session status (8s): its copy mode as native's would be. The memory-only prototype's
  page (?prototype=) runs its copy in memory, so the stand-in answers memory for it as for
  ?store=memory, and writes no notice into the folder (Memory keeps nothing there); the disk
  otherwise, with the notice taken as shown.
*/
describe("the test flavor's stand-in session status", () => {
  const statusAt = async (search: string) => {
    page.location = { search };
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", { setItem: (key: string, value: string) => void stored.set(key, value) });
    const status = (await startInputs.sessionStatus({ refresh: false })) as { state: string; copy: string };
    return { state: status.state, copy: status.copy, notices: stored.size };
  };

  it("the memory-only prototype (?prototype=image or initdb): live, its copy in memory, no notice written", async () => {
    expect(await statusAt("?prototype=image")).toStrictEqual({ state: "live", copy: "memory", notices: 0 });
    expect(await statusAt("?prototype=initdb&settings=lean")).toStrictEqual({ state: "live", copy: "memory", notices: 0 });
  });

  it("?store=memory: in memory, no notice written; otherwise on the disk with the notice taken as shown, unless ?notice=show", async () => {
    expect(await statusAt("?store=memory")).toStrictEqual({ state: "live", copy: "memory", notices: 0 });
    expect(await statusAt("")).toStrictEqual({ state: "live", copy: "disk", notices: 1 });
    expect(await statusAt("?notice=show")).toStrictEqual({ state: "live", copy: "disk", notices: 0 });
    // A prototype the hook does not know (prototype-hook.ts) is no prototype: the disk.
    expect(await statusAt("?prototype=opfs")).toStrictEqual({ state: "live", copy: "disk", notices: 1 });
  });
});
