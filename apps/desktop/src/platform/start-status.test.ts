import { describe, expect, it } from "vitest";
import { readStatus } from "./start-status";

/* Native's status as the start reads it (start-status.ts): strictly, failing closed, with Memory unless "disk". */

const ACCOUNT = "3e8c2a1b-5d4f-4a6e-9b7c-1d2e3f4a5b6c";
const SESSION = { userId: ACCOUNT, role: "player", label: "A", playerId: null, username: "u", hasPassword: true, mustChangePassword: false, setupComplete: true };
const FACTS = { riotConfigured: false, publicRiotData: false, timeZone: "UTC", defaultRiotPlatform: "EUW1", changeLogRetentionDays: 30 };
const COMMON = { server: "https://server.invalid", updates: false };
const LIVE = { ...COMMON, state: "live", userId: ACCOUNT, signedInAt: 1, expiresAt: 2, snapshot: SESSION, facts: FACTS };

describe("the status's state", () => {
  it("reads each state native gives, and those 8o and 8p add", () => {
    const states = (raw: Record<string, unknown>) => readStatus({ ...COMMON, ...raw }, { checking: false }).status;
    expect(states({ state: "none" })).toEqual({ state: "none" });
    expect(states({ state: "none", notice: "accountEnded" })).toEqual({ state: "none", notice: "accountEnded" });
    expect(states({ state: "none", notice: "something else" })).toEqual({ state: "none" });
    expect(states({ state: "newer" })).toEqual({ state: "newer" });
    expect(states({ state: "ended", userId: ACCOUNT, endedAt: 5 })).toEqual({ state: "ended", userId: ACCOUNT });
    expect(states({ state: "blocked", reason: "dataFolder" })).toEqual({ state: "blocked", reason: "dataFolder" });
    expect(states({ state: "blocked", reason: "protection" })).toEqual({ state: "blocked", reason: "protection" });
    expect(states({ state: "restarting" })).toEqual({ state: "restarting" });
    expect(states(LIVE)).toEqual({ state: "live", userId: ACCOUNT, snapshot: SESSION, checked: false });
  });

  it("fails closed: an unknown state, or a record without its account, is storeError (row 1: nothing opened, nothing deleted)", () => {
    for (const raw of [null, "live", [LIVE], { ...COMMON }, { ...COMMON, state: "future" }, { ...LIVE, userId: "" }, { ...LIVE, userId: 7 }, { ...COMMON, state: "ended" }, { ...COMMON, state: "blocked", reason: "other" }]) {
      expect(readStatus(raw, { checking: true }).status, JSON.stringify(raw)).toEqual({ state: "storeError" });
    }
  });

  it("gives a live record's snapshot: none stored, one that does not parse, or the Session", () => {
    expect(readStatus({ ...LIVE, snapshot: null }, { checking: false }).status).toMatchObject({ snapshot: null });
    expect(readStatus({ ...LIVE, snapshot: undefined }, { checking: false }).status).toMatchObject({ snapshot: null });
    expect(readStatus({ ...LIVE, snapshot: { ...SESSION, role: "member" } }, { checking: false }).status).toMatchObject({ snapshot: "unreadable" });
    expect(readStatus({ ...LIVE, snapshot: "session" }, { checking: false }).status).toMatchObject({ snapshot: "unreadable" });
  });

  it("is checked only when the read was the check and its answer updated the record", () => {
    expect(readStatus({ ...LIVE, refreshed: true }, { checking: true }).status).toMatchObject({ checked: true });
    expect(readStatus({ ...LIVE, refreshed: false }, { checking: true }).status).toMatchObject({ checked: false });
    expect(readStatus(LIVE, { checking: true }).status).toMatchObject({ checked: false });
    // Not the check: whatever it says.
    expect(readStatus({ ...LIVE, refreshed: true }, { checking: false }).status).toMatchObject({ checked: false });
  });

  it("reads 426 as outdated, from the check alone", () => {
    expect(readStatus({ ...LIVE, refreshed: false, outdated: true }, { checking: true }).outdated).toBe(true);
    expect(readStatus({ ...LIVE, outdated: true }, { checking: false }).outdated).toBe(false);
    expect(readStatus({ ...LIVE, refreshed: false }, { checking: true }).outdated).toBe(false);
  });
});

describe("the copy's mode (K17)", () => {
  it("is the disk only when the status says so: a missing, null or unknown copy is Memory", () => {
    expect(readStatus({ ...LIVE, copy: "disk" }, { checking: false }).mode).toBe("disk");
    for (const copy of [undefined, null, "memory", "Disk", "opfs", true, 1]) {
      expect(readStatus({ ...LIVE, copy }, { checking: false }).mode, String(copy)).toBe("memory");
    }
    expect(readStatus({ ...COMMON, state: "none" }, { checking: false }).mode).toBe("memory");
    expect(readStatus("not a status", { checking: false }).mode).toBe("memory");
  });
});

describe("what the status says besides", () => {
  it("gives a live record's facts, read strictly; none for any other state", () => {
    expect(readStatus(LIVE, { checking: false }).facts).toMatchObject({ timeZone: "UTC" });
    expect(readStatus({ ...COMMON, state: "none", facts: FACTS }, { checking: false }).facts).toBeNull();
  });

  it("gives the mid-session change's line for a Disk process only (§5.4): suspended, or any other reason", () => {
    expect(readStatus({ ...LIVE, copy: "disk", changed: true, reason: "suspended" }, { checking: false }).changed).toBe("suspended");
    expect(readStatus({ ...LIVE, copy: "disk", changed: true, reason: "off" }, { checking: false }).changed).toBe("notConfirmed");
    expect(readStatus({ ...LIVE, copy: "disk", changed: true }, { checking: false }).changed).toBe("notConfirmed");
    expect(readStatus({ ...LIVE, copy: "disk", changed: false, reason: "off" }, { checking: false }).changed).toBeNull();
    expect(readStatus({ ...LIVE, changed: true, reason: "off" }, { checking: false }).changed).toBeNull();
  });

  it("gives what the status says of the drive's protection, for the account menu's line and its panel (8u)", () => {
    const { protection } = readStatus({ ...LIVE, copy: "memory", reason: "decrypting", drive: "D", removed: true, residual: [{ kind: "pagingFile", drive: "E" }] }, { checking: false });
    expect(protection).toEqual({ mode: "memory", reason: "decrypting", drive: "D", removed: true, changed: null, residual: [{ kind: "pagingFile", drive: "E" }] });
    expect(readStatus({ ...LIVE, copy: "disk", changed: true, reason: "suspended" }, { checking: true }).protection).toMatchObject({ mode: "disk", changed: "suspended" });
    // A blocked status's reason is the block's.
    expect(readStatus({ ...COMMON, state: "blocked", reason: "protection" }, { checking: false }).protection.reason).toBeNull();
    expect(readStatus("not a status", { checking: false }).protection).toEqual({ mode: "memory", reason: null, drive: null, removed: false, changed: null, residual: [] });
  });

  it("gives a live record's end, in ms by this PC's clock, for the watch while the app is open (8v); none for anything else", () => {
    expect(readStatus({ ...LIVE, expiresAt: 1_766_150_000_000 }, { checking: false }).expiresAt).toBe(1_766_150_000_000);
    expect(readStatus({ ...LIVE, expiresAt: 1_766_150_000_000, refreshed: true }, { checking: true }).expiresAt).toBe(1_766_150_000_000);
    for (const expiresAt of [undefined, null, "1766150000000", Number.NaN, Number.POSITIVE_INFINITY, -1, 0]) {
      expect(readStatus({ ...LIVE, expiresAt }, { checking: false }).expiresAt, String(expiresAt)).toBeNull();
    }
    expect(readStatus({ ...COMMON, state: "ended", userId: ACCOUNT, endedAt: 5, expiresAt: 9 }, { checking: false }).expiresAt).toBeNull();
    expect(readStatus("not a status", { checking: false }).expiresAt).toBeNull();
  });
});
