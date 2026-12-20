import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { sessionFromUser } from "@/server/auth/session-record";

/*
  The facts the owner words the privacy notice's desktop paragraph from (docs/2.0/DECISION_REGISTER.md,
  Q1a, "Phase 8's facts to word"), and the records that say the same: D4's "What is stored, and where".
  A notice worded from a fact that leaves out what the code keeps promises what the app does not do.
  So each check reads what the code does (the shell's sources, the server's own functions) and holds
  the records to it (RV-X-A3), as certification-notes.test.ts holds CERTIFICATION.md to the panel's
  text. When the code changes, the check's first expectation fails: change the records with it, and
  this test.
*/

const ROOT = path.resolve(__dirname, "../../..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
const REGISTER = read("docs/2.0/DECISION_REGISTER.md");

/** The text from `start` to the first `end` after it; each must be there, `start` once. */
function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  expect(from, start).toBeGreaterThanOrEqual(0);
  expect(text.indexOf(start, from + 1), `a second ${start}`).toBe(-1);
  const to = text.indexOf(end, from + start.length);
  expect(to, `${end}, after ${start}`).toBeGreaterThan(from);
  return text.slice(from, to);
}

const Q1A = between(REGISTER, "### Q1a · Privacy notice: a paragraph for the desktop", "### Q1b");

/** Q1a's fact `n`: its numbered line and what follows it, up to the next fact. */
function fact(n: number): string {
  const list = Q1A.slice(Q1A.indexOf("**Phase 8's facts to word**"));
  const start = list.search(new RegExp(`^${n}\\. `, "m"));
  expect(start, `fact ${n}`).toBeGreaterThanOrEqual(0);
  const next = list.slice(start + 1).search(/^\d+\. /m);
  return next < 0 ? list.slice(start) : list.slice(start, start + 1 + next);
}

/** The body of the Rust function `name` in `source`: from its first brace to the one that closes it. */
function rustFn(source: string, name: string): string {
  const at = source.search(new RegExp(`\\bfn ${name}\\b`));
  expect(at, `fn ${name}`).toBeGreaterThanOrEqual(0);
  const open = source.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    if (source[i] === "}" && (depth -= 1) === 0) return source.slice(open, i + 1);
  }
  throw new Error(`fn ${name} does not close`);
}

describe("the records of the desktop's data, against the code (Q1a's facts)", () => {
  it("name the session's details beside the token, which the live credential record keeps on a confirmed PC (RV-X-A3)", () => {
    // The live record's keys, as the shell writes it (session.rs, live_value): the server's snapshot among them.
    const live = rustFn(read("apps/desktop/src-tauri/src/session.rs"), "live_value");
    const keys = [...live.matchAll(/"(\w+)":/g)].map((match) => match[1]);
    expect(keys, "the live record keeps the snapshot: if it no longer does, change fact 2 and D4's storage paragraph").toContain("snapshot");
    // The snapshot is the session as the server builds it: the member's username and display name (label) among it.
    const snapshot = sessionFromUser({ id: "u", role: "player", displayName: "d", playerId: null, username: "n", hasPassword: true, mustChangePassword: false, setupCompletedAt: null });
    expect(Object.keys(snapshot)).toEqual(expect.arrayContaining(["username", "label", "role", "capabilities"]));
    const storage = between(REGISTER, "**What is stored, and where.**", "**Why:**");
    for (const [where, text] of [
      ["Q1a's fact 2", fact(2)],
      ["D4's What is stored, and where", storage],
    ] as const) {
      expect(text, where).toContain("username");
      expect(text, where).toContain("display name");
    }
  });
});
