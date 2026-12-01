import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import { matchupNotes, users } from "@/server/db/schema";
import { eraseSubject, memberSubject, previewErasure } from "@/server/privacy/erasure";

/*
  The retired Matchup Intel's reviewed notes (matchup_notes, migration 0071; docs/MATCHUP_INTEL.md).
  Retired on 1 Dec 2026 (the owner's request: Champion Intel is a quick lookup of abilities and
  builds and runes): no page reads or writes them, and the table and its rows are kept as stored. What
  still holds: the table's own checks, and an erasure (and its preview) that removes the links to the
  erased person's account while the notes stay. Rows are written directly here, as no action writes
  them any more.
*/

let handle: DbHandle;
const id = { owner: randomUUID(), dana: randomUUID() };
const point = [{ text: "Darius's E pulls champions in front of him and slows them.", refs: ["Darius.E"], levels: "1-3" as const }];

beforeAll(async () => {
  handle = await testDb();
  await handle.db.insert(users).values([
    { id: id.owner, username: "owner", displayName: "Owner", passwordHash: "x", role: "owner" },
    { id: id.dana, username: "dana", displayName: "Dana Reviewer", passwordHash: "x", role: "player", isAdmin: true },
  ]);
});

afterAll(async () => {
  await handle?.close();
});

describe("the table, kept as stored", () => {
  it("refuses a published note without its review, a pair without a champion, and a role it does not know", async () => {
    const bad = async (values: Record<string, unknown>) => {
      try {
        await handle.db.insert(matchupNotes).values({ scope: "opponent", role: "TOP", opponentId: "Garen", points: [], ...values } as typeof matchupNotes.$inferInsert);
        return false;
      } catch {
        return true;
      }
    };
    expect(await bad({ status: "published" })).toBe(true);
    expect(await bad({ scope: "pair" })).toBe(true);
    expect(await bad({ role: "BOT" })).toBe(true);
    expect(await bad({ status: "published", reviewedAt: new Date(), reviewedPatch: "16.22", kitHashes: { Garen: "x" } })).toBe(false);
  });

  it("loses the links to an erased administrator's account and keeps the notes", async () => {
    await handle.db.insert(matchupNotes).values([
      { scope: "pair", role: "TOP", opponentId: "Darius", championId: "Riven", status: "published", points: point, sources: [{ kind: "client", title: "Darius's E tooltip", url: "", patch: "26.22" }], reviewedBy: id.dana, reviewedAt: new Date(), reviewedPatch: "16.22", reviewedVersion: "16.22.1", kitHashes: { Darius: "a", Riven: "b" }, createdBy: id.dana, updatedBy: id.dana },
      { scope: "opponent", role: "MID", opponentId: "Zed", status: "draft", points: point, createdBy: id.dana, updatedBy: id.owner },
    ]);
    const before = await handle.db.select().from(matchupNotes);
    expect(before.some((n) => n.reviewedBy === id.dana || n.createdBy === id.dana)).toBe(true);
    const subject = await memberSubject(handle.db, { userId: id.dana });
    // The preview still counts the notes their account wrote, changed or reviewed (Admin's erasure window says the links go).
    expect((await previewErasure(handle.db, subject)).counts.matchupNotes).toBe(2);
    await eraseSubject(handle.db, id.owner, subject);
    const after = await handle.db.select().from(matchupNotes);
    expect(after).toHaveLength(before.length);
    expect(after.map((n) => n.points)).toEqual(before.map((n) => n.points));
    expect(after.some((n) => n.reviewedBy === id.dana || n.createdBy === id.dana || n.updatedBy === id.dana)).toBe(false);
    // Another account's link stays.
    expect(after.some((n) => n.updatedBy === id.owner)).toBe(true);
  });
});
