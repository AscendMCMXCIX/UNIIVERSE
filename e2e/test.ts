import { test as base, expect, type BrowserContext } from "@playwright/test";

export * from "@playwright/test";

/*
  Every browser test also fails on an uncaught error in its pages: a crash, or React failing to
  hydrate the server's HTML (it then throws that part of the page away and draws it again), even
  when the test's own checks pass. A hydration mismatch shows no symptom a test would look for, so
  without this it goes unnoticed (it happened on Settings). A test that expects such an error opts
  out with test.use({ pageErrors: "allow" }). Pages of contexts a test opens itself
  (browser.newContext) are not watched.
*/
export const test = base.extend<{ pageErrors: "fail" | "allow" }>({
  pageErrors: ["fail", { option: true }],
  context: async ({ context, pageErrors, browserName, baseURL }, run) => {
    const errors: string[] = [];
    const counts = (e: Error) => !(browserName === "webkit" && ownLoadCutShort(e, baseURL));
    if (pageErrors === "fail") context.on("page", (page) => page.on("pageerror", (e) => counts(e) && errors.push(`${page.url()}: ${e.message}`)));
    const violations = await watchPolicyViolations(context);
    await run(context);
    expect(errors, "uncaught errors in the page").toEqual([]);
    expect(violations, "Content-Security-Policy violations (next.config.ts)").toEqual([]);
  },
});

/*
  Every browser test also fails on anything the pages' Content-Security-Policy (next.config.ts,
  PAGE_CSP; enforced since stage 2 of docs/OWNER_ACTIONS.md item 21, report-only in stage 1) refuses:
  an image, script, style, font, fetch, frame or form target from an address the policy does not
  list. A refused load can leave no other symptom a test would look for (a missing icon, a script
  that never ran), so this proves the policy on every page the suite opens, at every size and in
  WebKit. A new source the app really uses is added to the policy, not allowed here. Frames are
  watched too (the admin preview studio, the card studio). Pages of contexts a test opens itself
  (browser.newContext) are not watched.
*/
async function watchPolicyViolations(context: BrowserContext): Promise<string[]> {
  const violations: string[] = [];
  await context.exposeBinding("__cspViolation", ({ frame }, v: { disposition: string; directive: string; blocked: string; source: string }) => {
    violations.push(`${v.disposition === "report" ? "report-only" : "enforced"} ${v.directive} refused ${v.blocked || "(inline)"} on ${frame.url()}${v.source ? ` (${v.source})` : ""}`);
  });
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      const report = (window as unknown as { __cspViolation?: (v: unknown) => void }).__cspViolation;
      report?.({ disposition: e.disposition, directive: e.effectiveDirective, blocked: e.blockedURI, source: e.sourceFile ? `${e.sourceFile}:${e.lineNumber}` : "" });
    });
  });
  return violations;
}

/*
  Playwright's WebKit reports every error WebKit writes to the console as a page error, not only
  uncaught ones (it splits the text at the first colon: name "Fetch API cannot load http", message
  "/127.0.0.1:3199/… due to access control checks."). WebKit writes that line when a test's next
  page.goto cuts short a load of the page it leaves, such as a link's prefetch or the service
  worker's script. Access control never applies to the site's own address, so such a line is not
  an error in the page. The same line for any other address still fails the test.
*/
function ownLoadCutShort(e: Error, baseURL: string | undefined): boolean {
  if (!baseURL || !/cannot load https?$/i.test(e.name)) return false;
  return e.message.startsWith(`/${new URL(baseURL).host}/`) && e.message.endsWith(" due to access control checks.");
}
