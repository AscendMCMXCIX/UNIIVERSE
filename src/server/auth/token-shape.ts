/**
 * The two kinds of session token (docs/2.0/PLAN.md, phase 8; ADR 0006). A website session's token
 * starts "s1." and a desktop session's "d1.", so a token's kind is known before any query, a rolled
 * back 1.0 server (whose rule wants "s1.") refuses every desktop token, and redaction and leak scans
 * can match either. The prefix is hashed with the rest (sessions.ts), so no client can change a
 * token's kind. The route proxy loads this module, so it imports nothing.
 */

export type SessionClient = "web" | "desktop";

/** Opaque session tokens carry a short prefix so the route proxy can tell them from legacy JWT cookies. */
export const SESSION_TOKEN_PREFIX = "s1.";
/** A desktop session's token: this prefix and 32 random bytes in base64url (43 characters). */
export const DESKTOP_TOKEN_PREFIX = "d1.";

const DESKTOP_TOKEN = /^d1\.[A-Za-z0-9_-]{43}$/;
/** The Authorization header exactly as the desktop's shell sends it. */
const DESKTOP_BEARER = /^Bearer (d1\.[A-Za-z0-9_-]{43})$/;

/** A website token: "s1." and at least 40 characters, the rule the website has always had. */
export function looksLikeSessionToken(value: string | null | undefined): boolean {
  return !!value && value.startsWith(SESSION_TOKEN_PREFIX) && value.length >= 40;
}

/** A desktop token: exactly "d1." and 43 base64url characters. */
export function looksLikeDesktopToken(value: string | null | undefined): boolean {
  return !!value && DESKTOP_TOKEN.test(value);
}

/** The kind of client a token is for, by the two rules above; null for anything else. */
export function tokenClient(value: string | null | undefined): SessionClient | null {
  if (looksLikeDesktopToken(value)) return "desktop";
  if (looksLikeSessionToken(value)) return "web";
  return null;
}

/** The desktop token in exactly "Bearer d1.<43 characters>", otherwise null (a website token included). */
export function desktopBearer(authorization: string | null | undefined): string | null {
  return (authorization && DESKTOP_BEARER.exec(authorization)?.[1]) || null;
}
