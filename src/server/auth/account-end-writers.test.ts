import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

/*
  Where accounts end, and where sessions are deleted (docs/2.0/PLAN.md, phase 8, K3 and its
  correction 9). A desktop PC learns that its member's account ended only from the notes the server
  writes as the account's sessions go (auth/sessions.ts: endAccountSessions, revokeAllSessions,
  revokeOtherSessions, revokeSessionsBegunBefore, deleteEndedSessions). A new place that deactivates
  or deletes an account, or deletes sessions, without them would leave that member's data on their
  PCs. So, under src/server:
    - users.is_active is written in setAccountActive and updateUser, and for the certification account
      (auth/certification-account.ts) in openCertificationWindow, which sets it true, and
      closeCertificationWindow, alone; it is set to false only inside a transaction that also runs
      endAccountSessions (updateUser's deactivation branch; closeCertificationWindow);
    - a users row is deleted in deleteAccount and the erasure's applyPlan alone, each after
      endAccountSessions in the same transaction;
    - every delete from sessions is in auth/sessions.ts, the verify job's endRacedSessions included
      (revokeSessionsBegunBefore): its account can hold desktop sessions as any member's can;
    - accountEnded has one caller, the desktop's answer to a token with no live session
      (desktop/session-call.ts: noLiveSession), which the desktop prelude and the refresh's own lookup
      alone use, so nothing changes on the website: an ended account's website token is refused as it
      always was;
    - detachEndedNotes has two callers, each inside its transaction: reactivateWithTemporaryPassword and
      openCertificationWindow (a new certification window, whose earlier tokens stay ended), so a
      plain reactivation and owner recovery never clear a note.
  Read from the source with TypeScript's parser. Writes in raw SQL are looked for too. A site this
  check does not know fails it until it is listed here, with its reason, or goes through the
  functions above.
*/

const SERVER = path.resolve(__dirname, "..");

/**
 * Deletes from sessions outside auth/sessions.ts, with why each needs no note: none. The verify job's
 * endRacedSessions was listed here until RV-S2-1 found that its account's desktop rows went unnoted.
 */
const OTHER_SESSION_DELETES: Record<string, string> = {};

const sources = (function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) && !entry.name.endsWith(".d.ts") && entry.name !== "migrations.generated.ts" ? [full] : [];
  });
})(SERVER);

const relative = (file: string) => path.relative(SERVER, file).split(path.sep).join("/");
const parsed = sources.map((file) => ({ file: relative(file), source: ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true) }));

const calleeName = (call: ts.CallExpression): string => {
  const c = call.expression;
  if (ts.isIdentifier(c)) return c.text;
  if (ts.isPropertyAccessExpression(c)) return c.name.text;
  return "(expression)";
};

/** The name of the function a node is in: its declaration's, or a variable's it is assigned to. */
function functionOf(node: ts.Node): string {
  for (let at: ts.Node | undefined = node.parent; at; at = at.parent) {
    if (ts.isFunctionDeclaration(at) && at.name) return at.name.text;
    if (ts.isMethodDeclaration(at) && ts.isIdentifier(at.name)) return at.name.text;
    if ((ts.isArrowFunction(at) || ts.isFunctionExpression(at)) && ts.isVariableDeclaration(at.parent) && ts.isIdentifier(at.parent.name)) return at.parent.name.text;
  }
  return "(module)";
}

/** The callback of the nearest `.transaction(…)` call a node is inside, if any. */
function transactionOf(node: ts.Node): ts.Node | null {
  for (let at: ts.Node | undefined = node.parent; at; at = at.parent) {
    if ((ts.isArrowFunction(at) || ts.isFunctionExpression(at)) && ts.isCallExpression(at.parent) && calleeName(at.parent) === "transaction") return at;
  }
  return null;
}

interface Site {
  where: string;
  node: ts.Node;
}

/** Every call `name(…)`, as "file: function". */
function callsTo(name: string): Site[] {
  const found: Site[] = [];
  for (const { file, source } of parsed) {
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && calleeName(n) === name) found.push({ where: `${file}: ${functionOf(n)}`, node: n });
      ts.forEachChild(n, visit);
    };
    visit(source);
  }
  return found;
}

/** Every `.update(table)` or `.delete(table)` call on a Drizzle query builder. */
function builderCalls(method: "update" | "delete", table: string): Site[] {
  return callsTo(method).filter(({ node }) => {
    const call = node as ts.CallExpression;
    return ts.isPropertyAccessExpression(call.expression) && call.arguments.length === 1 && call.arguments[0]!.getText() === table;
  });
}

/** The object literal given to the `.set(…)` that follows an `.update(table)`. */
function setObject(update: ts.CallExpression): ts.ObjectLiteralExpression | null {
  const access = update.parent;
  if (!ts.isPropertyAccessExpression(access) || access.name.text !== "set" || !ts.isCallExpression(access.parent)) return null;
  const arg = access.parent.arguments[0];
  return arg && ts.isObjectLiteralExpression(arg) ? arg : null;
}

/** Raw SQL (template and string literals) matching `pattern`, as "file: function". */
function rawSql(pattern: RegExp): string[] {
  const found: string[] = [];
  for (const { file, source } of parsed) {
    const visit = (n: ts.Node) => {
      if (ts.isTemplateExpression(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isStringLiteral(n)) {
        // A table named through an interpolation (`DELETE FROM ${sessions}`) reads as its name.
        const text = ts.isTemplateExpression(n) ? n.head.text + n.templateSpans.map((s) => `${s.expression.getText()}${s.literal.text}`).join("") : n.text;
        if (pattern.test(text)) found.push(`${file}: ${functionOf(n)}`);
      }
      ts.forEachChild(n, visit);
    };
    visit(source);
  }
  return found;
}

const where = (sites: Site[]) => [...new Set(sites.map((s) => s.where))].sort();

describe("where an account ends", () => {
  it("writes users.is_active in setAccountActive, updateUser and the certification account's open and close alone, and in no raw SQL", () => {
    const writes = builderCalls("update", "users").filter(({ node }) => {
      const set = setObject(node as ts.CallExpression);
      // A spread patch may hold isActive (updateUser's); a named one is read as it is.
      return !set || set.properties.some((p) => ts.isSpreadAssignment(p) || (p.name && p.name.getText() === "isActive"));
    });
    expect(where(writes)).toEqual(["auth/account-admin.ts: setAccountActive", "auth/certification-account.ts: closeCertificationWindow", "auth/certification-account.ts: openCertificationWindow", "repositories/users.ts: updateUser"]);
    expect(rawSql(/UPDATE\s+"?users"?\s+SET[^;]*\bis_active\b/i)).toEqual([]);
    // The open only ever activates: its one write sets isActive to true, literally.
    const opens = writes.filter((s) => s.where === "auth/certification-account.ts: openCertificationWindow");
    expect(opens).toHaveLength(1);
    const isActive = setObject(opens[0]!.node as ts.CallExpression)!.properties.find((p) => p.name?.getText() === "isActive");
    expect(isActive && ts.isPropertyAssignment(isActive) && isActive.initializer.kind === ts.SyntaxKind.TrueKeyword, "openCertificationWindow sets isActive: true").toBe(true);
  });

  it("ends the account's sessions in the same transaction as each write that may deactivate it", () => {
    // setAccountActive: its one write, and endAccountSessions, in one transaction.
    const [accountWrite] = builderCalls("update", "users").filter((s) => s.where === "auth/account-admin.ts: setAccountActive");
    const accountEnd = callsTo("endAccountSessions").find((s) => s.where === "auth/account-admin.ts: setAccountActive");
    expect(accountWrite && accountEnd && transactionOf(accountWrite.node) !== null && transactionOf(accountWrite.node) === transactionOf(accountEnd.node)).toBe(true);

    // updateUser: a patch with isActive false goes through its deactivation branch, which writes and
    // ends the sessions in one transaction and returns; its other write runs only after that branch.
    const updateUser = parsed.find((p) => p.file === "repositories/users.ts")!.source.statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === "updateUser")!;
    const branchIndex = updateUser.body!.statements.findIndex((s) => ts.isIfStatement(s) && s.expression.getText() === "patch.isActive === false");
    expect(branchIndex, "updateUser's deactivation branch").toBeGreaterThanOrEqual(0);
    const branch = updateUser.body!.statements[branchIndex] as ts.IfStatement;
    const inBranch = (site: Site) => site.node.pos >= branch.thenStatement.pos && site.node.end <= branch.thenStatement.end;
    const writes = builderCalls("update", "users").filter((s) => s.where === "repositories/users.ts: updateUser");
    const ends = callsTo("endAccountSessions").filter((s) => s.where === "repositories/users.ts: updateUser");
    const branchWrites = writes.filter(inBranch);
    expect(branchWrites).toHaveLength(1);
    expect(ends.filter(inBranch)).toHaveLength(1);
    expect(transactionOf(branchWrites[0]!.node) !== null && transactionOf(branchWrites[0]!.node) === transactionOf(ends.filter(inBranch)[0]!.node)).toBe(true);
    const thenStatements = ts.isBlock(branch.thenStatement) ? branch.thenStatement.statements : [];
    expect(thenStatements.length > 0 && ts.isReturnStatement(thenStatements[thenStatements.length - 1]!), "the branch returns").toBe(true);
    for (const write of writes.filter((s) => !inBranch(s))) expect(write.node.pos).toBeGreaterThan(branch.end);

    // closeCertificationWindow: its one write, and endAccountSessions, in one transaction.
    const closeWrites = builderCalls("update", "users").filter((s) => s.where === "auth/certification-account.ts: closeCertificationWindow");
    const closeEnds = callsTo("endAccountSessions").filter((s) => s.where === "auth/certification-account.ts: closeCertificationWindow");
    expect(closeWrites).toHaveLength(1);
    expect(closeEnds).toHaveLength(1);
    expect(transactionOf(closeWrites[0]!.node) !== null && transactionOf(closeWrites[0]!.node) === transactionOf(closeEnds[0]!.node)).toBe(true);
  });

  it("deletes a users row in deleteAccount and the erasure alone, each after endAccountSessions in the same transaction", () => {
    const deletes = builderCalls("delete", "users");
    expect(where(deletes)).toEqual(["auth/account-admin.ts: deleteAccount", "privacy/erasure.ts: applyPlan"]);
    expect(rawSql(/DELETE\s+FROM\s+"?users"?\b/i)).toEqual([]);
    for (const site of deletes) {
      const end = callsTo("endAccountSessions").find((s) => s.where === site.where);
      expect(end, `${site.where}: endAccountSessions`).toBeDefined();
      expect(end!.node.end, `${site.where}: endAccountSessions first`).toBeLessThan(site.node.pos);
      // deleteAccount: both inside its own transaction; applyPlan: given the erasure's transaction.
      expect(transactionOf(end!.node) === transactionOf(site.node), `${site.where}: the same transaction`).toBe(true);
    }
    expect(transactionOf(deletes.find((s) => s.where === "auth/account-admin.ts: deleteAccount")!.node)).not.toBeNull();
    const applied = callsTo("applyPlan");
    expect(where(applied)).toEqual(["privacy/erasure.ts: eraseSubject"]);
    expect(applied.every((s) => transactionOf(s.node) !== null && (s.node as ts.CallExpression).arguments[0]!.getText() === "tx")).toBe(true);
  });
});

describe("where sessions are deleted", () => {
  it("is auth/sessions.ts, but for the listed exceptions, in Drizzle and in raw SQL", () => {
    const drizzle = builderCalls("delete", "sessions").map((s) => s.where);
    const raw = rawSql(/DELETE\s+FROM\s+"?sessions"?\b/i);
    const outside = [...new Set([...drizzle, ...raw])].filter((site) => !site.startsWith("auth/sessions.ts: ")).sort();
    expect(outside).toEqual(Object.keys(OTHER_SESSION_DELETES).sort());
    // And sessions.ts does delete them (the check reads what it should).
    expect([...drizzle, ...raw].some((site) => site.startsWith("auth/sessions.ts: "))).toBe(true);
  });
});

describe("the notes' readers and their one writer that detaches", () => {
  it("accountEnded is asked by the desktop's answer to a token with no live session alone, which the prelude and the refresh alone give", () => {
    expect(where(callsTo("accountEnded"))).toEqual(["desktop/session-call.ts: noLiveSession"]);
    expect(where(callsTo("noLiveSession"))).toEqual(["desktop/session-call.ts: runDesktopSessionCall", "desktop/session-endpoints.ts: desktopSessionSnapshot"]);
  });

  it("detachEndedNotes runs in reactivateWithTemporaryPassword and openCertificationWindow alone, each inside its transaction", () => {
    const calls = callsTo("detachEndedNotes");
    expect(where(calls)).toEqual(["auth/account-admin.ts: reactivateWithTemporaryPassword", "auth/certification-account.ts: openCertificationWindow"]);
    expect(calls.every((s) => transactionOf(s.node) !== null)).toBe(true);
  });
});
