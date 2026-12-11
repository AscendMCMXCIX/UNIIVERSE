import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { afterAll, describe, expect, it, vi } from "vitest";
import { RESOURCE_ICON_ASSETS } from "../../../src/domain/resource-entry.ts";
import { BUILD_REPORT, type BuildReportApi } from "./build-report.ts";
import { RESOURCE_ICONS, RESOURCE_ICONS_PATH, resourceIconFiles, resourceIcons } from "./resource-icons.ts";

/*
  The resource icons in the desktop build (build/resource-icons.ts): a build emits the web's own
  icons (public/resource-icons/) as resource-icons/<name> and records each name in the build report,
  for the release scan; a build fails when the folder and RESOURCE_ICON_ASSETS disagree; the
  development server serves them. The real builds are run by pnpm build (which scans dist/) and
  pnpm build:test; e2e/images.spec.ts and e2e/release.spec.ts load them in both flavors.
*/

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
/** The web's folder, which the desktop's config gives the step. */
const WEB_ICONS = join(repo, "public/resource-icons");
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const scratch = mkdtempSync(join(tmpdir(), "resource-icons-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
let folders = 0;
/** A folder holding these files, each with bytes of its own. */
function folder(names: string[]): string {
  const dir = join(scratch, String(folders++));
  mkdirSync(dir);
  for (const name of names) writeFileSync(join(dir, name), Buffer.concat([PNG_SIGNATURE, Buffer.from(name)]));
  return dir;
}
const FIXTURE = { "a.example": "/resource-icons/a.example.png", "b.example": "/resource-icons/b.example.png" };

type Hook = (this: unknown, ...args: unknown[]) => unknown;
const hook = (plugin: Plugin, name: "configResolved" | "buildStart" | "generateBundle" | "configureServer") => plugin[name] as unknown as Hook;

/** The page's build report as the step finds it, by its name among the build's plugins. */
const reportApi = (kind: BuildReportApi["kind"] = "page"): BuildReportApi => ({ kind, flavor: "release", resourceIcons: new Set() });

/** A plugin context whose error() throws, as the build's does. */
const context = () => ({
  error: vi.fn((message: string) => {
    throw new Error(message);
  }),
  emitFile: vi.fn(),
});

/** The step in a build whose plugins are these, as Vite resolves the config. */
function inBuild(plugin: Plugin, plugins: Array<{ name: string; api?: unknown }>): Plugin {
  hook(plugin, "configResolved").call(undefined, { plugins });
  return plugin;
}

/** The middleware the step adds to the development server, answering one request. */
function serve(plugin: Plugin, url: string, method = "GET") {
  let middleware: ((request: unknown, response: unknown, next: () => void) => void) | undefined;
  hook(plugin, "configureServer").call(undefined, { middlewares: { use: (fn: typeof middleware) => (middleware = fn) } });
  const headers: Record<string, string> = {};
  const response = { statusCode: 200, body: undefined as unknown, setHeader: (name: string, value: string) => void (headers[name.toLowerCase()] = value), end: (body?: unknown) => void (response.body = body) };
  let passed = false;
  middleware!({ url, method }, response, () => void (passed = true));
  return { passed, status: response.statusCode, headers, body: response.body };
}

describe("the resource icons step", () => {
  it("emits the web's six icons with their bytes as resource-icons/<name>, and records each name in the build report", () => {
    const report = reportApi();
    const plugin = inBuild(resourceIcons({ dir: WEB_ICONS, assets: RESOURCE_ICON_ASSETS }), [{ name: "uniiverse:platform-swap" }, { name: BUILD_REPORT, api: report }]);
    const build = context();
    hook(plugin, "buildStart").call(build);
    hook(plugin, "generateBundle").call(build);
    expect(build.error).not.toHaveBeenCalled();

    const names = Object.values(RESOURCE_ICON_ASSETS).map((address) => address.slice(RESOURCE_ICONS_PATH.length)).sort();
    expect(names).toHaveLength(6);
    expect(build.emitFile.mock.calls.map(([file]) => file)).toEqual(names.map((name) => ({ type: "asset", fileName: `resource-icons/${name}`, source: readFileSync(join(WEB_ICONS, name)) })));
    for (const [file] of build.emitFile.mock.calls) expect((file as { source: Buffer }).source.subarray(0, 8)).toEqual(PNG_SIGNATURE);
    expect([...report.resourceIcons].sort()).toEqual(names);
    expect(plugin.name).toBe(RESOURCE_ICONS);
  });

  it("finds the folder and the list in agreement as the repository holds them", () => {
    expect(resourceIconFiles({ dir: WEB_ICONS, assets: RESOURCE_ICON_ASSETS }).problems).toEqual([]);
  });

  it("fails a build whose list names a file the folder does not hold, at its start and as it writes", () => {
    const dir = folder(["a.example.png"]);
    const plugin = inBuild(resourceIcons({ dir, assets: FIXTURE }), [{ name: BUILD_REPORT, api: reportApi() }]);
    const missing = /RESOURCE_ICON_ASSETS names \/resource-icons\/b\.example\.png, which .+ does not hold/;
    expect(() => hook(plugin, "buildStart").call(context())).toThrow(missing);
    const build = context();
    expect(() => hook(plugin, "generateBundle").call(build)).toThrow(missing);
    expect(build.emitFile).not.toHaveBeenCalled();
  });

  it("fails a build whose folder holds a file, or anything else, that the list does not name", () => {
    const dir = folder(["a.example.png", "b.example.png", "c.example.png", ".DS_Store"]);
    mkdirSync(join(dir, "old"));
    const { problems } = resourceIconFiles({ dir, assets: FIXTURE });
    expect(problems).toHaveLength(3);
    expect(problems).toEqual(expect.arrayContaining([expect.stringMatching(/holds c\.example\.png, which RESOURCE_ICON_ASSETS does not name/), expect.stringMatching(/holds \.DS_Store, which RESOURCE_ICON_ASSETS does not name/), expect.stringMatching(/holds old, which is not a file/)]));
    const build = context();
    expect(() => hook(inBuild(resourceIcons({ dir, assets: FIXTURE }), [{ name: BUILD_REPORT, api: reportApi() }]), "generateBundle").call(build)).toThrow(/c\.example\.png/);
    expect(build.emitFile).not.toHaveBeenCalled();
  });

  it("fails a build whose list gives an address that is not /resource-icons/<name>.png", () => {
    const dir = folder(["a.example.png"]);
    const addresses = ["/icons/a.png", "/resource-icons/a.svg", "/resource-icons/sub/a.png", "/resource-icons/../a.png", "/resource-icons/.png", "https://a.example/resource-icons/a.png", "/resource-icons/"];
    const { problems } = resourceIconFiles({ dir, assets: { "a.example": "/resource-icons/a.example.png", ...Object.fromEntries(addresses.map((address, i) => [`host${i}.example`, address])) } });
    expect(problems).toEqual(addresses.map((address, i) => `RESOURCE_ICON_ASSETS gives host${i}.example the address ${address}: an icon's address is /resource-icons/<name>.png`));
  });

  it("fails a build when the folder is missing", () => {
    expect(resourceIconFiles({ dir: join(scratch, "absent"), assets: FIXTURE }).problems).toEqual([expect.stringMatching(/the resource icons' folder .+absent is missing/)]);
  });

  it("fails a build with no page's build report to record the icons in, emitting nothing", () => {
    const dir = folder(["a.example.png", "b.example.png"]);
    for (const plugins of [[], [{ name: BUILD_REPORT, api: reportApi("worker") }], [{ name: BUILD_REPORT }]]) {
      const build = context();
      expect(() => hook(inBuild(resourceIcons({ dir, assets: FIXTURE }), plugins), "generateBundle").call(build)).toThrow(/no build report \(uniiverse:build-report\) to record the resource icons in/);
      expect(build.emitFile).not.toHaveBeenCalled();
    }
  });

  it("has the development server answer a listed icon's address with its bytes, and nothing else", () => {
    // c.example.png is in the folder but not in the list, as a file added while the server runs would be (its start fails on one already there).
    const dir = folder(["a.example.png", "b.example.png", "c.example.png"]);
    const plugin = resourceIcons({ dir, assets: FIXTURE });
    const bytes = readFileSync(join(dir, "a.example.png"));
    expect(serve(plugin, "/resource-icons/a.example.png")).toMatchObject({ passed: false, status: 200, body: bytes, headers: { "content-type": "image/png" } });
    expect(serve(plugin, "/resource-icons/a.example.png?v=1").body).toEqual(bytes);
    expect(serve(plugin, "/resource-icons/a.example.png", "HEAD")).toMatchObject({ passed: false, status: 200, body: undefined });
    // A file the folder holds that the list does not name, a listed name spelled another way, a file it does not hold.
    expect(serve(plugin, "/resource-icons/c.example.png")).toMatchObject({ passed: false, status: 404 });
    expect(serve(plugin, "/resource-icons/%61.example.png")).toMatchObject({ passed: false, status: 404 });
    expect(serve(plugin, "/resource-icons/d.example.png")).toMatchObject({ passed: false, status: 404 });
    expect(serve(plugin, "/resource-icons/..%2Fa.example.png")).toMatchObject({ passed: false, status: 404 });
    expect(serve(plugin, "/team").passed).toBe(true);
    expect(serve(plugin, "/assets/a.example.png").passed).toBe(true);
    expect(serve(plugin, "/resource-icons/a.example.png", "POST").passed).toBe(true);
    rmSync(join(dir, "b.example.png"));
    expect(serve(plugin, "/resource-icons/b.example.png")).toMatchObject({ passed: false, status: 404 });
  });
});
