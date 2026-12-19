import { describe, expect, it } from "vitest";
import { SIGN_IN_BODY_LIMIT, isJsonMediaType, readSignIn, storedDesktopAgent } from "./session-endpoints";

/*
  The desktop sign-in's own reading of a request (session-endpoints.ts; docs/2.0/PLAN.md, phase 8,
  PLAN-phase8 8g; server design §3.8): the media type it takes, the body's limit, strict UTF-8 and
  JSON, the two fields, and the agent a desktop session's row keeps. The endpoints themselves, on a
  real database, are in tests/db/desktop-sign-in.test.ts.
*/

const ENDPOINT = "http://localhost/api/desktop/session";

/** A sign-in request with this body: a text, bytes, or a stream sent in pieces with no declared length. */
function request(body: BodyInit | null, headers: Record<string, string> = {}): Request {
  return new Request(ENDPOINT, { method: "POST", headers: { "content-type": "application/json", ...headers }, body, ...(body instanceof ReadableStream ? { duplex: "half" } : {}) } as RequestInit);
}

describe("the sign-in's media type", () => {
  it("is application/json alone, in any letter case, with or without parameters", () => {
    for (const value of ["application/json", "application/json; charset=utf-8", "Application/JSON;Charset=UTF-8", " application/json ", "application/json;"]) {
      expect(isJsonMediaType(value), value).toBe(true);
    }
  });

  it("is nothing else: no type, a form, text, another JSON type or a longer name", () => {
    for (const value of [null, "", "text/plain", "text/plain; charset=utf-8", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "application/json-patch+json", "application/vnd.api+json", "application/jsonx", "application/ json", "json"]) {
      expect(isJsonMediaType(value), String(value)).toBe(false);
    }
  });
});

describe("the sign-in's body", () => {
  it("reads a username and a password; a missing field reads as empty, and unknown fields are ignored", async () => {
    expect(await readSignIn(request(JSON.stringify({ username: "ace", password: "pw" })))).toStrictEqual({ username: "ace", password: "pw" });
    expect(await readSignIn(request(JSON.stringify({ username: "ace" })))).toStrictEqual({ username: "ace", password: "" });
    expect(await readSignIn(request(JSON.stringify({})))).toStrictEqual({ username: "", password: "" });
    expect(await readSignIn(request(JSON.stringify({ username: "ace", password: "pw", remember: true, token: "d1.x" })))).toStrictEqual({ username: "ace", password: "pw" });
  });

  it("refuses a body that is not a plain object, or a field present that is not a string", async () => {
    for (const body of ["[]", "null", '"text"', "7", "true", JSON.stringify({ username: 7, password: "pw" }), JSON.stringify({ username: "ace", password: { value: "pw" } }), JSON.stringify({ username: null }), JSON.stringify({ password: ["pw"] })]) {
      expect(await readSignIn(request(body)), body).toBe("bad-request");
    }
  });

  it("refuses a body that is not JSON, or empty, and keeps nothing of the parser's message", async () => {
    for (const body of ["", "not json", "{", '{"username": "ace",}', "{'username': 'ace'}"]) {
      expect(await readSignIn(request(body)), body).toBe("bad-request");
    }
    expect(await readSignIn(request(null))).toBe("bad-request");
  });

  it("refuses a body that is not UTF-8, strictly", async () => {
    // {"username":"<0xff>"}: a byte no UTF-8 text holds.
    const bytes = new Uint8Array([...new TextEncoder().encode('{"username":"'), 0xff, ...new TextEncoder().encode('"}')]);
    expect(await readSignIn(request(bytes))).toBe("bad-request");
    // A lone surrogate's bytes (CESU-8), which a lenient decoder would turn into U+FFFD.
    const surrogate = new Uint8Array([...new TextEncoder().encode('{"password":"'), 0xed, 0xa0, 0x80, ...new TextEncoder().encode('"}')]);
    expect(await readSignIn(request(surrogate))).toBe("bad-request");
    // The same fields in UTF-8 are read.
    expect(await readSignIn(request(new TextEncoder().encode('{"username":"zoë","password":"ünïcode"}')))).toStrictEqual({ username: "zoë", password: "ünïcode" });
  });

  it("never takes a field from the prototype, and a __proto__ key pollutes nothing", async () => {
    expect(await readSignIn(request('{"__proto__": {"username": "ace", "password": "pw"}}'))).toStrictEqual({ username: "", password: "" });
    expect(({} as Record<string, unknown>).username).toBeUndefined();
  });

  it("is read up to 4 KiB and no further: a larger one, declared or not, is too large, and its reading stops", async () => {
    expect(SIGN_IN_BODY_LIMIT).toBe(4096);
    const fits = JSON.stringify({ username: "ace", password: "pw" }).padEnd(SIGN_IN_BODY_LIMIT, " ");
    expect(new TextEncoder().encode(fits).byteLength).toBe(SIGN_IN_BODY_LIMIT);
    expect(await readSignIn(request(fits))).toStrictEqual({ username: "ace", password: "pw" });
    expect(await readSignIn(request(`${fits} `))).toBe("too-large");
    // Declared too large: refused before a byte is read (a stream with no queue is pulled only when read).
    let pulled = 0;
    const declared = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled++;
          controller.enqueue(new Uint8Array(16).fill(0x20));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const withLength = new Request(ENDPOINT, { method: "POST", headers: { "content-type": "application/json", "content-length": String(SIGN_IN_BODY_LIMIT + 1) }, body: declared, duplex: "half" } as RequestInit);
    expect(await readSignIn(withLength)).toBe("too-large");
    expect(pulled).toBe(0);
    // Sent in pieces with no length: counted as it is read, and the reading stops past the limit.
    let sent = 0;
    const piece = new Uint8Array(1024).fill(0x20);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += piece.byteLength;
        if (sent > SIGN_IN_BODY_LIMIT * 64) controller.close();
        else controller.enqueue(piece);
      },
    });
    expect(await readSignIn(request(stream))).toBe("too-large");
    expect(sent).toBeLessThan(SIGN_IN_BODY_LIMIT * 4);
  });
});

describe("the agent a desktop session keeps", () => {
  it("is the shell's product token and its version, rebuilt from what was read: build metadata and anything after it dropped", () => {
    expect(storedDesktopAgent("UNIIVERSE-Desktop/2.0.0")).toBe("UNIIVERSE-Desktop/2.0.0");
    expect(storedDesktopAgent("UNIIVERSE-Desktop/2.0.0-alpha.3")).toBe("UNIIVERSE-Desktop/2.0.0-alpha.3");
    expect(storedDesktopAgent("UNIIVERSE-Desktop/2.0.0-alpha.3+build.9 (Windows NT 10.0; Win64; x64) WebView2")).toBe("UNIIVERSE-Desktop/2.0.0-alpha.3");
    expect(storedDesktopAgent("UNIIVERSE-Desktop/12.345.6789\tsomething")).toBe("UNIIVERSE-Desktop/12.345.6789");
  });

  it("is empty for any other agent: none, a browser's, another program's, another letter case, or a version that is not SemVer", () => {
    for (const agent of [
      null,
      undefined,
      "",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      "node",
      "uniiverse-desktop/2.0.0",
      "UNIIVERSE-Desktop/",
      "UNIIVERSE-Desktop/2.0",
      "UNIIVERSE-Desktop/02.0.0",
      "UNIIVERSE-Desktop/2.0.0-",
      `UNIIVERSE-Desktop/2.0.0-${"a".repeat(64)}`,
      "UNIIVERSE-Desktop/2.0.0;DROP TABLE sessions",
      " UNIIVERSE-Desktop/2.0.0",
    ]) {
      expect(storedDesktopAgent(agent), String(agent)).toBe("");
    }
  });

  it("is always the product token and a SemVer version without build metadata, short enough to be kept whole", () => {
    const longest = storedDesktopAgent(`UNIIVERSE-Desktop/1.0.0-${"a".repeat(58)}`);
    expect(longest).toBe(`UNIIVERSE-Desktop/1.0.0-${"a".repeat(58)}`);
    expect(longest.length).toBeLessThanOrEqual(200);
    expect(longest).toMatch(/^UNIIVERSE-Desktop\/[0-9A-Za-z.-]+$/);
  });
});
