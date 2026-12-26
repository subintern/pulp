// pulp service worker — offline shell + faster repeat loads.
// Everything pulp does is client-side, so once the app shell, JS/CSS, fonts,
// and the Ghostscript/pdf.js workers are cached, the tools keep working with
// no network at all. No file bytes are ever cached or uploaded — only assets.

// Raise this when a file in public/ changes: those have no hash in their name,
// and the cache below serves them first.
const VERSION = "pulp-v8";
const CORE = ["/", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"];
// what the tools load only when they need it; the installed app gets it ahead of time
const ENGINES = ["/pdf.worker.min.mjs", "/background-worker.js", "/gs-worker.js", "/gs-worker.wasm", "/pdf-text/worker.js", "/pdf-text/pulp_pdf.js", "/pdf-text/pulp_pdf_bg.wasm"];
const STOCKED = "/?stocked";

// cache-first for the heavy static assets that make the tools work offline
const STATIC = /^\/(?:_next\/static\/|pdf-text\/|fonts\/|(?:gs-worker\.(?:js|wasm)|pdf\.worker\.min\.mjs|background-worker\.js)$)/;
// scripts, styles and fonts as a page or another script names them
const NAMED = /\bstatic\/(?:chunks|css|media)\/[\w.~%()/-]+?\.(?:js|css|woff2)\b/g;

/**
 * Stores these addresses and what the pages among them need to start. `deep`: also every
 * tool's page and the scripts that load only once a file is open. Fails without a connection.
 */
async function stock(paths, deep) {
  const cache = await caches.open(VERSION);
  const seen = new Set();
  const take = async (path) => {
    if (!STATIC.test(path) || !(await cache.match(path))) {
      const res = await fetch(path);
      if (!res.ok || res.redirected) {
        // An unread error body can hold a browser fetch slot throughout installation.
        await res.body?.cancel();
        return [];
      }
      await cache.put(path, res).catch((e) => {
        if (e.name !== "QuotaExceededError") throw e; // a full disk must not hold back an update
      });
    }
    const script = path.startsWith("/_next/") && path.endsWith(".js");
    if (script ? !deep : /\.\w+$/.test(path)) return [];
    const text = (await (await cache.match(path))?.text()) ?? "";
    const found = [...text.matchAll(NAMED)].map(([name]) => `/_next/${name}`);
    // the front page links to every tool
    if (deep && path === "/") for (const [, page] of text.matchAll(/href="(\/[a-z-]+)"/g)) found.push(page);
    return found;
  };
  for (let next = paths; next.length; ) {
    const fresh = [...new Set(next)].filter((path) => !seen.has(path));
    for (const path of fresh) seen.add(path);
    next = (await Promise.all(fresh.map(take))).flat();
  }
}

// What worked without a connection before still does after an update: the old cache goes
// only after everything in it was fetched again.
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const old = (await caches.keys()).filter((k) => k.startsWith("pulp-v") && k !== VERSION);
      const requests = await Promise.all(old.map(async (k) => (await caches.open(k)).keys()));
      // Old chunk hashes can be gone. Discover their replacements from the current pages.
      const had = requests.flat().map((r) => new URL(r.url).pathname).filter((path) => !path.startsWith("/_next/static/"));
      await stock([...CORE, ...had], had.includes("/pdf.worker.min.mjs"));
      await self.skipWaiting();
    })()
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

// The installed app says so at every start. The front page differs after each release:
// then everything is looked through again.
self.addEventListener("message", (event) => {
  if (event.data !== "installed") return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(VERSION);
      const front = await (await fetch("/")).text();
      if ((await (await cache.match(STOCKED))?.text()) === front) return;
      await stock([...CORE, ...ENGINES], true);
      await cache.put(STOCKED, new Response(front));
    })().catch(() => {}) // no connection: the next start tries again
  );
});

function remember(event, res, key = event.request) {
  if (res.ok && res.status !== 206) {
    const copy = res.clone();
    event.waitUntil(caches.open(VERSION).then((cache) => cache.put(key, copy)).catch(() => {}));
  }
  return res;
}

/** From the network; the stored copy when that fails, or when nothing has come after 3 seconds. */
function newest(event, stored) {
  const { request } = event;
  const fresh = fetch(request).then((res) => (request.mode === "navigate" && new URL(request.url).search ? res : remember(event, res)));
  event.waitUntil(fresh.catch(() => {}));
  const late = new Promise((resolve) => setTimeout(resolve, 3000)).then(stored).then((hit) => hit || fresh);
  return Promise.race([fresh, late]).catch(async (e) => {
    const hit = await stored();
    if (hit) return hit;
    throw e;
  });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // never touch cross-origin
  if ([url.search, url.hash.slice(1)].some((s) => new URLSearchParams(s).has("src")) || request.cache === "no-store") return;

  // page navigations: a page that is not stored leads to the front page, which says why
  if (request.mode === "navigate") {
    event.respondWith(
      newest(event, () => caches.match(url.pathname)).catch(() =>
        url.pathname === "/" ? Response.error() : Response.redirect(`/?offline=${encodeURIComponent(url.pathname.slice(1))}`)
      )
    );
    return;
  }

  // page data for moving between tools: without this an offline visitor would
  // get a full reload there
  if (url.searchParams.has("_rsc") && request.headers.get("RSC") === "1") {
    event.respondWith(newest(event, () => caches.match(request)).catch(() => Response.error()));
    return;
  }

  // static assets: cache-first, populate on miss
  if (STATIC.test(url.pathname)) {
    event.respondWith(caches.match(url.pathname).then((hit) => hit || fetch(request).then((res) => remember(event, res, url.pathname))));
  }
});
