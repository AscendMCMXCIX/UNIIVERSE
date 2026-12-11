// @ts-check
import { createHash } from "node:crypto";
import { closeSync, lstatSync, openSync, readdirSync, readSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";

/*
  What the native check (scripts/native-check.mjs) writes and reads on the device itself, by the
  formulas the shell documents, so that it can seed the app's image cache and find what the app
  kept there without asking the app: the image cache's entries and folders (src-tauri/src/images/
  store.rs; its tests and server.rs's pin the same values as scripts/native-check-files.test.ts),
  the synthetic pictures the check's server answers with, and the download folder the check gives
  the app on Linux. Also how it looks for copies of a member's picture wherever the app or its web
  view could keep one (filesHolding), and how it removes the files it made in the member's own
  folders on Windows without stopping on one it cannot remove, or printing where it was
  (removeFiles). Plain ES module JavaScript, so the check imports it on node alone.
*/

/** The image cache's folder in the app's cache folder, and the layout's version under it (store.rs). */
export const IMAGE_CACHE = "image-cache";
export const IMAGE_LAYOUT = "v1";
/** An entry's header: "UNIIMG01", the type's byte, when it was fetched and the body's length (store.rs, HEADER). */
export const ENTRY_HEADER = 25;
/** The type's byte in an entry's header (src-tauri/src/images/check.rs, Kind::byte). */
export const IMAGE_KINDS = Object.freeze({ png: 1, jpeg: 2, gif: 3, webp: 4, svg: 5 });

/**
 * The first `chars` hexadecimal characters of SHA-256 over `parts`, joined by NUL bytes
 * (store.rs, digest_hex).
 * @param {readonly string[]} parts
 * @param {number} chars
 * @returns {string}
 */
export function digestHex(parts, chars) {
  const hash = createHash("sha256");
  parts.forEach((part, i) => {
    if (i > 0) hash.update(Buffer.from([0]));
    hash.update(Buffer.from(part, "utf8"));
  });
  return hash.digest("hex").slice(0, chars);
}

/**
 * An entry's key, its file's name before .img (store.rs, Key::of): the source's name ("ddragon",
 * "member", "branding") and the address the image is fetched from.
 * @param {string} source
 * @param {string} upstream
 */
export const imageKey = (source, upstream) => digestHex([source, upstream], 40);

/**
 * The folder of a session's member pictures, named after its token (server.rs, session_key): the
 * token itself is never written anywhere.
 * @param {string} token
 */
export const imageSession = (token) => digestHex(["uniiverse-image-session", token], 32);

/**
 * Where an entry is kept under the app's cache folder: v1/public/<key>.img, or for a member's
 * picture v1/private/<session>/<key>.img (store.rs).
 * @param {string} cacheFolder the app's cache folder (Tauri's app_cache_dir)
 * @param {string} key
 * @param {string | null} [session]
 */
export const imageEntryPath = (cacheFolder, key, session = null) =>
  join(cacheFolder, IMAGE_CACHE, IMAGE_LAYOUT, ...(session === null ? ["public"] : ["private", session]), `${key}.img`);

/**
 * An entry as the store keeps it: its 25-byte header ("UNIIMG01", the type's byte, fetched_at in
 * seconds and the body's length, both u64 little-endian), then the body (store.rs, Entry::header).
 * @param {keyof typeof IMAGE_KINDS} kind
 * @param {Uint8Array} body
 * @param {number} fetchedAt seconds since 1970
 * @returns {Buffer}
 */
export function imageEntry(kind, body, fetchedAt) {
  const header = Buffer.alloc(ENTRY_HEADER);
  header.write("UNIIMG01", 0, "latin1");
  header[8] = IMAGE_KINDS[kind];
  header.writeBigUInt64LE(BigInt(fetchedAt), 9);
  header.writeBigUInt64LE(BigInt(body.length), 17);
  return Buffer.concat([header, body]);
}

/** CRC-32 (ISO 3309, as PNG's chunks carry it). @param {Uint8Array} bytes */
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * A PNG of `width` x `height` pixels of one colour, made here: a synthetic picture, whose size
 * tells which one the page was shown.
 * @param {number} width
 * @param {number} height
 * @param {readonly [number, number, number]} [rgb]
 * @returns {Buffer}
 */
export function png(width, height, rgb = [0x2a, 0x6f, 0xd1]) {
  /** @param {string} type @param {Buffer} data */
  const chunk = (type, data) => {
    const named = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(named));
    return Buffer.concat([length, named, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  // 8 bits a sample, true colour, the standard compression, filter and no interlace.
  header[8] = 8;
  header[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => rgb).flat())]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
}

/**
 * The user-dirs.dirs that names `folder` as the download folder. The app saves a download there
 * (wry, webkitgtk/web_context.rs: dirs::download_dir()), which dirs-sys reads from
 * $XDG_CONFIG_HOME/user-dirs.dirs: an absolute path, in double quotes, escaped as a POSIX shell's
 * double quotes escape it. Without the file wry saves the download in the app's current directory,
 * so the check always writes one.
 * @param {string} folder an absolute path
 * @returns {string}
 */
export function userDirs(folder) {
  if (!folder.startsWith("/") || folder.includes("\n")) throw new Error("the download folder must be an absolute path on one line");
  return `XDG_DOWNLOAD_DIR="${folder.replace(/[\\"$`]/g, (c) => `\\${c}`)}"\n`;
}

// ---- Copies of a picture, wherever the app or its web view keeps files ----
/** How much of a file is read at a time while looking for a picture's bytes in it. */
const PIECE = 1 << 20;

/**
 * Whether the file at `path` holds `needle`'s bytes anywhere: read in pieces of PIECE bytes, each
 * after the last needle.length - 1 bytes of the one before, so that a copy across two pieces is
 * found and a large file costs no more memory than a piece.
 * @param {string} path
 * @param {Uint8Array} needle
 */
function holds(path, needle) {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(PIECE + needle.length - 1);
    let kept = 0;
    for (;;) {
      const read = readSync(fd, buffer, kept, PIECE, null);
      if (read === 0) return false;
      const end = kept + read;
      if (buffer.subarray(0, end).indexOf(needle) >= 0) return true;
      kept = Math.min(needle.length - 1, end);
      buffer.copy(buffer, 0, end - kept, end);
    }
  } finally {
    closeSync(fd);
  }
}

/** A file error's code ("an error" without one). @param {unknown} error */
const codeOf = (error) => {
  const code = /** @type {{ code?: unknown } | null} */ (error)?.code;
  return typeof code === "string" ? code : "an error";
};

/**
 * Every file under `roots` whose bytes hold `needle` (a picture's whole file, as a web view's cache
 * or a copy would keep it): each regular file in each folder, never through a link (a link may
 * point anywhere on the device), each once however the roots nest. A root that is not there holds
 * nothing. A file or folder that cannot be read (a running web view's locked files on Windows) is
 * counted in `unreadable`, never taken as holding nothing; one that went while the scan ran is not
 * counted. `files` is how many files were read.
 * @param {readonly string[]} roots
 * @param {Uint8Array} needle
 * @returns {{ holding: string[], files: number, unreadable: number }}
 */
export function filesHolding(roots, needle) {
  if (needle.length === 0) throw new Error("filesHolding needs bytes to look for");
  /** @type {string[]} */
  const holding = [];
  const visited = new Set();
  let files = 0;
  let unreadable = 0;
  /** @param {string} path @param {"folder" | "file" | null} known */
  const visit = (path, known) => {
    const key = resolve(path);
    if (visited.has(key)) return;
    visited.add(key);
    let kind = known;
    if (kind === null) {
      try {
        const stat = lstatSync(path);
        kind = stat.isDirectory() ? "folder" : stat.isFile() ? "file" : null;
      } catch (error) {
        if (codeOf(error) !== "ENOENT") unreadable += 1;
        return;
      }
      if (kind === null) return;
    }
    if (kind === "folder") {
      let entries;
      try {
        entries = readdirSync(path, { withFileTypes: true });
      } catch (error) {
        if (codeOf(error) !== "ENOENT") unreadable += 1;
        return;
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        visit(join(path, entry.name), entry.isDirectory() ? "folder" : entry.isFile() ? "file" : null);
      }
      return;
    }
    try {
      if (holds(path, needle)) holding.push(path);
      files += 1;
    } catch (error) {
      if (codeOf(error) !== "ENOENT") unreadable += 1;
    }
  };
  for (const root of roots) visit(root, null);
  return { holding: holding.sort(), files, unreadable };
}

/** The kinds of place a file that holds the picture can be in, as the output names them: never its path. */
export const HOLDER_KINDS = Object.freeze({
  entry: "the session's own entry",
  imageCache: "elsewhere in the image cache",
  webView: "the web view's profile",
  other: "elsewhere in the app's and the run's folders",
});

/**
 * How many of `holding` are in each kind of place: the session's own entry (the one file the
 * picture may be kept in while signed in), elsewhere in the image cache (its public, tmp or trash
 * folders, another session's), the web view's profile (on Windows msedgedriver's, outside the
 * app's folder), or anywhere else the scan looked. `caseless` compares paths as Windows does.
 * @param {readonly string[]} holding
 * @param {{ entry: string, imageCache: string, webViews?: readonly string[] }} places
 * @param {{ caseless?: boolean }} [options]
 * @returns {Record<keyof typeof HOLDER_KINDS, number>}
 */
export function holderKinds(holding, { entry, imageCache, webViews = [] }, { caseless = false } = {}) {
  /** @param {string} path */
  const norm = (path) => {
    const full = resolve(path);
    return caseless ? full.toLowerCase() : full;
  };
  /** @param {string} path @param {string} folder */
  const inside = (path, folder) => {
    const at = norm(folder);
    return path.startsWith(at.endsWith("/") || at.endsWith("\\") ? at : `${at}${at.includes("\\") ? "\\" : "/"}`);
  };
  const counts = { entry: 0, imageCache: 0, webView: 0, other: 0 };
  for (const file of holding.map(norm)) {
    if (file === norm(entry)) counts.entry += 1;
    else if (inside(file, imageCache)) counts.imageCache += 1;
    else if (webViews.some((folder) => inside(file, folder))) counts.webView += 1;
    else counts.other += 1;
  }
  return counts;
}

/**
 * The scan's account for the output: how many files it read (and could not), and how many hold the
 * picture, by kind of place. Counts and kinds only, never a path.
 * @param {{ holding: readonly string[], files: number, unreadable: number }} scan
 * @param {Record<keyof typeof HOLDER_KINDS, number>} kinds
 */
export function describeHolders(scan, kinds) {
  const where = /** @type {(keyof typeof HOLDER_KINDS)[]} */ (Object.keys(HOLDER_KINDS))
    .filter((kind) => kinds[kind] > 0)
    .map((kind) => `${kinds[kind]} ${HOLDER_KINDS[kind]}`);
  const unread = scan.unreadable ? `; ${scan.unreadable} more could not be read` : "";
  return scan.holding.length === 0 ? `none of ${scan.files} file(s) holds the picture${unread}` : `${scan.holding.length} of ${scan.files} file(s) hold the picture: ${where.join(", ")}${unread}`;
}

/**
 * Whether `folder` is a folder whose entries can be listed: a scan that found a web view's profile
 * but could not list it has not looked in it.
 * @param {string} folder
 */
export function listable(folder) {
  try {
    readdirSync(folder);
    return true;
  } catch {
    return false;
  }
}

// ---- Removing the check's own files ----
/** A path's last part, by either separator: a file's name without its folder, which on Windows names the member's account. @param {string} path */
export const nameOf = (path) => path.split(/[\\/]/).filter(Boolean).pop() ?? "";

/**
 * A file error as the output gives it: its code and the name of the file it was about, never its
 * folder (a path in the member's own folders names their account: C:\Users\<name>\...).
 * @param {unknown} error
 * @returns {string}
 */
export function fileError(error) {
  const path = /** @type {{ path?: unknown } | null} */ (error)?.path;
  return typeof path === "string" && path ? `${codeOf(error)} on ${nameOf(path)}` : codeOf(error);
}

/** The errors of a file that is in use on Windows (a web view or an antivirus holds it a moment): its removal is tried again. */
const IN_USE = new Set(["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"]);

/**
 * Removes each of `files` (one that is not there is fine) and never throws: a file in use is tried
 * again, up to `tries` times with a growing pause (`delay`, twice `delay`, ...), and each file that
 * still could not be removed is returned by its name and error code, never its folder. `remove` is
 * the removal itself (rmSync, which force makes silent for a missing file only).
 * @param {readonly string[]} files
 * @param {{ remove?: (file: string) => void, tries?: number, delay?: number }} [options]
 * @returns {Promise<{ name: string, code: string }[]>}
 */
export async function removeFiles(files, { remove = (file) => rmSync(file, { force: true }), tries = 6, delay = 200 } = {}) {
  /** @type {{ name: string, code: string }[]} */
  const left = [];
  for (const file of files) {
    for (let attempt = 1; ; attempt++) {
      try {
        remove(file);
        break;
      } catch (error) {
        if (IN_USE.has(codeOf(error)) && attempt < tries) {
          await new Promise((done) => setTimeout(done, delay * attempt));
          continue;
        }
        left.push({ name: nameOf(file), code: codeOf(error) });
        break;
      }
    }
  }
  return left;
}
