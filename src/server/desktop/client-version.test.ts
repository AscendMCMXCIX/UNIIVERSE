import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DESKTOP_AGENT, DESKTOP_VERSION_EXEMPT, MIN_DESKTOP_VERSION, compareVersions, desktopVersion, desktopVersionRefused, parseVersion, type Version } from "./client-version";

/*
  The desktop's minimum version (client-version.ts), which the proxy checks on every desktop
  endpoint. The gate only ever adds a refusal, and lets through every agent it cannot read: it is
  about compatibility, never authorization. Its exempt requests and the agent it reads are the
  shell's own, read here from the shell's sources (as action-timeout.test.ts reads ACTION_TIMEOUT),
  because the shell's own tests do not run in CI yet (docs/2.0/PLAN.md, D5).
*/

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");
const version = (text: string): Version => {
  const parsed = parseVersion(text);
  if (!parsed) throw new Error(`not a version: ${text}`);
  return parsed;
};
/**
 * The desktop's version, from apps/desktop/package.json. The shell's User-Agent carries it where
 * tauri.conf.json points to package.json and the agent takes package_info()'s version, but carries
 * Cargo.toml's [package] version where server.rs writes env!("CARGO_PKG_VERSION"). So "the minimum
 * version" also holds Cargo.toml's version equal to this one.
 */
const DESKTOP_VERSION: string = JSON.parse(read("apps/desktop/package.json")).version;

const OLD = `${DESKTOP_AGENT}/1.0.0`;
const MEMBER = "00000000-0000-4000-8000-000000000000";
const PLAYER = "00000000-0000-4000-8000-000000000001";

describe("parseVersion", () => {
  it("reads SemVer 2.0.0: three numbers, then optional pre-release identifiers and build metadata", () => {
    expect(parseVersion("2.0.0")).toEqual({ core: ["2", "0", "0"], prerelease: [] });
    expect(parseVersion("2.0.0-alpha.0")).toEqual({ core: ["2", "0", "0"], prerelease: ["alpha", "0"] });
    expect(parseVersion("2.0.0+b1")).toEqual({ core: ["2", "0", "0"], prerelease: [] });
    expect(parseVersion("10.20.30-rc.1+build.5")).toEqual({ core: ["10", "20", "30"], prerelease: ["rc", "1"] });
    for (const text of ["0.0.0", "1.0.0-0a", "1.0.0-x-y-z.--", "1.0.0-0.3.7", "1.0.0+001", "1.0.0-alpha+exp.sha.5114f85"]) {
      expect(parseVersion(text), text).not.toBeNull();
    }
  });

  it("reads nothing else", () => {
    for (const text of ["2.0", "2", "02.0.0", "2.00.0", "2.0.00", "2.0.0-", "2.0.0-01", "2.0.0-alpha..1", "2.0.0-alpha.", "2.0.0+", "2.0.0+a..b", "v2.0.0", "", " 2.0.0", "2.0.0 ", "2.0.0\n", "2.0.0.0", "-1.0.0", "2.0.0-α", "2.0.0-a_b", "١.٠.٠"]) {
      expect(parseVersion(text), JSON.stringify(text)).toBeNull();
    }
    expect(parseVersion(undefined as unknown as string)).toBeNull();
  });

  it("reads at most 64 characters", () => {
    const longest = `1.0.0-${"a".repeat(58)}`;
    expect(longest).toHaveLength(64);
    expect(parseVersion(longest)).not.toBeNull();
    expect(parseVersion(`${longest}b`)).toBeNull();
    expect(parseVersion(`1.0.0+${"b".repeat(59)}`)).toBeNull();
  });
});

describe("compareVersions", () => {
  it("orders versions by SemVer's precedence (§11)", () => {
    const chain = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0", "1.0.1", "1.1.0", "2.0.0", "10.0.0"];
    for (const [i, a] of chain.entries()) {
      for (const [j, b] of chain.entries()) {
        expect(compareVersions(version(a), version(b)), `${a} against ${b}`).toBe(Math.sign(i - j));
      }
    }
  });

  it("ignores build metadata", () => {
    expect(compareVersions(version("2.0.0+b1"), version("2.0.0"))).toBe(0);
    expect(compareVersions(version("2.0.0-rc.1+b2"), version("2.0.0-rc.1+b1"))).toBe(0);
    expect(compareVersions(version("2.0.0+b1"), version("2.0.1"))).toBe(-1);
  });

  it("compares numbers by their value, however long, never their digits as text", () => {
    expect(compareVersions(version("9.0.0"), version("10.0.0"))).toBe(-1);
    expect(compareVersions(version("1.9.0"), version("1.10.0"))).toBe(-1);
    expect(compareVersions(version("1.0.9"), version("1.0.10"))).toBe(-1);
    expect(compareVersions(version("1.0.0-alpha.9"), version("1.0.0-alpha.10"))).toBe(-1);
    // Past Number's exact range: 2^53 + 1 against 2^53, which a double cannot tell apart.
    expect(compareVersions(version("9007199254740993.0.0"), version("9007199254740992.0.0"))).toBe(1);
  });
});

describe("desktopVersion", () => {
  it("reads the version from the shell's leading product token, ignoring whatever follows a space or a tab", () => {
    expect(desktopVersion(`${DESKTOP_AGENT}/2.0.0-alpha.0`)).toEqual(version("2.0.0-alpha.0"));
    expect(desktopVersion(`${DESKTOP_AGENT}/2.1.0 (Windows NT 10.0; Win64; x64)`)).toEqual(version("2.1.0"));
    expect(desktopVersion(`${DESKTOP_AGENT}/2.1.0\tsomething/1.0`)).toEqual(version("2.1.0"));
  });

  it("reads nothing from any other agent", () => {
    const others = [
      null,
      undefined,
      "",
      "tauri-plugin-updater/2.14.1",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
      "Mozilla/5.0 UNIIVERSE-Desktop/1.0.0",
      `${DESKTOP_AGENT}/garbage`,
      `${DESKTOP_AGENT}/`,
      DESKTOP_AGENT,
      `${DESKTOP_AGENT}/1.0`,
      `${DESKTOP_AGENT}/1.0.0,`,
      `${DESKTOP_AGENT.toLowerCase()}/1.0.0`,
      `${DESKTOP_AGENT}-Beta/1.0.0`,
      `${DESKTOP_AGENT}/1.0.0-${"a".repeat(64)}`,
    ];
    for (const agent of others) expect(desktopVersion(agent), String(agent)).toBeNull();
  });
});

describe("desktopVersionRefused", () => {
  it("refuses an old desktop on every desktop endpoint but the exempt requests, the image routes included", () => {
    const gated: [string, string][] = [
      ["POST", "/api/desktop/actions/run"],
      ["GET", "/api/desktop/sync/pull"],
      ["GET", `/api/desktop/images/avatars/${MEMBER}`],
      ["GET", `/api/desktop/images/card-banners/${PLAYER}`],
      ["POST", "/api/desktop"],
      // The exempt requests' near-misses: another method, a longer or shorter path, a sibling.
      ["GET", "/api/desktop/session"],
      ["PUT", "/api/desktop/session"],
      ["POST", "/api/desktop/sessionx"],
      ["POST", "/api/desktop/session/"],
      ["POST", "/api/desktop/session/endx"],
      ["POST", "/api/desktop/session/end/"],
      ["POST", "/api/desktop/session/end/x"],
      ["POST", "/api/desktop/session/other"],
      ["GET", "/api/desktop/update/windows/x86_64"],
      ["GET", "/api/desktop/update/windows/x86_64/"],
      ["GET", "/api/desktop/update/windows/x86_64/2.0.0/x"],
      ["GET", "/api/desktop/update//x86_64/2.0.0"],
      ["GET", "/api/desktop/updatex/windows/x86_64/2.0.0"],
      ["POST", "/api/desktop/update/windows/x86_64/2.0.0"],
      ["HEAD", "/api/desktop/update/windows/x86_64/2.0.0"],
    ];
    for (const [method, path] of gated) expect(desktopVersionRefused(method, path, OLD), `${method} ${path}`).toBe(true);
  });

  it("lets every version make the exempt requests: sign-in, sign-out and the update check", () => {
    for (const [method, path] of [
      ["POST", "/api/desktop/session"],
      ["POST", "/api/desktop/session/end"],
      ["GET", "/api/desktop/update/windows/x86_64/1.0.0"],
      ["GET", "/api/desktop/update/linux/aarch64/2.0.0-alpha.0%2Bbuild.1"],
    ] as const) {
      expect(desktopVersionRefused(method, path, OLD), `${method} ${path}`).toBe(false);
    }
  });

  it("refuses nothing outside the desktop's endpoints", () => {
    for (const path of ["/api/desktopx", "/api/desktop-x/actions/run", "/api/jobs", "/api/jobs/tick", "/team", "/login", "/", "/api/public/team", "/x/api/desktop/actions/run"]) {
      expect(desktopVersionRefused("POST", path, OLD), path).toBe(false);
    }
  });

  it("never refuses an agent it cannot read, or a desktop at or above the minimum", () => {
    for (const agent of [null, undefined, "", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "tauri-plugin-updater/2.14.1", `${DESKTOP_AGENT}/garbage`, `${DESKTOP_AGENT}/1.0`, `${DESKTOP_AGENT}/${MIN_DESKTOP_VERSION}`, `${DESKTOP_AGENT}/${DESKTOP_VERSION}`, `${DESKTOP_AGENT}/99.0.0`]) {
      expect(desktopVersionRefused("POST", "/api/desktop/actions/run", agent), String(agent)).toBe(false);
    }
  });

  it("compares the agent's version with the minimum by precedence", () => {
    const refused = (agent: string, minimum: string) => desktopVersionRefused("POST", "/api/desktop/actions/run", `${DESKTOP_AGENT}/${agent}`, minimum);
    expect(refused("8.99.99", "9.0.0")).toBe(true);
    expect(refused("9.0.0-rc.1", "9.0.0")).toBe(true);
    expect(refused("9.0.0", "9.0.0")).toBe(false);
    expect(refused("9.0.0+other.build", "9.0.0")).toBe(false);
    expect(refused("10.0.0", "9.0.0")).toBe(false);
    expect(refused("2.0.0-alpha.2", "2.0.0-alpha.10")).toBe(true);
    expect(refused("2.0.0-alpha.10", "2.0.0-alpha.2")).toBe(false);
    // A minimum that does not parse refuses nothing.
    expect(refused("1.0.0", "2.0")).toBe(false);
  });
});

/** A Cargo manifest's [package] version, read line by line: enough for the shell's Cargo.toml. */
function cargoPackageVersion(manifest: string): string | undefined {
  let inPackage = false;
  for (const line of manifest.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) {
      inPackage = /^\s*\[package\]\s*(?:#.*)?$/.test(line);
      continue;
    }
    const value = inPackage ? /^\s*version\s*=\s*"([^"]*)"\s*(?:#.*)?$/.exec(line)?.[1] : undefined;
    if (value !== undefined) return value;
  }
  return undefined;
}

describe("the minimum version", () => {
  it("parses, and is at or below the desktop's version (apps/desktop/package.json)", () => {
    expect(parseVersion(MIN_DESKTOP_VERSION)).not.toBeNull();
    expect(compareVersions(version(MIN_DESKTOP_VERSION), version(DESKTOP_VERSION))).toBeLessThanOrEqual(0);
    expect(desktopVersionRefused("POST", "/api/desktop/actions/run", `${DESKTOP_AGENT}/${DESKTOP_VERSION}`)).toBe(false);
  });

  it("holds against the version in the shell's User-Agent too: Cargo.toml's [package] version is package.json's", () => {
    expect(cargoPackageVersion(read("apps/desktop/src-tauri/Cargo.toml"))).toBe(DESKTOP_VERSION);
  });
});

/** A Rust function's text, from `fn <name>` to the next function: enough for these two short sources. */
function rustFunction(source: string, name: string): string {
  const start = source.search(new RegExp(`\\bfn ${name}\\b`));
  if (start === -1) throw new Error(`no fn ${name} in the shell's source`);
  const next = source.slice(start + 1).search(/\bfn\s+\w+/);
  return next === -1 ? source.slice(start) : source.slice(start, start + 1 + next);
}

describe("the shell's own requests", () => {
  const server = read("apps/desktop/src-tauri/src/server.rs");
  const updates = read("apps/desktop/src-tauri/src/updates.rs");

  /** The method and path of the request a ServerClient function sends. */
  const request = (name: string) => {
    const body = rustFunction(server, name);
    return { method: /\.http\s*\.(get|post)\(url\)/.exec(body)?.[1]?.toUpperCase(), path: /endpoint\(&self\.origin, "([^"]+)"\)/.exec(body)?.[1] };
  };

  it("are the exempt requests, read from its sources", () => {
    expect(request("sign_in")).toEqual({ method: "POST", path: "/api/desktop/session" });
    expect(request("sign_out")).toEqual({ method: "POST", path: "/api/desktop/session/end" });
    // The updater plugin fills in the update check's path and sends it with GET (tauri-plugin-updater 2.14.1, src/updater.rs:609).
    const update = /\.join\("([^"]+)"\)/.exec(rustFunction(updates, "endpoint"))?.[1];
    expect(DESKTOP_VERSION_EXEMPT).toEqual([request("sign_in"), request("sign_out"), { method: "GET", path: update }]);
  });

  it("send the product token the gate reads, first in the User-Agent", () => {
    const agent = /\.user_agent\((?:concat!|format!)\("([^"/]+)\//.exec(server)?.[1];
    expect(agent).toBe(DESKTOP_AGENT);
  });
});
