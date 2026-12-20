import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { afterAll, describe, expect, it } from "vitest";
import type { ChunkRecord, ModuleRecord, PageReport, WorkerReport } from "./build-report.ts";
import { REPORT_VERSION, TESTING_DIR } from "./release-graph.mjs";
import { HOOK_MARKERS, isSecretCandidate, LOOPBACK_ORIGIN, parseEnvFile, readExceptions, refusedDataUrls, run, secretValues, TEST_MARKERS } from "./release-scan.mjs";
import { scannedNames } from "./server-names.mjs";

/*
  The release scan (build/release-scan.mjs) on fixture builds: a small dist/ with its build reports,
  exceptions, policy and environment, written for each test. Each check fires on a planted mutant,
  and what the scan prints never holds a planted value: only counts, file names, module paths and
  variable names. The command line is run once as a separate process, with a planted value in its
  environment.
*/

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const root = mkdtempSync(join(tmpdir(), "desktop-scan-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const ENV_EXAMPLE = ["# Fixture", "FIXTURE_SECRET=", "# FIXTURE_TOKEN=", "DATABASE_URL=", ""].join("\n");
const NAMES = scannedNames(ENV_EXAMPLE);

// Planted values, each looked for in the scan's output.
const RIOT_KEY = "RGAPI-0123abcd-4567-89ab-cdef-0123456789ab";
// The key block's markers are put together here, so no secret scanner takes this file for one.
const PEM_BODY = "plantedkeybodyforthefixtureonly0123456789";
const PEM = ["-----BEGIN RSA ", "PRIVATE KEY-----\n", PEM_BODY, "\n-----END RSA ", "PRIVATE KEY-----"].join("");
const POSTGRES = "postgres://owner:planted-password-41@db.example.test:5432/app";
const POSTGRES_PASSWORD = "planted-password-41";
const MINISIGN = "untrusted comment: rsign encrypted secret key\nRWRTY0IyplantedsecretkeybodyEXAMPLE";
const MINISIGN_BODY = "RWRTY0IyplantedsecretkeybodyEXAMPLE";
const ENV_VALUE = "planted-env-value-7f3a";
const DOTENV_VALUE = "planted-dotenv-value-91c2";

const ENTRY = "apps/desktop/index.html";
const MAIN = "apps/desktop/src/main.tsx";
const START = "apps/desktop/src/platform/start.ts";
const RELEASE_INPUTS = "apps/desktop/src/platform/start-inputs.ts";
const TEST_INPUTS = `${TESTING_DIR}start-inputs.ts`;
const ADMIN = "src/server/admin.ts";
const WORKER_ENTRY = "apps/desktop/src/platform/db.worker.ts";

interface Chunk {
  file: string;
  code: string;
  modules: string[];
  names?: ChunkRecord["names"];
}
interface Fixture {
  html: string;
  chunks: Chunk[];
  workerChunks: Chunk[];
  files: Record<string, string | Buffer>;
  deferred: unknown[];
  budget?: unknown;
  resourceIcons: string[];
  csp: unknown;
  envFile?: string;
  exceptionsText?: string;
  /** Changes to dist after the report is written, a file's new content or null to delete it: the report no longer describes dist. */
  afterReport?: Record<string, string | null>;
  /** Modules of the release page's graph, by their imports. */
  graph: Record<string, string[]>;
}

/** A small release build: the page's entry chunk, an admin chunk whose guidance names a variable (listed), a worker, and the other types. */
function base(): Fixture {
  return {
    html: `<!doctype html><html><head><script>early()</script><script type="module" crossorigin src="/assets/index-A1.js"></script><link rel="stylesheet" href="/assets/index-C3.css"></head><body><div id="app"></div></body></html>`,
    chunks: [
      { file: "assets/index-A1.js", code: `console.log("app");new Worker(new URL("/assets/db.worker-B2.js",import.meta.url));`, modules: [MAIN, START, RELEASE_INPUTS] },
      { file: "assets/admin-D4.js", code: `export const help="Set FIXTURE_SECRET on the server";`, modules: [ADMIN], names: { [ADMIN]: { FIXTURE_SECRET: 1 } } },
    ],
    workerChunks: [{ file: "assets/db.worker-B2.js", code: "self.onmessage=()=>{};", modules: [WORKER_ENTRY] }],
    files: {
      "assets/index-C3.css": "body{margin:0}",
      "assets/pglite-E5.wasm": Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
      "assets/pglite-F6.data": Buffer.from("\n local data for the fixture"),
      "assets/inter-G7.woff2": Buffer.from("wOF2 fixture font"),
    },
    deferred: [{ module: ADMIN, names: ["FIXTURE_SECRET"], phase: 10, resolution: "Phase 10 takes the guidance from the server." }],
    resourceIcons: [],
    csp: { "default-src": "'self'", "script-src": "'self' 'wasm-unsafe-eval'" },
    graph: { [ENTRY]: [MAIN], [MAIN]: [START, "src/app/page.tsx"], [START]: [RELEASE_INPUTS], [RELEASE_INPUTS]: [], "src/app/page.tsx": [ADMIN], [ADMIN]: [] },
  };
}

const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

function moduleRecords(graph: Record<string, string[]>): Record<string, ModuleRecord> {
  const records: Record<string, ModuleRecord> = {};
  for (const [label, imports] of Object.entries(graph)) records[label] = { importers: [], dynamicImporters: [], importedIds: imports, dynamicallyImportedIds: [], isEntry: label === ENTRY };
  for (const [label, record] of Object.entries(records)) for (const target of record.importedIds) records[target]?.importers.push(label);
  return records;
}

const chunkRecord = (chunk: Chunk): ChunkRecord => ({ file: chunk.file, sha256: sha256(chunk.code), isEntry: chunk.file.includes("index"), isDynamicEntry: false, modules: chunk.modules, names: chunk.names ?? {} });

/** A flavor's folder and reports, from a fixture. */
function writeFlavor(dir: string, reports: string, flavor: string, fixture: Fixture, swaps: Record<string, string>, sourcemap = false) {
  const files: Record<string, string | Buffer> = { "index.html": fixture.html, ...fixture.files };
  for (const chunk of [...fixture.chunks, ...fixture.workerChunks]) files[chunk.file] = sourcemap ? `${chunk.code}\n//# sourceMappingURL=${chunk.file.split("/").pop()}.map` : chunk.code;
  if (sourcemap) for (const chunk of fixture.chunks) files[`${chunk.file}.map`] = "{}";
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  const workerFiles = new Set(fixture.workerChunks.map((chunk) => chunk.file));
  const page: PageReport = {
    version: REPORT_VERSION,
    kind: "page",
    flavor,
    names: NAMES,
    swaps,
    sourcemap,
    entries: [ENTRY],
    chunks: fixture.chunks.map(chunkRecord),
    assets: [
      ...Object.entries({ "index.html": fixture.html, ...fixture.files }).map(([file, content]) => ({ file, sha256: sha256(content) })),
      ...fixture.workerChunks.filter((chunk) => workerFiles.has(chunk.file)).map((chunk) => ({ file: chunk.file, sha256: sha256(chunk.code) })),
    ],
    modules: moduleRecords(fixture.graph),
    resourceIcons: fixture.resourceIcons,
  };
  const worker: WorkerReport = {
    version: REPORT_VERSION,
    kind: "worker",
    flavor,
    names: NAMES,
    builds: [{ entry: WORKER_ENTRY, file: "assets/db.worker-B2.js", referencedBy: [MAIN], chunks: fixture.workerChunks.map(chunkRecord), modules: moduleRecords({ [WORKER_ENTRY]: [] }) }],
  };
  mkdirSync(reports, { recursive: true });
  writeFileSync(join(reports, `${flavor}.json`), JSON.stringify(page));
  writeFileSync(join(reports, `${flavor}-worker.json`), JSON.stringify(worker));
}

let fixtures = 0;
/** Writes a fixture and runs the scan on it, in this process, printing into a list. */
function scanFixture(fixture: Fixture, args: string[] = [], env: Record<string, string | undefined> = {}, options: { test?: Fixture; windows?: boolean } = {}) {
  const dir = join(root, `fixture-${++fixtures}`);
  const dist = join(dir, "dist");
  const reports = join(dir, "build-report");
  writeFlavor(dist, reports, "release", fixture, {});
  for (const [file, content] of Object.entries(fixture.afterReport ?? {})) {
    if (content === null) rmSync(join(dist, file));
    else writeFileSync(join(dist, file), content);
  }
  if (options.test) {
    const graph: Record<string, string[]> = { ...options.test.graph, [START]: [TEST_INPUTS], [TEST_INPUTS]: ["src/server/auth/demo-viewer.ts"], "src/server/auth/demo-viewer.ts": [] };
    delete graph[RELEASE_INPUTS];
    const test = { ...options.test, graph };
    writeFlavor(join(dir, "dist-test"), reports, "desktop-test", test, { "apps/desktop/src/platform/start-inputs": TEST_INPUTS }, true);
  }
  const exceptions = join(dir, "release-exceptions.json");
  writeFileSync(exceptions, fixture.exceptionsText ?? JSON.stringify({ deferred: fixture.deferred, ...(fixture.budget ? { budget: fixture.budget } : {}) }));
  const tauriConfig = join(dir, "tauri.conf.json");
  writeFileSync(tauriConfig, JSON.stringify({ app: { security: { csp: fixture.csp } } }));
  const envExample = join(dir, ".env.example");
  writeFileSync(envExample, ENV_EXAMPLE);
  if (fixture.envFile !== undefined) writeFileSync(join(dir, ".env"), fixture.envFile);
  const lines: string[] = [];
  const argv = ["--dist", dist, "--report", reports, "--exceptions", exceptions, "--tauri-config", tauriConfig, "--env-example", envExample, "--env-dir", dir, "--test-dist", join(dir, "dist-test"), ...args];
  const code = run({ argv, desktop, env, print: (line) => lines.push(line), windows: options.windows ?? false, cwd: dir });
  return { code, output: lines.join("\n"), dir };
}

/** What every scan's output must never hold. */
const PLANTED = [RIOT_KEY, PEM_BODY, POSTGRES_PASSWORD, MINISIGN_BODY, ENV_VALUE, DOTENV_VALUE, Buffer.from(MINISIGN).toString("base64").slice(0, 60)];

function expectFinding(result: ReturnType<typeof scanFixture>, rule: string, fragment: string | RegExp) {
  expect(result.code, result.output).toBe(1);
  const lines = result.output.split("\n").filter((line) => line.startsWith(`  (${rule}) `));
  expect(lines.some((line) => (typeof fragment === "string" ? line.includes(fragment) : fragment.test(line))), result.output).toBe(true);
  for (const value of PLANTED) expect(result.output).not.toContain(value);
}

/** The base fixture with one more page chunk. */
function withChunk(code: string, modules = ["src/app/page.tsx"], names?: ChunkRecord["names"], fixture = base()): Fixture {
  return { ...fixture, chunks: [...fixture.chunks, { file: "assets/page-H8.js", code, modules, names }] };
}

describe("the scan passes", () => {
  it("on a clean release build with its listed name, and says what it read", () => {
    const result = scanFixture(base());
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain("8 files, 3 scripts");
    expect(result.output).toContain("names: 1 module holds server variable names; 1 DEFERRED entry (phase 10: 1)");
    expect(result.output).toContain("within it");
    expect(result.output).toContain("release scan passed");
  });

  it("with a resource icon the report records, as resource-icons/<name>", () => {
    const fixture = base();
    const result = scanFixture({ ...fixture, resourceIcons: ["gold.png"], files: { ...fixture.files, "resource-icons/gold.png": Buffer.from([0x89, 0x50, 0x4e, 0x47]) } });
    expect(result.code, result.output).toBe(0);
  });
});

describe("(a) source maps", () => {
  it("fails on a .map file", () => {
    const fixture = base();
    expectFinding(scanFixture({ ...fixture, files: { ...fixture.files, "assets/index-A1.js.map": "{}" } }), "a", "assets/index-A1.js.map is a source map");
  });
  it("fails on a sourceMappingURL comment", () => {
    expectFinding(scanFixture(withChunk("a();\n//# sourceMappingURL=page-H8.js.map")), "a", "assets/page-H8.js names a source map (sourceMappingURL), 1 time");
  });
});

describe("(b) the demo image", () => {
  it("fails on a gzip header, in a file of any name", () => {
    const fixture = base();
    expectFinding(scanFixture({ ...fixture, files: { ...fixture.files, "assets/blob-X.data": Buffer.from([0x1f, 0x8b, 0x08, 0x00]) } }), "b", "assets/blob-X.data starts with a gzip header");
  });
  it("fails on a tar header", () => {
    const tar = Buffer.alloc(600);
    tar.write("ustar", 257, "latin1");
    const fixture = base();
    expectFinding(scanFixture({ ...fixture, files: { ...fixture.files, "assets/blob-Y.data": tar } }), "b", "assets/blob-Y.data has a tar header");
  });
  it("fails on the demo image's name and on an archive's extension", () => {
    const fixture = base();
    const result = scanFixture({ ...fixture, files: { ...fixture.files, "demo-db.tar.gz": "x", "assets/other.tgz": "x" } });
    expectFinding(result, "b", "demo-db.tar.gz is named as the demo image");
    expectFinding(result, "b", "assets/other.tgz is an archive");
  });
});

describe("(c) file types", () => {
  it("fails on a type the app does not serve, and on a .png that is not a recorded resource icon", () => {
    const fixture = base();
    const result = scanFixture({ ...fixture, resourceIcons: ["gold.png"], files: { ...fixture.files, "notes.txt": "x", "assets/logo.png": "x", "resource-icons/silver.png": "x", "assets/x.MJS": "y" } });
    for (const file of ["notes.txt", "assets/logo.png", "resource-icons/silver.png", "assets/x.MJS"]) expectFinding(result, "c", `${file} is not a type the app serves`);
  });

  // Vite inlines a file that a `new URL()` asks for with ?inline as a data: URL, whatever the inline
  // limit, with the type its extension gives: a .ts file is video/mp2t and a .tsx file
  // application/octet-stream (Vite 8.4's table has no tsx). The file's text is then base64 inside a
  // chunk, where the other checks cannot read it.
  it.each([
    ["video/mp2t", "an inlined .ts file"],
    ["application/octet-stream", "an inlined .tsx file"],
    ["text/javascript", "an inlined script"],
  ])("fails on a data: URL of %s in a chunk: %s", (type) => {
    const result = scanFixture(withChunk(`const u=new URL("data:${type};base64,ZXhwb3J0IGNvbnN0IHg9MTs=",import.meta.url).href;`));
    expectFinding(result, "c", `assets/page-H8.js holds 1 data: URL of a type that is not an image or a font (${type})`);
  });

  it("fails on such a data: URL in the page and in a style sheet, and on one with no type, which is text", () => {
    const fixture = base();
    const result = scanFixture({
      ...fixture,
      html: fixture.html.replace("</head>", `<link rel="prefetch" href="data:application/json;base64,e30="></head>`),
      files: { ...fixture.files, "assets/index-C3.css": "body{margin:0;background:url(data:,x)}" },
    });
    expectFinding(result, "c", "index.html holds 1 data: URL of a type that is not an image or a font (application/json)");
    expectFinding(result, "c", "assets/index-C3.css holds 1 data: URL of a type that is not an image or a font (text/plain)");
  });

  it("passes a data: URL of an image or a font type, in a chunk, the page or a style sheet", () => {
    const fixture = withChunk(`const u="data:image/png;base64,iVBORw0KGgo=";`);
    const result = scanFixture({
      ...fixture,
      html: fixture.html.replace("</head>", `<link rel="icon" href="data:image/x-icon;base64,AAABAA=="></head>`),
      files: { ...fixture.files, "assets/index-C3.css": `body{margin:0;background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E")}@font-face{src:url(data:font/woff2;base64,d09GMg==)}` },
    });
    expect(result.code, result.output).toBe(0);
  });

  it("finds the data: URLs a real build writes for source files a `new URL()` asks for with ?inline, inline limit 0, whose text no other check can read", async () => {
    const dir = join(root, "inline-build");
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "src/swapped.ts"), `export const where = "inlined-module-text";\n`);
    writeFileSync(join(dir, "src/action.tsx"), `export const action = () => "inlined-action-text";\n`);
    writeFileSync(join(dir, "src/main.ts"), `console.log(new URL("./swapped.ts?inline", import.meta.url).href, new URL("./action.tsx?inline", import.meta.url).href);\n`);
    const result = await build({ root: dir, configFile: false, logLevel: "silent", build: { write: false, outDir: join(dir, "dist"), assetsInlineLimit: 0, rolldownOptions: { input: join(dir, "src/main.ts") } } });
    const code = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : [])).flatMap((o) => (o.type === "chunk" ? [o.code] : [])).join("\n");
    const refused = refusedDataUrls(code);
    expect(refused.found, code).toBe(2);
    expect([...refused.types].sort()).toEqual(["application/octet-stream", "video/mp2t"]);
    expect(code).not.toContain("inlined-module-text");
    const decoded = [...code.matchAll(/data:[^;]+;base64,([A-Za-z0-9+/=]+)/g)].map((match) => Buffer.from(match[1]!, "base64").toString("utf8")).join("\n");
    expect(decoded).toContain("inlined-module-text");
    expect(decoded).toContain("inlined-action-text");
  });

  it("reads `data:` only where a data: URL is written: an object's data key, a template's text, a pattern or a sentence is none", () => {
    const result = scanFixture(withChunk("const a={data:n/r,b:1},t=`data:${e};base64,${s}`,p=/^data:image\\/(png|jpeg);base64,/,h=\"data: a, b\";"));
    expect(result.code, result.output).toBe(0);
  });
});

describe("(d) test hooks", () => {
  it.each(TEST_MARKERS)("fails on %s in a chunk", (marker) => {
    expectFinding(scanFixture(withChunk(`window["${marker}"]=1;`)), "d", `assets/page-H8.js holds the test mark ${marker}, 1 time`);
  });
  it("fails on a test migration's tag in the worker's chunk", () => {
    const fixture = base();
    expectFinding(scanFixture({ ...fixture, workerChunks: [{ file: "assets/db.worker-B2.js", code: `run("CREATE TABLE e2e_t (x int)")`, modules: [WORKER_ENTRY] }] }), "d", "assets/db.worker-B2.js holds the test mark e2e_");
  });
  it("fails on a test module in a chunk, even with no mark in its code", () => {
    expectFinding(scanFixture(withChunk("a();", [`${TESTING_DIR}fixtures.ts`])), "d", `assets/page-H8.js holds ${TESTING_DIR}fixtures.ts, a test module`);
    expectFinding(scanFixture(withChunk("a();", ["apps/desktop/src/platform/test-migrations.ts"])), "d", "test-migrations.ts, a test module");
  });
  it("fails on a test module in the worker's chunk: the test flavor's worker (7n) in the release build (K4)", () => {
    const testWorker = `${TESTING_DIR}db.worker.ts`;
    expectFinding(scanFixture({ ...base(), workerChunks: [{ file: "assets/db.worker-B2.js", code: "self.onmessage=()=>{};", modules: [testWorker] }] }), "d", `assets/db.worker-B2.js holds ${testWorker}, a test module`);
  });
  it("fails on a folded gate's name left in a hook's gate module, and on an exception for one", () => {
    const gate = "src/server/demo/test-hooks.ts";
    expectFinding(scanFixture(withChunk(`env.UNIIVERSE_DB_MODE==="memory"`, [gate], { [gate]: { UNIIVERSE_DB_MODE: 1 } })), "d", `${gate}, a test hook's gate, holds UNIIVERSE_DB_MODE`);
    const fixture = base();
    expectFinding(scanFixture({ ...fixture, deferred: [...fixture.deferred, { module: gate, names: ["UNIIVERSE_DB_MODE"], phase: 10, resolution: "Never allowed, whatever this says." }] }), "d", `lists ${gate}, a test hook's gate`);
  });
  it("fails on a folded gate's name in any module no entry lists", () => {
    expectFinding(scanFixture(withChunk(`env.UNIIVERSE_FAKE_RIOT_IDS==="1"`, ["src/server/other.ts"], { "src/server/other.ts": { UNIIVERSE_FAKE_RIOT_IDS: 1 } })), "g", "src/server/other.ts holds UNIIVERSE_FAKE_RIOT_IDS, and no DEFERRED entry lists the module");
  });
});

describe("(e) the page", () => {
  it("fails on a <style> element, which would get a nonce", () => {
    const fixture = base();
    const result = scanFixture({ ...fixture, html: fixture.html.replace("</head>", "<style>body{}</style></head>") });
    expectFinding(result, "e", "index.html has 1 <style> element");
    expectFinding(result, "i", "index.html would get nonces (0 scripts, 1 styles)");
  });
  it("fails on a remote script", () => {
    const fixture = base();
    expectFinding(scanFixture({ ...fixture, html: fixture.html.replace("</head>", `<script src="https://cdn.example/x.js"></script><script src="//cdn.example/y.js"></script></head>`) }), "e", "index.html loads 2 remote scripts");
  });
});

describe("(f) secret values", () => {
  it.each([
    ["a Riot key", `const k="${RIOT_KEY}";`],
    ["a PEM private key", `const k=\`${PEM}\`;`],
    ["a postgres URL with a password", `const u="${POSTGRES}";`],
    ["a minisign or rsign secret key", `const k=\`${MINISIGN}\`;`],
    ["a minisign or rsign secret key", `const k="${Buffer.from(MINISIGN).toString("base64")}";`],
  ])("fails on %s", (what, code) => {
    expectFinding(scanFixture(withChunk(code)), "f", `assets/page-H8.js holds 1 match for ${what}`);
  });
  it("fails on a variable's value from the environment, as written or as a string literal writes it", () => {
    const quoted = 'planted "quoted" value';
    expectFinding(scanFixture(withChunk(`const a="${ENV_VALUE}";`), [], { FIXTURE_SECRET: ENV_VALUE }), "f", "assets/page-H8.js holds the value of FIXTURE_SECRET (from the environment), 1 time");
    const escaped = scanFixture(withChunk(`const a=${JSON.stringify(quoted)};`), [], { FIXTURE_TOKEN: quoted });
    expectFinding(escaped, "f", "holds the value of FIXTURE_TOKEN (from the environment)");
    expect(escaped.output).not.toContain(quoted);
  });
  it("fails on a variable's value from the repository's .env", () => {
    expectFinding(scanFixture({ ...withChunk(`const a="${DOTENV_VALUE}";`), envFile: `# local\nexport DATABASE_URL="${DOTENV_VALUE}"\n` }), "f", "holds the value of DATABASE_URL (from .env), 1 time");
  });
  it("looks only for values that cannot occur by chance: 8 characters or more, not a number or a boolean", () => {
    const result = scanFixture(withChunk(`const a="short",b=12345678,c="false";`), [], { FIXTURE_SECRET: "short", FIXTURE_TOKEN: "12345678", DATABASE_URL: "false" });
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain("values: 0 variable values looked for");
  });
});

describe("(g) server variable names", () => {
  it("fails on a name in a module no DEFERRED entry lists", () => {
    expectFinding(scanFixture(withChunk(`const h="Set DATABASE_URL";`, ["src/app/page.tsx"], { "src/app/page.tsx": { DATABASE_URL: 1 } })), "g", "src/app/page.tsx holds DATABASE_URL, and no DEFERRED entry lists the module");
  });
  it("fails on a listed module that holds a name its entry does not list", () => {
    const fixture = base();
    const admin = { file: "assets/admin-D4.js", code: `export const help="Set FIXTURE_SECRET and DATABASE_URL";`, modules: [ADMIN], names: { [ADMIN]: { FIXTURE_SECRET: 1, DATABASE_URL: 1 } } };
    expectFinding(scanFixture({ ...fixture, chunks: [fixture.chunks[0]!, admin] }), "g", `${ADMIN} holds DATABASE_URL, which its DEFERRED entry does not list`);
  });
  it("fails on a stale entry: its module no longer holds the name, or is gone", () => {
    const fixture = base();
    const quiet = { file: "assets/admin-D4.js", code: `export const help="Ask the server";`, modules: [ADMIN] };
    expectFinding(scanFixture({ ...fixture, chunks: [fixture.chunks[0]!, quiet] }), "g", `the DEFERRED entry for ${ADMIN} is stale: no file of the release build holds a name from it`);
    const extra = { module: ADMIN, names: ["FIXTURE_SECRET", "FIXTURE_TOKEN"], phase: 10, resolution: "Phase 10 takes the guidance from the server." };
    expectFinding(scanFixture({ ...fixture, deferred: [extra] }), "g", `the DEFERRED entry for ${ADMIN} is stale: the release build no longer holds FIXTURE_TOKEN from it`);
    expectFinding(scanFixture({ ...fixture, deferred: [...fixture.deferred, { module: "src/gone.ts", names: ["DATABASE_URL"], phase: 8, resolution: "Phase 8 removes this module." }] }), "g", "the DEFERRED entry for src/gone.ts is stale");
  });
  it("fails on a file that holds more occurrences of a name than its modules account for", () => {
    const fixture = base();
    const admin = { file: "assets/admin-D4.js", code: `export const help="Set FIXTURE_SECRET";const x={FIXTURE_SECRET:1};`, modules: [ADMIN], names: { [ADMIN]: { FIXTURE_SECRET: 1 } } };
    expectFinding(scanFixture({ ...fixture, chunks: [fixture.chunks[0]!, admin] }), "g", "assets/admin-D4.js holds FIXTURE_SECRET 2 times, and its modules account for 1");
  });
  it("fails on a name the report counts in no module of its chunk, as when a module writes it only with escapes", () => {
    expectFinding(scanFixture(withChunk(`const h="Set DATABASE_URL";`, ["src/app/page.tsx"])), "g", "assets/page-H8.js holds DATABASE_URL 1 time, and its modules account for 0");
  });
  it("fails on a name beside a `$` or after an escape, in a module no entry lists: $NAME in a string, a regular expression's \\b and $, a kept escape", () => {
    // The report gives the module the count it gives these forms (build/server-names.mjs, countNames).
    for (const code of ['const h="Bearer $DATABASE_URL";', String.raw`const r=/\bDATABASE_URL\b/;`, "const r=/^DATABASE_URL$/;", String.raw`const h="Set these:\tDATABASE_URL=";`, String.raw`const h="x\nDATABASE_URL";`, String.raw`const h="\x01DATABASE_URL";`]) {
      expectFinding(scanFixture(withChunk(code, ["src/app/page.tsx"], { "src/app/page.tsx": { DATABASE_URL: 1 } })), "g", "src/app/page.tsx holds DATABASE_URL, and no DEFERRED entry lists the module");
    }
  });
  it("fails on such a name that the report counts in no module: a file never counts fewer than the report", () => {
    expectFinding(scanFixture(withChunk('const h="Bearer $DATABASE_URL";')), "g", "assets/page-H8.js holds DATABASE_URL 1 time, and its modules account for 0");
    expectFinding(scanFixture(withChunk(String.raw`const r=/\bDATABASE_URL\b/;`)), "g", "assets/page-H8.js holds DATABASE_URL 1 time, and its modules account for 0");
  });
  it("keeps a listed module's entry while its one occurrence is after an escape: the entry is not stale", () => {
    const fixture = base();
    const admin = { file: "assets/admin-D4.js", code: String.raw`export const help="Set these:\tFIXTURE_SECRET=";`, modules: [ADMIN], names: { [ADMIN]: { FIXTURE_SECRET: 1 } } };
    const result = scanFixture({ ...fixture, chunks: [fixture.chunks[0]!, admin] });
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain("names: 1 module holds server variable names; 1 DEFERRED entry (phase 10: 1)");
  });
  it("fails on a name in a file no module accounts for: the page, a style sheet", () => {
    const fixture = base();
    expectFinding(scanFixture({ ...fixture, files: { ...fixture.files, "assets/index-C3.css": "/* FIXTURE_TOKEN */body{}" } }), "g", "assets/index-C3.css holds FIXTURE_TOKEN, which no module accounts for");
  });
  it("needs no entry for a module whose name its minified file no longer holds", () => {
    const result = scanFixture(withChunk("const a=1;", ["src/domain/platforms.ts"], { "src/domain/platforms.ts": { DATABASE_URL: 1 } }));
    expect(result.code, result.output).toBe(0);
  });
  it("matches modules in any case on Windows", () => {
    const fixture = base();
    const result = scanFixture({ ...fixture, deferred: [{ module: "SRC/server/Admin.ts", names: ["FIXTURE_SECRET"], phase: 10, resolution: "Phase 10 takes the guidance from the server." }] }, [], {}, { windows: true });
    expect(result.code, result.output).toBe(0);
  });
});

describe("(h) the Riot client's markers", () => {
  it.each(["X-Riot-Token", ".api.riotgames.com"])("fail in a file, and in the exceptions: %s is never an exception", (marker) => {
    expectFinding(scanFixture(withChunk(`headers["${marker}"]=k;`)), "h", `assets/page-H8.js holds the Riot client's ${marker}, 1 time: never an exception`);
    const fixture = base();
    expectFinding(scanFixture({ ...fixture, deferred: [{ module: ADMIN, names: ["FIXTURE_SECRET"], phase: 10, resolution: `Phase 10; until then ${marker} is allowed here.` }] }), "h", `the exceptions name ${marker}`);
  });
});

describe("(i) the policy budget", () => {
  const overBudget = () => {
    const fixture = base();
    const extra = Array.from({ length: 22 }, (_, i) => ({ file: `assets/extra-${i}.js`, code: `extra(${i});`, modules: [`src/extra-${i}.ts`] }));
    return { ...fixture, chunks: [...fixture.chunks, ...extra] };
  };
  it("fails on an over-budget dist: 25 script files", () => {
    expectFinding(scanFixture(overBudget()), "i", /^ {2}\(i\) over the budget: 25 script files and 1 inline script, a policy of [0-9,]+ bytes \(budget: 24 files, 2,048 bytes\)$/);
  });
  it("fails on a policy over 2,048 bytes, with few files", () => {
    expectFinding(scanFixture({ ...base(), csp: { "default-src": "'self'", "img-src": `'self' ${"https://images.example ".repeat(100)}`.trim() } }), "i", "over the budget: 3 script files");
  });
  it("allows an over-budget dist while the allowance stands, says so, and fails it under --strict", () => {
    const allowance = { phase: 7, step: "release build step 6", resolution: "Step 6 groups the chunks within the budget." };
    const allowed = scanFixture({ ...overBudget(), budget: allowance });
    expect(allowed.code, allowed.output).toBe(0);
    expect(allowed.output).toContain("over it, allowed until release build step 6, phase 7");
    expectFinding(scanFixture({ ...overBudget(), budget: allowance }, ["--strict"]), "l", "the budget allowance (release build step 6, phase 7) fails under --strict");
  });
  it("fails, and goes on with the other checks, when tauri.conf.json gives no policy to work from", () => {
    const result = scanFixture({ ...withChunk(`const h="Set DATABASE_URL";`, ["src/app/page.tsx"], { "src/app/page.tsx": { DATABASE_URL: 1 } }), csp: undefined });
    expectFinding(result, "i", "the served policy cannot be worked out: app.security.csp is neither a policy string nor an object of directives");
    expectFinding(result, "g", "src/app/page.tsx holds DATABASE_URL, and no DEFERRED entry lists the module");
  });
  it("fails on a stale allowance: the dist is within the budget", () => {
    expectFinding(scanFixture({ ...base(), budget: { phase: 7, step: "release build step 6", resolution: "Step 6 groups the chunks within the budget." } }), "i", "the budget allowance (release build step 6) is stale");
  });
});

describe("(j) parity", () => {
  it("passes when the test flavor is the release flavor plus its test entries, its maps and their comments included", () => {
    const result = scanFixture(base(), ["--parity"], {}, { test: base() });
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain("the test flavor is the release flavor plus its test entries");
  });
  it("fails on a module only the test flavor holds that a shared module reaches, and on a missing test build", () => {
    const test = base();
    const result = scanFixture(base(), ["--parity"], {}, { test: { ...test, graph: { ...test.graph, [ADMIN]: ["src/server/auth/demo-viewer.ts"] } } });
    expectFinding(result, "j", `page:src/server/auth/demo-viewer.ts is only in the test flavor, yet reached without passing through ${TESTING_DIR}`);
    expectFinding(scanFixture(base(), ["--parity"]), "j", "no build report desktop-test.json");
  });
});

describe("(k) the shell binary", () => {
  it("fails on a key block, a key, a credentialed URL or a variable's value in the binary, and says whether it carries the loopback origin", () => {
    const dir = join(root, "binary");
    mkdirSync(dir, { recursive: true });
    const dirty = join(dir, "uniiverse");
    writeFileSync(dirty, Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00]), Buffer.from(`${PEM}\0${RIOT_KEY}\0${POSTGRES}\0${ENV_VALUE}\0${LOOPBACK_ORIGIN}\0`)]));
    const result = scanFixture(base(), ["--binary", dirty], { FIXTURE_SECRET: ENV_VALUE });
    for (const what of ["a PEM private key", "a Riot key", "a postgres URL with a password"]) expectFinding(result, "k", `uniiverse holds 1 match for ${what}`);
    expectFinding(result, "k", "uniiverse holds the value of FIXTURE_SECRET (from the environment), 1 time");
    expect(result.output).toContain(`uniiverse carries the loopback origin ${LOOPBACK_ORIGIN}`);
    const clean = join(dir, "uniiverse-clean.exe");
    writeFileSync(clean, Buffer.from("MZ clean shell https://uniiverse.example"));
    const passed = scanFixture(base(), ["--binary", clean], { FIXTURE_SECRET: ENV_VALUE });
    expect(passed.code, passed.output).toBe(0);
    expect(passed.output).toContain(`uniiverse-clean.exe does not carry the loopback origin ${LOOPBACK_ORIGIN}`);
  });
  it("fails on any name of the native check's clock hook: a release shell is built without the WebDriver configuration (kickoff answer 5.3)", () => {
    const dir = join(root, "binary-hook");
    mkdirSync(dir, { recursive: true });
    for (const marker of HOOK_MARKERS) {
      const shell = join(dir, "uniiverse.exe");
      writeFileSync(shell, Buffer.from(`MZ release shell\0${marker}\0https://uniiverse.example`));
      const result = scanFixture(base(), ["--binary", shell]);
      expectFinding(result, "k", `uniiverse.exe carries the native check's clock hook (${marker}): only a WebDriver build has it`);
    }
    // The names are the shell's own: its variable and its thread (src-tauri/src/clock_steps.rs).
    const hook = readFileSync(join(desktop, "src-tauri", "src", "clock_steps.rs"), "utf8");
    const constant = (name: string) => new RegExp(`pub const ${name}: &str = "([^"]+)";`).exec(hook)?.[1];
    expect(HOOK_MARKERS).toEqual([constant("CLOCK_VARIABLE"), constant("CLOCK_THREAD")]);
  });
});

describe("(l) --strict", () => {
  it("fails on any DEFERRED entry", () => {
    expectFinding(scanFixture(base(), ["--strict"]), "l", `DEFERRED: ${ADMIN} (phase 10) fails under --strict`);
  });
});

describe("the build report", () => {
  it("must describe dist exactly: a file changed, added or deleted after the build fails the scan", () => {
    expectFinding(scanFixture({ ...base(), afterReport: { "assets/index-A1.js": `console.log("changed");` } }), "report", "the build report does not describe the release build: 1 file changed (assets/index-A1.js)");
    expectFinding(scanFixture({ ...base(), afterReport: { "assets/late-Z9.js": "late();" } }), "report", "the build report does not describe the release build: 1 file it does not list (assets/late-Z9.js)");
    expectFinding(scanFixture({ ...base(), afterReport: { "assets/admin-D4.js": null } }), "report", "the build report does not describe the release build: 1 file missing (assets/admin-D4.js)");
  });
  it("must exist", () => {
    const result = scanFixture(base(), ["--report", join(root, "no-reports")]);
    expectFinding(result, "report", "no build report release.json: build the release flavor first (pnpm build)");
  });
});

describe("the exceptions file", () => {
  const read = (text: unknown) => readExceptions(JSON.stringify(text), NAMES, false).findings.map((finding) => finding.message);
  const entry = { module: ADMIN, names: ["FIXTURE_SECRET"], phase: 10, resolution: "Phase 10 takes the guidance from the server." };
  it("takes entries of exactly { module, names, phase, resolution }, owned by phase 7 to 14 or an owner's question", () => {
    expect(read({ deferred: [entry, { ...entry, module: "src/x.ts", phase: "Q3" }, { ...entry, module: "src/y.ts", phase: 14 }] })).toEqual([]);
    expect(read({ deferred: [{ ...entry, phase: 15 }] })).toEqual([expect.stringContaining("phase must be a phase from 7 to 14")]);
    expect(read({ deferred: [{ ...entry, phase: 6 }] })).toEqual([expect.stringContaining("phase must be")]);
    expect(read({ deferred: [{ ...entry, phase: "later" }] })).toEqual([expect.stringContaining("phase must be")]);
    expect(read({ deferred: [{ ...entry, extra: 1 }] })).toEqual([expect.stringContaining("not module, names, phase and resolution")]);
    expect(read({ deferred: [{ ...entry, names: ["NOT_SCANNED"] }] })).toEqual([expect.stringContaining("names must list server variable names")]);
    expect(read({ deferred: [{ ...entry, names: [] }] })).toEqual([expect.stringContaining("names must list")]);
    expect(read({ deferred: [{ ...entry, module: "/abs/src/x.ts" }] })).toEqual([expect.stringContaining("path from the repository's root")]);
    expect(read({ deferred: [{ ...entry, module: "src\\x.ts" }] })).toEqual([expect.stringContaining("path from the repository's root")]);
    expect(read({ deferred: [{ ...entry, resolution: "" }] })).toEqual([expect.stringContaining("resolution must say")]);
    expect(read({ deferred: [entry, entry] })).toEqual([expect.stringContaining("has another entry")]);
    expect(read({ deferred: [], other: 1 })).toEqual(['the exceptions file has an unknown key "other"']);
    expect(read({ deferred: [], budget: { phase: 7 } })).toEqual([expect.stringContaining("the budget allowance must be")]);
    expect(readExceptions("{", NAMES, false).findings.map((finding) => finding.message)).toEqual(["the exceptions file is not JSON"]);
  });
});

describe("the environment's values", () => {
  it("reads .env lines: export, quotes and trailing comments", () => {
    expect(parseEnvFile(`# comment\nexport A="one two"\nB='three'\nC=four # note\nD=\n  E = five\nnot a line`)).toEqual({ A: "one two", B: "three", C: "four", D: "", E: "five" });
  });
  it("looks for the scanned names' values from the environment, then .env and .env.local, each once", () => {
    const dir = join(root, "values");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, ".env"), `FIXTURE_TOKEN=${DOTENV_VALUE}\nOTHER_NAME=not-a-scanned-name-value\nFIXTURE_SECRET=${ENV_VALUE}\n`);
    writeFileSync(join(dir, ".env.local"), `DATABASE_URL=${POSTGRES}\n`);
    const values = secretValues(NAMES, { FIXTURE_SECRET: ENV_VALUE, PATH: "/usr/bin:/bin:/elsewhere" }, dir);
    expect(values.map(({ name, from }) => `${name} (${from})`)).toEqual(["FIXTURE_SECRET (the environment)", "FIXTURE_TOKEN (.env)", "DATABASE_URL (.env.local)"]);
    expect(isSecretCandidate("1234567.5")).toBe(false);
    expect(isSecretCandidate("TRUE")).toBe(false);
    expect(isSecretCandidate("a-real-secret")).toBe(true);
  });
});

describe("the command line", () => {
  it("refuses unknown options and options without their path", () => {
    expect(scanFixture(base(), ["--fast"]).code).toBe(2);
    expect(scanFixture(base(), ["--binary"]).code).toBe(2);
  });

  it("run as its own process, prints no value it finds, and exits 1", () => {
    const fixture = withChunk(`const a="${ENV_VALUE}",b="${RIOT_KEY}",c=\`${PEM}\`,d="${POSTGRES}",e=\`${MINISIGN}\`;`);
    const prepared = scanFixture(fixture);
    expect(prepared.code).toBe(1);
    const dir = prepared.dir;
    const args = ["--dist", join(dir, "dist"), "--report", join(dir, "build-report"), "--exceptions", join(dir, "release-exceptions.json"), "--tauri-config", join(dir, "tauri.conf.json"), "--env-example", join(dir, ".env.example"), "--env-dir", dir];
    const child = spawnSync(process.execPath, [join(desktop, "scripts", "release-scan.mjs"), ...args], { encoding: "utf8", env: { ...process.env, FIXTURE_SECRET: ENV_VALUE } });
    expect(child.status, child.stdout + child.stderr).toBe(1);
    expect(child.stdout).toContain("(f) assets/page-H8.js holds the value of FIXTURE_SECRET (from the environment), 1 time");
    expect(child.stdout).toContain("(f) assets/page-H8.js holds 1 match for a Riot key");
    for (const value of PLANTED) {
      expect(child.stdout).not.toContain(value);
      expect(child.stderr).not.toContain(value);
    }
  });
});
