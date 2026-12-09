/**
 * A path on this site, resolved, or null for anything else.
 *
 * Starting with "/" is not enough. Browsers read "\" as "/" and drop tabs and line breaks in an
 * address, so "/\evil.example" or "/<tab>/evil.example" leave the site. The path is resolved
 * against a placeholder origin and kept only when it stays there; anything with a backslash or a
 * control character is refused outright.
 */
export function appPath(next: string | null | undefined): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return null;
  if (/[\\\u0000-\u001f\u007f]/.test(next)) return null;
  const base = "http://uniiverse.invalid";
  try {
    const url = new URL(next, base);
    return url.origin === base ? `${url.pathname}${url.search}${url.hash}` : null;
  } catch {
    return null;
  }
}

/** Where to go after signing in: a path on this site (appPath), or "/" (each account's own start page). */
export function safeReturnPath(next: string | null | undefined): string {
  return appPath(next) ?? "/";
}
