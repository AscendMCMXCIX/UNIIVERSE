import { defineJob } from "./registry";
import { sslOption } from "@/server/db/create";
import { probeTls, targetOf } from "@/server/db/tls-probe";

/**
 * Database TLS check (docs/OWNER_ACTIONS.md item 21; added in stage 1, kept since stage 2 switched
 * verification on): whether the database's certificate passes the verification the connection uses.
 * It reads only DATABASE_URL's host and port, opens three TLS handshakes there (no sign-in, no
 * query: the SSLRequest, then TLS, then it closes), and reports labels and counts only: whether the
 * connection's verification accepts the certificate and Node's code when not, which trust the
 * chain passes (Supabase's CA, Node's roots or both), the chain's CA names and the certificate's
 * expiry, and how the connection is set up (`currentMode`). Never the host, a credential or an
 * error's message: the answer is printed in Data jobs' public log. Changes nothing.
 */
defineJob({
  key: "db-tls",
  kind: "check",
  description:
    "Check whether the database's TLS certificate would pass verification (three TLS handshakes with DATABASE_URL's host, no sign-in and no query): whether the connection would be accepted with Supabase's CA and Node's roots, which of them the certificate chain passes, the chain's CA names and the certificate's expiry. Reports no host or credential. Changes nothing.",
  defaultIntervalMinutes: null,
  allowConcurrent: true,
  run: async (ctx) => {
    const url = process.env.DATABASE_URL ?? "";
    if (!url) return { ok: true, degraded: true, error: "DATABASE_URL is not set: the database is the embedded one, which has no TLS.", summary: { state: "not-configured" } };
    const target = targetOf(url);
    if (!target) return { ok: false, error: "DATABASE_URL is not a postgres:// address.", summary: { state: "unreadable-url" } };
    const mode = sslOption(url);
    // How the connection is set up now: "verified" (stage 2's trust, the default for a hosted host),
    // "require" or "prefer" (encrypted, unverified: DATABASE_SSL's escape hatch), "false", or
    // "from-url-or-none" when the URL's own sslmode decides (or a local host).
    const current = mode === undefined ? "from-url-or-none" : typeof mode === "object" ? "verified" : String(mode);
    const result = await probeTls(target, { timeoutMs: Math.min(10_000, ctx.budgetMs) });
    if ("ok" in result) {
      ctx.log(`TLS handshake failed: ${result.error}`);
      return { ok: true, degraded: true, error: `No TLS handshake with the database (${result.error}).`, summary: { state: "no-handshake", error: result.error, port: target.port, currentMode: current } };
    }
    ctx.log(`verification ${result.authorized ? "would pass" : `would fail (${result.authorizationError})`}; chain trusted by: ${result.trust}; ${result.chain.length} certificates; expires ${result.leafValidTo ?? "unknown"}`);
    return {
      ok: true,
      degraded: !result.authorized,
      error: result.authorized ? undefined : `Verifying the database's certificate would refuse the connection (${result.authorizationError}).`,
      summary: { state: "checked", port: target.port, currentMode: current, ...result },
    };
  },
});
