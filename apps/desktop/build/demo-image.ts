import { existsSync, readFileSync } from "node:fs";
import type { Plugin } from "vite";

/*
  The demo database image, in the test flavor only (vite.config.ts): the web app's synthetic demo
  database, which scripts/ensure-demo-image.mjs builds into test-data/ (never committed). The test
  flavor's start (src/testing/start-inputs.ts) fetches it at /demo-db.tar.gz.
    - A build fails at its start if the image is missing, naming the command that makes it.
    - The development server serves it at /demo-db.tar.gz.
    - A build emits it as an asset of that name at the root of its folder (dist-test/), where
      vite preview serves it.
  The desktop has no public folder (vite.config.ts: publicDir: false), so this plugin is the only
  way the image reaches a build's folder.
*/

/** The image's name in the test flavor's folder, and the address the test start fetches. */
export const DEMO_IMAGE_FILE = "demo-db.tar.gz";
export const DEMO_IMAGE_URL = `/${DEMO_IMAGE_FILE}`;

export function demoImage({ file }: { file: string }): Plugin {
  const missing = () => `the demo database image ${file} is missing: run pnpm demo-image (pnpm build:test runs it)`;
  return {
    name: "uniiverse:demo-image",
    buildStart() {
      if (!existsSync(file)) this.error(missing());
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url?.split("?")[0] !== DEMO_IMAGE_URL || (request.method !== "GET" && request.method !== "HEAD")) return next();
        if (!existsSync(file)) {
          response.statusCode = 404;
          response.end(missing());
          return;
        }
        const body = readFileSync(file);
        // The bytes as they are: no Content-Encoding, which would have the browser unpack them.
        response.setHeader("Content-Type", "application/gzip");
        response.setHeader("Content-Length", String(body.length));
        response.setHeader("Cache-Control", "no-store");
        response.end(request.method === "HEAD" ? undefined : body);
      });
    },
    generateBundle() {
      if (!existsSync(file)) this.error(missing());
      this.emitFile({ type: "asset", fileName: DEMO_IMAGE_FILE, source: readFileSync(file) });
    },
  };
}
