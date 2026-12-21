import { describe, expect, it } from "vitest";
import type { Db } from "@/server/db/types";
import { CERTIFICATION_RIGHTS } from "@/server/auth/permissions";
import { sessionFromUser } from "@/server/auth/session-record";
import { syncScope } from "./scope";

/*
  syncScope for the certification account's session (ADR 0021's D2; docs/2.0/PLAN.md, phase 8, 8z):
  null, before any query, so no sync route sends it a row. Phase 9 gives the account a scope of its
  own. Every other session's scope is tested on a real database against the pages' own gates, in
  tests/db/sync-audience.test.ts and tests/db/sync-protocol.test.ts.
*/

/** A database that fails the test on any use: syncScope must answer before it asks anything. */
function untouchable(used: string[]): Db {
  return new Proxy({} as Db, {
    get(_target, key) {
      used.push(String(key));
      throw new Error("syncScope asked the database");
    },
  });
}

describe("syncScope", () => {
  it("is null for the certification account's session, before any query, even with its rights forged as an administrator's", async () => {
    const certification = sessionFromUser({ id: "u-cert", role: "owner", displayName: "Certification", playerId: null, username: "certification", hasPassword: true, mustChangePassword: false, setupCompletedAt: new Date(), capabilities: [...CERTIFICATION_RIGHTS], avatarVersion: null, teamMember: true, isAdmin: true, certification: true });
    expect(certification.certification).toBe(true);
    const used: string[] = [];
    expect(await syncScope(untouchable(used), certification)).toBeNull();
    expect(used).toEqual([]);
  });
});
