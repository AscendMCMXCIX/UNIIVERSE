/*
  The local mode's scans (PLAN-phase8 8c, applying K8 and local-protection.md §3.13; desktop-session.md
  §3.19, "Where the D4 #5 scans look"). A check makes markers random per run (newMarker), puts them
  where a member's data would go (a username, a display name, a visited path, a token), and once
  every process of the app has exited, scanForMarkers reads every file of the places it names and
  counts the files that hold each marker in any of four encodings:
  - UTF-8, as JSON, LevelDB's values and most caches keep text;
  - UTF-16LE, as Windows APIs, SQLite's UTF-16 databases and Chromium's local storage keep it;
  - percent-encoding, as an address keeps it (encodeURIComponent's, with lower-case hexadecimal too,
    and a form's + for a space);
  - base64url, as a cookie or a token carries bytes, with base64's own alphabet beside it: a marker
    inside encoded bytes shows as one of three cores, one per offset of its first byte in a group of
    three, each made of the marker's own bits only (encodedForms).
  The scan never follows a link (a link may point anywhere on the device; a junction is one, while a
  volume mounted at a folder is that folder), reads each file once however the places nest, can limit
  a place to files written since the run started (%TEMP%), and counts a file it cannot read apart:
  never as holding nothing. What it says is counts and booleans: never a marker, never a path.

  A desktop token is never the check's to know: the app reads it from its credential, which the
  check never reads, and the recording keeps no header's value. So scanForTokens looks for its shape
  instead (DESKTOP_TOKEN: d1. and 43 base64url characters, server.md §3.3), in the same four
  encodings and the same places, walked the same way (LM4; server.md R2, SC12).
*/
import { randomBytes } from "node:crypto";
import { closeSync, lstatSync, openSync, readdirSync, readSync } from "node:fs";
import { join, relative, resolve } from "node:path";

/** The encodings every marker is searched in, as the plan names them. */
export const ENCODINGS = Object.freeze(["utf8", "utf16le", "percent", "base64url"]);
/** The hexadecimal digits of a marker's randomness (96 bits). */
export const MARKER_LENGTH = 24;
/** The shortest text a scan searches for: shorter ones could match by chance in a large folder. */
const SHORTEST = 16;
/** How much of a file is read at a time. */
const PIECE = 64 * 1024;
/** node:fs's own calls, unless a test gives others. */
const FILE_SYSTEM = Object.freeze({ lstatSync, readdirSync, openSync, readSync, closeSync });
/** A desktop token's shape (server.md §3.3; server-check.mjs's DESKTOP_TOKEN_TEXT): d1. and 43 base64url characters. */
export const DESKTOP_TOKEN = /d1\.[A-Za-z0-9_-]{43}/;
/** How much of the piece before a token scan keeps with each read: more than any of a token's forms is long (its percent-encoding, 138 bytes), so that a form across two reads is found. */
const TOKEN_OVERLAP = 4096;

/**
 * A marker made for the run: `kind` (a few letters, saying what it marks, never printed with it) and
 * MARKER_LENGTH hexadecimal digits of randomness. Letters and digits only, so that the app and the
 * server keep it as it is wherever it goes.
 * @param {string} kind
 * @param {(size: number) => Buffer} [random]
 */
export function newMarker(kind, random = randomBytes) {
  if (!/^[a-z]{1,12}$/i.test(kind)) throw new Error("a marker's kind is 1 to 12 ASCII letters");
  return `${kind}${random(MARKER_LENGTH / 2).toString("hex")}`;
}

/**
 * A marker in letters only: newMarker's, with each hexadecimal digit written as a letter from a to p
 * (0 as a, f as p). A word no dictionary holds and no spellchecker skips for its digits, so that a
 * field holding it is marked misspelled (LM23's menu, RV-G2-B1).
 * @param {string} kind
 * @param {(size: number) => Buffer} [random]
 */
export function newLetterMarker(kind, random = randomBytes) {
  const marker = newMarker(kind, random);
  return kind + marker.slice(kind.length).replace(/[0-9a-f]/g, (digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)));
}

/**
 * The base64 characters that hold `bytes` alone when they start `shift` bytes into a group of
 * three: base64's character j holds the bits 6j to 6j + 5 of what was encoded, so a character holds
 * only the marker's bits from ceil(8 * shift / 6) to floor(8 * (shift + length) / 6) - 1.
 * @param {Buffer} bytes
 * @param {0 | 1 | 2} shift
 * @param {"base64" | "base64url"} alphabet
 */
function base64Core(bytes, shift, alphabet) {
  const text = Buffer.concat([Buffer.alloc(shift), bytes]).toString(alphabet);
  return text.slice(Math.ceil((8 * shift) / 6), Math.floor((8 * (shift + bytes.length)) / 6));
}

/**
 * Every form of `text` a scan looks for, each once (a form two encodings share counts under the
 * first): its UTF-8 and UTF-16LE bytes; encodeURIComponent's percent-encoding, with lower-case
 * hexadecimal and with a form's + for a space; and base64url's and base64's cores at each of the
 * three offsets (base64Core).
 * @param {string} text
 * @returns {{ encoding: (typeof ENCODINGS)[number], bytes: Buffer }[]}
 */
export function encodedForms(text) {
  if (text.length < SHORTEST) throw new Error(`a scan searches for texts of at least ${SHORTEST} characters`);
  /** @type {{ encoding: (typeof ENCODINGS)[number], bytes: Buffer }[]} */
  const forms = [];
  /** @param {(typeof ENCODINGS)[number]} encoding @param {Buffer} bytes */
  const add = (encoding, bytes) => {
    if (bytes.length > 0 && !forms.some((form) => form.bytes.equals(bytes))) forms.push({ encoding, bytes });
  };
  const utf8 = Buffer.from(text, "utf8");
  add("utf8", utf8);
  add("utf16le", Buffer.from(text, "utf16le"));
  const percent = encodeURIComponent(text);
  add("percent", Buffer.from(percent));
  add("percent", Buffer.from(percent.replace(/%[0-9A-F]{2}/g, (hex) => hex.toLowerCase())));
  add("percent", Buffer.from(new URLSearchParams({ q: text }).toString().slice(2)));
  for (const shift of /** @type {const} */ ([0, 1, 2])) {
    for (const alphabet of /** @type {const} */ (["base64url", "base64"])) add("base64url", Buffer.from(base64Core(utf8, shift, alphabet)));
  }
  return forms;
}

/** A file error's code ("an error" without one). @param {unknown} error */
const codeOf = (error) => {
  const code = /** @type {{ code?: unknown } | null} */ (error)?.code;
  return typeof code === "string" ? code : "an error";
};

/**
 * The needles of one file that are in it: read in pieces of PIECE bytes, each after the last
 * (longest needle - 1) bytes of the one before, so that a needle across two pieces is found.
 * @param {string} path
 * @param {Buffer[]} needles
 * @param {typeof FILE_SYSTEM} fs
 * @returns {Set<number>} the indexes of the needles found
 */
function needlesIn(path, needles, fs) {
  const longest = Math.max(...needles.map((needle) => needle.length));
  /** @type {Set<number>} */
  const found = new Set();
  const fd = fs.openSync(path, "r");
  try {
    const buffer = Buffer.alloc(PIECE + longest - 1);
    let kept = 0;
    for (;;) {
      const read = fs.readSync(fd, buffer, kept, PIECE, null);
      if (read === 0) return found;
      const end = kept + read;
      const window = buffer.subarray(0, end);
      needles.forEach((needle, i) => {
        if (!found.has(i) && window.indexOf(needle) >= 0) found.add(i);
      });
      if (found.size === needles.length) return found;
      kept = Math.min(longest - 1, end);
      buffer.copy(buffer, 0, end - kept, end);
    }
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * @typedef {{ path: string, place: string, newerThan?: number, except?: readonly string[] }} Place
 *   a folder to scan, the words that name it in the output (never its path), and, for a place such
 *   as %TEMP%, the time (ms) before which a file's last write leaves it out; the folders under it
 *   the scan never enters (`except`, by their full paths)
 * @typedef {{ name: string, text: string }} Marker
 *   a marker's name, which the output may print, and its text, which it never prints
 * @typedef {{ marker: string, encoding: string, place: string, files: number }} Found
 * @typedef {{ place: string, path: string }} Holder
 *   a file that held a marker: its place's words, and its path under the place
 * @typedef {{ files: number, older: number, unreadable: number, codes: Record<string, number>,
 *   holding: number, found: Found[], byMarker: Record<string, number>, markers: number,
 *   unfinished: boolean, holders?: Record<string, Holder[]> }} MarkerScan
 */

/**
 * Walks every regular file of `places`, never through a link, each once however the places nest
 * (the first place that reaches a file names it), and hands each to `read` (its place and path),
 * which reads it or throws. A place that is not there holds nothing. A file or folder that cannot be
 * read is counted in `unreadable`, by its error's code; one that went while the walk ran is not
 * counted. A file of a place with `newerThan` last written before it is counted in `older` and not
 * read; a folder a place's `except` names (in any case with `caseless`) is never entered. With
 * `deadline` (a time, ms), the walk stops there, and says it did not finish.
 * @param {readonly Place[]} places
 * @param {{ fs: typeof FILE_SYSTEM, caseless: boolean, deadline: number }} options
 * @param {(place: Place, path: string) => void} read
 */
function walkFiles(places, { fs, caseless, deadline }, read) {
  /** @type {Record<string, number>} */
  const codes = {};
  const visited = new Set();
  let files = 0;
  let older = 0;
  let unreadable = 0;
  let unfinished = false;
  /** @param {string} path */
  const keyOf = (path) => (caseless ? resolve(path).toLowerCase() : resolve(path));
  /** @param {unknown} error */
  const notRead = (error) => {
    const code = codeOf(error);
    if (code === "ENOENT") return;
    unreadable += 1;
    codes[code] = (codes[code] ?? 0) + 1;
  };
  /**
   * @param {Place} place
   * @param {string} path
   * @param {"folder" | "file" | null} known
   */
  const visit = (place, path, known) => {
    const key = keyOf(path);
    if (visited.has(key)) return;
    visited.add(key);
    if (Date.now() > deadline) {
      unfinished = true;
      return;
    }
    let kind = known;
    if (kind === null) {
      try {
        const stat = fs.lstatSync(path);
        kind = stat.isDirectory() ? "folder" : stat.isFile() ? "file" : null;
      } catch (error) {
        notRead(error);
        return;
      }
      if (kind === null) return;
    }
    if (kind === "folder") {
      if (place.except?.some((folder) => keyOf(folder) === key)) return;
      let entries;
      try {
        entries = fs.readdirSync(path, { withFileTypes: true });
      } catch (error) {
        notRead(error);
        return;
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        visit(place, join(path, entry.name), entry.isDirectory() ? "folder" : entry.isFile() ? "file" : null);
      }
      return;
    }
    try {
      if (place.newerThan !== undefined && fs.lstatSync(path).mtimeMs < place.newerThan) {
        older += 1;
        return;
      }
      read(place, path);
      files += 1;
    } catch (error) {
      notRead(error);
    }
  };
  for (const place of places) visit(place, place.path, null);
  return { files, older, unreadable, codes, unfinished };
}

/**
 * Every file under `places` that holds a marker, in any of its forms (encodedForms), each file
 * walked as walkFiles walks it. With `holders`, each file that held a marker is named by its place
 * and its path under the place (the calibration's record alone asks for it: never a check's
 * verdict). With `deadline` (a time, ms), the scan stops there, and says it did not finish.
 * @param {readonly Place[]} places
 * @param {readonly Marker[]} markers
 * @param {{ fs?: typeof FILE_SYSTEM, holders?: boolean, caseless?: boolean, deadline?: number }} [options]
 * @returns {MarkerScan}
 */
export function scanForMarkers(places, markers, { fs = FILE_SYSTEM, holders = false, caseless = false, deadline = Number.POSITIVE_INFINITY } = {}) {
  if (markers.length === 0) throw new Error("a scan needs at least one marker");
  const needles = markers.flatMap((marker, m) => encodedForms(marker.text).map((form) => ({ marker: m, encoding: form.encoding, bytes: form.bytes })));
  const bytes = needles.map((needle) => needle.bytes);
  /** @type {Map<string, number>} files by marker, encoding and place */
  const counts = new Map();
  /** @type {number[]} files holding each marker */
  const perMarker = markers.map(() => 0);
  let holding = 0;
  /** @type {Record<string, Holder[]>} */
  const held = Object.fromEntries(markers.map((marker) => [marker.name, []]));
  const walked = walkFiles(places, { fs, caseless, deadline }, (place, path) => {
    const found = needlesIn(path, bytes, fs);
    if (found.size === 0) return;
    holding += 1;
    /** @type {Set<string>} */
    const pairs = new Set();
    /** @type {Set<number>} */
    const holds = new Set();
    for (const i of found) {
      const needle = needles[i];
      if (!needle) continue;
      holds.add(needle.marker);
      pairs.add(`${needle.marker}\u0000${needle.encoding}`);
    }
    for (const pair of pairs) {
      const countKey = `${pair}\u0000${place.place}`;
      counts.set(countKey, (counts.get(countKey) ?? 0) + 1);
    }
    for (const m of holds) {
      perMarker[m] = (perMarker[m] ?? 0) + 1;
      const name = markers[m]?.name;
      if (holders && name !== undefined) held[name]?.push({ place: place.place, path: relative(place.path, path) });
    }
  });
  /** @type {Found[]} */
  const found = [...counts.entries()].map(([countKey, count]) => {
    const [m, encoding, place] = countKey.split("\u0000");
    return { marker: markers[Number(m)]?.name ?? "?", encoding: encoding ?? "?", place: place ?? "?", files: count };
  });
  const byMarker = Object.fromEntries(markers.map((marker, m) => [marker.name, perMarker[m] ?? 0]));
  return {
    files: walked.files,
    older: walked.older,
    unreadable: walked.unreadable,
    codes: walked.codes,
    holding,
    found,
    byMarker,
    markers: markers.length,
    unfinished: walked.unfinished,
    ...(holders ? { holders: held } : {}),
  };
}

/**
 * How long the scan after the app's exit reads again while something could not be read (RV-X-A7):
 * a file the app's last process held as it exited, or one another program holds for a moment (an
 * indexer, a scanner), is read once it is free. imageSignOut's last scan waits as long (TESTING.md
 * §4, M1-VER-2).
 */
export const AFTER_EXIT_READ_WITHIN = 10_000;

/**
 * The scan made once every process of the app has exited, where a file that cannot be read may hold
 * a marker (RV-X-A7; LM23's and LM24's rule). `scan` is made again, once a second, while it found no
 * marker and something could not be read or the walk did not finish, until `within` ms have passed.
 * The last scan is the answer: a check that claims a marker is found nowhere fails on its unread
 * files or its unfinished walk. A marker found is the answer at once.
 * @param {() => MarkerScan} scan
 * @param {{ within?: number, now?: () => number, sleep?: (ms: number) => Promise<void> }} [options]
 * @returns {Promise<{ scan: MarkerScan, scans: number }>}
 */
export async function scanAfterExit(scan, { within = AFTER_EXIT_READ_WITHIN, now = Date.now, sleep = (ms) => new Promise((done) => setTimeout(done, ms)) } = {}) {
  const by = now() + within;
  let last = scan();
  let scans = 1;
  const again = () => !Object.values(last.byMarker).some((files) => files > 0) && (last.unreadable > 0 || last.unfinished);
  while (again() && now() < by) {
    await sleep(1000);
    last = scan();
    scans += 1;
  }
  return { scan: last, scans };
}

/**
 * A scan in words: counts and booleans only, never a marker or a path. Each marker found is named
 * with how many files held it, and each place and encoding it was found in.
 * @param {MarkerScan} scan
 */
export function describeScan(scan) {
  const named = Object.entries(scan.byMarker).filter(([, count]) => count > 0);
  const read = `${scan.files} file(s) read${scan.older ? `, ${scan.older} older than the run left out` : ""}`;
  const unread = `${scan.unreadable ? `; ${scan.unreadable} could not be read (${Object.entries(scan.codes).map(([code, count]) => `${code} ${count}`).join(", ")})` : ""}${scan.unfinished ? "; the scan stopped at its deadline, unfinished" : ""}`;
  if (named.length === 0) return `none of ${scan.markers} marker(s) found in ${read}${unread}`;
  const where = named.map(([name, count]) => {
    const at = scan.found.filter((found) => found.marker === name).map((found) => `${found.place} as ${found.encoding} ${found.files}`);
    return `${name}: ${count} file(s) (${at.join(", ")})`;
  });
  return `${named.length} of ${scan.markers} marker(s) found in ${scan.holding} of ${read}${unread}: ${where.join("; ")}`;
}

// ---- A desktop token's shape (LM4) ----
/**
 * The encodings in which `text` holds a desktop token's shape (DESKTOP_TOKEN): as the text itself
 * ("utf8"); once its percent-escapes are decoded, in upper or lower case ("percent"); and inside
 * base64url or base64 it carries ("base64url": each run of 60 or more of their characters, decoded
 * from each of its first four characters, so whichever offset the token's bytes started at). A
 * token's own characters are all unreserved, so encodeURIComponent leaves it as it is: the percent
 * form is an escaped one, a dot or any character. Self-contained: native-check.mjs runs its own
 * source in the window's document, so it closes over nothing of this module.
 * @param {string} text
 * @returns {string[]}
 */
export function tokenFormsInText(text) {
  const shape = /d1\.[A-Za-z0-9_-]{43}/g;
  const count = (/** @type {string} */ seen) => (seen.match(shape) ?? []).length;
  const forms = [];
  const plain = count(text);
  if (plain > 0) forms.push("utf8");
  if (text.includes("%") && count(text.replace(/%([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))) > plain) forms.push("percent");
  const carried = (text.match(/[A-Za-z0-9+/_-]{60,}/g) ?? []).some((run) => {
    const standard = run.replace(/-/g, "+").replace(/_/g, "/");
    for (let start = 0; start < 4; start += 1) {
      const part = standard.slice(start);
      // Its last group whole: padded as base64 pads it, or one character dropped where none could be.
      const rest = part.length % 4;
      try {
        if (count(atob(rest === 0 ? part : rest === 1 ? part.slice(0, -1) : `${part}${"=".repeat(4 - rest)}`)) > 0) return true;
      } catch {
        // Not base64 from this character: the next one.
      }
    }
    return false;
  });
  if (carried) forms.push("base64url");
  return forms;
}

/**
 * The encodings in which `bytes` hold a desktop token's shape: tokenFormsInText's, of the bytes read
 * as Latin-1 (a token is ASCII, so its UTF-8 bytes read as themselves), and "utf16le" when the bytes
 * read as UTF-16LE from either of their first two bytes hold any of them. In ENCODINGS' order.
 * @param {Buffer} bytes
 * @returns {string[]}
 */
export function tokenFormsInBytes(bytes) {
  const forms = new Set(tokenFormsInText(bytes.toString("latin1")));
  for (const shift of [0, 1]) {
    const end = bytes.length - ((bytes.length - shift) % 2);
    if (end - shift >= 92 && tokenFormsInText(bytes.subarray(shift, end).toString("utf16le")).length > 0) forms.add("utf16le");
  }
  return ENCODINGS.filter((encoding) => forms.has(encoding));
}

/**
 * The encodings in which one file holds a desktop token's shape: read in pieces of PIECE bytes, each
 * after the last TOKEN_OVERLAP bytes of the one before, so that a form across two pieces is found.
 * @param {string} path
 * @param {typeof FILE_SYSTEM} fs
 * @returns {Set<string>}
 */
function tokenFormsIn(path, fs) {
  /** @type {Set<string>} */
  const found = new Set();
  const fd = fs.openSync(path, "r");
  try {
    const buffer = Buffer.alloc(PIECE + TOKEN_OVERLAP);
    let kept = 0;
    for (;;) {
      const read = fs.readSync(fd, buffer, kept, PIECE, null);
      if (read === 0) return found;
      const end = kept + read;
      for (const form of tokenFormsInBytes(buffer.subarray(0, end))) found.add(form);
      if (found.size === ENCODINGS.length) return found;
      kept = Math.min(TOKEN_OVERLAP, end);
      buffer.copy(buffer, 0, end - kept, end);
    }
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * @typedef {{ encoding: string, place: string, files: number }} TokenFound
 * @typedef {{ files: number, older: number, unreadable: number, codes: Record<string, number>,
 *   holding: number, found: TokenFound[], unfinished: boolean }} TokenScan
 */

/**
 * Every file under `places` that holds a desktop token's shape, in any of the four encodings
 * (tokenFormsInBytes), each file walked as scanForMarkers walks it (walkFiles): never through a link,
 * each once, a file it cannot read counted apart, a place's `newerThan` and `except` kept. The files
 * that held one, by encoding and place.
 * @param {readonly Place[]} places
 * @param {{ fs?: typeof FILE_SYSTEM, caseless?: boolean, deadline?: number }} [options]
 * @returns {TokenScan}
 */
export function scanForTokens(places, { fs = FILE_SYSTEM, caseless = false, deadline = Number.POSITIVE_INFINITY } = {}) {
  /** @type {Map<string, number>} files by encoding and place */
  const counts = new Map();
  let holding = 0;
  const walked = walkFiles(places, { fs, caseless, deadline }, (place, path) => {
    const forms = tokenFormsIn(path, fs);
    if (forms.size === 0) return;
    holding += 1;
    for (const encoding of forms) {
      const key = `${encoding}\u0000${place.place}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  });
  const found = [...counts.entries()].map(([key, files]) => {
    const [encoding, place] = key.split("\u0000");
    return { encoding: encoding ?? "?", place: place ?? "?", files };
  });
  return { files: walked.files, older: walked.older, unreadable: walked.unreadable, codes: walked.codes, holding, found, unfinished: walked.unfinished };
}

/**
 * A token scan in words: counts, encodings and places only, never a token or a path.
 * @param {TokenScan} scan
 */
export function describeTokenScan(scan) {
  const read = `${scan.files} file(s) read${scan.older ? `, ${scan.older} older than the run left out` : ""}`;
  const unread = `${scan.unreadable ? `; ${scan.unreadable} could not be read (${Object.entries(scan.codes).map(([code, count]) => `${code} ${count}`).join(", ")})` : ""}${scan.unfinished ? "; the scan stopped at its deadline, unfinished" : ""}`;
  if (scan.holding === 0) return `no token's shape, in any of the ${ENCODINGS.length} encodings, in ${read}${unread}`;
  return `a token's shape found in ${scan.holding} of ${read}${unread}: ${scan.found.map((found) => `${found.place} as ${found.encoding} ${found.files}`).join(", ")}`;
}
