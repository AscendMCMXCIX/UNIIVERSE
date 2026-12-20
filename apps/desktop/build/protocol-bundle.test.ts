import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build, type Rolldown } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHANGE_LOG_RETENTION_DAYS, HIDDEN_COPY_MAX_DAYS, PROTOCOL_KEYS, SYNC_ERRORS } from "@/sync/protocol";
import { pageChunking } from "./chunks.ts";
import { idPath, realDir } from "./paths.ts";

/*
  What the desktop's pages take from the sync contract (src/sync/protocol.ts) through a web module
  that reads only its two numbers. The desktop bundles every page (src/router/routes.ts), and Admin
  Mode's audit page, the welcome page and the account settings bring src/server/auth/sessions.ts,
  which reads CHANGE_LOG_RETENTION_DAYS and HIDDEN_COPY_MAX_DAYS. The rest of the module, its frozen
  tables (SUPPORTED_PROTOCOLS, SYNC_ERRORS, PROTOCOL_KEYS), must stay out: the bundler drops a
  top-level statement that nothing reads only when it has no side effects, and a call has them
  unless it is marked pure, as protocol.ts marks each freeze. Built as the desktop's pages are:
  their groups and the source's order (build/chunks.ts), es2022, minified, and the web's `@/` alias.
*/

const desktop = realDir(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const webSrc = idPath(resolve(desktop, "../../src"));
const root = realDir(mkdtempSync(join(tmpdir(), "desktop-protocol-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
/** Where each fixture's page puts the numbers, on a global of its own. */
const READ = "__desktopProtocolFixture";

// The page: the two numbers, read from the module as sessions.ts reads them.
writeFileSync(
  join(root, "reads.ts"),
  [
    'import { CHANGE_LOG_RETENTION_DAYS, HIDDEN_COPY_MAX_DAYS } from "@/sync/protocol";',
    `(globalThis as Record<string, unknown>)["${READ}"] = [CHANGE_LOG_RETENTION_DAYS, HIDDEN_COPY_MAX_DAYS];`,
    "",
  ].join("\n"),
);
// Its control: the same numbers, written in the page itself.
writeFileSync(join(root, "writes.ts"), `(globalThis as Record<string, unknown>)["${READ}"] = ${JSON.stringify([CHANGE_LOG_RETENTION_DAYS, HIDDEN_COPY_MAX_DAYS])};\n`);

/** Long enough for Vite to build the fixture on a busy machine. */
const BUILDS = 60_000;

/** A fixture's page, built into its own folder as the desktop's pages are; its scripts. */
async function buildPage(entry: string): Promise<Rolldown.OutputChunk[]> {
  const result = await build({
    root,
    configFile: false,
    logLevel: "silent",
    publicDir: false,
    resolve: { alias: [{ find: /^@\//, replacement: `${webSrc}/` }] },
    build: {
      outDir: join(root, `dist-${entry}`),
      emptyOutDir: true,
      modulePreload: false,
      target: "es2022",
      rolldownOptions: { input: join(root, `${entry}.ts`), output: pageChunking({ webSrc, desktopSrc: idPath(root) }) },
    },
  });
  return (Array.isArray(result) ? result : [result]).flatMap((output) => ("output" in output ? output.output : [])).flatMap((file) => (file.type === "chunk" ? [file] : []));
}

/** Whether a script holds this text as a string literal, in any of the quotes a minifier may write it with. */
const holdsLiteral = (code: string, text: string) => ['"', "'", "`"].some((quote) => code.includes(`${quote}${text}${quote}`));

describe("a page that reads only the retention days from the sync contract", () => {
  let reads: Rolldown.OutputChunk[];
  let writes: Rolldown.OutputChunk[];
  /** Every script of the page that reads the module. */
  const code = () => reads.map((chunk) => chunk.code).join("\n");

  beforeAll(async () => {
    reads = await buildPage("reads");
    writes = await buildPage("writes");
  }, BUILDS);

  it("gets the two numbers", async () => {
    const entry = reads.find((chunk) => chunk.isEntry);
    expect(entry).toBeDefined();
    await import(/* @vite-ignore */ pathToFileURL(join(root, "dist-reads", entry!.fileName)).href);
    expect((globalThis as Record<string, unknown>)[READ]).toEqual([CHANGE_LOG_RETENTION_DAYS, HIDDEN_COPY_MAX_DAYS]);
  });

  it("gets none of the module's tables: no freeze, no refusal's code and no table's key column", () => {
    expect(code()).not.toContain("Object.freeze");
    for (const { code: error } of Object.values(SYNC_ERRORS)) expect(holdsLiteral(code(), error), error).toBe(false);
    for (const column of new Set(Object.values(PROTOCOL_KEYS).flat())) expect(holdsLiteral(code(), column), column).toBe(false);
  });

  it("gets nothing else of the module: its scripts are the control's, which writes the numbers itself", () => {
    expect(reads.map((chunk) => chunk.code)).toEqual(writes.map((chunk) => chunk.code));
  });
});
