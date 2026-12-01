import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { probeTls, targetOf, tlsHandshake, trustContexts } from "./tls-probe";
import { SUPABASE_CAS } from "./supabase-ca";
import { X509Certificate } from "node:crypto";

/*
  The db-tls Data job's handshake (server/db/tls-probe.ts) against a local Postgres-like server: it
  answers the SSLRequest with "S", then speaks TLS with a certificate from a CA made here with the
  openssl CLI. Verification accepts the right CA and name, refuses another CA and another name,
  and the report never carries the host or anything from the URL but its port.
*/

const HOST = "127.0.0.1";
let dir: string;
const pem: Record<string, string> = {};

function openssl(...args: string[]) {
  execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
}

function makeCa(name: string) {
  openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", `${name}.key`, "-out", `${name}.crt`, "-days", "2", "-subj", `/CN=Probe Test ${name}`, "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign");
  pem[`${name}.crt`] = readFileSync(join(dir, `${name}.crt`), "utf8");
}

function makeLeaf(name: string, ca: string, san: string) {
  writeFileSync(join(dir, `${name}.ext`), `subjectAltName=${san}\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n`);
  // The leaf's own name is the host, as a database's certificate names its address: never reported.
  openssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", `${name}.key`, "-out", `${name}.csr`, "-subj", `/CN=${HOST}`);
  openssl("x509", "-req", "-in", `${name}.csr`, "-CA", `${ca}.crt`, "-CAkey", `${ca}.key`, "-CAcreateserial", "-out", `${name}.crt`, "-days", "2", "-extfile", `${name}.ext`);
  pem[`${name}.crt`] = readFileSync(join(dir, `${name}.crt`), "utf8");
  pem[`${name}.key`] = readFileSync(join(dir, `${name}.key`), "utf8");
}

/** A server that answers Postgres's SSLRequest with `reply`, then (for "S") TLS with the given leaf. */
function startServer(leaf: string, reply = "S"): Promise<{ port: number; close: () => Promise<void> }> {
  const context = tls.createSecureContext({ key: pem[`${leaf}.key`], cert: pem[`${leaf}.crt`] });
  const server = net.createServer((socket) => {
    socket.on("error", () => {});
    socket.once("data", (request) => {
      expect([...request]).toEqual([0, 0, 0, 8, 0x04, 0xd2, 0x16, 0x2f]);
      socket.write(reply);
      if (reply !== "S") return socket.end();
      const secure = new tls.TLSSocket(socket, { isServer: true, secureContext: context });
      secure.on("error", () => {});
    });
  });
  return new Promise((resolve) => {
    server.listen(0, HOST, () => {
      const port = (server.address() as net.AddressInfo).port;
      resolve({ port, close: () => new Promise((done) => server.close(() => done())) });
    });
  });
}

const trust = (...cas: string[]) => tls.createSecureContext({ ca: cas.map((c) => pem[c]!) });

let good: Awaited<ReturnType<typeof startServer>>;
let otherName: Awaited<ReturnType<typeof startServer>>;
let refuses: Awaited<ReturnType<typeof startServer>>;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "tls-probe-"));
  makeCa("ca");
  makeCa("other-ca");
  makeLeaf("server", "ca", `IP:${HOST}`);
  makeLeaf("misnamed", "ca", "DNS:db.example.test");
  good = await startServer("server");
  otherName = await startServer("misnamed");
  refuses = await startServer("server", "N");
});

afterAll(async () => {
  await Promise.all([good?.close(), otherName?.close(), refuses?.close()]);
  rmSync(dir, { recursive: true, force: true });
});

describe("the database TLS probe", () => {
  it("accepts the right CA and name, and names the chain's CA and the leaf's expiry", async () => {
    const result = await tlsHandshake({ host: HOST, port: good.port }, trust("ca.crt"));
    expect(result).toMatchObject({ ok: true, authorized: true, authorizationError: null });
    if (!result.ok) throw new Error("no handshake");
    expect(result.chain[0]).toEqual({ position: "leaf", subjectCN: null, issuerCN: "Probe Test ca" });
    expect(result.chain[1]).toMatchObject({ position: "ca", subjectCN: "Probe Test ca", issuerCN: "Probe Test ca" });
    expect(result.leafValidTo).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(result.protocol).toMatch(/^TLSv1\.[23]$/);
  });

  it("refuses a certificate from another CA", async () => {
    const result = await tlsHandshake({ host: HOST, port: good.port }, trust("other-ca.crt"));
    expect(result).toMatchObject({ ok: true, authorized: false });
    if (!result.ok) throw new Error("no handshake");
    expect(result.authorizationError).toMatch(/UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT_LOCALLY/);
  });

  it("refuses a certificate for another name, though its chain passes", async () => {
    const result = await tlsHandshake({ host: HOST, port: otherName.port }, trust("ca.crt"));
    expect(result).toMatchObject({ ok: true, authorized: false, authorizationError: "ERR_TLS_CERT_ALTNAME_INVALID" });
  });

  it("says which trust the chain passes, and what stage 2's verification would say", async () => {
    const contexts = { combined: trust("other-ca.crt", "ca.crt"), supabase: trust("ca.crt"), nodeRoots: tls.createSecureContext({ ca: [...tls.rootCertificates] }) };
    expect(await probeTls({ host: HOST, port: good.port }, { contexts })).toMatchObject({ authorized: true, trust: "supabase", hostnameMatches: true, nodeRoots: { authorized: false } });
    expect(await probeTls({ host: HOST, port: otherName.port }, { contexts })).toMatchObject({ authorized: false, authorizationError: "ERR_TLS_CERT_ALTNAME_INVALID", trust: "supabase", hostnameMatches: false });
    const neither = { ...contexts, combined: trust("other-ca.crt"), supabase: trust("other-ca.crt") };
    expect(await probeTls({ host: HOST, port: good.port }, { contexts: neither })).toMatchObject({ authorized: false, trust: "none", hostnameMatches: null });
  });

  it("reports a server that refuses TLS, and one that does not answer, as codes only", async () => {
    expect(await tlsHandshake({ host: HOST, port: refuses.port }, trust("ca.crt"))).toEqual({ ok: false, error: "server-refused-tls" });
    const closed = await new Promise<number>((resolve) => {
      const s = net.createServer().listen(0, HOST, () => {
        const port = (s.address() as net.AddressInfo).port;
        s.close(() => resolve(port));
      });
    });
    expect(await tlsHandshake({ host: HOST, port: closed }, trust("ca.crt"))).toEqual({ ok: false, error: "ECONNREFUSED" });
  });

  it("reads only the host and port of a Postgres URL", () => {
    expect(targetOf("postgres://user:pw@db.example.test:6543/postgres?sslmode=require")).toEqual({ host: "db.example.test", port: 6543 });
    expect(targetOf("postgresql://user@[::1]/db")).toEqual({ host: "::1", port: 5432 });
    expect(targetOf("https://db.example.test")).toBeNull();
    expect(targetOf("not a url")).toBeNull();
  });

  it("trusts both Supabase CAs, each a CA certificate, and Node's roots", () => {
    expect(SUPABASE_CAS.map((c) => new X509Certificate(c)).map((c) => [c.subject.match(/CN=(.*)/)?.[1], c.ca])).toEqual([
      ["Supabase Root 2021 CA", true],
      ["Supabase Root 2021 CA", true],
    ]);
    const contexts = trustContexts();
    expect(trustContexts()).toBe(contexts);
  });

  it("the db-tls job prints no host, user or password, only labels and the port", async () => {
    const { getJob } = await import("@/server/jobs");
    const job = getJob("db-tls");
    expect(job).toMatchObject({ kind: "check", defaultIntervalMinutes: null, allowConcurrent: true });
    const before = process.env.DATABASE_URL;
    process.env.DATABASE_URL = `postgres://probe-user-x:probe-secret-y@${HOST}:${good.port}/probe-db-z`;
    const logs: string[] = [];
    try {
      const outcome = await job!.run({ db: undefined as never, trigger: "test", log: (m) => logs.push(m), budgetMs: 20_000, startedAt: Date.now() });
      // The test CA is in neither Supabase's CAs nor Node's roots: verification would refuse it.
      expect(outcome).toMatchObject({ ok: true, degraded: true, summary: { state: "checked", authorized: false, trust: "none", port: good.port } });
      const printed = JSON.stringify(outcome) + logs.join("\n");
      for (const secret of [HOST, "probe-user-x", "probe-secret-y", "probe-db-z"]) expect(printed).not.toContain(secret);
    } finally {
      if (before === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = before;
    }
  });
});
