/*
  UNIIVERSE service worker. It does one thing: when a page cannot load, it tries the network again
  for a few seconds, and if the page still cannot load it shows a small offline page instead of the
  browser's error; that page loads the app again by itself once the connection answers. Nothing else is cached:
  no page, no data and nothing personal is kept on the device, so there is never an old version
  of the app or someone's data to serve. A new version of this file replaces the old one at once.

  The offline page is cached only when the worker installs, and a browser installs it again only
  when this file changes. So the cache's name ends with the first 8 hex digits of the SHA-256 of
  public/offline.html: an edited offline page changes this file, every installed app takes the new
  page, and the old cache is deleted on activation. src/components/service-worker.test.ts fails
  until the name matches the page (`sha256sum public/offline.html | cut -c1-8`).
*/
const CACHE = "uniiverse-offline-3be34a26";
const OFFLINE_URL = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add(new Request(OFFLINE_URL, { cache: "reload" }))));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
      // Pages load as fast as without a service worker: the browser starts the request at once.
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
      await self.clients.claim();
    })(),
  );
});

// A page's request can fail for a moment while the phone is online: iOS reuses a connection the
// server has closed, or the radio is still waking when the installed app opens. The browser's own
// retries all happen within a few milliseconds, and a failed navigation preload used to show the
// offline page at once, which then never left (12 Dec 2026, docs/MOBILE.md, "The offline page").
// So a failed preload is followed by the network itself, tried again for about 5 seconds while the
// device says it is online; offline, the offline page shows after the first failure.
const RETRY_PAUSES_MS = [500, 1500, 3000];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    (async () => {
      const { request } = event;
      // Only the request's own signal says the user left: an error's name is not trusted, since
      // a lost connection could be reported in more than one way.
      const cancelled = () => request.signal?.aborted === true;
      try {
        const preloaded = await event.preloadResponse;
        if (preloaded) return preloaded;
      } catch {
        // A navigation the user left (another link, the app closed) is not asked again.
        if (cancelled()) return Response.error();
      }
      // Only a page's GET is asked again: a form sent without JavaScript (a POST) must never be sent twice.
      const pauses = request.method === "GET" ? [0, ...RETRY_PAUSES_MS] : [0];
      for (const wait of pauses) {
        if (wait) {
          if (self.navigator.onLine === false) break;
          await pause(wait);
          if (self.navigator.onLine === false || cancelled()) break;
        }
        try {
          return await fetch(request);
        } catch {
          if (cancelled()) return Response.error();
        }
      }
      return (await caches.match(OFFLINE_URL)) || Response.error();
    })(),
  );
});
