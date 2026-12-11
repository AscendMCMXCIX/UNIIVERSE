import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LOOPBACK_ORIGIN } from "./release-scan.mjs";
import { DEFAULT_SERVER_ORIGIN, serverOrigin } from "./server-origin.ts";

/*
  The website's origin the page's build names (server-origin.ts) is the server the shell talks to:
  the same variable, the same default, and only a value the shell's own rule takes
  (src-tauri/src/server.rs, parse_origin), so no page names a server the shell refuses. An app
  built with such a value would start, but every command that talks to the server would fail
  (Error::Origin), so the build stops instead. The shell's side is read from its source here, as
  the web's suite reads the action timeout (src/server/desktop/action-timeout.test.ts).
*/

const tauri = resolve(dirname(fileURLToPath(import.meta.url)), "../src-tauri");
const rust = (file: string) => readFileSync(resolve(tauri, file), "utf8");
const origin = (value: string | undefined) => serverOrigin({ UNIIVERSE_SERVER_ORIGIN: value });

/** The values one array of the shell's parse_origin test holds (`for good in [...]`, `for bad in [...]`). */
function shellTestValues(kind: "good" | "bad"): string[] {
  const test = rust("src/server.rs").match(/fn accepts_https_origins_and_loopback_http_only\(\) \{([\s\S]*?)\n {4}\}/)?.[1];
  // Up to the "] {" that opens the loop: a value may hold a bracket ("http://[::1]:3000").
  const list = test?.match(new RegExp(`for ${kind} in \\[([\\s\\S]*?)\\]\\s*\\{`))?.[1];
  return [...(list ?? "").matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`) as string);
}

describe("the website's origin in the desktop's build", () => {
  it("takes an https origin, or http on this machine's own address, as the shell does", () => {
    for (const value of ["https://uniiverse.example", "http://127.0.0.1:3000", "http://localhost:3000", "http://[::1]:3000"]) expect(origin(value), value).toBe(value);
  });

  it("names it as a URL's origin: lower case, no default port, no trailing slash", () => {
    expect(origin("https://uniiverse.example/")).toBe("https://uniiverse.example");
    expect(origin("HTTPS://Uniiverse.Example:443")).toBe("https://uniiverse.example");
    expect(origin("https://uniiverse.example:8443")).toBe("https://uniiverse.example:8443");
    expect(origin("http://LOCALHOST:3000/")).toBe("http://localhost:3000");
    expect(origin("http://127.0.0.2:3000")).toBe("http://127.0.0.2:3000");
  });

  it("refuses anything the shell would refuse, so the build stops", () => {
    for (const value of ["http://example.com", "https://x.example/app", "https://x.example/?", "https://x.example/#f", "https://user@x.example", "https://:pw@x.example", "ftp://x.example", "", "x.example", "http://10.0.0.5:3000", "http://localhost.example:3000"]) {
      expect(() => origin(value), JSON.stringify(value)).toThrow(/UNIIVERSE_SERVER_ORIGIN .* is not a server the desktop app can talk to/);
    }
  });

  it("refuses an empty query or fragment too, which WHATWG URL reads as none and the shell as present", () => {
    // Why "?" and "#" are refused as characters: the URL the page's build parses has no trace of them.
    expect(new URL("https://x.example/?").search).toBe("");
    expect(new URL("https://x.example/#").hash).toBe("");
    for (const value of ["https://x.example/?", "https://x.example?", "https://x.example/#", "https://x.example#"]) expect(() => origin(value), value).toThrow(/no query or fragment/);
  });

  it("agrees with the shell on every value the shell's own test checks (src-tauri/src/server.rs)", () => {
    const good = shellTestValues("good");
    const bad = shellTestValues("bad");
    expect(good.length).toBeGreaterThanOrEqual(5);
    expect(bad.length).toBeGreaterThanOrEqual(9);
    for (const value of good) expect(() => origin(value), value).not.toThrow();
    for (const value of bad) expect(() => origin(value), value).toThrow();
  });

  it("is the shell's default when the variable is unset: lib.rs's None arm, the loopback origin the release scan looks for", () => {
    expect(serverOrigin({})).toBe(DEFAULT_SERVER_ORIGIN);
    const none = rust("src/lib.rs").match(/option_env!\("UNIIVERSE_SERVER_ORIGIN"\)\s*\{[^}]*?None\s*=>\s*"([^"]+)"/)?.[1];
    expect(none).toBe(DEFAULT_SERVER_ORIGIN);
    expect(LOOPBACK_ORIGIN).toBe(DEFAULT_SERVER_ORIGIN);
    // The unit tests' define (vitest.config.ts) is the default too.
    expect(__UNIIVERSE_SERVER_ORIGIN__).toBe(DEFAULT_SERVER_ORIGIN);
  });
});
