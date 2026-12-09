/*
  What the database worker (db.worker.ts) tells the window that started it, beside PGlite's own
  messages. A module of its own: the window imports it, and must not import the worker's module,
  whose code would then run in the window.
*/

/** The worker could not start or prepare the database: PGlite's worker reports that to no window (0.6). */
export interface DbFailure {
  type: "uniiverse:db-failed";
  message: string;
}

export function dbFailure(error: unknown): DbFailure {
  return { type: "uniiverse:db-failed", message: innermost(error) };
}

/** The database's own reason: Drizzle wraps it as "Failed query: <statement>" with the reason as the cause. */
function innermost(error: unknown): string {
  let current = error;
  while (current instanceof Error && current.cause instanceof Error) current = current.cause;
  return current instanceof Error ? current.message : String(current);
}

export function isDbFailure(data: unknown): data is DbFailure {
  return typeof data === "object" && data !== null && (data as { type?: unknown }).type === "uniiverse:db-failed" && typeof (data as { message?: unknown }).message === "string";
}
