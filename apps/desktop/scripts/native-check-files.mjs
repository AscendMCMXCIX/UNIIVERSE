// @ts-check
import { createHash } from "node:crypto";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

/*
  What the native check (scripts/native-check.mjs) writes and reads on the device itself, by the
  formulas the shell documents, so that it can seed the app's image cache and find what the app
  kept there without asking the app: the image cache's entries and folders (src-tauri/src/images/
  store.rs; its tests and server.rs's pin the same values as scripts/native-check-files.test.ts),
  the synthetic pictures the check's server answers with, and the download folder the check gives
  the app on Linux. Plain ES module JavaScript, so the check imports it on node alone.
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
