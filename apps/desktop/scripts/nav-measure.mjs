#!/usr/bin/env node
/*
  Times navigation between the member's pages the same way on the website and on the desktop client,
  so the two can be compared on one machine (docs/2.0/PERFORMANCE.md, "How it is measured").

    Website (a production build on the in-memory demo, signed in as the demo member):
      UNIIVERSE_DB_MODE=memory UNIIVERSE_SEED_DEMO=true UNIIVERSE_REQUIRE_AUTH=false DATABASE_URL= \
        RIOT_API_KEY= pnpm start -p 3311
      node apps/desktop/scripts/nav-measure.mjs --target web --base http://127.0.0.1:3311

    Desktop client (its test flavor: the release build's code, plus the demo database image and the
    ?as=member sign-in this script uses; served by vite preview):
      pnpm --dir apps/desktop build:test && pnpm --dir apps/desktop exec vite preview --mode desktop-test --port 4318
      node apps/desktop/scripts/nav-measure.mjs --target desktop --base http://127.0.0.1:4318

  Each navigation clicks the page's own link and is timed from the click:
    ready    the address is the new page's, no loading skeleton is shown and the new page's heading is;
    settled  the last change to the page before 600 ms without any (streamed sections, images placed).
  Where both pages share their heading (a layout's), "ready" is not defined and only "settled" counts.
  The first round visits each page for the first time; later rounds are repeat visits. Starts are timed
  from navigation to the first page ready: on the desktop the first start creates the local database
  from its image, and the reload after it opens the database again.

  Synthetic demo data only: no account, address or name is printed, only paths and timings.
*/
import { createRequire } from "node:module";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(" ")
    .split(/\s*--/)
    .filter(Boolean)
    .map((pair) => {
      const [key, ...rest] = pair.trim().split(/\s+/);
      return [key, rest.join(" ") || "true"];
    }),
);
const target = args.target;
if (target !== "web" && target !== "desktop") throw new Error("--target web|desktop");
const base = new URL(args.base ?? (target === "web" ? "http://127.0.0.1:3311" : "http://127.0.0.1:4318"));
if (!["127.0.0.1", "localhost"].includes(base.hostname)) throw new Error("--base must be a local address");
const rounds = Number(args.rounds ?? 3);

/** The member's pages, each reached by a link on the page before it. */
const ROUTE = ["/players", "/leaderboards", "/matches", "/lookup", "/resources", "/overview", "/overview/matches", "/overview/champions", "/overview/accounts", "/team"];

// A persistent profile on disk, as WebView2 keeps the app's: in a throwaway (incognito) context Chromium
// keeps the origin-private file system in memory, and creating and opening the database there was about
// four times slower on 9 Dec 2026 (13.7 s and 1.2 s, against 3.2 s and 0.6 s on disk).
const profile = mkdtempSync(join(tmpdir(), "uniiverse-nav-"));
const context = await chromium.launchPersistentContext(profile, { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
if (target === "web") await context.addCookies([{ name: "uniiverse_demo_viewer", value: "member", url: base.origin }]);
const page = context.pages()[0] ?? (await context.newPage());
const errors = [];
page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 200)));

// A function, not a string: the website's security policy refuses string evaluation.
const READY = () => !document.querySelector('[role="status"][aria-label="Loading"]') && !!document.querySelector("h1");

async function startAt(path) {
  const started = Date.now();
  await page.goto(new URL(target === "desktop" ? `${path}?as=member` : path, base).href);
  await page.waitForFunction(READY, null, { timeout: 120_000, polling: "raf" });
  return Date.now() - started;
}

async function navigate(href) {
  return page.evaluate(
    async ({ href }) => {
      const link = [...document.querySelectorAll(`a[href="${href}"]`)].find((a) => a.getClientRects().length > 0);
      if (!link) return { href, error: "no visible link" };
      // The heading before the click: the new page's is another element, or the same one with new text.
      // (The desktop's router changes the address before it renders, so the address alone says nothing.)
      const before = document.querySelector("h1");
      const beforeText = before?.textContent ?? null;
      const loading = () => !!document.querySelector('[role="status"][aria-label="Loading"]');
      const t0 = performance.now();
      let last = t0;
      const observer = new MutationObserver(() => {
        last = performance.now();
      });
      observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      link.click();
      let ready = null;
      let arrived = false;
      await new Promise((resolve) => {
        (function check() {
          const now = performance.now();
          const heading = document.querySelector("h1");
          arrived = location.pathname === href && !loading() && !!heading;
          if (ready === null && arrived && (heading !== before || heading.textContent !== beforeText)) ready = now;
          if ((arrived && last > t0 && now - last > 600) || now - t0 > 20_000) return resolve();
          requestAnimationFrame(check);
        })();
      });
      observer.disconnect();
      if (!arrived || last === t0) return { href, error: "the page did not change within 20 s" };
      // ready: the new page's heading shown (null where the heading belongs to a layout both pages share);
      // settled: the last change to the page.
      return { href, ready: ready === null ? null : Math.round(ready - t0), settled: Math.round(last - t0) };
    },
    { href },
  );
}

// The first load; then a full load again (on the desktop: the database opened, not created).
const firstStart = await startAt("/team");
const laterStart = await startAt("/team");

const samples = [];
for (let round = 1; round <= rounds; round += 1) {
  for (const href of ROUTE) {
    const result = await navigate(href);
    samples.push({ round, ...result });
    await page.waitForTimeout(150);
  }
}

await context.close();
rmSync(profile, { recursive: true, force: true });

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
const summarise = (list) => ({
  count: list.length,
  readyMedian: median(list.filter((s) => s.ready !== null).map((s) => s.ready)),
  readyMax: list.some((s) => s.ready !== null) ? Math.max(...list.filter((s) => s.ready !== null).map((s) => s.ready)) : null,
  settledMedian: median(list.map((s) => s.settled)),
  settledMax: list.length ? Math.max(...list.map((s) => s.settled)) : null,
});
const ok = samples.filter((s) => s.error === undefined);
const summary = {
  target,
  measuredAt: new Date().toISOString(),
  firstStartMs: firstStart,
  laterStartMs: laterStart,
  firstVisits: summarise(ok.filter((s) => s.round === 1)),
  repeatVisits: summarise(ok.filter((s) => s.round > 1)),
  perRoute: Object.fromEntries(ROUTE.map((href) => [href, ok.filter((s) => s.href === href).map((s) => `${s.ready}/${s.settled}`).join(" ")])),
  failures: samples.filter((s) => s.error !== undefined),
  pageErrors: errors.length,
};
console.log(JSON.stringify(summary, null, 2));
if (args.out) writeFileSync(args.out, JSON.stringify({ summary, samples }, null, 2));
