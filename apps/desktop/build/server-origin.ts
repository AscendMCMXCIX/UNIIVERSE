/*
  The website's public origin, as the desktop's build takes it: UNIIVERSE_SERVER_ORIGIN, the server
  the shell talks to, fixed when the app is built (docs/2.0/decisions/0002-desktop-shell.md). The
  shell compiles the same variable in (src-tauri/src/lib.rs, SERVER_ORIGIN), and one `tauri build`
  gives the page's build (beforeBuildCommand) and cargo the same environment, so the two take the
  same value; a page built on its own with another value would name another server. The page names
  it where it shows people the website's address (src/platform/website-address.ts, through the
  define __UNIIVERSE_SERVER_ORIGIN__ in vite.config.ts): the value is the website's public address,
  which the binary already holds, and the variable's name never enters the bundle.

  The build takes only a value the shell would take, by the shell's own rule (parse_origin,
  src-tauri/src/server.rs), so the config fails to load, and the build stops, on a value the shell
  refuses. An app built with such a value would still start, but reach no server: the shell keeps
  the refusal (lib.rs, server_client), and every command that talks to the server fails with it
  (commands.rs, Shell::server: Error::Origin). build/server-origin.test.ts holds the two rules and
  the two defaults equal.
*/

/** The server the shell talks to when built without UNIIVERSE_SERVER_ORIGIN: lib.rs's None arm. */
export const DEFAULT_SERVER_ORIGIN = "http://127.0.0.1:3000";

/** A host the shell counts as this machine: localhost, 127.0.0.0/8 or [::1], as WHATWG URL writes them. */
function loopback(hostname: string): boolean {
  return hostname === "localhost" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname) || hostname === "[::1]";
}

/**
 * The origin the build names: UNIIVERSE_SERVER_ORIGIN's, or the default when it is unset. The value
 * must be one the shell takes (parse_origin): https with a host, or http on this machine's own
 * address (localhost, 127.0.0.0/8, [::1]); an origin and nothing more: the path "/" at most, no query,
 * fragment or user info. A "?" or "#" anywhere is refused as well: WHATWG URL reads an empty query or
 * fragment as none, where the shell's url crate reads it as present, and refuses it. Throws for
 * anything else, so the build stops. Returns the origin as written in a URL's origin: the scheme and
 * host in lower case, with no default port and no trailing slash ("https://uniiverse.example").
 */
export function serverOrigin(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const value = env.UNIIVERSE_SERVER_ORIGIN;
  if (value === undefined) return DEFAULT_SERVER_ORIGIN;
  const refuse = (why: string) =>
    new Error(`UNIIVERSE_SERVER_ORIGIN ${JSON.stringify(value)} is not a server the desktop app can talk to (src-tauri/src/server.rs, parse_origin): ${why}`);
  if (value.includes("?") || value.includes("#")) throw refuse("an origin has no query or fragment");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw refuse("it is not a URL");
  }
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "" || url.username !== "" || url.password !== "") throw refuse("an origin has no path, query, fragment or user info");
  if (url.protocol === "https:" && url.hostname !== "") return url.origin;
  if (url.protocol === "http:" && loopback(url.hostname)) return url.origin;
  throw refuse("https, or http on this machine's own address (localhost, 127.0.0.0/8, [::1]), only");
}
