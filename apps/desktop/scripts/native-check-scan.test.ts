import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AFTER_EXIT_READ_WITHIN, DESKTOP_TOKEN, describeScan, describeTokenScan, ENCODINGS, encodedForms, MARKER_LENGTH, newLetterMarker, newMarker, scanAfterExit, scanForMarkers, scanForTokens, tokenFormsInBytes, tokenFormsInText } from "./native-check-scan.mjs";

/*
  The local mode's scans (PLAN-phase8 8c; local-protection.md §3.13; desktop-session.md §3.19):
  markers random per run, searched in every file of the places a check names, in UTF-8, UTF-16LE,
  percent-encoding and base64url, never through a link, each file once; a place can be limited to
  files newer than the run (%TEMP%). What the scan says is counts and booleans: never a marker,
  never a path.
*/

const folders: string[] = [];
const scratch = () => {
  const folder = mkdtempSync(join(tmpdir(), "native-check-scan-"));
  folders.push(folder);
  return folder;
};
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** `bytes` inside random bytes: `before` of them first, then some after. */
const embedded = (bytes: Buffer, before: number) => Buffer.concat([randomBytes(before), bytes, randomBytes(7)]);

describe("the markers", () => {
  it("are their kind's letters and 24 hexadecimal digits, new at every call", () => {
    const one = newMarker("user");
    expect(one).toMatch(/^user[0-9a-f]{24}$/);
    expect(newMarker("user")).not.toBe(one);
    expect(MARKER_LENGTH).toBe(24);
  });

  it("refuse a kind that is not a few letters: a marker is searched for whole, and printed never", () => {
    for (const kind of ["", "a b", "x-1", "averyveryverylongkind", "名前"]) {
      expect(() => newMarker(kind), kind).toThrow(/kind/);
      expect(() => newLetterMarker(kind), kind).toThrow(/kind/);
    }
  });

  it("in letters only: each hexadecimal digit written as a letter from a to p, no digit left, new at every call (LM23's misspelled word, RV-G2-BR2)", () => {
    const bytes = Buffer.from("0123456789abcdeffedcba98", "hex");
    expect(newLetterMarker("menu", (size) => bytes.subarray(0, size))).toBe("menuabcdefghijklmnopponmlkji");
    const one = newLetterMarker("menu");
    expect(one).toMatch(/^menu[a-p]{24}$/);
    expect(one).not.toMatch(/\d/);
    expect(newLetterMarker("menu")).not.toBe(one);
  });
});

describe("the forms a marker is searched in", () => {
  const marker = newMarker("mk");

  it("names the plan's four encodings, in its order", () => {
    expect(ENCODINGS).toEqual(["utf8", "utf16le", "percent", "base64url"]);
  });

  it("holds the marker's UTF-8 and UTF-16LE bytes, each form once", () => {
    const forms = encodedForms(marker);
    expect(forms.find((form) => form.encoding === "utf8")?.bytes.equals(Buffer.from(marker, "utf8"))).toBe(true);
    expect(forms.find((form) => form.encoding === "utf16le")?.bytes.equals(Buffer.from(marker, "utf16le"))).toBe(true);
    const seen = forms.map((form) => form.bytes.toString("hex"));
    expect(new Set(seen).size).toBe(seen.length);
    expect(forms.every((form) => (ENCODINGS as readonly string[]).includes(form.encoding))).toBe(true);
  });

  it("finds a marker that base64url or base64 carries, wherever it starts in what was encoded", () => {
    const forms = encodedForms(marker).filter((form) => form.encoding === "base64url");
    for (let before = 0; before < 6; before += 1) {
      const carried = embedded(Buffer.from(marker, "utf8"), before);
      for (const text of [carried.toString("base64url"), carried.toString("base64")]) {
        expect(
          forms.some((form) => Buffer.from(text).includes(form.bytes)),
          `${before} bytes before it`,
        ).toBe(true);
      }
    }
    // Each core comes from the marker's own bits alone: long enough never to match by chance.
    expect(Math.min(...forms.map((form) => form.bytes.length))).toBeGreaterThanOrEqual(28);
  });

  it("percent-encodes a text that needs it, as encodeURIComponent, lower-case hexadecimal and a form's + do", () => {
    const text = `Zoë ${newMarker("name")}`;
    const forms = encodedForms(text).filter((form) => form.encoding === "percent").map((form) => form.bytes.toString());
    expect(forms).toContain(encodeURIComponent(text));
    expect(forms).toContain(encodeURIComponent(text).replace(/%[0-9A-F]{2}/g, (hex) => hex.toLowerCase()));
    expect(forms).toContain(new URLSearchParams({ q: text }).toString().slice(2));
  });

  it("refuses a text too short to search for without chance matches", () => {
    expect(() => encodedForms("short")).toThrow(/at least 16/);
  });
});

describe("the scan", () => {
  const markers = () => [
    { name: "username", text: newMarker("user") },
    { name: "token", text: `d1.${newMarker("tok")}` },
  ];

  it("counts the files that hold each marker, by encoding and by place, and reads each file once", () => {
    const app = scratch();
    const temp = scratch();
    const [username, token] = markers();
    mkdirSync(join(app, "EBWebView", "Default"), { recursive: true });
    writeFileSync(join(app, "EBWebView", "Default", "state.json"), JSON.stringify({ name: username!.text }));
    writeFileSync(join(app, "EBWebView", "Default", "000003.log"), embedded(Buffer.from(username!.text, "utf16le"), 3));
    writeFileSync(join(app, "history"), `https://tauri.localhost/players?q=${encodeURIComponent(`${token!.text} x`)}`);
    writeFileSync(join(app, "cookie"), embedded(Buffer.from(token!.text), 2).toString("base64url"));
    writeFileSync(join(app, "empty"), "");
    writeFileSync(join(temp, "copy.txt"), username!.text);
    const scan = scanForMarkers(
      [
        { path: app, place: "the app's folder" },
        { path: temp, place: "the run's temporary folder" },
        // The same folder twice, through another root: each file is read once.
        { path: join(app, "EBWebView"), place: "the web folder in use" },
      ],
      [username!, token!],
    );
    expect(scan.files).toBe(6);
    expect(scan.unreadable).toBe(0);
    expect(scan.holding).toBe(5);
    expect(scan.found).toEqual(
      expect.arrayContaining([
        { marker: "username", encoding: "utf8", place: "the app's folder", files: 1 },
        { marker: "username", encoding: "utf16le", place: "the app's folder", files: 1 },
        { marker: "username", encoding: "utf8", place: "the run's temporary folder", files: 1 },
        { marker: "token", encoding: "utf8", place: "the app's folder", files: 1 },
        { marker: "token", encoding: "base64url", place: "the app's folder", files: 1 },
      ]),
    );
    expect(scan.found).toHaveLength(5);
    expect(scan.byMarker).toEqual({ username: 3, token: 2 });
  });

  it("never follows a link, and leaves out a file older than its place's limit", () => {
    const app = scratch();
    const outside = scratch();
    const temp = scratch();
    const [username] = markers();
    writeFileSync(join(outside, "member.txt"), username!.text);
    symlinkSync(join(outside, "member.txt"), join(app, "link-to-a-file"));
    symlinkSync(outside, join(app, "link-to-a-folder"));
    writeFileSync(join(temp, "old.txt"), username!.text);
    const old = new Date(Date.now() - 3_600_000);
    utimesSync(join(temp, "old.txt"), old, old);
    writeFileSync(join(temp, "new.txt"), "nothing of the member's");
    const scan = scanForMarkers(
      [
        { path: app, place: "the app's folder" },
        { path: temp, place: "%TEMP%", newerThan: Date.now() - 60_000 },
        { path: join(app, "not-there"), place: "a folder that is not there" },
      ],
      [username!],
    );
    expect(scan).toMatchObject({ files: 1, older: 1, holding: 0, found: [], unreadable: 0 });
  });

  it("counts a file it cannot read apart, never as holding nothing", () => {
    const app = scratch();
    const [username] = markers();
    writeFileSync(join(app, "locked"), username!.text);
    writeFileSync(join(app, "open"), "nothing");
    const fs = {
      ...nodeFs,
      openSync: (path: nodeFs.PathLike, flags: nodeFs.OpenMode) => {
        if (String(path).endsWith("locked")) throw Object.assign(new Error("busy"), { code: "EBUSY" });
        return nodeFs.openSync(path, flags);
      },
    };
    const scan = scanForMarkers([{ path: app, place: "the app's folder" }], [username!], { fs });
    expect(scan).toMatchObject({ files: 1, unreadable: 1, codes: { EBUSY: 1 }, holding: 0 });
  });

  it("finds a marker split across two of its reads", () => {
    const app = scratch();
    const [username] = markers();
    const filler = Buffer.alloc(64 * 1024 - 5, 0x20);
    writeFileSync(join(app, "large"), Buffer.concat([filler, Buffer.from(username!.text), filler]));
    expect(scanForMarkers([{ path: app, place: "the app's folder" }], [username!]).holding).toBe(1);
  });

  it("names each file that held a marker by its place and its path under it, only when asked (the calibration's record)", () => {
    const app = scratch();
    const temp = scratch();
    const [username, token] = markers();
    mkdirSync(join(app, "EBWebView", "Default"), { recursive: true });
    writeFileSync(join(app, "EBWebView", "Default", "state.json"), JSON.stringify({ name: username!.text, token: token!.text }));
    writeFileSync(join(temp, "copy.txt"), username!.text);
    writeFileSync(join(temp, "nothing.txt"), "nothing of the member's");
    const places = [
      { path: app, place: "the app's folder" },
      { path: temp, place: "%TEMP%" },
    ];
    const scan = scanForMarkers(places, [username!, token!, { name: "unused", text: newMarker("unused") }], { holders: true });
    expect(scan.holders).toEqual({
      username: expect.arrayContaining([
        { place: "the app's folder", path: join("EBWebView", "Default", "state.json") },
        { place: "%TEMP%", path: "copy.txt" },
      ]),
      token: [{ place: "the app's folder", path: join("EBWebView", "Default", "state.json") }],
      unused: [],
    });
    expect(scan.holders?.username).toHaveLength(2);
    expect(scan.unfinished).toBe(false);
    expect(scanForMarkers(places, [username!])).not.toHaveProperty("holders");
  });

  it("never enters a folder its place leaves out, named in any case where the scan is caseless", () => {
    const root = scratch();
    const [username] = markers();
    mkdirSync(join(root, "workspace", "deep"), { recursive: true });
    mkdirSync(join(root, "kept"), { recursive: true });
    writeFileSync(join(root, "workspace", "deep", "a.txt"), username!.text);
    writeFileSync(join(root, "kept", "b.txt"), username!.text);
    const left = scanForMarkers([{ path: root, place: "C:", except: [join(root, "workspace")] }], [username!]);
    expect(left).toMatchObject({ files: 1, holding: 1, byMarker: { username: 1 } });
    const other = join(root, "WORKSPACE");
    expect(scanForMarkers([{ path: root, place: "C:", except: [other] }], [username!])).toMatchObject({ files: 2, holding: 2 });
    expect(scanForMarkers([{ path: root, place: "C:", except: [other] }], [username!], { caseless: true })).toMatchObject({ files: 1, holding: 1 });
  });

  it("stops at its deadline and says it did not finish", () => {
    const app = scratch();
    const [username] = markers();
    writeFileSync(join(app, "file"), username!.text);
    const scan = scanForMarkers([{ path: app, place: "the app's folder" }], [username!], { deadline: Date.now() - 1 });
    expect(scan).toMatchObject({ files: 0, holding: 0, unfinished: true });
    expect(describeScan(scan)).toContain("the scan stopped at its deadline, unfinished");
  });

  it("says counts and booleans only: no marker, no path", () => {
    const app = scratch();
    const [username, token] = markers();
    writeFileSync(join(app, "file"), `${username!.text} ${token!.text}`);
    const scan = scanForMarkers([{ path: app, place: "the app's folder" }], [username!, token!]);
    const said = describeScan(scan);
    expect(said).toContain("2 of 2 marker(s) found");
    expect(said).toContain("username: 1 file(s)");
    expect(said).not.toContain(username!.text);
    expect(said).not.toContain(token!.text);
    expect(said).not.toContain(app);
    expect(describeScan(scanForMarkers([{ path: app, place: "the app's folder" }], [{ name: "other", text: newMarker("other") }]))).toContain(
      "none of 1 marker(s) found in 1 file(s) read",
    );
  });
});

/*
  RV-X-A7: once every process of the app has exited, a file the scan cannot read may hold a marker,
  so a check that claims "found nowhere" fails on it (as LM23's and LM24's rule does). A file the
  app's last process held as it exited, or one another program holds for a moment (an indexer, a
  scanner), is read once it is free: the scan after the exit reads again, once a second, for
  AFTER_EXIT_READ_WITHIN at most.
*/
describe("the scan after the app's exit", () => {
  const markers = () => [{ name: "username", text: newMarker("user") }];
  /** A clock that each sleep moves on by its own length. */
  const clock = () => {
    let at = 0;
    return { now: () => at, sleep: async (ms: number) => void (at += ms) };
  };
  /** A file system that refuses `name` with `code` for its first `times` opens. */
  const refusing = (name: string, code: string, times: number) => {
    let refused = 0;
    return {
      ...nodeFs,
      openSync: (path: nodeFs.PathLike, flags: nodeFs.OpenMode) => {
        if (String(path).endsWith(name) && refused < times) {
          refused += 1;
          throw Object.assign(new Error("refused"), { code });
        }
        return nodeFs.openSync(path, flags);
      },
    };
  };

  it("reads a file another program held as soon as it is free, and says what it read then", async () => {
    const app = scratch();
    const [username] = markers();
    writeFileSync(join(app, "held"), "nothing of the member's");
    const fs = refusing("held", "EPERM", 2);
    const { now, sleep } = clock();
    const after = await scanAfterExit(() => scanForMarkers([{ path: app, place: "the app's folder" }], [username!], { fs }), { now, sleep });
    expect(after.scans).toBe(3);
    expect(after.scan).toMatchObject({ files: 1, unreadable: 0, holding: 0 });
  });

  it("finds a marker in a file that was held at first", async () => {
    const app = scratch();
    const [username] = markers();
    writeFileSync(join(app, "held"), username!.text);
    const fs = refusing("held", "EBUSY", 1);
    const { now, sleep } = clock();
    const after = await scanAfterExit(() => scanForMarkers([{ path: app, place: "the app's folder" }], [username!], { fs }), { now, sleep });
    expect(after.scans).toBe(2);
    expect(after.scan.byMarker.username).toBe(1);
  });

  it("gives up after AFTER_EXIT_READ_WITHIN, the file still unread, so the check that reads it fails", async () => {
    const app = scratch();
    const [username] = markers();
    writeFileSync(join(app, "held"), "nothing");
    const fs = refusing("held", "EPERM", Number.POSITIVE_INFINITY);
    const { now, sleep } = clock();
    const after = await scanAfterExit(() => scanForMarkers([{ path: app, place: "the app's folder" }], [username!], { fs }), { now, sleep });
    expect(AFTER_EXIT_READ_WITHIN).toBe(10_000);
    expect(after.scans).toBe(11);
    expect(now()).toBe(AFTER_EXIT_READ_WITHIN);
    expect(after.scan).toMatchObject({ unreadable: 1, codes: { EPERM: 1 } });
    expect(describeScan(after.scan)).toContain("1 could not be read (EPERM 1)");
  });

  it("reads again while the walk did not finish, and not at all once it read everything or found a marker", async () => {
    const results = [{ unfinished: true }, { unfinished: false }].map((part) => ({ files: 1, older: 0, unreadable: 0, codes: {}, holding: 0, found: [], byMarker: { username: 0 }, markers: 1, ...part }));
    const { now, sleep } = clock();
    let next = 0;
    const unfinished = await scanAfterExit(() => results[Math.min(next++, results.length - 1)]!, { now, sleep });
    expect(unfinished).toMatchObject({ scans: 2, scan: { unfinished: false } });
    const clean = { files: 3, older: 0, unreadable: 0, codes: {}, holding: 0, found: [], byMarker: { username: 0 }, markers: 1, unfinished: false };
    expect((await scanAfterExit(() => clean, clock())).scans).toBe(1);
    const markerWithUnread = { ...clean, unreadable: 2, codes: { EBUSY: 2 }, holding: 1, byMarker: { username: 1 } };
    expect((await scanAfterExit(() => markerWithUnread, clock())).scans).toBe(1);
  });
});

/*
  LM4 (8w; server.md R2, SC12): the token the app holds is never the check's to know (it is read
  from no credential and kept by no recording), so the scan looks for its shape, `d1.` and 43
  base64url characters, in the same four encodings: as text, as UTF-16LE, percent-encoded, and
  inside base64url or base64.
*/
describe("a desktop token's shape, wherever it is", () => {
  /** A token of the server's shape (server.md §3.3: d1. and 32 random bytes in base64url), new at each call. */
  const token = () => `d1.${randomBytes(32).toString("base64url")}`;
  /** Each of a text's characters percent-encoded, in upper or lower case. */
  const escaped = (text: string, lower = false) => [...Buffer.from(text)].map((byte) => `%${byte.toString(16).padStart(2, "0")[lower ? "toLowerCase" : "toUpperCase"]()}`).join("");

  it("is the server's: d1. and 43 base64url characters", () => {
    expect(DESKTOP_TOKEN.source).toBe("d1\\.[A-Za-z0-9_-]{43}");
    expect(DESKTOP_TOKEN.test(token())).toBe(true);
    expect(token()).toHaveLength(46);
  });

  it("is found as text, percent-encoded, and inside base64url or base64 from any of their offsets", () => {
    const each = token();
    expect(tokenFormsInText(`{"token":"${each}"}`)).toEqual(["utf8"]);
    expect(tokenFormsInText(`/players?next=${each.replace(".", "%2E")}`)).toEqual(["percent"]);
    expect(tokenFormsInText(escaped(each))).toEqual(["percent"]);
    expect(tokenFormsInText(escaped(each, true))).toEqual(["percent"]);
    for (const before of [0, 1, 2, 3, 4, 5]) {
      for (const alphabet of ["base64url", "base64"] as const) {
        const carried = Buffer.concat([randomBytes(before), Buffer.from(`{"t":"${each}"}`), randomBytes(5)]).toString(alphabet);
        expect(tokenFormsInText(`cookie=${carried}; path=/`), `${alphabet} after ${before} byte(s)`).toEqual(["base64url"]);
      }
    }
  });

  it("is not found where its shape is not: another prefix, a character short, or text with none", () => {
    const each = token();
    for (const text of [`d2.${each.slice(3)}`, `s1.${each.slice(3)}`, `${each.slice(0, 45)} `, each.replace(".", ""), "nothing of a session", randomBytes(4096).toString("base64url")]) {
      expect(tokenFormsInText(text)).toEqual([]);
    }
  });

  it("finds a token's UTF-16LE bytes at either alignment, and its other forms in bytes as in text", () => {
    const each = token();
    for (const before of [0, 1, 2, 3]) {
      expect(tokenFormsInBytes(embedded(Buffer.from(each, "utf16le"), before)), `after ${before} byte(s)`).toEqual(["utf16le"]);
      expect(tokenFormsInBytes(embedded(Buffer.from(each), before))).toEqual(["utf8"]);
    }
    expect(tokenFormsInBytes(Buffer.from(escaped(each)))).toEqual(["percent"]);
    expect(tokenFormsInBytes(Buffer.from(embedded(Buffer.from(each), 2).toString("base64url")))).toEqual(["base64url"]);
    expect(tokenFormsInBytes(randomBytes(64 * 1024))).toEqual([]);
  });

  it("closes over nothing of its module, so that the window's document can run its source", () => {
    const each = token();
    const alone = new Function("text", `return (${tokenFormsInText.toString()})(text);`) as (text: string) => string[];
    expect(alone(`x ${each} y`)).toEqual(["utf8"]);
    expect(alone(escaped(each))).toEqual(["percent"]);
    expect(alone(Buffer.from(each).toString("base64"))).toEqual(["base64url"]);
    expect(alone("none")).toEqual([]);
  });

  it("scans every file of its places, by encoding and by place, never through a link, each file once", () => {
    const app = scratch();
    const outside = scratch();
    const temp = scratch();
    mkdirSync(join(app, "web", "0123456789abcdef", "EBWebView", "Default"), { recursive: true });
    const web = join(app, "web", "0123456789abcdef", "EBWebView", "Default");
    writeFileSync(join(web, "Preferences"), JSON.stringify({ session: token() }));
    writeFileSync(join(web, "000003.log"), embedded(Buffer.from(token(), "utf16le"), 3));
    writeFileSync(join(web, "History"), `https://tauri.localhost/x?t=${escaped(token())}`);
    writeFileSync(join(web, "Cookies"), embedded(Buffer.from(token()), 2).toString("base64url"));
    writeFileSync(join(web, "Clean"), "nothing of a session");
    writeFileSync(join(outside, "elsewhere.txt"), token());
    symlinkSync(join(outside, "elsewhere.txt"), join(app, "link-to-a-file"));
    symlinkSync(outside, join(app, "link-to-a-folder"));
    writeFileSync(join(temp, "old.txt"), token());
    const old = new Date(Date.now() - 3_600_000);
    utimesSync(join(temp, "old.txt"), old, old);
    const scan = scanForTokens([
      { path: app, place: "the app's folder" },
      { path: join(app, "web"), place: "the web folder in use" },
      { path: temp, place: "%TEMP%", newerThan: Date.now() - 60_000 },
    ]);
    expect(scan).toMatchObject({ files: 5, older: 1, unreadable: 0, holding: 4, unfinished: false });
    expect(scan.found).toEqual(
      expect.arrayContaining([
        { encoding: "utf8", place: "the app's folder", files: 1 },
        { encoding: "utf16le", place: "the app's folder", files: 1 },
        { encoding: "percent", place: "the app's folder", files: 1 },
        { encoding: "base64url", place: "the app's folder", files: 1 },
      ]),
    );
    expect(scan.found).toHaveLength(4);
  });

  it("finds a token split across two of its reads, in each encoding", () => {
    const app = scratch();
    const filler = Buffer.alloc(64 * 1024 - 21, 0x20);
    const each = token();
    writeFileSync(join(app, "text"), Buffer.concat([filler, Buffer.from(each), filler]));
    writeFileSync(join(app, "wide"), Buffer.concat([filler, Buffer.from(each, "utf16le"), filler]));
    writeFileSync(join(app, "escaped"), Buffer.concat([filler, Buffer.from(escaped(each)), filler]));
    writeFileSync(join(app, "carried"), Buffer.concat([filler, Buffer.from(Buffer.concat([randomBytes(4000), Buffer.from(each), randomBytes(4000)]).toString("base64")), filler]));
    const scan = scanForTokens([{ path: app, place: "the app's folder" }]);
    expect(scan.holding).toBe(4);
    expect(scan.found.map((found) => found.encoding).sort()).toEqual(["base64url", "percent", "utf16le", "utf8"]);
  });

  it("counts a file it cannot read apart, and stops at its deadline", () => {
    const app = scratch();
    writeFileSync(join(app, "locked"), token());
    writeFileSync(join(app, "open"), "nothing");
    const fs = {
      ...nodeFs,
      openSync: (path: nodeFs.PathLike, flags: nodeFs.OpenMode) => {
        if (String(path).endsWith("locked")) throw Object.assign(new Error("busy"), { code: "EBUSY" });
        return nodeFs.openSync(path, flags);
      },
    };
    expect(scanForTokens([{ path: app, place: "the app's folder" }], { fs })).toMatchObject({ files: 1, unreadable: 1, codes: { EBUSY: 1 }, holding: 0 });
    expect(scanForTokens([{ path: app, place: "the app's folder" }], { deadline: Date.now() - 1 })).toMatchObject({ files: 0, unfinished: true });
  });

  it("says counts, encodings and places only: never a token, never a path", () => {
    const app = scratch();
    const each = token();
    writeFileSync(join(app, "held"), each);
    const held = describeTokenScan(scanForTokens([{ path: app, place: "the app's folder" }]));
    expect(held).toBe("a token's shape found in 1 of 1 file(s) read: the app's folder as utf8 1");
    expect(held).not.toContain(each);
    expect(held).not.toContain(app);
    const clean = scratch();
    writeFileSync(join(clean, "none"), "nothing");
    expect(describeTokenScan(scanForTokens([{ path: clean, place: "the app's folder" }]))).toBe("no token's shape, in any of the 4 encodings, in 1 file(s) read");
  });
});
