import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as base, chromium, expect, type BrowserContext, type Locator, type Page, type Route, type TestInfo } from "@playwright/test";
import { appliedAsCompared } from "./applied-migrations";
import { liveStatus, withSessionShell } from "./helpers";
import { linesOfAQuickStart } from "./start-marks";

/*
  The local copy's lifecycle in Chromium, as a member's computer meets it (src/platform/copy-lifecycle.ts,
  run by the start, src/platform/start.ts, on the window's dependencies, copy-window.ts; the local
  copy's lifecycle design, step 6): made and sealed, opened, upgraded, replaced when it is damaged,
  incompatible or cannot be upgraded, never replaced when it is only in use or the disk is full, and
  the start screen and the notices that say so.

  Each test runs on a device of its own: a browser profile on disk (chromium.launchPersistentContext,
  on the Chromium playwright.config.ts names), so the copy in the origin-private file system outlives
  a restart, which quits the browser and launches it again on the same profile, as the app's window
  ends and starts again. A test that begins with a copy this build has made starts from a copy of one
  profile in which the app made it, once per worker (the fixture made), rather than make its own. The
  address is the project's baseURL, so the same tests run on either flavor: the tests tagged @release
  judge what is visible alone (no test hook), and run on the release build too (playwright.config.ts,
  project "release"); two of them on the release build alone (RELEASE_ALONE). The release build's
  start reads native's session status first (8s), so there every device has a stand-in for the
  shell's session commands (e2e/helpers.ts): a synthetic member, live, on a drive the status
  confirms, the encryption notice already shown; its first page is the privacy notice, which opens
  on the empty copy (the team's pages need the first sync: phase 9).

  Damage is done with the app closed, from a blank page of the app's origin (e2e-files, answered here
  with no page policy), through the private file system's own calls: state.txt and data/ are
  OpfsAhpFS 0.6.1's (PGlite's file system), state.txt's first line its tree and its pool, then a line
  per change. A blob worker holds a file's access handle, as another window of the app would. Damage
  inside a table is written by the database itself (COPY ... TO its file, after a CHECKPOINT, so
  that replaying the write-ahead log cannot mend it), through the test flavor's __desktopDb.

  Every start's start screen, toasts and stop screens are recorded as they appear (watchStart), with
  the time from the page's start, so a test can say what never showed.
*/

const COPY = "uniiverse-copy";
const SEAL = "uniiverse-copy.json";
const RECOVERY_KEY = "uniiverse.copy.recovery";
const FILES_PATH = "/e2e-files";
/** A start that must end, with its page or a stop screen: a busy copy is asked for four times, each for 10 s. */
const START_LIMIT = 90_000;
/** The first page of either flavor: the member's Team Hub at /team in the test flavor; the privacy notice in the release build, whose copy is empty (goto). */
const FIRST_PAGE = /^(Team Hub|Privacy)$/;
/** The web folder's key for the encryption notice (src/platform/web-folder.ts, NOTICE_KEY). */
const NOTICE_KEY = "uniiverse:encryption-notice";
const REPLACED = "Your local copy was replaced";
/*
  How soon a start finds a copy whose files are gone and begins replacing it (case 7): the handle
  watch's work, far from the watchdog's stop 60 s after the worker said it was opening. The time held
  to it is when the start screen first drew the replacing stage. The screen draws nothing before
  1.5 s (START_SCREEN_DELAY_MS, src/platform/start-screen-model.ts), then the stage the start has
  reached, so a replacement begun sooner is first seen then: the times logged, 1.6 to 1.7 s after
  the page's start on both runners in Desktop run 48846063970, are that first drawing, and finding
  the damage took at most that.
*/
const FIND_LIMIT = 15_000;
/*
  How long a replacement may take, from the stage that says it began to the notice that it is done
  (case 7). It makes two databases on disk, the control check's and then the copy, each with a pool
  of 3,000 files; opens the control check's a second time, as a sealed copy is opened; and removes
  the control check's database and the damaged copy (ADR 0024). On Windows every one of those files
  is created, opened or removed on NTFS. Defender's real-time protection is off on GitHub's runner
  during the specs (its image's policy), so a machine where it scans those files may well be slower
  (docs/2.0/PLAN.md §8, phase 13). In Desktop run 48846063970 the two replacements took 44.8 s and
  45.8 s on GitHub's windows-2025 runner, and 7.2 to 7.4 s on its Linux runner, where the bound
  stays 30 s. 75 s is about 1.6 times the slowest sample: a tripwire for a replacement grown much
  slower, not a target for the product. (Run 48829656594 failed at the 30 s both platforms were
  first held to, from the start to the notice: its first replacement took 47 s on Windows.) The
  rebuild's own three times go to the log beside these (expectPromptReplacement), so a run shows
  where the time goes.
*/
const REPLACE_LIMIT = process.platform === "win32" ? 75_000 : 30_000;

interface Boot {
  existing?: number;
  store: "opfs" | "memory";
  created: boolean;
  /** As boot() reads it: a fixture's tag, any other migration's number (e2e/applied-migrations.ts). */
  applied: string[];
  checkMs: number;
  repaired: string | null;
  copyId: string | null;
  /** Ms from the start's beginning: the copy open (with any image it fetched), the app's handle, the first page prepared (src/platform/start.ts). */
  fetched: number;
  opened: number;
  prepared: number;
  /** After a replacement: how long its steps took, in ms by Date.now, the copy's clock (deps.now), not the marks' performance.now (src/platform/copy-lifecycle.ts, RebuildTimes). */
  rebuildMs?: { control: number; remove: number; create: number };
}

interface Seal {
  format: number;
  copyId: string;
  createdAt: string;
  createdBy: "image" | "empty";
  pgMajor: number;
  app: string;
}

interface Seen {
  kind: string;
  detail: string | null;
  at: number;
}

/** Records every start screen, stop screen, failure and toast as it appears, with when (ms from the page's start). */
function watchStart(): void {
  const seen: Array<{ kind: string; detail: string | null; at: number }> = [];
  (window as unknown as { __e2eStart: typeof seen }).__e2eStart = seen;
  const last = new WeakMap<Element, string | null>();
  const look = () => {
    for (const kind of ["start-stage", "start-slow", "start-stop", "start-failed", "toast"]) {
      for (const element of document.querySelectorAll(`[data-testid="${kind}"]`)) {
        const detail = element.getAttribute("data-stage") ?? element.getAttribute("data-reason") ?? element.textContent;
        if (last.has(element) && last.get(element) === detail) continue;
        last.set(element, detail);
        seen.push({ kind, detail, at: performance.now() });
      }
    }
  };
  new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["data-stage", "data-reason"] });
}

/** What Copy details writes, kept instead of the clipboard. */
function captureClipboard(): void {
  const copied: string[] = [];
  (window as unknown as { __e2eClipboard: string[] }).__e2eClipboard = copied;
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void copied.push(text) } });
}

/** Every navigator.storage.persist() the page asks. */
function countPersist(): void {
  const calls: number[] = [];
  (window as unknown as { __e2ePersist: number[] }).__e2ePersist = calls;
  const storage = navigator.storage;
  const persist = storage.persist.bind(storage);
  storage.persist = async () => {
    calls.push(1);
    return persist();
  };
}

/** A computer with its own browser profile on disk. */
class Device {
  #context: BrowserContext | null = null;

  constructor(
    readonly profile: string,
    readonly baseURL: string,
    readonly deviceScaleFactor = 1,
    /** The release build's: every start gets the stand-in shell's live status, the notice already shown. */
    readonly release = false,
  ) {}

  get context(): BrowserContext {
    if (!this.#context) throw new Error("the device's browser is not running");
    return this.#context;
  }

  /** Launches the browser on the profile, on about:blank, with the recorders in every page. */
  async launch(): Promise<Page> {
    const context = await chromium.launchPersistentContext(this.profile, {
      baseURL: this.baseURL,
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: this.deviceScaleFactor,
      ...(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {}),
    });
    this.#context = context;
    if (this.release) {
      await withSessionShell(context, liveStatus());
      await context.addInitScript((key) => {
        try {
          localStorage.setItem(key, "shown");
        } catch {
          // about:blank has no storage.
        }
      }, NOTICE_KEY);
    }
    await context.addInitScript(watchStart);
    await context.addInitScript(captureClipboard);
    await context.addInitScript(countPersist);
    await context.route(`**${FILES_PATH}`, (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>files</title>" }));
    return context.pages()[0] ?? (await context.newPage());
  }

  /** Quits the browser, as the app's window closes: its workers end with it. */
  async quit(): Promise<void> {
    const context = this.#context;
    this.#context = null;
    await context?.close();
  }

  async restart(): Promise<Page> {
    await this.quit();
    return this.launch();
  }
}

/**
 * Runs a test on a device of its own, a new profile; `from` is a profile to start it from, copied, so
 * the device is still its own (the made copy's).
 */
async function onDevice(testInfo: TestInfo, run: (device: Device) => Promise<void>, { from, deviceScaleFactor = 1 }: { from?: string; deviceScaleFactor?: number } = {}): Promise<void> {
  const baseURL = testInfo.project.use.baseURL;
  if (!baseURL) throw new Error("the project has no baseURL (playwright.config.ts)");
  const profile = await mkdtemp(join(tmpdir(), "uniiverse-device-"));
  if (from) await cp(from, profile, { recursive: true });
  onRelease = isRelease(testInfo);
  const device = new Device(profile, baseURL, deviceScaleFactor, onRelease);
  try {
    await run(device);
  } finally {
    await device.quit().catch(() => {});
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

const isRelease = (testInfo: { project: { name: string } }) => testInfo.project.name === "release";

/** Whether this worker's tests run on the release build: set from the project by onDevice and the made fixture (one worker runs its tests in turn). */
let onRelease = false;

/** Starts the app at /team as the demo member in the test flavor, at /privacy in the release build, with the address parameters given. */
const goto = (page: Page, query = "") => page.goto(onRelease ? `/privacy${query ? `?${query}` : ""}` : `/team?as=member${query ? `&${query}` : ""}`);

/** Starts the app and waits for its first page. */
async function openApp(page: Page, query = "", heading: string | RegExp = FIRST_PAGE): Promise<void> {
  await goto(page, query);
  await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible({ timeout: START_LIMIT });
}

/** Waits for the stop screen of a reason; a stop of another reason fails with the reason its details show. */
async function stopsWith(page: Page, reason: string) {
  const stop = page.getByTestId("start-stop");
  try {
    await expect(stop).toHaveAttribute("data-reason", reason, { timeout: START_LIMIT });
  } catch (error) {
    const shown = await page.getByTestId("start-reason").textContent({ timeout: 1000 }).catch(() => null);
    throw new Error(`${(error as Error).message}\nThe stop's reason: ${shown ?? "(no stop shown)"}`, { cause: error });
  }
  return stop;
}

const replacedToast = (page: Page) => page.getByTestId("toast").filter({ hasText: REPLACED });

/** The toast after a rebuild, with the sentence that says why. */
async function expectReplaced(page: Page, sentence: string, timeout = START_LIMIT): Promise<void> {
  await expect(replacedToast(page)).toContainText(sentence, { timeout });
}

/** When this page's start began replacing the copy, and when it showed the notice with the sentence: ms from the page's start (watchStart). */
async function replacementTimes(page: Page, sentence: string): Promise<{ began: number; done: number }> {
  const log = await seen(page);
  const began = log.find((entry) => entry.kind === "start-stage" && entry.detail?.startsWith("replacing"))?.at;
  const done = log.find((entry) => entry.kind === "toast" && (entry.detail ?? "").includes(REPLACED) && (entry.detail ?? "").includes(sentence))?.at;
  expect(began, "the start's replacing stage").toBeDefined();
  expect(done, "the notice that the copy was replaced").toBeDefined();
  return { began: began!, done: done! };
}

/**
 * Case 7's two bounds on a replacement: found within FIND_LIMIT (the handle watch), and done within
 * REPLACE_LIMIT. The times go to the log as numbers, with the rebuild's own three from the boot
 * record (rebuildMs: the control check, the old copy's removal and the new copy's making), which
 * must be there.
 */
async function expectPromptReplacement(page: Page, what: string): Promise<void> {
  const { began, done } = await replacementTimes(page, "It was damaged.");
  const { rebuildMs } = await boot(page);
  const steps = rebuildMs ? `control check ${Math.round(rebuildMs.control)} ms, removal ${Math.round(rebuildMs.remove)} ms, new copy ${Math.round(rebuildMs.create)} ms` : "no times reported";
  console.log(`copy-lifecycle case 7, ${what}: replacing began ${Math.round(began)} ms after the page's start; replaced ${Math.round(done - began)} ms later (the rebuild: ${steps})`);
  expect(began, "the damage is found, and the replacement begun, within seconds of the start").toBeLessThan(FIND_LIMIT);
  expect(done - began, "the replacement is done within its measured limit").toBeLessThan(REPLACE_LIMIT);
  expect(rebuildMs, "the rebuild's three times, on the boot record").toEqual({ control: expect.any(Number), remove: expect.any(Number), create: expect.any(Number) });
}

/** The start's record (__desktopBoot), its applied migrations as the spec compares them: a fixture's tag, any other's number (e2e/applied-migrations.ts). */
const boot = async (page: Page): Promise<Boot> => {
  const read = await page.evaluate(() => (window as unknown as { __desktopBoot: Boot }).__desktopBoot);
  return read?.applied ? { ...read, applied: appliedAsCompared(read.applied) } : read;
};
const seen = (page: Page) => page.evaluate(() => (window as unknown as { __e2eStart: Seen[] }).__e2eStart);

interface DbWindow {
  __desktopDb: { exec(sql: string): Promise<unknown>; query(sql: string): Promise<{ rows: unknown[] }> };
}
const exec = (page: Page, sql: string) => page.evaluate(async (statement) => void (await (window as unknown as DbWindow).__desktopDb.exec(statement)), sql);
const query = async <T>(page: Page, sql: string): Promise<T[]> => (await page.evaluate(async (statement) => (await (window as unknown as DbWindow).__desktopDb.query(statement)).rows, sql)) as T[];

/** Reads a query that must fail, and returns its error's message. */
const queryFails = (page: Page, sql: string) =>
  page.evaluate(async (statement) => {
    try {
      await (window as unknown as DbWindow).__desktopDb.query(statement);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, sql);

/** The seal, read beside the copy (the copy's worker holds none of it). */
const sealOf = (page: Page) =>
  page.evaluate(async (name) => {
    const root = await navigator.storage.getDirectory();
    try {
      return JSON.parse(await (await (await root.getFileHandle(name)).getFile()).text()) as Seal;
    } catch {
      return null;
    }
  }, SEAL);

interface OnDisk {
  root: string[];
  seal: Seal | null;
  state: string | null;
  data: string[];
}

/** The private file system, with the app closed: its root, the seal, state.txt and data/'s names. */
const onDisk = (page: Page) =>
  page.evaluate(
    async ({ copy, seal }) => {
      const names = async (dir: FileSystemDirectoryHandle) => {
        const list: string[] = [];
        for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) list.push(name);
        return list.sort();
      };
      const root = await navigator.storage.getDirectory();
      const rootNames = await names(root);
      const sealText = rootNames.includes(seal) ? await (await (await root.getFileHandle(seal)).getFile()).text() : null;
      const found = { root: rootNames, seal: sealText === null ? null : (JSON.parse(sealText) as unknown), state: null as string | null, data: [] as string[] };
      if (!rootNames.includes(copy)) return found;
      const dir = await root.getDirectoryHandle(copy);
      const inCopy = await names(dir);
      if (inCopy.includes("state.txt")) found.state = await (await (await dir.getFileHandle("state.txt")).getFile()).text();
      if (inCopy.includes("data")) found.data = await names(await dir.getDirectoryHandle("data"));
      return found;
    },
    { copy: COPY, seal: SEAL },
  ) as Promise<OnDisk>;

/** A blank page of the app's origin, for the private file system and localStorage while the app is closed. */
async function filesPage(device: Device, page?: Page): Promise<Page> {
  const files = page ?? (await device.context.newPage());
  await files.goto(FILES_PATH);
  return files;
}

/** Writes a file inside the copy's directory, from its start or after what it holds. */
const writeInCopy = (page: Page, path: string[], text: string, append = false) =>
  page.evaluate(
    async ({ copy, path, text, append }) => {
      let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(copy);
      for (const part of path.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
      const file = await dir.getFileHandle(path[path.length - 1] as string);
      const size = (await file.getFile()).size;
      const writable = await file.createWritable({ keepExistingData: append });
      if (append) await writable.seek(size);
      await writable.write(text);
      await writable.close();
    },
    { copy: COPY, path, text, append },
  );

/** Removes files of the copy's data/ folder; returns how many were there. */
const removeData = (page: Page, names: string[]) =>
  page.evaluate(
    async ({ copy, names }) => {
      const data = await (await (await navigator.storage.getDirectory()).getDirectoryHandle(copy)).getDirectoryHandle("data");
      let removed = 0;
      for (const name of names) {
        try {
          await data.removeEntry(name);
          removed++;
        } catch {
          // Already gone.
        }
      }
      return removed;
    },
    { copy: COPY, names },
  );

interface AhpNode {
  type: "file" | "directory";
  backingFilename?: string;
  children?: Record<string, AhpNode>;
}

/** state.txt in OpfsAhpFS 0.6.1's format: its first line the tree and the pool; each later line a change. */
function ahpState(text: string): { root: AhpNode; pool: string[]; changes: string } {
  const [first, ...changes] = text.split("\n");
  const state = JSON.parse(first ?? "") as { root: AhpNode; pool: string[] };
  return { root: state.root, pool: state.pool, changes: changes.join("\n") };
}

/** The data/ file behind PG_VERSION, a file of the copy's tree that never changes once made. */
function treeFile(state: string): string {
  const file = ahpState(state).root.children?.PG_VERSION?.backingFilename;
  if (!file) throw new Error("state.txt names no file for PG_VERSION");
  return file;
}

/**
 * The pool files PGlite itself removed, as state.txt's later lines log them: the files PostgreSQL let
 * go (a dropped table's) go back to the pool, which PGlite then trims to its size.
 */
function trimmedByPGlite(state: string): string[] {
  return ahpState(state)
    .changes.split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      const change = JSON.parse(line) as { opp?: string; args?: unknown[] };
      return change.opp === "deletePoolFile" && typeof change.args?.[0] === "string" ? [change.args[0]] : [];
    });
}

/** A pool file of state.txt's first line that no later line touches: one the next start opens as a pool file. */
function poolFile(state: string): string {
  const { pool, changes } = ahpState(state);
  const file = pool.find((name) => !changes.includes(name));
  if (!file) throw new Error("state.txt's pool is empty");
  return file;
}

/** Holds a file of the copy with a synchronous access handle, in a worker of the given page, as another window would. */
const hold = (page: Page, path: string[]) =>
  page.evaluate(
    async ({ copy, path }) => {
      const code = `
        let held = null;
        onmessage = async (event) => {
          if (event.data === "release") { held.close(); held = null; postMessage("released"); return; }
          try {
            let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(${JSON.stringify(copy)});
            for (const part of event.data.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
            held = await (await dir.getFileHandle(event.data[event.data.length - 1])).createSyncAccessHandle();
            postMessage("held");
          } catch (error) {
            postMessage(String(error));
          }
        };`;
      const worker = new Worker(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
      (window as unknown as { __e2eHolder: Worker }).__e2eHolder = worker;
      return new Promise<string>((resolve) => {
        worker.onmessage = (event) => resolve(String(event.data));
        worker.postMessage(path);
      });
    },
    { copy: COPY, path },
  );

const release = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const worker = (window as unknown as { __e2eHolder: Worker }).__e2eHolder;
        worker.onmessage = (event) => resolve(String(event.data));
        worker.postMessage("release");
      }),
  );

/** Overwrites a relation's file with pages of text, as a bad disk leaves one, after a CHECKPOINT. */
async function garbleRelation(page: Page, relationFile: string, pages: number): Promise<void> {
  await exec(page, "CHECKPOINT");
  const [{ path } = { path: "" }] = await query<{ path: string }>(page, `SELECT current_setting('data_directory') || '/' || ${relationFile} AS path`);
  await exec(page, `COPY (SELECT repeat('x', 8191) FROM generate_series(1, ${pages})) TO '${path}'`);
}

/*
  A value stored out of line, in a toast table of about 160 pages, then a checkpoint. A window that
  closes never shuts its database down, so the next start replays what was written since the last
  checkpoint, and the replay would leave every page of the table in the database's memory, where a
  read never meets the file. After a checkpoint, a start reads the first pages of each table and toast
  table alone (the opening check), so the rest of this one is read from disk only when the value is.
*/
async function makeToasted(page: Page): Promise<void> {
  await exec(page, "BEGIN READ WRITE; CREATE TABLE e2e_toast (v text); ALTER TABLE e2e_toast ALTER v SET STORAGE EXTERNAL; INSERT INTO e2e_toast SELECT string_agg(md5(i::text), '') FROM generate_series(1, 40000) i; COMMIT;");
  await exec(page, "CHECKPOINT");
}
const TOAST_FILE = "(SELECT pg_relation_filepath(reltoastrelid) FROM pg_class WHERE relname = 'e2e_toast')";

/** Garbles the toast table's file behind the running database's back, then reads the value: the database's error. */
async function damageToasted(page: Page): Promise<string | null> {
  await garbleRelation(page, TOAST_FILE, 200);
  return queryFails(page, "SELECT md5(v) FROM e2e_toast");
}

const RECOVERY = (rebuilds: number[]) => JSON.stringify({ rebuilds });

/** What a read gives once it stops failing: a worker that was just stopped lets go of its files a moment later. */
async function settled<T>(read: () => Promise<T>, timeout = 10_000): Promise<T> {
  const end = Date.now() + timeout;
  for (;;) {
    try {
      return await read();
    } catch (error) {
      if (Date.now() > end) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

/*
  The copy this build makes on a first start, with the app closed: the profile of a device on which the
  app made it (from the image in the test flavor, empty in the release build), made once per worker.
  Test 1 is that first start; every test that only needs a copy made by this build starts from a copy
  of this profile (onDevice's from), a device of its own as before, rather than make the copy again.
  On Linux, a making and the quit after it took about 6 s, a copy of the profile (about 2,100 files,
  96 MB) about 1 s.
*/
const test = base.extend<object, { made: string }>({
  made: [
    async ({}, provide, workerInfo) => {
      const baseURL = workerInfo.project.use.baseURL;
      if (!baseURL) throw new Error("the project has no baseURL (playwright.config.ts)");
      const profile = await mkdtemp(join(tmpdir(), "uniiverse-made-"));
      onRelease = isRelease(workerInfo);
      const device = new Device(profile, baseURL, 1, onRelease);
      try {
        await openApp(await device.launch());
        await device.quit();
        await provide(profile);
      } finally {
        await device.quit().catch(() => {});
        await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      }
    },
    { scope: "worker", timeout: 2 * START_LIMIT },
  ],
});

/**
 * Why tests 6 and 13, tagged @release, run on the release build alone: what they assert reads the
 * same on either flavor (the files, the seal, the toast, the origin's other data). The test flavor
 * would add one thing, a copy made again from the image rather than empty, which its own tests do
 * already (7, 8, 9 and 14). On both flavors, the two took 3.2 minutes more of the Windows job (Desktop
 * run 48730525376).
 */
const RELEASE_ALONE = "asserts nothing the test flavor reads differently: run on the release build alone";

test.describe("the local copy's lifecycle", () => {
  test.describe.configure({ timeout: 180_000 });

  test("1. is made and sealed on the first start; the next start opens it without the image, with no start screen @release", async ({}, testInfo) => {
    await onDevice(testInfo, async (device) => {
      let page = await device.launch();
      await openApp(page);
      const made = await sealOf(page);
      expect(made).toMatchObject({ format: 1, createdBy: isRelease(testInfo) ? "empty" : "image", pgMajor: 19 });
      expect(made?.app).toMatch(/^\d+\.\d+\.\d+/);
      if (!isRelease(testInfo)) {
        expect(await boot(page)).toMatchObject({ existing: 0, created: true, store: "opfs", copyId: made?.copyId, repaired: null });
        // persist() once, for the copy just made on disk.
        expect(await page.evaluate(() => (window as unknown as { __e2ePersist: number[] }).__e2ePersist)).toHaveLength(1);
      }

      page = await device.restart();
      const images: string[] = [];
      page.on("request", (request) => {
        if (new URL(request.url()).pathname.endsWith("/demo-db.tar.gz")) images.push(request.url());
      });
      await openApp(page);
      expect(images).toEqual([]);
      expect(await sealOf(page)).toEqual(made);
      // The first frame stays until the page: a line only once the start has taken 1.5 s, never a stop screen.
      const shown = await seen(page);
      expect(shown.filter((entry) => entry.kind === "start-stop" || entry.kind === "start-failed" || entry.kind === "toast")).toEqual([]);
      for (const entry of shown.filter((each) => each.kind === "start-stage")) expect(entry.at).toBeGreaterThanOrEqual(1500);
      if (!isRelease(testInfo)) {
        const opened = await boot(page);
        expect(opened).toMatchObject({ existing: 1, created: false, copyId: made?.copyId, repaired: null, applied: [] });
        expect(opened.checkMs).toBeGreaterThan(0);
        // None at all when the start ended before 1.4 s: its first page prepared, not only its copy open (e2e/start-marks.ts).
        expect(linesOfAQuickStart(opened, shown)).toEqual([]);
        expect(await page.evaluate(() => (window as unknown as { __e2ePersist: number[] }).__e2ePersist)).toEqual([]);
      }
    });
  });

  test("2. an older release's copy is upgraded in place: the later migrations applied, its rows kept, nothing rebuilt", async ({}, testInfo) => {
    await onDevice(testInfo, async (device) => {
      let page = await device.launch();
      // Made empty, as an older release made it: nobody to sign in as, so /team asks for a sign-in.
      // This build can make a copy of no older schema: its opening check holds every copy to this
      // build's catalogue, whose last two tables 0077 adds. So the copy is made with every migration,
      // then taken back to the schema 0076 left, as an older release's copy has it: 0077's two tables
      // and two columns dropped (the column's index and check go with it), and its ledger row deleted.
      await openApp(page, "migrations=upto:77", "Sign in");
      const older = await boot(page);
      expect(older).toMatchObject({ created: true, repaired: null });
      await exec(page, "BEGIN READ WRITE; DROP TABLE certification_windows; DROP TABLE ended_desktop_sessions; ALTER TABLE users DROP COLUMN certification; ALTER TABLE sessions DROP COLUMN client; DELETE FROM uniiverse_migrations WHERE tag LIKE '0077%'; INSERT INTO patches (id, ddragon_version, sort_key) VALUES ('99.1', '99.1.1', 990001), ('99.2', '99.2.1', 990002); COMMIT;");

      page = await device.restart();
      await openApp(page, "", "Sign in");
      const upgraded = await boot(page);
      expect(upgraded.applied).toEqual(["0077"]);
      expect(upgraded).toMatchObject({ created: false, repaired: null, copyId: older.copyId });
      expect(await query<{ id: string }>(page, "SELECT id FROM patches WHERE id LIKE '99.%' ORDER BY id")).toEqual([{ id: "99.1" }, { id: "99.2" }]);
    });
  });

  test("3. an upgrade cut short changes nothing: the next start opens the copy as it was, and runs the upgrade again when asked", async ({ made }, testInfo) => {
    await onDevice(testInfo, async (device) => {
      let page = await device.launch();
      const copyId = (await sealOf(await filesPage(device, page)))?.copyId;
      expect(copyId).toBeTruthy();
      await goto(page, "migrations=extra:e2e-table,e2e-slow");
      await expect(page.getByTestId("start-stage")).toHaveAttribute("data-stage", "updating", { timeout: START_LIMIT });
      await expect(page.getByTestId("start-stage")).toHaveText("Updating your local copy for this version…");
      // Closed while the upgrade runs: its transaction never commits.
      page = await device.restart();
      await openApp(page);
      expect(await boot(page)).toMatchObject({ copyId, repaired: null, applied: [] });
      expect(await query(page, "SELECT to_regclass('public.e2e_t') AS t")).toEqual([{ t: null }]);
      expect(await query(page, "SELECT count(*)::int AS n FROM uniiverse_migrations WHERE tag LIKE 'e2e_%'")).toEqual([{ n: 0 }]);

      page = await device.restart();
      await openApp(page, "migrations=extra:e2e-table,e2e-slow");
      expect(await boot(page)).toMatchObject({ copyId, repaired: null, applied: ["e2e_table", "e2e_slow"] });
    }, { from: made });
  });

  test("4. an upgrade its data blocks replaces the copy, and the next start opens the new one", async ({}, testInfo) => {
    await onDevice(testInfo, async (device) => {
      let page = await device.launch();
      await openApp(page, "migrations=extra:e2e-table");
      const { copyId } = await boot(page);
      await exec(page, "BEGIN READ WRITE; INSERT INTO e2e_t VALUES (NULL); COMMIT;");

      page = await device.restart();
      await openApp(page, "migrations=extra:e2e-table,e2e-not-null");
      await expectReplaced(page, "It couldn't be updated for this version.");
      const replaced = await boot(page);
      expect(replaced).toMatchObject({ created: true, repaired: "cannot-upgrade", applied: ["e2e_table", "e2e_not_null"] });
      expect(replaced.copyId).not.toBe(copyId);

      page = await device.restart();
      await openApp(page, "migrations=extra:e2e-table,e2e-not-null");
      expect(await boot(page)).toMatchObject({ created: false, repaired: null, copyId: replaced.copyId, applied: [] });
      expect((await seen(page)).filter((entry) => entry.kind === "toast")).toEqual([]);
    });
  });

  test("5. a copy another version made is replaced: one a later list made (a downgrade), and one whose applied migration was edited", async ({}, testInfo) => {
    await onDevice(testInfo, async (device) => {
      let page = await device.launch();
      await openApp(page, "migrations=extra:e2e-table");
      const first = (await boot(page)).copyId;

      page = await device.restart();
      await openApp(page);
      await expectReplaced(page, "It was made by a different version of UNIIVERSE.");
      const downgraded = await boot(page);
      expect(downgraded).toMatchObject({ repaired: "incompatible", created: true });
      expect(downgraded.copyId).not.toBe(first);

      page = await device.restart();
      await openApp(page, "migrations=extra:e2e-table");
      expect(await boot(page)).toMatchObject({ copyId: downgraded.copyId, applied: ["e2e_table"], repaired: null });

      page = await device.restart();
      await openApp(page, "migrations=extra:e2e-table-edited");
      await expectReplaced(page, "It was made by a different version of UNIIVERSE.");
      const edited = await boot(page);
      expect(edited).toMatchObject({ repaired: "incompatible", created: true });
      expect(edited.copyId).not.toBe(downgraded.copyId);
    });
  });

  test("6. a state file cut to nothing, or with a line PGlite cannot read, is replaced, and no file of the old copy remains @release", async ({ made }, testInfo) => {
    test.skip(!isRelease(testInfo), RELEASE_ALONE);
    await onDevice(testInfo, async (device) => {
      let page = await device.launch();
      await filesPage(device, page);
      const first = await sealOf(page);
      expect(first?.copyId).toBeTruthy();
      const before = await onDisk(page);
      await writeInCopy(page, ["state.txt"], "");
      await openApp(page);
      await expectReplaced(page, "It was damaged.");
      const second = await sealOf(page);
      expect(second?.copyId).not.toBe(first?.copyId);

      page = await device.restart();
      await filesPage(device, page);
      const after = await onDisk(page);
      // The control check's directory went with the start that made it (M1-LC-1): the copy and its seal alone.
      expect(after.root).toEqual([COPY, SEAL]);
      expect(before.data.length).toBeGreaterThan(100);
      expect(after.data.filter((name) => before.data.includes(name))).toEqual([]);
      await writeInCopy(page, ["state.txt"], "this is not a state line\n", true);
      await openApp(page);
      await expectReplaced(page, "It was damaged.");
      expect((await sealOf(page))?.copyId).not.toBe(second?.copyId);
    }, { from: made });
  });

  test("7. a copy whose pool files are gone is found within seconds, not left waiting, and replaced within its measured limit; one missing a file of its tree too", async ({ made }, testInfo) => {
    await onDevice(testInfo, async (device) => {
      let page = await device.launch();
      await filesPage(device, page);
      const first = (await sealOf(page))?.copyId;
      expect(first).toBeTruthy();
      const { pool } = ahpState((await onDisk(page)).state ?? "");
      expect(await removeData(page, pool)).toBeGreaterThan(0);
      await openApp(page);
      // Without the handle watch, PGlite's file system waits for ever on a pool file it cannot open:
      // the start would stop as stuck 60 s after the worker said it was opening, and never replace it.
      await expectReplaced(page, "It was damaged.");
      await expectPromptReplacement(page, "pool files gone");
      const second = await boot(page);
      expect(second).toMatchObject({ repaired: "damaged" });
      expect(second.copyId).not.toBe(first);

      page = await device.restart();
      await filesPage(device, page);
      const rebuilt = await onDisk(page);
      // The control check's directory went with the start that made it (M1-LC-1): the copy and its seal alone.
      expect(rebuilt.root).toEqual([COPY, SEAL]);
      expect(await removeData(page, [treeFile(rebuilt.state ?? "")])).toBe(1);
      await openApp(page);
      await expectReplaced(page, "It was damaged.");
      await expectPromptReplacement(page, "a file of its tree gone");
      expect((await boot(page)).copyId).not.toBe(second.copyId);
    }, { from: made });
  });

  test("8. a garbled first page of a table is found by the opening check, and the copy replaced", async ({ made }, testInfo) => {
    await onDevice(testInfo, async (device) => {
      let page = await device.launch();
      await openApp(page);
      const { copyId } = await boot(page);
      await garbleRelation(page, "pg_relation_filepath('public.teams')", 4);

      page = await device.restart();
      await openApp(page);
      await expectReplaced(page, "It was damaged.");
      const replaced = await boot(page);
      expect(replaced).toMatchObject({ repaired: "damaged", created: true });
      expect(replaced.copyId).not.toBe(copyId);
    }, { from: made });
  });

  test("9. damage met while the app runs asks to restart: Later keeps the app and the next start replaces the copy; Restart now replaces it at once", async ({ made }, testInfo) => {
    await onDevice(testInfo, async (device) => {
      /** A toasted value whose toast table's pages are garbled behind the running database's back, then read. */
      const damageWhileRunning = async (): Promise<string | null> => {
        let page = device.context.pages()[0] as Page;
        await makeToasted(page);
        // Started again, so the value's pages are on disk alone, not in the database's memory.
        page = await device.restart();
        await openApp(page);
        return damageToasted(page);
      };
      const dialog = (page: Page) => page.getByRole("dialog", { name: "Your local copy needs to be replaced" });

      let page = await device.launch();
      await openApp(page);
      const first = (await boot(page)).copyId;
      expect(await damageWhileRunning()).toMatch(/invalid page|checksum/);
      page = device.context.pages()[0] as Page;
      await expect(dialog(page)).toBeVisible();
      await expect(dialog(page)).toContainText("Restart to replace it.");
      // Marked in the recovery log first, so the next start replaces this copy whatever else it finds.
      expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}") as unknown, RECOVERY_KEY)).toMatchObject({ damaged: { copyId: first, code: "XX001" } });
      await page.getByTestId("copy-later").click();
      await expect(dialog(page)).toHaveCount(0);
      await expect(page.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible();

      page = await device.restart();
      await openApp(page);
      await expectReplaced(page, "It was damaged.");
      const second = await boot(page);
      expect(second).toMatchObject({ repaired: "damaged" });
      expect(second.copyId).not.toBe(first);

      expect(await damageWhileRunning()).toMatch(/invalid page|checksum/);
      page = device.context.pages()[0] as Page;
      await page.getByTestId("copy-restart").click();
      await expect(page.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible({ timeout: START_LIMIT });
      await expectReplaced(page, "It was damaged.");
      const third = await boot(page);
      expect(third).toMatchObject({ repaired: "damaged" });
      expect(third.copyId).not.toBe(second.copyId);
    }, { from: made });
  });

  test("10. a copy whose making was cut short is removed and made again silently, while its line shows", async ({}, testInfo) => {
    await onDevice(testInfo, async (device) => {
      let page = await device.launch();
      await goto(page, "migrations=extra:e2e-slow");
      await expect(page.getByTestId("start-stage")).toHaveText("Setting up your local copy…", { timeout: START_LIMIT });

      page = await device.restart();
      await filesPage(device, page);
      const left = await onDisk(page);
      expect(left.root).toEqual([COPY]);
      await openApp(page);
      expect(await boot(page)).toMatchObject({ created: true, repaired: null });
      expect((await seen(page)).filter((entry) => entry.kind === "toast")).toEqual([]);

      page = await device.restart();
      await filesPage(device, page);
      const made = await onDisk(page);
      expect(made.root).toEqual([COPY, SEAL]);
      expect(made.data.filter((name) => left.data.includes(name))).toEqual([]);
    });
  });

  test("10. a copy whose making was cut short, without its line, is removed and made again silently @release", async ({}, testInfo) => {
    await onDevice(testInfo, async (device) => {
      let page = await device.launch();
      await goto(page);
      // Quit once the worker has begun to fill the copy's directory: long before it is sealed.
      await expect
        .poll(
          () =>
            page.evaluate(async (copy) => {
              try {
                const data = await (await (await navigator.storage.getDirectory()).getDirectoryHandle(copy)).getDirectoryHandle("data");
                let count = 0;
                for await (const _ of (data as unknown as { keys(): AsyncIterable<string> }).keys()) count++;
                return count;
              } catch {
                return 0;
              }
            }, COPY),
          { timeout: START_LIMIT, intervals: [25] },
        )
        .toBeGreaterThan(50);
      // Its worker stopped at once, as the window's end stops it, then the browser quit. Quitting alone
      // took 1.7 s more (Playwright saves the context's trace first), and on Linux the making was
      // often sealed by then: the page's read of data/ waits out the burst of writes, so it sees the
      // files about 2 s before the seal.
      await page.goto("about:blank");

      page = await device.restart();
      await filesPage(device, page);
      const left = await onDisk(page);
      expect(left.root).toEqual([COPY]);
      await openApp(page);
      const sealed = await sealOf(page);
      expect(sealed?.copyId).toBeTruthy();
      expect((await seen(page)).filter((entry) => entry.kind === "toast" || entry.kind === "start-stop")).toEqual([]);

      page = await device.restart();
      await filesPage(device, page);
      const made = await onDisk(page);
      expect(made.root).toEqual([COPY, SEAL]);
      expect(made.data.filter((name) => left.data.includes(name))).toEqual([]);
      await openApp(page);
      expect(await sealOf(page)).toEqual(sealed);
    });
  });

  for (const held of ["its state.txt", "one of its pool files", "a file of its tree"] as const) {
    test(`11. a copy is in use, never damaged, while another window holds ${held}: Try again opens it once it is let go`, async ({ made }, testInfo) => {
      await onDevice(testInfo, async (device) => {
        const page = await device.launch();
        const files = await filesPage(device);
        const copyId = (await sealOf(files))?.copyId;
        expect(copyId).toBeTruthy();
        const state = (await onDisk(files)).state ?? "";
        const path = held === "its state.txt" ? ["state.txt"] : ["data", held === "one of its pool files" ? poolFile(state) : treeFile(state)];
        expect(await hold(files, path)).toBe("held");
        await goto(page);
        const stop = await stopsWith(page, "busy");
        await expect(stop.getByRole("heading", { level: 1 })).toHaveText("Your local copy is in use");
        expect((await seen(page)).filter((entry) => entry.kind === "start-stage" && entry.detail?.startsWith("replacing"))).toEqual([]);
        expect(await sealOf(page)).toMatchObject({ copyId });

        expect(await release(files)).toBe("released");
        await stop.getByRole("button", { name: "Try again" }).click();
        await expect(page.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible({ timeout: START_LIMIT });
        expect(await boot(page)).toMatchObject({ copyId, repaired: null, created: false });
        expect(await query(page, "SELECT count(*)::int > 0 AS some FROM players")).toEqual([{ some: true }]);
      }, { from: made });
    });
  }

  test("12. a second window of the app finds the copy in use; once the first closes, Try again opens it", async ({ made }, testInfo) => {
    await onDevice(testInfo, async (device) => {
      const first = await device.launch();
      await openApp(first);
      const { copyId } = await boot(first);

      const second = await device.context.newPage();
      await goto(second);
      const stop = await stopsWith(second, "busy");
      await first.close();
      await stop.getByRole("button", { name: "Try again" }).click();
      await expect(second.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible({ timeout: START_LIMIT });
      expect(await boot(second)).toMatchObject({ copyId, repaired: null });
    }, { from: made });
  });

  test("13. a rebuild and a Repair remove the copy alone: the origin's other files, folders, databases and keys stay @release", async ({ made }, testInfo) => {
    test.skip(!isRelease(testInfo), RELEASE_ALONE);
    await onDevice(testInfo, async (device) => {
      const extras = (page: Page) =>
        page.evaluate(async () => {
          const root = await navigator.storage.getDirectory();
          const read = async (dir: FileSystemDirectoryHandle, name: string) => {
            try {
              return await (await (await dir.getFileHandle(name)).getFile()).text();
            } catch {
              return null;
            }
          };
          let inside: string | null = null;
          try {
            inside = await read(await root.getDirectoryHandle("e2e-beside-folder"), "inside.txt");
          } catch {
            inside = null;
          }
          const record = await new Promise<unknown>((resolve) => {
            const open = indexedDB.open("e2e-beside");
            open.onupgradeneeded = () => {
              open.transaction?.abort();
              resolve(null);
            };
            open.onerror = () => resolve(null);
            open.onsuccess = () => {
              const db = open.result;
              if (!db.objectStoreNames.contains("items")) {
                db.close();
                return resolve(null);
              }
              const get = db.transaction("items").objectStore("items").get(1);
              get.onsuccess = () => {
                resolve(get.result ?? null);
                db.close();
              };
              get.onerror = () => resolve(null);
            };
          });
          return { file: await read(root, "e2e-beside.txt"), inside, record, key: localStorage.getItem("e2e-beside") };
        });
      const kept = { file: "a file beside the copy", inside: "a file in a folder beside the copy", record: { id: 1, text: "a record" }, key: "a key" };

      let page = await device.launch();
      await filesPage(device, page);
      const first = await sealOf(page);
      expect(first?.copyId).toBeTruthy();
      await page.evaluate(async (values) => {
        const root = await navigator.storage.getDirectory();
        const write = async (dir: FileSystemDirectoryHandle, name: string, text: string) => {
          const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
          await writable.write(text);
          await writable.close();
        };
        await write(root, "e2e-beside.txt", values.file);
        await write(await root.getDirectoryHandle("e2e-beside-folder", { create: true }), "inside.txt", values.inside);
        await new Promise<void>((resolve, reject) => {
          const open = indexedDB.open("e2e-beside", 1);
          open.onupgradeneeded = () => open.result.createObjectStore("items", { keyPath: "id" });
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const transaction = open.result.transaction("items", "readwrite");
            transaction.objectStore("items").put(values.record);
            transaction.oncomplete = () => {
              open.result.close();
              resolve();
            };
            transaction.onerror = () => reject(transaction.error);
          };
        });
        localStorage.setItem("e2e-beside", values.key);
      }, kept);
      expect(await extras(page)).toEqual(kept);

      // A rebuild: the state file cut to nothing.
      page = await device.restart();
      await filesPage(device, page);
      await writeInCopy(page, ["state.txt"], "");
      await openApp(page);
      await expectReplaced(page, "It was damaged.");
      const second = await sealOf(page);
      expect(second?.copyId).not.toBe(first?.copyId);
      expect(await extras(page)).toEqual(kept);

      // A Repair: with a second rebuild in the log, the next damage stops at the limit, whose Repair replaces the copy.
      page = await device.restart();
      await filesPage(device, page);
      await page.evaluate(({ key }) => {
        const log = JSON.parse(localStorage.getItem(key) ?? "{}") as { rebuilds?: number[] };
        localStorage.setItem(key, JSON.stringify({ ...log, rebuilds: [...(log.rebuilds ?? []), Date.now() - 1000] }));
      }, { key: RECOVERY_KEY });
      await writeInCopy(page, ["state.txt"], "");
      await goto(page);
      const stop = await stopsWith(page, "limit");
      await stop.getByRole("button", { name: "Repair" }).click();
      await expect(page.getByRole("heading", { level: 1, name: FIRST_PAGE })).toBeVisible({ timeout: START_LIMIT });
      await expectReplaced(page, "You chose Repair.");
      expect((await sealOf(page))?.copyId).not.toBe(second?.copyId);
      expect(await extras(page)).toEqual(kept);
    }, { from: made });
  });

  test("14. at the limit, more damage stops with nothing deleted; Repair replaces the copy past it", async ({ made }, testInfo) => {
    await onDevice(testInfo, async (device) => {
      let page = await device.launch();
      await openApp(page);
      const { copyId } = await boot(page);
      await page.evaluate(({ key, log }) => localStorage.setItem(key, log), { key: RECOVERY_KEY, log: RECOVERY([Date.now() - 120_000, Date.now() - 60_000]) });
      await exec(page, "BEGIN READ WRITE; DROP TABLE uniiverse_migrations; COMMIT;");

      page = await device.restart();
      const files = await filesPage(device);
      const before = await onDisk(files);
      await goto(page);
      const stop = await stopsWith(page, "limit");
      await expect(stop.getByRole("heading", { level: 1 })).toHaveText("Your local copy needs to be replaced again");
      await expect(stop.getByRole("button", { name: "Try again" })).toBeVisible();
      await expect(stop.getByRole("button", { name: "Repair" })).toBeVisible();
      // Read once the stopped start's worker has let go of the files. Nothing deleted: the seal kept,
      // and every file gone from data/ one PGlite trimmed from its own pool as the copy opened (the
      // dropped ledger's files), none deleted by the start.
      const after = await settled(() => onDisk(files));
      expect(after.root).toEqual([COPY, SEAL]);
      expect(after.seal).toEqual(before.seal);
      expect(before.data.length).toBeGreaterThan(100);
      const gone = before.data.filter((name) => !after.data.includes(name));
      expect(gone.filter((name) => !trimmedByPGlite(after.state ?? "").includes(name))).toEqual([]);

      await stop.getByRole("button", { name: "Repair" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible({ timeout: START_LIMIT });
      await expectReplaced(page, "You chose Repair.");
      const repaired = await boot(page);
      expect(repaired).toMatchObject({ repaired: "member", created: true });
      expect(repaired.copyId).not.toBe(copyId);
    }, { from: made });
  });

  test("15. a full disk stops the making of a copy, the opening of one and its upgrade, with the disk-space screen: nothing is replaced, nothing loops", async ({}, testInfo) => {
    await onDevice(testInfo, async (device) => {
      /**
       * The origin's quota set at what it uses, plus `margin` (Chromium's own override, through the
       * DevTools protocol, until the context closes). The private file system's access handles obey it;
       * navigator.storage.estimate() does not show it (Chromium 158), so the stop rests on the refused
       * writes alone.
       */
      const fillDisk = async (page: Page, margin: number) => {
        const { usage = 0 } = await page.evaluate(() => navigator.storage.estimate());
        const cdp = await device.context.newCDPSession(page);
        await cdp.send("Storage.overrideQuotaForOrigin", { origin: new URL(device.baseURL).origin, quotaSize: usage + margin });
      };
      /** The stage Copy details names. */
      const stageOf = async (stop: Locator) => {
        await stop.getByText("Details", { exact: true }).click();
        await stop.getByRole("button", { name: "Copy details" }).click();
        await expect(stop.getByRole("status")).toHaveText("Copied");
        const copied = await stop.page().evaluate(() => (window as unknown as { __e2eClipboard: string[] }).__e2eClipboard);
        return (copied.at(-1) ?? "").split("\n").find((line) => line.startsWith("Stage: "));
      };
      const replacing = async (page: Page) => (await seen(page)).filter((entry) => entry.kind === "start-stage" && entry.detail?.startsWith("replacing"));

      // Making a copy: the image does not fit.
      let page = await device.launch();
      await filesPage(device, page);
      await fillDisk(page, 1024 * 1024);
      await goto(page);
      let stop = await stopsWith(page, "storage-full");
      await expect(stop.getByRole("heading", { level: 1 })).toHaveText("There isn't enough free disk space");
      // A first start: there was no copy, so the screen never says one was kept (7O-UNCHANGED).
      await expect(stop.getByText("UNIIVERSE needs space to set up your local copy. Free up some space, then try again.", { exact: true })).toBeVisible();
      await expect(stop).not.toContainText("has not been changed");
      // It stays: no second try, no other screen.
      await page.waitForTimeout(3000);
      const shown = (await seen(page)).filter((entry) => entry.kind !== "toast");
      expect(shown.at(-1)).toMatchObject({ kind: "start-stop", detail: "storage-full" });
      expect(shown.filter((entry) => entry.kind === "start-stop")).toHaveLength(1);
      expect(await stageOf(stop)).toBe("Stage: create");

      // Opening a copy on a full disk: PostgreSQL cannot start, which is not damage. The copy is kept.
      page = await device.restart();
      await openApp(page);
      const made = await sealOf(page);
      page = await device.restart();
      await filesPage(device, page);
      await fillDisk(page, 0);
      await goto(page, "migrations=extra:e2e-table");
      stop = await stopsWith(page, "storage-full");
      await expect(stop.getByText("Free up some space, then try again. Your local copy has not been changed.", { exact: true })).toBeVisible();
      expect(await stageOf(stop)).toBe("Stage: open");
      expect(await replacing(page)).toEqual([]);
      expect(await sealOf(page)).toEqual(made);

      // The disk fills while the upgrade runs (the quota set once its line shows, while e2e-slow waits;
      // the rows it writes next need new space): the upgrade stops, changes nothing, and runs once there
      // is space.
      page = await device.restart();
      await goto(page, "migrations=extra:e2e-slow,e2e-table");
      await expect(page.getByTestId("start-stage")).toHaveAttribute("data-stage", "updating", { timeout: START_LIMIT });
      await fillDisk(page, 0);
      stop = await stopsWith(page, "storage-full");
      expect(await stageOf(stop)).toBe("Stage: migrate");
      expect(await replacing(page)).toEqual([]);
      expect(await sealOf(page)).toEqual(made);

      page = await device.restart();
      await openApp(page, "migrations=extra:e2e-slow,e2e-table");
      expect(await boot(page)).toMatchObject({ copyId: made?.copyId, repaired: null, created: false, applied: ["e2e_slow", "e2e_table"] });
    });
  });

  test("16. the start screen shows nothing before 1.5 s, then the stage, then the notice at 15 s", async ({ made }, testInfo) => {
    await onDevice(testInfo, async (device) => {
      const page = await device.launch();
      // The page's clock, paused: its timers run only as the test moves it; the worker keeps real time.
      await page.clock.install({ time: new Date("2026-12-11T09:00:00Z") });
      await page.clock.pauseAt(new Date("2026-12-11T09:00:05Z"));
      await goto(page, "migrations=extra:e2e-slow");
      const line = page.getByTestId("start-stage");
      await page.clock.runFor(1499);
      await expect(page.getByTestId("first-frame")).toBeVisible();
      await expect(line).toHaveCount(0);
      await page.clock.runFor(1);
      await expect(line).toBeVisible();
      await expect(line).toHaveAttribute("data-stage", "updating");
      await expect(line).toHaveText("Updating your local copy for this version…");
      await expect(page.getByTestId("start-slow")).toHaveCount(0);
      await page.clock.runFor(13_500);
      await expect(page.getByTestId("start-slow")).toHaveText("This is taking longer than usual. UNIIVERSE is still working.");
      await page.clock.resume();
      await expect(page.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible({ timeout: START_LIMIT });
      await expect(line).toHaveCount(0);
    }, { from: made });
  });

  test("16. Copy details copies the allowlist alone: no message, path, name or copy id", async ({ made }, testInfo) => {
    await onDevice(testInfo, async (device) => {
      const page = await device.launch();
      const copyId = (await sealOf(await filesPage(device, page)))?.copyId;
      expect(copyId).toBeTruthy();
      await goto(page, "migrations=extra:e2e-broken");
      const stop = await stopsWith(page, "app-broken");
      await stop.getByText("Details", { exact: true }).click();
      await stop.getByRole("button", { name: "Copy details" }).click();
      await expect(stop.getByRole("status")).toHaveText("Copied");
      const [copied] = await page.evaluate(() => (window as unknown as { __e2eClipboard: string[] }).__e2eClipboard);
      const lines = (copied ?? "").split("\n");
      expect(lines[0]).toBe("UNIIVERSE start details");
      const labels = ["App version", "PGlite", "PostgreSQL", "Engine", "Persistent storage", "Stopped as", "Stage", "Error", "SQLSTATE", "Routine", "Migration", "Copy age (days)", "Rebuilds in 24 hours", "Opening check (ms)"];
      for (const each of lines.slice(1)) expect(labels.some((label) => each.startsWith(`${label}: `)), each).toBe(true);
      expect(lines).toContain("Stopped as: app-broken");
      expect(lines).toContain("SQLSTATE: 42P01");
      // What the database said (a relation's name) and which copy it was stay out of it.
      expect(copied).not.toContain("e2e_missing");
      expect(copied).not.toContain("does not exist");
      expect(copied).not.toContain(copyId ?? "no copy id");
    }, { from: made });
  });
});

/*
  The start screen and the notices as a member sees them, at the window's minimum size and at a
  desktop's, at device scales 1 and 2: every stage line, every stop screen, the toast and the dialog.
  They are written to the test's output folder to be looked at (K22). The stops a real copy cannot
  be brought to on demand (out of memory, a full disk, unreadable storage, an unknown failure, a
  hang) come from a stand-in for the database worker that reports them as the real one would.
*/
const SIZES = [
  [768, 520],
  [1440, 900],
] as const;

async function shoot(page: Page, testInfo: TestInfo, scene: string, scale: number): Promise<void> {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: testInfo.outputPath(`${scene}-${width}x${height}@${scale}x.png`) });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

const WORKER_SCRIPT = /\/assets\/db\.worker-[\w-]+\.js$/;

/** Answers the database worker's script with a stand-in that posts these messages and nothing else. */
async function standInWorker(page: Page, messages: object[]): Promise<() => Promise<void>> {
  const body = messages.map((message) => `postMessage(${JSON.stringify(message)});`).join("\n");
  const handler = (route: Route) => route.fulfill({ contentType: "text/javascript", body, headers: { "cache-control": "no-store" } });
  await page.route(WORKER_SCRIPT, handler);
  return () => page.unroute(WORKER_SCRIPT, handler);
}

const stage = (name: string) => ({ type: "uniiverse:db-stage", stage: name });
const failed = (name: string, message: string) => ({ type: "uniiverse:db-failed", stage: "open", name, message });

for (const scale of [1, 2]) {
  test(`16. the start screen and the notices, at 768x520 and 1440x900, device scale ${scale}`, async ({ made }, testInfo) => {
    test.setTimeout(300_000);
    await onDevice(
      testInfo,
      async (device) => {
        let page = await device.launch();

        // Stops the worker reports.
        for (const [scene, messages, reason] of [
          ["stop-resources", [stage("opening"), failed("RangeError", "WebAssembly.Memory(): could not allocate memory")], "resources"],
          ["stop-storage-full", [stage("opening"), failed("QuotaExceededError", "The quota has been exceeded.")], "storage-full"],
          ["stop-storage-unavailable", [stage("opening"), failed("NotReadableError", "The file could not be read.")], "storage-unavailable"],
          ["stop-unknown", [stage("opening"), failed("TypeError", "Something no row names.")], "unknown"],
          ["stop-busy", [stage("opening"), failed("NoModificationAllowedError", "Access Handles cannot be created if there is another open Access Handle.")], "busy"],
        ] as const) {
          const restore = await standInWorker(page, [...messages]);
          await goto(page);
          await stopsWith(page, reason);
          await shoot(page, testInfo, scene, scale);
          await restore();
        }
        // Lines from a worker that says where it is and goes no further.
        for (const [scene, messages, text] of [
          ["line-setting-up", [stage("creating")], "Setting up your local copy…"],
          ["line-updating", [stage("opening"), stage("updating")], "Updating your local copy for this version…"],
        ] as const) {
          const restore = await standInWorker(page, [...messages]);
          await goto(page);
          await expect(page.getByTestId("start-stage")).toHaveText(text, { timeout: START_LIMIT });
          await shoot(page, testInfo, scene, scale);
          await restore();
        }
        // An opening that never ends, on the page's clock: its line at 1.5 s, the notice at 15 s, then the
        // watchdog's stop 60 s after the worker said it was opening. The stand-in says so as it starts,
        // before the clock moves, but the window hears it from another thread, at the latest while the
        // clock's first 1.5 s run: the stop is due between 60 and 61.5 s, so not at 59 s, and by 62 s.
        {
          await standInWorker(page, [stage("opening")]);
          await page.goto("about:blank");
          await page.clock.install({ time: new Date("2026-12-11T09:00:00Z") });
          await page.clock.pauseAt(new Date("2026-12-11T09:00:05Z"));
          const worker = page.waitForEvent("worker");
          await goto(page);
          await (await worker).evaluate(() => undefined);
          await page.clock.runFor(1500);
          await expect(page.getByTestId("start-stage")).toHaveText("Opening your local copy…");
          await shoot(page, testInfo, "line-opening", scale);
          await page.clock.runFor(13_500);
          await expect(page.getByTestId("start-slow")).toBeVisible();
          await shoot(page, testInfo, "line-slow", scale);
          await page.clock.runFor(44_000);
          await expect(page.getByTestId("start-stop")).toHaveCount(0);
          await page.clock.runFor(3000);
          await stopsWith(page, "stuck");
          await shoot(page, testInfo, "stop-stuck", scale);
        }

        // A web view with no private file system.
        page = await device.restart();
        const bare = await device.context.newPage();
        await bare.addInitScript(() => Object.defineProperty(StorageManager.prototype, "getDirectory", { value: undefined }));
        await goto(bare);
        await stopsWith(bare, "unsupported");
        await shoot(bare, testInfo, "stop-unsupported", scale);
        await bare.close();

        // A build that cannot prepare the copy, with its details open.
        await goto(page, "migrations=extra:e2e-broken");
        const broken = await stopsWith(page, "app-broken");
        await shoot(page, testInfo, "stop-app-broken", scale);
        await broken.getByText("Details", { exact: true }).click();
        await broken.getByRole("button", { name: "Copy details" }).click();
        await expect(broken.getByRole("status")).toHaveText("Copied");
        await shoot(page, testInfo, "stop-app-broken-details", scale);

        // A damaged copy replaced, its control check and new copy slowed: the line while it is, then the toast.
        await openApp(page, "", "Team Hub");
        await exec(page, "BEGIN READ WRITE; DROP TABLE uniiverse_migrations; COMMIT;");
        await goto(page, "migrations=extra:e2e-slow");
        await expect(page.getByTestId("start-stage")).toHaveAttribute("data-stage", "replacing-damaged", { timeout: START_LIMIT });
        await shoot(page, testInfo, "line-replacing", scale);
        await expect(page.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible({ timeout: START_LIMIT });
        await expect(replacedToast(page)).toBeVisible();
        await shoot(page, testInfo, "toast-replaced", scale);

        // Damage met while the app runs: the dialog. Its mark makes the next start a rebuild, past the limit with one more logged.
        await makeToasted(page);
        page = await device.restart();
        await openApp(page, "migrations=extra:e2e-slow", "Team Hub");
        expect(await damageToasted(page)).toMatch(/invalid page|checksum/);
        await expect(page.getByRole("dialog", { name: "Your local copy needs to be replaced" })).toBeVisible();
        await shoot(page, testInfo, "dialog-damaged", scale);
        await page.getByTestId("copy-later").click();
        await page.evaluate(({ key }) => {
          const log = JSON.parse(localStorage.getItem(key) ?? "{}") as { rebuilds?: number[] };
          localStorage.setItem(key, JSON.stringify({ ...log, rebuilds: [...(log.rebuilds ?? []), Date.now() - 1000] }));
        }, { key: RECOVERY_KEY });
        page = await device.restart();
        await goto(page, "migrations=extra:e2e-slow");
        await stopsWith(page, "limit");
        await shoot(page, testInfo, "stop-limit", scale);
      },
      { from: made, deviceScaleFactor: scale },
    );
  });
}
