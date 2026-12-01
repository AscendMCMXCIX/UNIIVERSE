import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/*
  The service worker (public/sw.js) caches the offline page only when it installs, and a browser
  installs a worker again only when sw.js itself changes. An edited public/offline.html alone would
  never reach an installed app. So the cache's name carries a short hash of the offline page: editing
  the page means editing sw.js too, and this test fails until the two match.
*/

const ROOT = path.resolve(__dirname, "../..");
const SW = readFileSync(path.join(ROOT, "public/sw.js"), "utf8");
const OFFLINE = readFileSync(path.join(ROOT, "public/offline.html"));

describe("the service worker's offline cache", () => {
  it("is named after the offline page's content, so an edited page reinstalls the worker and is cached again", () => {
    const hash = createHash("sha256").update(OFFLINE).digest("hex").slice(0, 8);
    const names = [...SW.matchAll(/const CACHE = "([^"]+)";/g)].map((m) => m[1]);
    expect(names, "public/sw.js declares one CACHE").toHaveLength(1);
    expect(names[0], `public/offline.html changed: set CACHE in public/sw.js to "uniiverse-offline-${hash}"`).toBe(`uniiverse-offline-${hash}`);
  });

  it("caches that page alone, and deletes every other cache when it takes over", () => {
    expect(SW).toContain('const OFFLINE_URL = "/offline.html";');
    expect(SW).toContain("cache.add(new Request(OFFLINE_URL, { cache: \"reload\" }))");
    expect(SW).toContain("if (key !== CACHE) await caches.delete(key);");
  });
});
