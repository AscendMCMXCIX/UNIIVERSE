import { describe, expect, it } from "vitest";
import { decodeWire, encodeWire, MAX_DEPTH, WireError } from "./action-wire";

/*
  The desktop action call's wire (src/lib/action-wire.ts): every value an action takes or returns
  arrives as it was sent, through JSON text as the native side carries it, and nothing else is
  sent or accepted.
*/

/** Through JSON text, as the request and the answer travel. */
const roundTrip = (value: unknown): unknown => decodeWire(JSON.parse(JSON.stringify(encodeWire(value))));

/** Nested `levels` arrays deep, around a number. */
const nested = (levels: number): unknown => {
  let value: unknown = 1;
  for (let i = 0; i < levels; i++) value = [value];
  return value;
};

describe("the desktop action call's wire", () => {
  it("sends JSON values as themselves", () => {
    const value = { name: "Ünïcode ✓ \u{1F600}", n: 12.5, big: 2 ** 53 - 1, tiny: 5e-324, neg: -3, ok: true, no: false, none: null, list: [1, "two", [3, { four: 4 }]], empty: {}, nothing: [] };
    expect(encodeWire(value)).toEqual(value);
    expect(roundTrip(value)).toEqual(value);
  });

  it("carries undefined, dates and the numbers JSON cannot hold, exactly", () => {
    const when = new Date("2026-12-09T10:11:12.345Z");
    const out = roundTrip({ missing: undefined, list: [undefined, 1], when, invalid: new Date(Number.NaN), far: new Date(8.64e15), nan: Number.NaN, inf: Number.POSITIVE_INFINITY, ninf: Number.NEGATIVE_INFINITY, nzero: -0, zero: 0 }) as Record<string, unknown>;
    expect(Object.hasOwn(out, "missing")).toBe(true);
    expect(out.missing).toBeUndefined();
    expect(out.list).toEqual([undefined, 1]);
    expect(out.when).toBeInstanceOf(Date);
    expect((out.when as Date).getTime()).toBe(when.getTime());
    expect(Number.isNaN((out.invalid as Date).getTime())).toBe(true);
    expect((out.far as Date).getTime()).toBe(8.64e15);
    expect(out.nan).toBeNaN();
    expect(out.inf).toBe(Number.POSITIVE_INFINITY);
    expect(out.ninf).toBe(Number.NEGATIVE_INFINITY);
    expect(Object.is(out.nzero, -0)).toBe(true);
    expect(Object.is(out.zero, 0)).toBe(true);
    expect(roundTrip(undefined)).toBeUndefined();
    // An array's holes arrive as undefined, as React's encoding sends them.
    const sparse: unknown[] = new Array(3);
    sparse[0] = 1;
    sparse[2] = 3;
    expect(roundTrip(sparse)).toEqual([1, undefined, 3]);
  });

  it("never reads an object of the action's own as a tag", () => {
    for (const value of [{ $: "u" }, { $: "d", v: "2026-12-09T10:11:12.345Z" }, { $: "n", v: "NaN" }, { $: "o", v: {} }, { $: { $: "u" }, other: [{ $: 1 }] }]) {
      expect(roundTrip(value)).toEqual(value);
    }
    expect(encodeWire({ $: "u" })).toEqual({ $: "o", v: { $: "u" } });
  });

  it("sends an object held twice twice, and refuses one that holds itself", () => {
    const shared = { x: 1 };
    expect(roundTrip([shared, { again: shared }])).toEqual([{ x: 1 }, { again: { x: 1 } }]);
    const loop: Record<string, unknown> = { a: 1 };
    loop.self = loop;
    expect(() => encodeWire({ outer: loop })).toThrow(/value\.outer\.self: holds itself/);
    const list: unknown[] = [];
    list.push(list);
    expect(() => encodeWire(list)).toThrow(/value\[0\]: holds itself/);
  });

  it("refuses what it cannot carry the same way, and says where it found it", () => {
    class Point {
      constructor(readonly x: number) {}
    }
    const refused: Array<[unknown, RegExp]> = [
      [new Map([["a", 1]]), /value: Map values cannot be sent/],
      [new Set([1]), /value: Set values cannot be sent/],
      [10n, /value: bigint values cannot be sent/],
      [() => 1, /value: function values cannot be sent/],
      [Symbol("s"), /value: symbol values cannot be sent/],
      [new Point(1), /value: Point values cannot be sent/],
      [new Uint8Array(2), /value: Uint8Array values cannot be sent/],
      [new ArrayBuffer(2), /value: ArrayBuffer values cannot be sent/],
      [new Blob(["x"]), /value: Blob values cannot be sent/],
      [new FormData(), /value: FormData values cannot be sent/],
      [Promise.resolve(1), /value: Promise values cannot be sent/],
      [new Error("x"), /value: Error values cannot be sent/],
      [/x/, /value: RegExp values cannot be sent/],
      [new URL("https://example.com/"), /value: URL values cannot be sent/],
      [{ [Symbol("k")]: 1 }, /value: symbol keys cannot be sent/],
      [{ list: [1, { deep: new Map() }] }, /value\.list\[1\]\.deep: Map values cannot be sent/],
    ];
    for (const [value, message] of refused) {
      expect(() => encodeWire(value)).toThrow(WireError);
      expect(() => encodeWire(value)).toThrow(message);
    }
    const proto = JSON.parse('{"__proto__": {"x": 1}}') as object;
    expect(() => encodeWire(proto)).toThrow(/"__proto__" key cannot be sent/);
  });

  it("takes an object without a prototype as a plain object", () => {
    const bare = Object.assign(Object.create(null) as object, { a: 1 });
    expect(roundTrip(bare)).toEqual({ a: 1 });
  });

  it("accepts only what encoding makes", () => {
    const refused: unknown[] = [
      { $: "x" },
      { $: "u", v: 1 },
      { $: "n", v: "1" },
      { $: "n", v: 1 },
      { $: "n" },
      { $: "d", v: "2026-12-09" },
      { $: "d", v: "not a date" },
      { $: "d", v: 0 },
      { $: "d", v: "2026-12-09T10:11:12.345Z", extra: true },
      { $: "o", v: [1] },
      { $: "o", v: null },
      { $: "o", v: "x" },
      { $: 1 },
      [{ list: [{ $: "?" }] }],
      Number.POSITIVE_INFINITY,
      -0,
      new Map(),
      new Date(),
      () => 1,
      10n,
      undefined,
    ];
    for (const [i, wire] of refused.entries()) expect(() => decodeWire(wire), `refused[${i}]`).toThrow(WireError);
    expect(() => decodeWire({ list: [1, { $: "?" }] })).toThrow(/value\.list\[1\]: not a wire value/);
  });

  it("never lets a request set an object's prototype", () => {
    for (const text of ['{"__proto__": {"polluted": true}}', '{"a": [{"__proto__": {"polluted": true}}]}', '{"$": "o", "v": {"__proto__": {"polluted": true}}}']) {
      expect(() => decodeWire(JSON.parse(text))).toThrow(/"__proto__" key is refused/);
    }
    const out = decodeWire(JSON.parse('{"constructor": {"prototype": {"polluted": true}}, "toString": 1}')) as Record<string, unknown>;
    expect(out.toString).toBe(1);
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("holds both sides to the same depth", () => {
    expect(roundTrip(nested(MAX_DEPTH))).toEqual(nested(MAX_DEPTH));
    expect(() => encodeWire(nested(MAX_DEPTH + 1))).toThrow(/nested deeper than 64 levels/);
    expect(() => decodeWire(nested(MAX_DEPTH + 1))).toThrow(/nested deeper than 64 levels/);
    // An object wrapped for its "$" key counts as one level on both sides.
    let wrapped: unknown = 1;
    for (let i = 0; i < MAX_DEPTH; i++) wrapped = { $: wrapped };
    expect(roundTrip(wrapped)).toEqual(wrapped);
    expect(() => decodeWire(JSON.parse(JSON.stringify({ $: "o", v: { $: { $: "o", v: { a: nested(MAX_DEPTH) } } } })))).toThrow(/nested deeper/);
  });
});
