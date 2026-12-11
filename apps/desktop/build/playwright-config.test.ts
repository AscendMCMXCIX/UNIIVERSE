import { readFileSync } from "node:fs";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import config from "../playwright.config.ts";

/*
  The browser tests' two projects (playwright.config.ts): the test flavor's runs every spec but
  release.spec.ts, and the release flavor's runs every test tagged @release, in any spec. A test of
  release.spec.ts without the tag would run in neither project, so every one carries it.
*/

const projects = Object.fromEntries((config.projects ?? []).map((project) => [project.name, project]));

/** The titles of a spec's test() calls, as written: a template's parts joined with ${}. */
function testTitles(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(new URL(`../e2e/${file}`, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
  const titles: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "test") {
      const [title] = node.arguments;
      if (title && ts.isStringLiteralLike(title)) titles.push(title.text);
      else if (title && ts.isTemplateExpression(title)) titles.push([title.head.text, ...title.templateSpans.map((span) => `\${}${span.literal.text}`)].join(""));
      else titles.push("(a title that is not written out)");
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return titles;
}

describe("the browser tests' projects", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("are the test flavor's and the release flavor's, on two ports side by side", () => {
    expect(Object.keys(projects)).toEqual(["desktop-client", "release"]);
    const port = (name: string) => Number(new URL(String(projects[name]!.use?.baseURL)).port);
    expect(port("release")).toBe(port("desktop-client") + 1);
  });

  it("take their ports from DESKTOP_E2E_PORT, so lanes side by side set one port each", async () => {
    vi.stubEnv("DESKTOP_E2E_PORT", "5318");
    vi.resetModules();
    const { default: moved } = await import("../playwright.config.ts");
    const urls = (moved.projects ?? []).map((project) => String(project.use?.baseURL));
    expect(urls).toEqual(["http://127.0.0.1:5318", "http://127.0.0.1:5319"]);
    expect([moved.webServer].flat().map((server) => server?.url)).toEqual(urls);
  });

  it("serve each flavor on 127.0.0.1, the address its tests ask, and wait for it there rather than on any address", () => {
    // vite preview's own default, localhost, can be ::1 alone, which a port probe accepts while the
    // tests at 127.0.0.1 are refused (Desktop run 48432989116).
    const servers = [config.webServer].flat();
    expect(servers).toHaveLength(2);
    for (const [i, name] of ["desktop-client", "release"].entries()) {
      const server = servers[i]!;
      const baseURL = String(projects[name]!.use?.baseURL);
      expect(server.url).toBe(baseURL);
      expect(server.port).toBeUndefined();
      expect(server.command).toContain(`--host 127.0.0.1 --port ${new URL(baseURL).port} --strictPort`);
    }
    expect(servers[0]!.command).toContain("--mode desktop-test");
    expect(servers[1]!.command).not.toContain("--mode");
  });

  it("the test flavor's runs every spec but release.spec.ts", () => {
    expect(projects["desktop-client"]!.testIgnore).toEqual(/release\.spec\.ts$/);
    expect(projects["desktop-client"]!.grep).toBeUndefined();
    expect(projects["desktop-client"]!.testMatch).toBeUndefined();
  });

  it("the release flavor's runs the tests tagged @release, in any spec", () => {
    expect(projects.release!.grep).toEqual(/@release/);
    expect(projects.release!.testMatch).toBeUndefined();
    expect(projects.release!.testIgnore).toBeUndefined();
  });

  it("every test of release.spec.ts carries @release, so the release project runs it", () => {
    const titles = testTitles("release.spec.ts");
    expect(titles.length).toBeGreaterThanOrEqual(2);
    expect(titles.filter((title) => !/@release\b/.test(title))).toEqual([]);
  });
});
