import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_INSTALLATION_NAME } from "./installation-name.ts";

/*
  The installation's name (installation-name.ts; Q4): the page shows it where Branding cannot be read
  (src/lib/fallback-name.ts), and the shell calls the app by it, so the two say the same until phase
  16 makes it one build setting for both.
*/

interface ShellConfig {
  productName: string;
  app: { windows: { label: string; title: string }[] };
}

const shell = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8")) as ShellConfig;

describe("the installation's name", () => {
  it("is UNIIVERSE until phase 16 makes it a build setting (Q4)", () => {
    expect(DEFAULT_INSTALLATION_NAME).toBe("UNIIVERSE");
  });

  it("is the shell's product name and its window's title", () => {
    expect(shell.productName).toBe(DEFAULT_INSTALLATION_NAME);
    expect(shell.app.windows.map((window) => window.title)).toEqual([DEFAULT_INSTALLATION_NAME]);
  });

  it("is never the web's neutral fallback, so a signed-out desktop never shows it (Q2)", () => {
    expect(DEFAULT_INSTALLATION_NAME).not.toMatch(/team hub/i);
  });
});
