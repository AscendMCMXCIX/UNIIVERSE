/*
  next/headers in the desktop. Cookies here are the page's own document cookies: the interface
  preferences the web app keeps in cookies (collapsed sidebar, rows per page, view mode) are written by
  client components through document.cookie and read back by server components through cookies(), as
  on the web. The desktop never keeps a session token in a cookie: the native shell holds its token
  (src-tauri/src/server.rs, reached only through src/platform/native.ts), and the member it stands
  for is src/platform/session-state.ts's snapshot.
*/

export interface CookieValue {
  name: string;
  value: string;
}

interface CookieOptions {
  path?: string;
  maxAge?: number;
  expires?: Date;
  sameSite?: "lax" | "strict" | "none" | boolean;
  secure?: boolean;
  httpOnly?: boolean;
  domain?: string;
}

function readAll(): CookieValue[] {
  if (typeof document === "undefined" || !document.cookie) return [];
  return document.cookie.split(/;\s*/).flatMap((pair) => {
    const at = pair.indexOf("=");
    if (at <= 0) return [];
    try {
      return [{ name: decodeURIComponent(pair.slice(0, at)), value: decodeURIComponent(pair.slice(at + 1)) }];
    } catch {
      return [];
    }
  });
}

function write(name: string, value: string, options: CookieOptions = {}): void {
  if (typeof document === "undefined") return;
  const parts = [`${encodeURIComponent(name)}=${encodeURIComponent(value)}`, `path=${options.path ?? "/"}`];
  if (options.maxAge !== undefined) parts.push(`max-age=${Math.floor(options.maxAge)}`);
  if (options.expires) parts.push(`expires=${options.expires.toUTCString()}`);
  const sameSite = options.sameSite === true ? "strict" : options.sameSite || "lax";
  parts.push(`samesite=${sameSite}`);
  if (options.secure) parts.push("secure");
  document.cookie = parts.join("; ");
}

export interface CookieStore {
  get(name: string): CookieValue | undefined;
  getAll(name?: string): CookieValue[];
  has(name: string): boolean;
  set(name: string, value: string, options?: CookieOptions): CookieStore;
  set(options: CookieOptions & { name: string; value: string }): CookieStore;
  delete(name: string): CookieStore;
  toString(): string;
}

const store: CookieStore = {
  get: (name) => readAll().find((c) => c.name === name),
  getAll: (name) => (name ? readAll().filter((c) => c.name === name) : readAll()),
  has: (name) => readAll().some((c) => c.name === name),
  set(nameOrOptions: string | (CookieOptions & { name: string; value: string }), value?: string, options?: CookieOptions) {
    if (typeof nameOrOptions === "string") write(nameOrOptions, value ?? "", options);
    else write(nameOrOptions.name, nameOrOptions.value, nameOrOptions);
    return store;
  },
  delete(name) {
    write(name, "", { maxAge: 0 });
    return store;
  },
  toString: () => (typeof document === "undefined" ? "" : document.cookie),
};

export async function cookies(): Promise<CookieStore> {
  return store;
}

export async function headers(): Promise<Headers> {
  const h = new Headers();
  if (typeof navigator !== "undefined") h.set("user-agent", navigator.userAgent);
  return h;
}

export async function draftMode(): Promise<{ isEnabled: boolean; enable(): void; disable(): void }> {
  return { isEnabled: false, enable() {}, disable() {} };
}
