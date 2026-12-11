import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/*
  The window's first frame (docs/2.0/decisions/0016-window-and-shell.md). The shell keeps the window
  hidden until index.html has loaded, then shows it; until the app's first render, the window shows
  index.html's own status line on the theme's background. So the native window's background colour,
  index.html's theme colour and the web's own theme colour and token are one colour, and index.html
  has no style element: Tauri gives each one a nonce, and a nonce in style-src turns off
  'unsafe-inline' for the style attributes and elements the pages render.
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

  it("is a status line in #app, styled by the design tokens' classes alone, which the app's first render replaces", () => {
    const app = html.match(/<div id="app">([\s\S]*?)<\/div>/)?.[1]?.trim() ?? "";
    const frame = app.match(/^<p\b([^>]*)>([^<]+)<\/p>$/);
    expect(frame, `#app holds one paragraph: ${app}`).not.toBeNull();
    const attributes = Object.fromEntries([...frame![1]!.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
    expect(attributes.role).toBe("status");
    expect(attributes["data-testid"]).toBe("first-frame");
    expect(frame![2]).toBe("Opening UNIIVERSE…");
    expect(Object.keys(attributes)).not.toContain("style");
    expect(attributes.class).toBeTruthy();
    // No colour written out, no motion: the tokens' colours, and a frame that stays still.
    expect(attributes.class).not.toMatch(/#|animate-|transition/);
  });
});
