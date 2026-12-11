import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Plugin } from "vite";
import { afterAll, describe, expect, it, vi } from "vitest";
import { DEMO_IMAGE_FILE, DEMO_IMAGE_URL, demoImage } from "./demo-image.ts";

/*
  The demo database image in the test flavor (build/demo-image.ts): a build without the image fails
  at its start and names the command that makes it; the development server serves the image's bytes
  as they are; a build emits it at the root of its folder. The real builds are run by
  pnpm build:test (the image in dist-test/) and pnpm build (no image in dist/).
*/

const dir = mkdtempSync(join(tmpdir(), "demo-image-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const image = join(dir, "demo-db.tar.gz");
const bytes = Buffer.from([0x1f, 0x8b, 8, 0, 1, 2, 3, 4]);
writeFileSync(image, bytes);

type Hook = (this: unknown, ...args: unknown[]) => unknown;
const hook = (plugin: Plugin, name: "buildStart" | "generateBundle" | "configureServer") => plugin[name] as unknown as Hook;

/** A plugin context whose error() throws, as the build's does. */
const context = () => ({
  error: vi.fn((message: string) => {
    throw new Error(message);
  }),
  emitFile: vi.fn(),
});

/** The middleware the plugin adds to the development server, answering one request. */
async function serve(plugin: Plugin, url: string, method = "GET") {
  let middleware: ((request: unknown, response: unknown, next: () => void) => void) | undefined;
  hook(plugin, "configureServer").call(undefined, { middlewares: { use: (fn: typeof middleware) => (middleware = fn) } });
  const headers: Record<string, string> = {};
  const response = { statusCode: 200, body: undefined as unknown, setHeader: (name: string, value: string) => void (headers[name.toLowerCase()] = value), end: (body?: unknown) => void (response.body = body) };
  let passed = false;
  middleware!({ url, method }, response, () => void (passed = true));
  return { passed, status: response.statusCode, headers, body: response.body };
}

describe("the demo image plugin", () => {
  it("fails a build that starts without the image, naming the command that makes it", () => {
    const missing = context();
    expect(() => hook(demoImage({ file: join(dir, "absent.tar.gz") }), "buildStart").call(missing)).toThrow(/absent\.tar\.gz is missing: run pnpm demo-image/);
    const present = context();
    hook(demoImage({ file: image }), "buildStart").call(present);
    expect(present.error).not.toHaveBeenCalled();
  });

  it("emits the image's bytes as demo-db.tar.gz at the root of the build's folder", () => {
    const build = context();
    hook(demoImage({ file: image }), "generateBundle").call(build);
    expect(build.emitFile).toHaveBeenCalledTimes(1);
    expect(build.emitFile.mock.calls[0]).toEqual([{ type: "asset", fileName: "demo-db.tar.gz", source: bytes }]);
    expect(DEMO_IMAGE_FILE).toBe("demo-db.tar.gz");
  });

  it("has the development server answer /demo-db.tar.gz with the bytes as they are, and nothing else", async () => {
    const plugin = demoImage({ file: image });
    const served = await serve(plugin, DEMO_IMAGE_URL);
    expect(served).toMatchObject({ passed: false, status: 200, body: bytes });
    expect(served.headers["content-type"]).toBe("application/gzip");
    expect(served.headers["content-encoding"]).toBeUndefined();
    expect((await serve(plugin, `${DEMO_IMAGE_URL}?v=1`)).body).toEqual(bytes);
    expect(await serve(plugin, DEMO_IMAGE_URL, "HEAD")).toMatchObject({ passed: false, status: 200, body: undefined });
    expect((await serve(plugin, "/team")).passed).toBe(true);
    expect((await serve(plugin, "/assets/demo-db.tar.gz")).passed).toBe(true);
    expect((await serve(plugin, DEMO_IMAGE_URL, "POST")).passed).toBe(true);
  });

  it("answers 404, naming the command, when the image has gone since the server started", async () => {
    const served = await serve(demoImage({ file: join(dir, "gone.tar.gz") }), DEMO_IMAGE_URL);
    expect(served).toMatchObject({ passed: false, status: 404 });
    expect(String(served.body)).toMatch(/run pnpm demo-image/);
  });
});
