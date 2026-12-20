import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { explainLoginFailure } from "@/domain/login-messages";
import { pageReads, valueImports } from "../../build/source-scan.ts";
import { loadDocument } from "../router/document";
import { PROTECTION_ADVICE } from "./device-advice";
import { NativeError, serverRequest, sessionStatus, signIn, signOut, type NativeErrorKind, type SignInReply } from "./native";
import { sessionScreen } from "./session-screens";
import { desktopLoginAction, MAX_PASSWORD_BYTES, MAX_USERNAME_BYTES, SIGN_IN_MESSAGES } from "./sign-in";

/*
  The desktop's sign-in (src/platform/sign-in.ts, PLAN-phase8 8t), against stand-ins for the shell's
  commands and the document load. The web's form (src/app/login/login-form.tsx) calls loginAction,
  which the build runs here on the device: one attempt id per submit, the shell's sign_in, and then
  the start again with the session native now holds, or a message. Every outcome has a message; the
  password is in no state the form gets back; and no outcome deletes anything (K3): a wrong password
  never removes a member's data. The real form in the real shell is phase 8's N2 (native-check.mjs),
  and in Chromium e2e/release.spec.ts.
*/

vi.mock("./native", async (original) => ({
  ...(await original<typeof import("./native")>()),
  signIn: vi.fn(),
  signOut: vi.fn(),
  serverRequest: vi.fn(),
  sessionStatus: vi.fn(),
}));
vi.mock("../router/document", () => ({ loadDocument: vi.fn(() => new Promise<never>(() => {})), toSignIn: vi.fn(() => new Promise<never>(() => {})) }));

const shellSignIn = vi.mocked(signIn);
const load = vi.mocked(loadDocument);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const USERNAME = "check-member";
/** A synthetic password, made for each test run: it must appear in no state the form gets back. */
const PASSWORD = `pw-${crypto.randomUUID()}`;

function form(fields: Record<string, string> = {}): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries({ username: USERNAME, password: PASSWORD, next: "/team", ...fields })) data.set(name, value);
  return data;
}

const reply = (status: number, body: unknown, restarting = false): SignInReply => ({ status, body, restarting });
const refusal = (status: number, error: string | null, message?: string, retryAfter?: number) => reply(status, { ok: false, error, ...(message === undefined ? {} : { message }), ...(retryAfter === undefined ? {} : { retryAfter }) });

/** Whether a promise has settled after the pending work has run. */
async function settles(promise: Promise<unknown>): Promise<boolean> {
  let settled = false;
  void promise.then(
    () => (settled = true),
    () => (settled = true),
  );
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  return settled;
}

/** Signs in with the shell answering `answer` (a reply, or a thrown error), and gives the state the form gets back. */
async function stateFor(answer: SignInReply | Error, fields?: Record<string, string>) {
  shellSignIn.mockImplementation(async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  });
  return desktopLoginAction(undefined, form(fields));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("a sign-in", () => {
  it("goes through the shell's sign_in, with one new attempt id for each submit and the username and password as typed", async () => {
    shellSignIn.mockResolvedValue(reply(200, { ok: true }));
    const first = desktopLoginAction(undefined, form());
    const second = desktopLoginAction({ error: "an earlier answer" }, form());
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(shellSignIn).toHaveBeenCalledTimes(2);
    const [[attempt, username, password], [again]] = shellSignIn.mock.calls as [[string, string, string], [string, string, string]];
    expect(attempt).toMatch(UUID);
    expect(again).toMatch(UUID);
    expect(again).not.toBe(attempt);
    expect([username, password]).toEqual([USERNAME, PASSWORD]);
    // The page is going away: the form is never given a state.
    expect(await settles(first)).toBe(false);
    expect(await settles(second)).toBe(false);
  });

  it("takes the password from `secret` when the form has no `password`, as the web's action does", async () => {
    shellSignIn.mockResolvedValue(reply(200, { ok: true }));
    const data = form();
    data.delete("password");
    data.set("secret", "a-secret-field");
    void desktopLoginAction(undefined, data);
    await vi.waitFor(() => expect(shellSignIn).toHaveBeenCalledTimes(1));
    expect(shellSignIn.mock.calls[0]!.slice(1)).toEqual([USERNAME, "a-secret-field"]);
  });

  it("loads `next` as a new document once the shell holds the session, so the start runs again with it", async () => {
    shellSignIn.mockResolvedValue(reply(200, { ok: true }));
    void desktopLoginAction(undefined, form({ next: "/team?tab=1#top" }));
    await vi.waitFor(() => expect(load).toHaveBeenCalledWith("/team?tab=1#top"));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("sends `next` through the web's own rule: anything off the app, or nothing, loads the start page", async () => {
    shellSignIn.mockResolvedValue(reply(200, { ok: true }));
    for (const next of ["https://elsewhere.invalid/x", "//elsewhere.invalid", "/\\elsewhere.invalid", "javascript:alert(1)", "", "team"]) {
      load.mockClear();
      void desktopLoginAction(undefined, form({ next }));
      await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
      expect(load, next).toHaveBeenCalledWith("/");
    }
    load.mockClear();
    const data = form();
    data.delete("next");
    void desktopLoginAction(undefined, data);
    await vi.waitFor(() => expect(load).toHaveBeenCalledWith("/"));
  });

  it("leaves the page as it is after a 200 that restarts the app (another member's sign-in, 8p): no document load, and the form stays pending", async () => {
    shellSignIn.mockResolvedValue(reply(200, { ok: true }, true));
    const pending = desktopLoginAction(undefined, form());
    expect(await settles(pending)).toBe(false);
    expect(shellSignIn).toHaveBeenCalledTimes(1);
    expect(load).not.toHaveBeenCalled();
  });
});

describe("a refusal", () => {
  it("shows the server's own text: a wrong password, the throttle and empty fields", async () => {
    const texts = [
      refusal(401, "credentials", explainLoginFailure(USERNAME)),
      refusal(429, "throttled", "Too many failed attempts. Try again in 5 minutes.", 300),
      refusal(400, "incomplete", "Enter your username and your password."),
    ];
    for (const answer of texts) {
      const message = (answer.body as { message: string }).message;
      expect(await stateFor(answer)).toEqual({ error: message, values: { username: USERNAME } });
    }
    expect(load).not.toHaveBeenCalled();
  });

  it("shows the page's text where the server gives none, and for 503 and 426, whatever their body", async () => {
    const cases: [SignInReply, string][] = [
      [refusal(503, "unavailable"), SIGN_IN_MESSAGES.unavailable],
      [refusal(503, "unavailable", "the server's own words"), SIGN_IN_MESSAGES.unavailable],
      [refusal(426, "outdated"), SIGN_IN_MESSAGES.outdated],
      [refusal(400, "bad-request"), SIGN_IN_MESSAGES.failed],
      [refusal(403, "browser"), SIGN_IN_MESSAGES.failed],
      [refusal(413, "too-large"), SIGN_IN_MESSAGES.failed],
      [refusal(415, "bad-request"), SIGN_IN_MESSAGES.failed],
      [refusal(401, null), SIGN_IN_MESSAGES.failed],
      [refusal(500, "a-code-the-page-does-not-know"), SIGN_IN_MESSAGES.failed],
      [refusal(401, "credentials", "   "), SIGN_IN_MESSAGES.failed],
      [reply(418, null), SIGN_IN_MESSAGES.failed],
      [reply(401, "not an object"), SIGN_IN_MESSAGES.failed],
      [reply(401, { ok: false, error: "credentials", message: 42 }), SIGN_IN_MESSAGES.failed],
    ];
    for (const [answer, text] of cases) expect(await stateFor(answer), JSON.stringify(answer)).toEqual({ error: text, values: { username: USERNAME } });
    expect(load).not.toHaveBeenCalled();
  });
});

/** Every kind the shell's errors have (native.ts): `satisfies` fails the type check when one is added there and not here. */
const ALL_KINDS = Object.keys({
  origin: 1,
  path: 1,
  method: 1,
  invalid: 1,
  signedOut: 1,
  credentialStore: 1,
  unreachable: 1,
  noAnswer: 1,
  badResponse: 1,
  tooLarge: 1,
  update: 1,
  refused: 1,
  unavailable: 1,
  dataFolder: 1,
  sessionChanged: 1,
  storage: 1,
  restarting: 1,
  protection: 1,
  protectionChanged: 1,
  protectionUnread: 1,
  notRelayed: 1,
} satisfies Record<NativeErrorKind, 1>) as NativeErrorKind[];

describe("a native error", () => {
  it("has the page's message for its kind (desktop-session §3.12; local-protection §3.4), and sends the page nowhere", async () => {
    const expected: Record<NativeErrorKind, string> = {
      unreachable: "Signing in needs a connection to the server. Check this PC's internet connection and try again.",
      noAnswer: "The server did not answer. Try again in a few minutes.",
      badResponse: "The server's answer could not be read. Try again later; if it keeps happening, update the app.",
      tooLarge: "The server's answer could not be read. Try again later; if it keeps happening, update the app.",
      credentialStore: "Windows could not keep your sign-in (Credential Manager). Restart the app and try again.",
      origin: "This installation has no valid server address. Install it again from your team's website.",
      dataFolder: SIGN_IN_MESSAGES.dataFolder,
      sessionChanged: SIGN_IN_MESSAGES.sessionChanged,
      storage: SIGN_IN_MESSAGES.storage,
      restarting: SIGN_IN_MESSAGES.restarting,
      protection: SIGN_IN_MESSAGES.protection,
      // Phase 9's copy-only routes' kinds (8ab), and the connection state's (9ab): never a sign-in's.
      protectionChanged: SIGN_IN_MESSAGES.failed,
      protectionUnread: SIGN_IN_MESSAGES.failed,
      notRelayed: SIGN_IN_MESSAGES.failed,
      invalid: "Signing in failed. Try again in a few minutes.",
      path: SIGN_IN_MESSAGES.failed,
      method: SIGN_IN_MESSAGES.failed,
      signedOut: SIGN_IN_MESSAGES.failed,
      update: SIGN_IN_MESSAGES.failed,
      refused: SIGN_IN_MESSAGES.failed,
      unavailable: SIGN_IN_MESSAGES.failed,
    };
    expect(Object.keys(expected).sort()).toEqual([...ALL_KINDS].sort());
    for (const kind of ALL_KINDS) {
      expect(await stateFor(new NativeError(kind, "the shell's own words")), kind).toEqual({ error: expected[kind], values: { username: USERNAME } });
    }
    // Anything else thrown on the way is a failure too.
    expect(await stateFor(new TypeError("crypto.randomUUID is not a function"))).toEqual({ error: SIGN_IN_MESSAGES.failed, values: { username: USERNAME } });
    expect(load).not.toHaveBeenCalled();
  });

  // A start with no record shows the sign-in form, never row 3's stop: the shell's status blocks only
  // a recorded live or ended record (commands.rs, `status`), and its sign_in refuses as protection
  // with nothing sent (sign_in_attempt). A WebView2 policy that blocks the start, which updating
  // Windows and reopening never clears, therefore meets the member here, and the refusal gives the
  // stop's own steps, the administrator's included: the one that leads to the policy (RV-G2-A2).
  it("a sign-in the shell refuses as protection gives the stop's steps, the administrator's check of the WebView2 policies included (RV-G2-A2)", async () => {
    const administrator = "If this happens again, an administrator of this PC can check its policies for Microsoft Edge WebView2.";
    const [, ...steps] = PROTECTION_ADVICE.stop.split(/(?<=\.)\s+/);
    expect(steps.at(-1)).toBe(administrator);
    expect(SIGN_IN_MESSAGES.protection.endsWith(` ${steps.join(" ")}`), SIGN_IN_MESSAGES.protection).toBe(true);
    const shown = await stateFor(new NativeError("protection", "the shell's own words"));
    expect(shown).toEqual({ error: SIGN_IN_MESSAGES.protection, values: { username: USERNAME } });
    expect(shown?.error.endsWith(administrator)).toBe(true);
    expect(load).not.toHaveBeenCalled();
  });

  // The shell's sign_in refuses as dataFolder whenever its folder check did not give `own`
  // (commands.rs, sign_in_attempt): elsewhere (a variable, a policy or a link moved WebView2's data
  // folder) and unknown (row 11's state file that could not be read, a start that fell back or could
  // not end the record, a check that failed or did not answer in time: web_folder.rs, FolderState).
  // With no record the status is none, so each of them meets the member here, at the sign-in form,
  // where no sign-out is offered and none failed. So the text claims no one cause and names no
  // sign-out, opens as the start's stop for the same block does (session-screens.ts), and gives the
  // steps: reopening the app, which clears the causes that pass, then what an administrator can
  // check for the ones that stay (RV-E-B5).
  it("a sign-in the shell refuses as dataFolder names no single cause and no sign-out, and gives the steps (RV-E-B5)", async () => {
    const text = SIGN_IN_MESSAGES.dataFolder;
    expect(text).not.toMatch(/settings keep|another folder/i);
    expect(text).not.toMatch(/sign(?:ing|s|ed)?[ -]?out/i);
    expect(text.startsWith(`${sessionScreen("dataFolder").title}, `), text).toBe(true);
    expect(text).toContain(" Close and reopen the app. ");
    expect(text.endsWith(" If this happens again, an administrator of this PC can check for a policy, an environment variable or a link that moves Microsoft Edge WebView2's data folder."), text).toBe(true);
    const shown = await stateFor(new NativeError("dataFolder", "the shell's own words"));
    expect(shown).toEqual({ error: text, values: { username: USERNAME } });
    expect(load).not.toHaveBeenCalled();
  });

  it("gives each of the five new kinds a text of its own, naming neither the product nor the member", () => {
    const texts = [SIGN_IN_MESSAGES.dataFolder, SIGN_IN_MESSAGES.sessionChanged, SIGN_IN_MESSAGES.storage, SIGN_IN_MESSAGES.restarting, SIGN_IN_MESSAGES.protection];
    expect(new Set(texts).size).toBe(5);
    for (const text of Object.values(SIGN_IN_MESSAGES)) {
      expect(text.trim().length).toBeGreaterThan(20);
      expect(text).not.toMatch(/uniiverse/i);
      expect(text).not.toContain(USERNAME);
    }
  });
});

describe("what is never sent", () => {
  const bytes = (text: string) => new TextEncoder().encode(text).length;

  it("a username or password longer than the shell takes: no account has one, so it reads as a wrong one", async () => {
    // "é" is two bytes in UTF-8: the limit is the shell's, in bytes, not in characters.
    const longName = "é".repeat(MAX_USERNAME_BYTES / 2 + 1);
    const longPassword = "é".repeat(MAX_PASSWORD_BYTES / 2 + 1);
    expect(longName.length).toBeLessThan(MAX_USERNAME_BYTES);
    expect(await stateFor(reply(200, { ok: true }), { username: longName })).toEqual({ error: explainLoginFailure(longName), values: { username: longName } });
    expect(await stateFor(reply(200, { ok: true }), { password: longPassword })).toEqual({ error: explainLoginFailure(USERNAME), values: { username: USERNAME } });
    expect(shellSignIn).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    // At the limits, it is sent.
    const atLimit = { username: "u".repeat(MAX_USERNAME_BYTES), password: "p".repeat(MAX_PASSWORD_BYTES) };
    expect(bytes(atLimit.username) + bytes(atLimit.password)).toBe(MAX_USERNAME_BYTES + MAX_PASSWORD_BYTES);
    await stateFor(refusal(401, "credentials", "Wrong."), atLimit);
    expect(shellSignIn).toHaveBeenCalledTimes(1);
  });

  it("the shell's limits are the page's (src-tauri/src/commands.rs)", () => {
    const commands = readFileSync(fileURLToPath(new URL("../../src-tauri/src/commands.rs", import.meta.url)), "utf8");
    const limit = (name: string) => Number(new RegExp(`pub const ${name}: usize = ([\\d_]+);`).exec(commands)?.[1]?.replaceAll("_", ""));
    expect(limit("MAX_USERNAME_BYTES")).toBe(MAX_USERNAME_BYTES);
    expect(limit("MAX_PASSWORD_BYTES")).toBe(MAX_PASSWORD_BYTES);
  });

  it("the password, in any state the form gets back", async () => {
    const answers: (SignInReply | Error)[] = [
      refusal(401, "credentials", explainLoginFailure(USERNAME)),
      refusal(429, "throttled", "Too many failed attempts. Try again in 5 minutes.", 300),
      refusal(503, "unavailable"),
      refusal(426, "outdated"),
      reply(500, null),
      ...ALL_KINDS.map((kind) => new NativeError(kind, "the shell's own words")),
      new Error("anything else"),
    ];
    for (const answer of answers) {
      const state = await stateFor(answer);
      expect(state?.error.trim().length, JSON.stringify(state)).toBeGreaterThan(0);
      expect(JSON.stringify(state)).not.toContain(PASSWORD);
      expect(Object.keys(state?.values ?? {})).toEqual(["username"]);
    }
    const tooLong = await stateFor(reply(200, { ok: true }), { password: `${PASSWORD}${"x".repeat(MAX_PASSWORD_BYTES)}` });
    expect(JSON.stringify(tooLong)).not.toContain(PASSWORD);
  });
});

describe("no outcome deletes anything (K3)", () => {
  /** A stand-in for each of the page's stores that records every use. */
  const touched: string[] = [];
  const store = (name: string) =>
    new Proxy(
      {},
      {
        get: (_target, property) => {
          touched.push(`${name}.${String(property)}`);
          return () => undefined;
        },
      },
    );
  beforeEach(() => {
    touched.length = 0;
    for (const name of ["localStorage", "sessionStorage", "indexedDB", "caches"]) vi.stubGlobal(name, store(name));
    vi.stubGlobal("navigator", { storage: store("navigator.storage") });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("a sign-in, a refusal, a failure or a restart asks the shell for nothing but the sign-in, and touches none of the page's stores", async () => {
    const answers: (SignInReply | Error)[] = [
      reply(200, { ok: true }),
      reply(200, { ok: true }, true),
      refusal(401, "credentials", explainLoginFailure(USERNAME)),
      refusal(403, "account-ended"),
      refusal(429, "throttled", "Too many failed attempts. Try again in 5 minutes.", 300),
      ...ALL_KINDS.map((kind) => new NativeError(kind, "m")),
    ];
    for (const answer of answers) {
      shellSignIn.mockImplementation(async () => {
        if (answer instanceof Error) throw answer;
        return answer;
      });
      void desktopLoginAction(undefined, form());
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    await stateFor(reply(200, { ok: true }), { password: "x".repeat(MAX_PASSWORD_BYTES + 1) });
    expect(shellSignIn).toHaveBeenCalledTimes(answers.length);
    for (const command of [signOut, serverRequest, sessionStatus]) expect(vi.mocked(command)).not.toHaveBeenCalled();
    expect(touched).toEqual([]);
  });

  it("the module reaches only the shell's commands, the document load, the web's rules and texts and the device advice's text, and reads no page global", () => {
    const source = readFileSync(fileURLToPath(new URL("./sign-in.ts", import.meta.url)), "utf8");
    expect(valueImports(source).sort()).toEqual(["../router/document", "./device-advice", "./native", "@/domain/login-messages", "@/lib/return-path"]);
    expect(source).toMatch(/^import type \{[^}]*\bloginAction\b[^}]*\} from "@\/server\/actions\/auth";$/m);
    expect(pageReads(source)).toEqual([]);
  });
});
