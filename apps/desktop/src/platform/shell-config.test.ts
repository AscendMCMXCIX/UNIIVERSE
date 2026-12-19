import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/*
  The window's first frame (docs/2.0/decisions/0016-window-and-shell.md). The shell keeps the window
  hidden until index.html has loaded, then shows it; until the start's first render, the window shows
  index.html's own frame on the theme's background (8s: an outline and, after 2 s, a status line).
  So the native window's background colour, index.html's theme colour and the web's own theme colour
  and token are one colour, and index.html has no style element: Tauri gives each one a nonce, and a
  nonce in style-src turns off 'unsafe-inline' for the style attributes and elements the pages render.
*/

interface TauriConfig {
  app: { windows: Array<{ label: string; backgroundColor?: string }> };
}

const desktop = join(dirname(fileURLToPath(import.meta.url)), "../..");
const repository = join(desktop, "../..");
const read = (path: string) => readFileSync(path, "utf8");
/** index.html without its comments, which are not elements. */
const html = read(join(desktop, "index.html")).replace(/<!--[\s\S]*?-->/g, "");

describe("the window's first frame", () => {
  it("is drawn on the theme's background: one colour in the web's token and theme colour, index.html and the native window", () => {
    const config = JSON.parse(read(join(desktop, "src-tauri/tauri.conf.json"))) as TauriConfig;
    const colours = {
      "globals.css --color-bg": read(join(repository, "src/app/globals.css")).match(/--color-bg:\s*(#[0-9a-f]{6})\s*;/i)?.[1],
      "layout.tsx themeColor": read(join(repository, "src/app/layout.tsx")).match(/themeColor:\s*"(#[0-9a-f]{6})"/i)?.[1],
      "index.html theme-color": html.match(/<meta\s+name="theme-color"\s+content="(#[0-9a-f]{6})"/i)?.[1],
      "tauri.conf.json backgroundColor": config.app.windows.find((window) => window.label === "main")?.backgroundColor,
    };
    for (const [where, colour] of Object.entries(colours)) expect(colour, where).toMatch(/^#[0-9a-f]{6}$/i);
    expect(new Set(Object.values(colours).map((colour) => colour?.toLowerCase())).size, JSON.stringify(colours)).toBe(1);
  });

  it("has no style element", () => {
    expect(html).not.toMatch(/<style[\s>]/i);
  });

  it("is the frame in #app: outlines and a status line, with no text before the start's, styled by the design tokens' classes alone, which the start's first render replaces", () => {
    // ADR 0022 decision 1 (8s): the outline of the page the start opens, from the frame's script (frame.test.ts).
    const app = html.match(/<div id="app">([\s\S]*?)<\/div>\s*<script>/)?.[1]?.trim() ?? "";
    expect(app, `#app holds the frame: ${app}`).toMatch(/^<div data-testid="first-frame" data-frame [^>]*>[\s\S]*<\/div>$/);
    const tags = [...app.matchAll(/<(\w+)\b([^>]*)>/g)].map((m) => ({ tag: m[1]!, attributes: Object.fromEntries([...m[2]!.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map((a) => [a[1]!, a[2] ?? ""])) }));
    const lines = tags.filter(({ attributes }) => "data-frame-line" in attributes);
    expect(lines.map(({ tag, attributes }) => [tag, attributes.role])).toEqual([["p", "status"]]);
    // No member data and no product name: the frame says nothing until its script adds the connecting line.
    expect(app.replace(/<[^>]*>/g, "").trim()).toBe("");
    for (const { tag, attributes } of tags) {
      expect(Object.keys(attributes), tag).not.toContain("style");
      expect(attributes.class, `${tag} has the tokens' classes`).toBeTruthy();
      // No colour written out, no motion: the tokens' colours, and a frame that stays still.
      expect(attributes.class).not.toMatch(/#|animate-|transition/);
    }
    // The frame's script comes after the frame and ahead of the bundle.
    expect(html.indexOf("<script>")).toBeGreaterThan(html.indexOf('<div id="app">'));
    expect(html.indexOf("<script>")).toBeLessThan(html.indexOf('<script type="module"'));
  });
});
