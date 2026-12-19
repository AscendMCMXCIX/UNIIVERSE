/*
  The memory-only prototype's hook (PLAN-phase8 8ac), in the test flavor only: what the start sets on
  the page when ?prototype=image or ?prototype=initdb asks for it (start-inputs.ts), for its driver
  (scripts/memory-prototype.mjs) to call: window.__desktopPrototype. The driver hands the page the data
  (feed), applies the hour's pulls (pull) and takes the readings (measure); the start waits for the
  data before it makes its copy (open). The prototype itself (memory-prototype.ts: PGlite, the
  embedded migrations, the sync's apply) is loaded only once asked for, so the test flavor's first
  chunk holds none of it.
*/
import type { PGlite } from "@electric-sql/pglite";
import type { PrototypeFeed, PrototypeTimes } from "./memory-prototype";

/** How the prototype makes its database: from the empty-schema image, or by initdb with the embedded migrations. */
export type PrototypeWay = "image" | "initdb";
export const prototypeWay = (value: string | null): PrototypeWay | null => (value === "image" || value === "initdb" ? value : null);

/**
 * How PGlite is set (?settings=): its defaults when none is named, or "lean", lever 1 of 8ac (PGlite's
 * WAL sizes and buffers: memory-prototype.ts, LEAN). A name it does not have is null, and the start
 * refuses it rather than measure the defaults under its name.
 */
export type PrototypeSettings = "defaults" | "lean";
export const prototypeSettings = (value: string | null): PrototypeSettings | null => (value === null || value === "defaults" ? "defaults" : value === "lean" ? value : null);

/** The hook (window.__desktopPrototype) and the start's side of it. */
export function prototypeHook(way: PrototypeWay, settings: PrototypeSettings | null) {
  let fed: (feed: PrototypeFeed) => void = () => {};
  const feeding = new Promise<PrototypeFeed>((resolve) => (fed = resolve));
  let client: PGlite | null = null;
  const open = () => (client ? import("./memory-prototype").then((prototype) => ({ prototype, client: client! })) : Promise.reject(new Error("the prototype's database is not open")));
  const hook = {
    way,
    settings,
    times: null as PrototypeTimes | null,
    /** performance.now() when the data arrived, and when the first page was rendered. */
    fedAt: null as number | null,
    renderedAt: null as number | null,
    /** The data: the empty-schema image in base64 (for "image"), and the member's first sync as JSON. */
    feed(input: { image: string | null; snapshot: string }) {
      const image = input.image === null ? null : new Blob([Uint8Array.from(atob(input.image), (c) => c.charCodeAt(0))], { type: "application/gzip" });
      hook.fedAt = performance.now();
      fed({ image, snapshot: input.snapshot });
      return true;
    },
    /** Applies one pull of the hour (its JSON, as scripts/make-scale-data.ts wrote it). */
    pull: (text: string) => open().then(({ prototype, client }) => prototype.applyPull(client, text)),
    measure: () => open().then(({ prototype, client }) => prototype.measure(client)),
  };
  return {
    hook,
    /** Waits for the driver's data, then makes and fills the database. */
    async open() {
      if (!settings) throw new Error("the prototype was asked for settings it does not have");
      const [{ openPrototype }, feed] = await Promise.all([import("./memory-prototype"), feeding]);
      const opened = await openPrototype(way, feed, settings);
      client = opened.client;
      hook.times = opened.times;
      return opened;
    },
    rendered() {
      hook.renderedAt = performance.now();
    },
  };
}
