import { X509Certificate } from "node:crypto";
import net from "node:net";
import tls, { type PeerCertificate, type SecureContext } from "node:tls";
import { SUPABASE_ROOT_2021_CA, SUPABASE_ROOT_2025_CA } from "./supabase-ca";

/*
  What the database's TLS certificate would pass if the connection verified it (docs/OWNER_ACTIONS.md
  item 21, stage 1). Today the connection encrypts without verifying (`require`, server/db/create.ts);
  the `db-tls` Data job opens one handshake per trust below and reports what each would accept, so
  stage 2 can switch verification on knowing it passes.

  Everything this returns is a label or a count: the CAs' names, the leaf certificate's expiry,
  Node's error codes. Never the host (the leaf's own name is the project's address, so it is left
  out), an address, a credential or an error's message (a connection error's message names the
  address). The output reaches Data jobs' public Actions log.
*/

/** Postgres's SSLRequest: length 8, then the request code 80877103 (1234 << 16 | 5679). */
const SSL_REQUEST = Buffer.from([0, 0, 0, 8, 0x04, 0xd2, 0x16, 0x2f]);

export interface TlsTarget {
  host: string;
  port: number;
}

export interface ChainEntry {
  /** "leaf" is the server's own certificate: its subject (the host) is never reported. */
  position: "leaf" | "ca";
  /** A CA's name; null for the leaf. */
  subjectCN: string | null;
  issuerCN: string | null;
  /** Which Supabase CA this certificate is, by its fingerprint, when it is one. */
  supabaseCa?: "2021" | "2025";
}

export interface Handshake {
  ok: true;
  authorized: boolean;
  /** Node's code for why the chain or the name did not pass (SELF_SIGNED_CERT_IN_CHAIN, ERR_TLS_CERT_ALTNAME_INVALID…). */
  authorizationError: string | null;
  protocol: string | null;
  chain: ChainEntry[];
  /** The leaf certificate's expiry, as an ISO date. */
  leafValidTo: string | null;
}

export interface HandshakeFailure {
  ok: false;
  /** A code only: "server-refused-tls", "unexpected-reply", "timeout", or the socket's error code (ECONNREFUSED…). */
  error: string;
}

const FINGERPRINTS: Record<string, "2021" | "2025"> = {
  [new X509Certificate(SUPABASE_ROOT_2021_CA).fingerprint256]: "2021",
  [new X509Certificate(SUPABASE_ROOT_2025_CA).fingerprint256]: "2025",
};

let contexts: Record<"combined" | "supabase" | "nodeRoots", SecureContext> | undefined;

/**
 * The trusts the probe tries, each built once per process: the one stage 2 verifies with (both
 * Supabase CAs and Node's roots), and each half alone, to tell which one the chain passes.
 */
export function trustContexts(): Record<"combined" | "supabase" | "nodeRoots", SecureContext> {
  contexts ??= {
    combined: databaseTrust(),
    supabase: tls.createSecureContext({ ca: [SUPABASE_ROOT_2021_CA, SUPABASE_ROOT_2025_CA] }),
    nodeRoots: tls.createSecureContext({ ca: [...tls.rootCertificates] }),
  };
  return contexts;
}

let combined: SecureContext | undefined;

/** The trust the database connection verifies with from stage 2: Supabase's CAs and Node's roots, built once. */
export function databaseTrust(): SecureContext {
  combined ??= tls.createSecureContext({ ca: [SUPABASE_ROOT_2021_CA, SUPABASE_ROOT_2025_CA, ...tls.rootCertificates] });
  return combined;
}

/** The host and port of a Postgres URL, and nothing else from it; null when it is not one. */
export function targetOf(url: string): TlsTarget | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "postgres:" && u.protocol !== "postgresql:") return null;
    const host = u.hostname.replace(/^\[(.*)\]$/, "$1");
    if (!host) return null;
    const port = u.port ? Number(u.port) : 5432;
    return Number.isInteger(port) && port > 0 && port < 65536 ? { host, port } : null;
  } catch {
    return null;
  }
}

/**
 * One TLS handshake with a Postgres server, as postgres-js opens it: the SSLRequest, the server's
 * "S", then TLS on the same socket with the host as the server name. Never refuses the certificate
 * (rejectUnauthorized: false): it reports what verification would have said, then closes.
 */
export function tlsHandshake(target: TlsTarget, secureContext: SecureContext, { timeoutMs = 10_000 }: { timeoutMs?: number } = {}): Promise<Handshake | HandshakeFailure> {
  return new Promise((resolve) => {
    let settled = false;
    let secure: tls.TLSSocket | undefined;
    const socket = net.connect({ host: target.host, port: target.port });
    const finish = (result: Handshake | HandshakeFailure) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      secure?.destroy();
      socket.destroy();
      resolve(result);
    };
    const fail = (err: unknown) => finish({ ok: false, error: codeOf(err) });
    const timer = setTimeout(() => finish({ ok: false, error: "timeout" }), timeoutMs);
    socket.on("error", fail);
    socket.once("connect", () => {
      socket.write(SSL_REQUEST);
      socket.once("data", (reply) => {
        if (reply[0] === 0x4e) return finish({ ok: false, error: "server-refused-tls" }); // "N"
        if (reply[0] !== 0x53 || reply.length !== 1) return finish({ ok: false, error: "unexpected-reply" }); // "S"
        socket.removeAllListeners("data");
        secure = tls.connect({
          socket,
          host: target.host,
          servername: net.isIP(target.host) ? undefined : target.host,
          secureContext,
          rejectUnauthorized: false,
        });
        secure.on("error", fail);
        secure.once("secureConnect", () => {
          const s = secure!;
          finish({
            ok: true,
            authorized: s.authorized,
            authorizationError: s.authorized ? null : codeOf(s.authorizationError),
            protocol: s.getProtocol() ?? null,
            ...chainOf(s.getPeerCertificate(true), target.host),
          });
        });
      });
    });
  });
}

function chainOf(leaf: PeerCertificate | tls.DetailedPeerCertificate, host: string): { chain: ChainEntry[]; leafValidTo: string | null } {
  const chain: ChainEntry[] = [];
  const seen = new Set<string>();
  let cert: tls.DetailedPeerCertificate | undefined = leaf && Object.keys(leaf).length ? (leaf as tls.DetailedPeerCertificate) : undefined;
  while (cert && !seen.has(cert.fingerprint256) && chain.length < 8) {
    seen.add(cert.fingerprint256);
    const isLeaf = chain.length === 0;
    const supabaseCa = FINGERPRINTS[cert.fingerprint256];
    chain.push({
      position: isLeaf ? "leaf" : "ca",
      subjectCN: isLeaf ? null : caName(cert.subject?.CN, host),
      issuerCN: caName(cert.issuer?.CN, host),
      ...(supabaseCa ? { supabaseCa } : {}),
    });
    cert = cert.issuerCertificate;
  }
  const validTo = leaf?.valid_to ? new Date(leaf.valid_to) : null;
  return { chain, leafValidTo: validTo && !Number.isNaN(validTo.getTime()) ? validTo.toISOString().slice(0, 10) : null };
}

/** A CA's name, or a placeholder for one that names the host (a certificate issued by the server itself). */
function caName(cn: string | string[] | undefined, host: string): string | null {
  const name = Array.isArray(cn) ? cn[0] : cn;
  if (!name) return null;
  const lower = name.toLowerCase();
  const h = host.toLowerCase();
  const bare = lower.replace(/^\*\./, "");
  if (lower.includes(h) || (bare.includes(".") && h.endsWith(bare))) return "(names the host)";
  return name.slice(0, 80);
}

function codeOf(err: unknown): string {
  if (typeof err === "string") return /^[A-Z0-9_]+$/.test(err) ? err : "unverified";
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Z0-9_]+$/.test(code) ? code : "error";
}

export type Trust = "both" | "supabase" | "node-roots" | "none";

export interface TlsReport {
  /** Whether stage 2's verification (both Supabase CAs and Node's roots, with the host checked) would accept the connection. */
  authorized: boolean;
  authorizationError: string | null;
  /** Which trust the chain passes, its name aside. */
  trust: Trust;
  /** Whether the certificate names the host, once its chain passes; null when no chain passed. */
  hostnameMatches: boolean | null;
  supabase: { authorized: boolean; authorizationError: string | null };
  nodeRoots: { authorized: boolean; authorizationError: string | null };
  protocol: string | null;
  chain: ChainEntry[];
  leafValidTo: string | null;
}

/** A chain that passed but whose name did not: Node checks the name only once the chain verifies. */
const NAME_ONLY = new Set(["ERR_TLS_CERT_ALTNAME_INVALID", "ERR_TLS_CERT_ALTNAME_FORMAT"]);
const chainPassed = (h: Handshake) => h.authorized || (h.authorizationError !== null && NAME_ONLY.has(h.authorizationError));

/** The three handshakes, one after another, and what they say together; a failure to connect at all as its code. */
export async function probeTls(target: TlsTarget, options: { timeoutMs?: number; contexts?: Record<"combined" | "supabase" | "nodeRoots", SecureContext> } = {}): Promise<TlsReport | HandshakeFailure> {
  const ctx = options.contexts ?? trustContexts();
  const all = await tlsHandshake(target, ctx.combined, options);
  if (!all.ok) return all;
  const supabase = await tlsHandshake(target, ctx.supabase, options);
  if (!supabase.ok) return supabase;
  const nodeRoots = await tlsHandshake(target, ctx.nodeRoots, options);
  if (!nodeRoots.ok) return nodeRoots;
  const bySupabase = chainPassed(supabase), byNode = chainPassed(nodeRoots);
  return {
    authorized: all.authorized,
    authorizationError: all.authorizationError,
    trust: bySupabase && byNode ? "both" : bySupabase ? "supabase" : byNode ? "node-roots" : "none",
    hostnameMatches: chainPassed(all) ? all.authorized : null,
    supabase: { authorized: supabase.authorized, authorizationError: supabase.authorizationError },
    nodeRoots: { authorized: nodeRoots.authorized, authorizationError: nodeRoots.authorizationError },
    protocol: all.protocol,
    chain: all.chain,
    leafValidTo: all.leafValidTo,
  };
}
