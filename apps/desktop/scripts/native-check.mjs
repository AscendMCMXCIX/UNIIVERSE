/*
  Checks the desktop shell from inside its own web view, through WebDriver (tauri-driver):

  - the page runs from the app's own origin, under the content security policy of tauri.conf.json:
    no request to another host or straight to the server, no eval, no inline or remote script, no frames;
  - the commands capabilities/main.json grants answer, and every other native command is refused;
  - server calls go through the native side only: signed out nothing is sent, other methods and
    paths are refused, redirects are not followed, a 401 forgets the session;
  - the session token never reaches the web view: not in a command's answer, not in its storage;
  - the commands travel by Tauri's custom protocol, which the page's policy must let through on each
    platform, not by the postMessage fallback Tauri switches to for good when that request fails.

  It answers as the build's server (UNIIVERSE_SERVER_ORIGIN, by default http://127.0.0.1:3000) with
  a synthetic sign-in service of its own: a made-up user and token, no real account or data.

  Needs a release build (pnpm exec tauri build --no-bundle), tauri-driver (cargo install
  tauri-driver --locked) and the platform's WebDriver:
  - Linux: WebKitWebDriver (webkit2gtk-driver), under a display and in a session keyring, as a
    desktop login gives one (without it, each thread's first use of the kernel keyring fails):
      xvfb-run -a dbus-run-session -- keyctl session - node scripts/native-check.mjs
  - Windows: msedgedriver of the same version as the WebView2 runtime the app runs on (with another
    version the session can hang as it starts), which tauri-driver is given; Credential Manager is
    the real one, and WebView2's origin-private file system holds the app's disk store:
      node scripts/native-check.mjs --native-driver C:\path\to\msedgedriver.exe

  A check this platform cannot run is skipped with its reason printed, and counted apart from the
  passes. A skip never fails the run; a check the platform can run is never skipped. With
  GITHUB_STEP_SUMMARY set (GitHub Actions), the results are also written to the job's summary.

  When tauri-driver cannot start the app on Windows, the check says why it could not, as far as the
  machine shows it: the app's, WebView2's and the drivers' processes with their command lines while
  the session was starting, any DevToolsActivePort file, the Edge and WebView2 policies, and (with
  --driver-log) msedgedriver's own log of the launch. It then starts the app itself, its WebView2
  told to serve DevTools on a port as msedgedriver's launch would, and attaches a session to it
  through tauri-driver (msedgedriver's attach mode): the launch stays a failed check, and the other
  checks still run in the same build.

  Usage: node scripts/native-check.mjs [--app <binary>] [--server <origin>] [--native-driver <path>] [--driver-log <file>] [--screenshot <file.png>]
*/
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const option = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const windows = process.platform === "win32";
const platform = windows ? "Windows (WebView2)" : process.platform === "linux" ? "Linux (WebKitGTK)" : process.platform;
const app = option("app", join(root, "src-tauri", "target", "release", windows ? "uniiverse.exe" : "uniiverse"));
const serverOrigin = new URL(option("server", "http://127.0.0.1:3000"));
const nativeDriver = option("native-driver", null);
const driverLog = option("driver-log", null);
const screenshot = option("screenshot", null);
const driverPort = 4444;

if (!existsSync(app)) throw new Error(`no build at ${app}: run pnpm exec tauri build --no-bundle first`);
if (nativeDriver && !existsSync(nativeDriver)) throw new Error(`--native-driver: no file at ${nativeDriver}`);
if (serverOrigin.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(serverOrigin.hostname)) {
  throw new Error("--server must be a loopback http origin (the check answers as the server itself)");
}

/** Each check's outcome: pass, fail, or skip (this platform cannot run it, with the reason printed). */
const results = [];
function record(name, pass, detail = "") {
  results.push({ name, status: pass ? "pass" : "fail", detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `: ${detail}` : ""}`);
}
function skip(name, reason) {
  results.push({ name, status: "skip", detail: reason });
  console.log(`SKIP  ${name}: ${reason}`);
}
const facts = [];
const info = (text) => {
  facts.push(text);
  console.log(`info  ${text}`);
};

// ---- The synthetic server ------------------------------------------------------------------
const TOKEN = `synthetic-session-${randomUUID()}`;
const USER = { username: "check-user", password: `check-password-${randomUUID()}` };
const seen = [];
const mock = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  seen.push({ method: req.method, path: req.url, authorization: req.headers.authorization ?? null, body });
  const send = (status, value, headers = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(value === undefined ? "" : JSON.stringify(value));
  };
  const bearer = req.headers.authorization === `Bearer ${TOKEN}`;
  if (req.method === "POST" && req.url === "/api/desktop/session") {
    const { username, password } = JSON.parse(body || "{}");
    return username === USER.username && password === USER.password
      ? send(200, { token: TOKEN, user: { username: USER.username } })
      : send(401, { error: "Wrong username or password." });
  }
  if (req.method === "POST" && req.url === "/api/desktop/session/end") return send(bearer ? 200 : 401, { ok: bearer });
  if (!bearer) return send(401, { error: "Sign in again." });
  if (req.url === "/api/desktop/echo") return send(200, { ok: true, method: req.method, received: body ? JSON.parse(body) : null });
  if (req.url === "/api/desktop/expire") return send(401, { error: "Session ended." });
  if (req.url === "/api/desktop/redirect") return send(302, undefined, { location: `${serverOrigin.origin}/api/desktop/echo?followed=1` });
  return send(404, { error: "Not found." });
});
await new Promise((resolve, reject) => {
  mock.once("error", reject);
  mock.listen(Number(serverOrigin.port || 80), serverOrigin.hostname.replace(/^\[|\]$/g, ""), resolve);
});

// ---- WebDriver -----------------------------------------------------------------------------
const driverOutput = [];
// On Windows the platform's driver is msedgedriver of the WebView2 runtime's version, passed by path
// (tauri-driver otherwise takes the first msedgedriver.exe on PATH, which may be another version's).
// With --driver-log, tauri-driver starts it through a one-line wrapper that adds msedgedriver's own
// verbose log: what it launched, how it set up WebView2, and where it looked for the DevTools port.
let platformDriver = nativeDriver;
if (windows && nativeDriver && driverLog) {
  platformDriver = join(mkdtempSync(join(tmpdir(), "uniiverse-native-check-")), "msedgedriver-with-log.cmd");
  writeFileSync(platformDriver, `@"${nativeDriver}" %* --verbose "--log-path=${driverLog}"\r\n`);
}
const driverArgs = ["--port", String(driverPort), ...(platformDriver ? ["--native-driver", platformDriver] : [])];
const driver = spawn(process.env.TAURI_DRIVER ?? "tauri-driver", driverArgs, { stdio: ["ignore", "pipe", "pipe"] });
driver.stdout.on("data", (d) => driverOutput.push(String(d)));
driver.stderr.on("data", (d) => driverOutput.push(String(d)));
/** Ends tauri-driver, and on Windows the native driver and app it started (no signals there: the whole process tree). */
function stopDriver() {
  if (windows && driver.pid) spawnSync("taskkill", ["/pid", String(driver.pid), "/T", "/F"], { stdio: "ignore" });
  else driver.kill();
}
const base = `http://127.0.0.1:${driverPort}`;
/** A WebDriver call. Each has a deadline, so a driver that hangs (as msedgedriver can at a version mismatch) stops the check with a reason. */
async function wd(method, path, body, ms = 90_000) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(ms),
  }).catch((error) => {
    throw new Error(`WebDriver ${method} ${path}: ${error?.name === "TimeoutError" ? `no answer in ${ms / 1000} s` : String(error?.message ?? error)}`);
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`WebDriver ${method} ${path}: ${response.status} ${JSON.stringify(json.value ?? json).slice(0, 400)}`);
  return json.value;
}
const until = async (what, test, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const value = await test();
      if (value) return value;
    } catch {
      /* not yet */
    }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 250));
  }
};

// ---- Windows: why a session did not start ---------------------------------------------------
/**
 * The machine as it stands: the app's, WebView2's and the drivers' processes with their command lines,
 * any DevToolsActivePort file WebView2 wrote, and the Edge and WebView2 policies. Runner paths and
 * settings only.
 */
function windowsSnapshot(label) {
  const script = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$names = @('uniiverse.exe', 'msedgewebview2.exe', 'msedgedriver.exe', 'tauri-driver.exe')
$processes = @(Get-CimInstance Win32_Process | Where-Object { $names -contains $_.Name })
if ($processes.Count -eq 0) { 'no process named ' + ($names -join ', ') }
foreach ($p in $processes) {
  $line = [string]$p.CommandLine
  if ($line.Length -gt 900) { $line = $line.Substring(0, 900) + ' ...' }
  'process {0} {1} (parent {2}): {3}' -f $p.Name, $p.ProcessId, $p.ParentProcessId, $line
}
$roots = @($env:TEMP, (Join-Path $env:LOCALAPPDATA 'app.uniiverse.desktop')) | Where-Object { $_ -and (Test-Path $_) }
$files = @(Get-ChildItem -Path $roots -Recurse -Depth 4 -Filter 'DevToolsActivePort' -File -Force)
if ($files.Count -eq 0) { 'no DevToolsActivePort file under ' + ($roots -join ', ') }
foreach ($f in $files) { 'DevToolsActivePort {0}: {1}' -f $f.FullName, ((Get-Content -LiteralPath $f.FullName -TotalCount 1) -join '') }
foreach ($root in 'HKLM:\SOFTWARE\Policies\Microsoft\Edge', 'HKCU:\SOFTWARE\Policies\Microsoft\Edge') {
  if (-not (Test-Path $root)) { "no policy key $root"; continue }
  foreach ($key in @(Get-Item -Path $root) + @(Get-ChildItem -Path $root -Recurse)) {
    $values = @($key.GetValueNames() | ForEach-Object { '{0}={1}' -f $_, $key.GetValue($_) })
    'policy {0}: {1}' -f $key.Name, ($(if ($values.Count) { $values -join '; ' } else { '(no values)' }))
  }
}
`;
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], {
    encoding: "utf8",
    timeout: 30_000,
    windowsHide: true,
  });
  const text = [result.stdout, result.stderr, result.error ? `(${result.error.message})` : ""].filter(Boolean).join("\n").trim();
  return `${label}:\n${text.split(/\r?\n/).map((line) => `  ${line}`).join("\n")}`;
}

/** msedgedriver's own account of the launch (--driver-log): the lines about it, not its DevTools traffic. */
function printDriverLog() {
  if (!driverLog || !existsSync(driverLog)) return;
  const lines = readFileSync(driverLog, "utf8").split(/\r?\n/);
  const about = /launch|DevToolsActivePort|WEBVIEW2|webview|binary|user.?data|remote.?debugging|error|severe|warning|starting|timed? ?out|session not created|exited|crash/i;
  const picked = lines.filter((line) => about.test(line)).slice(0, 80).map((line) => `  ${line.slice(0, 500)}`);
  console.log(`msedgedriver's log, ${lines.length} lines; those about the launch:\n${picked.join("\n")}`);
}

/**
 * msedgedriver's log cut to its first 512 KB once the check is over, so a failed run's artifact stays
 * small: the launch comes first, then the DevTools traffic of the checks, screenshots included.
 */
function capDriverLog() {
  if (!driverLog || !existsSync(driverLog)) return;
  const limit = 512 * 1024;
  try {
    const size = statSync(driverLog).size;
    if (size <= limit) return;
    const head = readFileSync(driverLog).subarray(0, limit);
    writeFileSync(driverLog, Buffer.concat([head, Buffer.from(`\n[the native check kept the first ${limit} of ${size} bytes]\n`)]));
    console.log(`msedgedriver's log: the first ${limit} of ${size} bytes kept`);
  } catch (error) {
    console.log(`msedgedriver's log left as it was: ${error.message}`);
  }
}

let appAlone = null;
/**
 * Windows only, once tauri-driver could not start the app: the app started by the check itself, its
 * WebView2 told to serve DevTools on a port and to use a fresh data folder (what msedgedriver's
 * launch sets up), then a session attached to it through tauri-driver. Shows whether this build's
 * WebView2 serves DevTools at all, and lets the other checks run in the same build either way.
 */
async function attachToAppAlone() {
  const port = 4446;
  const output = [];
  let exited = null;
  appAlone = spawn(app, [], {
    env: {
      ...process.env,
      WEBVIEW2_USER_DATA_FOLDER: mkdtempSync(join(tmpdir(), "uniiverse-native-check-webview2-")),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  appAlone.stdout.on("data", (d) => output.push(String(d)));
  appAlone.stderr.on("data", (d) => output.push(String(d)));
  appAlone.on("exit", (code, signal) => (exited = `exited (${code ?? signal})`));
  appAlone.on("error", (error) => (exited = `did not start (${error.message})`));
  let version = null;
  for (const end = Date.now() + 30_000; Date.now() < end && exited === null && version === null; ) {
    version = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2_000) })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    if (version === null) await new Promise((r) => setTimeout(r, 500));
  }
  const targets = version
    ? await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5_000) })
        .then((response) => response.json())
        .catch(() => [])
    : [];
  console.log(windowsSnapshot("with the app started by the check itself"));
  info(
    `the app started by the check itself: ${exited ?? "running"}; its WebView2 ${version ? `serves DevTools on port ${port} (${version.Browser ?? "?"})` : `served no DevTools on port ${port} within 30 s`}; targets: ${targets.map((t) => `${t.type} ${t.url}`).join(", ") || "none"}`,
  );
  const said = output.join("").trim();
  if (said) info(`the app's own output: ${said.slice(-800)}`);
  if (!version) throw new Error("the app's WebView2 serves no DevTools endpoint, so no WebDriver session can attach to it either");
  const attached = await wd("POST", "/session", { capabilities: { alwaysMatch: { browserName: "webview2", "ms:edgeOptions": { debuggerAddress: `127.0.0.1:${port}` } } } }, 90_000);
  info("the checks below run in the app started by the check itself, attached to through tauri-driver (msedgedriver's attach mode)");
  return attached;
}
function stopAppAlone() {
  if (appAlone?.pid) spawnSync("taskkill", ["/pid", String(appAlone.pid), "/T", "/F"], { stdio: "ignore" });
}

let session = null;
let exitCode = 1;
let stopped = null;
try {
  await until("tauri-driver", async () => (await fetch(`${base}/status`)).ok);
  // tauri-driver starts the app and the platform's driver opens a session in its web view. On Windows
  // the machine is looked at twice while that runs, so a session that does not start can be explained.
  const launch = "tauri-driver starts the app and opens a WebDriver session in its web view";
  const snapshots = [];
  const looks = windows ? [20, 50].map((s) => setTimeout(() => snapshots.push(windowsSnapshot(`${s} s into the session's start`)), s * 1000)) : [];
  let started;
  try {
    started = await wd("POST", "/session", { capabilities: { alwaysMatch: { "tauri:options": { application: app } } } }, 180_000);
    record(launch, true, `${app.split(/[\\/]/).pop()} started by tauri-driver`);
  } catch (error) {
    const reason = `${error.message}${windows ? " (msedgedriver must be the WebView2 runtime's version: --native-driver)" : ""}`;
    record(launch, false, reason);
    if (!windows) throw new Error(reason);
    for (const snapshot of snapshots) console.log(snapshot);
    printDriverLog();
    started = await attachToAppAlone();
  } finally {
    looks.forEach(clearTimeout);
  }
  session = started.sessionId;
  // The engine the session drives (on Windows, the WebView2 runtime the app runs on) and, where the
  // driver says, its own version: the two must be the same on Windows.
  const capabilities = started.capabilities ?? {};
  const driverVersion = capabilities.msedge?.msedgedriverVersion?.split(" ")[0] ?? null;
  info(`WebDriver session: ${capabilities.browserName ?? "?"} ${capabilities.browserVersion ?? "?"}${driverVersion ? `, driven by msedgedriver ${driverVersion}` : ""}`);
  await wd("POST", `/session/${session}/timeouts`, { script: 30000 });

  // Runs an async function body in the page; returns { ok, value } or { ok: false, error }.
  const inPage = (body) =>
    wd("POST", `/session/${session}/execute/async`, {
      script: `const done = arguments[arguments.length - 1];
        Promise.resolve().then(async () => { ${body} }).then(
          (value) => done({ ok: true, value: value === undefined ? null : value }),
          (error) => done({ ok: false, kind: error && typeof error === "object" && typeof error.kind === "string" ? error.kind : null, error: typeof error === "string" ? error : String(error && error.message ? error.message : error) }));`,
      args: [],
    });
  const invoke = (command, args = {}) => inPage(`return await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)});`);
  const status = async () => (await invoke("session_status")).value;
  const settle = () => inPage("await new Promise((r) => setTimeout(r, 400));");

  await until("the page", async () => (await inPage("return document.readyState === 'complete' && typeof window.__TAURI_INTERNALS__ === 'object';")).value, 30_000);
  const page = (await inPage(`return { origin: location.origin, secure: window.isSecureContext, opfs: typeof navigator.storage?.getDirectory === "function", agent: navigator.userAgent };`)).value;
  info(`origin ${page.origin}; secure context ${page.secure}; OPFS ${page.opfs ? "available" : "not available"}`);
  info(`web view ${page.agent}`);

  // ---- The page and its security policy ----
  record("the page runs from the app's own origin", ["tauri://localhost", "https://tauri.localhost", "http://tauri.localhost"].includes(page.origin), page.origin);
  const policy = (await inPage(`const r = await fetch(location.href); return r.headers.get("content-security-policy") ?? document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content ?? "";`)).value ?? "";
  const directives = Object.fromEntries(policy.split(";").map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([name, ...sources]) => [name, sources]));
  const scriptSources = directives["script-src"] ?? [];
  record(
    "the page is served with the build's content security policy",
    (directives["connect-src"] ?? []).every((s) => ["'self'", "ipc:", "http://ipc.localhost"].includes(s)) &&
      scriptSources.length > 0 &&
      scriptSources.every((s) => ["'self'", "'wasm-unsafe-eval'"].includes(s) || /^'(sha256|sha384|sha512|nonce)-/.test(s)) &&
      (directives["object-src"] ?? []).join(" ") === "'none'" &&
      (directives["frame-src"] ?? []).join(" ") === "'none'",
    `script-src ${scriptSources.filter((s) => !s.startsWith("'sha")).join(" ")} and ${scriptSources.filter((s) => s.startsWith("'sha")).length} hashes of the app's own scripts; connect-src ${(directives["connect-src"] ?? []).join(" ")}`,
  );
  await inPage(`window.__check = { violations: [] };
    document.addEventListener("securitypolicyviolation", (e) => window.__check.violations.push({ directive: e.effectiveDirective || e.violatedDirective, blocked: String(e.blockedURI) }));`);
  const violations = async () => (await inPage("return window.__check.violations.splice(0);")).value ?? [];

  // ---- Tauri's IPC transport ----
  // Tauri's IPC script posts each command to its custom protocol: ipc://localhost/<command> on Linux,
  // https://ipc.localhost/<command> on Windows (the main window uses the https scheme). If that request
  // fails (refused by the page's policy, or a blocked scheme), Tauri warns once and sends every later
  // command by postMessage for the rest of the page's life: the commands still answer, so no other
  // check would show it. This is the page's first command, watched from inside the page: the request
  // to the custom protocol and its outcome, Tauri's warning, and any policy refusal. Then a request
  // of the page's own to the same origin (without Tauri's invoke key, so Tauri refuses it with a 500
  // and runs nothing) shows whether the policy lets the origin through even if the app's own first
  // command had already switched to the fallback before the check began.
  const transport = (
    await inPage(`const requests = [];
      const warnings = [];
      const fetchBefore = window.fetch;
      const warnBefore = console.warn;
      window.fetch = function (input, init) {
        const url = typeof input === "string" ? input : input && typeof input.url === "string" ? input.url : String(input);
        const answer = fetchBefore.apply(window, arguments);
        if (/^(ipc:|https?:\\/\\/ipc\\.localhost\\/)/.test(url)) {
          const request = { url, outcome: "pending" };
          requests.push(request);
          answer.then(
            (response) => { request.outcome = "answered"; request.status = response.status; request.tauri = response.headers.get("Tauri-Response"); },
            (error) => { request.outcome = "failed"; request.error = String(error && error.message ? error.message : error); });
        }
        return answer;
      };
      console.warn = function (...args) {
        warnings.push(args.map((a) => String(a && a.message ? a.message : a)).join(" "));
        return warnBefore.apply(console, args);
      };
      let outcome;
      try {
        outcome = { answered: true, value: await window.__TAURI_INTERNALS__.invoke("session_status", {}) };
      } catch (error) {
        outcome = { answered: false, error: String(error && error.message ? error.message : error) };
      } finally {
        window.fetch = fetchBefore;
        console.warn = warnBefore;
      }
      const probeUrl = window.__TAURI_INTERNALS__.convertFileSrc("native_check_probe", "ipc");
      const probe = await fetchBefore.call(window, probeUrl, { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } }).then(
        (response) => ({ url: probeUrl, outcome: "answered", status: response.status }),
        (error) => ({ url: probeUrl, outcome: "failed", error: String(error && error.message ? error.message : error) }));
      return { ...outcome, requests, warnings, probe };`)
  ).value;
  await settle();
  const ipcRefusals = (await violations()).filter((v) => /ipc/i.test(v.blocked));
  const ipcRequests = transport.requests.filter((r) => /\/session_status$/.test(r.url));
  const fellBack = transport.warnings.some((w) => w.includes("IPC custom protocol failed"));
  record(
    "native commands travel by Tauri's custom protocol, not its postMessage fallback",
    transport.answered && ipcRequests.length === 1 && ipcRequests[0].outcome === "answered" && ipcRequests[0].tauri === "ok" && !fellBack && ipcRefusals.length === 0 && transport.probe.outcome === "answered",
    [
      ipcRequests.length
        ? ipcRequests.map((r) => `${r.url.replace(/\/session_status$/, "")} ${r.outcome}${r.status ? ` (${r.status}, ${r.tauri ?? "no Tauri-Response"})` : ""}${r.error ? ` (${r.error})` : ""}`).join(", ")
        : "no custom-protocol request (the fallback was already in use)",
      transport.answered ? "the command answered" : `the command failed: ${transport.error}`,
      fellBack ? "Tauri warned that the custom protocol failed and switched to postMessage" : "no fallback warning",
      ipcRefusals.length ? `policy refusals: ${ipcRefusals.map((v) => `${v.directive} ${v.blocked}`).join(", ")}` : "no policy refusal",
      `the page's own request to ${transport.probe.url.replace(/\/native_check_probe$/, "")} ${transport.probe.outcome}${transport.probe.status ? ` (${transport.probe.status})` : ""}${transport.probe.error ? ` (${transport.probe.error})` : ""}`,
    ].join("; "),
  );

  const before = seen.length;
  const direct = await inPage(`try { await fetch(${JSON.stringify(`${serverOrigin.origin}/api/desktop/echo`)}); return "sent"; } catch (e) { return "refused"; }`);
  const other = await inPage(`try { await fetch("https://example.com/"); return "sent"; } catch (e) { return "refused"; }`);
  await settle();
  const connect = await violations();
  record(
    "the web view cannot reach the server or another host itself",
    direct.value === "refused" && other.value === "refused" && seen.length === before && connect.filter((v) => v.directive.startsWith("connect-src")).length >= 2,
    `server ${direct.value}, other host ${other.value}, connect-src violations ${connect.filter((v) => v.directive.startsWith("connect-src")).length}, requests the server saw ${seen.length - before}`,
  );
  const evaluated = await inPage(`try { eval("1 + 1"); return "ran"; } catch (e) { return e.name; }`);
  const constructed = await inPage(`try { new Function("return 1")(); return "ran"; } catch (e) { return e.name; }`);
  record("the page cannot evaluate strings as code", evaluated.value === "EvalError" && constructed.value === "EvalError", `eval ${evaluated.value}, Function ${constructed.value}`);
  await inPage(`const inline = document.createElement("script"); inline.textContent = "window.__inlineRan = true"; document.head.append(inline);
    const remote = document.createElement("script"); remote.src = "https://example.com/x.js"; document.head.append(remote);
    const frame = document.createElement("iframe"); frame.src = "https://example.com/"; document.body.append(frame);
    const image = document.createElement("img"); image.setAttribute("onerror", "window.__handlerRan = true"); image.src = "data:image/png;base64,AAAA"; document.body.append(image);`);
  await settle();
  const injected = await violations();
  const ran = (await inPage(`const ran = { inline: window.__inlineRan === true, handler: window.__handlerRan === true }; document.querySelectorAll("iframe, img[onerror]").forEach((e) => e.remove()); return ran;`)).value;
  const kinds = new Set(injected.map((v) => v.directive.replace(/-(elem|attr)$/, "")));
  record(
    "injected inline scripts, handlers, remote scripts and frames are refused",
    !ran.inline && !ran.handler && kinds.has("script-src") && kinds.has("frame-src"),
    `inline ran ${ran.inline}, handler ran ${ran.handler}, violations ${[...new Set(injected.map((v) => v.directive))].join(", ")}`,
  );

  // ---- Native commands ----
  const first = await invoke("session_status");
  record(
    "a granted command answers (session_status)",
    first.ok && first.value.signedIn === false && first.value.server === serverOrigin.origin && first.value.updates === false,
    first.ok ? JSON.stringify(first.value) : first.error,
  );
  const refusedCommands = [
    ["plugin:window|set_title", { label: "main", value: "changed" }],
    ["plugin:webview|set_webview_zoom", { label: "main", value: 2 }],
    ["plugin:path|resolve_directory", { directory: 1 }],
    ["plugin:app|version", {}],
    ["plugin:event|emit", { event: "x", payload: null }],
    ["plugin:updater|check", {}],
    ["plugin:fs|read_text_file", { path: windows ? "C:\\Windows\\win.ini" : "/etc/hostname" }],
    ["plugin:shell|open", { path: "https://example.com/" }],
    ["plugin:http|fetch", { clientConfig: { method: "GET", url: "https://example.com/" } }],
    ["no_such_command", {}],
  ];
  const answered = [];
  for (const [command, args] of refusedCommands) {
    const result = await invoke(command, args);
    if (result.ok) answered.push(command);
  }
  record("every command the capability does not grant is refused", answered.length === 0, answered.length ? `answered: ${answered.join(", ")}` : `${refusedCommands.length} refused`);
  const update = await invoke("update_check");
  record("the update check fails cleanly in a build without an update key", !update.ok && update.kind === "update" && typeof update.error === "string", update.ok ? "answered" : `${update.kind}: ${update.error}`);

  // ---- Server calls through the native side ----
  const quiet = seen.length;
  const signedOut = await invoke("server_request", { method: "GET", path: "/api/desktop/echo" });
  const method = await invoke("server_request", { method: "DELETE", path: "/api/desktop/echo" });
  const outside = await invoke("server_request", { method: "GET", path: "/api/auth/session" });
  const elsewhere = await invoke("server_request", { method: "GET", path: "https://example.com/api/desktop/echo" });
  const climbing = await invoke("server_request", { method: "GET", path: "/api/desktop/../auth/session" });
  // Native errors reach the page as { kind, message } (src-tauri/src/error.rs): the kind for code, the message for people.
  record(
    "refused server calls send nothing, and say why by kind",
    signedOut.kind === "signedOut" && signedOut.error === "not signed in" &&
      method.kind === "method" && /^method not allowed/.test(method.error ?? "") &&
      [outside, elsewhere, climbing].every((r) => r.kind === "path" && /^not a desktop endpoint/.test(r.error ?? "")) &&
      seen.length === quiet,
    `signed out: ${signedOut.kind}; DELETE: ${method.kind}; outside: ${outside.kind}; other host: ${elsewhere.kind}; "..": ${climbing.kind}; requests the server saw ${seen.length - quiet}`,
  );

  const wrong = await invoke("sign_in", { username: USER.username, password: "not-the-password" });
  record("a refused sign-in stores nothing", wrong.ok && wrong.value.status === 401 && (await status()).signedIn === false, wrong.ok ? `status ${wrong.value.status}` : wrong.error);

  const signIn = await invoke("sign_in", USER);
  const afterSignIn = await status();
  const stored = (await inPage("return JSON.stringify({ cookie: document.cookie, local: { ...localStorage }, session: { ...sessionStorage } });")).value ?? "";
  record(
    "sign-in keeps the token on the native side",
    signIn.ok && signIn.value.status === 200 && signIn.value.body?.user?.username === USER.username && !JSON.stringify(signIn).includes(TOKEN) && !stored.includes(TOKEN) && afterSignIn.signedIn === true,
    signIn.ok ? `status ${signIn.value.status}; answer fields ${Object.keys(signIn.value.body ?? {}).join(", ")}; signed in ${afterSignIn.signedIn}` : signIn.error,
  );

  const mark = seen.length;
  const get = await invoke("server_request", { method: "GET", path: "/api/desktop/echo" });
  const post = await invoke("server_request", { method: "POST", path: "/api/desktop/echo", body: { probe: 1 } });
  const calls = seen.slice(mark);
  record(
    "server calls carry the session as a bearer header, and only the answer returns",
    get.ok && get.value.status === 200 && post.ok && post.value.body?.received?.probe === 1 && calls.length === 2 && calls.every((c) => c.authorization === `Bearer ${TOKEN}`) && !JSON.stringify([get, post]).includes(TOKEN),
    `GET ${get.value?.status ?? get.error}, POST ${post.value?.status ?? post.error}, bearer on ${calls.filter((c) => c.authorization === `Bearer ${TOKEN}`).length} of ${calls.length}`,
  );

  const hop = seen.length;
  const redirect = await invoke("server_request", { method: "GET", path: "/api/desktop/redirect" });
  record("a redirect is not followed", redirect.ok && redirect.value.status === 302 && seen.length - hop === 1, `status ${redirect.value?.status ?? redirect.error}, requests ${seen.length - hop}`);

  const expired = await invoke("server_request", { method: "GET", path: "/api/desktop/expire" });
  record("a 401 forgets the session", expired.ok && expired.value.status === 401 && (await status()).signedIn === false, `status ${expired.value?.status ?? expired.error}`);

  await invoke("sign_in", USER);
  const end = seen.length;
  const signOut = await invoke("sign_out");
  const ended = seen.slice(end);
  record(
    "sign-out ends the session on the server and forgets it",
    signOut.ok && ended.some((c) => c.path === "/api/desktop/session/end" && c.authorization === `Bearer ${TOKEN}`) && (await status()).signedIn === false,
    signOut.ok ? `server told: ${ended.length === 1}` : signOut.error,
  );
  record("the server never received the token from anywhere but the native side", seen.every((c) => !c.body.includes(TOKEN)), `${seen.length} requests`);

  // ---- The app itself in the shell ----
  // Its disk store is the origin-private file system. WebView2 has one, so on Windows the app must
  // start on it; WebKitGTK has none, so on Linux that check is skipped and the app runs on its
  // in-memory store below.
  const diskStore = "the app starts on its disk store at launch";
  if (page.opfs) {
    const launched = await until(
      "the app's start",
      async () =>
        (
          await inPage(`const text = document.body.innerText.trim().slice(0, 160);
            return window.__desktopBoot || text.startsWith("UNIIVERSE could not start") ? { boot: window.__desktopBoot ?? null, text } : null;`)
        ).value,
      60_000,
    ).catch(() => null);
    record(diskStore, Boolean(launched?.boot), launched?.boot ? `database ready at ${Math.round(launched.boot.opened)} ms` : (launched?.text ?? "neither started nor failed within 60 s"));
  } else if (windows) {
    record(diskStore, false, "this WebView2 offers no origin-private file system, which the app's disk store needs");
  } else {
    const text = (await inPage("return document.body.innerText.trim().slice(0, 160);")).value;
    skip(diskStore, `this web view has no origin-private file system (WebKitGTK has none), so the app could not start on its disk store ("${text}"); it runs on its in-memory store below`);
  }
  await wd("POST", `/session/${session}/url`, { url: `${page.origin}/team?as=member${page.opfs ? "" : "&store=memory"}` });
  const shown = await until(
    "the Team Hub page",
    async () =>
      (
        await inPage(`const heading = document.querySelector("h1");
          return window.__desktopBoot && heading?.textContent.trim() === "Team Hub" ? { boot: window.__desktopBoot, links: document.querySelectorAll("nav a[href]").length } : null;`)
      ).value,
    60000,
  ).catch(() => null);
  const instead = shown ? null : (await inPage(`return { heading: document.querySelector("h1")?.textContent.trim() ?? null, text: document.body.innerText.trim().slice(0, 160) };`).catch(() => null))?.value;
  record(
    "the app's pages render in the shell (the member's Team Hub, with the app's navigation)",
    shown !== null && shown.links > 0,
    shown
      ? `${shown.links} navigation links; database ready at ${Math.round(shown.boot.opened)} ms, first page prepared at ${Math.round(shown.boot.prepared)} ms`
      : `no Team Hub page within 60 s (heading ${JSON.stringify(instead?.heading ?? null)}; text "${instead?.text ?? ""}")`,
  );
  exitCode = results.length > 0 && results.every((r) => r.status !== "fail") ? 0 : 1;
} catch (error) {
  stopped = error instanceof Error ? error.message : String(error);
  console.error(`check stopped: ${stopped}`);
  if (driverOutput.length) console.error(driverOutput.join("").slice(-2000));
} finally {
  // The window as the checks left it, failed or not (the app's own synthetic pages only).
  if (screenshot && session) {
    await wd("GET", `/session/${session}/screenshot`, undefined, 20_000)
      .then((png) => {
        writeFileSync(screenshot, Buffer.from(png, "base64"));
        info(`screenshot ${screenshot}`);
      })
      .catch((error) => info(`no screenshot: ${error.message}`));
  }
  if (session) await wd("DELETE", `/session/${session}`, undefined, 30_000).catch(() => {});
  stopDriver();
  stopAppAlone();
  capDriverLog();
  mock.close();
  const count = (status) => results.filter((r) => r.status === status).length;
  const tally = `${count("pass")} passed, ${count("fail")} failed, ${count("skip")} skipped, of ${results.length} checks${stopped ? " (the check stopped early)" : ""}: ${platform}`;
  console.log(tally);
  writeSummary(tally);
  process.exit(exitCode);
}

/** The results in the GitHub Actions job's summary, when it runs there (synthetic data only, as on the console). */
function writeSummary(tally) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  const cell = (text) => String(text).replace(/\r?\n/g, " ").replace(/\|/g, "\\|").slice(0, 400);
  const label = { pass: "pass", fail: "**FAIL**", skip: "skip" };
  const lines = [
    `### Native check: ${platform}`,
    "",
    tally,
    "",
    ...facts.map((fact) => `- ${cell(fact)}`),
    ...(stopped ? [`- **Stopped:** ${cell(stopped)}`] : []),
    "",
    "| Check | Result | Detail |",
    "|---|---|---|",
    ...results.map((r) => `| ${cell(r.name)} | ${label[r.status]} | ${cell(r.detail)} |`),
    "",
  ];
  try {
    appendFileSync(file, `${lines.join("\n")}\n`);
  } catch (error) {
    console.error(`could not write the job summary: ${error.message}`);
  }
}
