import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { DESKTOP_ACTIONS, NATIVE_ON_DESKTOP, NOT_ON_DESKTOP, desktopAction, mayWrite, type ActionModule, type DesktopAction } from "./desktop-actions";

/*
  The desktop's action allowlist (src/lib/desktop-actions.ts) against the code:
    - every export of every "use server" module is in exactly one of the three lists: the allowlist,
      NOT_ON_DESKTOP or NATIVE_ON_DESKTOP (the desktop's own sign-in, 8t), and each entry names an
      export of its module;
    - the allowlist is exactly what the interface (every module outside src/server) imports, less
      the three actions that start a browser session and WEBSITE_ONLY's, each imported by its one
      listed module alone; nothing else NOT_ON_DESKTOP lists is imported;
    - every listed action takes and returns only values the wire carries (src/lib/action-wire.ts),
      read from its TypeScript types: no maps, sets, big integers, symbols, functions, class
      instances, binary data or nested promises. An `unknown` is checked when it is sent instead.
*/

const SRC = path.resolve(__dirname, "..");
const ACTIONS_DIR = path.join(SRC, "server/actions");
const SESSION_STARTERS = ["loginAction", "setupOwnerAction", "recoveryAction"];

/**
 * Actions in NOT_ON_DESKTOP that the interface imports all the same, each with the one module that
 * may import it and why. The certification account's panel (ADR 0021's D2) draws its switches on the
 * website alone (PLATFORM; certification-account.test.ts holds it), and in the desktop's build the
 * stub of a NOT_ON_DESKTOP action refuses without a request (apps/desktop/build/server-actions.ts),
 * so the window's password, which switching on answers with, never crosses the action call.
 */
const WEBSITE_ONLY: Readonly<Record<string, string>> = {
  createCertificationAccountAction: "components/admin/certification-account.tsx",
  openCertificationWindowAction: "components/admin/certification-account.tsx",
  extendCertificationWindowAction: "components/admin/certification-account.tsx",
  closeCertificationWindowAction: "components/admin/certification-account.tsx",
};

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.tsx?$/.test(e.name) && !/\.(test|d)\.tsx?$/.test(e.name) ? [p] : [];
  });
}

const parse = (file: string): ts.SourceFile => ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);

function isUseServer(sf: ts.SourceFile): boolean {
  for (const statement of sf.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) return false;
    if (statement.expression.text === "use server") return true;
  }
  return false;
}

const hasExport = (node: ts.Node): boolean => (ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;

/** The names a module exports as values. */
function valueExports(sf: ts.SourceFile): string[] {
  const names: string[] = [];
  for (const s of sf.statements) {
    if (ts.isFunctionDeclaration(s) && hasExport(s) && s.name) {
      names.push(s.name.text);
    } else if (ts.isVariableStatement(s) && hasExport(s)) {
      for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name)) names.push(d.name.text);
    } else if (ts.isClassDeclaration(s) && hasExport(s) && s.name) {
      names.push(s.name.text);
    } else if (ts.isExportDeclaration(s) && !s.isTypeOnly && s.exportClause && ts.isNamedExports(s.exportClause)) {
      for (const e of s.exportClause.elements) if (!e.isTypeOnly) names.push(e.name.text);
    } else if (ts.isExportDeclaration(s) && !s.isTypeOnly && !s.exportClause) {
      names.push("*");
    } else if (ts.isExportAssignment(s)) {
      names.push("default");
    }
  }
  return names;
}

/** The action module a specifier names from `file`, or null. */
function actionModuleOf(spec: string, file: string): string | null {
  const resolved = spec.startsWith("@/") ? path.join(SRC, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(file), spec) : null;
  if (!resolved) return null;
  const relative = path.relative(ACTIONS_DIR, resolved.replace(/\.tsx?$/, ""));
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? relative : null;
}

/** Every value the interface (every module outside src/server) imports from the action modules, as "module/name". */
function interfaceImports(): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  for (const file of sourceFiles(SRC)) {
    // Server code is not the interface: the desktop's action call itself loads the modules whole.
    if (file.startsWith(path.join(SRC, "server") + path.sep)) continue;
    const sf = parse(file);
    for (const s of sf.statements) {
      if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
      const mod = actionModuleOf(s.moduleSpecifier.text, file);
      if (!mod) continue;
      const clause = s.importClause;
      if (!clause || clause.isTypeOnly) continue;
      const where = path.relative(SRC, file);
      const add = (name: string) => found.set(`${mod}/${name}`, (found.get(`${mod}/${name}`) ?? new Set()).add(where));
      if (clause.name) add("default");
      const bindings = clause.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) add("*");
      if (bindings && ts.isNamedImports(bindings)) for (const e of bindings.elements) if (!e.isTypeOnly) add((e.propertyName ?? e.name).text);
    }
    // import("…") of an action module: the names it uses cannot be read, so it is refused below.
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
        const mod = actionModuleOf(node.arguments[0].text, file);
        if (mod) found.set(`${mod}/*`, (found.get(`${mod}/*`) ?? new Set()).add(path.relative(SRC, file)));
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return found;
}

const useServerModules = sourceFiles(SRC)
  .map((file) => ({ file, sf: parse(file) }))
  .filter(({ sf }) => isUseServer(sf));

describe("the desktop's action allowlist", () => {
  it("covers every export of every \"use server\" module once, each entry naming an export of its module", () => {
    const outside = useServerModules.filter(({ file }) => path.dirname(file) !== ACTIONS_DIR).map(({ file }) => path.relative(SRC, file));
    expect(outside, "\"use server\" modules outside src/server/actions (the allowlist's modules are its files)").toEqual([]);
    const exported = new Map<string, string>();
    const twice: string[] = [];
    for (const { file, sf } of useServerModules) {
      const mod = path.basename(file).replace(/\.tsx?$/, "");
      for (const name of valueExports(sf)) {
        if (exported.has(name)) twice.push(`${name} (${exported.get(name)}, ${mod})`);
        exported.set(name, mod);
      }
    }
    expect(twice, "an exported name used by two modules (the allowlist names actions by their exported names)").toEqual([]);
    const lists = { DESKTOP_ACTIONS, NOT_ON_DESKTOP, NATIVE_ON_DESKTOP };
    const inTwo = Object.entries(lists).flatMap(([first, a], i) =>
      Object.entries(lists)
        .slice(i + 1)
        .flatMap(([second, b]) => Object.keys(a).filter((name) => Object.hasOwn(b, name)).map((name) => `${name}: ${first} and ${second}`)),
    );
    expect(inTwo, "in two lists: each export is called on the server, refused, or done on the device, never two of them").toEqual([]);
    const unlisted = [...exported.keys()].filter((name) => !Object.values(lists).some((list) => Object.hasOwn(list, name)));
    expect(unlisted, "exported actions in none of DESKTOP_ACTIONS, NOT_ON_DESKTOP and NATIVE_ON_DESKTOP: list each, with its kind (read or write) (docs/2.0/FEATURE_PARITY.md, \"Writes\") or why the desktop does not call it").toEqual([]);
    const wrong = Object.entries(DESKTOP_ACTIONS)
      .filter(([name, entry]) => exported.get(name) !== entry.module)
      .map(([name, entry]) => `${name}: listed in ${entry.module}, exported by ${exported.get(name) ?? "no module"}`);
    expect(wrong).toEqual([]);
    const gone = [...Object.keys(NOT_ON_DESKTOP), ...Object.keys(NATIVE_ON_DESKTOP)].filter((name) => !exported.has(name));
    expect(gone, "NOT_ON_DESKTOP and NATIVE_ON_DESKTOP entries no module exports").toEqual([]);
    expect(Object.keys(DESKTOP_ACTIONS)).toHaveLength(79);
  });

  it("does the sign-in on the device: loginAction alone, with its reason, which neither the server's action call nor a refusal takes", () => {
    // The desktop signs in through its shell's sign_in, which keeps the token in the operating
    // system's store (ADR 0006): the web's form calls loginAction, which the build runs on the device
    // (apps/desktop/src/platform/sign-in.ts). The other two that start a browser session stay refused.
    expect(Object.keys(NATIVE_ON_DESKTOP)).toEqual(["loginAction"]);
    for (const reason of Object.values(NATIVE_ON_DESKTOP)) expect(reason.trim().length).toBeGreaterThan(20);
    expect(Object.hasOwn(NOT_ON_DESKTOP, "loginAction")).toBe(false);
    for (const name of SESSION_STARTERS) expect(Object.hasOwn(DESKTOP_ACTIONS, name), `${name} would start a session on the server for the desktop`).toBe(false);
    expect(SESSION_STARTERS.filter((name) => name !== "loginAction").every((name) => Object.hasOwn(NOT_ON_DESKTOP, name))).toBe(true);
  });

  it("is exactly what the interface imports, less the actions that start a browser session", () => {
    const imports = interfaceImports();
    const unreadable = [...imports].filter(([key]) => key.endsWith("/*") || key.endsWith("/default")).map(([key, files]) => `${key}: ${[...files].join(", ")}`);
    expect(unreadable, "action modules imported whole or by default (import the actions by name)").toEqual([]);
    const imported = new Set([...imports.keys()].map((key) => key.split("/").pop()!));
    const missing = [...imported].filter((name) => !Object.hasOwn(DESKTOP_ACTIONS, name) && !SESSION_STARTERS.includes(name) && !Object.hasOwn(WEBSITE_ONLY, name)).map((name) => `${name}: ${[...imports].filter(([k]) => k.endsWith(`/${name}`)).flatMap(([, f]) => [...f]).join(", ")}`);
    expect(missing, "the interface calls these, so the desktop needs them: add each to DESKTOP_ACTIONS (and take it out of NOT_ON_DESKTOP)").toEqual([]);
    const unused = Object.keys(DESKTOP_ACTIONS).filter((name) => !imported.has(name));
    expect(unused, "listed, but no component calls them: move each to NOT_ON_DESKTOP").toEqual([]);
    for (const name of SESSION_STARTERS) expect(imported.has(name), `${name} is imported by its sign-in page`).toBe(true);
    // The website's alone: in NOT_ON_DESKTOP, and imported by the one module listed, which draws them on the website alone.
    for (const [name, file] of Object.entries(WEBSITE_ONLY)) {
      expect(Object.hasOwn(NOT_ON_DESKTOP, name), `${name} is in NOT_ON_DESKTOP`).toBe(true);
      expect([...imports].filter(([key]) => key.endsWith(`/${name}`)).flatMap(([, files]) => [...files]), `${name}'s importers`).toEqual([file]);
    }
  });

  it("never answers for a property every object has", () => {
    for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"]) expect(desktopAction(name)).toBeNull();
    expect(desktopAction("changeDisplayNameAction")).toEqual({ module: "account", kind: "write" });
  });

  it("lists only actions whose arguments and results the wire carries", () => {
    const config = ts.parseJsonConfigFileContent(ts.readConfigFile(path.join(SRC, "../tsconfig.json"), ts.sys.readFile).config, ts.sys, path.join(SRC, ".."));
    const files = useServerModules.map(({ file }) => file);
    const program = ts.createProgram(files, { ...config.options, noEmit: true });
    const checker = program.getTypeChecker();
    const UNSUPPORTED = new Set(["Map", "Set", "WeakMap", "WeakSet", "ReadonlyMap", "ReadonlySet", "Promise", "ArrayBuffer", "SharedArrayBuffer", "DataView", "Blob", "File", "FormData", "URL", "URLSearchParams", "RegExp", "Error", "Headers", "Request", "Response", "ReadableStream", "Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array", "Uint16Array", "Int32Array", "Uint32Array", "Float32Array", "Float64Array", "BigInt64Array", "BigUint64Array"]);
    const problems: string[] = [];
    const walk = (type: ts.Type, where: string, seen: Set<ts.Type>): void => {
      if (seen.has(type)) return;
      seen.add(type);
      const flags = type.flags;
      if (flags & (ts.TypeFlags.BigIntLike | ts.TypeFlags.ESSymbolLike)) return void problems.push(`${where}: ${checker.typeToString(type)}`);
      if (type.isUnion() || type.isIntersection()) return type.types.forEach((t) => walk(t, where, seen));
      if (!(flags & ts.TypeFlags.Object)) return;
      const symbol = type.getSymbol();
      const name = symbol?.getName() ?? "";
      if (name === "Date") return;
      if (UNSUPPORTED.has(name)) return void problems.push(`${where}: ${name}`);
      if (symbol && symbol.flags & ts.SymbolFlags.Class) return void problems.push(`${where}: an instance of ${name}`);
      if (type.getCallSignatures().length || type.getConstructSignatures().length) return void problems.push(`${where}: a function`);
      if (checker.isArrayType(type) || checker.isTupleType(type)) return checker.getTypeArguments(type as ts.TypeReference).forEach((t, i) => walk(t, `${where}[${i}]`, seen));
      for (const property of type.getProperties()) {
        const declaration = property.valueDeclaration ?? property.declarations?.[0];
        walk(declaration ? checker.getTypeOfSymbolAtLocation(property, declaration) : checker.getTypeOfSymbol(property), `${where}.${property.getName()}`, seen);
      }
      const index = type.getStringIndexType() ?? type.getNumberIndexType();
      if (index) walk(index, `${where}[key]`, seen);
    };
    const checked: string[] = [];
    for (const { file } of useServerModules) {
      const sf = program.getSourceFile(file)!;
      const moduleSymbol = checker.getSymbolAtLocation(sf)!;
      for (const exported of checker.getExportsOfModule(moduleSymbol)) {
        const name = exported.getName();
        if (!Object.hasOwn(DESKTOP_ACTIONS, name)) continue;
        const declaration = exported.valueDeclaration;
        const type = checker.getTypeOfSymbolAtLocation(exported, declaration ?? sf);
        const signatures = type.getCallSignatures();
        if (signatures.length !== 1) {
          problems.push(`${name}: ${signatures.length} call signatures`);
          continue;
        }
        const signature = signatures[0]!;
        signature.getParameters().forEach((p) => walk(checker.getTypeOfSymbolAtLocation(p, declaration ?? sf), `${name}(${p.getName()})`, new Set()));
        const returned = checker.getReturnTypeOfSignature(signature);
        walk(checker.getAwaitedType(returned) ?? returned, `${name} → result`, new Set());
        checked.push(name);
      }
    }
    expect(problems).toEqual([]);
    expect(checked.sort()).toEqual(Object.keys(DESKTOP_ACTIONS).sort());
  });

  it("names no type in the actions' redirects, so the desktop pushes them as the web does", () => {
    // Next gives an action's redirect() without a type "push", a route handler's "replace". The desktop
    // runs the actions in a route handler and pushes every redirect (src/server/desktop/action-call.ts),
    // which is right only while no action names a type.
    const typed: string[] = [];
    for (const { file, sf } of useServerModules) {
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ["redirect", "permanentRedirect"].includes(node.expression.text) && node.arguments.length > 1) {
          typed.push(`${path.relative(SRC, file)}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    expect(typed, "carry the redirect's type through the desktop's action call before naming one here").toEqual([]);
  });

  it("keeps mayWrite's answer for every action: the 64 writes and the 3 reads that store Riot's answers", () => {
    // The 67 actions for which mayWrite was true before ADR 0022 turned the offline classes into read and write marks
    // (every class but R, and the R entries marked stores), copied from the catalogue as it was.
    const before = new Set([
      "changeUsernameAction", "changeDisplayNameAction", "saveSocialLinksAction", "uploadAvatarAction", "removeAvatarAction",
      "signOutOtherDevicesAction", "addPlayerAccountAction", "changeRiotIdAction", "removePlayerAccountAction", "setMainAccountAction",
      "reorderAccountsAction", "syncPlayerAccountAction", "retryPendingAccountsAction", "checkRiotKeyAction", "saveSetupProgressAction",
      "setPermanentPasswordAction", "finishSetupAction", "saveBrandingAction", "resetBrandingAction", "finishBrandUploadAction",
      "removeBrandAssetAction", "getMatchDetailAction", "getMatchTimelineAction", "getMatchRanksAction", "refreshMatchesAction",
      "catchUpFiguresAction", "setTeamBookmarkAction", "setMemberDisplayNameAction", "setMemberUsernameAction", "signOutEverywhereAction",
      "moderatePictureAction", "moderateSocialLinkAction", "saveAccessAction", "archivePlayerAction", "setLineupSlotAction",
      "setLineupSubstituteAction", "saveProfilePatchAction", "setCardStyleAction", "uploadCardBannerAction", "removeCardBannerAction",
      "eraseAction", "eraseFormerAction", "releaseErasureAction", "reconcileErasuresAction", "exportErasuresAction", "importErasuresAction",
      "addResourceAction", "updateResourceAction", "setResourceHiddenAction", "moveResourceAction", "removeResourceAction",
      "restoreResourceDefaultsAction", "runJobAction", "saveScheduleAction", "demoDataAction", "verifyRiotIdAction", "createPlayerAccountAction",
      "resetPasswordAction", "withdrawTemporaryPasswordAction", "setAccountActiveAction", "reactivateWithTemporaryPasswordAction",
      "deleteAccountAction", "deleteProfileAction", "changeOwnPasswordAction", "completeProfileAction", "savePermissionPresetAction",
      "deletePermissionPresetAction",
    ]);
    expect(before.size).toBe(67);
    const entries: [string, DesktopAction][] = Object.entries(DESKTOP_ACTIONS);
    expect(entries.filter(([, e]) => e.kind === "write")).toHaveLength(64);
    expect(entries.filter(([, e]) => e.kind === "read" && e.stores === true).map(([n]) => n).sort()).toEqual(["getMatchDetailAction", "getMatchRanksAction", "getMatchTimelineAction"]);
    expect(entries.filter(([, e]) => e.kind === "read" && e.stores !== true)).toHaveLength(12);
    const changed = entries.filter(([name, e]) => mayWrite(e) !== before.has(name)).map(([name]) => name);
    expect(changed, "actions whose mayWrite answer differs from before the change").toEqual([]);
  });

  it("names modules that exist", () => {
    const modules = new Set(fs.readdirSync(ACTIONS_DIR).filter((f) => /\.ts$/.test(f) && !f.includes(".test.")).map((f) => f.replace(/\.ts$/, "")));
    const listed = new Set<ActionModule>(Object.values(DESKTOP_ACTIONS).map((e) => e.module));
    expect([...listed].filter((m) => !modules.has(m))).toEqual([]);
  });
});
