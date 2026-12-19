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

  Phase 8's session endpoints (src/server/desktop/session-endpoints.ts) are protectors too, each held
  to it here: the refresh runs in the prelude; the sign-in, which no session can precede, and the
  sign-out, which ends a session whether or not it is live, each refuse a browser before anything else
  and run their work in a desktop request of their own. Their behaviour is tested in
  tests/db/desktop-sign-in.test.ts.
*/

const SRC = path.resolve(__dirname, "..");
const DESKTOP_ROUTES = path.join(SRC, "app/api/desktop");

/**
 * What a desktop route's handler may return: the shared prelude, the action call or the refresh, which
 * run in it, or the sign-in or the sign-out, which refuse a browser first themselves.
 */
const PROTECTORS = new Set(["runDesktopSessionCall", "runDesktopActionCall", "desktopSignIn", "desktopSessionSnapshot", "desktopSignOut"]);
/** The modules that may start a desktop request (runAsDesktopRequest), with why. */
const DESKTOP_REQUEST_STARTERS: Record<string, string> = {
  "server/desktop/session-call.ts": "the prelude every desktop endpoint shares: it checks the browser, the bearer token and the setup first",
  "server/desktop/session-endpoints.ts":
    "the sign-in checks the password in a desktop request with no token, so nothing it runs can start or end a browser session; the sign-out ends its session in one with the device's token; each refuses a browser and checks the setup first",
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

  it("is found: the action call, the two members' pictures, and the session's sign-in, refresh and sign-out, at least", () => {
    expect(routes.map(relative).sort()).toEqual(
      expect.arrayContaining([
        "app/api/desktop/actions/run/route.ts",
        "app/api/desktop/images/avatars/[userId]/route.ts",
        "app/api/desktop/images/card-banners/[playerId]/route.ts",
        "app/api/desktop/session/route.ts",
        "app/api/desktop/session/end/route.ts",
      ]),
    );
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
    expect(handlers).toBeGreaterThanOrEqual(6);
  });

  /** A function declared at the top of a module under src, by name. */
  const declared = (file: string, name: string) => parse(path.join(SRC, file)).statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === name);

  /** Whether the function's one statement returns runDesktopSessionCall's call. */
  function runsInThePrelude(fn: ts.FunctionDeclaration | undefined): boolean {
    const statements = fn?.body?.statements ?? [];
    const only = statements[0];
    return statements.length === 1 && !!only && ts.isReturnStatement(only) && !!only.expression && ts.isCallExpression(only.expression) && calleeName(only.expression) === "runDesktopSessionCall";
  }

  it("whose handler is the action call's or the refresh's runs in the prelude: each returns runDesktopSessionCall's call", () => {
    expect(runsInThePrelude(declared("server/desktop/action-call.ts", "runDesktopActionCall")), "runDesktopActionCall").toBe(true);
    expect(runsInThePrelude(declared("server/desktop/session-endpoints.ts", "desktopSessionSnapshot")), "desktopSessionSnapshot").toBe(true);
  });

  it("whose handler is the sign-in or the sign-out refuses a browser before anything else: its first statement returns when fromBrowser(request.headers) says so", () => {
    for (const name of ["desktopSignIn", "desktopSignOut"]) {
      const first = declared("server/desktop/session-endpoints.ts", name)?.body?.statements[0];
      const refusesFirst =
        !!first &&
        ts.isIfStatement(first) &&
        ts.isCallExpression(first.expression) &&
        calleeName(first.expression) === "fromBrowser" &&
        first.expression.arguments.length === 1 &&
        first.expression.arguments[0]!.getText() === "request.headers" &&
        ts.isReturnStatement(first.thenStatement) &&
        !first.elseStatement;
      expect(refusesFirst, name).toBe(true);
    }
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
