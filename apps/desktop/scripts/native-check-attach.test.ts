import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ATTACH_WITHIN,
  BROWSER_FOLDER,
  CDP_WITHIN,
  PORT_FILE,
  PORT_FILE_WITHIN,
  WEB_FOLDER_STATE,
  WEB_ROOT,
  attachCapabilities,
  attachEnvironment,
  browserOf,
  cdpCrashPage,
  cdpEvaluate,
  claimedState,
  describeFolder,
  folderInUse,
  ownerTag,
  pageTarget,
  parsePortFile,
  readText,
  retryUntil,
  sameWindowsFolder,
  waitForPort,
  webFolderState,
  withoutPaths,
} from "./native-check-attach.mjs";

/*
  Attach mode (native-check-attach.mjs; PLAN-phase8 K8 and 8a; local-protection.md §3.13): what the
  native check reads to attach to the WebDriver build it starts itself on Windows, and the DevTools
  protocol fallback, held here on Linux. The port file's parsing, the folder in use, the session's
  capabilities, the launch's environment, and every wait's deadline; F0 itself runs on Windows, in
  the release native check (docs/2.0/TESTING.md §4).
*/

const GUID = "3f0b5c2e-7d41-4a8e-9c3b-1d2e3f405162";
const BROWSER = `/devtools/browser/${GUID}`;
const ORIGIN = "https://tauri.localhost";

describe("the port file (DevToolsActivePort)", () => {
  it("reads Chromium's two lines: the port, then the browser's path", () => {
    expect(parsePortFile(`54321\n${BROWSER}`)).toEqual({ port: 54321, browser: BROWSER });
    expect(parsePortFile(`54321\r\n${BROWSER}\r\n`)).toEqual({ port: 54321, browser: BROWSER });
    expect(parsePortFile(`1\n${BROWSER}\n`)).toEqual({ port: 1, browser: BROWSER });
    expect(parsePortFile(`65535\n${BROWSER}`)).toEqual({ port: 65535, browser: BROWSER });
  });

  it("refuses a file caught half written, or that is not Chromium's", () => {
    for (const text of [
      "",
      "54321",
      "54321\n",
      "54321\n/devtools/bro",
      `\n${BROWSER}`,
      `0\n${BROWSER}`,
      `65536\n${BROWSER}`,
      `054321\n${BROWSER}`,
      `5432a\n${BROWSER}`,
      ` 54321\n${BROWSER}`,
      `-1\n${BROWSER}`,
      "54321\n/devtools/page/abc",
      "54321\n/devtools/browser/",
      "54321\n/devtools/browser/a b",
      "54321\nhttp://127.0.0.1:54321/devtools/browser/abc",
      `54321\n${BROWSER}\nmore`,
    ]) {
      expect(parsePortFile(text), JSON.stringify(text)).toBeNull();
    }
    expect(parsePortFile(undefined as unknown as string)).toBeNull();
  });
});

describe("the session's capabilities", () => {
  it("are exactly what Microsoft documents for attaching to a WebView2 app: no tauri:options, so tauri-driver passes them through", () => {
    expect(attachCapabilities(54321)).toEqual({
      capabilities: { alwaysMatch: { browserName: "webview2", "ms:edgeOptions": { debuggerAddress: "127.0.0.1:54321" } } },
    });
    const always = attachCapabilities(9222).capabilities.alwaysMatch as Record<string, unknown>;
    expect(Object.keys(always).sort()).toEqual(["browserName", "ms:edgeOptions"]);
    expect(Object.keys(always["ms:edgeOptions"] as object)).toEqual(["debuggerAddress"]);
    // Never a launch: no binary, no arguments, no web view options of tauri-driver's own.
    expect(JSON.stringify(attachCapabilities(9222))).not.toMatch(/tauri:options|binary|args|webviewOptions|localhost/);
  });

  it("refuse anything but a port", () => {
    for (const port of [0, 65536, -1, 1.5, Number.NaN, "9222" as unknown as number]) expect(() => attachCapabilities(port), String(port)).toThrow(RangeError);
  });
});

describe("the attach start's environment", () => {
  it("carries no WEBVIEW2_* variable in any case, so the web view runs on the app's own data folder, and HTTPS_PROXY at the run's proxy", () => {
    const env = {
      PATH: "C:\\Windows",
      WEBVIEW2_USER_DATA_FOLDER: "C:\\elsewhere",
      webview2_additional_browser_arguments: "--x",
      WebView2_Browser_Executable_Folder: "C:\\fixed",
      WEBVIEW2_RELEASE_CHANNEL_PREFERENCE: "1",
      https_proxy: "http://somewhere:1",
      LOCALAPPDATA: "C:\\Users\\x\\AppData\\Local",
    };
    const launched = attachEnvironment(env, "http://127.0.0.1:4000");
    expect(Object.keys(launched).filter((key) => key.toUpperCase().startsWith("WEBVIEW2"))).toEqual([]);
    expect(Object.keys(launched).filter((key) => key.toUpperCase() === "HTTPS_PROXY")).toEqual(["HTTPS_PROXY"]);
    expect(launched).toEqual({ PATH: "C:\\Windows", LOCALAPPDATA: "C:\\Users\\x\\AppData\\Local", HTTPS_PROXY: "http://127.0.0.1:4000" });
    // The environment it was given stays as it was.
    expect(env.WEBVIEW2_USER_DATA_FOLDER).toBe("C:\\elsewhere");
  });
});

describe("the folder in use", () => {
  const app = join("C:", "app.uniiverse.desktop");
  const files = (entries: Record<string, string>) => (path: string) => entries[path] ?? null;
  // As web_folder.rs writes it (8n): format 1's six fields.
  const state = (fields: Record<string, unknown>) => JSON.stringify({ format: 1, origin: "https://uniiverse.example", folder: "0123456789abcdef", owner: null, disk: false, notice: null, ...fields });

  it("is the top-level EBWebView on a phase 7 build, which writes no web-folder.json", () => {
    expect(folderInUse(app, files({}))).toEqual({ folder: join(app, BROWSER_FOLDER), from: "top-level" });
    expect(describeFolder({ from: "top-level" })).toBe("the top-level EBWebView");
  });

  it("is the folder web-folder.json names, with WebView2's EBWebView under it", () => {
    const named = join(app, WEB_ROOT, "0123456789abcdef", BROWSER_FOLDER);
    expect(folderInUse(app, files({ [join(app, WEB_FOLDER_STATE)]: state({}) }))).toEqual({ folder: named, from: "web-folder.json" });
    expect(folderInUse(app, files({ [join(app, WEB_FOLDER_STATE)]: state({ owner: "0123456789abcdef0123456789abcdef" }) }))).toEqual({ folder: named, from: "web-folder.json" });
    expect(folderInUse(app, files({ [join(app, WEB_FOLDER_STATE)]: state({ owner: "0123456789abcdef0123456789abcdef", disk: true }) }))).toEqual({ folder: named, from: "web-folder.json" });
    expect(folderInUse(app, files({ [join(app, WEB_FOLDER_STATE)]: state({ notice: "accountEnded", disk: true }) }))).toEqual({ folder: named, from: "web-folder.json" });
    // The file as the shell writes it, byte for byte (serde's field order, no spaces).
    const written = '{"format":1,"origin":"https://uniiverse.example","folder":"0123456789abcdef","owner":null,"disk":true,"notice":null}';
    expect(folderInUse(app, files({ [join(app, WEB_FOLDER_STATE)]: written }))).toEqual({ folder: named, from: "web-folder.json" });
    // A newer format's file: the window still uses the folder it names (local-protection §3.2, row 2).
    expect(folderInUse(app, files({ [join(app, WEB_FOLDER_STATE)]: JSON.stringify({ format: 2, folder: "0123456789abcdef", extra: true }) }))).toEqual({ folder: named, from: "web-folder.json" });
    expect(describeFolder({ from: "web-folder.json" })).toBe("the folder web-folder.json names");
  });

  it("cannot be told from a web-folder.json that does not read as the design's (the check waits, and says why at its deadline)", () => {
    const why = (text: string) => {
      const found = folderInUse(app, files({ [join(app, WEB_FOLDER_STATE)]: text }));
      expect(found.folder, text).toBeNull();
      return "why" in found ? found.why : "";
    };
    expect(why("{")).toMatch(/^web-folder\.json /);
    for (const text of [
      "{",
      "[]",
      "null",
      JSON.stringify({ format: 0, folder: "0123456789abcdef" }),
      JSON.stringify({ format: "1", folder: "0123456789abcdef" }),
      state({ folder: "0123456789ABCDEF" }),
      state({ folder: "0123456789abcde" }),
      state({ folder: "../../elsewhere" }),
      state({ folder: 1234567890123456 }),
      state({ owner: "short" }),
      state({ origin: 1 }),
      state({ origin: "" }),
      state({ extra: true }),
      state({ disk: "true" }),
      state({ disk: null }),
      state({ notice: "other" }),
      state({ notice: false }),
      // A folder with an owner carries no notice (web_folder.rs, State::valid).
      state({ owner: "0123456789abcdef0123456789abcdef", notice: "accountEnded" }),
      // Phase 8's earlier draft of the file, with four fields: not format 1 as written.
      JSON.stringify({ format: 1, origin: "https://uniiverse.example", folder: "0123456789abcdef", owner: null }),
      JSON.stringify({ format: 1, origin: "https://uniiverse.example", folder: "0123456789abcdef", owner: null, disk: false }),
      JSON.stringify({ format: 1, folder: "0123456789abcdef", owner: null }),
      JSON.stringify({ format: 2 }),
      JSON.stringify({ format: 2, folder: "../x" }),
      state({ pad: "x".repeat(1100) }),
    ]) {
      why(text);
    }
    expect(webFolderState(`${state({})}${" ".repeat(1100)}`)).toEqual({ folder: null, why: "is over 1 KiB" });
  });

  it("says so when web-folder.json cannot be read, rather than guess", () => {
    const held = () => {
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    };
    expect(folderInUse(app, held)).toEqual({ folder: null, why: "web-folder.json could not be read (EBUSY)" });
  });

  it("is read from the disk: no file is none, any other failure is an error", () => {
    const dir = mkdtempSync(join(tmpdir(), "attach-"));
    try {
      expect(readText(join(dir, "missing"))).toBeNull();
      writeFileSync(join(dir, "there"), "text");
      expect(readText(join(dir, "there"))).toBe("text");
      mkdirSync(join(dir, "folder"));
      expect(() => readText(join(dir, "folder"))).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the claim the native check plants in web-folder.json (N14: 8p's claim, until 8p)", () => {
  /** A fresh folder's state as web_folder.rs writes it: serde's field order, no owner, no notice. */
  const fresh = '{"format":1,"origin":"https://uniiverse.example","folder":"0123456789abcdef","owner":null,"disk":false,"notice":null}';
  const tag = "ebf09fba9407307b69578979c07202f4";

  it("derives the owner's tag as web_folder.rs's owner_tag does (its owner_tag_vector)", () => {
    expect(ownerTag("00000000-0000-4000-8000-000000000001")).toBe("ebf09fba9407307b69578979c07202f4");
    expect(ownerTag("00000000-0000-4000-8000-000000000002")).toBe("6e6ea2d25dbcae335224da357802fe03");
    expect(ownerTag("")).toBe("cb727a5dcbbdfe2835643ea006fca3c9");
  });

  it("claims a fresh folder's state for the tag, in the shell's field order, changing nothing else", () => {
    const claimed = claimedState(fresh, tag);
    expect(claimed).toBe('{"format":1,"origin":"https://uniiverse.example","folder":"0123456789abcdef","owner":"ebf09fba9407307b69578979c07202f4","disk":false,"notice":null}');
    expect(webFolderState(claimed ?? "")).toEqual({ folder: "0123456789abcdef", newer: false });
    expect(claimedState(fresh.replace('"disk":false', '"disk":true'), tag)).toBe(
      '{"format":1,"origin":"https://uniiverse.example","folder":"0123456789abcdef","owner":"ebf09fba9407307b69578979c07202f4","disk":true,"notice":null}',
    );
  });

  it("claims nothing but a fresh folder's state (F1: a folder is claimed once, and never beside a notice), and only for a tag", () => {
    expect(claimedState(claimedState(fresh, tag) ?? "", tag)).toBeNull();
    expect(claimedState(fresh.replace('"notice":null', '"notice":"accountEnded"'), tag)).toBeNull();
    expect(claimedState('{"format":2,"folder":"0123456789abcdef"}', tag)).toBeNull();
    expect(claimedState('{"format":1,"origin":"https://uniiverse.example","folder":"0123456789abcdef","owner":null}', tag)).toBeNull();
    expect(claimedState("{", tag)).toBeNull();
    expect(claimedState(fresh, tag.toUpperCase())).toBeNull();
    expect(claimedState(fresh, tag.slice(0, 16))).toBeNull();
  });
});

describe("Windows folders compared, and texts without paths", () => {
  it("are the same folder whatever their case, separators or trailing separator", () => {
    expect(sameWindowsFolder("C:\\Users\\A\\AppData\\Local\\app\\EBWebView", "c:/users/a/appdata/local/app/ebwebview/")).toBe(true);
    expect(sameWindowsFolder("\\\\?\\C:\\Users\\A\\EBWebView", "C:\\Users\\A\\EBWebView")).toBe(true);
    expect(sameWindowsFolder("C:\\Users\\A\\EBWebView", "C:\\Users\\A\\webview\\0123456789abcdef\\EBWebView")).toBe(false);
    expect(sameWindowsFolder("C:\\Windows\\SystemTemp\\scoped_dir1_2\\EBWebView", "C:\\Users\\A\\EBWebView")).toBe(false);
  });

  it("leave no Windows path in what F0 prints (paths name the Windows account)", () => {
    expect(withoutPaths("cannot start C:\\Users\\someone\\AppData\\Local\\x.exe: no")).toBe("cannot start <path>: no");
    expect(withoutPaths('"d:/runner/work/app.exe" and \\\\server\\share\\x')).toBe('"<path>" and <path>');
    expect(withoutPaths("session not created: cannot connect to 127.0.0.1:54321")).toBe("session not created: cannot connect to 127.0.0.1:54321");
  });
});

// ---- A DevTools endpoint of the test's own: /json/version, /json/list and a page's WebSocket ----
interface Endpoint {
  port: number;
  upgrades: IncomingHttpHeaders[];
  sent: unknown[];
  closed: number;
  close: () => Promise<void>;
}
interface Behaviour {
  version?: (port: number) => unknown;
  list?: (port: number) => unknown;
  /** What the page answers to a message: frames to send back, in order (none: it never answers). */
  answer?: (message: { id: number; method: string; params: unknown }) => unknown[];
  /** Whether /json/list never answers. */
  listHangs?: boolean;
  /** Whether /json/version never answers. */
  versionHangs?: boolean;
  /** Whether the page's socket goes once it has this message (a renderer that crashed). */
  dies?: (message: { id: number; method: string; params: unknown }) => boolean;
}
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

/** A text frame from the server: unmasked, as RFC 6455 requires of a server. */
function frame(text: string, opcode = 0x1): Buffer {
  const payload = Buffer.from(text);
  const head = payload.length < 126 ? Buffer.from([0x80 | opcode, payload.length]) : Buffer.from([0x80 | opcode, 126, payload.length >> 8, payload.length & 0xff]);
  return Buffer.concat([head, payload]);
}
/** The client's frames in `buffer` (masked, as RFC 6455 requires of a client), each with its opcode and text; what is left over. */
function frames(buffer: Buffer): { read: Array<{ opcode: number; text: string }>; rest: Buffer } {
  const read: Array<{ opcode: number; text: string }> = [];
  let at = 0;
  while (buffer.length - at >= 2) {
    const opcode = buffer[at]! & 0x0f;
    let length = buffer[at + 1]! & 0x7f;
    let offset = at + 2;
    if (length === 126) {
      if (buffer.length - offset < 2) break;
      length = buffer.readUInt16BE(offset);
      offset += 2;
    } else if (length === 127) {
      if (buffer.length - offset < 8) break;
      length = Number(buffer.readBigUInt64BE(offset));
      offset += 8;
    }
    if (buffer.length - offset < 4 + length) break;
    const mask = buffer.subarray(offset, offset + 4);
    const payload = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length));
    for (let i = 0; i < payload.length; i += 1) payload[i]! ^= mask[i % 4]!;
    read.push({ opcode, text: payload.toString("utf8") });
    at = offset + 4 + length;
  }
  return { read, rest: buffer.subarray(at) };
}

async function devtools(behaviour: Behaviour = {}): Promise<Endpoint> {
  const endpoint: Endpoint = { port: 0, upgrades: [], sent: [], closed: 0, close: async () => {} };
  const sockets = new Set<Socket>();
  const server = createServer((req, res) => {
    const body = (value: unknown) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };
    if (req.url === "/json/version") {
      if (behaviour.versionHangs) return;
      return body((behaviour.version ?? ((port: number) => ({ Browser: "Edg/1.0", webSocketDebuggerUrl: `ws://127.0.0.1:${port}${BROWSER}` })))(endpoint.port));
    }
    if (req.url === "/json/list") {
      if (behaviour.listHangs) return;
      return body(
        (behaviour.list ?? ((port: number) => [{ id: "P1", type: "page", url: `${ORIGIN}/public`, webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/P1` }]))(endpoint.port),
      );
    }
    res.writeHead(404);
    res.end();
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  server.on("upgrade", (req, socket: Socket) => {
    endpoint.upgrades.push(req.headers);
    const accept = createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    let pending: Buffer = Buffer.alloc(0);
    socket.on("data", (data: Buffer) => {
      const { read, rest } = frames(Buffer.concat([pending, data]));
      pending = rest;
      for (const { opcode, text } of read) {
        if (opcode === 0x8) {
          endpoint.closed += 1;
          socket.end(frame("", 0x8));
          continue;
        }
        const message = JSON.parse(text);
        endpoint.sent.push(message);
        for (const reply of behaviour.answer?.(message) ?? []) socket.write(frame(typeof reply === "string" ? reply : JSON.stringify(reply)));
        if (behaviour.dies?.(message)) socket.destroy();
      }
    });
    socket.on("error", () => {});
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  endpoint.port = (server.address() as AddressInfo).port;
  endpoint.close = async () => {
    for (const socket of sockets) socket.destroy();
  };
  return endpoint;
}
/** The page's answer to Runtime.evaluate, by value. */
const evaluated = (id: number, value: unknown) => ({ id, result: { result: { type: typeof value, value } } });

describe("the browser a port answers as (/json/version)", () => {
  it("is the path of its webSocketDebuggerUrl, on 127.0.0.1 and that port alone", async () => {
    const endpoint = await devtools();
    expect(await browserOf(endpoint.port)).toBe(BROWSER);
    const elsewhere = await devtools({ version: () => ({ webSocketDebuggerUrl: `ws://127.0.0.2:1${BROWSER}` }) });
    expect(await browserOf(elsewhere.port)).toBeNull();
    const none = await devtools({ version: () => ({ Browser: "x" }) });
    expect(await browserOf(none.port)).toBeNull();
  });

  it("is none when nothing answers, at its deadline", async () => {
    const hangs = await devtools({ versionHangs: true });
    const from = Date.now();
    expect(await browserOf(hangs.port, { within: 200 })).toBeNull();
    expect(Date.now() - from).toBeLessThan(2000);
    await hangs.close();
  });
});

describe("the wait for the launch's DevTools port", () => {
  const folder = join("C:", "app", BROWSER_FOLDER);
  const portFile = join(folder, PORT_FILE);
  const where = () => ({ folder, from: "top-level" as const });

  it("answers once the port file under the folder in use names a browser that answers on its port as itself", async () => {
    const reads: string[] = [];
    let calls = 0;
    const found = await waitForPort({
      where,
      read: (path: string) => {
        reads.push(path);
        calls += 1;
        return calls < 3 ? null : `40001\n${BROWSER}`;
      },
      browserAt: async (port: number) => (port === 40001 ? BROWSER : null),
      within: 2000,
      every: 10,
    });
    expect(found).toMatchObject({ ok: true, port: 40001, browser: BROWSER, folder, from: "top-level" });
    expect(new Set(reads)).toEqual(new Set([portFile]));
  });

  it("waits past the last launch's port file, and a port that answers as another browser", async () => {
    const next = "/devtools/browser/0a0b0c0d-1111-2222-3333-444455556666";
    let calls = 0;
    const found = await waitForPort({
      where,
      read: () => {
        calls += 1;
        return calls < 4 ? `40001\n${BROWSER}` : calls < 6 ? `40002\n${next}` : `40003\n${next}`;
      },
      browserAt: async (port: number) => (port === 40002 ? BROWSER : port === 40003 ? next : null),
      previous: BROWSER,
      within: 2000,
      every: 10,
    });
    expect(found).toMatchObject({ ok: true, port: 40003, browser: next });
  });

  it("gives up at its deadline, saying what it last saw", async () => {
    const cases: Array<[Parameters<typeof waitForPort>[0], RegExp]> = [
      [{ where, read: () => null, browserAt: async () => BROWSER }, /^no DevToolsActivePort under the top-level EBWebView, after 0\.3 s$/],
      [{ where, read: () => "40001\n/devtools/bro", browserAt: async () => BROWSER }, /DevToolsActivePort under the top-level EBWebView that does not parse/],
      [{ where, read: () => `40001\n${BROWSER}`, browserAt: async () => BROWSER, previous: BROWSER }, /only the last launch's DevToolsActivePort/],
      [{ where, read: () => `40001\n${BROWSER}`, browserAt: async () => null }, /the port its DevToolsActivePort names did not answer/],
      [{ where, read: () => `40001\n${BROWSER}`, browserAt: async () => "/devtools/browser/other" }, /answered as another browser/],
      [{ where: () => ({ folder: null, why: "web-folder.json does not parse" }), read: () => null, browserAt: async () => BROWSER }, /the folder in use could not be told: web-folder\.json does not parse/],
      [
        {
          where,
          read: () => {
            throw Object.assign(new Error("held"), { code: "EBUSY" });
          },
          browserAt: async () => BROWSER,
        },
        /DevToolsActivePort under the top-level EBWebView could not be read \(EBUSY\)/,
      ],
    ];
    for (const [options, why] of cases) {
      const from = Date.now();
      const found = await waitForPort({ ...options, within: 300, every: 20 });
      expect(found.ok).toBe(false);
      expect("why" in found ? found.why : "", String(why)).toMatch(why);
      expect(Date.now() - from).toBeGreaterThanOrEqual(290);
      expect(Date.now() - from).toBeLessThan(1500);
    }
  });

  it("is not held past its deadline by a port that never answers", async () => {
    const from = Date.now();
    const found = await waitForPort({ where, read: () => `40001\n${BROWSER}`, browserAt: () => new Promise<string | null>(() => {}), within: 300, every: 20 });
    expect(found).toMatchObject({ ok: false });
    expect(Date.now() - from).toBeLessThan(1500);
  });

  it("ends at once when the launch has exited", async () => {
    const from = Date.now();
    const found = await waitForPort({ where, read: () => null, browserAt: async () => BROWSER, gone: () => true, within: 5000, every: 20 });
    expect(found).toMatchObject({ ok: false });
    expect("why" in found ? found.why : "").toMatch(/^the app exited before its DevTools port answered \(no DevToolsActivePort/);
    expect(Date.now() - from).toBeLessThan(1000);
  });

  it("reads the real port file and asks the real port by default", async () => {
    const endpoint = await devtools();
    const dir = mkdtempSync(join(tmpdir(), "attach-"));
    try {
      const profile = join(dir, BROWSER_FOLDER);
      mkdirSync(profile);
      writeFileSync(join(profile, PORT_FILE), `${endpoint.port}\n${BROWSER}`);
      const found = await waitForPort({ where: () => folderInUse(dir), within: 3000, every: 20 });
      expect(found).toMatchObject({ ok: true, port: endpoint.port, browser: BROWSER, folder: profile, from: "top-level" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("has deadlines of a minute for the port file and the session, as msedgedriver's own wait for the port file", () => {
    expect(PORT_FILE_WITHIN).toBe(60_000);
    expect(ATTACH_WITHIN).toBe(60_000);
    expect(CDP_WITHIN).toBe(15_000);
  });
});

describe("the page target the fallback drives", () => {
  const target = (fields: Record<string, unknown>) => ({ id: "P1", type: "page", url: `${ORIGIN}/public`, webSocketDebuggerUrl: "ws://127.0.0.1:40001/devtools/page/P1", ...fields });

  it("is a page of the app's origin, with its socket on 127.0.0.1 at the port the app's own port file named", () => {
    expect(pageTarget([target({})], { port: 40001, origin: ORIGIN })).toEqual({ socket: "ws://127.0.0.1:40001/devtools/page/P1" });
    expect(pageTarget([target({ type: "service_worker" }), target({ id: "P2", webSocketDebuggerUrl: "ws://127.0.0.1:40001/devtools/page/P2" })], { port: 40001, origin: ORIGIN })).toEqual({
      socket: "ws://127.0.0.1:40001/devtools/page/P2",
    });
  });

  it("is never another origin's page, another host's or port's socket, a browser socket, or anything not a page", () => {
    for (const fields of [
      { url: "https://example.com/" },
      { url: "about:blank" },
      { url: "not a url" },
      { type: "service_worker" },
      { type: "iframe" },
      { webSocketDebuggerUrl: "ws://127.0.0.2:40001/devtools/page/P1" },
      { webSocketDebuggerUrl: "ws://localhost:40001/devtools/page/P1" },
      { webSocketDebuggerUrl: "ws://127.0.0.1:40002/devtools/page/P1" },
      { webSocketDebuggerUrl: "wss://127.0.0.1:40001/devtools/page/P1" },
      { webSocketDebuggerUrl: "ws://user:pw@127.0.0.1:40001/devtools/page/P1" },
      { webSocketDebuggerUrl: `ws://127.0.0.1:40001${BROWSER}` },
      { webSocketDebuggerUrl: "ws://127.0.0.1:40001/devtools/page/P1?x=1" },
      { webSocketDebuggerUrl: undefined },
    ]) {
      expect(pageTarget([target(fields)], { port: 40001, origin: ORIGIN }), JSON.stringify(fields)).toBeNull();
    }
    expect(pageTarget(null, { port: 40001, origin: ORIGIN })).toBeNull();
    expect(pageTarget([null, 1, "x"], { port: 40001, origin: ORIGIN })).toBeNull();
  });
});

describe("the fallback: the DevTools protocol over Node's own WebSocket", () => {
  it("evaluates in the app's page and returns the value, with no Origin header in its handshake (Chromium refuses one without --remote-allow-origins)", async () => {
    const endpoint = await devtools({ answer: (message) => [{ method: "Runtime.executionContextCreated", params: {} }, evaluated(message.id, { origin: ORIGIN, ipc: true })] });
    const value = await cdpEvaluate(endpoint.port, "({ origin: location.origin })", { origin: ORIGIN });
    expect(value).toEqual({ origin: ORIGIN, ipc: true });
    expect(endpoint.upgrades).toHaveLength(1);
    expect(endpoint.upgrades[0]).not.toHaveProperty("origin");
    expect(endpoint.sent).toEqual([{ id: 1, method: "Runtime.evaluate", params: { expression: "({ origin: location.origin })", returnByValue: true, awaitPromise: true } }]);
    // The socket is closed once the answer is in.
    await expect.poll(() => endpoint.closed, { timeout: 2000 }).toBe(1);
  });

  it("fails with the page's exception, cut short, and closes its socket", async () => {
    const endpoint = await devtools({ answer: (message) => [{ id: message.id, result: { result: { type: "object" }, exceptionDetails: { text: "Uncaught", exception: { description: `ReferenceError: ${"x".repeat(500)}` } } } }] });
    const error = await cdpEvaluate(endpoint.port, "nope", { origin: ORIGIN }).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/^the expression threw: ReferenceError: x+$/);
    expect((error as Error).message.length).toBeLessThan(260);
    await expect.poll(() => endpoint.closed, { timeout: 2000 }).toBe(1);
  });

  it("fails with the protocol's error", async () => {
    const endpoint = await devtools({ answer: (message) => [{ id: message.id, error: { code: -32601, message: "'Runtime.evaluate' wasn't found" } }] });
    await expect(cdpEvaluate(endpoint.port, "1", { origin: ORIGIN })).rejects.toThrow(/^Runtime\.evaluate: 'Runtime\.evaluate' wasn't found$/);
  });

  it("opens no socket when no page of the app's origin is listed", async () => {
    const endpoint = await devtools({ list: (port) => [{ id: "P1", type: "page", url: "https://example.com/", webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/P1` }] });
    await expect(cdpEvaluate(endpoint.port, "1", { origin: ORIGIN })).rejects.toThrow(/no page of the app's origin among the DevTools targets/);
    expect(endpoint.upgrades).toEqual([]);
  });

  it("gives up at its deadline when /json/list never answers", async () => {
    const endpoint = await devtools({ listHangs: true });
    const from = Date.now();
    await expect(cdpEvaluate(endpoint.port, "1", { origin: ORIGIN, within: 300 })).rejects.toThrow(/^no answer from \/json\/list in 0\.3 s$/);
    expect(Date.now() - from).toBeLessThan(2000);
    await endpoint.close();
  });

  it("gives up at its deadline when the page never answers, and closes its socket", async () => {
    const endpoint = await devtools({ answer: () => [] });
    const from = Date.now();
    await expect(cdpEvaluate(endpoint.port, "1", { origin: ORIGIN, within: 400 })).rejects.toThrow(/^no answer over the DevTools protocol in 0\.4 s$/);
    expect(Date.now() - from).toBeLessThan(2000);
    await expect.poll(() => endpoint.closed, { timeout: 2000 }).toBe(1);
  });

  it("says so where Node has no WebSocket, before it asks anything", async () => {
    const endpoint = await devtools();
    await expect(cdpEvaluate(endpoint.port, "1", { origin: ORIGIN, WebSocket: null as unknown as typeof WebSocket })).rejects.toThrow(/no WebSocket/);
    expect(endpoint.upgrades).toEqual([]);
  });
});

describe("a renderer crash over the DevTools protocol (LM24)", () => {
  const enabled = (message: { id: number; method: string }) => (message.method === "Inspector.enable" ? [{ id: message.id, result: {} }] : []);

  it("enables the Inspector domain, sends Page.crash, and has crashed once Inspector.targetCrashed comes; its socket is closed", async () => {
    const endpoint = await devtools({ answer: (message) => (message.method === "Page.crash" ? [{ method: "Inspector.targetCrashed", params: {} }] : enabled(message)) });
    expect(await cdpCrashPage(endpoint.port, { origin: ORIGIN })).toEqual({ crashed: true, why: null });
    expect(endpoint.sent).toEqual([
      { id: 1, method: "Inspector.enable" },
      { id: 2, method: "Page.crash" },
    ]);
    expect(endpoint.upgrades[0]).not.toHaveProperty("origin");
    await expect.poll(() => endpoint.closed, { timeout: 2000 }).toBe(1);
  });

  it("has crashed when the page's socket goes after Page.crash, and not when it goes before", async () => {
    const after = await devtools({ answer: enabled, dies: (message) => message.method === "Page.crash" });
    expect(await cdpCrashPage(after.port, { origin: ORIGIN })).toEqual({ crashed: true, why: null });
    const before = await devtools({ dies: (message) => message.method === "Inspector.enable" });
    const early = await cdpCrashPage(before.port, { origin: ORIGIN });
    expect(early.crashed).toBe(false);
    expect(early.why).toMatch(/^the DevTools socket (closed before Page\.crash|failed)$/);
  });

  it("has not crashed when the protocol refuses Page.crash, or the page still answers at its deadline", async () => {
    const refused = await devtools({ answer: (message) => (message.method === "Page.crash" ? [{ id: message.id, error: { code: -32601, message: "'Page.crash' wasn't found" } }] : enabled(message)) });
    expect(await cdpCrashPage(refused.port, { origin: ORIGIN })).toEqual({ crashed: false, why: "Page.crash: 'Page.crash' wasn't found" });
    const alive = await devtools({ answer: enabled });
    const from = Date.now();
    expect(await cdpCrashPage(alive.port, { origin: ORIGIN, within: 400 })).toEqual({ crashed: false, why: "the page did not crash within 0.4 s of Page.crash" });
    expect(Date.now() - from).toBeLessThan(2000);
    await expect.poll(() => alive.closed, { timeout: 2000 }).toBe(1);
  });

  it("opens no socket when no page of the app's origin is listed, and never throws", async () => {
    const endpoint = await devtools({ list: (port) => [{ id: "P1", type: "page", url: "https://example.com/", webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/P1` }] });
    expect(await cdpCrashPage(endpoint.port, { origin: ORIGIN })).toEqual({ crashed: false, why: "no page of the app's origin among the DevTools targets" });
    expect(endpoint.upgrades).toEqual([]);
    const hangs = await devtools({ listHangs: true });
    expect(await cdpCrashPage(hangs.port, { origin: ORIGIN, within: 300 })).toEqual({ crashed: false, why: "no answer from /json/list in 0.3 s" });
    await hangs.close();
  });
});

describe("a step retried until it answers as expected", () => {
  it("answers with the first accepted value", async () => {
    let calls = 0;
    const found = await retryUntil(
      async () => {
        calls += 1;
        if (calls === 1) throw new Error("not yet");
        return calls;
      },
      (value: number) => (value >= 3 ? true : `only ${value}`),
      { within: 2000, every: 10 },
    );
    expect(found).toMatchObject({ ok: true, value: 3 });
  });

  it("gives up at its deadline with the last reason: an error, a refusal, or an attempt that never answered", async () => {
    const thrown = await retryUntil(
      async () => {
        throw new Error("refused");
      },
      () => true,
      { within: 200, every: 20 },
    );
    expect(thrown).toMatchObject({ ok: false, why: "refused" });
    const refused = await retryUntil(async () => 1, () => "at about:blank", { within: 200, every: 20 });
    expect(refused).toMatchObject({ ok: false, why: "at about:blank" });
    const from = Date.now();
    const hung = await retryUntil(() => new Promise(() => {}), () => true, { within: 300, every: 20 });
    expect(hung).toMatchObject({ ok: false });
    expect("why" in hung ? hung.why : "").toMatch(/^an attempt gave no answer in 0\.3 s$/);
    expect(Date.now() - from).toBeLessThan(1500);
  });

  it("stops when an attempt that never answered held the wait to its deadline, even if the clock then reads a millisecond short", async () => {
    // A timer and Date.now can round apart: the attempt's 300 ms timer fires while Date.now reads
    // 299 ms. Another attempt, bounded only by `every`, must not start and replace the reason.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let now = 1_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      let attempts = 0;
      const pending = retryUntil(
        () => {
          attempts += 1;
          return new Promise(() => {});
        },
        () => true,
        { within: 300, every: 20 },
      );
      now += 299;
      await vi.advanceTimersByTimeAsync(300);
      now += 25;
      await vi.advanceTimersByTimeAsync(50);
      const outcome = await pending;
      expect(outcome).toMatchObject({ ok: false, why: "an attempt gave no answer in 0.3 s" });
      expect(attempts).toBe(1);
    } finally {
      clock.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe("F0 in native-check.mjs", () => {
  const nativeCheck = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "native-check.mjs"), "utf8");
  /** The source from `from` to `to`, each found once. */
  const between = (from: string, to: string) => {
    const start = nativeCheck.indexOf(from);
    const end = nativeCheck.indexOf(to, start);
    expect(start, from).toBeGreaterThan(-1);
    expect(nativeCheck.indexOf(from, start + 1), `${from} once`).toBe(-1);
    expect(end, to).toBeGreaterThan(start);
    return nativeCheck.slice(start, end);
  };

  it("starts the WebDriver build itself, with no WEBVIEW2_* variable and the run's refusing proxy, never through tauri-driver's launch", () => {
    const start = between("async function startAttached(", "\n}\n");
    expect(start.startsWith("async function startAttached({ variables = {}, cut = null } = {}) {")).toBe(true);
    // cutEnvironment changes the cut switch alone (LM15; native-check-local.test.ts): set where the launch names a step.
    expect(start).toContain("const env = cutEnvironment(attachEnvironment(process.env, refusingProxy), cut);");
    // The disk pass (K18) puts TEMP and TMP on its volume's drive, and changes nothing else.
    expect(start).toContain('const temp = launchTemp ? withVariable(withVariable(env, "TEMP", launchTemp), "TMP", launchTemp) : env;');
    // A row's own variables (8ab: LM23's WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS, which the shell must remove; LM28's TEMP and TMP) go over the rest, none by default.
    expect(start).toContain('spawn(app, [], { env: Object.entries(variables).reduce((all, [name, value]) => withVariable(all, name, value), temp), stdio: "ignore" })');
    expect(start.match(/\bspawn\(/g)).toHaveLength(1);
    expect(start).not.toMatch(/WEBVIEW2_|launchEnvironment|tauri:options/);
    // Only local mode's disk pass sets launchTemp, from the state file of the volume it mounted.
    expect(nativeCheck.match(/\blaunchTemp = /g)).toHaveLength(2);
    expect(nativeCheck).toContain("let launchTemp = null;");
    expect(nativeCheck).toContain("launchTemp = diskPass.temp;");
  });

  it("attaches through tauri-driver with the documented capabilities, at the port read from the folder in use, and deletes each session it made", () => {
    const attach = between("async function attachAndAsk(", "\n}\n");
    expect(attach).toContain('wd("POST", "/session", attachCapabilities(port), ATTACH_WITHIN)');
    expect(attach).toMatch(/finally \{\n\s+await wd\("DELETE", `\/session\/\$\{id\}`/);
    const probe = between("async function attachProbe(", "\n}\n");
    expect(probe).toContain("waitForPort({ where, previous: null,");
    expect(probe).toContain("waitForPort({ where, previous: first.browser,");
    expect(probe).toContain("const where = () => folderInUse(memberDataFolder);");
    expect(probe).toMatch(/cdpEvaluate\(first\.port, ATTACH_PROBE, \{ origin: APP_ORIGIN_WINDOWS \}\)/);
  });

  it("opens only a web view profile it makes, and removes it as it ends", () => {
    const probe = between("async function attachProbe(", "\n}\n");
    expect(probe).toContain("const made = [WEB_FOLDER_STATE, WEB_ROOT, BROWSER_FOLDER].map((name) => join(memberDataFolder, name));");
    expect(probe).toMatch(/if \(there\.length\) \{\s*return \[\s*false,/);
    expect(probe).toMatch(/for \(const path of made\) \{\n\s+if \(!existsSync\(path\)\) continue;\n\s+try \{\n\s+rmSync\(path, \{ recursive: true, force: true, maxRetries: 10, retryDelay: 200 \}\);/);
  });

  it("runs on Windows after the last session has ended (roundTrip), before the undecided sweep, and is skipped on Linux with its reason", () => {
    const at = nativeCheck.indexOf("const attachName = CHECK.attach;");
    expect(at).toBeGreaterThan(nativeCheck.indexOf("const roundTripName = CHECK.roundTrip;"));
    expect(at).toBeLessThan(nativeCheck.indexOf("for (const name of undecided(mode, results)) record(name, false, \"no outcome: no branch of the check decided it\");"));
    const f0 = between("const attachName = CHECK.attach;", "// Every check of the mode has an outcome");
    expect(f0).toMatch(/if \(!windows\) \{\s*skip\(\s*attachName,/);
    expect(f0).toContain("record(attachName, ...(await attachProbe()));");
    expect(f0).toContain("failUndecided([attachName], error);");
  });

  it("prints no path from what it reports", () => {
    const probe = between("async function attachProbe(", "\n}\n");
    expect(probe).not.toMatch(/info\([^)]*\b(?:folder|memberDataFolder|app)\b\s*\)/);
    expect(probe).not.toContain("windowsSnapshot(");
    expect(nativeCheck).toMatch(/const attachError = \(error\) => withoutPaths\(/);
  });
});
