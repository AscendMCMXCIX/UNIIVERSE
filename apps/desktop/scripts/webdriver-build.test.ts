import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEVTOOLS_PORT_ARG, WRY_DEFAULT_ARGS, webdriverConfig } from "./webdriver-build.mjs";

/*
  The native check's build on Windows (webdriver-build.mjs) opens WebView2's DevTools port; the release
  configuration never does. The build itself, and a WebDriver session in it, are the native check in
  the Desktop workflow's Windows job.
*/

const conf = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri", "tauri.conf.json"), "utf8"));

describe("the WebDriver build's configuration", () => {
  it("keeps every window as tauri.conf.json has it, and adds the DevTools port to wry's own arguments", () => {
    const windows = webdriverConfig(conf).app.windows;
    expect(windows).toHaveLength(conf.app.windows.length);
    windows.forEach((window, i) => {
      const { additionalBrowserArgs, ...rest } = window;
      expect(rest).toEqual(conf.app.windows[i]);
      expect(additionalBrowserArgs).toBe(`${WRY_DEFAULT_ARGS} ${DEVTOOLS_PORT_ARG}`);
    });
  });

  it("keeps a window's own arguments when it has some", () => {
    const [window] = webdriverConfig({ app: { windows: [{ label: "main", additionalBrowserArgs: "--disable-features=msWebOOUI" }] } }).app.windows;
    expect(window?.additionalBrowserArgs).toBe(`--disable-features=msWebOOUI ${DEVTOOLS_PORT_ARG}`);
  });

  it("refuses a configuration without a window", () => {
    expect(() => webdriverConfig({ app: { windows: [] } })).toThrow(/no window/);
  });

  it("the release configuration opens no DevTools port", () => {
    for (const window of conf.app.windows as Array<{ additionalBrowserArgs?: string }>) {
      expect(window.additionalBrowserArgs ?? "").not.toMatch(/remote-debugging/);
    }
  });
});
