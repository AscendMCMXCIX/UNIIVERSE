/*
  The web modules the desktop's build settings read (vite.config.ts): three of the web's scripts,
  which make the root layout's first script; the lists of server actions the desktop may and may
  not call, and of those it does on the device; and the resource icons the web ships, which the
  desktop's build emits (build/resource-icons.ts).

  vite.config.ts loads this module with Vite's runnerImport and imports no web module itself. Vite
  bundles a config file before running it, and checks every file it bundles against Node's own
  loader (the native config loader, which Vite plans as the default in a later major version). The
  web's modules are TypeScript in a package without "type": "module", which Node would load as
  CommonJS. Bundled into the config, they made Vite warn on every build, preview and development
  server. The module runner reads them as Vite reads any source file, and the config gets the same
  values. build/config.test.ts holds the config to no such warning.
*/
export { CAPTURE_IMAGE_ERRORS_SCRIPT } from "../../../src/components/ui/image-errors.ts";
export { EARLY_TAPS_SCRIPT } from "../../../src/components/early-taps.ts";
export { INPUT_KIND_SCRIPT } from "../../../src/components/ui/input-kind.ts";
export { DESKTOP_ACTIONS, NATIVE_ON_DESKTOP, NOT_ON_DESKTOP } from "../../../src/lib/desktop-actions.ts";
export { RESOURCE_ICON_ASSETS } from "../../../src/domain/resource-entry.ts";
