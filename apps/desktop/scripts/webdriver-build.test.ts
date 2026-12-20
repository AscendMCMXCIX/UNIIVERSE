import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CUT_FEATURE, DEVTOOLS_PORT_ARG, WRY_DEFAULT_ARGS, WRY_VERSION, webdriverArgs, webdriverConfig } from "./webdriver-build.mjs";

/*
  The native check's build on Windows (webdriver-build.mjs) opens WebView2's DevTools port; the release
  configuration never does. The build itself, and a WebDriver session in it, are the native check in
  the Desktop workflow's Windows job.
*/

const tauri = join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri");
const conf = JSON.parse(readFileSync(join(tauri, "tauri.conf.json"), "utf8"));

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

  it("refuses a window with a proxy and no arguments of its own (wry adds the proxy to its defaults)", () => {
    expect(() => webdriverConfig({ app: { windows: [{ label: "main", proxyUrl: "http://127.0.0.1:8080" }] } })).toThrow(/sets a proxy/);
    expect(() => webdriverConfig({ app: { windows: [{ label: "main", "proxy-url": "socks5://127.0.0.1:1080" }] } })).toThrow(/sets a proxy/);
    // With arguments of its own, wry passes those alone in both builds, so the two still match.
    const [window] = webdriverConfig({ app: { windows: [{ label: "main", proxyUrl: "http://127.0.0.1:8080", additionalBrowserArgs: "--disable-features=msWebOOUI" }] } }).app.windows;
    expect(window?.additionalBrowserArgs).toBe(`--disable-features=msWebOOUI ${DEVTOOLS_PORT_ARG}`);
  });

  it("wry's defaults are those of the wry Cargo.lock locks", () => {
    // wry passes its defaults only where a window sets no arguments (src/webview2/mod.rs), and the
    // WebDriver build passes WRY_DEFAULT_ARGS instead, so the two builds match only for the wry they
    // were copied from. A Tauri update that brings another wry fails here first.
    const locked = readFileSync(join(tauri, "Cargo.lock"), "utf8").match(/\[\[package\]\]\r?\nname = "wry"\r?\nversion = "([^"]+)"/)?.[1];
    expect(
      locked,
      `Cargo.lock locks wry ${locked}: check WRY_DEFAULT_ARGS against wry ${locked}'s src/webview2/mod.rs (the additional browser arguments it builds when a window sets none), then set WRY_VERSION to ${locked}`,
    ).toBe(WRY_VERSION);
  });

  it("turns on the cut switch's feature, Cargo.toml's one feature, which nothing turns on by default (RV-F2-1)", () => {
    // The feature comes last: tauri build's --features takes every value after it.
    expect(webdriverArgs("conf.json")).toEqual(["--config", "conf.json", "--features", CUT_FEATURE]);
    const cargo = readFileSync(join(tauri, "Cargo.toml"), "utf8");
    const features = cargo.match(/^\[features\]\r?\n([\s\S]*?)(?=^\[|(?![\s\S]))/m)?.[1] ?? "";
    const named = features.split(/\r?\n/).filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));
    expect(named).toEqual([`${CUT_FEATURE} = []`]);
    // The shell's own switch is compiled only with it (src/commands.rs).
    expect(readFileSync(join(tauri, "src", "commands.rs"), "utf8")).toContain(`#[cfg(feature = "${CUT_FEATURE}")]\n    fn reached(&self, step: Step) {`);
  });

  it("grants no new command or permission: the clock offset is a file the harness writes, never a command (kickoff answer 5.3)", () => {
    // What tauri build merges is the windows alone: no capability, no permission, no plugin, no build setting.
    const merged = webdriverConfig(conf);
    expect(Object.keys(merged)).toEqual(["app"]);
    expect(Object.keys(merged.app)).toEqual(["windows"]);
    // The hook (src/clock_steps.rs) defines no command, and the app registers the same seven commands
    // in every build: nothing in the list depends on the feature.
    expect(readFileSync(join(tauri, "src", "clock_steps.rs"), "utf8")).not.toContain("tauri::command");
    const lib = readFileSync(join(tauri, "src", "lib.rs"), "utf8");
    const registered = lib.match(/generate_handler!\[([^\]]*)\]/)?.[1] ?? "";
    expect(registered).not.toContain("cfg");
    expect(registered.split(",").map((name) => name.trim()).filter(Boolean)).toEqual([
      "commands::session_status",
      "commands::sign_in",
      "commands::sign_out",
      "commands::server_request",
      "commands::update_check",
      "commands::update_install",
      "commands::connection_state",
    ]);
    // The one capability file, as it was: the WebDriver build merges none (tests/config.rs holds what it grants).
    expect(readdirSync(join(tauri, "capabilities"))).toEqual(["main.json"]);
  });

  it("is the only build that turns the feature on: the release and test configurations name no feature, and no platform file is merged over them", () => {
    // The Tauri CLI merges tauri.<platform>.conf.json (and its JSON5 and TOML forms) over
    // tauri.conf.json by itself; a build.features there would compile the cut switch and the clock
    // offset into the build the installer is made from.
    const configurations = readdirSync(tauri)
      .filter((name) => /^tauri\b.*\.(json5?|toml)$/i.test(name))
      .sort();
    expect(configurations).toEqual(["tauri.conf.json", "tauri.test.conf.json"]);
    for (const name of configurations) {
      const config = JSON.parse(readFileSync(join(tauri, name), "utf8"));
      expect(config.build?.features ?? [], name).toEqual([]);
    }
  });

  it("the release configuration opens no DevTools port", () => {
    for (const window of conf.app.windows as Array<{ additionalBrowserArgs?: string }>) {
      expect(window.additionalBrowserArgs ?? "").not.toMatch(/remote-debugging/);
    }
  });
});
