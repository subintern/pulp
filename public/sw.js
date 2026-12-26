// pulp service worker — offline shell + faster repeat loads.
// Everything pulp does is client-side, so once the app shell, JS/CSS, fonts,
// and the Ghostscript/pdf.js workers are cached, the tools keep working with
// no network at all. No file bytes are ever cached or uploaded — only assets.

// Raise this when a file in public/ changes: those have no hash in their name,
// and the cache below serves them first.
const VERSION = "pulp-v5";
const CORE = ["/", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(CORE)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("pulp-v") && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// cache-first for the heavy static assets that make the tools work offline
const STATIC = /^\/(?:_next\/static\/|pdf-text\/|fonts\/|(?:gs-worker\.(?:js|wasm)|pdf\.worker\.min\.mjs|background-worker\.js)$)/;

function remember(event, res) {
  if (res.ok && res.status !== 206) {
    const copy = res.clone();
    event.waitUntil(caches.open(VERSION).then((cache) => cache.put(event.request, copy)).catch(() => {}));
  }
  return res;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // never touch cross-origin
  if (url.searchParams.has("src") || request.cache === "no-store") return;

  // page navigations: network-first, fall back to cache, then to the shell
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((res) => url.search ? res : remember(event, res))
        .catch(async () => (await caches.match(request)) || (await caches.match("/")))
    );
    return;
  }

  // page data for moving between tools: without this an offline visitor would
  // get a full reload there and lose the open file
  if (url.searchParams.has("_rsc") && request.headers.get("RSC") === "1") {
    event.respondWith(
      fetch(request)
        .then((res) => remember(event, res))
        .catch(async () => (await caches.match(request)) || Response.error())
    );
    return;
  }

  // static assets: cache-first, populate on miss
  if (STATIC.test(url.pathname)) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ||
          fetch(request).then((res) => remember(event, res))
      )
    );
  }
});
