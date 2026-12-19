/*
  Where the local copy is kept for this start, decided here and only here; the start (start.ts) asks
  once and gives the answer to the copy's lifecycle (copy-lifecycle.ts, openCopy) and the window's
  opener (copy-window.ts):
    - "opfs": on disk, in the app's private file system, as the copy's directory and its seal
      (copy-files.ts), opened again by the next start;
    - "memory": in memory, for this session alone: made at the start, never sealed, never kept, and
      nothing of it is written to the disk.
  The status decides (8s; ADR 0021's D4, K17; encryption-gate.md §3.5): the copy is kept on disk only
  when native's status says "disk", the answer of its check that this PC protects what it stores; any
  other answer, a missing one included, keeps it in memory. A test build may ask for memory besides
  (?store=memory: the native check's test mode, on a web view with no private file system), never for
  the disk where the status did not give it.
*/

export type CopyStore = "opfs" | "memory";

/** The status's mode (start-status.ts): "disk" only when native said so. */
export type CopyMode = "disk" | "memory";

/** The store for this start: the disk only when the status gave it and the flavor did not ask for memory. */
export function chooseStore(mode: CopyMode, requested?: CopyStore): CopyStore {
  return mode === "disk" && requested !== "memory" ? "opfs" : "memory";
}
