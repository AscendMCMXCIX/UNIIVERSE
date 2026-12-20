import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfigFromFile, type Alias, type ConfigEnv, type HtmlTagDescriptor, type Logger, type Plugin, type PluginOption, type Rolldown, type UserConfig } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CAPTURE_IMAGE_ERRORS_SCRIPT } from "../../../src/components/ui/image-errors.ts";
import { EARLY_TAPS_SCRIPT } from "../../../src/components/early-taps.ts";
import { INPUT_KIND_SCRIPT } from "../../../src/components/ui/input-kind.ts";
import { BUILD_REPORT, type BuildReportApi } from "./build-report.ts";
import { GROUP_MAX_SIZE } from "./chunks.ts";
import { serverEnvDefines } from "./env.ts";
import { DEFAULT_INSTALLATION_NAME } from "./installation-name.ts";
import { idPath, isInside, pathKey, realDir, realPath, WINDOWS } from "./paths.ts";
import type { SwapApi } from "./platform-swap.ts";
import { PREVIEW_POLICY, type PreviewPolicyApi } from "./preview-policy.ts";
import { defaultPaths } from "./release-scan.mjs";
import { RESOURCE_ICONS } from "./resource-icons.ts";
import { serverOrigin } from "./server-origin.ts";
import { importMetaReads, valueImports } from "./source-scan.ts";

/*
  The desktop's Vite config (vite.config.ts), loaded as Vite loads it for a build.

  Vite bundles a config file before running it, and checks every file it bundles against what its
  native config loader (configLoader: 'native', which Vite plans as the default in a later major
  version) could load. The web's modules are TypeScript in a package without "type": "module", which
  Node would load as CommonJS, so a config that bundles one makes Vite warn on every build, preview
  and development server; an import without its file's extension does too. The config bundles no
  web module (it reads their values through build/web-inputs.ts, with Vite's module runner), and its
  imports, and build/'s, name their files' extensions.
*/

const desktop = realDir(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const configPath = join(desktop, "vite.config.ts");
const webSrc = realDir(resolve(desktop, "../../src"));
const repo = realDir(resolve(desktop, "../.."));

/** A phrase of the native config loader's warning (Vite 8: formatNativeConfigIncompatWarning). */
const NATIVE_CONFIG_WARNING = "configLoader: 'native'";
/** The variable that turns the warning off, which these tests need on. */
const IGNORE_WARNING = "VITE_CONFIG_NATIVE_IGNORE_WARNING";

interface Logged {
  level: "info" | "warn" | "error";
  message: string;
}

/** A logger that keeps everything Vite logs (Vite's createLogger returns a custom logger as given). */
function capturingLogger(): { logger: Logger; logged: Logged[] } {
  const logged: Logged[] = [];
  const logger: Logger = {
    hasWarned: false,
    info: (message) => void logged.push({ level: "info", message }),
    warn: (message) => {
      logger.hasWarned = true;
      logged.push({ level: "warn", message });
    },
    warnOnce: (message) => {
      logger.hasWarned = true;
      logged.push({ level: "warn", message });
    },
    error: (message) => void logged.push({ level: "error", message }),
    clearScreen: () => {},
    hasErrorLogged: () => false,
  };
  return { logger, logged };
}

/** How `vite build` loads a config: the release flavor's build. */
const RELEASE_BUILD: ConfigEnv = { command: "build", mode: "production" };
/** How `vite build --mode desktop-test` (pnpm build:test) loads it: the test flavor's build. */
const TEST_BUILD: ConfigEnv = { command: "build", mode: "desktop-test" };

/** The config file as Vite loads it for a command (`vite build` unless given), with what Vite logged while loading it. */
async function loadConfig(file: string, root: string, env: ConfigEnv = RELEASE_BUILD) {
  const { logger, logged } = capturingLogger();
  const loaded = await loadConfigFromFile(env, file, root, "info", logger);
  return { loaded, logged };
}

/** A config's plugins, with the arrays some plugins return flattened. */
function plugins(options: readonly PluginOption[] | undefined): Plugin[] {
  return (options ?? []).flatMap((option) => {
    if (Array.isArray(option)) return plugins(option);
    return option && typeof option === "object" && "name" in option ? [option] : [];
  });
}

let savedIgnore: string | undefined;
beforeAll(() => {
  // Set in a shell, the variable would hide the warning, and these tests would pass whatever the config imports.
  savedIgnore = process.env[IGNORE_WARNING];
  delete process.env[IGNORE_WARNING];
});
afterAll(() => {
  if (savedIgnore !== undefined) process.env[IGNORE_WARNING] = savedIgnore;
});

describe("the desktop's Vite config, as a build loads it", () => {
  let build: Awaited<ReturnType<typeof loadConfig>>;
  beforeAll(async () => {
    build = await loadConfig(configPath, desktop);
  }, 60_000);

  it("loads with no native-config warning: nothing is logged at all", () => {
    expect(build.loaded).not.toBeNull();
    expect(build.logged.filter((entry) => entry.level !== "info")).toEqual([]);
    expect(build.logged.map((entry) => entry.message).join("\n")).not.toContain(NATIVE_CONFIG_WARNING);
  });

  it("bundles only its own files: no module of the web's src/", () => {
    const files = (build.loaded?.dependencies ?? []).map((file) => realPath(file) ?? file);
    expect(files.map((file) => idPath(file))).toContain(idPath(configPath));
    expect(files.filter((file) => isInside(file, webSrc)).map((file) => idPath(file))).toEqual([]);
    expect(files.filter((file) => !isInside(file, desktop)).map((file) => idPath(file))).toEqual([]);
  });

  it("still gets the web's values: the early script is the web's three scripts, in order", () => {
    const early = plugins(build.loaded?.config.plugins).find((plugin) => plugin.name === "uniiverse:early-scripts");
    const tags = (early?.transformIndexHtml as (() => HtmlTagDescriptor[]) | undefined)?.();
    expect(tags).toEqual([{ tag: "script", children: CAPTURE_IMAGE_ERRORS_SCRIPT + EARLY_TAPS_SCRIPT + INPUT_KIND_SCRIPT, injectTo: "head-prepend" }]);
  });
});

describe("the warning the config avoids", () => {
  const fixtures = mkdtempSync(join(tmpdir(), "desktop-config-"));
  afterAll(() => rmSync(fixtures, { recursive: true, force: true }));

  it("is logged for a config that bundles a web module, even from an ES module package and with its extension", async () => {
    writeFileSync(join(fixtures, "package.json"), JSON.stringify({ type: "module" }));
    const webModule = join(webSrc, "components/ui/image-errors.ts");
    writeFileSync(
      join(fixtures, "vite.config.ts"),
      `import { CAPTURE_IMAGE_ERRORS_SCRIPT } from ${JSON.stringify(idPath(webModule))};\nexport default { define: { EARLY: JSON.stringify(CAPTURE_IMAGE_ERRORS_SCRIPT) } };\n`,
    );
    const { loaded, logged } = await loadConfig(join(fixtures, "vite.config.ts"), fixtures);
    expect(loaded?.config.define).toEqual({ EARLY: JSON.stringify(CAPTURE_IMAGE_ERRORS_SCRIPT) });
    expect((loaded?.dependencies ?? []).map((file) => idPath(realPath(file) ?? file))).toContain(idPath(webModule));
    const warnings = logged.filter((entry) => entry.level === "warn").map((entry) => entry.message);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(NATIVE_CONFIG_WARNING);
    expect(warnings[0]).toContain("ESM syntax in a file loaded as CommonJS");
    expect(warnings[0]).toContain("image-errors.ts");
  }, 60_000);
});

/*
  The two flavors (vite.config.ts). The release flavor is dist/, the folder the shell embeds; the
  test flavor is dist-test/, with the demo database and the test inputs. Which flavor a command
  gets, and that the two differ in nothing but what the config declares: the same define, the same
  steps, the same swaps but one. Nothing the code reads can tell the modes apart either: no module
  of the web's src/ or of apps/desktop/src reads import.meta.env, the one thing a mode changes on
  its own. That the module graphs differ only by the test inputs is shown by the builds.
*/

const platformDir = idPath(join(desktop, "src/platform"));
/** The test flavor's one more swap: the start's inputs, by module path, and their replacement. */
const START_INPUTS = `${platformDir}/start-inputs`;
const TEST_INPUTS = idPath(join(desktop, "src/testing/start-inputs.ts"));

/** The swaps each swap plugin of a list was given (build/platform-swap.ts, SwapApi). */
function swapsOf(list: readonly Plugin[]): { plugin: string; swaps: Readonly<Record<string, string>> }[] {
  return list.flatMap((plugin) => {
    const api = plugin.api as Partial<SwapApi> | undefined;
    return api?.swaps ? [{ plugin: plugin.name, swaps: api.swaps }] : [];
  });
}

/** The build report plugins of a list (build/build-report.ts), each with the flavor it labels its report with. */
function reportsOf(list: readonly Plugin[]): { plugin: string; kind: string; flavor: string }[] {
  return list.flatMap((plugin) => {
    const api = plugin.api as Partial<BuildReportApi> | undefined;
    return api?.flavor !== undefined && api.kind ? [{ plugin: plugin.name, kind: api.kind, flavor: api.flavor }] : [];
  });
}

async function workerPlugins(config: UserConfig): Promise<Plugin[]> {
  const option = config.worker?.plugins;
  return plugins(typeof option === "function" ? await option() : []);
}

/** Which flavor a loaded config is, by each of its four marks. */
function flavorMarks(config: UserConfig) {
  const all = plugins(config.plugins);
  return {
    outDir: config.build?.outDir,
    sourcemap: config.build?.sourcemap,
    demoImage: all.some((plugin) => plugin.name === "uniiverse:demo-image"),
    testInputs: swapsOf(all).some(({ swaps }) => swaps[START_INPUTS] === TEST_INPUTS),
  };
}
const RELEASE = { outDir: "dist", sourcemap: false, demoImage: false, testInputs: false };
const TEST = { outDir: "dist-test", sourcemap: true, demoImage: true, testInputs: true };

/** A value as plain data, so two configs can be compared: patterns and functions by their text. */
function plain(value: unknown): unknown {
  if (value instanceof RegExp) return `RegExp ${String(value)}`;
  if (typeof value === "function") return `function ${value.toString()}`;
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, plain(entry)]));
  return value;
}

type SwapList = ReturnType<typeof swapsOf>;
type ReportList = ReturnType<typeof reportsOf>;
/** A config as plain data, with these parts named. */
interface Shape {
  [key: string]: unknown;
  plugins: string[];
  swaps: SwapList;
  reports: ReportList;
  worker: { [key: string]: unknown; swaps: SwapList; reports: ReportList };
}

/** A config as plain data: its plugins by name, with the swaps each was given and the flavor each report is labelled with; the worker's likewise. */
async function shape(config: UserConfig): Promise<Shape> {
  const all = plugins(config.plugins);
  const worker = await workerPlugins(config);
  return plain({
    ...config,
    plugins: all.map((plugin) => plugin.name),
    swaps: swapsOf(all),
    reports: reportsOf(all),
    worker: { ...config.worker, plugins: worker.map((plugin) => plugin.name), swaps: swapsOf(worker), reports: reportsOf(worker) },
  }) as Shape;
}

/** Where two plain values differ, as dotted paths: objects key by key, anything else whole. */
function differences(a: unknown, b: unknown, at = ""): string[] {
  const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
  if (isObject(a) && isObject(b)) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().flatMap((key) => differences(a[key], b[key], at ? `${at}.${key}` : key));
  }
  return JSON.stringify(a) === JSON.stringify(b) ? [] : [at];
}

/** The extensions Vite tries for an import that names none, in its order, then a folder's index. */
const EXTENSIONS = [".mjs", ".js", ".mts", ".ts", ".jsx", ".tsx", ".json"];

/**
 * The file an import names, by the config's aliases, relative paths and Vite's extensions; null for
 * a package, which is never a swap's module: every swap names a file of src/ (checked below).
 */
function resolveImport(specifier: string, importer: string, aliases: readonly Alias[]): string | null {
  const alias = aliases.find(({ find }) => (typeof find === "string" ? specifier === find || specifier.startsWith(`${find}/`) : find.test(specifier)));
  const target = !alias ? specifier : typeof alias.find === "string" ? alias.replacement + specifier.slice(alias.find.length) : specifier.replace(alias.find, alias.replacement);
  if (!target.startsWith(".") && !isAbsolute(target)) return null;
  const base = isAbsolute(target) ? target : resolve(dirname(importer), target);
  for (const candidate of [base, ...EXTENSIONS.map((extension) => base + extension), ...EXTENSIONS.map((extension) => join(base, `index${extension}`))]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return realPath(candidate) ?? candidate;
  }
  throw new Error(`${specifier}, imported by ${importer}, names no file`);
}

/**
 * The replacement `swaps` gives the module at `file` (its path without extension, written as
 * node:path writes it or as a module id). The swaps' keys are module ids, with forward slashes on
 * every host (vite.config.ts), and this file's folders are node:path's, with backslashes on Windows:
 * so the module is found by the build's own rule for paths as written (pathKey, build/paths.ts),
 * never by spelling. A module no swap names fails the lookup, which then hands no test an undefined
 * replacement.
 */
function swapFor(swaps: Readonly<Record<string, string>>, file: string, windows = WINDOWS): string {
  const key = pathKey(file, windows);
  const found = Object.entries(swaps).filter(([original]) => pathKey(original, windows) === key);
  if (found.length !== 1) throw new Error(`no swap names ${file}${found.length ? ` alone (${found.length} do)` : ""}: the swaps are ${JSON.stringify(Object.keys(swaps))}`);
  return found[0]![1];
}

/**
 * The imports of a replacement that reach a module the desktop replaces. A replacement's own imports
 * are never swapped (build/platform-swap.ts), so such an import would load the web's module in place
 * of the desktop's. A seam may build on the module it replaces; the test inputs may not, since the
 * release inputs they replace must not ship in the test flavor's start either.
 */
function swappedImports(text: string, replacement: string, swaps: Readonly<Record<string, string>>, aliases: readonly Alias[]): string[] {
  const originals = new Map(Object.keys(swaps).map((original) => [resolveImport(original, configPath, []), original] as const));
  const own = typeof replacement === "string" ? Object.entries(swaps).find(([, file]) => (realPath(file) ?? file) === (realPath(replacement) ?? replacement))?.[0] : undefined;
  // Read without a replacement of the swaps, no import would count as its own module's.
  if (own === undefined) throw new Error(`${String(replacement)} is none of the swaps' replacements: ${JSON.stringify(Object.values(swaps))}`);
  const ownFile = (realPath(replacement) ?? replacement) === (realPath(TEST_INPUTS) ?? TEST_INPUTS) ? null : resolveImport(own, configPath, []);
  return valueImports(text).filter((specifier) => {
    const file = resolveImport(specifier, replacement, aliases);
    return file !== null && originals.has(file) && file !== ownFile;
  });
}

describe("the two flavors", () => {
  const loads: Record<string, Awaited<ReturnType<typeof loadConfig>>> = {};
  const COMMANDS: [string, ConfigEnv, typeof RELEASE | typeof TEST][] = [
    ["vite build", RELEASE_BUILD, RELEASE],
    ["vite build --mode desktop-test", TEST_BUILD, TEST],
    ["vite build --mode development", { command: "build", mode: "development" }, RELEASE],
    ["vite (the development server, and tauri dev)", { command: "serve", mode: "development" }, TEST],
    ["vite preview", { command: "serve", mode: "production", isPreview: true }, RELEASE],
    ["vite preview --mode desktop-test", { command: "serve", mode: "desktop-test", isPreview: true }, TEST],
  ];
  beforeAll(async () => {
    for (const [command, env] of COMMANDS) loads[command] = await loadConfig(configPath, desktop, env);
  }, 120_000);
  const config = (command: string) => loads[command]!.loaded!.config;

  it.each(COMMANDS)("%s gets its flavor, by all four marks, and loads with nothing logged", (command, _env, flavor) => {
    expect(loads[command]!.logged.filter((entry) => entry.level !== "info")).toEqual([]);
    expect(flavorMarks(config(command))).toEqual(flavor);
  });

  it("differ only in their folder, their source maps, the test inputs' swap, the demo image and the build report's flavor label", async () => {
    const release = await shape(config("vite build"));
    const test = await shape(config("vite build --mode desktop-test"));
    expect(differences(release, test)).toEqual(["build.outDir", "build.sourcemap", "plugins", "reports", "swaps", "worker.reports", "worker.swaps"]);
    expect(test.plugins).toEqual([...release.plugins, "uniiverse:demo-image"]);
    // One build report in the page's build and one in the worker's, in both flavors, told apart only by their label.
    expect(release.reports).toEqual([{ plugin: BUILD_REPORT, kind: "page", flavor: "release" }]);
    expect(test.reports).toEqual([{ plugin: BUILD_REPORT, kind: "page", flavor: "desktop-test" }]);
    expect(release.worker.reports).toEqual([{ plugin: BUILD_REPORT, kind: "worker", flavor: "release" }]);
    expect(test.worker.reports).toEqual([{ plugin: BUILD_REPORT, kind: "worker", flavor: "desktop-test" }]);
    const withTestInputs = ({ plugin, swaps }: SwapList[number]) => ({ plugin, swaps: { ...swaps, [START_INPUTS]: TEST_INPUTS } });
    expect(release.swaps).toHaveLength(1);
    expect(test.swaps).toEqual(release.swaps.map(withTestInputs));
    expect(release.worker.swaps).toHaveLength(1);
    expect(test.worker.swaps).toEqual(release.worker.swaps.map(withTestInputs));
    expect(Object.keys(release.swaps[0]!.swaps)).not.toContain(START_INPUTS);
  });

  it.each(COMMANDS)("%s has no public folder: its folder holds only what the build emits", (command) => {
    expect(config(command).publicDir).toBe(false);
  });

  it.each(COMMANDS)("%s has the resource icons' step once, which emits them in a build and serves them in development", (command) => {
    expect(plugins(config(command).plugins).filter((plugin) => plugin.name === RESOURCE_ICONS)).toHaveLength(1);
  });

  it("share one define, which makes both production builds", () => {
    const define = config("vite build").define;
    expect(config("vite build --mode desktop-test").define).toEqual(define);
    expect(define?.["process.env.NODE_ENV"]).toBe(JSON.stringify("production"));
    // The server's environment as build/env.ts works it out, from the web's code and .env.example. A
    // value of the desktop's own may join the define, but never under process.env.
    const env = Object.entries(define ?? {}).filter(([key]) => key === "process.env" || key.startsWith("process.env."));
    expect(Object.fromEntries(env)).toEqual(serverEnvDefines({ srcRoot: webSrc, envExample: join(repo, ".env.example") }));
    // The desktop's values of its own: the website's origin, the server the shell talks to; and the
    // installation's name, which the app shows where Branding cannot be read (Q2, Q4).
    expect(Object.keys(define ?? {}).filter((key) => !env.some(([name]) => name === key)).sort()).toEqual(["__UNIIVERSE_INSTALLATION_NAME__", "__UNIIVERSE_SERVER_ORIGIN__"]);
    expect(define?.__UNIIVERSE_SERVER_ORIGIN__).toBe(JSON.stringify(serverOrigin()));
    expect(define?.__UNIIVERSE_INSTALLATION_NAME__).toBe(JSON.stringify(DEFAULT_INSTALLATION_NAME));
  });

  it("take the website's origin from UNIIVERSE_SERVER_ORIGIN, as the shell does, and do not load with one the shell would refuse", async () => {
    const saved = process.env.UNIIVERSE_SERVER_ORIGIN;
    try {
      process.env.UNIIVERSE_SERVER_ORIGIN = "https://uniiverse.example/";
      for (const env of [RELEASE_BUILD, TEST_BUILD]) {
        const { loaded } = await loadConfig(configPath, desktop, env);
        expect(loaded?.config.define?.__UNIIVERSE_SERVER_ORIGIN__).toBe(JSON.stringify("https://uniiverse.example"));
      }
      process.env.UNIIVERSE_SERVER_ORIGIN = "http://uniiverse.example";
      await expect(loadConfig(configPath, desktop)).rejects.toThrow('UNIIVERSE_SERVER_ORIGIN "http://uniiverse.example" is not a server the desktop app can talk to');
    } finally {
      if (saved === undefined) delete process.env.UNIIVERSE_SERVER_ORIGIN;
      else process.env.UNIIVERSE_SERVER_ORIGIN = saved;
    }
  }, 120_000);

  it("leave out the Riot client and the jobs' index, each for its seam, in both", () => {
    for (const command of ["vite build", "vite build --mode desktop-test"]) {
      const swaps = swapsOf(plugins(config(command).plugins))[0]!.swaps;
      expect(swapFor(swaps, join(webSrc, "server", "riot", "api", "client")), command).toBe(`${platformDir}/riot-client.ts`);
      expect(swapFor(swaps, join(webSrc, "server", "jobs", "index")), command).toBe(`${platformDir}/jobs.ts`);
    }
  });

  // Without these two the build still passes its scan: the define turns the web module's time zone
  // read into undefined (the default zone), and the web's window.location.origin runs there too,
  // naming the app's own origin. Only the swaps give the server's zone and the website's address.
  it("swap the time zone setting and the website's address, each for its seam, in both", () => {
    for (const command of ["vite build", "vite build --mode desktop-test"]) {
      const swaps = swapsOf(plugins(config(command).plugins))[0]!.swaps;
      expect(swaps[`${idPath(webSrc)}/lib/time-zone-setting`], command).toBe(`${platformDir}/time-zone-setting.ts`);
      expect(swaps[`${idPath(webSrc)}/lib/website-address`], command).toBe(`${platformDir}/website-address.ts`);
    }
  });

  // Without it the account menu shows nothing of how this PC keeps the team's data: the web's module draws no line (8u).
  it("swap the account menu's line for the protection line, in both", () => {
    for (const command of ["vite build", "vite build --mode desktop-test"]) {
      const swaps = swapsOf(plugins(config(command).plugins))[0]!.swaps;
      expect(swaps[`${idPath(webSrc)}/components/account-menu-line`], command).toBe(`${platformDir}/protection-line.tsx`);
    }
  });

  it.each(["vite build", "vite build --mode desktop-test"])("%s rewrites the embedded migrations in the page's build and the worker's, before Vite's TypeScript step", async (command) => {
    const steps = (list: Plugin[]) => list.filter((plugin) => plugin.name === "uniiverse:migration-comments").map((plugin) => plugin.enforce);
    expect(steps(plugins(config(command).plugins))).toEqual(["pre"]);
    expect(steps(await workerPlugins(config(command)))).toEqual(["pre"]);
  });

  it("group the page's scripts the same way in both, run them in the source's order, and build the worker as one file", () => {
    // Real files of each kind, as the build's module ids name them (build/chunks.ts).
    const ids = {
      adminPage: join(webSrc, "app/(admin)/admin/page.tsx"),
      adminPart: join(webSrc, "components/admin/access-dialog.tsx"),
      memberPage: join(webSrc, "app/(app)/team/page.tsx"),
      desktopModule: join(desktop, "src/platform/start.ts"),
      installedPackage: createRequire(join(desktop, "package.json")).resolve("@electric-sql/pglite"),
    };
    for (const file of Object.values(ids)) expect(existsSync(file), file).toBe(true);
    for (const command of ["vite build", "vite build --mode desktop-test"]) {
      const output = config(command).build?.rolldownOptions?.output as Rolldown.OutputOptions;
      expect(output.strictExecutionOrder, command).toBe(true);
      const groups = (output.codeSplitting as { groups: Rolldown.CodeSplittingGroup[] }).groups;
      expect(
        groups.map(({ name, priority, tags, maxSize, includeDependenciesRecursively }) => ({ name, priority, tags, maxSize, includeDependenciesRecursively })),
        command,
      ).toEqual([
        { name: "app", priority: 40, tags: ["$initial"], maxSize: undefined, includeDependenciesRecursively: undefined },
        { name: "admin", priority: 30, tags: undefined, maxSize: GROUP_MAX_SIZE, includeDependenciesRecursively: false },
        { name: "pages", priority: 20, tags: undefined, maxSize: GROUP_MAX_SIZE, includeDependenciesRecursively: undefined },
        { name: "lazy-vendor", priority: 10, tags: undefined, maxSize: GROUP_MAX_SIZE, includeDependenciesRecursively: undefined },
      ]);
      const takers = (file: string) => groups.filter((group) => typeof group.test === "function" && group.test(idPath(realPath(file) ?? file))).map((group) => group.name);
      expect(Object.fromEntries(Object.entries(ids).map(([kind, file]) => [kind, takers(file)])), command).toEqual({
        adminPage: ["admin", "pages"],
        adminPart: ["admin", "pages"],
        memberPage: ["pages"],
        desktopModule: ["pages"],
        installedPackage: ["lazy-vendor"],
      });
      expect(config(command).worker?.rolldownOptions?.output, command).toEqual({ codeSplitting: false });
    }
  });

  it.each(COMMANDS)("%s, in vite preview, serves its folder with the shell's policy worked out from tauri.conf.json, never through preview.headers", (command) => {
    const policy = plugins(config(command).plugins).filter((plugin) => plugin.name === PREVIEW_POLICY);
    expect(policy.map((plugin) => idPath((plugin.api as PreviewPolicyApi).tauriConfig))).toEqual([idPath(join(desktop, "src-tauri", "tauri.conf.json"))]);
    expect(typeof policy[0]!.configurePreviewServer).toBe("function");
    expect(config(command).preview?.headers).toBeUndefined();
  });

  it("swap only files of src/, so an import of a package can never reach a swapped module", () => {
    const swaps = swapsOf(plugins(config("vite build --mode desktop-test").plugins))[0]!.swaps;
    const files = Object.keys(swaps).map((original) => resolveImport(original, configPath, [])!);
    expect(files.filter((file) => !isInside(file, webSrc) && !isInside(file, join(desktop, "src"))).map((file) => idPath(file))).toEqual([]);
  });

  it("no replacement's own imports reach a module the desktop replaces, and the test inputs not even the release inputs", () => {
    const test = config("vite build --mode desktop-test");
    const swaps = swapsOf(plugins(test.plugins))[0]!.swaps;
    const aliases = test.resolve!.alias as Alias[];
    const found = Object.values(swaps).flatMap((replacement) =>
      swappedImports(readFileSync(replacement, "utf8"), replacement, swaps, aliases).map((specifier) => `${idPath(relative(desktop, replacement))} imports ${specifier}`),
    );
    expect(found).toEqual([]);
    expect(Object.values(swaps)).toContain(TEST_INPUTS);
  });

  it("the check above fires: on an import of a swapped module, by the alias or a relative path, and on the test inputs importing the release inputs", () => {
    const test = config("vite build --mode desktop-test");
    const swaps = swapsOf(plugins(test.plugins))[0]!.swaps;
    const aliases = test.resolve!.alias as Alias[];
    const planted = ['import { getDb } from "@/server/db/client";', 'import { isDesktop } from "../../../../src/lib/platform";', 'import { startInputs } from "../platform/start-inputs";', 'import type { Db } from "@/server/db/types";'].join("\n");
    expect(swappedImports(planted, TEST_INPUTS, swaps, aliases)).toEqual(["@/server/db/client", "../../../../src/lib/platform", "../platform/start-inputs"]);
    // A seam may build on the module it replaces, but not on another's.
    const seam = swapFor(swaps, join(webSrc, "server", "db", "client"));
    expect(swappedImports('import { getDb } from "@/server/db/client";\nimport { createDb } from "@/server/db/create";', seam, swaps, aliases)).toEqual(["@/server/db/create"]);
  });

  it("the check above refuses a replacement that is none of the swaps', so a seam looked up wrongly cannot pass it (Windows run 48483374917)", () => {
    const test = config("vite build --mode desktop-test");
    const swaps = swapsOf(plugins(test.plugins))[0]!.swaps;
    const aliases = test.resolve!.alias as Alias[];
    const text = 'import { getDb } from "@/server/db/client";\nimport { createDb } from "@/server/db/create";';
    // What line 402 handed on under Windows' path form: no replacement at all.
    expect(() => swappedImports(text, undefined as unknown as string, swaps, aliases)).toThrow("is none of the swaps' replacements");
    // A module the desktop replaces is not a replacement either.
    expect(() => swappedImports(text, join(webSrc, "server", "db", "client.ts"), swaps, aliases)).toThrow("is none of the swaps' replacements");
  });
});

/*
  How these tests find a swap, on Windows' paths, wherever they run. The config writes its swaps'
  keys as module ids (vite.config.ts: forward slashes on every host), and node:path writes this
  file's folders with backslashes on Windows. Windows run 48483374917 looked up the database seam as
  `${webSrc}/server/db/client` and found nothing there: the check of the seam's own imports then ran
  without a seam, and failed on the import the seam is allowed. The lookup takes the build's own rule
  for paths as written (pathKey: either separator and any case on Windows), and fails when no swap
  names the module.
*/
describe("how these tests find a swap, on Windows' paths too", () => {
  // The repository where the Windows runner checks it out, and the config's keys as it writes them there.
  const desktopOnWindows = "D:\\a\\UNIIVERSE\\UNIIVERSE\\apps\\desktop";
  const at = (...parts: string[]) => idPath(win32.resolve(desktopOnWindows, ...parts), true);
  const swaps = {
    [`${at("../../src")}/server/db/client`]: `${at("src/platform")}/db-client.ts`,
    [`${at("../../src")}/server/db/create`]: `${at("src/platform")}/db-create.ts`,
  };
  // This file's webSrc there: realDir(resolve(desktop, "../../src")), node:path's form.
  const webSrcOnWindows = win32.resolve(desktopOnWindows, "../../src");

  it("finds the seam from the web's folder as node:path writes it on Windows, however the module's path is joined", () => {
    expect(webSrcOnWindows).toBe("D:\\a\\UNIIVERSE\\UNIIVERSE\\src");
    expect(Object.keys(swaps)[0]).toBe("D:/a/UNIIVERSE/UNIIVERSE/src/server/db/client");
    const seam = `${at("src/platform")}/db-client.ts`;
    expect(swapFor(swaps, win32.join(webSrcOnWindows, "server", "db", "client"), true)).toBe(seam);
    // The lookup of run 48483374917: the folder as node:path writes it, then forward slashes.
    expect(swapFor(swaps, `${webSrcOnWindows}/server/db/client`, true)).toBe(seam);
    // Windows' paths compare in any case: the drive letter as another tool may write it.
    expect(swapFor(swaps, win32.join(webSrcOnWindows.toLowerCase(), "server", "db", "client"), true)).toBe(seam);
  });

  it("fails when no swap names the module, rather than handing the checks no replacement", () => {
    expect(() => swapFor(swaps, win32.join(webSrcOnWindows, "server", "db", "types"), true)).toThrow("no swap names");
    // On a POSIX host a path's case is its own: another case is another module.
    expect(() => swapFor({ "/r/src/server/db/client": "/r/apps/desktop/src/platform/db-client.ts" }, "/r/src/server/db/Client", false)).toThrow("no swap names");
    expect(swapFor({ "/r/src/server/db/client": "/r/apps/desktop/src/platform/db-client.ts" }, "/r/src/server/db/client", false)).toBe("/r/apps/desktop/src/platform/db-client.ts");
  });
});

/** Every source file under a folder. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sourceFiles(file);
    return /\.(?:[cm]?[jt]sx?)$/.test(entry.name) ? [file] : [];
  });
}

/** The properties of import.meta the same in both flavors' builds. */
const MODE_FREE = new Set(["url", "glob", "hot", "dirname", "filename", "resolve"]);

describe("what a mode could change", () => {
  it("no module of the web's src/ or of apps/desktop/src reads import.meta.env, or import.meta whole", () => {
    const files = [...sourceFiles(webSrc), ...sourceFiles(join(desktop, "src"))];
    expect(files.length).toBeGreaterThan(1000);
    const reads = files.flatMap((file) => {
      const text = readFileSync(file, "utf8");
      if (!/import\s*\.\s*meta/.test(text)) return [];
      return importMetaReads(text)
        .filter((property) => !MODE_FREE.has(property))
        .map((property) => `${idPath(relative(desktop, file))}: import.meta ${property}`);
    });
    expect(reads).toEqual([]);
  });
});

/*
  What `tauri build` puts in the shell: the release flavor, as the release scan passed it. Its
  beforeBuildCommand is `pnpm build`: the release flavor's `vite build`, then the scan, whose failure
  fails the command (build/release-scan.test.ts: it exits 1) and with it tauri build. The scan reads
  the folder that build writes, and the shell embeds that folder. Each link is held here. One link
  changed (the scan dropped from the build script, another command run first, another folder
  embedded, or a platform's own configuration changing any of them on that platform alone) would
  let tauri build embed a folder no scan has passed, or the test flavor's, while every other test
  still passes (review R1, finding F2).
*/
describe("what tauri build embeds", () => {
  const tauriDir = join(desktop, "src-tauri");
  const shell = JSON.parse(readFileSync(join(tauriDir, "tauri.conf.json"), "utf8")) as { build: { frontendDist?: unknown; beforeBuildCommand?: unknown } };
  const scripts = (JSON.parse(readFileSync(join(desktop, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
  let release: UserConfig;
  beforeAll(async () => {
    release = (await loadConfig(configPath, desktop, RELEASE_BUILD)).loaded!.config;
  }, 60_000);

  it("runs `pnpm build` first, which is the release flavor's build and then the release scan", () => {
    expect(shell.build.beforeBuildCommand).toBe("pnpm build");
    // No --mode, so `vite build` builds the release flavor (the two flavors, above); no option on the scan, so it reads its default folder.
    expect(scripts.build).toBe("vite build && node scripts/release-scan.mjs");
  });

  it("embeds the one folder the release build writes and the scan reads, dist/, and never the test flavor's", () => {
    expect(shell.build.frontendDist).toBe("../dist");
    const embedded = idPath(resolve(tauriDir, String(shell.build.frontendDist)));
    expect(embedded).toBe(idPath(resolve(desktop, String(release.build?.outDir))));
    expect(idPath(defaultPaths(desktop).dist)).toBe(embedded);
    expect(embedded).not.toBe(idPath(defaultPaths(desktop).testDist));
  });

  it("and no platform's own configuration changes that: Tauri merges tauri.<platform>.conf.json over tauri.conf.json on its platform", () => {
    // tauri-utils' config::parse::read_from (JSON Merge Patch), for these names in JSON, JSON5 or TOML.
    const platformFiles = readdirSync(tauriDir).filter((name) => /^(?:tauri\.(?:macos|windows|linux|android|ios)\.conf\.json5?|Tauri\.(?:macos|windows|linux|android|ios)\.toml)$/i.test(name));
    // A JSON one may set what it likes but the build section; a JSON5 or TOML one cannot be read here, so it may not be there.
    const overriding = platformFiles.filter((name) => !/\.json$/i.test(name) || "build" in (JSON.parse(readFileSync(join(tauriDir, name), "utf8")) as object));
    expect(overriding).toEqual([]);
  });
});

/*
  What the test shell embeds (src-tauri/tauri.test.conf.json, merged over tauri.conf.json by
  scripts/build-shells.mjs): the test flavor, its hooks and its demo copy, for the native check's
  test mode alone. Its beforeBuildCommand builds the test flavor, and the folder it embeds is the one
  that build writes; neither is the release build's, so the release shell, built last from
  tauri.conf.json alone, still embeds dist/ (above). src-tauri/tests/config.rs holds the file to
  these five keys and its identifier to one of its own.
*/
describe("what tauri build embeds in the test shell", () => {
  const tauriDir = join(desktop, "src-tauri");
  const testShell = JSON.parse(readFileSync(join(tauriDir, "tauri.test.conf.json"), "utf8")) as { build: { frontendDist?: unknown; beforeBuildCommand?: unknown } };
  const scripts = (JSON.parse(readFileSync(join(desktop, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
  let testFlavor: UserConfig;
  beforeAll(async () => {
    testFlavor = (await loadConfig(configPath, desktop, TEST_BUILD)).loaded!.config;
  }, 60_000);

  it("runs `pnpm build:test` first, the test flavor's build", () => {
    expect(testShell.build.beforeBuildCommand).toBe("pnpm build:test");
    expect(scripts["build:test"]).toMatch(/(?:^|&& )vite build --mode desktop-test$/);
  });

  it("embeds the folder the test flavor's build writes, dist-test/, never the release build's", () => {
    expect(testShell.build.frontendDist).toBe("../dist-test");
    const embedded = idPath(resolve(tauriDir, String(testShell.build.frontendDist)));
    expect(embedded).toBe(idPath(resolve(desktop, String(testFlavor.build?.outDir))));
    expect(embedded).toBe(idPath(defaultPaths(desktop).testDist));
    expect(embedded).not.toBe(idPath(defaultPaths(desktop).dist));
  });

  it("is built by `pnpm shells`, which builds the release shell last", () => {
    expect(scripts.shells).toBe("node scripts/build-shells.mjs");
  });
});
