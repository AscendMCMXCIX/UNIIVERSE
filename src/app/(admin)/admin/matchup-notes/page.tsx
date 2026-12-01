import { redirect } from "next/navigation";

/**
 * The old Admin → Platform Settings → Matchup notes address. Matchup notes were retired on
 * 1 Dec 2026 (the owner's request: Champion Intel is a quick lookup of abilities and builds and runes;
 * docs/MATCHUP_INTEL.md): no page reads or edits them, so every old link (any ?view=) lands on Admin.
 * The notes stay stored as they are (matchup_notes), and an erasure still unlinks their accounts.
 */
export default function RetiredMatchupNotes() {
  redirect("/admin");
}
