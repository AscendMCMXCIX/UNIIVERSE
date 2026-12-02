import { afterEach, describe, expect, it, vi } from "vitest";

/*
  The pages' enforced Content-Security-Policy (next.config.ts, stage 2 of docs/OWNER_ACTIONS.md item
  21) as each kind of build sends it. A build on Vercel, served over https only, adds
  upgrade-insecure-requests; CI's build, served over http on the loopback address, leaves it out,
  since WebKit would upgrade the loopback links and forms to an https nothing answers.
  e2e/security-headers.spec.ts reads the headers CI's build actually sends; the Production check
  asserts the directive on production (scripts/live-check.mjs).
*/

async function pagePolicy(env: Record<string, string | undefined>): Promise<string[]> {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  const { default: config } = await import("../../next.config");
  const rules = await config.headers!();
  const csp = rules.filter((r) => r.headers.some((h) => h.key === "Content-Security-Policy"));
  expect(csp.map((r) => r.source)).toEqual(["/((?!api/).*)"]);
  expect(rules.flatMap((r) => r.headers).some((h) => /report-only/i.test(h.key))).toBe(false);
  return csp[0]!.headers.find((h) => h.key === "Content-Security-Policy")!.value.split("; ");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the pages' Content-Security-Policy", () => {
  it("on Vercel: the full policy, upgrading insecure requests", async () => {
    const policy = await pagePolicy({ VERCEL: "1", DDRAGON_BASE_URL: undefined });
    expect(policy.at(-1)).toBe("upgrade-insecure-requests");
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("object-src 'none'");
    // Data jobs' "web" check reads frame-ancestors before form-action.
    expect(policy.indexOf("frame-ancestors 'self'")).toBeLessThan(policy.indexOf("form-action 'self'"));
  });

  it("elsewhere: the same policy without the upgrade", async () => {
    const onVercel = await pagePolicy({ VERCEL: "1", DDRAGON_BASE_URL: undefined });
    const local = await pagePolicy({ VERCEL: undefined, DDRAGON_BASE_URL: undefined });
    expect(local).toEqual(onVercel.slice(0, -1));
  });

  it("lists another Data Dragon host's origin beside the default", async () => {
    const policy = await pagePolicy({ VERCEL: undefined, DDRAGON_BASE_URL: "https://cdn.example.test/ddragon/" });
    expect(policy).toContain("img-src 'self' data: blob: https://ddragon.leagueoflegends.com https://cdn.example.test https://raw.communitydragon.org");
  });
});
