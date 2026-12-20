// @ts-check
/*
  The native check's clock (kickoff answer 5.3, added after 9ab's wiring; PLAN-phase9.md 9ab): one
  advance moves both the shell's clocks and the page's, so that a check sees the connection state's
  10-minute grace end (SY14, 9ac) without a real wait, in the WebDriver builds alone. Its unit test is
  scripts/native-check-clock.test.ts.

  The shell's half is a file only the harness writes (src-tauri/src/clock_steps.rs). A WebDriver build
  reads it while it runs when CLOCK_VARIABLE in its environment names it. Each step is one line,
  "<step> <offset in ms>": a step counter and the total offset since the launch, never a difference.
  The harness writes it to a temporary file and renames that into place (writeStep); the shell moves
  both connection clocks to the total and acknowledges the step's number in "<file>.ack"
  (waitForAck). No command and no capability: the page reaches nothing of it, and a release shell
  holds none of its names (the release scan's check k, HOOK_MARKERS).

  The page's half lives here, not in the app. pageClockScript is a script that runs before the page's
  own in every new document (Page.addScriptToEvaluateOnNewDocument, over the DevTools protocol on the
  port the WebDriver build opens, as 8a's fallback reaches it: openPageClock). It offsets Date and
  performance.now, and fires the timers that fall due when it advances (Runtime.evaluate). It is the
  page's own global's alone: a worker's clock and timers are its own. Its global (PAGE_CLOCK) is in no
  file of the release build (the release scan's check d).

  One advance (advanceBoth): the step written, its acknowledgement awaited within ACK_WITHIN, and only
  then the page's clock moved by the same amount. Without the acknowledgement the page's clock stays,
  and the advance fails: the two halves are no longer in step, and the check relaunches.

  It prints nothing. What it returns names steps, offsets and counts: never a path.
*/
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { CDP_WITHIN, pageTarget } from "./native-check-attach.mjs";

/** The variable that names the step file in a WebDriver build's environment (src-tauri/src/clock_steps.rs, CLOCK_VARIABLE). */
export const CLOCK_VARIABLE = "UNIIVERSE_CLOCK_STEPS";
/** The page clock's global, in no file of the release build (build/release-scan.mjs, TEST_MARKERS). */
export const PAGE_CLOCK = "__nativeCheckClock";
/** The acknowledgement file: the step file's name with this added (clock_steps.rs, ACK_SUFFIX). */
export const ACK_SUFFIX = ".ack";
/** The step's temporary file, renamed onto the step file. */
export const STEP_TEMPORARY_SUFFIX = ".tmp";
/** How long an advance waits for the shell's acknowledgement: the shell reads the file every 100 ms. */
export const ACK_WITHIN = 10_000;
/** How often the acknowledgement is looked for. */
export const ACK_EVERY = 25;
/** How often a rename Windows refuses for a moment (a reader holds the file) is tried, and how far apart. */
export const RENAME_TRIES = 40;
export const RENAME_EVERY = 25;

const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));
const seconds = (/** @type {number} */ ms) => `${Number((ms / 1000).toFixed(1))} s`;

/**
 * A step's line: the step, from 1, and the total offset in milliseconds since the launch.
 * @param {number} step
 * @param {number} totalMs
 */
export function stepLine(step, totalMs) {
  if (!Number.isSafeInteger(step) || step < 1) throw new RangeError(`a step is a whole number from 1, not ${step}`);
  if (!Number.isSafeInteger(totalMs) || totalMs < 0) throw new RangeError(`an offset is a whole number of milliseconds from 0, not ${totalMs}`);
  return `${step} ${totalMs}\n`;
}

/** @param {string} file */
export const ackFileOf = (file) => `${file}${ACK_SUFFIX}`;

/**
 * Writes a step as the shell expects it: its line to `<file>.tmp`, then renamed onto `file`, so that
 * the shell never reads half of one. A rename refused for a moment (EPERM, EACCES or EBUSY: on Windows
 * while the shell reads the file) is tried again, RENAME_TRIES times at most.
 * @param {string} file
 * @param {number} step
 * @param {number} totalMs
 * @param {{ write?: (path: string, text: string) => void, rename?: (from: string, to: string) => void, tries?: number, every?: number }} [io]
 */
export async function writeStep(file, step, totalMs, { write = writeFileSync, rename = renameSync, tries = RENAME_TRIES, every = RENAME_EVERY } = {}) {
  const temporary = `${file}${STEP_TEMPORARY_SUFFIX}`;
  write(temporary, stepLine(step, totalMs));
  for (let attempt = 1; ; attempt += 1) {
    try {
      rename(temporary, file);
      return;
    } catch (error) {
      const code = /** @type {NodeJS.ErrnoException} */ (error)?.code;
      if (!["EPERM", "EACCES", "EBUSY"].includes(code ?? "") || attempt >= tries) throw new Error(`step ${step} could not be put in place (${code ?? "error"}, after ${attempt} tries)`);
      await sleep(every);
    }
  }
}

/**
 * The step an acknowledgement file holds: its digits and one line ending at most. Null for a missing,
 * unreadable or malformed file.
 * @param {string} path
 * @returns {number | null}
 */
export function readAck(path) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return null;
  }
  const digits = /^(\d{1,16})(?:\r?\n)?$/.exec(text)?.[1];
  const step = digits === undefined ? NaN : Number(digits);
  return Number.isSafeInteger(step) ? step : null;
}

/**
 * Waits for the shell's acknowledgement of `step` (or of a later one), `within` at most.
 * @param {string} file the step file
 * @param {number} step
 * @param {{ within?: number, every?: number, read?: (path: string) => number | null }} [options]
 * @returns {Promise<{ ok: true, ms: number } | { ok: false, why: string, ms: number }>}
 */
export async function waitForAck(file, step, { within = ACK_WITHIN, every = ACK_EVERY, read = readAck } = {}) {
  const started = Date.now();
  for (;;) {
    const acked = read(ackFileOf(file));
    const ms = Date.now() - started;
    if (acked !== null && acked >= step) return { ok: true, ms };
    if (ms >= within) return { ok: false, why: acked === null ? `no acknowledgement of step ${step} in ${seconds(within)}` : `step ${acked} acknowledged, not step ${step}, after ${seconds(within)}`, ms };
    await sleep(Math.min(every, within - ms));
  }
}

/**
 * Removes a step file, its acknowledgement and their temporary files, so that no later launch reads
 * them and no old acknowledgement answers a new step.
 * @param {string} file
 */
export function removeStepFiles(file) {
  for (const path of [file, `${file}${STEP_TEMPORARY_SUFFIX}`, ackFileOf(file), `${ackFileOf(file)}.tmp`]) {
    rmSync(path, { force: true, maxRetries: 5, retryDelay: 100 });
  }
}

/**
 * The shell's half, for one launch whose CLOCK_VARIABLE names `file`: its steps from 1 and its total
 * offset. What an earlier launch left there is removed first.
 * @param {string} file
 * @param {{ within?: number }} [options]
 */
export function shellClock(file, { within = ACK_WITHIN } = {}) {
  removeStepFiles(file);
  let step = 0;
  let total = 0;
  return {
    get step() {
      return step;
    },
    get total() {
      return total;
    },
    /**
     * Moves the shell's clocks `ms` further: the next step written with the new total, and its
     * acknowledgement awaited. Throws when it does not come; the total then stays, and the step's
     * number is not used again.
     * @param {number} ms
     * @returns {Promise<{ step: number, total: number, ackMs: number }>}
     */
    async advance(ms) {
      if (!Number.isSafeInteger(ms) || ms < 0) throw new RangeError(`an advance is a whole number of milliseconds from 0, not ${ms}`);
      step += 1;
      const next = total + ms;
      await writeStep(file, step, next);
      const acked = await waitForAck(file, step, { within });
      if (!acked.ok) throw new Error(`the shell did not take step ${step}: ${acked.why}`);
      total = next;
      return { step, total, ackMs: acked.ms };
    },
    /** Removes the step file and its acknowledgement (removeStepFiles). */
    remove() {
      removeStepFiles(file);
    },
  };
}

/**
 * The page clock, installed in `scope` (the page's global object) as `name`, `initialMs` ahead of the
 * real clocks. pageClockScript sends its source to the page, so it uses nothing from outside its own
 * body. Installing it twice keeps the first; its global is not enumerable.
 *
 * - `Date.now()`, `new Date()` with no argument, `Date()` and `performance.now()` read the offset
 *   later. A date made from a value is that value's.
 * - A timer given a function is the clock's own: due at the page clock's time plus its delay (whole
 *   milliseconds, from 0 to 2^31 - 1), it waits on a real timer for what is left of it, and fires
 *   when that timer does or when an advance passes its time, whichever comes first. A timer given a
 *   string of code is the real one's.
 * - `advance(ms)` moves the offset, fires each timer already due, once, in the order they fall due
 *   (an interval once, then due again an interval later), and sets every other's real timer to what
 *   is left of it. An error a timer throws is reported, as a real timer's is, and the others fire.
 *   Its answer: the offset, and how many timers fired.
 * @param {any} scope
 * @param {string} name
 * @param {number} initialMs
 */
export function installPageClock(scope, name, initialMs) {
  if (Object.prototype.hasOwnProperty.call(scope, name)) return scope[name];
  const longest = 2_147_483_647;
  const RealDate = scope.Date;
  const performance = scope.performance;
  const realNow = performance.now.bind(performance);
  const realSetTimeout = scope.setTimeout.bind(scope);
  const realClearTimeout = scope.clearTimeout.bind(scope);
  const realSetInterval = scope.setInterval.bind(scope);
  const realClearInterval = scope.clearInterval.bind(scope);
  const report =
    typeof scope.reportError === "function"
      ? scope.reportError.bind(scope)
      : (/** @type {unknown} */ error) =>
          realSetTimeout(() => {
            throw error;
          }, 0);
  let offset = initialMs;
  /** The page's monotonic clock: performance.now()'s. */
  const pageNow = () => realNow() + offset;
  const dateNow = () => RealDate.now() + offset;

  /**
   * @param {...unknown} args
   * @this {unknown}
   */
  function ClockDate(...args) {
    if (!new.target) return new RealDate(dateNow()).toString();
    return Reflect.construct(RealDate, args.length === 0 ? [dateNow()] : args, new.target);
  }
  ClockDate.prototype = RealDate.prototype;
  Object.defineProperty(ClockDate, "name", { value: "Date" });
  Object.defineProperty(ClockDate, "length", { value: 7 });
  for (const [key, value] of [
    ["now", dateNow],
    ["parse", RealDate.parse],
    ["UTC", RealDate.UTC],
  ]) {
    Object.defineProperty(ClockDate, key, { value, writable: true, configurable: true });
  }

  /** @type {Map<number, { due: number, handler: Function, args: unknown[], every: number | null, real: unknown }>} */
  const timers = new Map();
  let nextId = 0x40000000;
  const delayOf = (/** @type {unknown} */ delay) => {
    const ms = Number(delay);
    return Number.isFinite(ms) && ms > 0 ? Math.min(Math.floor(ms), longest) : 0;
  };
  /** @param {number} id @param {{ due: number, real: unknown }} timer */
  const arm = (id, timer) => {
    timer.real = realSetTimeout(() => fire(id), Math.max(0, Math.ceil(timer.due - pageNow())));
  };
  /** @param {number} id */
  const fire = (id) => {
    const timer = timers.get(id);
    if (!timer) return false;
    realClearTimeout(timer.real);
    if (timer.every === null) timers.delete(id);
    else {
      timer.due = pageNow() + timer.every;
      arm(id, timer);
    }
    try {
      timer.handler.apply(scope, timer.args);
    } catch (error) {
      report(error);
    }
    return true;
  };
  /** @param {Function} handler @param {unknown} delay @param {unknown[]} args @param {boolean} repeat */
  const add = (handler, delay, args, repeat) => {
    const wait = delayOf(delay);
    const id = nextId++;
    const timer = { due: pageNow() + wait, handler, args, every: repeat ? wait : null, real: undefined };
    timers.set(id, timer);
    arm(id, timer);
    return id;
  };
  /** @param {unknown} id @param {(id: unknown) => void} realClear */
  const clear = (id, realClear) => {
    const timer = typeof id === "number" ? timers.get(id) : undefined;
    if (timer) {
      timers.delete(/** @type {number} */ (id));
      realClearTimeout(timer.real);
    } else realClear(id);
  };
  const clockTimers = {
    /** @param {unknown} handler @param {unknown} [delay] @param {...unknown} args */
    setTimeout(handler, delay, ...args) {
      return typeof handler === "function" ? add(handler, delay, args, false) : realSetTimeout(handler, delay, ...args);
    },
    /** @param {unknown} handler @param {unknown} [delay] @param {...unknown} args */
    setInterval(handler, delay, ...args) {
      return typeof handler === "function" ? add(handler, delay, args, true) : realSetInterval(handler, delay, ...args);
    },
    /** @param {unknown} [id] */
    clearTimeout(id) {
      clear(id, realClearTimeout);
    },
    /** @param {unknown} [id] */
    clearInterval(id) {
      clear(id, realClearInterval);
    },
  };

  /** @param {number} ms */
  const advance = (ms) => {
    if (!Number.isSafeInteger(ms) || ms < 0) throw new RangeError(`an advance is a whole number of milliseconds from 0, not ${ms}`);
    offset += ms;
    const now = pageNow();
    const due = [...timers]
      .filter(([, timer]) => timer.due <= now)
      .sort(([a, x], [b, y]) => x.due - y.due || a - b)
      .map(([id]) => id);
    let fired = 0;
    for (const id of due) if (fire(id)) fired += 1;
    for (const [id, timer] of timers) {
      if (due.includes(id)) continue;
      realClearTimeout(timer.real);
      arm(id, timer);
    }
    return { offset, fired };
  };
  const clock = Object.freeze({ advance, offset: () => offset, pending: () => timers.size });
  Object.defineProperty(scope, name, { value: clock, enumerable: false, writable: false, configurable: false });
  for (const [key, value] of Object.entries({ Date: ClockDate, ...clockTimers })) {
    const enumerable = Object.getOwnPropertyDescriptor(scope, key)?.enumerable ?? false;
    Object.defineProperty(scope, key, { value, writable: true, configurable: true, enumerable });
  }
  Object.defineProperty(performance, "now", { value: () => pageNow(), writable: true, configurable: true });
  return clock;
}

/**
 * The page clock's script, `totalMs` ahead: installPageClock's own source, run on the page's global.
 * @param {number} totalMs
 */
export function pageClockScript(totalMs) {
  if (!Number.isSafeInteger(totalMs) || totalMs < 0) throw new RangeError(`an offset is a whole number of milliseconds from 0, not ${totalMs}`);
  return `(${installPageClock.toString()})(globalThis, ${JSON.stringify(PAGE_CLOCK)}, ${totalMs});`;
}

/**
 * A DevTools protocol session on one page's socket: commands answered in order of their ids, and the
 * next event of a name. Every wait ends at `within`; closing the socket fails what still waits.
 * @param {string} url
 * @param {{ within: number, WebSocket: typeof WebSocket }} options
 */
async function cdpSession(url, { within, WebSocket: Socket }) {
  const socket = new Socket(url);
  let lastId = 0;
  /** @type {Map<number, { method: string, resolve: (value: any) => void, reject: (error: Error) => void, timer: ReturnType<typeof setTimeout> }>} */
  const pending = new Map();
  /** @type {Array<{ method: string, resolve: (value: any) => void, reject: (error: Error) => void, timer: ReturnType<typeof setTimeout> }>} */
  let waiters = [];
  /** @param {Error} error */
  const failAll = (error) => {
    for (const each of [...pending.values(), ...waiters]) {
      clearTimeout(each.timer);
      each.reject(error);
    }
    pending.clear();
    waiters = [];
  };
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the DevTools socket did not open in ${seconds(within)}`)), within);
    socket.addEventListener("open", () => {
      clearTimeout(timer);
      resolve(undefined);
    });
    socket.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("the DevTools socket failed"));
    });
  });
  socket.addEventListener("message", (event) => {
    /** @type {{ id?: unknown, method?: unknown, params?: unknown, error?: { message?: unknown }, result?: unknown }} */
    let message;
    try {
      message = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (typeof message?.id === "number") {
      const waiting = pending.get(message.id);
      if (!waiting) return;
      pending.delete(message.id);
      clearTimeout(waiting.timer);
      if (message.error) waiting.reject(new Error(`${waiting.method}: ${String(message.error.message).slice(0, 200)}`));
      else waiting.resolve(message.result ?? {});
    } else if (typeof message?.method === "string") {
      const heard = waiters.filter((waiter) => waiter.method === message.method);
      waiters = waiters.filter((waiter) => waiter.method !== message.method);
      for (const waiter of heard) {
        clearTimeout(waiter.timer);
        waiter.resolve(message.params ?? {});
      }
    }
  });
  socket.addEventListener("close", () => failAll(new Error("the DevTools socket closed")));
  socket.addEventListener("error", () => failAll(new Error("the DevTools socket failed")));
  return {
    /**
     * @param {string} method
     * @param {Record<string, unknown>} [params]
     * @returns {Promise<any>}
     */
    send(method, params = {}) {
      const id = ++lastId;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`${method}: no answer in ${seconds(within)}`));
        }, within);
        pending.set(id, { method, resolve, reject, timer });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    /**
     * The next event `method`, `within` at most: ask for it before the command that causes it.
     * @param {string} method
     * @returns {Promise<any>}
     */
    event(method) {
      return new Promise((resolve, reject) => {
        const waiter = {
          method,
          resolve,
          reject,
          timer: setTimeout(() => {
            waiters = waiters.filter((each) => each !== waiter);
            reject(new Error(`no ${method} in ${seconds(within)}`));
          }, within),
        };
        waiters.push(waiter);
      });
    },
    close() {
      failAll(new Error("the DevTools session was closed"));
      try {
        socket.close();
      } catch {
        // Already closed.
      }
    },
  };
}

/**
 * The page's half, for the app's page at `port` (127.0.0.1): a DevTools protocol session on the page
 * of `origin` (pageTarget, as cdpEvaluate finds it), kept open, since the browser forgets its
 * new-document scripts with the session. `install(totalMs)` adds the clock to every new document from
 * then on (the current one keeps its clock, or has none: reload it); `advance(ms)` moves the current
 * document's clock and starts the next documents at the new total; `close()` ends the session.
 * @param {number} port
 * @param {{ origin: string, within?: number, fetch?: typeof fetch, WebSocket?: typeof WebSocket }} options
 */
export async function openPageClock(port, { origin, within = CDP_WITHIN, fetch: get = fetch, WebSocket: Socket = globalThis.WebSocket }) {
  if (typeof Socket !== "function") throw new Error("this Node has no WebSocket of its own (Node 22 and later have one)");
  /** @type {unknown} */
  let targets;
  try {
    const response = await get(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(within), redirect: "error" });
    if (!response.ok) throw new Error(`answered ${response.status}`);
    targets = await response.json();
  } catch (error) {
    throw new Error(`/json/list: ${error instanceof Error ? error.message : String(error)}`);
  }
  const target = pageTarget(targets, { port, origin });
  if (!target) throw new Error("no page of the app's origin among the DevTools targets");
  const session = await cdpSession(target.socket, { within, WebSocket: Socket });
  /** @type {string | null} */
  let script = null;
  let total = 0;
  // The Page domain, for its new-document scripts and its load events: once a session.
  let enabled = false;
  const enable = async () => {
    if (!enabled) await session.send("Page.enable");
    enabled = true;
  };
  /** @param {number} totalMs */
  const register = async (totalMs) => {
    if (script !== null) await session.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: script });
    script = null;
    const added = await session.send("Page.addScriptToEvaluateOnNewDocument", { source: pageClockScript(totalMs) });
    script = typeof added?.identifier === "string" ? added.identifier : null;
    if (script === null) throw new Error("Page.addScriptToEvaluateOnNewDocument gave no identifier");
    total = totalMs;
  };
  /**
   * Evaluates `expression` in the current document, by value, awaiting a promise.
   * @param {string} expression
   * @returns {Promise<any>}
   */
  const evaluate = async (expression) => {
    const answer = await session.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    const thrown = answer?.exceptionDetails;
    if (thrown) throw new Error(`the expression threw: ${String(thrown.exception?.description ?? thrown.text).slice(0, 200)}`);
    return answer?.result?.value;
  };
  /**
   * Waits for the current document's load after `command`.
   * @param {string} command
   * @param {Record<string, unknown>} params
   */
  const andLoad = async (command, params) => {
    await enable();
    const loaded = session.event("Page.loadEventFired");
    const answer = await session.send(command, params);
    if (typeof answer?.errorText === "string" && answer.errorText) {
      loaded.catch(() => {});
      throw new Error(`${command}: ${answer.errorText.slice(0, 200)}`);
    }
    await loaded;
  };
  return {
    get total() {
      return total;
    },
    /** @param {number} totalMs */
    async install(totalMs) {
      await enable();
      await register(totalMs);
    },
    /**
     * Moves the current document's clock `ms` further, then has the next documents start at the new
     * total. Its answer: the page's offset, and how many timers fired.
     * @param {number} ms
     * @returns {Promise<{ offset: number, fired: number }>}
     */
    async advance(ms) {
      if (!Number.isSafeInteger(ms) || ms < 0) throw new RangeError(`an advance is a whole number of milliseconds from 0, not ${ms}`);
      const moved = await evaluate(`globalThis[${JSON.stringify(PAGE_CLOCK)}].advance(${ms})`);
      await register(total + ms);
      return moved;
    },
    evaluate,
    /** @param {string} url */
    navigate: (url) => andLoad("Page.navigate", { url }),
    reload: () => andLoad("Page.reload", {}),
    close: () => session.close(),
  };
}

/**
 * One advance of both halves (kickoff answer 5.3): the shell's step written and acknowledged first,
 * and only then the page's clock moved by the same amount. When the shell does not acknowledge it,
 * this throws, and the page's clock stays where it was.
 * @param {{ shell: { advance: (ms: number) => Promise<{ step: number, total: number, ackMs: number }> }, page: { advance: (ms: number) => Promise<{ offset: number, fired: number }> } }} halves
 * @param {number} ms
 */
export async function advanceBoth({ shell, page }, ms) {
  const stepped = await shell.advance(ms);
  const moved = await page.advance(ms);
  return { step: stepped.step, total: stepped.total, ackMs: stepped.ackMs, pageOffset: moved.offset, fired: moved.fired };
}
