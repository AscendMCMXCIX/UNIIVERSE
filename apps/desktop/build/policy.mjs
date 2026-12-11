// @ts-check
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/*
  The content security policy the shell serves with the app's page, worked out from a built folder as
  Tauri 2 works it out, and the release build's budget for it. Plain ES module JavaScript, so the
  native check (scripts/native-check.mjs) and the release scan (scripts/release-scan.mjs) import it
  on node alone.

  What Tauri does (read in tauri-codegen 2.8.0, tauri-utils 2.11.0 and tauri 2.13.0):
    - at build time it hashes every .js and .mjs file of the embedded folder (embedded_assets.rs,
      CspHashes::add_if_applicable: by extension, as written), after turning CRLF and lone CR into LF
      (html2::normalize_script_for_csp), as 'sha256-<standard base64>', and sorts those hashes
      (embedded_assets.rs, "global_hashes");
    - it hashes each inline script of an HTML file, `script:not(:empty)`, the same way, in document
      order (context.rs, inject_script_hashes), and gives a nonce token to each `script[src^='http']`
      and each `style` element (html2::inject_nonce_token);
    - when it serves an HTML file, it takes tauri.conf.json's app.security.csp, adds 'self' to
      script-src unless the directive already holds it, then that request's nonces, the files' hashes
      and the page's own inline hashes (manager/mod.rs, set_csp and replace_csp_nonce), and sends
      the result as the Content-Security-Policy header of that response alone (protocol/tauri.rs);
    - its directives come out in a HashMap's order, which changes from run to run: policies are
      compared as sets of directives (samePolicy), never as text.
  A page with no remote script and no style element gets no nonce (the release scan refuses both);
  servedPolicy counts the elements that would get one, whose per-request values it cannot know.
*/

/**
 * The release build's budget: at most 24 script files, so the served policy (the 322 bytes of
 * tauri.conf.json's policy, plus 54 bytes per hash) stays within 2,048 bytes.
 */
export const RELEASE_BUDGET = Object.freeze({ scripts: 24, policyBytes: 2048 });

/**
 * A script's bytes as Tauri hashes them: CRLF and lone CR become LF (html2::normalize_script_for_csp).
 * @param {Uint8Array} bytes
 * @returns {Buffer}
 */
export function normalizeScriptForCsp(bytes) {
  const output = Buffer.alloc(bytes.length);
  let length = 0;
  for (let i = 0; i < bytes.length; i++) {
    const byte = /** @type {number} */ (bytes[i]);
    if (byte === 0x0d) {
      output[length++] = 0x0a;
      if (bytes[i + 1] === 0x0a) i++;
    } else {
      output[length++] = byte;
    }
  }
  return output.subarray(0, length);
}

/**
 * A script's source in a policy: 'sha256-<standard base64>' of its normalised bytes.
 * @param {Uint8Array | string} script a file's bytes, or an inline script's text
 */
export function scriptHash(script) {
  const bytes = typeof script === "string" ? Buffer.from(script, "utf8") : script;
  return `'sha256-${createHash("sha256").update(normalizeScriptForCsp(bytes)).digest("base64")}'`;
}

/**
 * @typedef {{ tag: "script" | "style", attributes: Record<string, string>, text: string }} HtmlElement
 */

/** @param {string} c */
const isSpace = (c) => c === " " || c === "\t" || c === "\n" || c === "\f" || c === "\r";

/**
 * The attributes of a start tag, from just after its name; and where the tag ends (after its `>`).
 * @param {string} html
 * @param {number} from
 * @returns {{ attributes: Record<string, string>, end: number }}
 */
function readAttributes(html, from) {
  /** @type {Record<string, string>} */
  const attributes = {};
  let i = from;
  while (i < html.length) {
    while (i < html.length && (isSpace(/** @type {string} */ (html[i])) || html[i] === "/")) i++;
    if (i >= html.length || html[i] === ">") return { attributes, end: i + 1 };
    let name = "";
    while (i < html.length && !isSpace(/** @type {string} */ (html[i])) && html[i] !== "/" && html[i] !== ">" && html[i] !== "=") name += html[i++];
    while (i < html.length && isSpace(/** @type {string} */ (html[i]))) i++;
    let value = "";
    if (html[i] === "=") {
      i++;
      while (i < html.length && isSpace(/** @type {string} */ (html[i]))) i++;
      const quote = html[i];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, i + 1);
        value = html.slice(i + 1, close < 0 ? html.length : close);
        i = close < 0 ? html.length : close + 1;
      } else {
        while (i < html.length && !isSpace(/** @type {string} */ (html[i])) && html[i] !== ">") value += html[i++];
      }
    }
    const key = name.toLowerCase();
    if (key && !(key in attributes)) attributes[key] = value;
  }
  return { attributes, end: html.length };
}

/**
 * The script and style elements of an HTML document, in order, each with its attributes and its
 * text. A reading of the HTML tokenizer's states that a built page holds: comments, doctypes, tags
 * with quoted attributes, and the raw text of script and style elements, which ends at the first
 * `</script` (or `</style`) followed by a space, `/` or `>`. (A script's escaped states, `<!--` with
 * a nested `<script>` inside a script, are not modelled: no built page holds them.)
 * @param {string} html
 * @returns {HtmlElement[]}
 */
export function htmlElements(html) {
  /** @type {HtmlElement[]} */
  const elements = [];
  let i = 0;
  while (i < html.length) {
    const open = html.indexOf("<", i);
    if (open < 0) break;
    if (html.startsWith("<!--", open)) {
      const close = html.indexOf("-->", open + 4);
      i = close < 0 ? html.length : close + 3;
      continue;
    }
    if (html[open + 1] === "!" || html[open + 1] === "?" || html[open + 1] === "/") {
      const close = html.indexOf(">", open + 1);
      i = close < 0 ? html.length : close + 1;
      continue;
    }
    const name = /^[A-Za-z][A-Za-z0-9-]*/.exec(html.slice(open + 1, open + 64))?.[0];
    if (!name) {
      i = open + 1;
      continue;
    }
    const { attributes, end } = readAttributes(html, open + 1 + name.length);
    const tag = name.toLowerCase();
    if (tag !== "script" && tag !== "style") {
      i = end;
      continue;
    }
    const closing = new RegExp(`</${tag}[\\t\\n\\f\\r />]`, "i");
    const match = closing.exec(html.slice(end));
    const textEnd = match ? end + match.index : html.length;
    elements.push({ tag, attributes, text: html.slice(end, textEnd) });
    const after = match ? html.indexOf(">", textEnd) : -1;
    i = after < 0 ? html.length : after + 1;
  }
  return elements;
}

/**
 * A directive's sources as Tauri holds them: a string from tauri.conf.json (CspDirectiveSources::Inline,
 * read as its space-separated parts) or a list (::List). They differ in one way: whether a source is
 * already there (CspDirectiveSources::contains).
 * @typedef {{ inline: boolean, sources: string[], text: string }} Directive
 */

/**
 * The policy's directives, in the order tauri.conf.json writes them, as Tauri reads app.security.csp
 * (tauri-utils config.rs, Csp): a whole policy as one string, or an object of directives whose
 * sources are a string or a list.
 * @param {unknown} csp
 * @returns {Map<string, Directive>}
 */
export function cspDirectives(csp) {
  /** @type {Map<string, Directive>} */
  const directives = new Map();
  if (typeof csp === "string") {
    for (const part of csp.split(";")) {
      const [name = "", ...sources] = part.trim().split(" ");
      directives.set(name, { inline: false, sources, text: sources.join(" ") });
    }
    return directives;
  }
  if (!csp || typeof csp !== "object" || Array.isArray(csp)) throw new Error("app.security.csp is neither a policy string nor an object of directives");
  for (const [name, value] of Object.entries(csp)) {
    if (typeof value === "string") directives.set(name, { inline: true, sources: value.split(" "), text: value });
    else if (Array.isArray(value) && value.every((source) => typeof source === "string")) directives.set(name, { inline: false, sources: [...value], text: value.join(" ") });
    else throw new Error(`app.security.csp's ${name} is neither a string nor a list of strings`);
  }
  return directives;
}

/**
 * Whether a directive holds a source, as Tauri asks it: a string directive by text, " 'self'" or
 * "'self' " (so a string that is only 'self' does not hold it), a list by its items.
 * @param {Directive} directive
 * @param {string} source
 */
function holds(directive, source) {
  return directive.inline ? directive.text.includes(`${source} `) || directive.text.includes(` ${source}`) : directive.sources.includes(source);
}

/**
 * The extension of a file name as Rust's Path::extension gives it: the text after the last dot, none
 * for a name that starts with its only dot.
 * @param {string} name
 */
export function extension(name) {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? null : name.slice(dot + 1);
}

/**
 * The files of a folder, at any depth, as paths with forward slashes from the folder, sorted. Links
 * are followed, as Tauri's walk of the folder follows them.
 * @param {string} dir
 * @returns {string[]}
 */
export function folderFiles(dir) {
  /** @param {string} at @param {string} prefix @returns {string[]} */
  const walk = (at, prefix) =>
    readdirSync(at).flatMap((name) => {
      const file = join(at, name);
      return statSync(file).isDirectory() ? walk(file, `${prefix}${name}/`) : [`${prefix}${name}`];
    });
  return walk(dir, "").sort();
}

/** The script files Tauri hashes: every file named .js or .mjs, exactly. @param {string} file */
export const isHashedScript = (file) => ["js", "mjs"].includes(extension(file.split("/").pop() ?? "") ?? "");

/**
 * A policy's directives as sets: each directive, by its name in lower case, with its sources sorted
 * and once each. Two policies are the same when these are.
 * @param {string} header
 * @returns {Record<string, string[]>}
 */
export function parsePolicy(header) {
  /** @type {Record<string, string[]>} */
  const sets = {};
  for (const part of header.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/).filter(Boolean);
    if (name) sets[name.toLowerCase()] = [...new Set([...(sets[name.toLowerCase()] ?? []), ...sources])].sort();
  }
  return Object.fromEntries(Object.entries(sets).sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * Whether two policies are the same, whatever the order of their directives and sources.
 * @param {string} a
 * @param {string} b
 */
export function samePolicy(a, b) {
  return JSON.stringify(parsePolicy(a)) === JSON.stringify(parsePolicy(b));
}

/**
 * What the served policy's connect-src must hold, and all it may hold. Every native command travels
 * by Tauri's IPC custom protocol: ipc://localhost on Linux, which `ipc:` lets through, and
 * http://ipc.localhost from WebView2, whose https://ipc.localhost (the main window uses the https
 * scheme) the same source lets through too, since CSP 3 lets an http source match its host over
 * https (Desktop run 48451022675): no https entry is needed. Without them Tauri falls back to
 * postMessage for the rest of the page's life, which no command's answer would show. Besides them
 * only the app's own origin; any other source would let the page's fetch() reach a server the native
 * side does not mediate.
 */
export const CONNECT_SRC = Object.freeze({
  required: Object.freeze(["ipc:", "http://ipc.localhost"]),
  allowed: Object.freeze(["'self'", "ipc:", "http://ipc.localhost"]),
});

/**
 * A directive's sources as a browser reads the policy: those of its first directive of that name (a
 * repeated one is ignored), or null when it has none.
 * @param {string} header
 * @param {string} name a directive's name, in lower case
 * @returns {string[] | null}
 */
export function directiveSources(header, name) {
  for (const part of header.split(";")) {
    const [directive, ...sources] = part.trim().split(/\s+/).filter(Boolean);
    if (directive?.toLowerCase() === name) return sources;
  }
  return null;
}

/**
 * What breaks the connect-src rule (CONNECT_SRC) in a policy: each IPC source its connect-src lacks
 * (all of them when it has none, and default-src would rule), then each source it holds beyond the
 * allowed ones. Empty when the policy keeps the rule.
 * @param {string} header a Content-Security-Policy header
 * @returns {string[]}
 */
export function connectSrcProblems(header) {
  const sources = directiveSources(header, "connect-src") ?? [];
  return [
    ...CONNECT_SRC.required.filter((source) => !sources.includes(source)).map((source) => `connect-src lacks ${source}`),
    ...sources.filter((source) => !CONNECT_SRC.allowed.includes(source)).map((source) => `connect-src holds ${source}`),
  ];
}

/**
 * @typedef {object} ServedPolicy
 * @property {string} header the Content-Security-Policy header, its directives in tauri.conf.json's order
 * @property {Record<string, string[]>} directives each directive's sources, in the order Tauri writes them
 * @property {Record<string, string[]>} sets the same as sets, to compare (parsePolicy)
 * @property {number} bytes the header's length in bytes
 * @property {number} scripts how many script files the folder holds, each hashed
 * @property {number} inlineScripts how many inline scripts index.html holds, each hashed
 * @property {{ scripts: number, styles: number }} nonces elements that would get a nonce of each request's own
 */

/**
 * The policy the shell serves with a built folder's index.html, given tauri.conf.json's
 * app.security.csp as it stands.
 * @param {string} distDir
 * @param {unknown} csp
 * @returns {ServedPolicy}
 */
export function servedPolicy(distDir, csp) {
  const directives = cspDirectives(csp);
  const files = folderFiles(distDir).filter(isHashedScript);
  const fileHashes = files.map((file) => scriptHash(readFileSync(join(distDir, ...file.split("/"))))).sort();
  const elements = htmlElements(readFileSync(join(distDir, "index.html"), "utf8"));
  const inline = elements.filter((element) => element.tag === "script" && element.text.length > 0).map((element) => scriptHash(element.text));
  const nonces = {
    scripts: elements.filter((element) => element.tag === "script" && (element.attributes.src ?? "").startsWith("http")).length,
    styles: elements.filter((element) => element.tag === "style").length,
  };
  const hashes = [...fileHashes, ...inline];
  if (hashes.length || nonces.scripts) {
    const scriptSrc = directives.get("script-src") ?? { inline: false, sources: [], text: "" };
    if (!holds(scriptSrc, "'self'")) scriptSrc.sources.push("'self'");
    scriptSrc.sources.push(...hashes);
    directives.set("script-src", scriptSrc);
  }
  const header = [...directives].map(([name, directive]) => `${name} ${directive.sources.join(" ")}`).join("; ");
  return {
    header,
    directives: Object.fromEntries([...directives].map(([name, directive]) => [name, [...directive.sources]])),
    sets: parsePolicy(header),
    bytes: Buffer.byteLength(header, "utf8"),
    scripts: files.length,
    inlineScripts: inline.length,
    nonces,
  };
}

/**
 * Whether a served policy keeps to a budget: its script files, and its header's bytes.
 * @param {Pick<ServedPolicy, "scripts" | "bytes">} policy
 * @param {{ scripts: number, policyBytes: number }} [budget]
 */
export function withinBudget(policy, budget = RELEASE_BUDGET) {
  return policy.scripts <= budget.scripts && policy.bytes <= budget.policyBytes;
}
