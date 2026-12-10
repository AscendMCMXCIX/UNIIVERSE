import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
  The desktop's start (start.ts), the same in both flavors, on inputs given here in place of
  ./start-inputs (the module the test flavor swaps): the database is open and made the app's before
  anyone is signed in, the session and the server's facts are set before the first page is
  prepared, and the inputs hear of the client as it opens and of the timings once the page is
  rendered. The browser tests run it on both flavors' real inputs (e2e/).
*/

const { log, inputs, element, held, reportCaught } = vi.hoisted(() => {
  const log: unknown[][] = [];
  const element = { id: "app" };
  /** The router's caught-error logger (boundaries.tsx), which the root must be given. */
  const reportCaught = () => {};
  /** A first page still being prepared, while a test holds it. */
  const held: { page: Promise<unknown> | null } = { page: null };
  const inputs = {
    openDatabase: async () => (log.push(["openDatabase"]), "client"),
    session: async (db: unknown) => (log.push(["session", db]), "session"),
    serverFacts: (): unknown => (log.push(["serverFacts"]), "facts"),
    opened: (client: unknown) => void log.push(["opened", client]),
    started: (marks: Record<string, number>) => void log.push(["started", Object.keys(marks)]),
  } as Record<string, unknown>;
  return { log, inputs, element, held, reportCaught };
});

vi.mock("./start-inputs", () => ({ startInputs: inputs }));
vi.mock("./db-create", () => ({ openDesktopDb: (client: unknown, options: unknown) => (log.push(["openDesktopDb", client, options]), Promise.resolve({ db: "db" })) }));
vi.mock("./db-client", () => ({ setDbHandle: (handle: unknown) => void log.push(["setDbHandle", handle instanceof Promise]) }));
vi.mock("./session-state", () => ({ setDesktopSession: (session: unknown) => void log.push(["setDesktopSession", session]) }));
vi.mock("./server-facts", () => ({ setServerFacts: (facts: unknown) => void log.push(["setServerFacts", facts]) }));
vi.mock("./root-layout", () => ({ default: function RootLayout() {}, rootMetadata: async () => ({}) }));
vi.mock("../router/app", () => ({ DesktopApp: function DesktopApp() {}, prepareInitial: async () => (log.push(["prepareInitial"]), (await held.page) ?? "initial") }));
vi.mock("../router/boundaries", () => ({ reportCaught }));
vi.mock("react-dom/client", () => ({
  createRoot: (at: unknown, options: unknown) => (log.push(["createRoot", at, options]), { render: (node: { type: { name: string }; props: Record<string, unknown> }) => void log.push(["render", node.type.name, Object.keys(node.props).sort(), node.props.initial]) }),
}));

const { start, showStartFailure } = await import("./start");

const original = { ...inputs };
const page = { body: { textContent: "" }, getElementById: (id: string) => (id === "app" ? element : null) };

beforeEach(() => {
  log.length = 0;
  held.page = null;
  Object.assign(inputs, original);
  page.body.textContent = "";
  vi.stubGlobal("document", page);
});
afterEach(() => vi.unstubAllGlobals());

describe("the start", () => {
  it("opens the database, makes it the app's, sets the session and the server's facts, then renders the first page, its caught errors logged by the router", async () => {
    await start();
    expect(log).toEqual([
      ["openDatabase"],
      ["opened", "client"],
      ["openDesktopDb", "client", { description: "Local database" }],
      ["setDbHandle", true],
      ["session", "db"],
      ["setDesktopSession", "session"],
      ["serverFacts"],
      ["setServerFacts", "facts"],
      ["prepareInitial"],
      ["createRoot", element, { onCaughtError: reportCaught }],
      ["render", "DesktopApp", ["RootLayout", "initial", "rootMetadata"], "initial"],
      ["started", ["fetched", "opened", "prepared"]],
    ]);
  });

  it("leaves the server's facts alone while the inputs know none, and runs without hooks", async () => {
    Object.assign(inputs, { serverFacts: () => (log.push(["serverFacts"]), null), opened: undefined, started: undefined });
    await start();
    expect(log.map(([step]) => step)).toEqual(["openDatabase", "openDesktopDb", "setDbHandle", "session", "setDesktopSession", "serverFacts", "prepareInitial", "createRoot", "render"]);
  });

  it("renders nothing until the first page is ready, then the app once: the window's first frame stays until then", async () => {
    let ready!: (page: unknown) => void;
    held.page = new Promise((resolve) => (ready = resolve));
    const started = start();
    await vi.waitFor(() => expect(log.at(-1)).toEqual(["prepareInitial"]));
    // Everything before the first page has run; while it is prepared, nothing is rendered: no
    // placeholder, empty or invisible, takes the place of the window's first frame.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(log.map(([step]) => step).filter((step) => step === "render")).toEqual([]);
    ready("initial");
    await started;
    expect(log.filter(([step]) => step === "createRoot" || step === "render")).toEqual([
      ["createRoot", element, { onCaughtError: reportCaught }],
      ["render", "DesktopApp", ["RootLayout", "initial", "rootMetadata"], "initial"],
    ]);
  });

  it("renders nothing when the database does not open, and leaves the failure to its caller", async () => {
    Object.assign(inputs, { openDatabase: async () => Promise.reject(new Error("The local database could not be opened: no space")) });
    await expect(start()).rejects.toThrow("no space");
    expect(log).toEqual([]);
  });
});

describe("a start that fails", () => {
  it("shows its reason in place of the page, and logs it", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("The local database could not be opened: no space");
    showStartFailure(error);
    expect(page.body.textContent).toBe("UNIIVERSE could not start: The local database could not be opened: no space");
    expect(logged).toHaveBeenCalledWith("[desktop] start failed:", error);
    showStartFailure("a thrown string");
    expect(page.body.textContent).toBe("UNIIVERSE could not start: a thrown string");
    logged.mockRestore();
  });
});
