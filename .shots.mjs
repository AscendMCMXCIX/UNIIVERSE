import { chromium } from "@playwright/test";
const OUT = "/tmp/claude-0/-home-user/9feebe33-097f-54de-8c92-e19b570bde1e/scratchpad/shots";
const base = "http://127.0.0.1:4520";
const shots = JSON.parse(process.argv[2]);
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || undefined });
for (const s of shots) {
  const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, isMobile: s.mobile ?? false, hasTouch: s.mobile ?? false, deviceScaleFactor: s.mobile ? 2 : 1 });
  await ctx.addCookies([{ name: "uniiverse_view", value: "player", url: base }]);
  const page = await ctx.newPage();
  await page.goto(base + s.path);
  await page.locator('[data-testid="lookup-view"][data-ready="true"]').waitFor({ timeout: 30000 });
  await page.locator('[data-testid="lookup-builds-view"]').first().waitFor({ timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  const target = s.el ? page.locator('[data-testid="lookup-builds-view"]').first() : page;
  if (s.el) await target.scrollIntoViewIfNeeded();
  await target.screenshot({ path: `${OUT}/${s.name}.png`, fullPage: !s.el && (s.full ?? false) });
  const h = await page.locator('[data-testid="lookup-builds-view"]').first().evaluate((e) => Math.round(e.getBoundingClientRect().height));
  console.log(s.name, "builds height", h);
  await ctx.close();
}
await browser.close();
