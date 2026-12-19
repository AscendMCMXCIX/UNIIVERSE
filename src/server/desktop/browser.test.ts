import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fromBrowser } from "./browser";

/*
  What only a browser sends (PLAN-phase8 8e; the server design §3.5): Origin, which the Fetch
  standard adds to every request but a GET or a HEAD and to every CORS request, or Sec-Fetch-Site
  (Fetch Metadata). The desktop's shell (reqwest) and Node's fetch send neither; Node's fetch does
  send Sec-Fetch-Mode, so that header alone says nothing.
*/

describe("a request from a browser", () => {
  it("is one that carries Origin, whatever its value, or Sec-Fetch-Site", () => {
    const browsers: Record<string, string>[] = [
      { origin: "https://evil.example" },
      { origin: "https://team.example" },
      { origin: "null" },
      { origin: "" },
      { "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "same-site" },
      { "sec-fetch-site": "same-origin" },
      { "sec-fetch-site": "none" },
      { "Sec-Fetch-Site": "cross-site", "sec-fetch-mode": "cors" },
    ];
    for (const headers of browsers) expect(fromBrowser(new Headers(headers)), JSON.stringify(headers)).toBe(true);
  });

  it("is not one that carries neither: the shell's requests, and Node's fetch with its Sec-Fetch-Mode", () => {
    const others: Record<string, string>[] = [{}, { authorization: "Bearer x", "user-agent": "UNIIVERSE-Desktop/2.0.0" }, { "sec-fetch-mode": "cors" }, { "sec-fetch-dest": "empty", "sec-fetch-user": "?1" }, { referer: "https://team.example/" }];
    for (const headers of others) expect(fromBrowser(new Headers(headers)), JSON.stringify(headers)).toBe(false);
  });

  it("is read with has() alone, from a module that imports nothing (the proxy loads it)", () => {
    const asked: string[] = [];
    fromBrowser({ has: (name: string) => (asked.push(name), false) });
    expect(asked.sort()).toEqual(["origin", "sec-fetch-site"]);
    const source = readFileSync(new URL("./browser.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/^\s*import\s/m);
  });
});
