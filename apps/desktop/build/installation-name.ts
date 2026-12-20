/*
  The installation's name (owner question Q4): what the desktop calls itself where Branding cannot be
  read, so the website's neutral fallback ("Team Hub") never shows on it (Q2). The build writes it
  into the page (vite.config.ts, define __UNIIVERSE_INSTALLATION_NAME__; src/build-constants.d.ts),
  and src/lib/fallback-name.ts shows it. The shell's product name and window title say the same
  (src-tauri/tauri.conf.json; build/installation-name.test.ts holds them equal). Phase 16 makes it one
  build setting, with the publisher and the descriptions, so no file hard-codes it.
*/

export const DEFAULT_INSTALLATION_NAME = "UNIIVERSE";
