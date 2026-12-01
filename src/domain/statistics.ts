/*
  Shared interval statistics (moved here from domain/champion-builds on 30 Nov 2026, so Champion
  Intel's global builds, the team's builds and Matchup Intel's lane evidence read one copy). Pure.
  Since 1 Dec 2026 only the global builds read them (wilsonInterval); differenceInterval's reader,
  Matchup Intel's lane figures, was removed with its band.
*/

/** The two-sided 95% normal quantile. */
export const Z_95 = 1.959963984540054;

/** Wilson score interval of a win rate (wins of games), 95% by default; null without games. */
export function wilsonInterval(wins: number, games: number, z = Z_95): { low: number; high: number } | null {
  if (!(games > 0)) return null;
  const p = Math.min(Math.max(wins / games, 0), 1);
  const z2 = z * z;
  const centre = (p + z2 / (2 * games)) / (1 + z2 / games);
  const half = (z / (1 + z2 / games)) * Math.sqrt((p * (1 - p)) / games + z2 / (4 * games * games));
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/**
 * The interval of a win rate's difference, a − b, from the two Wilson intervals: Newcombe (1998),
 * method 10 (its Table II: 56/70 − 48/80 gives 0.0524 to 0.3339). Null without games on either side.
 * For two INDEPENDENT samples (two choices' win rates); two shares of the same games are not.
 */
export function differenceInterval(a: { wins: number; games: number }, b: { wins: number; games: number }, z = Z_95): { low: number; high: number } | null {
  const ia = wilsonInterval(a.wins, a.games, z);
  const ib = wilsonInterval(b.wins, b.games, z);
  if (!ia || !ib) return null;
  const pa = Math.min(Math.max(a.wins / a.games, 0), 1);
  const pb = Math.min(Math.max(b.wins / b.games, 0), 1);
  const d = pa - pb;
  return { low: d - Math.hypot(pa - ia.low, ib.high - pb), high: d + Math.hypot(ia.high - pa, pb - ib.low) };
}
