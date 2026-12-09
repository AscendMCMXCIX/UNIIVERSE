/*
  The desktop's action call (docs/2.0/decisions/0012-desktop-action-call.md) carries an action's
  arguments and its result as JSON. JSON cannot hold some values that React's action encoding
  carries on the web and that the actions use: undefined, dates, NaN, the infinities and -0. Those
  travel as tagged objects:

    undefined         {"$": "u"}
    a date            {"$": "d", "v": "2026-12-09T10:00:00.000Z"}   (an invalid date: "v": null)
    NaN, ±Infinity    {"$": "n", "v": "NaN" | "Infinity" | "-Infinity"}
    -0                {"$": "n", "v": "-0"}
    an object of the action's own with a "$" key
                      {"$": "o", "v": {...}}   (so that it is never read as a tag)

  Everything else JSON holds travels as itself. Encoding refuses what neither carries the same way
  (maps, sets, big integers, functions, symbols, class instances, binary data, a value that holds
  itself, nesting deeper than MAX_DEPTH) and names where it found it. Decoding accepts only what
  encoding makes, and never a "__proto__" key, which would set an object's prototype.
*/

/** A value as it travels: plain JSON. */
export type Wire = null | boolean | number | string | Wire[] | { [key: string]: Wire };

export class WireError extends Error {
  override name = "WireError";
}

/** The deepest nesting either side accepts. The actions' arguments and results are a few levels deep. */
export const MAX_DEPTH = 64;

const NUMBERS: Record<string, number> = { NaN: Number.NaN, Infinity: Number.POSITIVE_INFINITY, "-Infinity": Number.NEGATIVE_INFINITY, "-0": -0 };

function kindOf(value: object): string {
  const name = (Object.getPrototypeOf(value) as { constructor?: { name?: unknown } } | null)?.constructor?.name;
  return typeof name === "string" && name ? name : "object";
}

export function encodeWire(value: unknown): Wire {
  return encode(value, "value", new Set(), 0);
}

function encode(value: unknown, path: string, holding: Set<object>, depth: number): Wire {
  switch (typeof value) {
    case "string":
    case "boolean":
      return value;
    case "number":
      if (Number.isNaN(value)) return { $: "n", v: "NaN" };
      if (value === Number.POSITIVE_INFINITY) return { $: "n", v: "Infinity" };
      if (value === Number.NEGATIVE_INFINITY) return { $: "n", v: "-Infinity" };
      if (Object.is(value, -0)) return { $: "n", v: "-0" };
      return value;
    case "undefined":
      return { $: "u" };
    case "object":
      break;
    default:
      throw new WireError(`${path}: ${typeof value} values cannot be sent`);
  }
  if (value === null) return null;
  if (depth >= MAX_DEPTH) throw new WireError(`${path}: nested deeper than ${MAX_DEPTH} levels`);
  if (value instanceof Date) {
    const time = value.getTime();
    return { $: "d", v: Number.isNaN(time) ? null : value.toISOString() };
  }
  if (holding.has(value)) throw new WireError(`${path}: holds itself`);
  holding.add(value);
  try {
    if (Array.isArray(value)) {
      const out: Wire[] = [];
      for (let i = 0; i < value.length; i++) out.push(encode(value[i], `${path}[${i}]`, holding, depth + 1));
      return out;
    }
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new WireError(`${path}: ${kindOf(value)} values cannot be sent`);
    if (Object.getOwnPropertySymbols(value).length) throw new WireError(`${path}: symbol keys cannot be sent`);
    const out: { [key: string]: Wire } = {};
    for (const key of Object.keys(value)) {
      if (key === "__proto__") throw new WireError(`${path}: a "__proto__" key cannot be sent`);
      out[key] = encode((value as Record<string, unknown>)[key], `${path}.${key}`, holding, depth + 1);
    }
    return Object.hasOwn(out, "$") ? { $: "o", v: out } : out;
  } finally {
    holding.delete(value);
  }
}

export function decodeWire(wire: unknown): unknown {
  return decode(wire, "value", 0);
}

function decode(wire: unknown, path: string, depth: number): unknown {
  switch (typeof wire) {
    case "string":
    case "boolean":
      return wire;
    case "number":
      if (!Number.isFinite(wire) || Object.is(wire, -0)) throw new WireError(`${path}: a number JSON cannot hold`);
      return wire;
    case "object":
      break;
    default:
      throw new WireError(`${path}: not a wire value`);
  }
  if (wire === null) return null;
  if (depth >= MAX_DEPTH) throw new WireError(`${path}: nested deeper than ${MAX_DEPTH} levels`);
  if (Array.isArray(wire)) return wire.map((item, i) => decode(item, `${path}[${i}]`, depth + 1));
  if (Object.getPrototypeOf(wire) !== Object.prototype) throw new WireError(`${path}: not a wire value`);
  const object = wire as Record<string, unknown>;
  if (!Object.hasOwn(object, "$")) return decodeObject(object, path, depth);
  const keys = Object.keys(object);
  const tag = object.$;
  const v = object.v;
  const exact = (...expected: string[]) => keys.length === expected.length && expected.every((k) => Object.hasOwn(object, k));
  if (tag === "u" && exact("$")) return undefined;
  if (tag === "n" && exact("$", "v") && typeof v === "string" && Object.hasOwn(NUMBERS, v)) return NUMBERS[v];
  if (tag === "d" && exact("$", "v")) {
    if (v === null) return new Date(Number.NaN);
    if (typeof v === "string") {
      const date = new Date(v);
      // Only the form toISOString() writes, so a date reads back as exactly the moment it was.
      if (!Number.isNaN(date.getTime()) && date.toISOString() === v) return date;
    }
    throw new WireError(`${path}: not a date`);
  }
  if (tag === "o" && exact("$", "v") && typeof v === "object" && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype) {
    // The wrapper is not a level of the value: the same depth as the object it wraps.
    return decodeObject(v as Record<string, unknown>, path, depth);
  }
  throw new WireError(`${path}: not a wire value`);
}

function decodeObject(object: Record<string, unknown>, path: string, depth: number): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(object)) {
    if (key === "__proto__") throw new WireError(`${path}: a "__proto__" key is refused`);
    out[key] = decode(object[key], `${path}.${key}`, depth + 1);
  }
  return out;
}
