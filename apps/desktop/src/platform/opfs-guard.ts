/*
  Memory-only PCs (8s; ADR 0021's D4, K17; encryption-gate.md §3.5): in Memory, nothing of the page
  may make an entry in the origin-private file system, so the window's start, and the copy's worker in
  its own scope, take it away before anything could ask for it. navigator.storage.getDirectory becomes
  a function that throws NotAllowedError, on the scope's own StorageManager, so every later call
  throws, whoever makes it. Nothing is read or deleted: a copy left by a Disk start is native's to
  remove with its web folder (local-protection.md).
*/

/** The message the function throws with. */
export const OPFS_HIDDEN = "This PC keeps the team's data in memory only: the app's private files are not used.";

/** What the guard needs of a scope: its navigator's storage, when it has one. */
export interface StorageScope {
  navigator?: { storage?: object };
}

/** Takes the private file system away from `scope`. A scope without storage has none to take away. */
export function hideOpfs(scope: StorageScope): void {
  const storage = scope.navigator?.storage;
  if (!storage) return;
  Object.defineProperty(storage, "getDirectory", {
    configurable: false,
    enumerable: true,
    writable: false,
    value: function getDirectory(): never {
      throw new DOMException(OPFS_HIDDEN, "NotAllowedError");
    },
  });
}
