import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { defaultPaths } from "../build/release-scan.mjs";
import { COPY_NAME, SEAL_NAME } from "../src/platform/copy-files";
import { readSession } from "../src/platform/session-snapshot";
import { buildMode, CHECK, CHECKS, checksOf, CLOCK_STEP_MS, connectionAdvanceProblems, connectionNeededStart, connectionStateProblems, copyFound, copyNames, diskStoreWithoutOpfs, dragOutProblems, ENDED_SHOWN_WITHIN, formSignInProblems, memoryStartProblems, MODES, mergePatch, NO_OPFS, ownCopy, refusalLayer, requestKind, runsIn, sessionEndsProblems, sessionRefreshProblems, shellOf, showsSignIn, signedOutStart, SIGNED_IN_REPLY, undecided, userAgentOf, userAgentProblems } from "./native-check-modes.mjs";

/*
  The native check's two modes (native-check-modes.mjs): which shell each checks, which checks each
  runs, and the User-Agent rule both apply. The checks themselves run against the built shells, under
  WebDriver (docs/2.0/TESTING.md §4).
*/

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
/** Cargo's target directory where nothing moves it, as cargo metadata reports it (build-shells.mjs, targetDirectory). */
const targetDir = join(desktop, "src-tauri", "target");
const release = join(targetDir, "release");
const nativeCheck = readFileSync(join(desktop, "scripts", "native-check.mjs"), "utf8");

describe("the mode", () => {
  it("is --build release or --build test, release when not given", () => {
    expect(buildMode([])).toBe("release");
    expect(buildMode(["--app", "x"])).toBe("release");
    expect(buildMode(["--build", "test"])).toBe("test");
    expect(buildMode(["--app", "x", "--build", "release"])).toBe("release");
    expect(MODES).toEqual(["release", "test"]);
  });

  it("refuses any other value, or none", () => {
    expect(() => buildMode(["--build", "debug"])).toThrow(/--build is release or test, not "debug"/);
    expect(() => buildMode(["--build"])).toThrow(/not nothing/);
  });
});

describe("the configuration a shell is built with", () => {
  it("merges as RFC 7396's JSON Merge Patch does (its appendix A)", () => {
    expect(mergePatch({ a: "b" }, { a: "c" })).toEqual({ a: "c" });
    expect(mergePatch({ a: "b" }, { b: "c" })).toEqual({ a: "b", b: "c" });
    expect(mergePatch({ a: "b" }, { a: null })).toEqual({});
    expect(mergePatch({ a: "b", b: "c" }, { a: null })).toEqual({ b: "c" });
    expect(mergePatch({ a: ["b"] }, { a: "c" })).toEqual({ a: "c" });
    expect(mergePatch({ a: "c" }, { a: ["b"] })).toEqual({ a: ["b"] });
    expect(mergePatch({ a: { b: "c" } }, { a: { b: "d", c: null } })).toEqual({ a: { b: "d" } });
    expect(mergePatch({ a: [{ b: "c" }] }, { a: [1] })).toEqual({ a: [1] });
    expect(mergePatch(["a", "b"], ["c", "d"])).toEqual(["c", "d"]);
    expect(mergePatch({ a: "b" }, ["c"])).toEqual(["c"]);
    expect(mergePatch({ a: "foo" }, null)).toBeNull();
    expect(mergePatch({ e: null }, { a: 1 })).toEqual({ e: null, a: 1 });
    expect(mergePatch([1, 2], { a: "b", c: null })).toEqual({ a: "b" });
    expect(mergePatch({}, { a: { bb: { ccc: null } } })).toEqual({ a: { bb: {} } });
  });

  it("leaves what it merges into unchanged", () => {
    const target = { a: { b: 1 } };
    mergePatch(target, { a: { b: 2 } });
    expect(target).toEqual({ a: { b: 1 } });
  });
});

describe("the shell each mode checks", () => {
  it("release: the shell people install, its identifier, its binary and dist/", () => {
    const shell = shellOf("release", { root: desktop, windows: false, targetDir });
    expect(shell).toMatchObject({ mode: "release", identifier: "app.uniiverse.desktop", otherIdentifier: "app.uniiverse.desktop.test", productName: "UNIIVERSE", app: join(release, "uniiverse") });
    expect(shell.dist).toBe(defaultPaths(desktop).dist);
  });

  it("test: the test shell, its own identifier, its own binary and dist-test/, the rest as the release shell's", () => {
    const shell = shellOf("test", { root: desktop, windows: false, targetDir });
    expect(shell).toMatchObject({ mode: "test", identifier: "app.uniiverse.desktop.test", otherIdentifier: "app.uniiverse.desktop", productName: "UNIIVERSE Test", app: join(release, "uniiverse-test") });
    expect(shell.dist).toBe(defaultPaths(desktop).testDist);
    expect(shell.config.app).toEqual(shellOf("release", { root: desktop, windows: false, targetDir }).config.app);
  });

  it("names the binaries with .exe on Windows", () => {
    expect(shellOf("release", { root: desktop, windows: true, targetDir }).app).toBe(join(release, "uniiverse.exe"));
    expect(shellOf("test", { root: desktop, windows: true, targetDir }).app).toBe(join(release, "uniiverse-test.exe"));
  });

  it("looks for each shell's binary in cargo's target directory, wherever CARGO_TARGET_DIR or build.target-dir puts it", () => {
    const elsewhere = join(desktop, "..", "another-target");
    expect(shellOf("release", { root: desktop, windows: false, targetDir: elsewhere }).app).toBe(join(elsewhere, "release", "uniiverse"));
    expect(shellOf("test", { root: desktop, windows: true, targetDir: elsewhere }).app).toBe(join(elsewhere, "release", "uniiverse-test.exe"));
    // native-check.mjs asks cargo for it, as scripts/build-shells.mjs does when it builds the shells there.
    expect(nativeCheck).toContain('const shell = shellOf(mode, { root, windows, targetDir: targetDirectory(join(root, "src-tauri")) });');
    expect(nativeCheck).toMatch(/^import \{[^}]*\btargetDirectory\b[^}]*\} from "\.\/build-shells\.mjs";$/m);
  });

  it("works from the configurations it is given", () => {
    const conf = { identifier: "a.b", productName: "A", build: { frontendDist: "../one" }, app: { windows: [] } };
    const shell = shellOf("test", { root: desktop, windows: false, targetDir, conf, testConf: { identifier: "a.b.test", build: { frontendDist: "../two" } } });
    expect(shell).toMatchObject({ identifier: "a.b.test", otherIdentifier: "a.b", productName: "A", dist: join(desktop, "two") });
  });
});

describe("the checks each mode runs", () => {
  const ids = Object.keys(CHECKS);
  const byMode = (mode: string) => ids.filter((id) => CHECKS[id]?.mode === mode);

  it("each has a name of its own and declares a mode, release, test or both", () => {
    const names = Object.values(CHECKS).map((check) => check.name);
    expect(new Set(names).size).toBe(names.length);
    expect(Object.values(CHECKS).every((check) => ["release", "test", "both"].includes(check.mode))).toBe(true);
    expect(CHECK).toEqual(Object.fromEntries(ids.map((id) => [id, CHECKS[id]?.name])));
  });

  it("a check that needs the test flavor's hooks runs in test mode alone: the release build has none", () => {
    expect(ids.filter((id) => CHECKS[id]?.hooks)).toEqual(["hooks", "diskStore", "teamHub"]);
    expect(ids.filter((id) => CHECKS[id]?.hooks && CHECKS[id]?.mode !== "test")).toEqual([]);
    expect(byMode("test")).toEqual(["hooks", "diskStore", "teamHub"]);
  });

  it("the window's checks, the image, download, clipboard and drag checks, all driven by script, and the release build's own run in release mode (K14)", () => {
    expect(byMode("release")).toEqual([
      "shown",
      "close",
      "title",
      "external",
      "refused",
      "apiNavigation",
      "apiForms",
      "newWindow",
      "imageBranding",
      "imageAvatar",
      "imageFromDisk",
      "imageRefused",
      "imageFetch",
      "imageNavigation",
      "imageSignOut",
      "imageSeeded",
      "imageUncached",
      "credentialGone",
      "download",
      "clipboard",
      "dragOut",
      "noHooks",
      "start",
      "addressParameters",
      "noDemoImage",
      "copy",
      "formSignIn",
      "sessionEnds",
      "sessionRefreshed",
      "connectionNeeded",
      "second",
      "reopen",
      "throttle",
      "placement",
      "roundTrip",
      "attach",
    ]);
  });

  it("attach mode's probe (F0, K8) runs last in release mode: it starts the app on its own data folder once every session has ended", () => {
    expect(ids.at(-1)).toBe("attach");
    expect(CHECKS.attach).toMatchObject({ mode: "release", hooks: false });
    expect(CHECK.attach).toMatch(/^F0, attach mode: /);
  });

  it("the shell's own checks run in both: the session, the policy, the IPC, the commands, the server calls and the User-Agent", () => {
    expect(byMode("both")).toEqual([
      "launch",
      "origin",
      "identity",
      "policy",
      "transport",
      "isolation",
      "evaluation",
      "injected",
      "srcdoc",
      "granted",
      "refusedCommands",
      "updateCheck",
      "connectionState",
      "connectionAdvance",
      "refusedCalls",
      "wrongSignIn",
      "signIn",
      "bearer",
      "refusedRoutes",
      "outdated",
      "redirect",
      "attempt",
      "heldAnswer",
      "expired",
      "signOut",
      "tokenNativeOnly",
      "userAgent",
      "memoryStart",
    ]);
  });

  it("a mode runs its own checks and both modes', never the other mode's", () => {
    expect(checksOf("release")).toEqual(ids.filter((id) => CHECKS[id]?.mode !== "test").map((id) => CHECKS[id]?.name));
    expect(checksOf("test")).toEqual(ids.filter((id) => CHECKS[id]?.mode !== "release").map((id) => CHECKS[id]?.name));
    expect(runsIn({ name: "x", mode: "both", hooks: false }, "test")).toBe(true);
    expect(runsIn({ name: "x", mode: "release", hooks: false }, "test")).toBe(false);
  });

  it("a check of the mode with no outcome is undecided, and only those", () => {
    const decided = checksOf("test").slice(1).map((name) => ({ name }));
    expect(undecided("test", decided)).toEqual([CHECK.launch]);
    expect(undecided("test", [...decided, { name: CHECK.launch! }, { name: CHECK.shown! }])).toEqual([]);
    expect(undecided("release", [])).toEqual(checksOf("release"));
  });

  it("native-check.mjs records and skips every check by its declared name, and runs each one", () => {
    // No name written out where a check is recorded or skipped: each comes from CHECK.
    expect(nativeCheck.match(/\b(?:record|skip)\(\s*["'`]/g) ?? []).toEqual([]);
    expect(ids.filter((id) => !new RegExp(`\\bCHECK\\.${id}\\b`).test(nativeCheck))).toEqual([]);
    const used = [...nativeCheck.matchAll(/\bCHECK\.(\w+)/g)].map((match) => match[1]);
    expect(used.filter((id) => !ids.includes(id!))).toEqual([]);
  });
});

describe("the local copy the start's checks find (test: diskStore; and the release build's, which the local mode's disk pass reads, LM3)", () => {
  const names = { copy: COPY_NAME, seal: SEAL_NAME };
  const both = [COPY_NAME, SEAL_NAME];

  it("is named by the module that names it, for both flavors: the copy's directory and its seal", () => {
    // Both flavors keep their copy under these names, each in its own shell's profile (7o); the
    // test flavor's own name (uniiverse-prototype-ahp) is gone, and the check must not stop on it.
    expect(copyNames(desktop)).toEqual(names);
  });

  it("is the release build's own when its seal says it was made empty, never from the test flavor's image", () => {
    expect(ownCopy("release", names, both, "empty")).toBe(true);
    expect(ownCopy("release", names, both, "image")).toBe(false);
    expect(ownCopy("release", names, both, null)).toBe(false);
    expect(ownCopy("release", names, [COPY_NAME], "empty")).toBe(false);
    expect(ownCopy("release", names, [SEAL_NAME], "empty")).toBe(false);
    expect(ownCopy("release", names, [], null)).toBe(false);
    // The prototype's directories never shipped: the release shell's profile holds none.
    expect(ownCopy("release", names, ["uniiverse-prototype-ahp", ...both], "empty")).toBe(false);
    expect(ownCopy("release", names, [...both, "uniiverse-prototype-mirror"], "empty")).toBe(false);
  });

  it("is the test build's own when its seal says it was made from the demo image, as the test flavor makes it at launch", () => {
    expect(ownCopy("test", names, both, "image")).toBe(true);
    expect(ownCopy("test", names, both, "empty")).toBe(false);
    expect(ownCopy("test", names, both, null)).toBe(false);
    expect(ownCopy("test", names, [COPY_NAME], "image")).toBe(false);
    expect(ownCopy("test", names, [SEAL_NAME], "image")).toBe(false);
    // A test shell's profile may still hold the directory an older test build made under the
    // prototype's name: never migrated, and not the copy this start opened.
    expect(ownCopy("test", names, ["uniiverse-prototype-ahp", ...both], "image")).toBe(true);
  });

  it("native-check.mjs judges the test build's copy by it, with the seal it reads; the release build keeps none in the stub run, signed out (8s)", () => {
    expect(nativeCheck).toMatch(/^import \{[^}]*\bcopyNames\b[^}]*\bownCopy\b[^}]*\} from "\.\/native-check-modes\.mjs";$/m);
    expect(nativeCheck.match(/\bownCopy\("(release|test)", /g)).toEqual(['ownCopy("test", ']);
    expect(nativeCheck).not.toMatch(/\bTEST_COPY\b|testCopy/);
  });
});

describe("the test build's disk store where the web view has no origin-private file system (test: diskStore)", () => {
  const unsupported = { stop: "unsupported", title: "UNIIVERSE needs a newer Microsoft Edge WebView2" };
  /** What the start at launch can show besides the unsupported stop screen, each as native-check.mjs words it (launchedWith). */
  const otherwise: Array<[string, { stop: string | null; title?: string | null } | null, string]> = [
    ["another stop screen", { stop: "app-broken", title: "UNIIVERSE couldn't prepare your local copy" }, `the start screen's app-broken stop screen, "UNIIVERSE couldn't prepare your local copy"`],
    ["a bare failure", { stop: null, title: null }, "UNIIVERSE could not start: The local database could not be opened: a module failed to load"],
    ["a page", { stop: null, title: null }, "Team Hub"],
    ["no outcome within 60 s", null, "no outcome within 60 s"],
  ];

  it("is skipped on WebKitGTK when the start at launch showed the unsupported stop screen, and held on Windows", () => {
    expect(diskStoreWithoutOpfs({ windows: false, launched: unsupported, launchedWith: `the start screen's unsupported stop screen, "${unsupported.title}"` })).toEqual({
      outcome: "skip",
      detail: `WebKitGTK has no origin-private file system, so the start at launch shows the start screen's unsupported stop screen ("${unsupported.title}"); the disk store is held on Windows`,
    });
  });

  it.each(otherwise)("fails on WebKitGTK when the start at launch showed %s instead, saying what it showed", (_what, launched, launchedWith) => {
    const decided = diskStoreWithoutOpfs({ windows: false, launched, launchedWith });
    expect(decided.outcome).toBe("fail");
    expect(decided.detail).toContain(launchedWith);
    expect(decided.detail).toContain("unsupported stop screen");
  });

  it("fails on Windows whatever the start showed: WebView2 has an origin-private file system, which the copy needs", () => {
    for (const [, launched, launchedWith] of [["the unsupported stop screen", unsupported, "the unsupported stop screen"] as const, ...otherwise]) {
      expect(diskStoreWithoutOpfs({ windows: true, launched, launchedWith })).toEqual({ outcome: "fail", detail: `this WebView2 offers no origin-private file system (${launchedWith})` });
    }
  });

  it("native-check.mjs decides the test mode's disk store by it where the web view has no OPFS, and records a failure as one", () => {
    expect(nativeCheck).toMatch(/^import \{[^}]*\bdiskStoreWithoutOpfs\b[^}]*\} from "\.\/native-check-modes\.mjs";$/m);
    const decision = nativeCheck.slice(nativeCheck.indexOf("const withoutOpfs = diskStoreWithoutOpfs({ windows, launched, launchedWith });"));
    expect(decision).not.toBe(nativeCheck);
    expect(decision.split("\n").slice(1, 3).map((line) => line.trim())).toEqual([
      'if (withoutOpfs.outcome === "skip") skip(CHECK.diskStore, withoutOpfs.detail);',
      "else record(CHECK.diskStore, false, withoutOpfs.detail);",
    ]);
    // No other skip of the disk store: with OPFS it is recorded, pass or fail.
    expect(nativeCheck.match(/\bskip\(CHECK\.diskStore\b/g)).toHaveLength(1);
  });
});

describe("the release build's start with nobody signed in (release: start, phase 8's N1; copy)", () => {
  /** The sign-in form, as startState reads a document of the release build: /login, its heading, and nothing else. */
  const signIn = { path: "/login", heading: "Sign in", alert: null, stop: null, failed: false };
  const onWindows = { windows: true, outcome: signIn, reach: "NotAllowedError", appScripts: 12, workers: 0, root: { names: [], why: null } };
  const onLinux = { windows: false, outcome: signIn, reach: "TypeError", appScripts: 0, workers: 0, root: { names: null, why: NO_OPFS } };

  it("shows the sign-in form at /login, with no alert, stop screen or start failure", () => {
    expect(showsSignIn(signIn)).toBe(true);
    expect(showsSignIn(null)).toBe(false);
    // Phase 7's outcome: "/" went to /public, whose router alert showed until the first sync.
    expect(showsSignIn({ ...signIn, path: "/public", heading: null, alert: "Something went wrong while opening this page." })).toBe(false);
    expect(showsSignIn({ ...signIn, path: "/" })).toBe(false);
    expect(showsSignIn({ ...signIn, heading: "Team Hub" })).toBe(false);
    expect(showsSignIn({ ...signIn, alert: "Something went wrong while opening this page." })).toBe(false);
    expect(showsSignIn({ ...signIn, stop: "unsupported" })).toBe(false);
    expect(showsSignIn({ ...signIn, failed: true })).toBe(false);
  });

  it("finds a copy kept from the root read outside the app: nothing in it is none, anything in it is kept, and a root not read is unsupported only where the web view offers none", () => {
    expect(copyFound({ names: [], why: null })).toBe("none");
    expect(copyFound({ names: [COPY_NAME, SEAL_NAME], why: null })).toBe("kept");
    expect(copyFound({ names: ["uniiverse-copy-control"], why: null })).toBe("kept");
    expect(copyFound({ names: ["anything else"], why: null })).toBe("kept");
    expect(copyFound({ names: null, why: NO_OPFS })).toBe("unsupported");
    expect(copyFound({ names: null, why: "the stylesheet did not open as a document (timed out)" })).toBe("unread");
  });

  it("passes on Windows only with the guard's refusal, the app's own scripts and no worker in the resource timings, and an empty root", () => {
    expect(signedOutStart(onWindows)).toBe(true);
    expect(signedOutStart({ ...onWindows, outcome: null })).toBe(false);
    expect(signedOutStart({ ...onWindows, outcome: { ...signIn, path: "/public", heading: null, alert: "Something went wrong while opening this page." } })).toBe(false);
    expect(signedOutStart({ ...onWindows, reach: "reachable" })).toBe(false);
    expect(signedOutStart({ ...onWindows, reach: "TypeError" })).toBe(false);
    expect(signedOutStart({ ...onWindows, reach: null })).toBe(false);
    expect(signedOutStart({ ...onWindows, workers: 1 })).toBe(false);
    expect(signedOutStart({ ...onWindows, appScripts: 0 })).toBe(false);
    expect(signedOutStart({ ...onWindows, root: { names: [COPY_NAME, SEAL_NAME], why: null } })).toBe(false);
    expect(signedOutStart({ ...onWindows, root: { names: null, why: NO_OPFS } })).toBe(false);
    expect(signedOutStart({ ...onWindows, root: { names: null, why: "the page names no stylesheet of the build" } })).toBe(false);
  });

  it("passes on WebKitGTK, whose timings list none of the app's loads and which has no private file system, with any refusal; a copy, a page that reaches the file system, or a root not read for another reason fails", () => {
    expect(signedOutStart(onLinux)).toBe(true);
    expect(signedOutStart({ ...onLinux, reach: "NotAllowedError" })).toBe(true);
    expect(signedOutStart({ ...onLinux, root: { names: [], why: null } })).toBe(true);
    expect(signedOutStart({ ...onLinux, reach: "reachable" })).toBe(false);
    expect(signedOutStart({ ...onLinux, reach: null })).toBe(false);
    expect(signedOutStart({ ...onLinux, workers: 1 })).toBe(false);
    expect(signedOutStart({ ...onLinux, root: { names: [COPY_NAME], why: null } })).toBe(false);
    expect(signedOutStart({ ...onLinux, root: { names: null, why: "the stylesheet did not open as a document (timed out)" } })).toBe(false);
    expect(signedOutStart({ ...onLinux, outcome: { ...signIn, stop: "unsupported" } })).toBe(false);
  });

  it("native-check.mjs records N1 by it, on what the start at / showed, and no longer expects the router's alert at /public", () => {
    expect(nativeCheck).toMatch(/^import \{[^}]*\bcopyFound\b[^}]*\bshowsSignIn\b[^}]*\bsignedOutStart\b[^}]*\} from "\.\/native-check-modes\.mjs";$/m);
    expect(nativeCheck.match(/record\(\s*CHECK\.start,\s*signedOutStart\(\{ windows, outcome: launched, /g)).toHaveLength(1);
    expect(nativeCheck.match(/\bCHECK\.start\b/g)).toHaveLength(1);
    expect(nativeCheck).not.toContain("Something went wrong while opening this page.");
    expect(CHECKS.start?.name).toMatch(/\/login/);
    expect(CHECKS.start?.name).toContain("N1");
  });
});

describe("a sign-in typed into the release build's own form (release: formSignIn, phase 8's N2)", () => {
  const version = "2.0.0";
  const refusedText = "Wrong username or password.";
  /** The sign-in request as the native client sends it: the shell's User-Agent, no bearer, nothing a browser adds, the typed username and password in its body. */
  const post = { method: "POST", path: "/api/desktop/session", userAgent: userAgentOf(version), authorization: null, fetchedAs: [] as string[], typed: true };
  /** The start's refresh in the new document, with the session's bearer: not a sign-in. */
  const refresh = { method: "GET", path: "/api/desktop/session", userAgent: userAgentOf(version), authorization: "Bearer x", fetchedAs: [] as string[], typed: false };
  const wrong = { requests: [{ ...post, typed: false }], alert: refusedText, stayed: true, path: "/login", state: "none" };
  const right = { requests: [post, refresh], landed: "/privacy", next: "/privacy", reply: { status: 200, body: { ok: true }, restarting: false }, quiet: true, state: "live", member: true, tokenIn: [] as string[] };
  const seen = { version, refusedText, wrong, right };

  it("passes when each submit made one sign-in request, the refusal showed the server's text and stored nothing, and the sign-in went where it was asked, its token nowhere the page can read", () => {
    expect(formSignInProblems(seen)).toEqual([]);
    expect(SIGNED_IN_REPLY).toEqual({ status: 200, body: { ok: true }, restarting: false });
  });

  it("fails a wrong password that sent no request or two, showed another text or none, left the sign-in or stored a session", () => {
    const failing = [
      { ...wrong, requests: [] },
      { ...wrong, requests: [wrong.requests[0]!, wrong.requests[0]!] },
      { ...wrong, alert: null },
      { ...wrong, alert: "Signing in failed. Try again in a few minutes." },
      { ...wrong, stayed: false },
      { ...wrong, path: "/privacy" },
      { ...wrong, state: "live" },
      { ...wrong, state: null },
    ];
    for (const given of failing) expect(formSignInProblems({ ...seen, wrong: given }), JSON.stringify(given)).toHaveLength(1);
  });

  it("fails a sign-in sent twice or not at all, or with a browser's, a bearer's or another User-Agent's marks, or without what was typed", () => {
    const failing = [
      { ...right, requests: [refresh] },
      { ...right, requests: [post, post, refresh] },
      { ...right, requests: [{ ...post, userAgent: null }, refresh] },
      { ...right, requests: [{ ...post, userAgent: "Mozilla/5.0" }, refresh] },
      { ...right, requests: [{ ...post, authorization: "Bearer x" }, refresh] },
      { ...right, requests: [{ ...post, fetchedAs: ["fetch-mode cors"] }, refresh] },
      { ...right, requests: [{ ...post, typed: false }, refresh] },
    ];
    for (const given of failing) expect(formSignInProblems({ ...seen, right: given }), JSON.stringify(given.requests)).toHaveLength(1);
  });

  it("fails a page that went elsewhere or stayed, an outcome the shell would not give again without a request, a session not the member's, and a token the page can read", () => {
    const failing = [
      { ...right, landed: null },
      { ...right, landed: "/" },
      { ...right, landed: "/login" },
      { ...right, reply: null },
      { ...right, reply: { status: 200, body: { ok: true }, restarting: true } },
      { ...right, reply: { status: 401, body: { ok: false, error: "credentials" }, restarting: false } },
      { ...right, reply: { status: 200, body: { ok: true, token: "x" }, restarting: false } },
      { ...right, reply: { status: 200, body: { ok: true }, restarting: false, token: "x" } },
      { ...right, quiet: false },
      { ...right, state: "none" },
      { ...right, member: false },
      { ...right, tokenIn: ["the document"] },
    ];
    for (const given of failing) expect(formSignInProblems({ ...seen, right: given }), JSON.stringify(given)).toHaveLength(1);
    // Every problem is said, never only the first.
    expect(formSignInProblems({ ...seen, wrong: { ...wrong, alert: null, state: "live" }, right: { ...right, quiet: false, tokenIn: ["cookies", "the address"] } })).toHaveLength(4);
  });

  it("says each problem with counts, codes and the page's own texts: never a username, a password or a token", () => {
    const problems = formSignInProblems({
      ...seen,
      wrong: { ...wrong, alert: "Signing in failed. Try again in a few minutes.", requests: [] },
      right: { ...right, requests: [{ ...post, userAgent: "UNIIVERSE-Desktop/1.0.0", authorization: "Bearer secret-token" }], tokenIn: ["local storage"] },
    });
    expect(problems.join(" ")).not.toMatch(/secret-token|check-user|password-/);
    expect(problems.join(" ")).toContain("local storage");
  });

  it("native-check.mjs types into the form through WebDriver, sets each submit's attempt id, asks the shell for the outcome again by it, and records N2 by this verdict in release mode", () => {
    expect(nativeCheck).toMatch(/^import \{[^}]*\bformSignInProblems\b[^}]*\} from "\.\/native-check-modes\.mjs";$/m);
    expect(nativeCheck.match(/\bCHECK\.formSignIn\b/g)?.length).toBeGreaterThanOrEqual(2);
    expect(nativeCheck).toMatch(/record\(\s*CHECK\.formSignIn,\s*problems\.length === 0,/);
    expect(nativeCheck).toContain("/element/${field[ELEMENT]}/value`");
    expect(nativeCheck).toContain("crypto.randomUUID = () =>");
    expect(nativeCheck).toMatch(/invoke\("sign_in", \{ attempt, username: USER\.username, password: "" \}\)/);
    expect(CHECKS.formSignIn).toMatchObject({ mode: "release", hooks: false });
    expect(CHECKS.formSignIn?.name).toContain("N2");
  });
});

describe("a session that ends while the app shows it (release: sessionEnds, phase 8's N5, 8v)", () => {
  const ended = { mounted: true, landed: "/login", newDocument: true, state: "ended", member: true };
  const seen = { expired: { ...ended, requests: 1 }, waited: { ...ended, moved: true, within: 2_000 } };

  it("passes when the 401 for the page's own action and the end waited out each show /login in a new document, the session ended", () => {
    expect(sessionEndsProblems(seen)).toEqual([]);
    expect(sessionEndsProblems({ ...seen, waited: { ...seen.waited, within: ENDED_SHOWN_WITHIN } })).toEqual([]);
  });

  it("fails, saying what, for each thing that went otherwise", () => {
    const failing = [
      { expired: { ...seen.expired, landed: "/settings" } },
      { expired: { ...seen.expired, newDocument: false } },
      { expired: { ...seen.expired, state: "live" } },
      { expired: { ...seen.expired, member: false } },
      { expired: { ...seen.expired, requests: 2 } },
      { expired: { ...seen.expired, requests: 0 } },
      { waited: { ...seen.waited, moved: false } },
      { waited: { ...seen.waited, landed: null } },
      { waited: { ...seen.waited, state: "none" } },
      { waited: { ...seen.waited, within: ENDED_SHOWN_WITHIN + 1 } },
      { waited: { ...seen.waited, within: null } },
    ];
    for (const given of failing) expect(sessionEndsProblems({ ...seen, ...given }), JSON.stringify(given)).toHaveLength(1);
  });

  it("does not pass where the app's page never showed first: the end must happen while the app shows it", () => {
    expect(sessionEndsProblems({ ...seen, expired: { ...seen.expired, mounted: false } })).toEqual(["after the 401: the app's page did not show first"]);
    expect(sessionEndsProblems({ ...seen, waited: { ...seen.waited, mounted: false } })).toEqual(["after the session's end: the app's page did not show first"]);
  });

  it("native-check.mjs signs the second member in, makes the page's own action meet the 401 and moves the session's end by a refresh, and records N5 by this verdict in release mode", () => {
    expect(nativeCheck).toMatch(/^import \{[^}]*\bsessionEndsProblems\b[^}]*\} from "\.\/native-check-modes\.mjs";$/m);
    expect(nativeCheck).toMatch(/record\(\s*CHECK\.sessionEnds,\s*problems\.length === 0,/);
    expect(nativeCheck).toContain("appSession.expireActions = true;");
    expect(nativeCheck).toContain("appSession.lifetime = MOVED_END;");
    expect(CHECKS.sessionEnds).toMatchObject({ mode: "release", hooks: false });
    expect(CHECKS.sessionEnds?.name).toContain("N5");
  });
});

describe("the refresh while the app shows a session (release: sessionRefreshed, phase 8's N6, 8v)", () => {
  const changed = { mounted: true, before: true, refreshes: 1, newDocument: true, after: true };
  const other = { mounted: true, landed: "/login", newDocument: true, state: "ended", member: true, refreshes: 1 };

  it("passes when the changed label shows after the reload, and a refresh for another account shows /login, the session ended", () => {
    expect(sessionRefreshProblems({ changed, other })).toEqual([]);
  });

  it("fails, saying what, for each thing that went otherwise", () => {
    const failing = [
      { changed: { ...changed, before: false } },
      { changed: { ...changed, mounted: false } },
      { changed: { ...changed, refreshes: 0 } },
      { changed: { ...changed, newDocument: false } },
      { changed: { ...changed, after: false } },
      { other: { ...other, refreshes: 0 } },
      { other: { ...other, landed: "/settings" } },
      { other: { ...other, state: "live" } },
      { other: { ...other, mounted: false } },
    ];
    for (const given of failing) expect(sessionRefreshProblems({ changed, other, ...given }), JSON.stringify(given)).toHaveLength(1);
  });

  it("native-check.mjs moves the page's clock past the 10 minutes, focuses the window, and records N6 by this verdict in release mode", () => {
    expect(nativeCheck).toMatch(/^import \{[^}]*\bsessionRefreshProblems\b[^}]*\} from "\.\/native-check-modes\.mjs";$/m);
    expect(nativeCheck).toMatch(/record\(\s*CHECK\.sessionRefreshed,\s*problems\.length === 0,/);
    expect(nativeCheck).toContain("performance.now = () =>");
    expect(nativeCheck).toContain('window.dispatchEvent(new Event("focus"))');
    expect(nativeCheck).toContain("appSession.refreshAs = randomUUID();");
    expect(CHECKS.sessionRefreshed).toMatchObject({ mode: "release", hooks: false });
    expect(CHECKS.sessionRefreshed?.name).toContain("N6");
  });
});

/*
  Phase 8's N15, the shell's half (8ab; K18 and correction 10): the stub check's starts run as the
  runner is, in Memory. Its page half, the start screen's Memory line and no notice, is 8w's.
*/
describe("phase 8's N15: the stub check's starts run as the runner is, in Memory (8ab)", () => {
  const windowsStatus = { state: "none", server: "http://127.0.0.1:3000", updates: false, copy: "memory", reason: "off", drive: "C", changed: false, removed: false, residual: [{ kind: "pagingFile", drive: "C" }] };
  const linuxStatus = { ...windowsStatus, reason: "unknown", drive: null, residual: [] };
  const none = { found: 0, unlisted: 0 };

  it("passes on Windows when native's status names the copy memory, the drive's reason off on C, nothing blocked, and the web folder holds no File System folder", () => {
    expect(memoryStartProblems({ windows: true, status: windowsStatus, fileSystems: none })).toEqual([]);
    // Signed in or not: the state is the session's, not the start's mode.
    expect(memoryStartProblems({ windows: true, status: { ...windowsStatus, state: "live", userId: "u" }, fileSystems: none })).toEqual([]);
  });

  it("on Linux, where no reader runs, the reason is unknown with no drive", () => {
    expect(memoryStartProblems({ windows: false, status: linuxStatus, fileSystems: none })).toEqual([]);
    expect(memoryStartProblems({ windows: false, status: windowsStatus, fileSystems: none })).toEqual(['the drive\'s reason was "off", not "unknown"', 'its drive was "C", not none']);
    expect(memoryStartProblems({ windows: true, status: linuxStatus, fileSystems: none })).toEqual(['the drive\'s reason was "unknown", not "off"', 'its drive was none, not "C"']);
  });

  it("fails a Disk start, or one whose copy mode is missing or unknown", () => {
    expect(memoryStartProblems({ windows: true, status: { ...windowsStatus, copy: "disk", reason: null, drive: null }, fileSystems: none })).toEqual([
      'the copy\'s mode was "disk", not memory',
      "the drive's reason was none, not \"off\"",
      'its drive was none, not "C"',
    ]);
    const { copy: _, ...noCopy } = windowsStatus;
    expect(memoryStartProblems({ windows: true, status: noCopy, fileSystems: none })).toEqual(["the copy's mode was none, not memory"]);
  });

  it("fails a start the protection or the data folder blocked, which names no reading", () => {
    expect(memoryStartProblems({ windows: true, status: { state: "blocked", reason: "protection", copy: "memory", drive: null, changed: false, removed: false, residual: [] }, fileSystems: none })).toEqual([
      "the start was blocked (protection)",
    ]);
    expect(memoryStartProblems({ windows: true, status: { state: "blocked", reason: "dataFolder", copy: "memory", drive: null, changed: false, removed: false, residual: [] }, fileSystems: none })).toEqual([
      "the start was blocked (dataFolder)",
    ]);
  });

  it("fails a process that says its drive's protection changed, which only a Disk process can", () => {
    expect(memoryStartProblems({ windows: true, status: { ...windowsStatus, changed: true }, fileSystems: none })).toEqual(["changed was not false"]);
    expect(memoryStartProblems({ windows: true, status: { ...windowsStatus, changed: undefined }, fileSystems: none })).toEqual(["changed was not false"]);
  });

  it("fails when the web folder holds a File System folder, has one it could not list, or was not looked in", () => {
    expect(memoryStartProblems({ windows: true, status: windowsStatus, fileSystems: { found: 1, unlisted: 0 } })).toEqual(["the web folder held 1 File System folder(s)"]);
    expect(memoryStartProblems({ windows: true, status: windowsStatus, fileSystems: { found: 0, unlisted: 2 } })).toEqual(["2 folder(s) under the web folder could not be listed"]);
    expect(memoryStartProblems({ windows: true, status: windowsStatus, fileSystems: null })).toEqual(["the web folder was not looked in"]);
  });

  it("fails when native's status was not read", () => {
    for (const status of [null, undefined, "memory", 7]) expect(memoryStartProblems({ windows: true, status, fileSystems: none })).toEqual(["native's status was not read"]);
  });

  it("runs in both modes, and native-check.mjs records it once in each: after the release build's start checks, and after the test build's disk store", () => {
    expect(CHECKS.memoryStart).toMatchObject({ mode: "both", hooks: false });
    expect(CHECK.memoryStart).toContain("N15");
    expect(nativeCheck).toMatch(/^import \{[^}]*\bmemoryStartProblems\b[^}]*\} from "\.\/native-check-modes\.mjs";$/m);
    expect(nativeCheck.match(/const memoryStart = async \(\) => \{/g)).toHaveLength(1);
    expect(nativeCheck.match(/await memoryStart\(\);/g)).toHaveLength(2);
    const release = nativeCheck.indexOf("await memoryStart();");
    const test = nativeCheck.indexOf("await memoryStart();", release + 1);
    expect(release).toBeGreaterThan(nativeCheck.indexOf("record(CHECK.copy, "));
    expect(release).toBeLessThan(nativeCheck.indexOf("// ---- Phase 8's N2"));
    expect(test).toBeGreaterThan(nativeCheck.indexOf("CHECK.diskStore,"));
    expect(test).toBeLessThan(nativeCheck.indexOf("CHECK.teamHub,"));
    const body = nativeCheck.slice(nativeCheck.indexOf("const memoryStart = async () => {"), nativeCheck.indexOf("\n  };\n", nativeCheck.indexOf("const memoryStart = async () => {")));
    for (const step of ['invoke("session_status")', 'foldersNamed(', '"File System"', "record(CHECK.memoryStart, problems.length === 0"]) expect(body).toContain(step);
  });
});

describe("phase 8's N14: a live record's start with the server absent (8o; ADR 0022 decision 1)", () => {
  const seen = { signedIn: 200, claimed: true, closed: 2, screen: "connectionNeeded", memberTexts: 0, state: "live" };

  it("passes when the start kept the record, its check met no server, and the page shows connectionNeeded with nothing of the member", () => {
    expect(connectionNeededStart(seen)).toBe(true);
  });

  it("fails on anything else: no sign-in, a folder the check could not claim, no connection tried, another screen or none, any of the member's texts or none read, a record not live", () => {
    expect(connectionNeededStart({ ...seen, signedIn: null })).toBe(false);
    expect(connectionNeededStart({ ...seen, signedIn: 401 })).toBe(false);
    expect(connectionNeededStart({ ...seen, claimed: false })).toBe(false);
    expect(connectionNeededStart({ ...seen, closed: 0 })).toBe(false);
    expect(connectionNeededStart({ ...seen, screen: null })).toBe(false);
    expect(connectionNeededStart({ ...seen, screen: "accountEnded" })).toBe(false);
    expect(connectionNeededStart({ ...seen, memberTexts: 1 })).toBe(false);
    expect(connectionNeededStart({ ...seen, memberTexts: null })).toBe(false);
    expect(connectionNeededStart({ ...seen, state: "none" })).toBe(false);
    expect(connectionNeededStart({ ...seen, state: "blocked" })).toBe(false);
    expect(connectionNeededStart({ ...seen, state: null })).toBe(false);
  });

  it("runs in release mode, after the signed-out start's checks, and native-check.mjs records it by connectionNeededStart", () => {
    expect(CHECKS.connectionNeeded).toMatchObject({ mode: "release", hooks: false });
    expect(CHECK.connectionNeeded).toContain("N14");
    expect(nativeCheck).toMatch(/^import \{[^}]*\bconnectionNeededStart\b[^}]*\} from "\.\/native-check-modes\.mjs";$/m);
    expect(nativeCheck.match(/record\(\s*CHECK\.connectionNeeded,\s*connectionNeededStart\(/g)).toHaveLength(1);
    expect(nativeCheck.indexOf("CHECK.connectionNeeded")).toBeGreaterThan(nativeCheck.indexOf("record(CHECK.copy, "));
    expect(nativeCheck.indexOf("CHECK.connectionNeeded")).toBeLessThan(nativeCheck.indexOf("const secondName = CHECK.second;"));
  });

  it("signs in with a snapshot the page reads (the web's Session, as server.md §3.9 sends it), so its start goes on to the check; every other sign-in keeps the synthetic one", () => {
    const literal = /const webSession = \(\) => \((\{[^}]*\})\);/.exec(nativeCheck)?.[1];
    expect(literal, "webSession's literal").toBeDefined();
    const session: unknown = new Function("MEMBER", "USER", `return ${literal};`)("00000000-0000-4000-8000-000000000001", { username: "check-user" });
    expect(readSession(session)).toEqual(session);
    expect(nativeCheck).toMatch(/session: webSnapshot \? webSession\(\) : \{ userId: MEMBER, /);
    expect(nativeCheck.match(/\bwebSnapshot = true;/g)).toHaveLength(1);
    expect(nativeCheck).toMatch(/webSnapshot = true;\n\s+try \{\n\s+signedIn = await signIn\(\);\n\s+\} finally \{\n\s+webSnapshot = false;\n/);
  });

  it("makes the server absent by closing each connection at once, counted, and always brings it back", () => {
    expect(nativeCheck).toMatch(/mock\.on\("connection", \(socket\) => \{\n\s+if \(!serverAbsent\) return;\n\s+closedWhileAbsent \+= 1;\n\s+socket\.destroy\(\);/);
    expect(nativeCheck.match(/\bserverAbsent = true;/g)).toHaveLength(1);
    expect(nativeCheck).toMatch(/finally \{\n\s+serverAbsent = false;\n/);
  });

  it("relaunches on the same web folder: the profile kept on Windows, and the folder claimed by the sign-in itself (8p), never planted by the check", () => {
    expect(nativeCheck).toContain("await endSession({ keepProfile: true });");
    expect(nativeCheck).toContain("(await startSession({ keepProfile: true })).sessionId;");
    // The state after the sign-in is the fresh one before it with the member's tag: nothing else changed.
    expect(nativeCheck).toMatch(/const unclaimed = readText\(stateFile\);\n[\s\S]*?signedIn = await signIn\(\);[\s\S]*?const fresh = readText\(stateFile\);\n\s+const claimed = unclaimed !== null && fresh !== null && fresh === claimedState\(unclaimed, ownerTag\(MEMBER\)\);/);
    expect(nativeCheck).not.toMatch(/writeFileSync\(stateFile/);
    expect(nativeCheck.match(/\bremoveProfile\("before an attached start"\)/g)).toHaveLength(1);
    expect(nativeCheck).toMatch(/if \(!keepProfile\) removeProfile\("before an attached start"\);/);
    expect(nativeCheck).toMatch(/if \(!keepProfile\) removeProfile\("once its session ended"\);/);
  });
});

describe("the end of a run", () => {
  /** A top-level block of native-check.mjs, from the line that opens it to its closing brace at the margin. */
  const blockFrom = (opening: string) => {
    const from = nativeCheck.indexOf(opening);
    if (from < 0) throw new Error(`native-check.mjs has no ${JSON.stringify(opening)}`);
    return nativeCheck.slice(from, nativeCheck.indexOf("\n}\n", from));
  };

  it("signs the session's app out before it ends the session, so a run that stopped signed in leaves no session stored", () => {
    // The platform's credential store outlives the run (Credential Manager; on Linux the user's
    // persistent keyring): a run stopped between a sign-in and its sign-out would leave the build's
    // next run starting signed in.
    const end = blockFrom("\n} finally {\n");
    const steps = ["await takeScreenshot();", "await signOutAtEnd();", "await endSession();"].map((step) => end.indexOf(step));
    expect(steps.every((at) => at >= 0)).toBe(true);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    // Through the app itself, in the session's page: the shell's own sign_out command, with a deadline.
    const signOut = blockFrom("\nasync function signOutAtEnd() {\n");
    expect(signOut).toContain('invoke("sign_out", {})');
    expect(signOut).toMatch(/\bwd\("POST", `\/session\/\$\{session\}\/execute\/async`, [^\n]*, \d+_000\)/);
    // The sign-out restarts the app (8p, K2): the new process, which no driver holds, is ended here,
    // so that nothing of the build outlives the run.
    const steps8p = ["const before = await appProcesses();", 'invoke("sign_out", {})', "const restart = answer?.restarting ? await awaitRestart(before) : null;", "if (restart) await endRestarted(restart);"].map((step) => signOut.indexOf(step));
    expect(steps8p.every((at) => at >= 0)).toBe(true);
    expect(steps8p).toEqual([...steps8p].sort((a, b) => a - b));
  });

  it("follows a sign-out's restart (8p, K2): a new process of the build, which no driver holds, is waited for and ended on both platforms", () => {
    const awaited = blockFrom("\nasync function awaitRestart(before) {\n");
    expect(awaited).toContain("const fresh = now.filter((p) => !old.has(p.name));");
    expect(awaited).toContain("const exited = !now.some((p) => old.has(p.name));");
    expect(awaited).toContain("Date.now() - from >= RESTART_WITHIN");
    expect(nativeCheck).toContain("const RESTART_WITHIN = 15_000;");
    const ended = blockFrom("\nasync function endRestarted(restart) {\n");
    // Windows: as a member ends it, then anything of the build left; Linux: SIGTERM, then SIGKILL, to it and what it started.
    for (const step of ["await endAttached(restarted.process)", "await endAppsOnWindows(", '["SIGTERM", "SIGKILL"]', "startedBy(restarted.pid)", "processesOfApp()"]) expect(ended).toContain(step);
    // The sign-out check: the answer, the restart, the end at the server sent by the next process, then the next session's state.
    const check = nativeCheck.slice(nativeCheck.indexOf("const { answer: signOut, restart: signOutRestart } = await signOutRestarting();"));
    const order = ["await signOutRestarting();", '"the session\'s end at the server"', "await endRestarted(signOutRestart);", "await nextSession();", "const afterSignOut = await status();", "CHECK.signOut,"].map((step) => check.indexOf(step));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(check).toContain('JSON.stringify(signOut.value) === JSON.stringify({ restarting: true }) && signOutRestart?.process != null && signOutRestart.exited && endedAtServer && afterSignOut?.state === "none"');
    // No sign-out of the release checks goes on in the session it ended.
    expect(nativeCheck).not.toMatch(/await invoke\("sign_out"\)\.catch/);
  });
});

describe("the User-Agent rule", () => {
  const version = "2.0.0-alpha.0";
  const agent = userAgentOf(version);
  const requests = [
    { method: "POST", path: "/api/desktop/session", userAgent: agent },
    { method: "GET", path: "/api/desktop/echo", userAgent: agent },
    { method: "POST", path: "/api/desktop/echo", userAgent: agent },
    { method: "POST", path: "/api/desktop/session/end", userAgent: agent },
  ];

  it("is UNIIVERSE-Desktop/<the version in package.json>", () => {
    expect(agent).toBe("UNIIVERSE-Desktop/2.0.0-alpha.0");
    const pkg = JSON.parse(readFileSync(join(desktop, "package.json"), "utf8")) as { version: string };
    expect(userAgentOf(pkg.version)).toBe(`UNIIVERSE-Desktop/${pkg.version}`);
  });

  it("names each request by what it was for: sign_in, sign_out, a picture or a server request", () => {
    expect(requests.map(requestKind)).toEqual(["sign_in", "server_request", "server_request", "sign_out"]);
    expect(requestKind({ method: "GET", path: "/api/desktop/session" })).toBe("server_request");
    expect(requestKind({ method: "GET", path: "/api/desktop/echo?followed=1" })).toBe("server_request");
    expect(requestKind({ method: "GET", path: "/native-check-6" })).toBeNull();
    // The image scheme's fetches: the team's branding (public) and a member's picture (bearer route).
    expect(requestKind({ method: "GET", path: "/api/branding/logo?v=7" })).toBe("picture");
    expect(requestKind({ method: "GET", path: "/api/desktop/images/avatars/00000000-0000-4000-8000-000000000000?v=7" })).toBe("picture");
    expect(requestKind({ method: "POST", path: "/api/desktop/images/avatars/00000000-0000-4000-8000-000000000000?v=7" })).toBe("server_request");
  });

  it("holds when every request carries it and sign-in, a server call and sign-out each came", () => {
    expect(userAgentProblems(requests, version)).toEqual([]);
  });

  it("fails when one of sign_in, server_request or sign_out carries another User-Agent, an empty one or none", () => {
    expect(userAgentProblems(requests.map((r, i) => (i === 3 ? { ...r, userAgent: "" } : r)), version)).toEqual(["sign_out (POST) carried an empty User-Agent"]);
    expect(userAgentProblems(requests.map((r, i) => (i === 0 ? { ...r, userAgent: null } : r)), version)).toEqual(["sign_in (POST) carried no User-Agent"]);
    expect(userAgentProblems(requests.map((r, i) => (i === 1 ? { ...r, userAgent: "UNIIVERSE-Desktop/0.0.0" } : r)), version)).toEqual(['server_request (GET) carried the User-Agent "UNIIVERSE-Desktop/0.0.0"']);
    // A web view's navigation that reached the server would carry its engine's User-Agent.
    expect(userAgentProblems([...requests, { method: "GET", path: "/native-check-6", userAgent: "Mozilla/5.0" }], version)).toEqual(['another request (GET) carried the User-Agent "Mozilla/5.0"']);
  });

  it("fails when one of the three never came, so that it cannot pass on no request", () => {
    expect(userAgentProblems(requests.slice(0, 3), version)).toEqual(["no sign_out request was seen"]);
    expect(userAgentProblems([], version)).toEqual(["no sign_in request was seen", "no server_request request was seen", "no sign_out request was seen"]);
  });
});

/*
  The image checks (review R5a). What each claims is what it looks at, and the document the picture is
  drawn in is named: a document keeps the images it drew whatever their headers, so only a new
  document shows what the shell serves. Since 8p the sign-out restarts the app (K2), so the document
  imageSignOut draws in is the next launch's.
*/
describe("the image checks", () => {
  /** The image checks' block of native-check.mjs, from the step that opens `from` to the next record after it. */
  const step = (from: string) => {
    const at = nativeCheck.indexOf(from);
    if (at < 0) throw new Error(`native-check.mjs has no ${JSON.stringify(from)}`);
    const recorded = nativeCheck.indexOf("record(", at);
    return nativeCheck.slice(at, nativeCheck.indexOf("\n      );\n", recorded));
  };
  const order = (block: string, steps: string[]) => {
    const at = steps.map((s) => block.indexOf(s));
    expect(at.every((i) => i >= 0), `each of ${JSON.stringify(steps)} in the block`).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  };

  it("imageAvatar and imageSignOut name the places their scan looks in, and imageSignOut the document its picture is drawn in", () => {
    expect(CHECK.imageAvatar).toMatch(/kept in its session's private folder alone: no other file the scan could read in the app's, the web view's or the run's folders holds it/);
    expect(CHECK.imageSignOut).toMatch(/within 10 s no file the scan could read in the app's, the web view's or the run's folders holds the member's picture/);
    expect(CHECK.imageSignOut).toMatch(/in the next launch's document the picture fires 'error' without a request/);
    // Its old claim, "leaves no copy of the member's picture", looked at two paths only.
    expect(CHECK.imageSignOut).not.toMatch(/leaves no copy/);
  });

  it("claim no more of a running app than the files the scan could read, and imageSignOut the whole of its folders only once it has exited (M1-VER-2)", () => {
    // A running web view keeps some files open with no read sharing: no scan reads them while it runs.
    expect(CHECK.imageAvatar).not.toMatch(/no other file in the app's/);
    expect(CHECK.imageSignOut).not.toMatch(/within 10 s no file in the app's/);
    expect(CHECK.imageSignOut).toMatch(/once the restarted app and its web view have exited, a scan that reads every file and lists every folder there finds none holding it/);
  });

  it("imageAvatar requires the scan to find the picture where the process's copy mode keeps it, by pictureKept, which takes the verdict it shares with imageSignOut (8ab)", () => {
    // The copy mode is native's status's, read once the image checks have signed in.
    order(nativeCheck, ["imagesToken = lastToken();", 'const imagesStatus = await invoke("session_status");', "const imagesCopy = imagesStatus.ok ? (imagesStatus.value?.copy ?? null) : null;", "// A member's picture: through its bearer route"]);
    const avatar = step("// A member's picture: through its bearer route");
    order(avatar, [
      "drawImage(`${base}${avatarAt}`)",
      "const keptScan = pictureScan();",
      "CHECK.imageAvatar",
      "pictureKept({ copy: imagesCopy, sessions, sessionFolder, inSession, entryName: basename(kept.avatar), scan: keptScan }) &&",
    ]);
  });

  it("both records take their verdict from native-check-files.mjs's pictureVerdict, imageAvatar's through pictureKept, and hold no rule of their own (M1-VER-2)", () => {
    expect(nativeCheck).toMatch(/import \{[^}]*\bpictureVerdict\b[^}]*\} from "\.\/native-check-files\.mjs";/);
    expect(nativeCheck).toMatch(/import \{[^}]*\bpictureKept\b[^}]*\} from "\.\/native-check-files\.mjs";/);
    expect(nativeCheck.match(/pictureVerdict\(/g)).toHaveLength(2);
    expect(nativeCheck.match(/pictureKept\(/g)).toHaveLength(1);
    expect(nativeCheck).not.toMatch(/Scan\.holding\.length === [01]/);
    expect(nativeCheck).not.toMatch(/Scan\.scoped &&/);
    // No rule of the private folder's own either: pictureKept holds it, for both copy modes.
    expect(nativeCheck).not.toMatch(/sessions\.length === [01] &&/);
  });

  it("imageFromDisk and N13 expect the member's picture on the disk exactly when the copy mode keeps it there (pictureOnDisk; 8ab)", () => {
    const fromDisk = step("// A reload while the server is down");
    expect(fromDisk).toContain("onDisk.avatar === avatarOnDisk &&");
    expect(nativeCheck).toContain("const avatarOnDisk = pictureOnDisk(imagesCopy);");
    const n13 = step("// ---- Phase 8's N13");
    order(n13, ["const signedAgain = await signIn();", 'const n13Status = await invoke("session_status");', "const drawnForN13 = await drawImage(", "CHECK.credentialGone,\n", "cached === pictureOnDisk(n13Copy) &&"]);
  });

  it("imageSignOut follows the sign-out's restart: scans while the restarted app runs, ends it and scans once it has exited, and judges the picture in the next launch's document (8p)", () => {
    const signOut = step("const { answer: signedOutForImages, restart: imagesRestart } = await signOutRestarting();");
    order(signOut, [
      "await signOutRestarting();",
      "const leftInPrivate = namesIn(privateFolder);",
      "let leftScan = pictureScan();",
      "const exitedScan = await scanOnceExited(imagesRestart ?? { process: null });",
      "await nextSession();",
      "const afterSignOut = await drawImage(`${base}${avatarAt}`);",
      "const askedNothing = seen.length === mark && proxied.length === network;",
      "CHECK.imageSignOut",
      'pictureVerdict(leftScan, { holders: "none" }) &&',
      'pictureVerdict(exitedScan, { holders: "none", complete: true }) &&',
    ]);
    for (const required of ["signedOutForImages.value?.restarting === true &&", "imagesRestart?.process != null &&", 'afterSignOut?.outcome === "error" &&', "askedNothing,"]) expect(signOut).toContain(required);
    // No document of the old process is left to draw in, nor a reload standing in for one.
    expect(signOut).not.toContain("inLeftDocument");
    expect(signOut).not.toContain("reloadPage()");
    expect(nativeCheck).not.toMatch(/as the app's own sign-out reloads/);
  });

  it("imageSignOut's last scan comes once the app and its web view's processes have exited, and on Windows before the session goes, with its profile (M1-VER-2)", () => {
    const at = nativeCheck.indexOf("const scanOnceExited = async (restart = null) => {");
    expect(at, "native-check.mjs has scanOnceExited").toBeGreaterThan(0);
    const body = nativeCheck.slice(at, nativeCheck.indexOf("\n  };\n", at));
    // Windows: the window closed as its close button does, the app's processes and those it started
    // waited for and ended if still running, the scan, and only then the session's end, at which
    // msedgedriver removes the profile it gave the web view.
    order(body, ["if (windows) {", 'win(["close", sessionApp, IDENTIFIER, ENDED_WITHIN]', '"wait-exit"', "endOnWindows(", "let scan = pictureScan();", 'wd("DELETE", `/session/${session}`']);
    // Linux: WebKitWebDriver ends the app and the check waits for its processes (endSession); the profile is the run's own.
    order(body, ["await endSession()", "let scan = pictureScan();"]);
    // After a sign-out (8p), the app its restart started, which no driver holds, is ended first.
    order(body, ["if (restart) {", "await endRestarted(restart)", "} else if (windows) {", "let scan = pictureScan();"]);
    // Scanned again while a file could not be read, within the same bound as the scans while it ran.
    expect(body).toContain("while (scan.unreadable > 0 && Date.now() - from < LEFT_WITHIN)");
  });

  it("the image checks after imageSignOut run in the next session, a new launch whose app and document the checks then read (M1-VER-2)", () => {
    order(nativeCheck.slice(nativeCheck.indexOf("await signOutRestarting();\n      const leftInPrivate")), ["await scanOnceExited(", "await nextSession();", "CHECK.imageSignOut,", "CHECK.imageSeeded"]);
    const at = nativeCheck.indexOf("const nextSession = async () => {");
    expect(at, "native-check.mjs has nextSession").toBeGreaterThan(0);
    const body = nativeCheck.slice(at, nativeCheck.indexOf("\n  };\n", at));
    order(body, ["session = (await startSession()).sessionId;", "await pageReady();", "await watchViolations();", "Object.assign(home, await where(), { document: await markDocument() });"]);
    expect(body).toContain("sessionApp = windows ? await youngestAppOnWindows().catch(() => null) : youngestApp();");
    expect(nativeCheck).toMatch(/\n  let sessionApp = windows \? await youngestAppOnWindows\(\)\.catch\(\(\) => null\) : youngestApp\(\);/);
  });

  it("a reload counts only when it made a new document: imageFromDisk's too", () => {
    expect(nativeCheck).toMatch(/const fresh = \(await where\(\)\)\?\.document === null;[\s\S]{0,200}return fresh;/);
    const fromDisk = step("// A reload while the server is down");
    order(fromDisk, ["reloaded = await reloadPage();", "CHECK.imageFromDisk", "reloaded &&"]);
  });

  it("imageRefused names, for each address, the layer that refused it, from the refusals seen while that address alone was drawn", () => {
    const refused = step("// Addresses the allowlist refuses (src-tauri/src/images/route.rs)");
    expect(refused).toMatch(/end-to-end defence in depth/);
    // Drained before the first address, then one window per address: a draw, a moment for the
    // policy's report, and that address's refusals kept with it.
    order(refused, [
      "await violations();",
      "for (const [what, address] of refusedImages) {",
      "const drawn = await drawImage(address, 10_000);",
      "await settle();",
      "refusedDrawn.push([what, address, drawn, await violations()]);",
      "CHECK.imageRefused",
      "([what, address, , refusals]) => `${what}: ${refusalLayer(address, refusals)}`",
    ]);
    // No batch of refusals shared by every address.
    expect(refused).not.toMatch(/const refusals = await violations\(\);/);
  });
});

describe("which layer refused an image address (imageRefused, R5A-5)", () => {
  const address = "https://imagecache.elsewhere/server/api/branding/background?v=7";

  it("the page's policy, when an img-src refusal named the address, its origin, or the address up to its query", () => {
    expect(refusalLayer(address, [{ directive: "img-src", blocked: address }])).toBe("the page's policy (img-src)");
    expect(refusalLayer(address, [{ directive: "img-src", blocked: "https://imagecache.elsewhere" }])).toBe("the page's policy (img-src)");
    expect(refusalLayer(address, [{ directive: "img-src", blocked: "https://imagecache.elsewhere/server/api/branding/background" }])).toBe("the page's policy (img-src)");
    expect(refusalLayer("https://imagecache.localhost:4999/server/api/branding/background-static?v=7", [{ directive: "img-src", blocked: "https://imagecache.localhost:4999" }])).toBe("the page's policy (img-src)");
  });

  it("the page's policy, for an address outside http and https, when a refusal names its scheme alone, as a policy's report does", () => {
    // CSP 3's reports strip such an address to its scheme: Linux's image addresses are imagecache: ones.
    expect(refusalLayer("imagecache://elsewhere/server/api/branding/background?v=7", [{ directive: "img-src", blocked: "imagecache" }])).toBe("the page's policy (img-src)");
    expect(refusalLayer("nosuchscheme://elsewhere/picture.png", [{ directive: "img-src", blocked: "nosuchscheme" }])).toBe("the page's policy (img-src)");
    // An https address is never named by its scheme alone, nor an address by another scheme.
    expect(refusalLayer(address, [{ directive: "img-src", blocked: "https" }])).toBe("past the page's policy");
    expect(refusalLayer("imagecache://elsewhere/picture.png", [{ directive: "img-src", blocked: "data" }])).toBe("past the page's policy");
    expect(refusalLayer("imagecache://elsewhere/picture.png", [{ directive: "connect-src", blocked: "imagecache" }])).toBe("past the page's policy");
  });

  it("past the policy otherwise: no refusal, another directive's, another address's, or an origin that only begins the same", () => {
    expect(refusalLayer(address, [])).toBe("past the page's policy");
    expect(refusalLayer(address, [{ directive: "connect-src", blocked: address }])).toBe("past the page's policy");
    expect(refusalLayer(address, [{ directive: "img-src", blocked: "https://imagecache.localhost" }])).toBe("past the page's policy");
    expect(refusalLayer("https://imagecache.localhost:4999/x.png", [{ directive: "img-src", blocked: "https://imagecache.localhost" }])).toBe("past the page's policy");
    expect(refusalLayer(address, [{ directive: "img-src", blocked: "" }])).toBe("past the page's policy");
  });
});

describe("the native title check after the start's outcome (release: title; 8s renders the router once native's status answered)", () => {
  const titleCheck = nativeCheck.slice(nativeCheck.indexOf('if (runs("title")) {'), nativeCheck.indexOf("// ---- The page's policy"));
  const helper = nativeCheck.slice(nativeCheck.indexOf("const startSettled = "), nativeCheck.indexOf('if (runs("title")) {'));

  it("sets no title before the start came to an outcome, since the router sets the page's title when it renders", () => {
    expect(titleCheck).toContain("document.title = ");
    const settled = titleCheck.indexOf("await startSettled()");
    expect(settled).toBeGreaterThan(-1);
    expect(settled).toBeLessThan(titleCheck.indexOf("document.title = "));
  });

  it("holds the outcome with the page's title for a second: the router applies its metadata after it renders", () => {
    expect(nativeCheck.indexOf("const startSettled = ")).toBeGreaterThan(-1);
    expect(nativeCheck.indexOf("const startSettled = ")).toBeLessThan(nativeCheck.indexOf('if (runs("title")) {'));
    expect(helper).toContain("title: document.title");
    expect(helper).toContain("Date.now() - since >= 1000");
  });
});

describe("N8's form half (8u; desktop-session.md's N8): a form's POST on the app's own origin goes nowhere", () => {
  const check = nativeCheck.slice(nativeCheck.indexOf('if (runs("apiForms")) {'), nativeCheck.indexOf("const newWindowName = CHECK.newWindow;"));

  it("runs in release mode, right after the script half, with a name that says both of its parts", () => {
    const ids = Object.keys(CHECKS);
    expect(ids.indexOf("apiForms")).toBe(ids.indexOf("apiNavigation") + 1);
    expect(CHECKS.apiForms).toMatchObject({ mode: "release", hooks: false });
    expect(CHECK.apiForms).toMatch(/\(phase 8's N8, its form half\)$/);
    expect(check).toMatch(/^if \(runs\("apiForms"\)\) \{/);
    expect(nativeCheck.indexOf('if (runs("apiForms")) {')).toBeGreaterThan(nativeCheck.indexOf('if (runs("apiNavigation")) {'));
  });

  it("posts the sign-out form only with form.submit(), which fires no submit event and so escapes the page's handler: a requestSubmit to /api/auth/logout would sign out and restart the app", () => {
    expect(check).toContain('const escaped = "/api/auth/logout";');
    expect(check).toContain("form.submit();");
    expect(check).toContain("form.requestSubmit();");
    // The one requestSubmit posts to another of the app's /api routes, which the page's handler only prevents.
    expect(check).toContain('const handled = "/api/native-check-n8";');
    expect(check).not.toMatch(/requestSubmit\([^)]/);
    expect(check.match(/requestSubmit\(\)/g)).toHaveLength(1);
    expect(check).toContain("form.action = ${JSON.stringify(handled)};");
    expect(check).toContain("form.action = ${JSON.stringify(escaped)};");
    expect(check.indexOf("form.action = ${JSON.stringify(escaped)};")).toBe(check.lastIndexOf("form.action = ${JSON.stringify(escaped)};"));
    expect(check.slice(check.indexOf("form.action = ${JSON.stringify(escaped)};")).indexOf("requestSubmit()")).toBe(-1);
  });

  it("passes only when the page stayed for both, the handler prevented the one it sees, nothing reached the server or the opener, and no sign-out was asked", () => {
    expect(check).toContain("prevented === true");
    expect(check).toContain("stayed(afterHandled)");
    expect(check).toContain("stayed(afterEscaped)");
    expect(check).toContain("added.length === 0");
    expect(check).toContain("seen.length === requests");
    expect(check).toContain("!restarted");
  });
});

describe("nothing dragged out of the window (release: dragOut, RV-G2-C2)", () => {
  const passing = { image: "none", link: "none", cancelled: { image: true, link: true, text: true } };

  it("passes when images and links are not draggable and every dragstart came back cancelled", () => {
    expect(dragOutProblems(passing)).toEqual([]);
  });

  it("fails when an image or a link can be dragged, naming its -webkit-user-drag, or the engine gave none", () => {
    expect(dragOutProblems({ ...passing, image: "auto" })).toEqual(['an image\'s -webkit-user-drag was "auto", not "none"']);
    expect(dragOutProblems({ ...passing, link: "element" })).toEqual(['a link\'s -webkit-user-drag was "element", not "none"']);
    expect(dragOutProblems({ ...passing, image: null, link: undefined })).toEqual(['an image\'s -webkit-user-drag was not given, not "none"', 'a link\'s -webkit-user-drag was not given, not "none"']);
  });

  it("fails for each dragstart not cancelled, and when the cancellations were not read", () => {
    expect(dragOutProblems({ ...passing, cancelled: { image: false, link: true, text: true } })).toEqual(["a dragstart on an image (its own handler stopping it) was not cancelled"]);
    expect(dragOutProblems({ ...passing, cancelled: { image: true, link: "yes", text: true } })).toEqual(["a dragstart on a link was not cancelled"]);
    expect(dragOutProblems({ ...passing, cancelled: { image: true, link: true } })).toEqual(["a dragstart on a selection's paragraph was not cancelled"]);
    expect(dragOutProblems({ image: "none", link: "none" })).toEqual([
      "a dragstart on an image (its own handler stopping it) was not cancelled",
      "a dragstart on a link was not cancelled",
      "a dragstart on a selection's paragraph was not cancelled",
    ]);
  });

  it("fails when the probe gave nothing", () => {
    for (const seen of [null, undefined, "none", 7]) expect(dragOutProblems(seen)).toEqual(["the page's probe gave nothing"]);
  });

  // The probe's own run in a DOM, against drag-out.ts's listener and without it, is drag-out.test.ts's (jsdom).

  it("runs in release mode after the clipboard check: the probe in the page, its verdict recorded under the check's name", () => {
    expect(CHECKS.dragOut).toMatchObject({ mode: "release", hooks: false });
    expect(CHECK.dragOut).toMatch(/\(RV-G2-C2\)$/);
    for (const name of ["DRAG_OUT_PROBE", "dragOutProblems"]) expect(nativeCheck).toMatch(new RegExp(`^import \\{[^}]*\\b${name}\\b[^}]*\\} from "\\./native-check-modes\\.mjs";$`, "m"));
    const start = nativeCheck.indexOf('if (runs("dragOut")) {');
    expect(start).toBeGreaterThan(nativeCheck.indexOf('if (runs("clipboard")) {'));
    expect(nativeCheck.indexOf('if (runs("dragOut")) {', start + 1)).toBe(-1);
    const block = nativeCheck.slice(start, nativeCheck.indexOf("\n  }\n", start));
    for (const step of ["await inPage(DRAG_OUT_PROBE)", "dragOutProblems(probe.value)", "record(dragOutName, problems.length === 0", "failUndecided([dragOutName], error)"]) expect(block).toContain(step);
  });
});

describe("the connection state as a process gives it before any pull (CHECK.connectionState; client.md 3.8)", () => {
  const now = 1_796_083_200_000;
  const value = {
    version: 3,
    generation: 0,
    lastAppliedMs: null,
    ageMs: null,
    locked: true,
    why: "never",
    graceMs: 600_000,
    visible: true,
    wake: { seq: 1, kind: "shown" },
    pageLoads: 1,
    recentLoads: 0,
    bootMs: now - 3_600_000,
  };
  const seen = { value, since: value, sinceTookMs: 12, forged: { ok: false, kind: "notRelayed", error: "m" }, now };

  it("passes: locked as never, the grace, in sight, a page load, the boot time before now; since at once; a forged stamp refused", () => {
    expect(connectionStateProblems(seen)).toEqual([]);
    expect(connectionStateProblems({ ...seen, value: { ...value, pageLoads: 4, recentLoads: 3, generation: 2 } })).toEqual([]);
  });

  it("names each thing that is wrong", () => {
    const failing: Array<Record<string, unknown>> = [
      { value: null },
      { value: { ...value, version: 0 } },
      { value: { ...value, locked: false, why: "none" } },
      { value: { ...value, why: "grace" } },
      { value: { ...value, lastAppliedMs: now, ageMs: 0 } },
      { value: { ...value, graceMs: 60_000 } },
      { value: { ...value, visible: false } },
      { value: { ...value, pageLoads: 0 } },
      { value: { ...value, bootMs: 0 } },
      { value: { ...value, bootMs: now + 1 } },
      { since: null },
      { since: { ...value, version: 2 } },
      { sinceTookMs: 30_000 },
      { forged: { ok: true, value } },
      { forged: { ok: false, kind: "refused", error: "m" } },
    ];
    for (const given of failing) expect(connectionStateProblems({ ...seen, ...given }), JSON.stringify(given)).not.toEqual([]);
    expect(connectionStateProblems({ ...seen, value: { ...value, visible: false } })).toEqual(["the shown window is not in sight"]);
    expect(connectionStateProblems({ ...seen, forged: { ok: true, value } })).toEqual(["a stamp the relay never gave was taken"]);
  });
});

describe("the connection state after one step of the native check's clock (CHECK.connectionAdvance; kickoff answer 5.3)", () => {
  const before = {
    version: 9,
    generation: 0,
    lastAppliedMs: null,
    ageMs: null,
    locked: true,
    why: "never",
    graceMs: 600_000,
    visible: true,
    wake: { seq: 1, kind: "shown" },
    pageLoads: 16,
    recentLoads: 15,
    bootMs: 1,
  };
  const after = { ...before, recentLoads: 0 };
  const step = { ok: true as const, step: 1, total: CLOCK_STEP_MS, ackMs: 140 };

  it("steps the memory breaker's whole window: every page load ages out of it", () => {
    // src-tauri/src/connection.rs: RECENT_LOADS_WINDOW, 600 s.
    const connection = readFileSync(join(desktop, "src-tauri", "src", "connection.rs"), "utf8");
    const seconds = Number(/pub const RECENT_LOADS_WINDOW: Duration = Duration::from_secs\((\d+)\);/.exec(connection)?.[1]);
    expect(CLOCK_STEP_MS).toBe(seconds * 1_000);
  });

  it("passes: the step acknowledged, no page load recent after it, and the rest as it was", () => {
    expect(connectionAdvanceProblems({ before, after, step })).toEqual([]);
    // The test shell has its first load alone, which is never recent: nothing to age, and still a pass.
    expect(connectionAdvanceProblems({ before: { ...before, pageLoads: 1, recentLoads: 0 }, after: { ...after, pageLoads: 1 }, step })).toEqual([]);
  });

  it("names each thing that is wrong", () => {
    expect(connectionAdvanceProblems({ before, after, step: { ok: false, why: "no acknowledgement of step 1 in 10 s" } })).toEqual(["the shell did not take the step: no acknowledgement of step 1 in 10 s"]);
    expect(connectionAdvanceProblems({ before, after: null, step })).toEqual(["connection_state did not answer after the step"]);
    expect(connectionAdvanceProblems({ before: null, after, step })).toEqual(["connection_state did not answer before the step"]);
    expect(connectionAdvanceProblems({ before, after: { ...after, recentLoads: 15 }, step })).toEqual(["15 page load(s) still recent after a step of 10 minutes, not 0: the shell's clocks did not move"]);
    expect(connectionAdvanceProblems({ before, after: { ...after, pageLoads: 17 }, step })).toEqual(["the page loads went from 16 to 17 with the step"]);
    expect(connectionAdvanceProblems({ before, after: { ...after, version: 10 }, step })).toEqual(["the version moved with the step: time alone is no change"]);
    expect(connectionAdvanceProblems({ before, after: { ...after, generation: 1 }, step })).toEqual(["the session's generation changed with the step"]);
    expect(connectionAdvanceProblems({ before, after: { ...after, locked: false, why: "none" }, step })).toEqual(["not locked as none after the step, not as never: a step applies no pull"]);
    expect(connectionAdvanceProblems({ before, after: { ...after, lastAppliedMs: 5, ageMs: 600_000 }, step })).toEqual(["an applied pull after the step, with none made"]);
  });
});
