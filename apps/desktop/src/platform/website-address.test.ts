import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SERVER_ORIGIN } from "../../build/server-origin.ts";
import { websiteAddress } from "./website-address";

/*
  Where the desktop's pages name the website (src/platform/website-address.ts): the origin the build
  wrote in, the server the shell talks to, never the page's own origin. The unit tests' define
  (vitest.config.ts) is the build's default.
*/

describe("the website's address on the desktop", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is the origin the build wrote in", () => {
    expect(websiteAddress()).toBe(__UNIIVERSE_SERVER_ORIGIN__);
    expect(websiteAddress()).toBe(DEFAULT_SERVER_ORIGIN);
  });

  it("is never the page's own origin", () => {
    vi.stubGlobal("window", { location: { origin: "tauri://localhost" } });
    expect(websiteAddress()).toBe(DEFAULT_SERVER_ORIGIN);
  });
});
