import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfigFromFile, type HtmlTagDescriptor, type Logger, type Plugin, type PluginOption } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CAPTURE_IMAGE_ERRORS_SCRIPT } from "../../../src/components/ui/image-errors.ts";
import { EARLY_TAPS_SCRIPT } from "../../../src/components/early-taps.ts";
import { INPUT_KIND_SCRIPT } from "../../../src/components/ui/input-kind.ts";
import { idPath, isInside, realDir, realPath } from "./paths.ts";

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

/** The config file as `vite build` loads it, with what Vite logged while loading it. */
async function loadForBuild(file: string, root: string) {
  const { logger, logged } = capturingLogger();
  const loaded = await loadConfigFromFile({ command: "build", mode: "production" }, file, root, "info", logger);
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
  let build: Awaited<ReturnType<typeof loadForBuild>>;
  beforeAll(async () => {
    build = await loadForBuild(configPath, desktop);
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
    const { loaded, logged } = await loadForBuild(join(fixtures, "vite.config.ts"), fixtures);
    expect(loaded?.config.define).toEqual({ EARLY: JSON.stringify(CAPTURE_IMAGE_ERRORS_SCRIPT) });
    expect((loaded?.dependencies ?? []).map((file) => idPath(realPath(file) ?? file))).toContain(idPath(webModule));
    const warnings = logged.filter((entry) => entry.level === "warn").map((entry) => entry.message);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(NATIVE_CONFIG_WARNING);
    expect(warnings[0]).toContain("ESM syntax in a file loaded as CommonJS");
    expect(warnings[0]).toContain("image-errors.ts");
  }, 60_000);
});
