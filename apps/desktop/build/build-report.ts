import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseSync, type Plugin, type Rolldown } from "vite";
import { idPath, isAbsoluteId, isInside, pathKey, realPath, WINDOWS, type Realpaths } from "./paths.ts";
import { countNames, scannedNames } from "./server-names.mjs";

/*
  The build report: what a build put in its folder, written next to it (build-report/, never inside
  a folder the shell embeds), for the release scan (scripts/release-scan.mjs) and the parity check
  between the two flavors.

    - build-report/<flavor>.json, from the page's build: each chunk's file, its hash and its modules;
      every module of the build's graph with its importers, dynamic importers and imports
      (this.getModuleInfo), tree-shaken ones too; the other files the build emitted, with their
      hashes; and how often each server variable name occurs in each module's rendered code
      (RenderedModule.code), where the minified file can still hold it: in a string, a template, a
      regular expression or a property's name, not in a comment or a variable's name, which
      minification removes or renames (keptTexts). The scan holds every name it finds in a file to
      these counts, so a name is always traced to the module it comes from: both count a name the
      same way (server-names.mjs, countNames), after an escape or beside a `$` too.
    - build-report/<flavor>-worker.json, from each worker's build (Vite builds a worker with
      worker.plugins alone, during the page's build): the same for each worker, and which of the
      page's modules start it. A worker's entry is named in the page's code by its file, so the
      modules whose rendered code holds that file name are the ones that start it.

  Modules are named by their paths from the repository's root, with forward slashes (src/…,
  apps/desktop/src/…); an installed package's module from its node_modules; a virtual module as
  virtual:<id>. So the reports read the same on every host, and the scan's exceptions name modules
  as the repository does.

  Both reports are deleted when a build starts, so a failed build leaves none to be mistaken for
  its own. A report is written in generateBundle, after every other step's (order "post"), when
  each chunk's code is what the build writes: the release flavor's files hash to the report's
  hashes (the scan checks it). The test flavor's source maps add their comment to each file only
  as it is written.
*/

/** The plugins' name, in the page's build and in each worker's. */
export const BUILD_REPORT = "uniiverse:build-report";
/** The reports' format. The scan refuses a report of another. */
export const REPORT_VERSION = 1;

/** A module of a build's graph, its neighbours named as modules are (moduleLabel). */
export interface ModuleRecord {
  importers: string[];
  dynamicImporters: string[];
  importedIds: string[];
  dynamicallyImportedIds: string[];
  isEntry: boolean;
}

/** A chunk: its file in the build's folder, the SHA-256 of its code, its modules, and the server variable names in each module's rendered code. */
export interface ChunkRecord {
  file: string;
  sha256: string;
  isEntry: boolean;
  isDynamicEntry: boolean;
  modules: string[];
  /** Module → name → how often the name occurs in the module's rendered code; only modules that hold one. */
  names: Record<string, Record<string, number>>;
}

/** Another file the build emitted: its path in the folder, and the SHA-256 of its bytes. */
export interface FileRecord {
  file: string;
  sha256: string;
}

/** build-report/<flavor>.json. */
export interface PageReport {
  version: typeof REPORT_VERSION;
  kind: "page";
  flavor: string;
  /** The names counted (server-names.mjs, scannedNames), sorted. */
  names: string[];
  /** The swaps the build applied, original (without extension) → replacement, as modules are named. */
  swaps: Record<string, string>;
  /** How the build wrote source maps (Rolldown's output.sourcemap). */
  sourcemap: boolean | string;
  entries: string[];
  chunks: ChunkRecord[];
  /** Every other file of the bundle, worker chunks among them (Vite emits them as the page's assets). */
  assets: FileRecord[];
  modules: Record<string, ModuleRecord>;
  /** The files the resource-icons step emits as resource-icons/<name>, by name (BuildReportApi). */
  resourceIcons: string[];
}

/** One worker's build. */
export interface WorkerBuildRecord {
  entry: string;
  /** The worker entry chunk's file, which the page names. */
  file: string;
  /** The page's modules whose rendered code names that file: those that start the worker. */
  referencedBy: string[];
  chunks: ChunkRecord[];
  modules: Record<string, ModuleRecord>;
}

/** build-report/<flavor>-worker.json. */
export interface WorkerReport {
  version: typeof REPORT_VERSION;
  kind: "worker";
  flavor: string;
  names: string[];
  builds: WorkerBuildRecord[];
}

/** What the page's plugin offers other steps, found by its name: the flavor, and the resource icons' record (the resource-icons step adds each file it emits). */
export interface BuildReportApi {
  kind: "page" | "worker";
  flavor: string;
  resourceIcons: Set<string>;
}

export interface BuildReportOptions {
  /** The flavor's label: "release", or the test flavor's mode. */
  flavor: string;
  /** Where the reports go: outside every folder a build writes into. */
  dir: string;
  /** The repository's root, which modules are named from. */
  root: string;
  /** .env.example, whose names (with the scan's others) are counted. */
  envExample: string;
  /** The swaps the page's build applies (vite.config.ts), recorded with the report. */
  swaps: Readonly<Record<string, string>>;
  /** Windows' path rules; the host's by default. The tests pass it. */
  windows?: boolean;
  /** How real paths are found; the host's by default. The tests pass it. */
  fs?: Realpaths;
}

const NODE_MODULES = "/node_modules/";

/**
 * How the reports name a module: virtual:<id> for a virtual module (\0…); a bare id as it is; else
 * its real path, from its first node_modules as node_modules/…, or from the repository's root, or
 * whole. A query stays on the end.
 */
export function moduleLabel(id: string, root: string, windows = WINDOWS, fs?: Realpaths): string {
  if (id.startsWith("\0")) return `virtual:${id.slice(1)}`;
  const query = id.indexOf("?");
  const file = query < 0 ? id : id.slice(0, query);
  const suffix = query < 0 ? "" : id.slice(query);
  if (!isAbsoluteId(idPath(file, windows), windows)) return id;
  const real = idPath((fs ? realPath(file, fs) : realPath(file)) ?? file, windows);
  const at = (windows ? real.toLowerCase() : real).indexOf(NODE_MODULES);
  if (at >= 0) return `node_modules/${real.slice(at + NODE_MODULES.length)}${suffix}`;
  const top = pathKey(root, windows);
  if (isInside(real, root, windows)) return `${real.slice(top.length + (top.endsWith("/") ? 0 : 1))}${suffix}`;
  return `${real}${suffix}`;
}

/** Where a name can stand in code and come through minification as written: a property's name, not a variable's. */
const KEPT_KEYS: Readonly<Record<string, string>> = {
  MemberExpression: "property",
  Property: "key",
  PropertyDefinition: "key",
  MethodDefinition: "key",
  AccessorProperty: "key",
};

/**
 * The texts of a module's code that its chunk's minified file still holds as written: string
 * values (as the code means them, escapes read), template text, regular expressions (as written:
 * countNames reads a name after an escape, as in /\bNAME/), and the names of properties
 * (`env.NAME`, `{ NAME }`, `{ NAME: … }`, a class member). Not comments, and not the
 * names of variables, functions and parameters, which the minifier renames. Except in the file the
 * start loads, which holds PGlite: its direct eval stops the minifier renaming that file's
 * top-level names, so a module there whose top-level name is a server variable's is not counted,
 * and the scan fails on it (why src/domain/riot-platforms.ts's list is RIOT_PLATFORM_LIST, not
 * RIOT_PLATFORMS). Null when the code does not parse.
 */
export function keptTexts(code: string): string[] | null {
  const parsed = parseSync("module.js", code, { sourceType: "module", lang: "js" });
  if (parsed.errors.length) return null;
  const texts: string[] = [];
  const visit = (node: unknown, parent: Record<string, unknown> | null, key: string | null): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child, parent, key);
      return;
    }
    const record = node as Record<string, unknown>;
    switch (record.type) {
      case "Literal": {
        const regex = record.regex as { pattern?: string } | undefined;
        if (typeof record.value === "string") texts.push(record.value);
        else if (regex?.pattern) texts.push(regex.pattern);
        break;
      }
      case "TemplateElement": {
        const value = record.value as { cooked?: string | null; raw: string };
        texts.push(value.cooked ?? value.raw);
        break;
      }
      case "JSXText":
        texts.push(String(record.value));
        break;
      case "Identifier":
      case "PrivateIdentifier":
      case "JSXIdentifier":
        if (record.type === "JSXIdentifier" || (parent && KEPT_KEYS[String(parent.type)] === key && !parent.computed)) texts.push(String(record.name));
        break;
    }
    for (const [childKey, child] of Object.entries(record)) if (child && typeof child === "object") visit(child, record, childKey);
  };
  visit(parsed.program, null, null);
  return texts;
}

/**
 * How often each name occurs in a module's rendered code as its minified chunk can hold it
 * (keptTexts); every occurrence in the code when it does not parse. Code that holds none of the
 * names as written is not parsed (most modules): a name written only with escapes ("\u0044…") is
 * then not counted, and the scan, finding an occurrence no module accounts for, fails.
 */
export function moduleNames(code: string, names: readonly string[]): Record<string, number> {
  if (!names.some((name) => code.includes(name))) return {};
  const texts = keptTexts(code);
  if (texts === null) return countNames(code, names);
  const counts: Record<string, number> = {};
  for (const text of texts) for (const [name, count] of Object.entries(countNames(text, names))) counts[name] = (counts[name] ?? 0) + count;
  return counts;
}

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const sorted = (labels: Iterable<string>) => [...new Set(labels)].sort();

/** Report file names: build-report/<flavor>.json and <flavor>-worker.json. */
export function reportFiles(dir: string, flavor: string): { page: string; worker: string } {
  return { page: join(dir, `${flavor}.json`), worker: join(dir, `${flavor}-worker.json`) };
}

/**
 * The step: `page` goes in plugins, and `worker()` in worker.plugins (Vite calls it for each
 * worker's build), in both flavors. Both apply to builds only.
 */
export function buildReport(options: BuildReportOptions): { page: Plugin<BuildReportApi>; worker: () => Plugin<BuildReportApi> } {
  const windows = options.windows ?? WINDOWS;
  const files = reportFiles(options.dir, options.flavor);
  const label = (id: string) => moduleLabel(id, options.root, windows, options.fs);
  const resourceIcons = new Set<string>();
  /** The workers built during the page's build, in the order they finished. */
  const workers: WorkerBuildRecord[] = [];
  let names: string[] | null = null;
  const counted = () => (names ??= scannedNames(readFileSync(options.envExample, "utf8")));

  /** Every module of the graph this context built, with its neighbours. */
  function graph(context: Rolldown.PluginContext): Record<string, ModuleRecord> {
    const modules: Record<string, ModuleRecord> = {};
    for (const id of [...context.getModuleIds()].sort()) {
      const info = context.getModuleInfo(id);
      if (!info) continue;
      modules[label(id)] = {
        importers: sorted(info.importers.map(label)),
        dynamicImporters: sorted(info.dynamicImporters.map(label)),
        importedIds: sorted(info.importedIds.map(label)),
        dynamicallyImportedIds: sorted(info.dynamicallyImportedIds.map(label)),
        isEntry: info.isEntry,
      };
    }
    return Object.fromEntries(Object.entries(modules).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  }

  function chunkRecord(chunk: Rolldown.OutputChunk): ChunkRecord {
    const found: ChunkRecord["names"] = {};
    for (const [id, module] of Object.entries(chunk.modules)) {
      const counts = module.code ? moduleNames(module.code, counted()) : {};
      if (Object.keys(counts).length) found[label(id)] = counts;
    }
    return {
      file: chunk.fileName,
      sha256: sha256(chunk.code),
      isEntry: chunk.isEntry,
      isDynamicEntry: chunk.isDynamicEntry,
      modules: chunk.moduleIds.map(label),
      names: found,
    };
  }

  const chunksOf = (bundle: Rolldown.OutputBundle) =>
    Object.values(bundle)
      .flatMap((output) => (output.type === "chunk" ? [output] : []))
      .sort((a, b) => (a.fileName < b.fileName ? -1 : 1));

  function write(file: string, report: PageReport | WorkerReport) {
    mkdirSync(options.dir, { recursive: true });
    writeFileSync(file, `${JSON.stringify(report, null, 1)}\n`);
  }

  const page: Plugin<BuildReportApi> = {
    name: BUILD_REPORT,
    apply: "build",
    api: { kind: "page", flavor: options.flavor, resourceIcons },
    buildStart() {
      rmSync(files.page, { force: true });
      rmSync(files.worker, { force: true });
      workers.length = 0;
      resourceIcons.clear();
      names = null;
      counted();
    },
    generateBundle: {
      order: "post",
      handler(outputOptions, bundle) {
        const chunks = chunksOf(bundle);
        const modules = graph(this);
        const records = chunks.map(chunkRecord);
        // A worker is started by the page's modules whose rendered code names its entry's file.
        for (const worker of workers) {
          const base = worker.file.split("/").pop()!;
          worker.referencedBy = sorted(chunks.flatMap((chunk) => Object.entries(chunk.modules).flatMap(([id, module]) => (module.code?.includes(base) ? [label(id)] : []))));
        }
        const report: PageReport = {
          version: REPORT_VERSION,
          kind: "page",
          flavor: options.flavor,
          names: counted(),
          swaps: Object.fromEntries(Object.entries(options.swaps).map(([original, replacement]) => [label(original), label(replacement)])),
          sourcemap: outputOptions.sourcemap ?? false,
          entries: Object.entries(modules).flatMap(([module, record]) => (record.isEntry ? [module] : [])),
          chunks: records,
          assets: Object.values(bundle)
            .flatMap((output) => (output.type === "asset" ? [{ file: output.fileName, sha256: sha256(output.source) }] : []))
            .sort((a, b) => (a.file < b.file ? -1 : 1)),
          modules,
          resourceIcons: sorted(resourceIcons),
        };
        write(files.page, report);
        write(files.worker, { version: REPORT_VERSION, kind: "worker", flavor: options.flavor, names: counted(), builds: [...workers] });
      },
    },
  };

  const worker = (): Plugin<BuildReportApi> => ({
    name: BUILD_REPORT,
    apply: "build",
    api: { kind: "worker", flavor: options.flavor, resourceIcons },
    generateBundle: {
      order: "post",
      handler(_outputOptions, bundle) {
        const chunks = chunksOf(bundle);
        const entry = chunks.find((chunk) => chunk.isEntry && chunk.facadeModuleId);
        if (!entry?.facadeModuleId) return this.error("a worker's build has no entry chunk: the build report cannot name the worker");
        workers.push({ entry: label(entry.facadeModuleId), file: entry.fileName, referencedBy: [], chunks: chunks.map(chunkRecord), modules: graph(this) });
      },
    },
  });

  return { page, worker };
}
