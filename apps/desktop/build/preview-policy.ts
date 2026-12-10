import { readFileSync } from "node:fs";
import type { IncomingMessage, OutgoingHttpHeader, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { servedPolicy } from "./policy.mjs";

/*
  vite preview serves a built folder the way the shell serves it: with the policy the shell sends with
  the app's page (build/policy.mjs, servedPolicy), on HTML responses alone, as Tauri 2 sets it.
  Scripts, styles, fonts and wasm get no policy header, and the worker runs under no policy of its
  own, as in the shell. So the browser tests run under the policy the shell would send with the folder
  they test, in both flavors (playwright.config.ts).

  The policy is worked out on every HTML response, from the folder being served and from
  src-tauri/tauri.conf.json as they stand then: a rebuild, or an edit to the committed policy (a later
  step adds an image source to img-src), needs no restart of the preview, and no copy of the policy
  can go stale. It is not set with preview.headers, which would put it on every response. If it cannot
  be worked out (no index.html, no policy in tauri.conf.json), the page is refused with status 500 and
  a policy that lets nothing run: the preview never serves the page without the shell's policy.
*/

/** The plugin's name. */
export const PREVIEW_POLICY = "uniiverse:preview-policy";

/** The header the shell sends the policy in. */
export const POLICY_HEADER = "Content-Security-Policy";

/** The policy a page is refused with when its own cannot be worked out: nothing may load or run. */
export const REFUSED_POLICY = "default-src 'none'";

export interface PreviewPolicyOptions {
  /** src-tauri/tauri.conf.json, whose app.security.csp is the committed policy. */
  tauriConfig: string;
}

/** What the plugin was given, for the config's tests. */
export interface PreviewPolicyApi {
  tauriConfig: string;
}

/** Whether a Content-Type header names an HTML document: text/html, whatever its parameters. */
export function isHtml(contentType: unknown): boolean {
  const value = Array.isArray(contentType) ? contentType[0] : contentType;
  return typeof value === "string" && value.split(";")[0]!.trim().toLowerCase() === "text/html";
}

/** The Content-Type among the headers given to writeHead: an object, or a list of names and values (flat or in pairs). */
function contentTypeIn(headers: OutgoingHttpHeaders | OutgoingHttpHeader[] | undefined): unknown {
  if (!headers) return undefined;
  if (Array.isArray(headers)) {
    const flat = headers.flat() as unknown[];
    for (let i = 0; i + 1 < flat.length; i += 2) if (String(flat[i]).toLowerCase() === "content-type") return flat[i + 1];
    return undefined;
  }
  return Object.entries(headers).find(([name]) => name.toLowerCase() === "content-type")?.[1];
}

/** The committed policy, app.security.csp, read from tauri.conf.json as it stands. */
export function committedPolicy(tauriConfig: string): unknown {
  const config = JSON.parse(readFileSync(tauriConfig, "utf8")) as { app?: { security?: { csp?: unknown } } };
  const csp = config.app?.security?.csp;
  if (csp === undefined || csp === null) throw new Error(`${tauriConfig} sets no app.security.csp, so the shell would serve the page with no policy`);
  return csp;
}

/**
 * Sets the policy on a response if, when its head is written, it is an HTML document. Every way a
 * response's head is written goes through writeHead: sirv calls it with the file's headers, and
 * Vite's own pages when they end (Node's implicit head). If the policy cannot be worked out, the page
 * is refused: status 500 and REFUSED_POLICY.
 */
export function policyOnHtml(res: ServerResponse, policy: () => string, onError: (error: unknown) => void): void {
  const writeHead = res.writeHead;
  res.writeHead = function (this: ServerResponse, statusCode: number, ...rest: unknown[]) {
    const headers = (typeof rest[0] === "string" ? rest[1] : rest[0]) as OutgoingHttpHeaders | OutgoingHttpHeader[] | undefined;
    let status = statusCode;
    if (!this.headersSent && isHtml(contentTypeIn(headers) ?? this.getHeader("content-type"))) {
      try {
        this.setHeader(POLICY_HEADER, policy());
      } catch (error) {
        onError(error);
        this.setHeader(POLICY_HEADER, REFUSED_POLICY);
        status = 500;
      }
    }
    return (writeHead as (...args: unknown[]) => ServerResponse).call(this, status, ...rest);
  } as ServerResponse["writeHead"];
}

/** The plugin: vite preview's HTML responses carry the shell's policy for the folder it serves. */
export function previewPolicy({ tauriConfig }: PreviewPolicyOptions): Plugin {
  const api: PreviewPolicyApi = { tauriConfig };
  return {
    name: PREVIEW_POLICY,
    api,
    configurePreviewServer(server) {
      const folder = resolve(server.config.root, server.config.build.outDir);
      const logger = server.config.logger;
      // Before Vite's own middleware (compression, the folder's files, the page fallback), so every response passes here.
      server.middlewares.use((_req: IncomingMessage, res: ServerResponse, next: () => void) => {
        policyOnHtml(
          res,
          () => servedPolicy(folder, committedPolicy(tauriConfig)).header,
          (error) => logger.error(`[${PREVIEW_POLICY}] the page was refused: ${error instanceof Error ? error.message : String(error)}`),
        );
        next();
      });
    },
  };
}
