/*
  Checks the desktop shell from inside its own web view, through WebDriver (tauri-driver):

  - the page runs from the app's own origin, under the content security policy of tauri.conf.json:
    no request to another host or straight to the server, no eval, no inline or remote script, no frames;
  - the commands capabilities/main.json grants answer, and every other native command is refused;
  - server calls go through the native side only: signed out nothing is sent, other methods and
    paths are refused, redirects are not followed, a 401 forgets the session;
  - the session token never reaches the web view: not in a command's answer, not in its storage.

  It answers as the build's server (UNIIVERSE_SERVER_ORIGIN, by default http://127.0.0.1:3000) with
  a synthetic sign-in service of its own: a made-up user and token, no real account or data.

  Needs a release build (pnpm exec tauri build --no-bundle), tauri-driver (cargo install
  tauri-driver --locked) and the platform's WebDriver: WebKitWebDriver on Linux (webkit2gtk-driver),
  msedgedriver on Windows. On Linux, under a display and in a session keyring, as a desktop login
  gives one (without it, each thread's first use of the kernel keyring fails):
  xvfb-run -a dbus-run-session -- keyctl session - node scripts/native-check.mjs

  Usage: node scripts/native-check.mjs [--app <binary>] [--server <origin>] [--screenshot <file.png>]
*/
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const option = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const windows = process.platform === "win32";
const app = option("app", join(root, "src-tauri", "target", "release", windows ? "uniiverse.exe" : "uniiverse"));
const serverOrigin = new URL(option("server", "http://127.0.0.1:3000"));
const screenshot = option("screenshot", null);
const driverPort = 4444;

if (!existsSync(app)) throw new Error(`no build at ${app}: run pnpm exec tauri build --no-bundle first`);
if (serverOrigin.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(serverOrigin.hostname)) {
  throw new Error("--server must be a loopback http origin (the check answers as the server itself)");
}

const results = [];
function record(name, pass, detail = "") {
  results.push({ name, pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `: ${detail}` : ""}`);
}
const info = (text) => console.log(`info  ${text}`);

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
const driverLog = [];
const driver = spawn(process.env.TAURI_DRIVER ?? "tauri-driver", ["--port", String(driverPort)], { stdio: ["ignore", "pipe", "pipe"] });
driver.stdout.on("data", (d) => driverLog.push(String(d)));
driver.stderr.on("data", (d) => driverLog.push(String(d)));
const base = `http://127.0.0.1:${driverPort}`;
async function wd(method, path, body) {
  const response = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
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

let session = null;
let exitCode = 1;
try {
  await until("tauri-driver", async () => (await fetch(`${base}/status`)).ok);
  session = (await wd("POST", "/session", { capabilities: { alwaysMatch: { "tauri:options": { application: app } } } })).sessionId;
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

  await until("the page", async () => (await inPage("return document.readyState === 'complete' && typeof window.__TAURI_INTERNALS__ === 'object';")).value);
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
  const launched = (await inPage("return { boot: window.__desktopBoot ?? null, text: document.body.innerText.trim().slice(0, 160) };")).value;
  if (page.opfs) record("the app starts on its disk store at launch", launched.boot !== null, launched.boot ? `database ready at ${Math.round(launched.boot.opened)} ms` : launched.text);
  else info(`no OPFS in this web view, so the app could not start on its disk store (${launched.text}); it runs on its in-memory store below`);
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
  record(
    "the app's pages render in the shell (the member's Team Hub, with the app's navigation)",
    shown !== null && shown.links > 0,
    shown ? `${shown.links} navigation links; database ready at ${Math.round(shown.boot.opened)} ms, first page prepared at ${Math.round(shown.boot.prepared)} ms` : "no Team Hub page",
  );
  if (screenshot) {
    await settle();
    writeFileSync(screenshot, Buffer.from(await wd("GET", `/session/${session}/screenshot`), "base64"));
    info(`screenshot ${screenshot}`);
  }
  exitCode = results.every((r) => r.pass) ? 0 : 1;
} catch (error) {
  console.error(`check stopped: ${error instanceof Error ? error.message : String(error)}`);
  if (driverLog.length) console.error(driverLog.join("").slice(-2000));
} finally {
  if (session) await wd("DELETE", `/session/${session}`).catch(() => {});
  driver.kill();
  mock.close();
  console.log(`${results.filter((r) => r.pass).length} of ${results.length} checks passed`);
  process.exit(exitCode);
}
