import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { BUILD_REPORT, type BuildReportApi } from "./build-report.ts";

/*
  The resource icons (the images decision record, ADR 0014): the icons of the library's own sites,
  which the web ships in its public folder (public/resource-icons/) and names in
  RESOURCE_ICON_ASSETS (src/domain/resource-entry.ts). The desktop has no public folder
  (vite.config.ts: publicDir: false), so this step is the only way they reach a build's folder, in
  both flavors.
    - A build emits each file of the folder as resource-icons/<name>, at the address the web's
      component gives it (src/components/resources/resource-icon.tsx): the app's own origin,
      which the page's policy allows ('self').
    - It records each name in the build report (build/build-report.ts, BuildReportApi), found by
      the report's name: the release scan allows a .png in the folder only as resource-icons/<name>
      for a recorded name (scripts/release-scan.mjs, check c).
    - The development server serves them at the same addresses.
    - A build fails at its start, and again as it writes its files, when RESOURCE_ICON_ASSETS and
      the folder disagree: a listed file the folder does not hold, a file it holds that the list
      does not name, or an address that is not /resource-icons/<name>.png.
*/

/** The step's name, in the page's build. */
export const RESOURCE_ICONS = "uniiverse:resource-icons";
/** The addresses' prefix, and the icons' folder in a build's folder. */
export const RESOURCE_ICONS_PATH = "/resource-icons/";

export interface ResourceIconsOptions {
  /** The web's folder of icons: <repo>/public/resource-icons. */
  dir: string;
  /** RESOURCE_ICON_ASSETS: each listed site's host → the icon's address, /resource-icons/<name>. */
  assets: Readonly<Record<string, string>>;
}

/** An icon's file name, from its address /resource-icons/<name>.png; null for any other address. */
export function iconName(address: string): string | null {
  const name = address.startsWith(RESOURCE_ICONS_PATH) ? address.slice(RESOURCE_ICONS_PATH.length) : "";
  return /^[\w-][\w.-]*\.png$/.test(name) ? name : null;
}

/** The icons' file names, from their addresses, sorted; or what is wrong with the list and the folder. */
export function resourceIconFiles({ dir, assets }: ResourceIconsOptions): { names: string[]; problems: string[] } {
  const problems: string[] = [];
  const listed = new Set<string>();
  for (const [host, address] of Object.entries(assets)) {
    const name = iconName(address);
    if (name) listed.add(name);
    else problems.push(`RESOURCE_ICON_ASSETS gives ${host} the address ${address}: an icon's address is ${RESOURCE_ICONS_PATH}<name>.png`);
  }
  if (!existsSync(dir)) return { names: [], problems: [...problems, `the resource icons' folder ${dir} is missing`] };
  const entries = readdirSync(dir, { withFileTypes: true });
  const files = new Set(entries.filter((entry) => entry.isFile()).map((entry) => entry.name));
  for (const entry of entries) if (!entry.isFile()) problems.push(`${dir} holds ${entry.name}, which is not a file`);
  for (const name of listed) if (!files.has(name)) problems.push(`RESOURCE_ICON_ASSETS names ${RESOURCE_ICONS_PATH}${name}, which ${dir} does not hold`);
  for (const name of files) if (!listed.has(name)) problems.push(`${dir} holds ${name}, which RESOURCE_ICON_ASSETS does not name: list it there, or remove the file`);
  return { names: [...listed].sort(), problems };
}

const failure = (problems: string[]) => `the resource icons and RESOURCE_ICON_ASSETS (src/domain/resource-entry.ts) disagree:\n  - ${problems.join("\n  - ")}`;

export function resourceIcons(options: ResourceIconsOptions): Plugin {
  let report: BuildReportApi | undefined;
  return {
    name: RESOURCE_ICONS,
    configResolved(config) {
      const api = config.plugins.find((plugin) => plugin.name === BUILD_REPORT)?.api as BuildReportApi | undefined;
      report = api?.kind === "page" ? api : undefined;
    },
    buildStart() {
      const { problems } = resourceIconFiles(options);
      if (problems.length) this.error(failure(problems));
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split("?")[0] ?? "";
        if (!path.startsWith(RESOURCE_ICONS_PATH) || (request.method !== "GET" && request.method !== "HEAD")) return next();
        // Only a listed address, as the list spells it: never a path the request makes up.
        const name = Object.values(options.assets).includes(path) ? iconName(path) : null;
        const file = name ? join(options.dir, name) : null;
        if (!file || !existsSync(file)) {
          response.statusCode = 404;
          response.end();
          return;
        }
        const body = readFileSync(file);
        response.setHeader("Content-Type", "image/png");
        response.setHeader("Content-Length", String(body.length));
        response.setHeader("Cache-Control", "no-store");
        response.end(request.method === "HEAD" ? undefined : body);
      });
    },
    generateBundle() {
      const { names, problems } = resourceIconFiles(options);
      if (problems.length) return this.error(failure(problems));
      if (!report) return this.error(`the build has no build report (${BUILD_REPORT}) to record the resource icons in: the release scan would refuse them`);
      for (const name of names) {
        this.emitFile({ type: "asset", fileName: `${RESOURCE_ICONS_PATH.slice(1)}${name}`, source: readFileSync(join(options.dir, name)) });
        report.resourceIcons.add(name);
      }
    },
  };
}
