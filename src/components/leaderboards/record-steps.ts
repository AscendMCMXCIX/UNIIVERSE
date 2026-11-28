/*
  Leaderboards' record games in the one-screen workspace's game window (record-game.tsx; docs/RESPONSIVE.md, "Leaderboards"):
  Previous and Next step from record to record (the records' games in the board's order, each once), and only where there is
  another record's game to step to. A single record game has no steps at all, Close alone.
*/

/** The window's steps through the records' games, or null where there is nothing to step to (one game, or one not listed). */
export function recordGameNav(ids: readonly string[], id: string | null, go: (matchId: string) => void): { prev: string | null; next: string | null; go: (matchId: string) => void; index: number; total: number } | null {
  const index = id === null ? -1 : ids.indexOf(id);
  if (index < 0 || ids.length < 2) return null;
  return { prev: ids[index - 1] ?? null, next: ids[index + 1] ?? null, go, index, total: ids.length };
}
