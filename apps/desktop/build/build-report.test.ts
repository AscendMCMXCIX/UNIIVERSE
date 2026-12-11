import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildReport, keptTexts, moduleLabel, moduleNames, reportFiles, type PageReport, type WorkerReport } from "./build-report.ts";
import { idPath, realDir, type Realpaths } from "./paths.ts";
import { folderFiles } from "./policy.mjs";
import { folderMismatch, nameFindings } from "./release-scan.mjs";
import { scannedNames } from "./server-names.mjs";

/*
  The build report (build/build-report.ts) from a real build: a fixture page with a lazy module and
  a worker, each module naming the fixture's variables in the ways the web's code does (guidance
  text, a read through an env parameter, a constant that only shares a variable's name, a comment).
  The report must describe the folder the build wrote, file by file, so the release scan can trace
  every name in a file to its module.
*/

const root = realDir(mkdtempSync(join(tmpdir(), "desktop-report-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const dist = join(root, "dist");
const reports = join(root, "build-report");
const envExample = join(root, ".env.example");

function write(file: string, text: string) {
  mkdirSync(join(root, file, ".."), { recursive: true });
  writeFileSync(join(root, file), text);
}

write(".env.example", "FIXTURE_SECRET=\n# FIXTURE_TOKEN=\n");
write("index.html", `<!doctype html><html><head><script type="module" src="/src/main.ts"></script></head><body></body></html>`);
write(
  "src/main.ts",
  [
    'import { help } from "./help";',
    'import { readKey } from "./reads";',
    'import { forms } from "./forms";',
    "const FIXTURE_SECRET = Math.random();",
    "console.log(help, readKey((globalThis as { env?: Record<string, string> }).env ?? {}), FIXTURE_SECRET, forms);",
    'const worker = new Worker(new URL("./db.worker.ts", import.meta.url), { type: "module" });',
    "worker.postMessage(1);",
    'void import("./lazy").then((m) => console.log(m.lazy));',
    "",
  ].join("\n"),
);
write("src/help.ts", 'export const help = "Set FIXTURE_SECRET on the server"; // FIXTURE_TOKEN, in a comment\n');
write("src/reads.ts", 'export function readKey(env: Record<string, string | undefined>) {\n  const FIXTURE_TOKEN = env.FIXTURE_SECRET;\n  return FIXTURE_TOKEN ?? "none";\n}\n');
write("src/lazy.ts", "export const lazy = `line one\\nFIXTURE_TOKEN=x ${Math.random()}`;\n");
// Names beside a `$` or after an escape, which minified code keeps: the scan must count them in the file as the report does.
write("src/forms.ts", String.raw`export const forms = ["Bearer $FIXTURE_SECRET", /\bFIXTURE_TOKEN\b/, "tab:\tFIXTURE_SECRET", "nul:\0FIXTURE_TOKEN", /^FIXTURE_SECRET$/];` + "\n");
write("src/db.worker.ts", 'import { shared } from "./shared";\nself.onmessage = () => postMessage(shared);\n');
write("src/shared.ts", 'export const shared = { FIXTURE_TOKEN: "worker" };\n');

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");
/** Long enough for Vite to build the fixture on a busy machine. */
const BUILDS = 60_000;

async function buildFixture(extra: Record<string, string> = {}) {
  for (const [file, text] of Object.entries(extra)) write(file, text);
  const report = buildReport({ flavor: "release", dir: reports, root, envExample, swaps: { [`${idPath(root)}/src/swapped`]: `${idPath(root)}/src/replacement.ts` } });
  await build({
    root,
    configFile: false,
    logLevel: "silent",
    publicDir: false,
    plugins: [report.page],
    worker: { format: "es", plugins: () => [report.worker()] },
    build: { outDir: dist, emptyOutDir: true, minify: true },
  });
}

describe("the build report of a real build", () => {
  let page: PageReport;
  let worker: WorkerReport;
  beforeAll(async () => {
    await buildFixture();
    page = JSON.parse(readFileSync(reportFiles(reports, "release").page, "utf8"));
    worker = JSON.parse(readFileSync(reportFiles(reports, "release").worker, "utf8"));
  }, BUILDS);

  it("is written beside the build, labelled with its flavor and the names it counted", () => {
    expect(page).toMatchObject({ version: 1, kind: "page", flavor: "release", sourcemap: false, entries: ["index.html"], resourceIcons: [] });
    expect(page.names).toEqual(scannedNames(readFileSync(envExample, "utf8")));
    expect(page.swaps).toEqual({ "src/swapped": "src/replacement.ts" });
    expect(worker).toMatchObject({ version: 1, kind: "worker", flavor: "release", names: page.names });
  });

  it("describes every file the build wrote, with the hash of its bytes", () => {
    const files = folderFiles(dist);
    const listed = new Map([...page.chunks, ...page.assets].map((record) => [record.file, record.sha256]));
    expect([...listed.keys()].sort()).toEqual(files);
    for (const file of files) expect(listed.get(file), file).toBe(sha256(readFileSync(join(dist, file))));
    expect(folderMismatch(new Map(files.map((file) => [file, readFileSync(join(dist, file))])), page, worker, "the fixture")).toEqual([]);
  });

  it("holds every module of the graph, named from the root, with its imports and importers", () => {
    expect(page.modules["src/main.ts"]).toMatchObject({ importedIds: expect.arrayContaining(["src/help.ts", "src/reads.ts"]), dynamicallyImportedIds: ["src/lazy.ts"], isEntry: false });
    expect(page.modules["src/help.ts"]?.importers).toEqual(["src/main.ts"]);
    expect(page.modules["src/lazy.ts"]?.dynamicImporters).toEqual(["src/main.ts"]);
    expect(page.modules["index.html"]?.isEntry).toBe(true);
    expect(page.chunks.flatMap((chunk) => chunk.modules)).toEqual(expect.arrayContaining(["src/main.ts", "src/lazy.ts"]));
  });

  it("counts each name where the minified file can hold it: guidance, a property read, template text; not a comment or a constant's name", () => {
    const names = Object.assign({}, ...page.chunks.map((chunk) => chunk.names));
    expect(names).toEqual({ "src/help.ts": { FIXTURE_SECRET: 1 }, "src/reads.ts": { FIXTURE_SECRET: 1 }, "src/lazy.ts": { FIXTURE_TOKEN: 1 }, "src/forms.ts": { FIXTURE_SECRET: 3, FIXTURE_TOKEN: 2 } });
  });

  it("traces every name the minified files hold to its module, a name beside a `$` or after an escape among them: the scan's check (g) on the real build", () => {
    const files = new Map(folderFiles(dist).map((file) => [file, readFileSync(join(dist, file))]));
    const chunks = [...page.chunks, ...worker.builds.flatMap((build) => build.chunks)];
    const deferred = chunks.flatMap((chunk) => Object.entries(chunk.names)).map(([module, counts]) => ({ module, names: Object.keys(counts).sort(), phase: 10, resolution: "The fixture's modules, each listed." }));
    const { findings, notes } = nameFindings(files, { page, worker, deferred, strict: false, windows: false });
    expect(findings).toEqual([]);
    expect(notes).toEqual(["names: 5 modules hold server variable names; 5 DEFERRED entries (phase 10: 5)"]);
  });

  it("reports the worker's build: its entry, its chunk, its modules and names, and the page module that starts it", () => {
    expect(worker.builds).toHaveLength(1);
    const [build] = worker.builds;
    expect(build).toMatchObject({ entry: "src/db.worker.ts", referencedBy: ["src/main.ts"] });
    expect(folderFiles(dist)).toContain(build!.file);
    expect(build!.chunks.flatMap((chunk) => chunk.modules)).toEqual(expect.arrayContaining(["src/db.worker.ts", "src/shared.ts"]));
    expect(Object.assign({}, ...build!.chunks.map((chunk) => chunk.names))).toEqual({ "src/shared.ts": { FIXTURE_TOKEN: 1 } });
    expect(Object.keys(build!.modules)).toEqual(expect.arrayContaining(["src/db.worker.ts", "src/shared.ts"]));
    // The worker's chunk is also among the page's files, as Vite emits it.
    expect(page.assets.map((asset) => asset.file)).toContain(build!.file);
  });

  it("is deleted when a build starts, so a failed build leaves none", async () => {
    expect(existsSync(reportFiles(reports, "release").page)).toBe(true);
    await expect(buildFixture({ "src/help.ts": 'export const help = ;\n' })).rejects.toThrow();
    expect(existsSync(reportFiles(reports, "release").page)).toBe(false);
    expect(existsSync(reportFiles(reports, "release").worker)).toBe(false);
    write("src/help.ts", 'export const help = "Set FIXTURE_SECRET on the server"; // FIXTURE_TOKEN, in a comment\n');
  }, BUILDS);
});

describe("module names in the report", () => {
  const repo = "/work/repo";
  it("names a module from the repository's root, an installed package from its node_modules, a virtual module as virtual:", () => {
    expect(moduleLabel(`${repo}/src/app/page.tsx`, repo, false)).toBe("src/app/page.tsx");
    expect(moduleLabel(`${repo}/src/a.ts?worker&url`, repo, false)).toBe("src/a.ts?worker&url");
    expect(moduleLabel("/store/node_modules/.pnpm/pkg@1.0.0/node_modules/pkg/index.js", repo, false)).toBe("node_modules/.pnpm/pkg@1.0.0/node_modules/pkg/index.js");
    expect(moduleLabel("\0vite/preload-helper.js", repo, false)).toBe("virtual:vite/preload-helper.js");
    expect(moduleLabel("__vite-browser-external", repo, false)).toBe("__vite-browser-external");
    expect(moduleLabel("/elsewhere/file.ts", repo, false)).toBe("/elsewhere/file.ts");
  });

  it("names Windows ids by their real path, with forward slashes, whatever their separator or case", () => {
    const links: Record<string, string> = { "C:/link/a.ts": "C:\\Repo\\src\\a.ts" };
    const fs: Realpaths = {
      native: (file) => {
        const real = links[file.replaceAll("\\", "/")];
        if (!real) throw new Error(`ENOENT: ${file}`);
        return real;
      },
      js: (file) => file,
    };
    expect(moduleLabel("C:\\Repo\\Src\\b.ts", "c:/repo", true, fs)).toBe("Src/b.ts");
    expect(moduleLabel("C:\\link\\a.ts", "C:/Repo", true, fs)).toBe("src/a.ts");
    expect(moduleLabel("C:\\Repo\\Node_Modules\\pkg\\x.js", "C:/Repo", true, fs)).toBe("node_modules/pkg/x.js");
    expect(moduleLabel("D:\\other\\c.ts", "C:/Repo", true, fs)).toBe("D:/other/c.ts");
  });
});

describe("what a minified file keeps of a module's code", () => {
  it("keeps strings as they mean, template text, regular expressions and property names; drops comments and variables' names", () => {
    const code = [
      "const RIOT_PLATFORMS = [1]; // NAME_IN_COMMENT",
      "/* BLOCK_COMMENT */ const o = { KEY_NAME: 1, SHORTHAND, ['COMPUTED']: 2 };",
      "env.MEMBER_NAME; env?.OPTIONAL_NAME; env[name];",
      'const s = "a\\nESCAPED_NAME"; const t = `x ${y} TEMPLATE_NAME`; /REGEX_NAME/.test(z);',
      "class A { FIELD_NAME = 1; METHOD_NAME() {} #PRIVATE_NAME = 2; }",
      "function PARAM_HOLDER(PARAM_NAME) { return PARAM_NAME; }",
    ].join("\n");
    const texts = keptTexts(code)!;
    for (const kept of ["KEY_NAME", "SHORTHAND", "COMPUTED", "MEMBER_NAME", "OPTIONAL_NAME", "a\nESCAPED_NAME", " TEMPLATE_NAME", "REGEX_NAME", "FIELD_NAME", "METHOD_NAME", "PRIVATE_NAME"]) expect(texts, kept).toContain(kept);
    for (const dropped of ["RIOT_PLATFORMS", "NAME_IN_COMMENT", "BLOCK_COMMENT", "PARAM_HOLDER", "PARAM_NAME", "name", "y", "z", "o", "env"]) expect(texts, dropped).not.toContain(dropped);
  });

  it("counts names in what is kept, reading escapes; and every occurrence when the code does not parse", () => {
    const names = ["FIXTURE_SECRET", "FIXTURE_TOKEN"];
    expect(moduleNames('const FIXTURE_SECRET = env.FIXTURE_SECRET; const s = "x\\nFIXTURE_TOKEN"; // FIXTURE_TOKEN', names)).toEqual({ FIXTURE_SECRET: 1, FIXTURE_TOKEN: 1 });
    expect(keptTexts("const = ;")).toBeNull();
    expect(moduleNames("const = FIXTURE_SECRET; // FIXTURE_SECRET", names)).toEqual({ FIXTURE_SECRET: 2 });
  });

  it("counts a name beside a `$` or after an escape in what is kept: a string's $NAME, a regular expression's \\b and $, as the scan counts the file", () => {
    const names = ["FIXTURE_SECRET", "FIXTURE_TOKEN"];
    expect(moduleNames('const r = /\\bFIXTURE_SECRET\\b/; const s = "Bearer $FIXTURE_TOKEN"; const t = `$FIXTURE_TOKEN`;', names)).toEqual({ FIXTURE_SECRET: 1, FIXTURE_TOKEN: 2 });
    expect(moduleNames("const r = /^FIXTURE_SECRET$/;", names)).toEqual({ FIXTURE_SECRET: 1 });
  });

  it("does not parse code that holds no name as written, so a name written only with escapes is not counted (the scan then fails on the file)", () => {
    const names = ["FIXTURE_SECRET"];
    expect(moduleNames("const = ;", names)).toEqual({});
    expect(moduleNames('const s = "\\u0046IXTURE_SECRET";', names)).toEqual({});
  });
});
