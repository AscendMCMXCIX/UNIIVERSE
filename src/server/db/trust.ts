import tls, { type SecureContext } from "node:tls";
import { SUPABASE_ROOT_2021_CA, SUPABASE_ROOT_2025_CA } from "./supabase-ca";

let combined: SecureContext | undefined;

/**
 * The trust the database connection is to verify with from stage 2 of docs/OWNER_ACTIONS.md item 21:
 * both Supabase CAs and Node's roots (about 5 ms to build, once per process). The `db-tls` Data job
 * checks the production certificate against exactly this (server/db/tls-probe.ts).
 */
export function databaseTrust(): SecureContext {
  combined ??= tls.createSecureContext({ ca: [SUPABASE_ROOT_2021_CA, SUPABASE_ROOT_2025_CA, ...tls.rootCertificates] });
  return combined;
}
