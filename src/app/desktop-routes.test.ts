import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

/*
  Every desktop route protects itself (docs/2.0/PLAN.md, phase 8, SP13 and SP12; the server design
  §3.5, §3.6 and §4). The route proxy (src/proxy.ts) refuses browsers and asks for a desktop bearer
  token's shape, but it cannot query the database: the handler decides. So each handler under
  src/app/api/desktop/ runs through the shared prelude (runDesktopSessionCall,
  src/server/desktop/session-call.ts), which refuses a browser (403), checks the desktop session's
  row and its account (401), and answers failures (503), or through the action call, which runs in
  that prelude. Before it, a handler may only read its route's parameters and refuse a malformed
  one, so nothing reaches the database or acts for anyone first. A handler this check cannot read
  fails until it is written as a plain function.

  And a desktop request, where the bearer token alone decides who is asking, starts only in the
  prelude: runAsDesktopRequest is called nowhere else under src, so no browser request's render or
  action can run one (PLAN.md §8: React's cache() keys getAuthState by its database alone).

  Phase 8's session endpoints (8g: sign-in, refresh and sign-out) add their three functions to
  PROTECTORS and their module to DESKTOP_REQUEST_STARTERS, each with its own tests.
*/

const SRC = path.resolve(__dirname, "..");
const DESKTOP_ROUTES = path.join(SRC, "app/api/desktop");

/** What a desktop route's handler may return: the shared prelude, or the action call, which runs in it. */
const PROTECTORS = new Set(["runDesktopSessionCall", "runDesktopActionCall"]);
/** The modules that may start a desktop request (runAsDesktopRequest), with why. */
const DESKTOP_REQUEST_STARTERS: Record<string, string> = {
  "server/desktop/session-call.ts": "the prelude every desktop endpoint shares: it checks the browser, the bearer token and the setup first",
};
const HTTP_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
/** Route segment settings a route module may export beside its handlers. */
const SEGMENT_CONFIG = new Set(["dynamic", "maxDuration", "runtime", "revalidate", "fetchCache", "preferredRegion", "dynamicParams"]);

function filesUnder(dir: string, keep: (file: string) => boolean): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : filesUnder(full, keep);
    return keep(full) ? [full] : [];
  });
}

const parse = (file: string) => ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
const relative = (file: string) => path.relative(SRC, file).split(path.sep).join("/");
const calleeName = (call: ts.CallExpression): string => {
  const c = call.expression;
  if (ts.isIdentifier(c)) return c.text;
  if (ts.isPropertyAccessExpression(c)) return c.name.text;
  return "(expression)";
};
const exported = (node: ts.Node) => ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

/** Every call and await in a node, for the statements a handler runs before its prelude. */
function callsAndAwaits(node: ts.Node): { calls: string[]; awaits: string[] } {
  const calls: string[] = [];
  const awaits: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n)) calls.push(calleeName(n));
    if (ts.isAwaitExpression(n)) awaits.push(n.expression.getText());
    ts.forEachChild(n, visit);
  };
  visit(node);
  return { calls, awaits };
}

/**
 * Why a handler does not protect itself, or null: its last statement must return a protector's
 * call, and the statements before it may only await the route's parameters and refuse a malformed
 * one (a regular expression's test, and the route's own empty refusal).
 */
function unprotected(body: ts.Block | ts.Expression): string | null {
  if (!ts.isBlock(body)) return ts.isCallExpression(body) && PROTECTORS.has(calleeName(body)) ? null : "its expression is not a protector's call";
  const statements = [...body.statements];
  const last = statements.pop();
  if (!last || !ts.isReturnStatement(last) || !last.expression || !ts.isCallExpression(last.expression) || !PROTECTORS.has(calleeName(last.expression))) return "it does not end by returning the prelude's call";
  for (const statement of statements) {
    const { calls, awaits } = callsAndAwaits(statement);
    const stray = calls.filter((name) => !["test", "refused"].includes(name));
    if (stray.length > 0) return `it calls ${stray.join(", ")} before the prelude`;
    if (awaits.some((text) => text !== "params")) return "it awaits something other than its parameters before the prelude";
  }
  return null;
}

describe("every desktop route", () => {
  const routes = filesUnder(DESKTOP_ROUTES, (file) => /\/route\.(ts|tsx|js|mjs)$/.test(file));

  it("is found: the action call and the two members' pictures, at least", () => {
    expect(routes.map(relative).sort()).toEqual(expect.arrayContaining(["app/api/desktop/actions/run/route.ts", "app/api/desktop/images/avatars/[userId]/route.ts", "app/api/desktop/images/card-banners/[playerId]/route.ts"]));
  });

  it("protects itself: each handler returns the prelude's call (or the action call's), and does nothing before it but read its parameters", () => {
    const problems: string[] = [];
    let handlers = 0;
    for (const file of routes) {
      const source = parse(file);
      for (const statement of source.statements) {
        if (!exported(statement)) continue;
        const named: Array<[string, ts.Block | ts.Expression | undefined]> = [];
        if (ts.isFunctionDeclaration(statement)) named.push([statement.name?.text ?? "(anonymous)", statement.body]);
        else if (ts.isVariableStatement(statement)) {
          for (const d of statement.declarationList.declarations) {
            const name = d.name.getText();
            const init = d.initializer;
            if (HTTP_METHODS.has(name)) named.push([name, init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) ? init.body : undefined]);
            else if (!SEGMENT_CONFIG.has(name)) problems.push(`${relative(file)}: exports ${name}, which is neither a handler nor a route setting`);
          }
        } else problems.push(`${relative(file)}: an export this check cannot read`);
        for (const [name, body] of named) {
          if (!HTTP_METHODS.has(name)) {
            problems.push(`${relative(file)}: exports the function ${name}, which is not a handler`);
            continue;
          }
          handlers++;
          const why = body ? unprotected(body) : "it is not a plain function";
          if (why) problems.push(`${relative(file)}: ${name}: ${why}`);
        }
      }
    }
    expect(problems).toEqual([]);
    expect(handlers).toBeGreaterThanOrEqual(3);
  });

  it("whose handler is the action call's runs in the prelude: runDesktopActionCall returns runDesktopSessionCall's call", () => {
    const source = parse(path.join(SRC, "server/desktop/action-call.ts"));
    const fn = source.statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === "runDesktopActionCall");
    expect(fn?.body, "runDesktopActionCall, a plain function").toBeDefined();
    const statements = fn!.body!.statements;
    expect(statements).toHaveLength(1);
    const only = statements[0]!;
    expect(ts.isReturnStatement(only) && !!only.expression && ts.isCallExpression(only.expression) && calleeName(only.expression) === "runDesktopSessionCall").toBe(true);
  });
});

describe("a desktop request", () => {
  it("starts only in the prelude: runAsDesktopRequest is called nowhere else under src", () => {
    const sources = filesUnder(SRC, (file) => /\.(ts|tsx)$/.test(file) && !/\.test\.(ts|tsx)$/.test(file) && !file.endsWith(".d.ts"));
    const callers = new Set<string>();
    for (const file of sources) {
      const text = readFileSync(file, "utf8");
      if (!text.includes("runAsDesktopRequest")) continue;
      const visit = (n: ts.Node) => {
        if (ts.isCallExpression(n) && calleeName(n) === "runAsDesktopRequest") callers.add(relative(file));
        // Passed on as a value (to call it elsewhere) counts as a call too.
        if (ts.isIdentifier(n) && n.text === "runAsDesktopRequest" && !ts.isImportSpecifier(n.parent) && !ts.isFunctionDeclaration(n.parent) && !(ts.isCallExpression(n.parent) && n.parent.expression === n)) callers.add(`${relative(file)} (as a value)`);
        ts.forEachChild(n, visit);
      };
      visit(parse(file));
    }
    expect([...callers].sort()).toEqual(Object.keys(DESKTOP_REQUEST_STARTERS).sort());
  });
});
