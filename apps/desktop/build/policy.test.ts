import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  CONNECT_SRC,
  connectSrcProblems,
  cspDirectives,
  directiveSources,
  extension,
  folderFiles,
  htmlElements,
  isHashedScript,
  normalizeScriptForCsp,
  parsePolicy,
  RELEASE_BUDGET,
  samePolicy,
  scriptHash,
  servedPolicy,
  withinBudget,
} from "./policy.mjs";

/*
  The policy the shell serves with the app's page (build/policy.mjs), worked out as Tauri 2 works it
  out. The hashes here are computed a second way, from texts whose line ends are written out by
  hand, so the normalisation and the hashing are each checked against something they did not make.
*/

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const root = mkdtempSync(join(tmpdir(), "desktop-policy-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** 'sha256-<standard base64>' of a text exactly as given. */
const hashOf = (text: string) => `'sha256-${createHash("sha256").update(Buffer.from(text, "utf8")).digest("base64")}'`;

/** A built folder: files by path, with forward slashes. */
function folder(name: string, files: Record<string, string | Buffer>): string {
  const dir = join(root, name);
  for (const [file, content] of Object.entries(files)) {
    const path = join(dir, ...file.split("/"));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  return dir;
}

describe("a script's bytes as Tauri hashes them", () => {
  it("turns CRLF and lone CR into LF, and leaves LF and every other byte alone", () => {
    expect(normalizeScriptForCsp(Buffer.from("a\r\nb\rc\nd\r\r\ne\r")).toString()).toBe("a\nb\nc\nd\n\ne\n");
    expect(normalizeScriptForCsp(Buffer.from([0x00, 0xff, 0x0d]))).toEqual(Buffer.from([0x00, 0xff, 0x0a]));
  });

  it("hashes a file's bytes and an inline script's text alike, after normalising", () => {
    expect(scriptHash(Buffer.from("x\r\ny\rz"))).toBe(hashOf("x\ny\nz"));
    expect(scriptHash("x\r\ny\rz")).toBe(hashOf("x\ny\nz"));
    expect(scriptHash("é")).toBe(hashOf("é"));
  });
});

describe("the page's script and style elements", () => {
  it("reads attributes in each quoting, inline text, and skips comments and other elements", () => {
    const html = [
      "<!doctype html><html><head>",
      "<!-- <script>not a script</script> <style>not a style</style> -->",
      `<script>one()</script>`,
      `<script type=module crossorigin src="/assets/index.js"></script>`,
      `<SCRIPT SRC='https://cdn.example/x.js'></SCRIPT >`,
      `<style media="x">a{}</style>`,
      `<div data-x="<script>">text</div>`,
      `<script>if (a < b) { "</scripts>" }</script\t>`,
      "</head></html>",
    ].join("\n");
    expect(htmlElements(html)).toEqual([
      { tag: "script", attributes: {}, text: "one()" },
      { tag: "script", attributes: { type: "module", crossorigin: "", src: "/assets/index.js" }, text: "" },
      { tag: "script", attributes: { src: "https://cdn.example/x.js" }, text: "" },
      { tag: "style", attributes: { media: "x" }, text: "a{}" },
      { tag: "script", attributes: {}, text: 'if (a < b) { "</scripts>" }' },
    ]);
  });
});

describe("the policy's directives", () => {
  it("as tauri.conf.json's object of strings and lists, or as one policy string, in their order", () => {
    expect([...cspDirectives({ "default-src": "'self'", "script-src": ["'self'", "'wasm-unsafe-eval'"] })]).toEqual([
      ["default-src", { inline: true, sources: ["'self'"], text: "'self'" }],
      ["script-src", { inline: false, sources: ["'self'", "'wasm-unsafe-eval'"], text: "'self' 'wasm-unsafe-eval'" }],
    ]);
    expect([...cspDirectives("default-src 'self'; img-src 'self' data:")].map(([name, directive]) => [name, directive.sources])).toEqual([
      ["default-src", ["'self'"]],
      ["img-src", ["'self'", "data:"]],
    ]);
  });

  it("refuses anything else", () => {
    expect(() => cspDirectives(null)).toThrow(/neither a policy string nor an object/);
    expect(() => cspDirectives({ "script-src": 1 })).toThrow(/script-src/);
  });
});

describe("file names and folders as Tauri reads them", () => {
  it("takes the extension after the last dot, none for a name that starts with its only dot, as written", () => {
    expect(extension("a.b.js")).toBe("js");
    expect(extension(".js")).toBeNull();
    expect(extension("README")).toBeNull();
    expect(isHashedScript("assets/x.js")).toBe(true);
    expect(isHashedScript("assets/x.mjs")).toBe(true);
    expect(isHashedScript("assets/x.JS")).toBe(false);
    expect(isHashedScript("assets/x.json")).toBe(false);
  });

  it("lists a folder's files at any depth, sorted, with forward slashes", () => {
    const dir = folder("listing", { "b.js": "", "a/z.css": "", "a/b/c.wasm": "" });
    expect(folderFiles(dir)).toEqual(["a/b/c.wasm", "a/z.css", "b.js"]);
  });
});

describe("the served policy", () => {
  // Scripts with CRLF and lone CR line ends, an .mjs, a nested file, files Tauri does not hash, and
  // an inline script with both line ends.
  const files = {
    "index.html": `<!doctype html><html><head><script>early()\r\nmore()\rlast()</script><script type="module" src="/assets/index.js"></script><link rel="stylesheet" href="/assets/index.css"></head><body></body></html>`,
    "assets/index.js": "first();\r\nsecond();\rthird();\n",
    "assets/worker.mjs": "self.onmessage = () => {};\r\n",
    "assets/nested/lazy.js": "export const lazy = 1;\n",
    "assets/index.css": "body{}\r\n",
    "assets/upper.JS": "not();",
    "assets/data.json": "{}",
  };
  const csp = { "default-src": "'self'", "script-src": "'self' 'wasm-unsafe-eval'", "style-src": ["'self'", "'unsafe-inline'"] };
  const dir = folder("served", files);
  const fileHashes = [hashOf("first();\nsecond();\nthird();\n"), hashOf("self.onmessage = () => {};\n"), hashOf("export const lazy = 1;\n")].sort();
  const inline = hashOf("early()\nmore()\nlast()");

  it("appends the sorted file hashes, then the page's inline scripts, to script-src", () => {
    const policy = servedPolicy(dir, csp);
    const scriptSrc = ["'self'", "'wasm-unsafe-eval'", ...fileHashes, inline];
    expect(policy.directives).toEqual({ "default-src": ["'self'"], "script-src": scriptSrc, "style-src": ["'self'", "'unsafe-inline'"] });
    expect(policy.header).toBe(`default-src 'self'; script-src ${scriptSrc.join(" ")}; style-src 'self' 'unsafe-inline'`);
    expect(policy.bytes).toBe(Buffer.byteLength(policy.header));
    expect(policy.scripts).toBe(3);
    expect(policy.inlineScripts).toBe(1);
    expect(policy.nonces).toEqual({ scripts: 0, styles: 0 });
  });

  it("adds 'self' to script-src as Tauri does: unless a list holds it, or a string holds it beside another source", () => {
    expect(servedPolicy(dir, { "script-src": ["'self'"] }).directives["script-src"]?.filter((s) => s === "'self'")).toHaveLength(1);
    expect(servedPolicy(dir, { "script-src": "'wasm-unsafe-eval'" }).directives["script-src"]?.slice(0, 2)).toEqual(["'wasm-unsafe-eval'", "'self'"]);
    // A string that is 'self' alone is not seen to hold it (CspDirectiveSources::contains), so Tauri adds it again.
    expect(servedPolicy(dir, { "script-src": "'self'" }).directives["script-src"]?.slice(0, 2)).toEqual(["'self'", "'self'"]);
    expect(servedPolicy(dir, { "default-src": "'self'" }).directives["script-src"]?.[0]).toBe("'self'");
  });

  it("counts the elements that would get a nonce of each request's own: a remote script and a style element", () => {
    const withNonces = folder("nonces", { "index.html": `<script src="http://cdn.example/a.js"></script><style>a{}</style><style></style>` });
    expect(servedPolicy(withNonces, csp).nonces).toEqual({ scripts: 1, styles: 2 });
  });

  it("is compared as sets of directives, whatever their order (Tauri writes them in a HashMap's)", () => {
    const { header } = servedPolicy(dir, csp);
    const shuffled = header.split("; ").reverse().map((part) => {
      const [name, ...sources] = part.split(" ");
      return [name, ...sources.reverse()].join(" ");
    });
    expect(samePolicy(shuffled.join("; "), header)).toBe(true);
    expect(samePolicy(header.replace(inline, hashOf("other")), header)).toBe(false);
    expect(parsePolicy("Script-Src a b;  img-src  c ;")).toEqual({ "img-src": ["c"], "script-src": ["a", "b"] });
  });
});

describe("the connect-src rule: the IPC sources are required, and nothing else but the app's own origin is allowed", () => {
  const committed = JSON.parse(readFileSync(join(desktop, "src-tauri", "tauri.conf.json"), "utf8")).app.security.csp;

  it("is ipc: and http://ipc.localhost, with 'self' allowed beside them", () => {
    expect(CONNECT_SRC).toEqual({ required: ["ipc:", "http://ipc.localhost"], allowed: ["'self'", "ipc:", "http://ipc.localhost"] });
  });

  it("holds for the policy the shell serves from tauri.conf.json as it stands", () => {
    const { header } = servedPolicy(folder("connect-committed", { "index.html": "<script>early()</script>" }), committed);
    expect(connectSrcProblems(header)).toEqual([]);
  });

  it("refuses a policy without connect-src, where default-src would rule", () => {
    expect(connectSrcProblems("default-src 'self'; script-src 'self'")).toEqual(["connect-src lacks ipc:", "connect-src lacks http://ipc.localhost"]);
    expect(connectSrcProblems("")).toEqual(["connect-src lacks ipc:", "connect-src lacks http://ipc.localhost"]);
  });

  it("refuses a connect-src of 'self' alone, or without one of the IPC sources", () => {
    expect(connectSrcProblems("default-src 'self'; connect-src 'self'")).toEqual(["connect-src lacks ipc:", "connect-src lacks http://ipc.localhost"]);
    expect(connectSrcProblems("connect-src 'self' ipc:")).toEqual(["connect-src lacks http://ipc.localhost"]);
    expect(connectSrcProblems("connect-src 'self' http://ipc.localhost")).toEqual(["connect-src lacks ipc:"]);
  });

  it("refuses any source beyond the allowed ones, an https form of the IPC host included", () => {
    expect(connectSrcProblems("connect-src 'self' ipc: http://ipc.localhost https://example.com")).toEqual(["connect-src holds https://example.com"]);
    expect(connectSrcProblems("connect-src ipc: http://ipc.localhost https://ipc.localhost *")).toEqual(["connect-src holds https://ipc.localhost", "connect-src holds *"]);
  });

  it("allows the IPC sources without 'self', in any order and spacing", () => {
    expect(connectSrcProblems("img-src 'self';  Connect-Src  http://ipc.localhost   ipc: ;")).toEqual([]);
  });

  it("reads the first connect-src only, as a browser does", () => {
    expect(directiveSources("connect-src 'self'; connect-src ipc: http://ipc.localhost", "connect-src")).toEqual(["'self'"]);
    expect(connectSrcProblems("connect-src 'self'; connect-src ipc: http://ipc.localhost")).toEqual(["connect-src lacks ipc:", "connect-src lacks http://ipc.localhost"]);
    expect(directiveSources("default-src 'self'", "connect-src")).toBeNull();
    expect(directiveSources("connect-src", "connect-src")).toEqual([]);
  });
});

describe("the release budget", () => {
  it("is 24 script files and 2,048 bytes", () => {
    expect(RELEASE_BUDGET).toEqual({ scripts: 24, policyBytes: 2048 });
    expect(withinBudget({ scripts: 24, bytes: 2048 })).toBe(true);
    expect(withinBudget({ scripts: 25, bytes: 100 })).toBe(false);
    expect(withinBudget({ scripts: 1, bytes: 2049 })).toBe(false);
  });

  it("fits the shell's own policy: 24 files and the page's two inline scripts (the early one, the frame's: 8s) come within 2,048 bytes, a 26th hash too", () => {
    const csp = JSON.parse(readFileSync(join(desktop, "src-tauri", "tauri.conf.json"), "utf8")).app.security.csp;
    const scripts = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`assets/chunk-${i}.js`, `chunk(${i});`]));
    const dir = folder("budget", { ...scripts, "index.html": "<script>early()</script><div id=\"app\"></div><script>frame()</script>" });
    const policy = servedPolicy(dir, csp);
    expect(policy.scripts).toBe(24);
    expect(policy.inlineScripts).toBe(2);
    // Each hash adds 54 bytes: a space and 'sha256-<44 characters>'.
    const bare = servedPolicy(folder("budget-bare", { "index.html": "" }), csp);
    expect(policy.bytes).toBe(bare.bytes + 26 * 54);
    expect(withinBudget(policy)).toBe(true);
  });
});
