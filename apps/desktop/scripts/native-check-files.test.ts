import * as nodeFs from "node:fs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  describeHolders,
  digestHex,
  ENTRY_HEADER,
  fileError,
  filesHolding,
  holderKinds,
  IMAGE_KINDS,
  imageEntry,
  imageEntryPath,
  imageKey,
  imageSession,
  listable,
  foldersNamed,
  nameOf,
  pictureKept,
  pictureOnDisk,
  pictureVerdict,
  png,
  removeFiles,
  sweptFrom,
  type Unread,
  userDirs,
} from "./native-check-files.mjs";

/*
  What the native check writes and reads on the device (native-check-files.mjs): the image cache's
  entries by the formulas the shell documents, pinned to the same values as the shell's own tests
  (src-tauri/src/images/store.rs, the_key_formulas_are_the_documented_ones and
  the_header_round_trips_and_its_bytes_are_the_documented_ones; src-tauri/src/server.rs,
  a_session_key_is_the_documented_hash_of_its_token), so an entry the check seeds is one the app
  reads; the synthetic pictures; the download folder's setting; the scan for copies of a member's
  picture (R5A-3); and the removal of the check's own files, which never stops the run or prints a
  folder (R5A-2).
*/

const nativeCheck = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "native-check.mjs"), "utf8");
const scratch: string[] = [];
/** A temporary folder of the test's own, removed after each test. */
const folder = () => {
  const made = mkdtempSync(join(tmpdir(), "native-check-files-"));
  scratch.push(made);
  return made;
};
afterEach(() => {
  for (const made of scratch.splice(0)) rmSync(made, { recursive: true, force: true });
});

describe("the image cache's names", () => {
  it("an entry's key is the shell's: SHA-256 of the source's name and the address, NUL between, its first 40 hex digits", () => {
    expect(imageKey("ddragon", "https://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Aatrox.png")).toBe("77424ddda47fa1f9871147cb284386fd068fcedc");
    expect(imageKey("ddragon", "https://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Ahri.png")).not.toBe(imageKey("ddragon", "https://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Aatrox.png"));
    expect(imageKey("member", "http://127.0.0.1:3000/api/desktop/images/avatars/x?v=1")).toMatch(/^[0-9a-f]{40}$/);
  });

  it("a session's folder is the shell's: SHA-256 of uniiverse-image-session and the token, its first 32 hex digits, nothing of the token", () => {
    expect(imageSession("synthetic-session-token")).toBe("5505e0824db2a10ddb578a871a408b0a");
    expect(imageSession("synthetic-session-token")).not.toContain("synthetic");
    expect(digestHex(["uniiverse-image-session", "synthetic-session-token"], 32)).toBe(imageSession("synthetic-session-token"));
  });

  it("an entry lives in public/, or in its session's folder under private/, as <key>.img", () => {
    expect(imageEntryPath("/c", "k")).toBe(join("/c", "image-cache", "v1", "public", "k.img"));
    expect(imageEntryPath("/c", "k", "s")).toBe(join("/c", "image-cache", "v1", "private", "s", "k.img"));
  });
});

describe("an entry's bytes", () => {
  it("are the shell's: UNIIMG01, the type's byte, fetched_at and the body's length little-endian, then the body", () => {
    const body = Buffer.from("a body of some bytes");
    const entry = imageEntry("webp", body, 1_765_000_000);
    const expected = Buffer.alloc(ENTRY_HEADER);
    expected.write("UNIIMG01", 0, "latin1");
    expected[8] = 4;
    expected.writeBigUInt64LE(1_765_000_000n, 9);
    expected.writeBigUInt64LE(BigInt(body.length), 17);
    expect(ENTRY_HEADER).toBe(25);
    expect(entry.subarray(0, ENTRY_HEADER)).toEqual(expected);
    expect(entry.subarray(ENTRY_HEADER)).toEqual(body);
    expect(IMAGE_KINDS).toEqual({ png: 1, jpeg: 2, gif: 3, webp: 4, svg: 5 });
  });
});

describe("the synthetic pictures", () => {
  it("are PNGs the shell's sniffing accepts: the whole signature, IHDR first, at least 24 bytes", () => {
    const picture = png(5, 1);
    expect(picture.length).toBeGreaterThanOrEqual(24);
    expect(picture.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(picture.subarray(12, 16).toString("latin1")).toBe("IHDR");
  });

  it("have the size asked for, one row of pixels each, and chunks with their CRC", () => {
    const picture = png(4, 3, [1, 2, 3]);
    expect([picture.readUInt32BE(16), picture.readUInt32BE(20)]).toEqual([4, 3]);
    const idat = picture.indexOf("IDAT", 0, "latin1");
    const pixels = inflateSync(picture.subarray(idat + 4, idat + 4 + picture.readUInt32BE(idat - 4)));
    expect(pixels.length).toBe(3 * (1 + 4 * 3));
    expect([...pixels.subarray(0, 4)]).toEqual([0, 1, 2, 3]);
    // Every PNG ends with the same IEND chunk, whose CRC is AE 42 60 82.
    expect(picture.subarray(-12)).toEqual(Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]));
    expect(png(4, 2)).not.toEqual(png(3, 3));
  });
});

describe("the download folder's setting", () => {
  it("names an absolute folder as dirs-sys reads it, escaped as a shell's double quotes are", () => {
    expect(userDirs("/tmp/uniiverse-native-check-x/downloads")).toBe('XDG_DOWNLOAD_DIR="/tmp/uniiverse-native-check-x/downloads"\n');
    expect(userDirs('/tmp/a "b" $c `d` \\e')).toBe('XDG_DOWNLOAD_DIR="/tmp/a \\"b\\" \\$c \\`d\\` \\\\e"\n');
  });

  it("refuses a relative folder, or one over two lines: dirs-sys would skip it, and the app save in its current directory", () => {
    expect(() => userDirs("downloads")).toThrow(/absolute/);
    expect(() => userDirs("$HOME/Downloads")).toThrow(/absolute/);
    expect(() => userDirs("/tmp/a\nXDG_DOWNLOAD_DIR=\"/elsewhere\"")).toThrow(/one line/);
  });
});

describe("the scan for a member's picture, wherever the app or its web view could keep a copy (R5A-3)", () => {
  const picture = png(3, 3, [7, 99, 201]);

  it("finds every file that holds the picture's bytes, under any name and inside any file, and only those", () => {
    const root = folder();
    const entry = join(root, "cache", "app", "image-cache", "v1", "private", "s".repeat(32), `${"a".repeat(40)}.img`);
    const publicCopy = join(root, "cache", "app", "image-cache", "v1", "public", `${"b".repeat(40)}.img`);
    const webViewCache = join(root, "cache", "app", "WebKitCache", "Version 16", "Records", "x", "Resource", "0f3a");
    for (const file of [entry, publicCopy, webViewCache]) mkdirSync(dirname(file), { recursive: true });
    writeFileSync(entry, imageEntry("png", picture, 1_765_000_000));
    writeFileSync(publicCopy, Buffer.concat([Buffer.from("another key's header"), picture]));
    writeFileSync(webViewCache, Buffer.concat([Buffer.alloc(300, 1), picture, Buffer.alloc(300, 2)]));
    writeFileSync(join(root, "cache", "app", "other.img"), imageEntry("png", png(3, 3, [7, 99, 202]), 1_765_000_000));
    writeFileSync(join(root, "window-state.json"), "{}");
    const scan = filesHolding([root], picture);
    expect(scan.holding).toEqual([entry, publicCopy, webViewCache].sort());
    expect(scan.files).toBe(5);
    expect(scan.unreadable).toBe(0);
    expect(scan.unread).toEqual([]);
  });

  it("finds a copy that straddles two of the pieces it reads a large file in", () => {
    const root = folder();
    // Pieces of 1 MiB: the picture starts 10 bytes before the first piece ends.
    const at = (1 << 20) - 10;
    writeFileSync(join(root, "data_1"), Buffer.concat([Buffer.alloc(at, 0), picture, Buffer.alloc(5000, 0)]));
    writeFileSync(join(root, "data_2"), Buffer.concat([Buffer.alloc(3 << 20, 0), picture.subarray(0, picture.length - 1)]));
    expect(filesHolding([root], picture)).toEqual({ holding: [join(root, "data_1")], files: 2, unreadable: 0, unread: [] });
  });

  it("follows no link, reads each file once however the roots nest, and finds nothing where a root is not", () => {
    const root = folder();
    const elsewhere = folder();
    writeFileSync(join(elsewhere, "copy"), picture);
    symlinkSync(join(elsewhere, "copy"), join(root, "a-link"));
    symlinkSync(elsewhere, join(root, "a-folder-link"));
    mkdirSync(join(root, "inner"));
    writeFileSync(join(root, "inner", "copy"), picture);
    expect(filesHolding([root, join(root, "inner"), join(root, "not-there")], picture)).toEqual({ holding: [join(root, "inner", "copy")], files: 1, unreadable: 0, unread: [] });
    expect(filesHolding([join(root, "not-there")], picture)).toEqual({ holding: [], files: 0, unreadable: 0, unread: [] });
    expect(() => filesHolding([root], new Uint8Array())).toThrow(/bytes to look for/);
  });

  it("names where each copy is by kind, never by path: the session's entry, the rest of the image cache, the web view's profile, or elsewhere", () => {
    const cache = "/run/cache/app/image-cache";
    const entry = `${cache}/v1/private/s/k.img`;
    const kinds = holderKinds([entry, `${cache}/v1/public/k.img`, `${cache}/trash/1/k.img`, "/temp/scoped_dir1_2/EBWebView/Default/Cache/Cache_Data/data_1", "/run/data/app/x"], {
      entry,
      imageCache: cache,
      webViews: ["/temp/scoped_dir1_2/EBWebView"],
    });
    expect(kinds).toEqual({ entry: 1, imageCache: 2, webView: 1, other: 1 });
    // A folder whose name only starts with the image cache's is not in it.
    expect(holderKinds([`${cache}-old/x`], { entry, imageCache: cache })).toEqual({ entry: 0, imageCache: 0, webView: 0, other: 1 });
    // Windows does not tell cases apart.
    expect(holderKinds(["/Run/Cache/App/Image-Cache/v1/private/S/K.img"], { entry, imageCache: cache }, { caseless: true })).toEqual({ entry: 1, imageCache: 0, webView: 0, other: 0 });
    expect(holderKinds(["/Run/Cache/App/Image-Cache/v1/private/S/K.img"], { entry, imageCache: cache })).toEqual({ entry: 0, imageCache: 0, webView: 0, other: 1 });

    const said = describeHolders({ holding: ["/a", "/b", "/c"], files: 40, unreadable: 2 }, { entry: 1, imageCache: 0, webView: 2, other: 0 });
    expect(said).toBe("3 of 40 file(s) hold the picture: 1 the session's own entry, 2 the web view's profile; 2 more could not be read");
    expect(said).not.toContain("/");
    expect(describeHolders({ holding: [], files: 12, unreadable: 0 }, { entry: 0, imageCache: 0, webView: 0, other: 0 })).toBe("none of 12 file(s) holds the picture");
  });

  it("is what native-check.mjs judges imageAvatar and imageSignOut by, over the app's, the web view's and the run's folders", () => {
    expect(nativeCheck).toMatch(/const scan = filesHolding\(roots, PICTURES\.avatar\);/);
    expect(nativeCheck).toContain("const roots = windows ? [memberDataFolder, ...webViewFolders, scratch] : [scratch];");
    // The member's picture is of a colour made for the run, so no earlier run's copy can match.
    expect(nativeCheck).toMatch(/avatar: png\(3, 3, \[randomInt\(256\), randomInt\(256\), randomInt\(256\)\]\)/);
  });

  it("counts the web view's profile as looked in only when it was found and could be listed, or is gone from the app's folder", () => {
    const root = folder();
    writeFileSync(join(root, "a-file"), "x");
    expect(listable(root)).toBe(true);
    expect(listable(join(root, "a-file"))).toBe(false);
    expect(listable(join(root, "not-there"))).toBe(false);
    // On Windows a scan with no profile, or one it could not list, is not scoped, and says why.
    expect(nativeCheck).toContain("const scoped = !windows || (found.length > 0 && found.every((profile) => listable(profile) || swept.includes(profile)));");
    expect(nativeCheck).toMatch(/found\.length === 0 \? "was not found[^"]*" : "could not be listed"/);
  });

  it("takes a profile found earlier as gone only when it lived under the app's folder, which the scan reads whole, and nothing is at its path (8p: the sweep after a sign-out)", () => {
    const app = folder();
    const profile = join(app, "webview", "0123456789abcdef", "EBWebView");
    mkdirSync(profile, { recursive: true });
    // There, listable or not: not gone.
    expect(sweptFrom(profile, app)).toBe(false);
    rmSync(join(app, "webview", "0123456789abcdef"), { recursive: true });
    expect(sweptFrom(profile, app)).toBe(true);
    // Windows does not tell cases apart: the app's folder as another case names it. With `caseless`
    // everywhere; without it only on Windows, whose paths node compares without case (run
    // 50513749919 failed on the line that said otherwise).
    expect(sweptFrom(profile, app.toUpperCase(), { caseless: true })).toBe(true);
    expect(sweptFrom(profile, app.toUpperCase())).toBe(process.platform === "win32");
    // Outside the app's folder, or the app's folder itself: never taken as gone.
    const elsewhere = join(folder(), "EBWebView");
    expect(sweptFrom(elsewhere, app)).toBe(false);
    expect(sweptFrom(join(app, "..", "not-there"), app)).toBe(false);
    rmSync(app, { recursive: true });
    expect(sweptFrom(app, app)).toBe(false);
    // What the scan says of it, and that only a profile it found earlier and cannot list is checked.
    expect(nativeCheck).toContain("const swept = found.filter((profile) => !listable(profile) && sweptFrom(profile, memberDataFolder, { caseless: windows }));");
    expect(nativeCheck).toMatch(/swept\.length > 0 \? `; the web view's profile found earlier is gone from the app's folder/);
  });
});

/*
  What the scans could not read, and the one verdict imageAvatar and imageSignOut take from a scan
  (M1-VER-2). A running WebView2 keeps some of its profile's files open without read sharing, which
  node then cannot open (EBUSY), and a folder can refuse its listing (EPERM): the scan reports each,
  and only a scan that read every file and listed every folder may say that no file holds the picture.
*/
describe("what the picture scan could not read, and the verdict both image checks take from it (M1-VER-2)", () => {
  const picture = png(3, 3, [7, 99, 201]);
  const noKinds = { entry: 0, imageCache: 0, webView: 0, other: 0 };
  /** An error as node:fs throws one: its code, and the path it was about. */
  const fsError = (code: string, syscall: string, path: string) => Object.assign(new Error(`${code}: ${syscall} '${path}'`), { code, syscall, path });

  it("reports a file it could not read with its size, and a folder it could not list, each by its path under its root", () => {
    const appFolder = folder();
    const profile = folder();
    const cookies = join(profile, "Default", "Network", "Cookies");
    const sessionStorage = join(profile, "Default", "Session Storage");
    mkdirSync(dirname(cookies), { recursive: true });
    mkdirSync(sessionStorage);
    // A store at least the picture's size, that even holds it, open with no read sharing: EBUSY at open.
    writeFileSync(cookies, Buffer.concat([Buffer.alloc(4096, 3), picture]));
    // A folder whose listing is refused, and in it a copy of the picture the scan cannot reach.
    writeFileSync(join(sessionStorage, "000003.log"), picture);
    writeFileSync(join(profile, "Default", "Preferences"), "{}");
    writeFileSync(join(appFolder, "window-state.json"), "{}");
    const lockedOut = {
      ...nodeFs,
      openSync: (path: string, flags: string) => {
        if (path === cookies) throw fsError("EBUSY", "open", path);
        return nodeFs.openSync(path, flags);
      },
      readdirSync: (path: string, options: { withFileTypes: true }) => {
        if (path === sessionStorage) throw fsError("EPERM", "scandir", path);
        return nodeFs.readdirSync(path, options);
      },
    };
    const scan = filesHolding([appFolder, profile], picture, lockedOut as never);
    expect(scan.holding).toEqual([]);
    expect(scan.files).toBe(2);
    expect(scan.unreadable).toBe(2);
    expect(scan.unread).toEqual([
      { root: 1, path: "Default/Network/Cookies", kind: "file", size: 4096 + picture.length, code: "EBUSY" },
      { root: 1, path: "Default/Session Storage", kind: "folder", size: null, code: "EPERM" },
    ]);
  });

  it("fails imageSignOut's last scan, once the app has exited, unless it read every file and listed every folder", () => {
    const none = { scoped: true, holding: [], files: 3344, unreadable: 0, unread: [], kinds: noKinds };
    expect(pictureVerdict(none, { holders: "none", complete: true })).toBe(true);
    // The finding's case: nothing found among the files read, and one file not read. Today's rule passes it.
    const oneFile = { ...none, unreadable: 1, unread: [{ root: 1, path: "Default/Network/Cookies", kind: "file", size: 20480, code: "EBUSY" }] };
    expect(pictureVerdict(oneFile, { holders: "none", complete: true })).toBe(false);
    // A folder it could not list is no complete scan either, nor is one that missed a file smaller than the picture.
    const oneFolder = { ...none, unreadable: 1, unread: [{ root: 1, path: "Default/Session Storage", kind: "folder", size: null, code: "EPERM" }] };
    expect(pictureVerdict(oneFolder, { holders: "none", complete: true })).toBe(false);
    const oneSmall = { ...none, unreadable: 1, unread: [{ root: 1, path: "Default/LOCK", kind: "file", size: 0, code: "EBUSY" }] };
    expect(pictureVerdict(oneSmall, { holders: "none", complete: true })).toBe(false);
    // Nor one that did not look everywhere, or found a holder.
    expect(pictureVerdict({ ...none, scoped: false }, { holders: "none", complete: true })).toBe(false);
    expect(pictureVerdict({ ...none, holding: ["/p/Default/Cache/Cache_Data/data_1"], kinds: { ...noKinds, webView: 1 } }, { holders: "none", complete: true })).toBe(false);
  });

  it("judges imageAvatar's scan, and imageSignOut's while the app runs, on the files they could read, and never a scan that did not look everywhere", () => {
    const unread = [{ root: 1, path: "Default/Network/Cookies", kind: "file", size: 20480, code: "EBUSY" }];
    const kept = { scoped: true, holding: ["/c/image-cache/v1/private/s/k.img"], files: 1913, unreadable: 1, unread, kinds: { ...noKinds, entry: 1 } };
    expect(pictureVerdict(kept, { holders: "entry" })).toBe(true);
    expect(pictureVerdict({ ...kept, scoped: false }, { holders: "entry" })).toBe(false);
    expect(pictureVerdict({ ...kept, holding: [...kept.holding, "/p/Default/Cache/Cache_Data/data_1"], kinds: { ...noKinds, entry: 1, webView: 1 } }, { holders: "entry" })).toBe(false);
    expect(pictureVerdict({ ...kept, kinds: { ...noKinds, imageCache: 1 } }, { holders: "entry" })).toBe(false);
    expect(pictureVerdict({ ...kept, holding: [], kinds: noKinds }, { holders: "entry" })).toBe(false);
    const left = { scoped: true, holding: [], files: 3344, unreadable: 1, unread, kinds: noKinds };
    expect(pictureVerdict(left, { holders: "none" })).toBe(true);
    expect(pictureVerdict({ ...left, scoped: false }, { holders: "none" })).toBe(false);
    expect(pictureVerdict({ ...left, holding: ["/c/image-cache/trash/1/k.img"], kinds: { ...noKinds, imageCache: 1 } }, { holders: "none" })).toBe(false);
    expect(() => pictureVerdict(left, { holders: "some" as never })).toThrow(/holders/);
  });

  it("says how many it could not read, each one's size and path under its place, and whether each is smaller than the picture, never a folder above a root", () => {
    const places = ["the app's folder", "the web view's profile", "the run's folder"];
    const unread: Unread[] = [
      { root: 1, path: "Default/Network/Cookies", kind: "file", size: 20480, code: "EBUSY" },
      { root: 1, path: "Default/Session Storage", kind: "folder", size: null, code: "EPERM" },
      { root: 0, path: "image-cache/v1/private/0123456789abcdef0123456789abcdef/LOCK", kind: "file", size: 0, code: "EBUSY" },
    ];
    const said = describeHolders({ holding: [], files: 40, unreadable: 3, unread }, noKinds, { pictureLength: picture.length, places });
    expect(said).toBe(
      "none of 40 file(s) holds the picture; 3 more could not be read, 2 of them a folder or a file at least the picture's size, which may hold it: " +
        "in the app's folder image-cache/v1/private/<hex>/LOCK (0 bytes, EBUSY); in the web view's profile Default/Network/Cookies (20480 bytes, EBUSY), Default/Session Storage (a folder, EPERM)",
    );
    // Each smaller than the picture: none of them can hold its bytes.
    const small: Unread[] = [{ root: 1, path: "Default/LOCK", kind: "file", size: 0, code: "EBUSY" }];
    expect(describeHolders({ holding: ["/e"], files: 12, unreadable: 1, unread: small }, { ...noKinds, entry: 1 }, { pictureLength: picture.length, places })).toBe(
      "1 of 12 file(s) hold the picture: 1 the session's own entry; 1 more could not be read, each a file smaller than the picture, which none of them can hold: in the web view's profile Default/LOCK (0 bytes, EBUSY)",
    );
    // Twenty at most by name, those that may hold the picture first, the rest counted.
    const many: Unread[] = [
      ...Array.from({ length: 23 }, (_, i): Unread => ({ root: 2, path: `f${String(i).padStart(2, "0")}`, kind: "file", size: 1, code: "EBUSY" })),
      { root: 2, path: "z-store", kind: "file", size: 5000, code: "EBUSY" },
    ];
    const manySaid = describeHolders({ holding: [], files: 5, unreadable: 24, unread: many }, noKinds, { pictureLength: picture.length, places });
    expect(manySaid).toContain("24 more could not be read, 1 of them a folder or a file at least the picture's size, which may hold it: in the run's folder f00 (1 bytes, EBUSY)");
    expect(manySaid).toContain("f18 (1 bytes, EBUSY), z-store (5000 bytes, EBUSY), and 4 more");
    expect(manySaid).not.toContain("f19");
    for (const text of [said, manySaid]) expect(text).not.toMatch(/[A-Za-z]:\\|\/home\/|\/tmp\/|\/Users\//);
  });
});

/*
  Where a member's picture is kept, by the copy mode native's status names (8ab; encryption-gate.md
  §3.6): a Disk process keeps it in its session's private folder alone, a Memory process in the
  shell's memory alone. The stub check runs as the runner is, in Memory (K18, correction 10); the
  disk pass runs in Disk.
*/
describe("where a member's picture is kept, by the process's copy mode (imageAvatar, imageFromDisk, N13; 8ab)", () => {
  const noKinds = { entry: 0, imageCache: 0, webView: 0, other: 0 };
  const sessionFolder = "0123456789abcdef0123456789abcdef";
  const entryName = "k.img";
  const inEntry = { scoped: true, holding: ["/c/image-cache/v1/private/s/k.img"], files: 1913, unreadable: 0, unread: [], kinds: { ...noKinds, entry: 1 } };
  const inNone = { scoped: true, holding: [], files: 1913, unreadable: 0, unread: [], kinds: noKinds };
  const disk = { copy: "disk", sessions: [sessionFolder], sessionFolder, inSession: [entryName], entryName, scan: inEntry };
  const memory = { copy: "memory", sessions: [], sessionFolder, inSession: [], entryName, scan: inNone };

  it("a Disk process keeps it in its session's private folder alone, its entry the one file the scan finds holding it", () => {
    expect(pictureKept(disk)).toBe(true);
    expect(pictureKept({ ...disk, sessions: [] })).toBe(false);
    expect(pictureKept({ ...disk, sessions: [sessionFolder, "fedcba9876543210fedcba9876543210"] })).toBe(false);
    expect(pictureKept({ ...disk, sessions: ["fedcba9876543210fedcba9876543210"] })).toBe(false);
    expect(pictureKept({ ...disk, inSession: [] })).toBe(false);
    expect(pictureKept({ ...disk, inSession: [entryName, "other.img"] })).toBe(false);
    expect(pictureKept({ ...disk, inSession: ["other.img"] })).toBe(false);
    // The scan's verdict is pictureVerdict's: the entry and no other file, in a scan that looked everywhere.
    expect(pictureKept({ ...disk, scan: inNone })).toBe(false);
    expect(pictureKept({ ...disk, scan: { ...inEntry, scoped: false } })).toBe(false);
    expect(pictureKept({ ...disk, scan: { ...inEntry, holding: [...inEntry.holding, "/p/Default/Cache/Cache_Data/data_1"], kinds: { ...noKinds, entry: 1, webView: 1 } } })).toBe(false);
  });

  it("a Memory process keeps it in the shell's memory alone: no session's folder in the private folder, and no file the scan finds holding it", () => {
    expect(pictureKept(memory)).toBe(true);
    // Kept on the disk after all: its session's folder, its entry, or any file holding it.
    expect(pictureKept({ ...memory, sessions: [sessionFolder] })).toBe(false);
    expect(pictureKept({ ...memory, sessions: [sessionFolder], inSession: [entryName], scan: inEntry })).toBe(false);
    expect(pictureKept({ ...memory, scan: inEntry })).toBe(false);
    expect(pictureKept({ ...memory, scan: { ...inNone, holding: ["/p/Default/Cache/Cache_Data/data_1"], kinds: { ...noKinds, webView: 1 } } })).toBe(false);
    expect(pictureKept({ ...memory, scan: { ...inNone, scoped: false } })).toBe(false);
  });

  it("fails a copy mode that is neither, or none: the check cannot tell where the picture belongs", () => {
    for (const copy of [undefined, null, "", "Memory", "DISK", "mixed", 1, true]) {
      expect(pictureKept({ ...memory, copy })).toBe(false);
      expect(pictureKept({ ...disk, copy })).toBe(false);
    }
  });

  it("on the disk in a Disk process, not in a Memory one, and unknown for any other mode, which no file's presence matches", () => {
    expect(pictureOnDisk("disk")).toBe(true);
    expect(pictureOnDisk("memory")).toBe(false);
    for (const copy of [undefined, null, "", "Memory", "mixed", 0, false]) expect(pictureOnDisk(copy)).toBeNull();
  });
});

/*
  Phase 8's N15 (8ab): after the start, the web folder holds no "File System" folder, where
  WebView2 keeps an origin's private file system on the disk; an InPrivate profile keeps it in
  memory.
*/
describe("the folders of a name under the web folder (N15)", () => {
  it("counts every folder of the name under the roots, each once however the roots nest, and no file of the name", () => {
    const app = folder();
    const profile = join(app, "EBWebView");
    mkdirSync(join(profile, "Default", "File System", "000", "t"), { recursive: true });
    mkdirSync(join(profile, "Guest Profile", "File System"), { recursive: true });
    mkdirSync(join(app, "webview", "Default"), { recursive: true });
    writeFileSync(join(app, "webview", "Default", "File System"), "a file, not a folder");
    expect(foldersNamed([app, profile], "File System", { caseless: false })).toEqual({ found: 2, unlisted: 0 });
    expect(foldersNamed([profile], "File System", { caseless: false })).toEqual({ found: 2, unlisted: 0 });
    expect(foldersNamed([join(app, "webview")], "File System", { caseless: false })).toEqual({ found: 0, unlisted: 0 });
  });

  it("finds none where there is none, or no root at all", () => {
    const app = folder();
    mkdirSync(join(app, "EBWebView", "Default", "Local Storage"), { recursive: true });
    expect(foldersNamed([app], "File System", { caseless: false })).toEqual({ found: 0, unlisted: 0 });
    expect(foldersNamed([join(app, "not-there")], "File System", { caseless: false })).toEqual({ found: 0, unlisted: 0 });
    expect(foldersNamed([], "File System", { caseless: false })).toEqual({ found: 0, unlisted: 0 });
  });

  it("compares names without case where Windows does", () => {
    const app = folder();
    mkdirSync(join(app, "Default", "file system"), { recursive: true });
    expect(foldersNamed([app], "File System", { caseless: true })).toEqual({ found: 1, unlisted: 0 });
    expect(foldersNamed([app], "File System", { caseless: false })).toEqual({ found: 0, unlisted: 0 });
  });

  it("follows no link, and counts a folder that refuses its listing apart, never as holding none", () => {
    const app = folder();
    const elsewhere = folder();
    mkdirSync(join(elsewhere, "File System"));
    symlinkSync(elsewhere, join(app, "linked"), "dir");
    const refusing = join(app, "Default");
    mkdirSync(join(refusing, "File System"), { recursive: true });
    const refused = {
      ...nodeFs,
      readdirSync: (path: string, options: { withFileTypes: true }) => {
        if (path === refusing) throw Object.assign(new Error(`EPERM: scandir '${path}'`), { code: "EPERM" });
        return nodeFs.readdirSync(path, options);
      },
    };
    expect(foldersNamed([app], "File System", { caseless: false })).toEqual({ found: 1, unlisted: 0 });
    expect(foldersNamed([app], "File System", { caseless: false }, refused as never)).toEqual({ found: 0, unlisted: 1 });
  });
});

describe("removing the check's own files (R5A-2)", () => {
  it("removes what is there, passes over what is not, and returns what it could not remove by name, without throwing", async () => {
    const root = folder();
    const download = join(root, "native-check-1.json");
    const inProgress = join(root, "native-check-1.json.crdownload");
    writeFileSync(download, "{}");
    // A folder at a candidate's name: rmSync throws for it, as it would for a file Windows holds.
    mkdirSync(inProgress);
    const left = await removeFiles([download, inProgress, join(root, "never-made.json")]);
    expect(left).toEqual([{ name: "native-check-1.json.crdownload", code: "ERR_FS_EISDIR" }]);
    expect(existsSync(download)).toBe(false);
    expect(JSON.stringify(left)).not.toContain(root);
  });

  it("tries a file in use again, with a growing pause, and gives up on it after its tries", async () => {
    const attempts: string[] = [];
    const busyTwice = (file: string) => {
      attempts.push(file);
      if (attempts.length <= 2) throw Object.assign(new Error(`EBUSY: resource busy or locked, unlink '${file}'`), { code: "EBUSY", path: file });
    };
    expect(await removeFiles(["C:\\Users\\someone\\Downloads\\a.json"], { remove: busyTwice, delay: 1 })).toEqual([]);
    expect(attempts).toHaveLength(3);

    let tries = 0;
    const alwaysBusy = (file: string) => {
      tries += 1;
      throw Object.assign(new Error(`EPERM: operation not permitted, unlink '${file}'`), { code: "EPERM", path: file });
    };
    const left = await removeFiles(["C:\\Users\\someone\\Downloads\\b.json", "/home/someone/c.json"], { remove: alwaysBusy, tries: 3, delay: 1 });
    expect(left).toEqual([
      { name: "b.json", code: "EPERM" },
      { name: "c.json", code: "EPERM" },
    ]);
    expect(tries).toBe(6);
    expect(JSON.stringify(left)).not.toContain("someone");
  });

  it("says what a file error was about by its code and the file's name, never its folder", () => {
    const error = Object.assign(new Error("EBUSY: resource busy or locked, unlink 'C:\\Users\\someone\\AppData\\Local\\app\\window-state.json'"), {
      code: "EBUSY",
      path: "C:\\Users\\someone\\AppData\\Local\\app\\window-state.json",
    });
    expect(fileError(error)).toBe("EBUSY on window-state.json");
    expect(fileError(new Error("no code"))).toBe("an error");
    expect(fileError(null)).toBe("an error");
    expect(nameOf("/tmp/uniiverse-native-check-x/downloads/native-check-1.json")).toBe("native-check-1.json");
    expect(nameOf("C:\\Users\\someone\\Downloads\\native-check-1.json")).toBe("native-check-1.json");
  });

  it("is how native-check.mjs removes the download and the image cache's entries, and what it prints when one stays", () => {
    // The download's cleanup: a while more for a late download, then removeFiles, never a bare rmSync loop.
    expect(nativeCheck).not.toMatch(/for \(const file of candidates\) rmSync\(/);
    expect(nativeCheck).toMatch(/for \(const left of await removeFiles\(candidates\)\) info\(`the check's download was not removed from the download folder: \$\{left\.name\} \(\$\{left\.code\}\)`\);/);
    expect(nativeCheck).toMatch(/while \(Date\.now\(\) < lateBy && !folders\.some\(/);
    // The member's image cache on Windows, as the check ends.
    expect(nativeCheck).toMatch(/for \(const left of await removeFiles\(\[kept\.seeded, kept\.uncached, kept\.branding\]\)\)/);
    expect(nativeCheck).toContain("await removeCheckEntries();");
    // No error's message, which holds its path, in what the check prints about the files it made.
    expect(nativeCheck).not.toMatch(/was not (?:removed|put back)[^`]*\$\{error\.message\}/);
  });
});
