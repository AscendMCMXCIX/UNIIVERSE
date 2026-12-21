import { createHmac } from "node:crypto";
import { sessionSecretValue } from "@/server/auth/mode";

/*
  PUUID stand-ins (docs/2.0/design/phase-9/catalogue-privacy.md §3.3; invariant 4: no raw PUUID on
  the device, in rows or in keys). Made here, in the server process only, as the erasure tokens are
  (src/server/privacy/tokens.ts):

  - the key is HMAC-SHA256(secret, "uniiverse:sync-stand-in:v1"), where the secret is
    UNIIVERSE_AUTH_SECRET (sessionSecretValue: despite its name it signs no session; the erasure
    records' key comes from it too);
  - a PUUID's stand-in is "~1." and the first 22 base64url characters of HMAC-SHA256(key, "puuid:" +
    PUUID). "" (an erased participant) is kept, and the callers keep NULL;
  - keyId, hex(HMAC-SHA256(key, "key-check")), its first 16 characters, tells a device which key its
    stand-ins were made under: a rotated secret changes it, which changes the digests of the tables
    that hold stand-ins, so the device refills them and drops its cached games.

  The key never enters the database or any SQL: every comparison is made here.
*/

const CONTEXT = "uniiverse:sync-stand-in:v1";

let cached: { secret: string; key: Buffer } | null = null;

/** The stand-in key of this deployment (derived, never stored). */
export function standInKey(secret: string = sessionSecretValue()): Buffer {
  if (cached?.secret !== secret) cached = { secret, key: createHmac("sha256", secret).update(CONTEXT).digest() };
  return cached.key;
}

/** A PUUID's stand-in; "" stays "". */
export function standIn(puuid: string, key: Buffer = standInKey()): string {
  if (puuid === "") return "";
  return `~1.${createHmac("sha256", key).update(`puuid:${puuid}`).digest("base64url").slice(0, 22)}`;
}

/** Which key stand-ins are made under (start and pull answers carry it). */
export function standInKeyId(key: Buffer = standInKey()): string {
  return createHmac("sha256", key).update("key-check").digest("hex").slice(0, 16);
}

/** redactRow's `standIn` for one answer, under one key. */
export function standIns(key: Buffer = standInKey()): (puuid: string) => string {
  return (puuid) => standIn(puuid, key);
}
