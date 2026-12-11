import { describe, expect, it } from "vitest";
import { parseLog, RECOVERY_KEY, RECOVERY_WINDOW_MS, recoveryLog, type LogStorage } from "./recovery-log";

/*
  The recovery log (recovery-log.ts), on a stand-in for localStorage: what it reads (anything that is
  not a log reads as an empty one, and rebuilds older than 24 hours are dropped), the marks, and a
  storage that refuses.
*/

const NOW = Date.parse("2026-12-10T12:00:00Z");
const HOUR = 60 * 60 * 1000;

function memoryStorage(initial?: string): LogStorage & { value: string | null } {
  const storage = {
    value: initial ?? null,
    getItem: (key: string) => (key === RECOVERY_KEY ? storage.value : null),
    setItem: (key: string, value: string) => {
      if (key === RECOVERY_KEY) storage.value = value;
    },
  };
  return storage;
}

describe("reading the log", () => {
  it("anything that is not a log reads as an empty one", () => {
    for (const text of [null, "", "{", "[]", "null", "42", '"log"', JSON.stringify({ rebuilds: "many" })]) expect(parseLog(text, NOW), String(text)).toEqual({ rebuilds: [] });
  });

  it("keeps the rebuilds of the last 24 hours, oldest first, and drops the rest", () => {
    const text = JSON.stringify({ rebuilds: [NOW - HOUR, NOW - RECOVERY_WINDOW_MS, NOW - 30 * HOUR, NOW - 23 * HOUR, "x", null, NOW + HOUR] });
    expect(parseLog(text, NOW).rebuilds).toEqual([NOW - 23 * HOUR, NOW - HOUR]);
  });

  it("reads the marks only when they name a copy", () => {
    expect(parseLog(JSON.stringify({ rebuilds: [], damaged: { copyId: "c-1", code: "XX001" }, repair: { copyId: "c-1" } }), NOW)).toEqual({ rebuilds: [], damaged: { copyId: "c-1", code: "XX001" }, repair: { copyId: "c-1" } });
    expect(parseLog(JSON.stringify({ rebuilds: [], damaged: { code: "XX001" }, repair: { copyId: "" } }), NOW)).toEqual({ rebuilds: [] });
    expect(parseLog(JSON.stringify({ damaged: { copyId: "c-1", code: 5 } }), NOW)).toEqual({ rebuilds: [], damaged: { copyId: "c-1" } });
  });
});

describe("the log in its storage", () => {
  it("counts rebuilds as they begin, and forgets them after 24 hours", () => {
    let now = NOW;
    const storage = memoryStorage();
    const log = recoveryLog(storage, () => now);
    log.recordRebuild();
    now += HOUR;
    log.recordRebuild();
    expect(log.read().rebuilds).toEqual([NOW, NOW + HOUR]);
    now = NOW + RECOVERY_WINDOW_MS + 1;
    expect(log.read().rebuilds).toEqual([NOW + HOUR]);
    expect(JSON.parse(storage.value as string)).toEqual({ rebuilds: [NOW, NOW + HOUR] });
  });

  it("marks a copy damaged, or to repair, and takes the repair request", () => {
    const log = recoveryLog(memoryStorage(), () => NOW);
    log.markDamaged("c-1", "XX001");
    log.requestRepair("c-1");
    expect(log.read()).toEqual({ rebuilds: [], damaged: { copyId: "c-1", code: "XX001" }, repair: { copyId: "c-1" } });
    log.clearRepair();
    expect(log.read()).toEqual({ rebuilds: [], damaged: { copyId: "c-1", code: "XX001" } });
    log.markDamaged("c-2");
    expect(log.read().damaged).toEqual({ copyId: "c-2" });
  });

  it("drops the marks that name another copy, and keeps this copy's and the rebuilds", () => {
    const log = recoveryLog(memoryStorage(JSON.stringify({ rebuilds: [NOW - HOUR], damaged: { copyId: "old" }, repair: { copyId: "new" } })), () => NOW);
    log.keepMarksFor("new");
    expect(log.read()).toEqual({ rebuilds: [NOW - HOUR], repair: { copyId: "new" } });
    log.keepMarksFor("newer");
    expect(log.read()).toEqual({ rebuilds: [NOW - HOUR] });
  });

  it("a storage that refuses reads as an empty log and loses only the advice", () => {
    const refusing: LogStorage = {
      getItem: () => {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      },
    };
    const log = recoveryLog(refusing, () => NOW);
    expect(() => log.recordRebuild()).not.toThrow();
    expect(log.read()).toEqual({ rebuilds: [] });
  });
});
