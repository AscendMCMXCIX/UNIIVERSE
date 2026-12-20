#!/usr/bin/env node
// @ts-check
/*
  The memory-only prototype's measurements (PLAN-phase8 8ac; ADR 0022's decision 6; encryption-gate.md
  §3.5 and §6): PGlite in memory, filled with synthetic data at production's volume, in the test
  flavor's page (src/testing/memory-prototype.ts, ?store=memory&prototype=), in Chromium in the
  container (--target chromium) or in the test shell's WebView2 on Windows (--target shell: the
  WebDriver build, whose DevTools port this script connects to).
    - Starts (--starts, each way): the database made from the empty-schema image and by initdb with
      the embedded migrations, each in a browser or a shell started for it alone; how long the
      database took to make, to prepare and to fill, and the first page after it.
    - The hour (--minutes): one start from the image, then scripted navigation through the member's
      pages, with one of the data's pulls applied every 3 minutes. At its start, after each pull and
      at its end: PGlite's memory and its memory file system, PGlite's WAL and buffer settings, the
      page's heap, and the whole app's memory (on Windows the shell's and WebView2's private working
      sets, summed over the shell's process tree; in Chromium the browser's processes' private pages),
      against PERFORMANCE.md's 400 MB.
  The data (pnpm memory-data) reaches the page through the DevTools protocol, never a network, and
  every figure says "local: synthetic data, no network, no cold start". The app's own https requests go to a proxy
  that refuses them; the page's requests to any host but this machine are refused in Chromium and
  counted in both. It prints figures, counts and booleans only: no page text, name or address of the
  data. It fails when a start or a pull fails, not when a figure misses its target.

    pnpm --dir apps/desktop memory-data && pnpm --dir apps/desktop build:test
    node scripts/memory-prototype.mjs --target chromium [--starts 10] [--minutes 60] [--settings defaults|lean] [--out <file>]
    node scripts/memory-prototype.mjs --target shell [--starts 7] [--minutes 60] [--settings defaults|lean] [--out <file>]
  --settings lean measures lever 1 (PGlite's buffers and WAL: src/testing/memory-prototype.ts, LEAN).
*/
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { shellBinary, targetDirectory } from "./build-shells.mjs";
import { figure, LABEL, linuxTree, pictureKind, processKind, summary, ussBytes, windowsAppMemory } from "./memory-prototype-plan.mjs";
import { endProcessTree } from "./native-check-win32.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const args = new Map();
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i];
  if (!key.startsWith("--")) throw new Error(`unexpected argument ${key}`);
  const next = process.argv[i + 1];
  args.set(key.slice(2), next === undefined || next.startsWith("--") ? "true" : (i++, next));
}
const target = args.get("target") ?? "chromium";
if (target !== "chromium" && target !== "shell") throw new Error("--target chromium|shell");
if (target === "shell" && process.platform !== "win32") throw new Error("--target shell runs on Windows only");
const STARTS = Number(args.get("starts") ?? (target === "shell" ? 7 : 10));
/** PGlite's defaults, or lever 1's settings (src/testing/memory-prototype.ts, LEAN), from the image made with them. */
const SETTINGS = args.get("settings") ?? "defaults";
if (SETTINGS !== "defaults" && SETTINGS !== "lean") throw new Error("--settings defaults|lean");
const MINUTES = Number(args.get("minutes") ?? 60);
const PULL_EVERY_MS = 3 * 60_000;
/** PERFORMANCE.md §4: the whole app's memory after an hour of use. */
const MEMORY_TARGET = 400 * 1048576;
/** How long a page waits on the next page between clicks, as someone reading it would. */
const DWELL_MS = 5000;
const WAYS = /** @type {const} */ (["image", "initdb"]);
/**
 * nav-measure.mjs's pages, with /players last of Team's tabs: the profile visited from the players' list has
 * no Team tabs to click, and the next page (/lookup, Champions) is in the sidebar on every page.
 */
const ROUTE = ["/leaderboards", "/matches", "/players", "/lookup", "/resources", "/overview", "/overview/matches", "/overview/champions", "/overview/accounts", "/team"];

const DATA = join(root, "test-data");
const payloadFile = join(DATA, "memory-prototype.json");
const imageFile = join(DATA, SETTINGS === "lean" ? "empty-schema-wal1.tar.gz" : "empty-schema.tar.gz");
for (const file of [payloadFile, imageFile]) if (!existsSync(file)) throw new Error(`${file} is missing: run pnpm memory-data (after pnpm demo-image)`);
const payload = JSON.parse(readFileSync(payloadFile, "utf8"));
const snapshotText = JSON.stringify({ start: payload.start, pages: payload.pages });
const pullTexts = payload.pulls.map((/** @type {unknown} */ pull) => JSON.stringify(pull));
const image = readFileSync(imageFile);
const imageBase64 = image.toString("base64");

const lines = [];
/** @param {string} line */
const say = (line) => {
  lines.push(line);
  console.log(line);
};
const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** A failure this script words itself, safe to print whole. */
class Stopped extends Error {}
/** What a failure prints: this script's own words, or the kind of a failure elsewhere (a page's error can quote the data). */
const why = (/** @type {unknown} */ error) => (error instanceof Stopped ? error.message : error instanceof Error && error.name === "TimeoutError" ? "timed out" : `${error instanceof Error ? error.name : typeof error} (not printed)`);

// ---- The app's own https requests: a proxy that refuses each, counting them (native-check.mjs) ----
let refused = 0;
const proxy = createServer((_req, res) => {
  refused++;
  res.writeHead(502, { connection: "close", "content-length": "0" });
  res.end();
});
proxy.on("connect", (_req, socket) => {
  refused++;
  socket.on("error", () => {});
  socket.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
});
proxy.on("clientError", (_error, socket) => socket.destroy());
const refusingProxy = await new Promise((resolve, reject) => {
  proxy.once("error", reject);
  proxy.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (proxy.address()).port}`));
});
/** `env` with `name` set to `value`, in place of any of that name in another case (Windows does not tell them apart). */
const withVariable = (/** @type {NodeJS.ProcessEnv} */ env, /** @type {string} */ name, /** @type {string} */ value) => ({
  ...Object.fromEntries(Object.entries(env).filter(([key]) => key.toUpperCase() !== name.toUpperCase())),
  [name]: value,
});

// ---- The whole app's memory ---------------------------------------------------------------------
/** Chromium's processes on Linux: the browser and every process under it, their private pages summed. */
function linuxAppMemory(/** @type {number} */ browserPid) {
  const stats = [];
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = readFileSync(`/proc/${name}/stat`, "utf8");
      stats.push({ pid: Number(name), ppid: Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]) });
    } catch {
      // Gone since the folder was listed.
    }
  }
  let bytes = 0;
  let unread = 0;
  /** @type {Record<string, number>} */
  const kinds = {};
  const tree = linuxTree(stats, browserPid);
  for (const pid of tree) {
    let uss = null;
    let kind = "process";
    try {
      uss = ussBytes(readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"));
      kind = processKind(readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " "), readFileSync(`/proc/${pid}/comm`, "utf8").trim());
    } catch {
      // Gone, or not ours to read.
    }
    if (uss === null) unread++;
    else {
      bytes += uss;
      kinds[kind] = (kinds[kind] ?? 0) + uss;
    }
  }
  return { processes: tree.length, bytes, unread, kinds };
}
const CIM = [
  "$ErrorActionPreference = 'Stop'",
  "$p = @(Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ ProcessId = [int]$_.ProcessId; ParentProcessId = [int]$_.ParentProcessId; Created = $(if ($_.CreationDate) { [string]$_.CreationDate.ToFileTimeUtc() } else { $null }); Name = [string]$_.Name; CommandLine = [string]$_.CommandLine } })",
  "$w = @(Get-CimInstance Win32_PerfRawData_PerfProc_Process | ForEach-Object { [pscustomobject]@{ IDProcess = [int]$_.IDProcess; WorkingSetPrivate = [string]$_.WorkingSetPrivate; PrivateBytes = [string]$_.PrivateBytes } })",
  "[pscustomobject]@{ processes = $p; perf = $w } | ConvertTo-Json -Compress -Depth 3",
].join("\n");
/** The shell and WebView2's processes on Windows: their private working sets and their private bytes (committed), summed over the shell's tree. */
function shellAppMemory(/** @type {number} */ shellPid) {
  const read = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", CIM], { encoding: "utf8", maxBuffer: 64 * 1048576, timeout: 120_000 });
  if (read.status !== 0) return null;
  const { processes, perf } = JSON.parse(read.stdout.replace(/^\uFEFF/, ""));
  // Each process's kind, and nothing else of its command line.
  const kinded = processes.map((/** @type {any} */ p) => ({ ProcessId: p.ProcessId, ParentProcessId: p.ParentProcessId, Created: p.Created, Kind: processKind(p.CommandLine, p.Name) }));
  return windowsAppMemory(kinded, perf, shellPid);
}

// ---- A start: a browser or a shell of its own, the prototype's page, its data, its first page ------
/**
 * @typedef {{ page: import("@playwright/test").Page, appMemory: () => { processes: number, bytes: number, committed?: number | null, unread: number, kinds: Record<string, number> } | null, close: () => Promise<void>, foreign: () => Record<string, number>, images: () => number, pictures: () => Record<string, number> }} Running
 */
/**
 * The app's image scheme (src/platform/image-src.ts): the shell serves it in WebView2, and a plain
 * browser has nothing behind it. Counted apart from the other hosts.
 */
const IMAGE_SCHEME = /^(?:https?:\/\/imagecache\.localhost[:/]|imagecache:)/;
/**
 * The page's requests to hosts other than this machine's and the app's own: a count by host (an
 * upstream's name, never an address of the data), and the image scheme's apart, also counted by the
 * picture's kind (pictureKind: members' avatars and banners are P's, encryption-gate.md §6.3).
 */
function foreignCounter(/** @type {RegExp} */ local) {
  /** @type {Record<string, number>} */
  const hosts = {};
  /** @type {Record<string, number>} */
  const pictures = {};
  let images = 0;
  return {
    see(/** @type {string} */ url) {
      if (local.test(url)) return;
      if (IMAGE_SCHEME.test(url)) {
        images++;
        const kind = pictureKind(url) ?? "other";
        pictures[kind] = (pictures[kind] ?? 0) + 1;
        return;
      }
      let host = "?";
      try {
        host = new URL(url).hostname;
      } catch {
        // Not an address: counted as unknown.
      }
      hosts[host] = (hosts[host] ?? 0) + 1;
    },
    count: () => ({ ...hosts }),
    images: () => images,
    pictures: () => ({ ...pictures }),
  };
}
/** The picture counts by kind, as a line prints them; members' pictures (avatars and banners: P's) first. @param {Record<string, number>} counts */
const describePictures = (counts) => {
  const members = (counts.avatar ?? 0) + (counts.banner ?? 0);
  const rest = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  return `members' pictures ${members} (avatars ${counts.avatar ?? 0}, banners ${counts.banner ?? 0})${rest.length ? `; by kind: ${rest.map(([kind, n]) => `${kind} ${n}`).join(", ")}` : ""}`;
};
let preview = null;
let base = "";
async function freePort() {
  const server = createNetServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  const port = /** @type {import("node:net").AddressInfo} */ (server.address()).port;
  await new Promise((resolve) => server.close(() => resolve(undefined)));
  return port;
}
async function startPreview() {
  if (!existsSync(join(root, "dist-test", "index.html"))) throw new Stopped("dist-test/ is missing: run pnpm build:test");
  const port = Number(args.get("port") ?? (await freePort()));
  base = `http://127.0.0.1:${port}`;
  const vite = join(root, "node_modules", "vite", "bin", "vite.js");
  preview = spawn(process.execPath, [vite, "preview", "--mode", "desktop-test", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { cwd: root, stdio: "ignore" });
  /** @type {number | null} */
  let exited = null;
  preview.once("exit", (code) => (exited = code ?? -1));
  for (let i = 0; i < 120; i++) {
    // Vite runs one preview of a project at a time, and refuses a second.
    if (exited !== null) throw new Stopped(`vite preview exited (code ${exited}) before it answered: is another preview of this project running?`);
    const up = await fetch(`${base}/`).then(
      (r) => r.ok,
      () => false,
    );
    if (up) return;
    await sleep(500);
  }
  throw new Stopped("vite preview did not answer within 60 s");
}
/** @returns {Promise<Running>} */
async function launchChromium() {
  // A browser server, whose process (the browser's, the root of its tree) this script can read.
  const server = await chromium.launchServer({
    executablePath: process.env.PW_CHROMIUM_PATH || undefined,
    // No host but this machine's: the data reaches the page through the DevTools protocol.
    args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
  });
  const browser = await chromium.connect(server.wsEndpoint());
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const foreign = foreignCounter(/^(?:https?:\/\/127\.0\.0\.1[:/]|data:|blob:)/);
  page.on("request", (request) => foreign.see(request.url()));
  const pid = server.process().pid ?? 0;
  const close = async () => {
    await browser.close().catch(() => {});
    await server.close();
  };
  return { page, appMemory: () => (pid ? linuxAppMemory(pid) : null), close, foreign: foreign.count, images: foreign.images, pictures: foreign.pictures };
}
/** @returns {Promise<Running>} */
async function launchShell() {
  const binary = join(targetDirectory(join(root, "src-tauri")), "release", shellBinary("test", true));
  if (!existsSync(binary)) throw new Stopped("the test shell's WebDriver build is missing: node scripts/build-shells.mjs --webdriver");
  const profile = mkdtempSync(join(tmpdir(), "uniiverse-memory-"));
  const env = withVariable({ ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile }, "HTTPS_PROXY", refusingProxy);
  const shell = spawn(binary, [], { env, stdio: "ignore" });
  const exited = new Promise((resolve) => shell.once("exit", resolve));
  const portFile = join(profile, "EBWebView", "DevToolsActivePort");
  let browser = null;
  let page = null;
  for (let i = 0; i < 120 && !page; i++) {
    await sleep(500);
    if (!browser && existsSync(portFile)) {
      const port = Number(readFileSync(portFile, "utf8").split(/\r?\n/)[0]);
      if (port > 0) browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 15_000 }).catch(() => null);
    }
    page = browser?.contexts().flatMap((c) => c.pages()).find((p) => /^(?:https?:\/\/tauri\.localhost|tauri:\/\/localhost)/.test(p.url())) ?? null;
  }
  const close = async () => {
    await browser?.close().catch(() => {});
    endProcessTree(shell.pid);
    await Promise.race([exited, sleep(30_000)]);
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 1000 });
    } catch {
      // A file WebView2 still holds: the runner's temporary folder goes with the job.
    }
  };
  if (!page) {
    await close();
    throw new Stopped("the test shell's page was not reached over the DevTools protocol within 60 s");
  }
  const foreign = foreignCounter(/^(?:https?:\/\/(?:tauri\.localhost|127\.0\.0\.1|ipc\.localhost)[:/]|tauri:|ipc:|data:|blob:)/);
  page.on("request", (request) => foreign.see(request.url()));
  return { page, appMemory: () => shellAppMemory(/** @type {number} */ (shell.pid)), close, foreign: foreign.count, images: foreign.images, pictures: foreign.pictures };
}
const launch = () => (target === "shell" ? launchShell() : launchChromium());

/**
 * Opens the prototype's page on a fresh start, hands it the data, and waits for the member's Team Hub.
 * @param {Running} running
 * @param {"image" | "initdb"} way
 */
async function startPrototype(running, way) {
  const { page } = running;
  const origin = target === "shell" ? new URL(page.url()).origin : base;
  await page.goto(`${origin}/team?store=memory&prototype=${way}&settings=${SETTINGS}&riot=on`, { waitUntil: "commit", timeout: 60_000 });
  await page.waitForFunction(() => "__desktopPrototype" in window, null, { timeout: 60_000 });
  await page.evaluate(({ image, snapshot }) => /** @type {any} */ (window).__desktopPrototype.feed({ image, snapshot }), { image: way === "image" ? imageBase64 : null, snapshot: snapshotText });
  const outcome = await page
    .waitForFunction(
      () => {
        const stop = document.querySelector('[data-testid="start-stop"]');
        const failed = (document.body?.innerText ?? "").trim().startsWith("UNIIVERSE could not start");
        const shown = /** @type {any} */ (window).__desktopBoot && document.querySelector("h1")?.textContent?.trim() === "Team Hub";
        return shown ? { shown: true, stop: null } : stop || failed ? { shown: false, stop: stop?.getAttribute("data-reason") ?? "failed" } : null;
      },
      null,
      { timeout: 300_000, polling: 100 },
    )
    .then((handle) => handle.jsonValue())
    .catch(() => ({ shown: false, stop: "no outcome within 5 minutes" }));
  if (!outcome.shown) throw new Stopped(`the ${way} start did not show the Team Hub (${outcome.stop})`);
  return page.evaluate(() => {
    const p = /** @type {any} */ (window).__desktopPrototype;
    return { times: p.times, total: p.renderedAt - p.fedAt };
  });
}

/** The readings at one point: the page's (PGlite, its files, its settings, the heap) and the whole app's. */
async function reading(/** @type {Running} */ running) {
  const inPage = await running.page.evaluate(() => /** @type {any} */ (window).__desktopPrototype.measure());
  return { ...inPage, app: running.appMemory() };
}

// ---- The hour's navigation (nav-measure.mjs's click and settle) ------------------------------------
/**
 * Clicks the page's own visible link to `href`, or its `nth` link to a player's profile, and waits for the page to settle.
 * Returns null once it settled, or why it did not within 20 s: no visible link, elsewhere, still loading or no heading.
 */
async function navigate(/** @type {import("@playwright/test").Page} */ page, /** @type {string | null} */ href, nth = 0) {
  return page.evaluate(
    async ({ href, nth }) => {
      const links = [...document.querySelectorAll(href ? `a[href="${href}"]` : 'a[href^="/players/"]')].filter((a) => a.getClientRects().length > 0);
      const link = /** @type {HTMLAnchorElement | undefined} */ (links[href ? 0 : nth % Math.max(1, links.length)]);
      if (!link) return "no visible link";
      const to = new URL(link.href).pathname;
      const loading = () => !!document.querySelector('[role="status"][aria-label="Loading"]');
      const t0 = performance.now();
      let last = t0;
      const observer = new MutationObserver(() => (last = performance.now()));
      observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      link.click();
      let arrived = false;
      await new Promise((resolve) => {
        (function check() {
          const now = performance.now();
          arrived = location.pathname === to && !loading() && !!document.querySelector("h1");
          if ((arrived && last > t0 && now - last > 600) || now - t0 > 20_000) return resolve(undefined);
          requestAnimationFrame(check);
        })();
      });
      observer.disconnect();
      if (arrived) return null;
      if (location.pathname !== to) return "elsewhere";
      return loading() ? "still loading" : "no heading";
    },
    { href, nth },
  );
}

// ---- The run -----------------------------------------------------------------------------------------
const results = { label: LABEL, target, settings: SETTINGS, starts: /** @type {Record<string, any[]>} */ ({}), hour: /** @type {any} */ (null), imageBytes: image.length };
let failed = false;
const where = target === "shell" ? "the test shell (WebView2, Windows)" : "Chromium (Linux container)";
say(`# The memory-only prototype (8ac) in ${where}: ${STARTS} start(s) each way${MINUTES > 0 ? `, then ${MINUTES} minute(s) of use` : ""}, with ${SETTINGS === "lean" ? "lever 1's settings (?settings=lean)" : "PGlite's defaults"} (${LABEL})`);
if (target === "shell") {
  // Whether Defender scanned what the app wrote and read while it was measured: a boolean, as Windows reports it.
  const defender = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "(Get-MpComputerStatus).RealTimeProtectionEnabled"], { encoding: "utf8", timeout: 60_000 });
  const state = defender.stdout?.trim();
  say(`Defender's real-time protection: ${state === "True" ? "on" : state === "False" ? "off" : "not read"}`);
}
say(figure("the empty-schema image (installer bytes, gzip)", image.length, "MB"));
try {
  if (target === "chromium") await startPreview();
  for (const way of WAYS) {
    results.starts[way] = [];
    for (let i = 0; i < STARTS; i++) {
      const running = await launch();
      try {
        const started = await startPrototype(running, way);
        results.starts[way].push({ ...started.times, firstPageMs: started.total - started.times.createMs - started.times.prepareMs - started.times.loadMs, totalMs: started.total, pictures: running.pictures() });
      } catch (error) {
        failed = true;
        say(`- a ${way} start failed: ${why(error)}`);
      } finally {
        await running.close();
      }
    }
    const runs = results.starts[way];
    say(`## Starts ${way === "image" ? "from the empty-schema image (loadDataDir)" : "by initdb with the embedded migrations"}: ${runs.length} of ${STARTS}`);
    for (const [part, key] of [
      ["database made", "createMs"],
      ["migrations and checks", "prepareMs"],
      ["data loaded (first sync applied)", "loadMs"],
      ["first page after the data", "firstPageMs"],
      ["start, from the data's arrival to the first page", "totalMs"],
    ]) {
      const s = summary(runs.map((run) => run[key]));
      if (s) say(`- ${figure(`${part}, median`, s.median, "ms")}; p95 ${Math.round(s.p95)} ms; max ${Math.round(s.max)} ms`);
    }
    if (runs[0]) say(`- migrations applied: ${runs[0].applied}; rows loaded: ${runs[0].rows}`);
    // P (encryption-gate.md §6.3): the pictures the start's first page asked the image scheme for, summed over the starts (counts: no route serves their bytes here).
    /** @type {Record<string, number>} */
    const asked = {};
    for (const run of runs) for (const [kind, n] of Object.entries(run.pictures ?? {})) asked[kind] = (asked[kind] ?? 0) + n;
    say(`- pictures the first page asked the image scheme for, over ${runs.length} start(s): ${describePictures(asked)} (${LABEL})`);
  }

  if (MINUTES > 0) {
    const running = await launch();
    try {
      await startPrototype(running, "image");
      const { page } = running;
      let pageErrors = 0;
      page.on("pageerror", () => pageErrors++);
      const samples = [];
      const afterLoad = await reading(running);
      samples.push({ minute: 0, app: afterLoad.app?.bytes ?? null, committed: afterLoad.app?.committed ?? null, pglite: afterLoad.pgliteBytes, heap: afterLoad.jsHeap?.used ?? null });
      const began = Date.now();
      let navigations = 0;
      let stalled = 0;
      let step = 0;
      let profile = 0;
      /** @type {Map<string, number>} */
      const unsettled = new Map();
      const unsettledAt = (/** @type {string} */ href) => unsettled.set(href, (unsettled.get(href) ?? 0) + 1);
      const pulls = [];
      const pullsDue = Math.min(pullTexts.length, Math.floor((MINUTES * 60_000) / PULL_EVERY_MS));
      // Until the hour is over and its last pull applied.
      while (Date.now() - began < MINUTES * 60_000 || pulls.length < pullsDue) {
        const due = pulls.length < pullsDue && Date.now() - began >= (pulls.length + 1) * PULL_EVERY_MS;
        if (due) {
          const applied = await page.evaluate((text) => /** @type {any} */ (window).__desktopPrototype.pull(text), pullTexts[pulls.length]);
          pulls.push(applied);
          const now = await reading(running);
          samples.push({ minute: Math.round((Date.now() - began) / 60_000), app: now.app?.bytes ?? null, committed: now.app?.committed ?? null, pglite: now.pgliteBytes, heap: now.jsHeap?.used ?? null });
          continue;
        }
        const href = ROUTE[step % ROUTE.length];
        const missed = await navigate(page, href);
        navigations++;
        if (missed) {
          stalled++;
          unsettledAt(`${href} (${missed})`);
        }
        // From the players' list, one profile each round, in turn.
        if (href === "/players" && !missed) {
          const missedProfile = await navigate(page, null, profile++);
          if (missedProfile) {
            stalled++;
            unsettledAt(`/players/:id (${missedProfile})`);
          }
          navigations++;
        }
        step++;
        await sleep(DWELL_MS);
      }
      const afterHour = await reading(running);
      samples.push({ minute: Math.round((Date.now() - began) / 60_000), app: afterHour.app?.bytes ?? null, committed: afterHour.app?.committed ?? null, pglite: afterHour.pgliteBytes, heap: afterHour.jsHeap?.used ?? null });
      results.hour = { afterLoad, afterHour, samples, navigations, stalled, unsettled: Object.fromEntries(unsettled), pageErrors, pulls, foreignRequests: running.foreign(), imageRequests: running.images(), pictureRequests: running.pictures() };
      if (pulls.length < pullsDue) failed = true;
      say(`## ${MINUTES} minute(s) of use: ${navigations} navigations (${stalled} did not arrive and settle within 20 s), ${pulls.length} pulls applied, ${pageErrors} page errors`);
      for (const [when, r] of /** @type {const} */ ([
        ["after the load", afterLoad],
        [`after ${MINUTES} minute(s)`, afterHour],
      ])) {
        say(`### ${when}`);
        say(`- ${figure("the whole app's memory", r.app?.bytes ?? null, "MB")} over ${r.app?.processes ?? 0} processes (${r.app?.unread ?? 0} unread); target 400 MB: ${r.app ? (r.app.bytes <= MEMORY_TARGET ? "met" : "missed") : "not read"}`);
        // Windows trims a working set; what the processes have committed stays (shellAppMemory).
        if (r.app && r.app.committed !== undefined) say(`- ${figure("the whole app's private bytes (committed)", r.app.committed, "MB")}; against 400 MB: ${typeof r.app.committed === "number" ? (r.app.committed <= MEMORY_TARGET ? "met" : "missed") : "not read"}`);
        if (r.app) say(`- by kind: ${Object.entries(r.app.kinds).sort((a, b) => b[1] - a[1]).map(([kind, bytes]) => `${kind} ${(bytes / 1048576).toFixed(1)} MB`).join(", ")}`);
        say(`- ${figure("PGlite's memory (its heap and its files: the worker's share)", r.pgliteBytes, "MB")}; heap ${(r.wasmBytes / 1048576).toFixed(1)} MB`);
        say(`- ${figure("the memory file system", r.fs.bytes, "MB")} in ${r.fs.files} files (${(r.fs.allocated / 1048576).toFixed(1)} MB taken; pg_wal ${(r.fs.walBytes / 1048576).toFixed(1)} MB, base ${(r.fs.baseBytes / 1048576).toFixed(1)} MB)`);
        say(`- ${figure("the page's JavaScript heap", r.jsHeap?.used ?? null, "MB")}`);
        say(`- PGlite's settings: ${Object.entries(r.settings).map(([name, value]) => `${name} ${value}`).join(", ")}`);
        say(`- rows held: ${Object.entries(r.rows).map(([name, n]) => `${name} ${n}`).join(", ")}`);
      }
      const app = summary(samples.map((s) => s.app).filter((v) => v !== null));
      if (app) say(`- ${figure("the whole app's memory, most over the hour", app.max, "MB")} (${app.n} readings, median ${(app.median / 1048576).toFixed(1)} MB)`);
      const committed = summary(samples.map((s) => s.committed).filter((v) => typeof v === "number"));
      if (committed) say(`- ${figure("the whole app's private bytes (committed), most over the hour", committed.max, "MB")} (${committed.n} readings, median ${(committed.median / 1048576).toFixed(1)} MB)`);
      const pullMs = summary(pulls.map((p) => p.ms));
      if (pullMs) say(`- ${figure("a pull applied, median", pullMs.median, "ms")}; max ${Math.round(pullMs.max)} ms`);
      const hosts = Object.entries(running.foreign()).sort((a, b) => b[1] - a[1]);
      say(
        `- the page's requests to other hosts: ${hosts.reduce((n, [, count]) => n + count, 0)}${hosts.length ? ` (${hosts.map(([host, count]) => `${host} ${count}`).join(", ")})` : ""}; ` +
          `to the app's image scheme: ${running.images()} (${target === "shell" ? "the shell's" : "nothing behind it in a plain browser"}; ${describePictures(running.pictures())}); the app's own https requests refused: ${refused}`,
      );
      if (unsettled.size) say(`- pages that did not arrive and settle within 20 s at least once: ${[...unsettled.entries()].map(([href, n]) => `${href} ${n}`).join(", ")}`);
    } catch (error) {
      failed = true;
      say(`- the hour failed: ${why(error)}`);
    } finally {
      await running.close();
    }
  }
} finally {
  preview?.kill();
  proxy.close();
}
if (args.has("out")) writeFileSync(String(args.get("out")), JSON.stringify(results, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
process.exit(failed ? 1 : 0);
