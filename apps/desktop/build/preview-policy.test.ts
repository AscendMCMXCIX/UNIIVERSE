import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { preview, type PreviewServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { realDir } from "./paths.ts";
import { scriptHash, servedPolicy } from "./policy.mjs";
import { committedPolicy, isHtml, POLICY_HEADER, policyOnHtml, previewPolicy, REFUSED_POLICY } from "./preview-policy.ts";

/*
  vite preview's policy (build/preview-policy.ts): the shell's policy for the folder being served, on
  HTML responses alone, never on a script, a style, a font or wasm; worked out from the folder and
  from tauri.conf.json as they stand at each response; and a page refused, closed, when it cannot be.
  The servers here listen on a port the system picks, on the loopback address.
*/

describe("which responses are HTML", () => {
  it("text/html, with any parameters and in any case", () => {
    for (const value of ["text/html", "text/html; charset=utf-8", " Text/HTML ;charset=UTF-8", ["text/html"]]) expect(isHtml(value), String(value)).toBe(true);
  });

  it("not a script, a style, wasm, a font, XHTML, plain text, or no type at all", () => {
    for (const value of ["text/javascript", "application/javascript", "text/css", "application/wasm", "font/woff2", "application/xhtml+xml", "text/plain", "text/htmlx", undefined, 42, []]) {
      expect(isHtml(value), String(value)).toBe(false);
    }
  });
});

const root = realDir(mkdtempSync(join(tmpdir(), "desktop-preview-policy-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const dist = join(root, "dist");
const tauriConfig = join(root, "tauri.conf.json");

function write(file: string, content: string | Buffer) {
  mkdirSync(join(root, file, ".."), { recursive: true });
  writeFileSync(join(root, file), content);
}

const CSP = { "default-src": "'self'", "script-src": "'self' 'wasm-unsafe-eval'", "img-src": "'self' data:", "worker-src": "'self' blob:" };
const writeConfig = (csp: unknown) => write("tauri.conf.json", JSON.stringify({ app: { security: csp === undefined ? {} : { csp } } }));
const INLINE = "window.__early = 1;";

write("dist/index.html", `<!doctype html><html><head><script>${INLINE}</script><script type="module" crossorigin src="/assets/app-1.js"></script><link rel="stylesheet" href="/assets/style-4.css"></head><body><div id="app"></div></body></html>`);
write("dist/assets/app-1.js", 'import "./shared-2.js";\r\nconsole.log("app");\r\n');
write("dist/assets/shared-2.js", 'export const shared = "shared";\r');
write("dist/assets/db.worker-3.mjs", "self.onmessage = () => postMessage(1);\n");
write("dist/assets/style-4.css", "body { color: white; }\n");
write("dist/assets/pglite-5.wasm", Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]));
write("dist/assets/inter-6.woff2", Buffer.from("wOF2fixture"));
writeConfig(CSP);

describe("the policy on a response, however its head is written", () => {
  let server: Server;
  let base: string;
  const errors: unknown[] = [];
  let failing = false;
  const policy = () => {
    if (failing) throw new Error("no policy");
    return "default-src 'self'";
  };
  /** Each way a response's head can be written, by path. */
  const handlers: Record<string, (res: ServerResponse) => void> = {
    "/object": (res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end("<p>"),
    "/flat-list": (res) => res.writeHead(200, ["Content-Type", "text/html"]).end("<p>"),
    "/with-reason": (res) => res.writeHead(200, "OK", { "content-type": "text/html" }).end("<p>"),
    "/implicit": (res) => {
      res.setHeader("Content-Type", "text/html");
      res.end("<p>");
    },
    "/status-only": (res) => {
      res.setHeader("Content-Type", "TEXT/HTML");
      res.writeHead(404).end("<p>");
    },
    "/script": (res) => res.writeHead(200, { "Content-Type": "text/javascript" }).end("1"),
    "/wasm": (res) => {
      res.setHeader("Content-Type", "application/wasm");
      res.end();
    },
    "/no-type": (res) => res.end("1"),
  };
  beforeAll(async () => {
    server = createServer((req, res) => {
      policyOnHtml(res, policy, (error) => errors.push(error));
      handlers[req.url ?? ""]!(res);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it("is set on an HTML response: headers given to writeHead as an object or a list, after a reason, set before, or only a status", async () => {
    for (const path of ["/object", "/flat-list", "/with-reason", "/implicit", "/status-only"]) {
      const response = await fetch(base + path);
      expect(response.headers.get(POLICY_HEADER), path).toBe("default-src 'self'");
    }
  });

  it("is never set on a script, wasm, or a response with no type", async () => {
    for (const path of ["/script", "/wasm", "/no-type"]) {
      const response = await fetch(base + path);
      expect(response.headers.get(POLICY_HEADER), path).toBeNull();
    }
  });

  it("refuses the page, closed, when the policy cannot be worked out, and says why", async () => {
    failing = true;
    try {
      const response = await fetch(`${base}/object`);
      expect(response.status).toBe(500);
      expect(response.headers.get(POLICY_HEADER)).toBe(REFUSED_POLICY);
      expect(errors).toEqual([new Error("no policy")]);
      // A script is not a page: it is served as before.
      expect((await fetch(`${base}/script`)).status).toBe(200);
    } finally {
      failing = false;
    }
  });
});

describe("vite preview of a built folder", () => {
  let server: PreviewServer;
  let base: string;
  const expected = () => servedPolicy(dist, committedPolicy(tauriConfig)).header;
  const policyOf = async (path: string, init?: RequestInit) => {
    const response = await fetch(base + path, init);
    await response.arrayBuffer();
    return { status: response.status, type: response.headers.get("content-type"), policy: response.headers.get(POLICY_HEADER) };
  };

  beforeAll(async () => {
    server = await preview({
      root,
      configFile: false,
      logLevel: "silent",
      build: { outDir: "dist" },
      preview: { host: "127.0.0.1", port: 0, strictPort: true },
      plugins: [previewPolicy({ tauriConfig })],
    });
    base = server.resolvedUrls!.local[0]!.replace(/\/$/, "");
  }, 60_000);
  afterAll(() => server?.close());

  it("serves the page with the shell's policy for the folder: at /, as index.html, and for an address the app routes", async () => {
    const policy = expected();
    expect(policy).toContain(scriptHash(readFileSync(join(dist, "assets", "app-1.js"))));
    expect(policy).toContain(scriptHash(INLINE));
    for (const path of ["/", "/index.html", "/team", "/admin/data?tab=jobs"]) {
      expect(await policyOf(path, { headers: { accept: "text/html" } }), path).toEqual({ status: 200, type: expect.stringMatching(/^text\/html/), policy });
    }
    expect(await policyOf("/", { method: "HEAD" })).toMatchObject({ status: 200, policy });
  });

  it("sends no policy with a script, a worker, a style, wasm or a font, or with a file that is not there", async () => {
    for (const path of ["/assets/app-1.js", "/assets/shared-2.js", "/assets/db.worker-3.mjs", "/assets/style-4.css", "/assets/pglite-5.wasm", "/assets/inter-6.woff2"]) {
      expect(await policyOf(path), path).toMatchObject({ status: 200, policy: null });
    }
    expect(await policyOf("/assets/missing-7.wasm", { headers: { accept: "application/wasm" } })).toMatchObject({ status: 404, policy: null });
  });

  it("answers a missing file asked for as anything with the page and its policy, as the shell does", async () => {
    // A request that takes any type (a browser asks for a script so) falls back to index.html, in vite
    // preview as in the shell (tauri's get_asset), and the page is sent with its policy in both.
    expect(await policyOf("/assets/missing-7.js", { headers: { accept: "*/*" } })).toEqual({ status: 200, type: expect.stringMatching(/^text\/html/), policy: expected() });
  });

  it("works the policy out from tauri.conf.json and the folder as they stand: an edited policy and a rebuilt folder need no restart", async () => {
    writeConfig({ ...CSP, "img-src": "'self' data: imagecache: https://imagecache.localhost" });
    write("dist/assets/late-8.js", 'console.log("late");\n');
    try {
      const { policy } = await policyOf("/");
      expect(policy).toBe(expected());
      expect(policy).toContain("img-src 'self' data: imagecache: https://imagecache.localhost");
      expect(policy).toContain(scriptHash(readFileSync(join(dist, "assets", "late-8.js"))));
    } finally {
      writeConfig(CSP);
      rmSync(join(dist, "assets", "late-8.js"));
    }
    expect((await policyOf("/")).policy).toBe(expected());
  });

  it("refuses the page, closed, when tauri.conf.json holds no policy", async () => {
    writeConfig(undefined);
    try {
      expect(await policyOf("/")).toMatchObject({ status: 500, policy: REFUSED_POLICY });
      expect(await policyOf("/assets/app-1.js")).toMatchObject({ status: 200, policy: null });
    } finally {
      writeConfig(CSP);
    }
    expect(await policyOf("/")).toMatchObject({ status: 200, policy: expected() });
  });
});
