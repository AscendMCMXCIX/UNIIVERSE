/*
  node:crypto, as far as the web app's shared code uses it in the desktop: content digests (the
  freshness versions, static-data digests) and random identifiers. Hashes are computed synchronously
  with @noble/hashes, as Node's createHash does; randomness comes from the Web Crypto API.

  Password hashing (scrypt) and certificate parsing are server-only: the desktop never verifies a
  password or opens a database connection of its own, so those throw.
*/
import { Buffer } from "buffer";
import { sha256 } from "@noble/hashes/sha2.js";
import { sha1 } from "@noble/hashes/legacy.js";
import { hmac } from "@noble/hashes/hmac.js";

type Encoding = "hex" | "base64" | "base64url" | "utf8" | "latin1" | "binary";
type Data = string | Uint8Array;

const algorithms = { sha256, sha1 } as const;
type Algorithm = keyof typeof algorithms;

// The browser Buffer polyfill has no base64url; it is base64 with the URL-safe alphabet and no padding.
function toBytes(data: Data, encoding?: Encoding): Uint8Array {
  if (typeof data !== "string") return data;
  if (encoding === "base64url") return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  return Buffer.from(data, (encoding ?? "utf8") as BufferEncoding);
}

function output(bytes: Uint8Array, encoding?: Encoding): string | Buffer {
  const buf = Buffer.from(bytes);
  if (encoding === "base64url") return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return encoding ? buf.toString(encoding as BufferEncoding) : buf;
}

function algorithmOf(name: string): (typeof algorithms)[Algorithm] {
  const algorithm = algorithms[name.toLowerCase() as Algorithm];
  if (!algorithm) throw new Error(`Hash ${name} is not available in the UNIIVERSE desktop app`);
  return algorithm;
}

class Hash {
  private readonly state;
  constructor(algorithm: string) {
    this.state = algorithmOf(algorithm).create();
  }
  update(data: Data, encoding?: Encoding): this {
    this.state.update(toBytes(data, encoding));
    return this;
  }
  digest(): Buffer;
  digest(encoding: Encoding): string;
  digest(encoding?: Encoding): string | Buffer {
    return output(this.state.digest(), encoding);
  }
}

class Hmac {
  private readonly state;
  constructor(algorithm: string, key: Data) {
    this.state = hmac.create(algorithmOf(algorithm), toBytes(key));
  }
  update(data: Data, encoding?: Encoding): this {
    this.state.update(toBytes(data, encoding));
    return this;
  }
  digest(): Buffer;
  digest(encoding: Encoding): string;
  digest(encoding?: Encoding): string | Buffer {
    return output(this.state.digest(), encoding);
  }
}

export function createHash(algorithm: string): Hash {
  return new Hash(algorithm);
}

export function createHmac(algorithm: string, key: Data): Hmac {
  return new Hmac(algorithm, key);
}

export function randomBytes(size: number): Buffer {
  const bytes = new Uint8Array(size);
  globalThis.crypto.getRandomValues(bytes);
  return Buffer.from(bytes);
}

export function randomUUID(): string {
  return globalThis.crypto.randomUUID();
}

/** A uniform integer in [min, max) (or [0, min) with one argument), by rejection sampling as Node does. */
export function randomInt(minOrMax: number, max?: number): number {
  const [lo, hi] = max === undefined ? [0, minOrMax] : [minOrMax, max];
  const range = hi - lo;
  if (!Number.isSafeInteger(range) || range <= 0 || range > 2 ** 32) throw new RangeError("randomInt: invalid range");
  const limit = 2 ** 32 - (2 ** 32 % range);
  const word = new Uint32Array(1);
  for (;;) {
    globalThis.crypto.getRandomValues(word);
    if (word[0]! < limit) return lo + (word[0]! % range);
  }
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) throw new RangeError("Input buffers must have the same byte length");
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export function scrypt(): never {
  throw new Error("Password hashing is not available in the UNIIVERSE desktop app: passwords are checked by the server");
}

export class X509Certificate {
  constructor() {
    throw new Error("Certificate parsing is not available in the UNIIVERSE desktop app");
  }
}

const nodeCrypto = { createHash, createHmac, randomBytes, randomUUID, randomInt, timingSafeEqual, scrypt, X509Certificate };
export default nodeCrypto;
