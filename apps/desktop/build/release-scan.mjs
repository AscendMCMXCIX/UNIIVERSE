// @ts-check
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { extension, folderFiles, htmlElements, isHashedScript, RELEASE_BUDGET, servedPolicy } from "./policy.mjs";
import { isTesting, labelKey, parityProblems, REPORT_VERSION } from "./release-graph.mjs";
import { countNames, scannedNames } from "./server-names.mjs";

/*
  The release scan: what the release build (dist/, the folder the shell embeds) must never hold, and
  what it may hold only for a while, each with the phase that removes it. `pnpm build` runs it after
  `vite build`, so `tauri build` (beforeBuildCommand: pnpm build) refuses a failing dist; and
  `pnpm test:e2e` runs it with --parity after both flavors' builds. scripts/release-scan.mjs is
  its command line.

  It reads dist/ itself and the build report (build/build-report.ts), which says which module each
  chunk holds and how often each server variable name occurs in each module. The report must
  describe dist exactly (each file's SHA-256), so a hit is always traced to its module.

  The checks:
    (a) no source map: no .map file, no sourceMappingURL;
    (b) no demo database image: no demo-db* file, no .tar, .tgz or .gz file, no gzip header (1f 8b)
        and no tar header ("ustar" at byte 257) in any file;
    (c) only the types the app serves: html, js, css, wasm, data and woff2, and .png only as
        resource-icons/<name> for the names the resource-icons step records in the report; and in
        the page, a script or a style sheet, a data: URL only of an image or a font type
        (DATA_URL_TYPES). Vite inlines a file that a `new URL()` asks for with ?inline as a data:
        URL, whatever the inline limit and unseen by the build's own checks, with the type its
        extension gives: a .ts file is video/mp2t, a .tsx file application/octet-stream. Its text
        would then be base64, which no other check here reads;
    (d) no test hook: no __desktopDb, __desktopRouter, __desktopNavTimings or __desktopBoot, no
        native check's page clock (__nativeCheckClock, scripts/native-check-clock.mjs), no
        prototype store name ("uniiverse-prototype-"), no demo image name ("demo-db.tar.gz"), no
        test migration ("e2e_", "test-migrations") in any file, the worker's included; no module
        of apps/desktop/src/testing/ or named test-migrations in a chunk; and the hooks' gates
        (src/server/demo/test-hooks.ts, src/server/riot/browser-test.ts) hold no name: their reads
        must fold away, and are never DEFERRED;
    (e) in the HTML, no <style> element (Tauri would give it a nonce, and a nonce turns off
        'unsafe-inline' for styles) and no remote script;
    (f) no secret value: a Riot key, a PEM private key, a postgres URL with a password, a minisign
        or rsign secret key, or the value of a server variable set in this environment or in the
        repository's .env and .env.local (8 characters or more, not a number or a boolean);
    (g) a server variable name (.env.example's, BACKUP_PASSPHRASE, and the hooks' gates) only in
        a module that a DEFERRED entry lists with that name. It fails on a module no entry lists,
        on an entry that is stale (its module no longer holds the name in a file), and on a file
        that holds more occurrences of a name than its modules account for;
    (h) never an exception: the Riot client's X-Riot-Token and .api.riotgames.com, in a file or in
        the exceptions;
    (i) the budget: the policy the shell serves with index.html (build/policy.mjs, servedPolicy)
        has at most RELEASE_BUDGET.scripts script files and RELEASE_BUDGET.policyBytes bytes;
    (j) --parity: the two flavors' module graphs (build/release-graph.mjs), after checking that
        dist-test/ and the test flavor's reports agree as dist/ and the release reports do;
    (k) --binary <file>: no secret value in the shell (its assets are compressed, which is why
        dist is scanned first); none of the native check's clock hook's names (HOOK_MARKERS: only
        the WebDriver builds have the hook, so a release shell is built without the WebDriver
        configuration, `node scripts/build-shells.mjs` with no --webdriver); and whether it
        carries the loopback origin;
    (l) --strict: any DEFERRED entry, and any budget allowance, fails. Phase 14's security review
        and every release candidate run it.

  The exceptions are build/release-exceptions.json: `deferred` entries { module, names, phase,
  resolution }, owned by a phase no later than 14 (whose review runs --strict) or by an owner's
  question (Q3), and at most one `budget` allowance { phase, step, resolution } while the chunks
  are too many. Each is held to the build: a stale one fails.

  It prints counts, file names, module paths and variable names: never a value it finds.
*/

export const RELEASE_FLAVOR = "release";
export const TEST_FLAVOR = "desktop-test";
/** The file types the release build may hold (check c). */
export const SERVED_TYPES = Object.freeze(["html", "js", "css", "wasm", "data", "woff2"]);
/** The types a data: URL may have in the page, a script or a style sheet (check c): images and fonts. */
export const DATA_URL_TYPES = Object.freeze(["image/apng", "image/avif", "image/bmp", "image/gif", "image/jpeg", "image/png", "image/svg+xml", "image/webp", "image/x-icon", "image/vnd.microsoft.icon", "font/otf", "font/ttf", "font/woff", "font/woff2"]);
/** Where the resource-icons step puts its files (check c). */
export const RESOURCE_ICONS_DIR = "resource-icons/";
/** The test hooks' and the demo image's marks, in no file of the release build (check d). */
export const TEST_MARKERS = Object.freeze(["__desktopDb", "__desktopRouter", "__desktopNavTimings", "__desktopBoot", "__nativeCheckClock", "uniiverse-prototype-", "demo-db.tar.gz", "e2e_", "test-migrations"]);
/**
 * The native check's clock hook's names (check k; kickoff answer 5.3): its variable and its thread
 * (src-tauri/src/clock_steps.rs, CLOCK_VARIABLE and CLOCK_THREAD). Only the WebDriver builds, with the
 * native-check-cuts feature, compile the hook, so no release shell may hold them.
 */
export const HOOK_MARKERS = Object.freeze(["UNIIVERSE_CLOCK_STEPS", "uniiverse-clock-steps"]);
/** The modules whose server variable reads switch on the web's test hooks (check d): never DEFERRED. */
export const GATE_MODULES = Object.freeze(["src/server/demo/test-hooks.ts", "src/server/riot/browser-test.ts"]);
/** The Riot client's marks (check h): never an exception. */
export const RIOT_MARKERS = Object.freeze(["X-Riot-Token", ".api.riotgames.com"]);
/** The server the shell talks to when built without UNIIVERSE_SERVER_ORIGIN (src-tauri/src/lib.rs). */
export const LOOPBACK_ORIGIN = "http://127.0.0.1:3000";
/** The last phase that may own a DEFERRED entry: phase 14's security review runs --strict. */
export const LAST_OWNER_PHASE = 14;

/** @param {string} header */
const base64Head = (header) => Buffer.from(header.slice(0, header.length - (header.length % 3))).toString("base64");
const SECRET_KEY_HEADERS = ["untrusted comment: minisign encrypted secret key", "untrusted comment: minisign secret key", "untrusted comment: rsign encrypted secret key", "untrusted comment: rsign secret key"];

/** Secret values by their shape (checks f and k), each with a description to print in its place. */
export const SECRET_SHAPES = Object.freeze([
  { what: "a Riot key", pattern: /RGAPI-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi },
  { what: "a PEM private key", pattern: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/g },
  { what: "a postgres URL with a password", pattern: /postgres(?:ql)?:\/\/[^\s/:@"'`]+:[^\s/@"'`]+@/gi },
  // A Tauri updater key file is the minisign text in base64, so its header is looked for both ways.
  { what: "a minisign or rsign secret key", pattern: new RegExp(SECRET_KEY_HEADERS.flatMap((header) => [header, base64Head(header)]).join("|"), "g") },
]);

/**
 * @typedef {import("./build-report.ts").PageReport} PageReport
 * @typedef {import("./build-report.ts").WorkerReport} WorkerReport
 * @typedef {import("./build-report.ts").ChunkRecord} ChunkRecord
 * @typedef {{ module: string, names: string[], phase: number | string, resolution: string }} DeferredEntry
 * @typedef {{ phase: number, step: string, resolution: string }} BudgetAllowance
 * @typedef {{ deferred: DeferredEntry[], budget: BudgetAllowance | null }} Exceptions
 * @typedef {{ rule: string, message: string }} Finding
 * @typedef {{ name: string, value: string, from: string }} SecretValue
 */

/**
 * @typedef {object} ScanOptions
 * @property {string} dist the release build's folder
 * @property {string} reports the build reports' folder
 * @property {string} exceptions the exceptions file
 * @property {string} tauriConfig src-tauri/tauri.conf.json, for the policy
 * @property {string} envExample .env.example
 * @property {string} envDir where .env and .env.local are looked for
 * @property {string} testDist the test build's folder, for --parity
 * @property {boolean} parity
 * @property {string | null} binary
 * @property {boolean} strict
 * @property {Record<string, string | undefined>} env the environment whose values are looked for
 * @property {boolean} windows Windows' rules for module names (any case)
 */

/** @param {Uint8Array | string} data */
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
/** @param {number} n @param {string} one @param {string} [many] */
const count = (n, one, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

/**
 * How often a text occurs in some bytes.
 * @param {Buffer} bytes
 * @param {string} text
 */
export function occurrences(bytes, text) {
  const needle = Buffer.from(text, "utf8");
  let found = 0;
  for (let at = bytes.indexOf(needle); at >= 0; at = bytes.indexOf(needle, at + needle.length)) found++;
  return found;
}

/**
 * A .env file's settings: NAME=value lines, `export` allowed, quotes taken off.
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function parseEnvFile(text) {
  /** @type {Record<string, string>} */
  const settings = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = /** @type {string} */ (match[2]);
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.indexOf(quote, 1) > 0) value = value.slice(1, value.indexOf(quote, 1));
    else value = value.replace(/\s+#.*$/, "").trim();
    settings[/** @type {string} */ (match[1])] = value;
  }
  return settings;
}

/**
 * Whether a variable's value is worth looking for: long enough not to occur by chance, and not a
 * number or a boolean.
 * @param {string} value
 */
export const isSecretCandidate = (value) => value.length >= 8 && !/^[0-9]+(?:\.[0-9]+)?$/.test(value) && !/^(?:true|false)$/i.test(value);

/**
 * The values to look for: each scanned name's value in the environment and in .env and .env.local.
 * @param {readonly string[]} names
 * @param {Record<string, string | undefined>} env
 * @param {string} envDir
 * @returns {SecretValue[]}
 */
export function secretValues(names, env, envDir) {
  /** @type {SecretValue[]} */
  const values = [];
  /** @type {[string, Record<string, string | undefined>][]} */
  const sources = [["the environment", env]];
  for (const file of [".env", ".env.local"]) {
    const path = join(envDir, file);
    if (existsSync(path)) sources.push([file, parseEnvFile(readFileSync(path, "utf8"))]);
  }
  for (const [from, settings] of sources) {
    for (const name of names) {
      const value = settings[name];
      if (typeof value === "string" && isSecretCandidate(value) && !values.some((known) => known.value === value)) values.push({ name, value, from });
    }
  }
  return values;
}

/**
 * The secrets some bytes hold, as findings that name only what was found and where.
 * @param {Buffer} bytes
 * @param {string} where
 * @param {readonly SecretValue[]} values
 * @param {string} rule
 * @returns {Finding[]}
 */
export function secretFindings(bytes, where, values, rule) {
  /** @type {Finding[]} */
  const findings = [];
  const text = bytes.toString("latin1");
  for (const { what, pattern } of SECRET_SHAPES) {
    const found = [...text.matchAll(pattern)].length;
    if (found) findings.push({ rule, message: `${where} holds ${count(found, "match")} for ${what}` });
  }
  for (const { name, value, from } of values) {
    // Each value is looked for byte for byte: as the environment holds it, and as a string literal writes it.
    const escaped = JSON.stringify(value).slice(1, -1);
    const found = occurrences(bytes, value) + (escaped !== value ? occurrences(bytes, escaped) : 0);
    if (found) findings.push({ rule, message: `${where} holds the value of ${name} (from ${from}), ${count(found, "time")}` });
  }
  return findings;
}

/**
 * The exceptions file, checked: its shape, each entry's owner, its names, and the Riot markers.
 * @param {string} text
 * @param {readonly string[]} names
 * @param {boolean} windows
 * @returns {{ exceptions: Exceptions, findings: Finding[] }}
 */
export function readExceptions(text, names, windows) {
  /** @type {Finding[]} */
  const findings = [];
  /** @type {Exceptions} */
  const exceptions = { deferred: [], budget: null };
  for (const marker of RIOT_MARKERS) if (text.includes(marker)) findings.push({ rule: "h", message: `the exceptions name ${marker}: the Riot client's code is never an exception` });
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { exceptions, findings: [...findings, { rule: "g", message: "the exceptions file is not JSON" }] };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { exceptions, findings: [...findings, { rule: "g", message: "the exceptions file is not an object" }] };
  const top = /** @type {Record<string, unknown>} */ (parsed);
  for (const key of Object.keys(top)) if (!["$comment", "deferred", "budget"].includes(key)) findings.push({ rule: "g", message: `the exceptions file has an unknown key ${JSON.stringify(key)}` });
  const known = new Set(names);
  const seen = new Set();
  const deferred = Array.isArray(top.deferred) ? top.deferred : [];
  if (!Array.isArray(top.deferred)) findings.push({ rule: "g", message: "the exceptions file has no deferred list" });
  deferred.forEach((/** @type {unknown} */ raw, index) => {
    const at = `DEFERRED entry ${index + 1}`;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return findings.push({ rule: "g", message: `${at} is not an object` });
    const entry = /** @type {Record<string, unknown>} */ (raw);
    const keys = Object.keys(entry).sort().join(",");
    if (keys !== "module,names,phase,resolution") return findings.push({ rule: "g", message: `${at} has the keys ${keys}, not module, names, phase and resolution` });
    const { module, names: listed, phase, resolution } = entry;
    if (typeof module !== "string" || !module || module.includes("\\") || /^(?:[A-Za-z]:)?\//.test(module)) return findings.push({ rule: "g", message: `${at}: module must be a path from the repository's root, with forward slashes` });
    if (!Array.isArray(listed) || !listed.length || listed.some((name) => typeof name !== "string" || !known.has(name)) || new Set(listed).size !== listed.length) {
      return findings.push({ rule: "g", message: `${at} (${module}): names must list server variable names the scan looks for, each once` });
    }
    const owner = typeof phase === "number" ? Number.isInteger(phase) && phase >= 7 && phase <= LAST_OWNER_PHASE : typeof phase === "string" && /^Q[1-9][0-9]*$/.test(phase);
    if (!owner) return findings.push({ rule: "g", message: `${at} (${module}): phase must be a phase from 7 to ${LAST_OWNER_PHASE} (phase 14's review runs --strict) or an owner's question such as "Q3"` });
    if (typeof resolution !== "string" || resolution.trim().length < 10) return findings.push({ rule: "g", message: `${at} (${module}): resolution must say how the entry goes away` });
    if (GATE_MODULES.some((gate) => labelKey(gate, windows) === labelKey(module, windows))) return findings.push({ rule: "d", message: `${at} lists ${module}, a test hook's gate: its reads must fold away, and it is never DEFERRED` });
    if (seen.has(labelKey(module, windows))) return findings.push({ rule: "g", message: `${at}: ${module} has another entry; give each module one` });
    seen.add(labelKey(module, windows));
    exceptions.deferred.push({ module, names: /** @type {string[]} */ (listed), phase: /** @type {number | string} */ (phase), resolution });
  });
  if (top.budget !== undefined) {
    const budget = /** @type {Record<string, unknown>} */ (top.budget);
    const valid = budget && typeof budget === "object" && Object.keys(budget).sort().join(",") === "phase,resolution,step" && Number.isInteger(budget.phase) && Number(budget.phase) >= 7 && Number(budget.phase) <= LAST_OWNER_PHASE && typeof budget.step === "string" && typeof budget.resolution === "string";
    if (valid) exceptions.budget = /** @type {BudgetAllowance} */ (/** @type {unknown} */ (budget));
    else findings.push({ rule: "i", message: "the budget allowance must be { phase, step, resolution }, owned by a phase from 7 to 14" });
  }
  return { exceptions, findings };
}

/**
 * A build report, or why it cannot be read.
 * @param {string} file
 * @param {"page" | "worker"} kind
 * @param {string} flavor
 * @returns {{ report: any, finding: Finding | null }}
 */
function readReport(file, kind, flavor) {
  const name = file.split(/[\\/]/).pop();
  if (!existsSync(file)) return { report: null, finding: { rule: "report", message: `no build report ${name}: build the ${flavor} flavor first (${flavor === RELEASE_FLAVOR ? "pnpm build" : "pnpm build:test"})` } };
  /** @type {any} */
  let report;
  try {
    report = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return { report: null, finding: { rule: "report", message: `the build report ${name} is not JSON` } };
  }
  if (report?.version !== REPORT_VERSION || report?.kind !== kind) return { report: null, finding: { rule: "report", message: `the build report ${name} is not a ${kind} report of version ${REPORT_VERSION}: rebuild` } };
  if (report.flavor !== flavor) return { report: null, finding: { rule: "report", message: `the build report ${name} is the ${JSON.stringify(report.flavor)} flavor's, not the ${flavor} flavor's` } };
  return { report, finding: null };
}

/**
 * A built folder's files with their bytes, read once.
 * @param {string} dir
 * @returns {Map<string, Buffer>}
 */
function readFolder(dir) {
  return new Map(folderFiles(dir).map((file) => [file, readFileSync(join(dir, ...file.split("/")))]));
}

/** The comment a source map adds to the end of a script as it is written, which the report's hash is taken without. */
const SOURCE_MAP_COMMENT = /\n?\/\/# sourceMappingURL=[^\n]*\n?$/;

/**
 * Whether a folder is the one its reports describe: every file, each with the hash the report
 * gives. A flavor with source maps adds each script's map and its comment as the file is written.
 * @param {Map<string, Buffer>} files
 * @param {PageReport} page
 * @param {WorkerReport} worker
 * @param {string} label
 * @returns {Finding[]}
 */
export function folderMismatch(files, page, worker, label) {
  /** @type {Map<string, string>} */
  const hashes = new Map();
  for (const record of [...page.chunks, ...page.assets, ...worker.builds.flatMap((build) => build.chunks)]) hashes.set(record.file, record.sha256);
  const maps = Boolean(page.sourcemap);
  const missing = [];
  const changed = [];
  const extra = [];
  for (const [file, bytes] of files) {
    const want = hashes.get(file);
    if (want === undefined) {
      if (!(maps && file.endsWith(".map") && hashes.has(file.slice(0, -4)))) extra.push(file);
      continue;
    }
    const plain = maps && isHashedScript(file) ? Buffer.from(bytes.toString("utf8").replace(SOURCE_MAP_COMMENT, ""), "utf8") : bytes;
    if (sha256(bytes) !== want && sha256(plain) !== want) changed.push(file);
  }
  for (const file of hashes.keys()) if (!files.has(file)) missing.push(file);
  if (!missing.length && !changed.length && !extra.length) return [];
  const list = (/** @type {string[]} */ names) => names.slice(0, 5).join(", ") + (names.length > 5 ? ", …" : "");
  const parts = [missing.length && `${count(missing.length, "file")} missing (${list(missing)})`, changed.length && `${count(changed.length, "file")} changed (${list(changed)})`, extra.length && `${count(extra.length, "file")} it does not list (${list(extra)})`].filter(Boolean);
  return [{ rule: "report", message: `the build report does not describe ${label}: ${parts.join("; ")}. Rebuild, and scan what the build wrote` }];
}

/** @param {string} file */
const baseName = (file) => file.split("/").pop() ?? file;

/*
  A data: URL as RFC 2397 writes it, `data:[<type>/<subtype>][;<parameter>]*,`, where the type is one
  of the registered top-level types, as every type Vite gives an inlined file is (its table's, or
  application/octet-stream). So an object's `data` key before a division (`{data:n/r,`), a template
  that puts a type together, a pattern and a sentence are not taken for one. A data: URL with no type
  is text/plain.
*/
const RESTRICTED_NAME = "[A-Za-z0-9!#$&^_.+-]+";
const DATA_URL = new RegExp(
  String.raw`(?<![A-Za-z0-9_$.\-])data:((?:application|audio|font|image|message|model|multipart|text|video)/${RESTRICTED_NAME})?(?:;${RESTRICTED_NAME}(?:=[A-Za-z0-9!#$&^_.+%-]*)?)*,`,
  "gi",
);

/**
 * The data: URLs in a text whose type is not an image's or a font's (DATA_URL_TYPES): how many, and
 * their types in the order they first occur.
 * @param {string} text
 * @returns {{ found: number, types: string[] }}
 */
export function refusedDataUrls(text) {
  let found = 0;
  /** @type {Set<string>} */
  const types = new Set();
  for (const match of text.matchAll(DATA_URL)) {
    const type = (match[1] ?? "text/plain").toLowerCase();
    if (DATA_URL_TYPES.includes(type)) continue;
    found += 1;
    types.add(type);
  }
  return { found, types: [...types] };
}

/**
 * Checks (a) to (f), (h) and (i) on a release folder's files.
 * @param {Map<string, Buffer>} files
 * @param {{ page: PageReport, worker: WorkerReport, values: readonly SecretValue[], csp: unknown, dist: string, budget: BudgetAllowance | null, strict: boolean, windows: boolean }} input
 * @returns {{ findings: Finding[], notes: string[] }}
 */
export function fileFindings(files, { page, worker, values, csp, dist, budget, strict, windows }) {
  /** @type {Finding[]} */
  const findings = [];
  /** @type {string[]} */
  const notes = [];
  const icons = new Set(page.resourceIcons);
  for (const [file, bytes] of files) {
    const ext = extension(baseName(file));
    // (a) Source maps.
    if ((ext ?? "").toLowerCase() === "map") findings.push({ rule: "a", message: `${file} is a source map` });
    const mapComments = occurrences(bytes, "sourceMappingURL");
    if (mapComments) findings.push({ rule: "a", message: `${file} names a source map (sourceMappingURL), ${count(mapComments, "time")}` });
    // (b) The demo image.
    if (/^demo-db/i.test(baseName(file))) findings.push({ rule: "b", message: `${file} is named as the demo image` });
    if (["tar", "tgz", "gz"].includes((ext ?? "").toLowerCase())) findings.push({ rule: "b", message: `${file} is an archive` });
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) findings.push({ rule: "b", message: `${file} starts with a gzip header` });
    if (bytes.length >= 262 && bytes.toString("latin1", 257, 262) === "ustar") findings.push({ rule: "b", message: `${file} has a tar header` });
    // (c) File types.
    const icon = file.startsWith(RESOURCE_ICONS_DIR) && ext === "png" && icons.has(file.slice(RESOURCE_ICONS_DIR.length));
    if (!icon && !SERVED_TYPES.includes(ext ?? "")) findings.push({ rule: "c", message: `${file} is not a type the app serves (${SERVED_TYPES.join(", ")}; .png only as a recorded resource icon)` });
    if (["html", "js", "css"].includes((ext ?? "").toLowerCase())) {
      const refused = refusedDataUrls(bytes.toString("latin1"));
      if (refused.found) findings.push({ rule: "c", message: `${file} holds ${count(refused.found, "data: URL")} of a type that is not an image or a font (${refused.types.join(", ")})` });
    }
    // (d) Test hooks; (h) the Riot client.
    for (const marker of TEST_MARKERS) {
      const found = occurrences(bytes, marker);
      if (found) findings.push({ rule: "d", message: `${file} holds the test mark ${marker}, ${count(found, "time")}` });
    }
    for (const marker of RIOT_MARKERS) {
      const found = occurrences(bytes, marker);
      if (found) findings.push({ rule: "h", message: `${file} holds the Riot client's ${marker}, ${count(found, "time")}: never an exception` });
    }
    // (e) The page.
    if (ext === "html") {
      const elements = htmlElements(bytes.toString("utf8"));
      const styles = elements.filter((element) => element.tag === "style").length;
      if (styles) findings.push({ rule: "e", message: `${file} has ${count(styles, "<style> element")}: Tauri would give it a nonce, which turns off 'unsafe-inline' for styles` });
      // A script from anywhere but the app's own files: a src with a scheme (http:, https:, data:) or starting with //.
      const remote = elements.filter((element) => element.tag === "script" && /^(?:[A-Za-z][A-Za-z0-9+.-]*:|\/\/)/.test((element.attributes.src ?? "").trim())).length;
      if (remote) findings.push({ rule: "e", message: `${file} loads ${count(remote, "remote script")}` });
    }
    // (f) Secret values.
    findings.push(...secretFindings(bytes, file, values, "f"));
  }
  // (d) Test modules in a chunk.
  for (const chunk of [...page.chunks, ...worker.builds.flatMap((build) => build.chunks)]) {
    for (const label of chunk.modules) {
      if (isTesting(label, windows) || /(?:^|\/)test-migrations\.[^/]+$/i.test(label)) findings.push({ rule: "d", message: `${chunk.file} holds ${label}, a test module` });
    }
  }
  // (i) The budget.
  if (!files.has("index.html")) {
    findings.push({ rule: "i", message: "no index.html: the served policy cannot be worked out" });
  } else {
    /** @type {ReturnType<typeof servedPolicy>} */
    let policy;
    try {
      policy = servedPolicy(dist, csp);
    } catch (error) {
      findings.push({ rule: "i", message: `the served policy cannot be worked out: ${error instanceof Error ? error.message : "unknown error"} (src-tauri/tauri.conf.json, app.security.csp)` });
      return { findings, notes };
    }
    const over = policy.scripts > RELEASE_BUDGET.scripts || policy.bytes > RELEASE_BUDGET.policyBytes;
    const figures = `${count(policy.scripts, "script file")} and ${count(policy.inlineScripts, "inline script")}, a policy of ${count(policy.bytes, "byte")} (budget: ${RELEASE_BUDGET.scripts} files, ${RELEASE_BUDGET.policyBytes.toLocaleString("en-GB")} bytes)`;
    if (policy.nonces.scripts || policy.nonces.styles) findings.push({ rule: "i", message: `index.html would get nonces (${policy.nonces.scripts} scripts, ${policy.nonces.styles} styles)` });
    if (over && !budget) findings.push({ rule: "i", message: `over the budget: ${figures}` });
    else if (over && budget) {
      notes.push(`budget: ${figures}; over it, allowed until ${budget.step}, phase ${budget.phase}`);
      if (strict) findings.push({ rule: "l", message: `the budget allowance (${budget.step}, phase ${budget.phase}) fails under --strict` });
    } else {
      notes.push(`budget: ${figures}: within it`);
      if (budget) findings.push({ rule: "i", message: `the budget allowance (${budget.step}) is stale: the policy is within the budget, so remove it from the exceptions` });
    }
  }
  return { findings, notes };
}

/**
 * Check (g): every server variable name in a file is traced to a module, and each such module is
 * listed with the name; no entry is stale.
 * @param {Map<string, Buffer>} files
 * @param {{ page: PageReport, worker: WorkerReport, deferred: readonly DeferredEntry[], strict: boolean, windows: boolean }} input
 * @returns {{ findings: Finding[], notes: string[] }}
 */
export function nameFindings(files, { page, worker, deferred, strict, windows }) {
  /** @type {Finding[]} */
  const findings = [];
  const names = page.names;
  const chunks = new Map([...page.chunks, ...worker.builds.flatMap((build) => build.chunks)].map((chunk) => [chunk.file, chunk]));
  /** Module (by key) → names its files hold, with the module's own spelling. */
  const held = new Map();
  for (const [file, bytes] of files) {
    const inFile = countNames(bytes.toString("latin1"), names);
    const chunk = chunks.get(file);
    if (!chunk) {
      const found = Object.keys(inFile);
      if (found.length) findings.push({ rule: "g", message: `${file} holds ${found.join(", ")}, which no module accounts for` });
      continue;
    }
    for (const [name, found] of Object.entries(inFile)) {
      const accounted = Object.values(chunk.names).reduce((sum, counts) => sum + (counts[name] ?? 0), 0);
      if (found > accounted) findings.push({ rule: "g", message: `${file} holds ${name} ${count(found, "time")}, and its modules account for ${accounted}` });
    }
    for (const [module, counts] of Object.entries(chunk.names)) {
      for (const name of Object.keys(counts)) {
        if (!inFile[name]) continue;
        const key = labelKey(module, windows);
        const entry = held.get(key) ?? { module, names: new Set() };
        entry.names.add(name);
        held.set(key, entry);
      }
    }
  }
  const entries = new Map(deferred.map((entry) => [labelKey(entry.module, windows), entry]));
  for (const [key, { module, names: holds }] of held) {
    const entry = entries.get(key);
    const unlisted = [...holds].filter((name) => !entry?.names.includes(name)).sort();
    if (GATE_MODULES.some((gate) => labelKey(gate, windows) === key)) findings.push({ rule: "d", message: `${module}, a test hook's gate, holds ${[...holds].sort().join(", ")}: its reads must fold away` });
    else if (!entry) findings.push({ rule: "g", message: `${module} holds ${unlisted.join(", ")}, and no DEFERRED entry lists the module` });
    else if (unlisted.length) findings.push({ rule: "g", message: `${module} holds ${unlisted.join(", ")}, which its DEFERRED entry does not list` });
  }
  for (const entry of deferred) {
    const holds = held.get(labelKey(entry.module, windows))?.names ?? new Set();
    const stale = entry.names.filter((name) => !holds.has(name));
    if (!holds.size) findings.push({ rule: "g", message: `the DEFERRED entry for ${entry.module} is stale: no file of the release build holds a name from it. Remove the entry` });
    else if (stale.length) findings.push({ rule: "g", message: `the DEFERRED entry for ${entry.module} is stale: the release build no longer holds ${stale.join(", ")} from it. Remove ${stale.length === 1 ? "that name" : "those names"}` });
    if (strict) findings.push({ rule: "l", message: `DEFERRED: ${entry.module} (${typeof entry.phase === "number" ? `phase ${entry.phase}` : entry.phase}) fails under --strict` });
  }
  const owners = new Map();
  for (const entry of deferred) {
    const owner = typeof entry.phase === "number" ? `phase ${entry.phase}` : entry.phase;
    owners.set(owner, (owners.get(owner) ?? 0) + 1);
  }
  const byOwner = [...owners].sort(([a], [b]) => (a.startsWith("phase") === b.startsWith("phase") ? a.localeCompare(b, "en", { numeric: true }) : a.startsWith("phase") ? -1 : 1));
  const notes = [`names: ${count(held.size, "module")} ${held.size === 1 ? "holds" : "hold"} server variable names; ${count(deferred.length, "DEFERRED entry", "DEFERRED entries")}${deferred.length ? ` (${byOwner.map(([owner, n]) => `${owner}: ${n}`).join(", ")})` : ""}`];
  return { findings, notes };
}

/**
 * Check (k): the shell binary holds no secret and none of the clock hook's names (HOOK_MARKERS), and
 * whether it carries the loopback origin.
 * @param {Buffer} bytes
 * @param {string} label
 * @param {readonly SecretValue[]} values
 * @returns {{ findings: Finding[], notes: string[] }}
 */
export function binaryFindings(bytes, label, values) {
  const findings = secretFindings(bytes, label, values, "k");
  for (const marker of HOOK_MARKERS) {
    if (occurrences(bytes, marker)) findings.push({ rule: "k", message: `${label} carries the native check's clock hook (${marker}): only a WebDriver build has it` });
  }
  const loopback = occurrences(bytes, LOOPBACK_ORIGIN);
  const notes = [
    loopback
      ? `${label} carries the loopback origin ${LOOPBACK_ORIGIN}: it talks to a local server; a distribution build sets UNIIVERSE_SERVER_ORIGIN (phase 16)`
      : `${label} does not carry the loopback origin ${LOOPBACK_ORIGIN}`,
  ];
  return { findings, notes };
}

/**
 * The scan, on the folders and files the options name.
 * @param {ScanOptions} options
 * @returns {{ findings: Finding[], notes: string[] }}
 */
export function scan(options) {
  /** @type {Finding[]} */
  const findings = [];
  /** @type {string[]} */
  const notes = [];
  for (const [file, what] of /** @type {const} */ ([
    [options.envExample, ".env.example"],
    [options.exceptions, "the exceptions file"],
    [options.tauriConfig, "src-tauri/tauri.conf.json"],
  ])) {
    if (!existsSync(file)) return { findings: [{ rule: "scan", message: `${what} is missing` }], notes };
  }
  const names = scannedNames(readFileSync(options.envExample, "utf8"));
  const { exceptions, findings: exceptionFindings } = readExceptions(readFileSync(options.exceptions, "utf8"), names, options.windows);
  findings.push(...exceptionFindings);
  if (!existsSync(options.dist) || !statSync(options.dist).isDirectory()) return { findings: [...findings, { rule: "dist", message: "no release build to scan: run pnpm build" }], notes };
  const files = readFolder(options.dist);
  notes.push(`${count(files.size, "file")}, ${count([...files.keys()].filter(isHashedScript).length, "script")}`);
  /** @type {{ report: PageReport | null, finding: Finding | null }} */
  const page = readReport(join(options.reports, `${RELEASE_FLAVOR}.json`), "page", RELEASE_FLAVOR);
  /** @type {{ report: WorkerReport | null, finding: Finding | null }} */
  const worker = readReport(join(options.reports, `${RELEASE_FLAVOR}-worker.json`), "worker", RELEASE_FLAVOR);
  for (const read of [page, worker]) if (read.finding) findings.push(read.finding);
  const values = secretValues(names, options.env, options.envDir);
  notes.push(`values: ${count(values.length, "variable value")} looked for`);
  const csp = /** @type {any} */ (JSON.parse(readFileSync(options.tauriConfig, "utf8")))?.app?.security?.csp;
  if (!page.report || !worker.report) return { findings, notes };
  if (JSON.stringify(page.report.names) !== JSON.stringify(names) || JSON.stringify(worker.report.names) !== JSON.stringify(names)) {
    findings.push({ rule: "report", message: "the build report counted other names than the scan looks for (.env.example changed since the build): rebuild" });
  }
  findings.push(...folderMismatch(files, page.report, worker.report, "the release build"));
  const fileResults = fileFindings(files, { page: page.report, worker: worker.report, values, csp, dist: options.dist, budget: exceptions.budget, strict: options.strict, windows: options.windows });
  const nameResults = nameFindings(files, { page: page.report, worker: worker.report, deferred: exceptions.deferred, strict: options.strict, windows: options.windows });
  findings.push(...fileResults.findings, ...nameResults.findings);
  notes.push(...fileResults.notes, ...nameResults.notes);

  if (options.parity) {
    /** @type {{ report: PageReport | null, finding: Finding | null }} */
    const testPage = readReport(join(options.reports, `${TEST_FLAVOR}.json`), "page", TEST_FLAVOR);
    /** @type {{ report: WorkerReport | null, finding: Finding | null }} */
    const testWorker = readReport(join(options.reports, `${TEST_FLAVOR}-worker.json`), "worker", TEST_FLAVOR);
    for (const read of [testPage, testWorker]) if (read.finding) findings.push({ ...read.finding, rule: "j" });
    if (!existsSync(options.testDist)) findings.push({ rule: "j", message: "no test build to compare: run pnpm build:test" });
    else if (testPage.report && testWorker.report) {
      findings.push(...folderMismatch(readFolder(options.testDist), testPage.report, testWorker.report, "the test build").map((finding) => ({ ...finding, rule: "j" })));
      const problems = parityProblems({ release: { page: page.report, worker: worker.report }, test: { page: testPage.report, worker: testWorker.report }, flavors: { release: RELEASE_FLAVOR, test: TEST_FLAVOR }, windows: options.windows });
      findings.push(...problems.map((message) => ({ rule: "j", message })));
      const modules = (/** @type {PageReport} */ report, /** @type {WorkerReport} */ workers) => Object.keys(report.modules).length + workers.builds.reduce((sum, build) => sum + Object.keys(build.modules).length, 0);
      notes.push(`parity: ${count(modules(page.report, worker.report), "module")} in the release flavor, ${count(modules(testPage.report, testWorker.report), "module")} in the test flavor; ${problems.length ? count(problems.length, "problem") : "the test flavor is the release flavor plus its test entries"}`);
    }
  }
  if (options.binary) {
    if (!existsSync(options.binary)) findings.push({ rule: "k", message: "no shell binary at the path given" });
    else {
      const results = binaryFindings(readFileSync(options.binary), baseName(options.binary.replaceAll("\\", "/")), values);
      findings.push(...results.findings);
      notes.push(...results.notes);
    }
  }
  return { findings, notes };
}

/**
 * The paths the scan reads when the command line names none: apps/desktop's own. So `pnpm build`
 * scans dist/, the folder `vite build` writes and `tauri build` embeds (build/config.test.ts holds
 * the three to one folder).
 * @param {string} desktop apps/desktop
 * @returns {Pick<ScanOptions, "dist" | "reports" | "exceptions" | "tauriConfig" | "envExample" | "envDir" | "testDist">}
 */
export function defaultPaths(desktop) {
  const repo = resolve(desktop, "../..");
  return {
    dist: join(desktop, "dist"),
    reports: join(desktop, "build-report"),
    exceptions: join(desktop, "build", "release-exceptions.json"),
    tauriConfig: join(desktop, "src-tauri", "tauri.conf.json"),
    envExample: join(repo, ".env.example"),
    envDir: repo,
    testDist: join(desktop, "dist-test"),
  };
}

/**
 * The command line: options, defaults (from apps/desktop), the scan, and what it prints.
 * @param {{ argv: readonly string[], desktop: string, env: Record<string, string | undefined>, print: (line: string) => void, windows: boolean, cwd?: string }} input
 * @returns {number} the exit code: 0 when the scan passes, 1 when it fails, 2 on a usage error
 */
export function run({ argv, desktop, env, print, windows, cwd = process.cwd() }) {
  /** @type {ScanOptions} */
  const options = {
    ...defaultPaths(desktop),
    parity: false,
    binary: null,
    strict: false,
    env,
    windows,
  };
  /** @type {Record<string, "dist" | "reports" | "exceptions" | "tauriConfig" | "envExample" | "envDir" | "testDist" | "binary">} */
  const valued = { "--dist": "dist", "--report": "reports", "--exceptions": "exceptions", "--tauri-config": "tauriConfig", "--env-example": "envExample", "--env-dir": "envDir", "--test-dist": "testDist", "--binary": "binary" };
  for (let i = 0; i < argv.length; i++) {
    const arg = /** @type {string} */ (argv[i]);
    if (arg === "--parity") options.parity = true;
    else if (arg === "--strict") options.strict = true;
    else if (arg in valued) {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--")) {
        print(`release scan: ${arg} needs a path`);
        return 2;
      }
      const key = /** @type {"dist" | "reports" | "exceptions" | "tauriConfig" | "envExample" | "envDir" | "testDist" | "binary"} */ (valued[arg]);
      options[key] = resolve(cwd, value);
    } else {
      print(`release scan: unknown option ${arg}. Options: --dist <dir>, --parity, --binary <file>, --strict (and --report, --exceptions, --tauri-config, --env-example, --env-dir, --test-dist)`);
      return 2;
    }
  }
  const shown = (/** @type {string} */ path) => {
    const from = relative(cwd, path).replaceAll("\\", "/");
    return from && !from.startsWith("..") ? from : path.replaceAll("\\", "/").split("/").pop() ?? path;
  };
  const { findings, notes } = scan(options);
  print(`release scan of ${shown(options.dist)}${options.parity ? `, with parity against ${shown(options.testDist)}` : ""}${options.binary ? `, and the shell ${shown(options.binary)}` : ""}${options.strict ? " (strict)" : ""}`);
  for (const note of notes) print(`  ${note}`);
  if (!findings.length) {
    print("release scan passed");
    return 0;
  }
  print(`release scan FAILED: ${count(findings.length, "finding")}`);
  for (const finding of findings) print(`  (${finding.rule}) ${finding.message}`);
  return 1;
}
