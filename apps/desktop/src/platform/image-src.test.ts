import { afterEach, describe, expect, it, vi } from "vitest";
import * as web from "../../../../src/lib/image-src";
import { IMAGE_PRECONNECT, SERVER_IMAGE_ROUTES, shellImageAddress } from "./image-src";

/*
  The desktop's image seam (src/platform/image-src.ts, swapped for src/lib/image-src.ts): which
  addresses go to the shell's image scheme, on each base the shell can give it, and which stay as
  they are. The shell's own allowlist (src-tauri/src/images/route.rs) decides what it answers; these
  are the addresses it is asked for. The browser tests (e2e/images.spec.ts) see the pages ask for
  them.
*/

/** The shell's addresses for its scheme: Linux (and macOS), Windows with useHttpsScheme (the build's), and Windows without it. */
const BASES = ["imagecache://localhost/", "https://imagecache.localhost/", "http://imagecache.localhost/"];
const UUID = "3f2a6c1e-9b4d-4e8f-a1b2-c3d4e5f60718";

describe("the desktop's image addresses", () => {
  it("send Data Dragon's art, versioned and not, to the scheme's ddragon/ path", () => {
    for (const base of BASES) {
      expect(shellImageAddress("https://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Aatrox.png", base)).toBe(`${base}ddragon/cdn/16.22.1/img/champion/Aatrox.png`);
      expect(shellImageAddress("https://ddragon.leagueoflegends.com/cdn/16.22.1/img/spell/Summoner%20Flash.png", base)).toBe(`${base}ddragon/cdn/16.22.1/img/spell/Summoner%20Flash.png`);
      expect(shellImageAddress("https://ddragon.leagueoflegends.com/cdn/img/champion/splash/Ahri_3.jpg", base)).toBe(`${base}ddragon/cdn/img/champion/splash/Ahri_3.jpg`);
      expect(shellImageAddress("https://ddragon.leagueoflegends.com/cdn/img/perk-images/Styles/Domination/Electrocute/Electrocute.png", base)).toBe(`${base}ddragon/cdn/img/perk-images/Styles/Domination/Electrocute/Electrocute.png`);
    }
  });

  it("send CommunityDragon's files to the scheme's cdragon/ path, which the shell refuses until D9", () => {
    const crest = "latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/gold.svg";
    const position = "latest/plugins/rcp-fe-lol-clash/global/default/assets/images/position-selector/positions/icon-position-top.png";
    for (const base of BASES) {
      expect(shellImageAddress(`https://raw.communitydragon.org/${crest}`, base)).toBe(`${base}cdragon/${crest}`);
      expect(shellImageAddress(`https://raw.communitydragon.org/${position}`, base)).toBe(`${base}cdragon/${position}`);
    }
  });

  it("send the server's five image routes to the scheme's server/ path, with their query", () => {
    expect(SERVER_IMAGE_ROUTES).toEqual(["/api/avatars/", "/api/card-banners/", "/api/branding/", "/api/public/avatars/", "/api/public/card-banners/"]);
    for (const base of BASES) {
      expect(shellImageAddress(`/api/avatars/${UUID}?v=2`, base)).toBe(`${base}server/api/avatars/${UUID}?v=2`);
      expect(shellImageAddress(`/api/card-banners/${UUID}?v=17`, base)).toBe(`${base}server/api/card-banners/${UUID}?v=17`);
      expect(shellImageAddress("/api/branding/logo?v=1764000000000", base)).toBe(`${base}server/api/branding/logo?v=1764000000000`);
      expect(shellImageAddress("/api/branding/appBackground-static?v=3", base)).toBe(`${base}server/api/branding/appBackground-static?v=3`);
      expect(shellImageAddress(`/api/public/avatars/${UUID}?v=2`, base)).toBe(`${base}server/api/public/avatars/${UUID}?v=2`);
      expect(shellImageAddress(`/api/public/card-banners/${UUID}?v=4`, base)).toBe(`${base}server/api/public/card-banners/${UUID}?v=4`);
    }
  });

  it("leave everything else as it is: data:, blob:, the app's own files, other hosts and other server paths", () => {
    const others = [
      "data:image/png;base64,iVBORw0KGgo=",
      "blob:tauri://localhost/0a1b2c3d",
      "/resource-icons/op.gg.png",
      "/icons/icon-192.png",
      "https://example.com/picture.png",
      "http://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Aatrox.png",
      "https://ddragon.leagueoflegends.com.example/cdn/x.png",
      "https://ddragon.leagueoflegends.com",
      "/api/desktop/sync/pull",
      "/api/avatars",
      "api/avatars/x?v=1",
      "",
    ];
    for (const base of BASES) for (const address of others) expect(shellImageAddress(address, base)).toBe(address);
  });

  it("map an address only once: one that starts with the base is returned as it is", () => {
    for (const base of BASES) {
      for (const address of ["https://ddragon.leagueoflegends.com/cdn/img/champion/tiles/Ahri_0.jpg", `/api/card-banners/${UUID}?v=1`, "https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/iron.svg"]) {
        const once = shellImageAddress(address, base);
        expect(once.startsWith(base)).toBe(true);
        expect(shellImageAddress(once, base)).toBe(once);
      }
    }
  });

  it("connect to no image host early", () => {
    expect(IMAGE_PRECONNECT).toBeNull();
    expect(web.IMAGE_PRECONNECT).toBe("https://ddragon.leagueoflegends.com");
  });
});

describe("imageSrc on the desktop", () => {
  const g = globalThis as { window?: unknown };
  afterEach(() => {
    delete g.window;
    vi.resetModules();
  });

  /** A fresh copy of the module (and of native.ts, whose base it reads once), under `window`. */
  async function fresh(window?: unknown) {
    vi.resetModules();
    if (window !== undefined) g.window = window;
    return import("./image-src");
  }

  it("asks the shell's internals for the base, and maps on it; null and undefined pass through", async () => {
    const calls: unknown[][] = [];
    const { imageSrc } = await fresh({ __TAURI_INTERNALS__: { invoke: async () => null, convertFileSrc: (...args: unknown[]) => (calls.push(args), "imagecache://localhost/") } });
    expect(imageSrc("https://ddragon.leagueoflegends.com/cdn/16.22.1/img/item/1001.png")).toBe("imagecache://localhost/ddragon/cdn/16.22.1/img/item/1001.png");
    expect(imageSrc(`/api/avatars/${UUID}?v=9`)).toBe(`imagecache://localhost/server/api/avatars/${UUID}?v=9`);
    expect(imageSrc(null)).toBeNull();
    expect(imageSrc(undefined)).toBeUndefined();
    // Read once, whatever the number of images.
    expect(calls).toEqual([["", "imagecache"]]);
  });

  it("maps on https://imagecache.localhost/ outside the shell (K9)", async () => {
    const { imageSrc } = await fresh();
    expect(imageSrc("https://ddragon.leagueoflegends.com/cdn/img/champion/loading/Ahri_0.jpg")).toBe("https://imagecache.localhost/ddragon/cdn/img/champion/loading/Ahri_0.jpg");
  });
});
