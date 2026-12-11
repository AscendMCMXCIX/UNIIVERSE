/*
  Where the local copy is kept for this start, decided here and only here; the start (start.ts) asks
  once and gives the answer to the copy's lifecycle (copy-lifecycle.ts, openCopy) and the window's
  opener (copy-window.ts):
    - "opfs": on disk, in the app's private file system, as the copy's directory and its seal
      (copy-files.ts), opened again by the next start;
    - "memory": in memory, for this session alone: made at the start, never sealed, never kept, and
      nothing of it is written to the disk.
  The release build keeps it on disk. A test build may ask for memory (?store=memory: the native
  check's test mode, on a web view with no private file system).

  Phase 8 adds here the check that this computer protects what it stores, before anything a member
  may see is written to its disk (the owner's decision of 11 Dec 2026, ADR 0021, D4): where that
  cannot be confirmed, the copy is kept in memory.
*/

export type CopyStore = "opfs" | "memory";

/** The store for this start: the flavor's request, when it makes one (test builds), else the disk. */
export function chooseStore(requested: CopyStore | undefined): CopyStore {
  return requested ?? "opfs";
}
