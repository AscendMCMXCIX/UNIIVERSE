import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

/*
  The certification account is managed in its own panel alone (ADR 0021's D2; docs/2.0/PLAN.md, phase
  8, 8z; auth/certification-account.ts). Admin's other changes refuse it where they refused the
  Production check's account: guardVerificationAccount became guardKeptAccount, which refuses both, so
  every site that called the one calls the other, and none calls the old name. Deactivating and
  reactivating, which the Production check's account allows, refuse it too: only the panel switches it
  on and off (its window), so setAccountActive and reactivateWithTemporaryPassword refuse it before
  they write anything. What each refusal says and that it changes no row is tested on a database
  (tests/db/certification-account.test.ts); this holds the sites to it, read from the source with
  TypeScript's parser.
*/

const SERVER = path.resolve(__dirname, "..");

/** Every site that called guardVerificationAccount before 8z, as "file: function". */
const FORMER_SITES = [
  "auth/account-admin.ts: reactivateWithTemporaryPassword",
  "auth/account-admin.ts: resetPasswordToTemporary",
  "auth/account-admin.ts: setAccountRole",
  "auth/account-admin.ts: setAdministrator",
  "auth/account-admin.ts: withdrawTemporaryPassword",
  "auth/member-admin.ts: moderateAvatar",
  "auth/member-admin.ts: saveAccess",
  "auth/member-admin.ts: setMemberDisplayName",
  "auth/member-admin.ts: setMemberUsername",
  "auth/member-admin.ts: signOutEverywhere",
  "repositories/permissions.ts: setAccessGroups",
  "repositories/permissions.ts: setAccessLevel",
  "repositories/permissions.ts: setUserPermissions",
];

/** The two activation paths, which the Production check's account may take and this account may not. */
const ACTIVATION_PATHS = ["setAccountActive", "reactivateWithTemporaryPassword"];

const sources = (function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") && entry.name !== "migrations.generated.ts" ? [full] : [];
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
    if ((ts.isArrowFunction(at) || ts.isFunctionExpression(at)) && ts.isVariableDeclaration(at.parent) && ts.isIdentifier(at.parent.name)) return at.parent.name.text;
  }
  return "(module)";
}

/** Every call `name(…)` under src/server, as "file: function", with its node. */
function callsTo(name: string): Array<{ where: string; node: ts.CallExpression }> {
  const found: Array<{ where: string; node: ts.CallExpression }> = [];
  for (const { file, source } of parsed) {
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && calleeName(n) === name) found.push({ where: `${file}: ${functionOf(n)}`, node: n });
      ts.forEachChild(n, visit);
    };
    visit(source);
  }
  return found;
}

const where = (sites: Array<{ where: string }>) => [...new Set(sites.map((s) => s.where))].sort();

describe("the certification account's guards", () => {
  it("guardVerificationAccount is gone: no module under src/server names it", () => {
    const named = parsed.filter(({ source }) => source.text.includes("guardVerificationAccount")).map(({ file }) => file);
    expect(named).toEqual([]);
  });

  it("every former guardVerificationAccount site calls guardKeptAccount", () => {
    expect(where(callsTo("guardKeptAccount"))).toEqual([...FORMER_SITES].sort());
  });

  it("guardKeptAccount refuses the certification account first, whoever asks", () => {
    const declared = parsed.find((p) => p.file === "auth/account-admin.ts")!.source.statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === "guardKeptAccount");
    const first = declared?.body?.statements[0];
    // Its first statement is the certification account's refusal, with no condition on the actor.
    expect(!!first && ts.isExpressionStatement(first) && ts.isCallExpression(first.expression) && calleeName(first.expression) === "guardCertificationAccount", "guardKeptAccount's first statement").toBe(true);
  });

  it("the two activation paths refuse the account before anything they write", () => {
    for (const name of ACTIVATION_PATHS) {
      const fn = parsed.find((p) => p.file === "auth/account-admin.ts")!.source.statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === name);
      expect(fn, name).toBeDefined();
      const guards = callsTo("guardCertificationAccount")
        .concat(callsTo("guardKeptAccount"))
        .filter((s) => s.where === `auth/account-admin.ts: ${name}`);
      expect(guards.length, `${name}: a refusal of the certification account`).toBeGreaterThan(0);
      const firstGuard = Math.min(...guards.map((g) => g.node.pos));
      // Every write the function makes (a transaction, an update, an insert or a delete) comes after it.
      const writes: number[] = [];
      const visit = (n: ts.Node) => {
        if (ts.isCallExpression(n) && ["transaction", "update", "insert", "delete", "setTemporaryPassword", "updateUser", "endAccountSessions"].includes(calleeName(n))) writes.push(n.pos);
        ts.forEachChild(n, visit);
      };
      visit(fn!);
      expect(writes.length, `${name}: its writes are found`).toBeGreaterThan(0);
      expect(writes.every((at) => at > firstGuard), `${name}: refuses before it writes`).toBe(true);
    }
  });
});
