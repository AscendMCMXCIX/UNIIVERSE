import { expect, test } from "./test";
import { png } from "./png";

/*
  Every response carries the site-wide security headers (next.config.ts): pages can be framed
  only by UNIIVERSE itself, content types are not sniffed, and the browser's camera, microphone
  and location stay off. The page policy (enforced, below) is not sent on API routes, so the routes
  serving stored images keep their own stricter one (Next would otherwise keep the site-wide header
  over theirs).
*/

test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "the same headers on every screen size"));

test("pages and API routes send the security headers", async ({ request }) => {
  for (const path of ["/", "/login", "/team", "/api/health"]) {
    const res = await request.get(path, { maxRedirects: 0 });
    const h = res.headers();
    expect(h["x-frame-options"], path).toBe("SAMEORIGIN");
    expect(h["x-content-type-options"], path).toBe("nosniff");
    expect(h["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
    expect(h["permissions-policy"], path).toContain("camera=()");
    if (path.startsWith("/api/")) {
      expect(h["content-security-policy"], path).toBeUndefined();
      expect(h["content-security-policy-report-only"], path).toBeUndefined();
    } else {
      expect(h["content-security-policy"], path).toContain("frame-ancestors 'self'");
      expect(h["content-security-policy"], path).toContain("object-src 'none'");
      // Data jobs' "web" check reads frame-ancestors before form-action (.github/workflows/data-jobs.yml).
      expect(h["content-security-policy"], path).toMatch(/frame-ancestors 'self'.*form-action 'self'/);
      // Since stage 2 the full policy is enforced, and no report-only copy is sent beside it.
      expect(h["content-security-policy-report-only"], path).toBeUndefined();
    }
  }
});

/*
  Stage 2 of docs/OWNER_ACTIONS.md item 21: the full page policy is enforced (next.config.ts), after
  stage 1 sent it report-only with no violation in CI or on production. Every browser test fails on a
  violation of it (e2e/test.ts), so these directives are the ones the whole suite proves. A build on
  Vercel adds upgrade-insecure-requests, which this http build leaves out (WebKit would upgrade the
  loopback address too): src/app/page-policy.test.ts, and the Production check on production.
*/
test("pages enforce the full policy, with only UNIIVERSE and Riot's image hosts as sources", async ({ request }) => {
  for (const path of ["/", "/login", "/team", "/offline.html", "/sw.js"]) {
    const res = await request.get(path, { maxRedirects: 0 });
    const h = res.headers();
    const policy = h["content-security-policy"] ?? "";
    expect(policy, path).toBeTruthy();
    expect(h["content-security-policy-report-only"], path).toBeUndefined();
    const directives = Object.fromEntries(policy.split(";").map((d) => d.trim().split(/\s+/)).map(([name, ...values]) => [name, values.join(" ")]));
    expect(directives, path).toEqual({
      "default-src": "'self'",
      "script-src": "'self' 'unsafe-inline'",
      "style-src": "'self' 'unsafe-inline'",
      "img-src": "'self' data: blob: https://ddragon.leagueoflegends.com https://raw.communitydragon.org",
      "font-src": "'self'",
      "connect-src": "'self'",
      "media-src": "'self'",
      "worker-src": "'self'",
      "manifest-src": "'self'",
      "frame-src": "'self'",
      "frame-ancestors": "'self'",
      "base-uri": "'self'",
      "form-action": "'self'",
      "object-src": "'none'",
    });
    // No report-uri or report-to: nothing collects reports. No eval: nothing the app runs needs it.
    expect(policy, path).not.toMatch(/report-uri|report-to|unsafe-eval/);
  }
});

test("the admin preview studio can still frame the app's own pages", async ({ page }) => {
  // No view cookie: the local owner opens in Admin Mode.
  await page.goto("/admin/previews");
  await expect(page.getByTestId("preview-frame")).toBeVisible();
  await expect(page.frameLocator('[data-testid="preview-frame"]').locator("body")).not.toBeEmpty();
});

test("a stored image keeps its own stricter policy", async ({ page }) => {
  // No view cookie: the local owner opens in Admin Mode. An app background is added, checked and
  // removed again, so other tests see the demo as it was. Branding's Images (on a desktop window one
  // section at a time: docs/RESPONSIVE.md, "One-screen desktop pages").
  await page.goto("/admin/branding?section=images");
  // A file chosen before the card is interactive is never seen: wait for it (it says so once hydrated).
  await expect(page.getByTestId("brand-appBackground")).toHaveAttribute("data-ready", "true");
  await page.getByLabel("Upload app background").setInputFiles({ name: "backdrop.png", mimeType: "image/png", buffer: png() });
  await expect(page.getByText("App background updated.")).toBeVisible();
  try {
    const res = await page.request.get("/api/branding/appBackground");
    expect(res.status()).toBe(200);
    const h = res.headers();
    expect(h["content-security-policy"]).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox");
    expect(h["x-content-type-options"]).toBe("nosniff");
  } finally {
    await page.getByRole("button", { name: /Remove/ }).last().click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(page.getByText("App background removed.")).toBeVisible();
  }
});
