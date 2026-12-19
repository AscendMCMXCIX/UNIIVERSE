// @ts-check
import { createHash } from "node:crypto";
import { closeSync, lstatSync, openSync, readdirSync, readSync, rmSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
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
 * The file system filesHolding reads: node:fs's own functions unless it is given others (a test's,
 * which fail as a running web view's files do on Windows).
 */
const FILE_SYSTEM = Object.freeze({ lstatSync, readdirSync, openSync, readSync, closeSync });

/**
 * Whether the file at `path` holds `needle`'s bytes anywhere: read in pieces of PIECE bytes, each
 * after the last needle.length - 1 bytes of the one before, so that a copy across two pieces is
 * found and a large file costs no more memory than a piece.
 * @param {string} path
 * @param {Uint8Array} needle
 */
function holds(path, needle, fs = FILE_SYSTEM) {
  const fd = fs.openSync(path, "r");
  try {
    const buffer = Buffer.alloc(PIECE + needle.length - 1);
    let kept = 0;
    for (;;) {
      const read = fs.readSync(fd, buffer, kept, PIECE, null);
      if (read === 0) return false;
      const end = kept + read;
      if (buffer.subarray(0, end).indexOf(needle) >= 0) return true;
      kept = Math.min(needle.length - 1, end);
      buffer.copy(buffer, 0, end - kept, end);
    }
  } finally {
    fs.closeSync(fd);
  }
}

/** A file error's code ("an error" without one). @param {unknown} error */
const codeOf = (error) => {
  const code = /** @type {{ code?: unknown } | null} */ (error)?.code;
  return typeof code === "string" ? code : "an error";
};

/**
 * A file or folder the scan could not read (M1-VER-2): the root it was found under (its index in the
 * roots), its path under that root, by "/" ("" for the root itself), whether it is a file or a
 * folder (null when not even its kind could be read), a file's size (lstat reads it even while
 * another process holds the file open; null when it cannot), and the error's code.
 * @typedef {{ root: number, path: string, kind: "file" | "folder" | null, size: number | null, code: string }} Unread
 */

/**
 * Every file under `roots` whose bytes hold `needle` (a picture's whole file, as a web view's cache
 * or a copy would keep it): each regular file in each folder, never through a link (a link may
 * point anywhere on the device), each once however the roots nest. A root that is not there holds
 * nothing. A file or folder that cannot be read (a running web view's locked files on Windows: open
 * fails with EBUSY; a folder that refuses its listing) is reported in `unread`, with its size and
 * its path under its root, and counted in `unreadable`: never taken as holding nothing. One that
 * went while the scan ran is not counted. `files` is how many files were read. `fs` is the file
 * system read, node:fs's own unless given.
 * @param {readonly string[]} roots
 * @param {Uint8Array} needle
 * @param {Pick<typeof import("node:fs"), "lstatSync" | "readdirSync" | "openSync" | "readSync" | "closeSync">} [fs]
 * @returns {{ holding: string[], files: number, unreadable: number, unread: Unread[] }}
 */
export function filesHolding(roots, needle, fs = FILE_SYSTEM) {
  if (needle.length === 0) throw new Error("filesHolding needs bytes to look for");
  /** @type {string[]} */
  const holding = [];
  /** @type {Unread[]} */
  const unread = [];
  const visited = new Set();
  let files = 0;
  /**
   * @param {number} root the index of the root it was found under
   * @param {string} path
   * @param {"folder" | "file" | null} known
   */
  const visit = (root, path, known) => {
    const key = resolve(path);
    if (visited.has(key)) return;
    visited.add(key);
    /** @param {unknown} error @param {"file" | "folder" | null} kind */
    const notRead = (error, kind) => {
      const code = codeOf(error);
      if (code === "ENOENT") return;
      let size = null;
      if (kind === "file") {
        try {
          size = fs.lstatSync(path).size;
        } catch {
          // Gone, or not even its size can be read.
        }
      }
      unread.push({ root, path: relative(roots[root], path).split(sep).join("/"), kind, size, code });
    };
    let kind = known;
    if (kind === null) {
      try {
        const stat = fs.lstatSync(path);
        kind = stat.isDirectory() ? "folder" : stat.isFile() ? "file" : null;
      } catch (error) {
        notRead(error, null);
        return;
      }
      if (kind === null) return;
    }
    if (kind === "folder") {
      let entries;
      try {
        entries = fs.readdirSync(path, { withFileTypes: true });
      } catch (error) {
        notRead(error, "folder");
        return;
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        visit(root, join(path, entry.name), entry.isDirectory() ? "folder" : entry.isFile() ? "file" : null);
      }
      return;
    }
    try {
      if (holds(path, needle, fs)) holding.push(path);
      files += 1;
    } catch (error) {
      notRead(error, "file");
    }
  };
  roots.forEach((root, i) => visit(i, root, null));
  unread.sort((a, b) => a.root - b.root || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { holding: holding.sort(), files, unreadable: unread.length, unread };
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

/** How many of the files and folders the scan could not read its account names; the rest it counts. */
export const UNREAD_NAMED = 20;

/**
 * Whether what the scan could not read might hold the picture: a folder it could not list, a file
 * at least the picture's length, or one whose size or kind is unknown. A file smaller than the
 * picture cannot hold its bytes.
 * @param {Unread} entry
 * @param {number} pictureLength
 */
export const mightHold = (entry, pictureLength) => !(entry.kind === "file" && entry.size !== null && entry.size < pictureLength);

/**
 * A path under a root as the output gives it: its runs of 16 or more hexadecimal characters (a
 * session's folder of pictures, named after its token's digest; a cache's own key) as <hex>.
 * @param {string} path
 */
const anonymous = (path) => (path === "" ? "(the folder itself)" : path.replace(/[0-9a-f]{16,}/gi, "<hex>"));

/**
 * The scan's account for the output: how many files it read, how many hold the picture, by kind of
 * place, and what it could not read (M1-VER-2): how many, whether each is a file smaller than the
 * picture, which none of them can hold, and UNREAD_NAMED of them at most (those that may hold it
 * first), each by its place (`places`, the roots' names), its path under its root (Chromium's own
 * stores, the image cache's folders, the check's files; never a folder above the root, which on
 * Windows names the account), its size and its error's code.
 * @param {{ holding: readonly string[], files: number, unreadable: number, unread?: readonly Unread[] }} scan
 * @param {Record<keyof typeof HOLDER_KINDS, number>} kinds
 * @param {{ pictureLength?: number, places?: readonly string[] }} [about]
 */
export function describeHolders(scan, kinds, { pictureLength = 0, places = [] } = {}) {
  const where = /** @type {(keyof typeof HOLDER_KINDS)[]} */ (Object.keys(HOLDER_KINDS))
    .filter((kind) => kinds[kind] > 0)
    .map((kind) => `${kinds[kind]} ${HOLDER_KINDS[kind]}`);
  const found = scan.holding.length === 0 ? `none of ${scan.files} file(s) holds the picture` : `${scan.holding.length} of ${scan.files} file(s) hold the picture: ${where.join(", ")}`;
  if (!scan.unreadable) return found;
  const entries = scan.unread ?? [];
  if (entries.length === 0) return `${found}; ${scan.unreadable} more could not be read`;
  const might = entries.filter((entry) => mightHold(entry, pictureLength)).length;
  const verdict = might === 0 ? "each a file smaller than the picture, which none of them can hold" : `${might} of them a folder or a file at least the picture's size, which may hold it`;
  /** @param {Unread} a @param {Unread} b */
  const byPlaceAndPath = (a, b) => a.root - b.root || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  // Those that may hold the picture are named first, then the rest, each place's in the order of its paths.
  const chosen = [...entries]
    .sort((a, b) => Number(mightHold(b, pictureLength)) - Number(mightHold(a, pictureLength)) || byPlaceAndPath(a, b))
    .slice(0, UNREAD_NAMED)
    .sort(byPlaceAndPath);
  /** @type {Map<number, string[]>} */
  const byPlace = new Map();
  for (const entry of chosen) {
    const what = entry.kind === "folder" ? "a folder" : entry.size === null ? "size unknown" : `${entry.size} bytes`;
    byPlace.set(entry.root, [...(byPlace.get(entry.root) ?? []), `${anonymous(entry.path)} (${what}, ${entry.code})`]);
  }
  const named = [...byPlace].map(([root, items]) => `in ${places[root] ?? "a root of the scan"} ${items.join(", ")}`).join("; ");
  const rest = entries.length > UNREAD_NAMED ? `, and ${entries.length - UNREAD_NAMED} more` : "";
  return `${found}; ${scan.unreadable} more could not be read, ${verdict}: ${named}${rest}`;
}

/**
 * The one verdict imageAvatar and imageSignOut take from a scan for the member's picture (M1-VER-2).
 * The scan must have looked in every place (`scoped`: on Windows the web view's profile was found
 * and listed) and found the picture where the check expects it: `holders` "entry", in the session's
 * own entry and no other file (imageAvatar); "none", in no file (imageSignOut). With `complete`, it
 * must also have read every file and listed every folder (imageSignOut's scan once the app has
 * exited, when nothing holds a file open). Without it, a file the scan could not read leaves the
 * verdict as it is: the check's name then claims no more than the files the scan could read, and its
 * detail names what it could not (describeHolders).
 * @param {{ scoped: boolean, holding: readonly string[], unreadable: number, kinds: Record<keyof typeof HOLDER_KINDS, number> }} scan
 * @param {{ holders: "entry" | "none", complete?: boolean }} expected
 * @returns {boolean}
 */
export function pictureVerdict(scan, { holders, complete = false }) {
  if (holders !== "entry" && holders !== "none") throw new Error(`pictureVerdict's holders is "entry" or "none", not ${JSON.stringify(holders)}`);
  const found = holders === "entry" ? scan.holding.length === 1 && scan.kinds.entry === 1 : scan.holding.length === 0;
  return scan.scoped && found && (!complete || scan.unreadable === 0);
}

/**
 * Whether a member's picture is kept on the disk in a process of copy mode `copy`, as native's
 * session_status names it (8ab; encryption-gate.md §3.6): true in a Disk process, false in a Memory
 * one, which keeps members' pictures in the shell's memory alone; null for any other value, which no
 * file's presence (a boolean) matches.
 * @param {unknown} copy
 * @returns {boolean | null}
 */
export const pictureOnDisk = (copy) => (copy === "disk" ? true : copy === "memory" ? false : null);

/**
 * imageAvatar's verdict on where the member's picture went once drawn, by the copy mode native's
 * status names (8ab): in a Disk process kept in its session's private folder alone, the folder
 * holding that one entry and the scan finding it in no other file; in a Memory process kept in the
 * shell's memory alone, the private folder holding no session's folder and the scan finding no file
 * that holds it. Both take the scan's verdict from pictureVerdict. Any other copy mode fails.
 * @param {{ copy: unknown, sessions: readonly string[], sessionFolder: string, inSession: readonly string[], entryName: string, scan: Parameters<typeof pictureVerdict>[0] }} seen
 *   the copy mode; the session folders the private folder holds; this session's folder's name; the
 *   entries that folder holds; the picture's entry's name; the scan once it was drawn
 * @returns {boolean}
 */
export function pictureKept({ copy, sessions, sessionFolder, inSession, entryName, scan }) {
  const onDisk = pictureOnDisk(copy);
  if (onDisk === true) {
    return sessions.length === 1 && sessions[0] === sessionFolder && inSession.length === 1 && inSession[0] === entryName && pictureVerdict(scan, { holders: "entry" });
  }
  if (onDisk === false) return sessions.length === 0 && pictureVerdict(scan, { holders: "none" });
  return false;
}

/**
 * The folders named `name` under `roots` (phase 8's N15: WebView2's "File System", where it keeps an
 * origin's private file system on the disk, which an InPrivate profile keeps in memory instead):
 * every folder listed, never through a link, each once however the roots nest; a root that is not
 * there holds none. A folder that refuses its listing is counted in `unlisted`, never taken as
 * holding none. With `caseless`, names compare as Windows compares them. `fs` is the file system
 * read, node:fs's own unless given.
 * @param {readonly string[]} roots
 * @param {string} name
 * @param {{ caseless: boolean }} options
 * @param {Pick<typeof import("node:fs"), "readdirSync">} [fs]
 * @returns {{ found: number, unlisted: number }}
 */
export function foldersNamed(roots, name, { caseless }, fs = FILE_SYSTEM) {
  /** @param {string} text */
  const fold = (text) => (caseless ? text.toLowerCase() : text);
  const wanted = fold(name);
  const visited = new Set();
  let found = 0;
  let unlisted = 0;
  /** @param {string} folder */
  const visit = (folder) => {
    const key = fold(resolve(folder));
    if (visited.has(key)) return;
    visited.add(key);
    /** @type {import("node:fs").Dirent[]} */
    let entries;
    try {
      entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch (error) {
      if (codeOf(error) !== "ENOENT") unlisted += 1;
      return;
    }
    for (const entry of entries) {
      // A Dirent is a link's own kind: a link (a junction on Windows) is never a folder here.
      if (!entry.isDirectory()) continue;
      if (fold(entry.name) === wanted) found += 1;
      visit(join(folder, entry.name));
    }
  };
  for (const root of roots) visit(root);
  return { found, unlisted };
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

/**
 * Whether `folder`, a web view's profile the scan found earlier, is gone from the app's folder
 * `appFolder`: it lived under that folder, which the scan reads whole, and nothing is at its path now
 * (8p, K2: the start after a sign-out sweeps the folder the signed-out session used). A gone profile
 * holds nothing, so a scan has looked in it; one that is there and cannot be listed has not, nor one
 * that lived anywhere else. `caseless` where the file system does not tell cases apart (Windows).
 * @param {string} folder
 * @param {string} appFolder
 * @param {{ caseless?: boolean }} [options]
 */
export function sweptFrom(folder, appFolder, { caseless = false } = {}) {
  const fold = (/** @type {string} */ path) => (caseless ? resolve(path).toLowerCase() : resolve(path));
  const under = relative(fold(appFolder), fold(folder));
  if (under === "" || under === ".." || under.startsWith(`..${sep}`) || isAbsolute(under)) return false;
  try {
    lstatSync(folder);
    return false;
  } catch (error) {
    return codeOf(error) === "ENOENT";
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
