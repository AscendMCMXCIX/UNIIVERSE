import { afterEach, describe, expect, it, vi } from "vitest";

/*
  The account guard (account-guard.tsx) reloads a page rendered for one account once the browser's
  active account, in the readable uniiverse_who cookie, names another. Without that cookie it never
  reloads (stale(), account-guard.tsx:53-57): the desktop sets no cookie at all, since its session is
  native's (PLAN-phase8 8r; desktop-session.md), so the guard it compiles from the web's code stands
  aside, on every trigger it watches. The cookie's own cases are the controls.
*/

type Effect = () => void | (() => void);
const effects = vi.hoisted(() => ({ list: [] as Effect[] }));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  // The guard's effect runs when the test mounts it: there is no renderer in node.
  return { ...actual, useEffect: (effect: Effect) => void effects.list.push(effect) };
});

type Listener = (event?: unknown) => void;

/** A stand-in page: its cookies, its listeners, its reloads, the requests that left it, and its account channels. */
function stubPage(cookie: string) {
  const onDocument = new Map<string, Set<Listener>>();
  const onWindow = new Map<string, Set<Listener>>();
  const add = (where: Map<string, Set<Listener>>) => (type: string, listener: Listener) => void (where.get(type) ?? where.set(type, new Set()).get(type)!).add(listener);
  const remove = (where: Map<string, Set<Listener>>) => (type: string, listener: Listener) => void where.get(type)?.delete(listener);
  const fire = (where: Map<string, Set<Listener>>, type: string, event?: unknown) => {
    for (const listener of where.get(type) ?? []) listener(event);
  };
  const state = { reloads: 0, sent: 0 };
  const channels: { onmessage: Listener | null }[] = [];
  const win = {
    location: { reload: () => void (state.reloads += 1) },
    fetch: async (_input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => {
      state.sent += 1;
      return new Response("ok");
    },
    addEventListener: add(onWindow),
    removeEventListener: remove(onWindow),
  };
  vi.stubGlobal("document", { cookie, visibilityState: "visible", addEventListener: add(onDocument), removeEventListener: remove(onDocument) });
  vi.stubGlobal("window", win);
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      onmessage: Listener | null = null;
      constructor() {
        channels.push(this);
      }
      postMessage() {}
      close() {}
    },
  );
  return {
    state,
    listening: () => onDocument.size + onWindow.size + channels.length,
    /** A server action, a page-data request, and the same as a Request: what the guard checks before it leaves. */
    requests: () => [
      win.fetch("/team", { method: "POST", headers: { "next-action": "abc" } }),
      win.fetch("/team?_rsc=1", { headers: { rsc: "1" } }),
      win.fetch(new Request("http://app.invalid/team", { method: "POST", headers: { "next-action": "abc" } })),
    ],
    triggers: {
      shown: () => fire(onDocument, "visibilitychange"),
      focused: () => fire(onWindow, "focus"),
      restored: () => fire(onWindow, "pageshow", { persisted: true }),
      announced: () => channels.forEach((channel) => channel.onmessage?.({ data: "changed" })),
    },
  };
}

/** Mounts a fresh guard (its module keeps whether it has wrapped fetch) on a stand-in page with these cookies. */
async function mount(identity: string | null, cookie: string) {
  vi.resetModules();
  effects.list = [];
  const page = stubPage(cookie);
  const { AccountGuard } = await import("./account-guard");
  expect(AccountGuard({ identity })).toBeNull();
  for (const effect of effects.list) effect();
  return page;
}

/** Whether a request has settled once the queued tasks have run. */
async function settled(request: Promise<unknown>): Promise<boolean> {
  let done = false;
  void request.then(
    () => (done = true),
    () => (done = true),
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  return done;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("without the uniiverse_who cookie, as on the desktop", () => {
  for (const [label, cookie] of [
    ["no cookie at all", ""],
    ["other cookies only", "theme=dark; uniiverse_who_old=u2"],
    ["the cookie with no value", "uniiverse_who="],
  ] as const) {
    it(`never reloads (${label}): not on mount, not before a request, not when shown, focused, restored or told of a switch`, async () => {
      const page = await mount("u1", cookie);
      expect(page.state.reloads).toBe(0);
      const requests = page.requests();
      for (const request of requests) expect(await settled(request)).toBe(true);
      expect(page.state.sent).toBe(requests.length);
      for (const trigger of Object.values(page.triggers)) trigger();
      expect(page.state.reloads).toBe(0);
    });
  }
});

describe("with the cookie (the website): the controls", () => {
  it("reloads at once, and before any request leaves, when the cookie names another account", async () => {
    const page = await mount("u1", "theme=dark; uniiverse_who=u2");
    expect(page.state.reloads).toBe(1);
    const requests = page.requests();
    for (const request of requests) expect(await settled(request)).toBe(false);
    expect(page.state.sent).toBe(0);
    expect(page.state.reloads).toBe(1 + requests.length);
    for (const trigger of Object.values(page.triggers)) trigger();
    expect(page.state.reloads).toBe(1 + requests.length + Object.keys(page.triggers).length);
  });

  it("never reloads while the cookie names the page's own account", async () => {
    const page = await mount("u1", "uniiverse_who=u1");
    const requests = page.requests();
    for (const request of requests) expect(await settled(request)).toBe(true);
    for (const trigger of Object.values(page.triggers)) trigger();
    expect(page.state.reloads).toBe(0);
  });

  it("stands aside on a page rendered for nobody: it watches nothing", async () => {
    const page = await mount(null, "uniiverse_who=u2");
    expect(page.listening()).toBe(0);
    for (const request of page.requests()) expect(await settled(request)).toBe(true);
    expect(page.state.reloads).toBe(0);
  });
});
