import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { describeScan, ENCODINGS, encodedForms, MARKER_LENGTH, newMarker, scanForMarkers } from "./native-check-scan.mjs";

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
    for (const kind of ["", "a b", "x-1", "averyveryverylongkind", "名前"]) expect(() => newMarker(kind), kind).toThrow(/kind/);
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
