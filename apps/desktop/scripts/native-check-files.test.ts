import { inflateSync } from "node:zlib";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { digestHex, ENTRY_HEADER, IMAGE_KINDS, imageEntry, imageEntryPath, imageKey, imageSession, png, userDirs } from "./native-check-files.mjs";

/*
  What the native check writes and reads on the device (native-check-files.mjs): the image cache's
  entries by the formulas the shell documents, pinned to the same values as the shell's own tests
  (src-tauri/src/images/store.rs, the_key_formulas_are_the_documented_ones and
  the_header_round_trips_and_its_bytes_are_the_documented_ones; src-tauri/src/server.rs,
  a_session_key_is_the_documented_hash_of_its_token), so an entry the check seeds is one the app
  reads; the synthetic pictures; and the download folder's setting.
*/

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
