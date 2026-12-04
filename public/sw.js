// Minimal service worker for the farms directory — no build tooling, no deps.
//
// Strategy:
//   • Navigations (pages): network-first, falling back to the last cached copy
//     of that page, then to a locale-matched offline page. This is what makes the
//     directory you last loaded available "in the field" with no signal.
//   • Static assets: immutable /_next/static responses are served cache-only on
//     a hit; other assets (fonts, images, non-immutable chunks) are
//     stale-while-revalidate.
//   • /api/farms: network-first, falling back to the last cached copy.
//
// Each kind has its own bounded cache (audit C2). With one shared cache, page
// writes pushed the oldest entries out first — the JS chunks — so a page that
// was still cached came back offline without the code to run it.
//
// Bump CACHE_GEN to invalidate everything on a breaking change.
const CACHE_PREFIX = "farms-cache-";
const CACHE_GEN = "v5";
const STATIC_CACHE = `${CACHE_PREFIX}static-${CACHE_GEN}`;
const PAGES_CACHE = `${CACHE_PREFIX}pages-${CACHE_GEN}`;
const DATA_CACHE = `${CACHE_PREFIX}data-${CACHE_GEN}`;
const CURRENT_CACHES = new Set([STATIC_CACHE, PAGES_CACHE, DATA_CACHE]);
// FIFO bounds, not LRU: a true LRU in the Cache API costs a delete and a put
// on every hit. Separate caches are what keep chunks safe from page churn.
const CACHE_LIMITS = {
  [STATIC_CACHE]: 200,
  [PAGES_CACHE]: 30,
  [DATA_CACHE]: 20,
};
const OFFLINE_URLS = [
  "/offline",
  "/de/offline",
  "/fr/offline",
  "/it/offline",
  "/rm/offline",
];
const OFFLINE_PATHS = new Set(OFFLINE_URLS);
const FARMS_API_URL = "/api/farms";

// Fetch an offline page for the precache. `credentials: "omit"` keeps the
// locale cookie off the request, so the proxy does not answer /offline with a
// 307 to the cookie's locale (audit C1). Should a redirect still happen, the
// followed response is rebuilt: a Response with `redirected: true` is
// rejected when it is later used to answer a navigation.
async function fetchForPrecache(url) {
  const response = await fetch(
    new Request(new URL(url, self.location.origin), {
      cache: "reload",
      credentials: "omit",
    }),
  );
  if (!response.ok) {
    throw new Error(`Precache failed for ${url}: ${response.status}`);
  }
  if (!response.redirected) {
    return response;
  }
  return new Response(await response.arrayBuffer(), {
    headers: response.headers,
    status: response.status,
    statusText: response.statusText,
  });
}

async function precacheOfflinePages() {
  const cache = await caches.open(PAGES_CACHE);
  await Promise.all(
    OFFLINE_URLS.map(async (url) => {
      await cache.put(url, await fetchForPrecache(url));
    }),
  );
}

self.addEventListener("install", (event) => {
  // Don't skipWaiting here: an updated worker should *wait* so the page can
  // offer a "refresh to update" banner, and only take over when the user opts
  // in (SKIP_WAITING below). The first-ever worker has nothing to wait behind,
  // so it still activates immediately.
  event.waitUntil(precacheOfflinePages());
});

// Which current cache an entry from an older generation belongs in, or null
// to drop it. Offline pages are skipped (they were just precached, and the
// old copies may be the redirected responses C1 fixed); so are search and
// private navigations, which this generation never stores.
function migrationTarget(url) {
  if (url.origin !== self.location.origin) return null;
  if (url.pathname === FARMS_API_URL) return DATA_CACHE;
  if (isCacheableAsset(url)) return STATIC_CACHE;
  if (OFFLINE_PATHS.has(url.pathname) || !isStorableNavigation(url)) {
    return null;
  }
  return PAGES_CACHE;
}

// Carry an older generation's entries over before deleting it, so updating
// the worker does not wipe what is available offline. Best effort: a failed
// copy only means that entry is fetched again next time.
async function migrateCache(name) {
  try {
    const old = await caches.open(name);
    const targets = new Map();
    for (const request of await old.keys()) {
      const target = migrationTarget(new URL(request.url));
      if (!target) continue;
      const response = await old.match(request);
      if (!response || !response.ok || response.redirected) continue;
      if (!targets.has(target)) targets.set(target, await caches.open(target));
      await targets.get(target).put(request, response);
    }
    for (const [target, cache] of targets) {
      await trimCache(cache, CACHE_LIMITS[target]);
    }
  } catch {
    /* best effort */
  }
}

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) => key.startsWith(CACHE_PREFIX) && !CURRENT_CACHES.has(key),
            )
            .map((key) => migrateCache(key).then(() => caches.delete(key))),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// Let the app's update banner activate a newly installed worker immediately.
self.addEventListener("message", (event) => {
  // 1. Explicitly verify that the message comes from the same origin
  if (event.origin && event.origin !== self.location.origin) {
    return;
  }

  // Only honor messages from same-origin clients.
  const sourceClient = event.source;
  if (!sourceClient || !sourceClient.url) {
    return;
  }

  let sourceUrl;
  try {
    sourceUrl = new URL(sourceClient.url);
  } catch {
    return;
  }

  if (sourceUrl.origin !== self.location.origin) {
    return;
  }

  if (event.data?.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

function isCacheableAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    /\.(?:js|css|woff2?|png|jpe?g|svg|gif|ico|webp)$/.test(url.pathname)
  );
}

// Next sends `immutable` for /_next/static only in production builds; dev
// sends no-cache and reuses URLs. Require both signals (fails safe).
function isImmutableAsset(url, response) {
  return (
    url.pathname.startsWith("/_next/static/") &&
    /(?:^|,)\s*immutable\s*(?:,|$)/i.test(
      response.headers.get("Cache-Control") || "",
    )
  );
}

function localizedOfflineUrl(pathname) {
  const locale = pathname.split("/")[1];
  return ["de", "fr", "it", "rm"].includes(locale)
    ? `/${locale}/offline`
    : "/offline";
}

// Navigations can carry credentials or Web Share Target content in the query
// string. Serving the response remains network-first, but those request URLs
// and their rendered responses must never be written to Cache Storage.
//
// A search (`q`) is not private, but its server HTML bakes in that one query:
// every keystroke-debounced URL would be its own entry, churning the page
// cache for pages nobody returns to. They are not stored either.
function isPrivateNavigation(url) {
  if (url.pathname.endsWith("/verify-email")) {
    return true;
  }

  return ["token", "code", "state", "title", "text", "url"].some((key) =>
    url.searchParams.has(key),
  );
}

function isStorableNavigation(url) {
  return !isPrivateNavigation(url) && !url.searchParams.has("q");
}

// Keep cache writes alive after the response has been handed to the page.
// Without waitUntil, a worker may be stopped before cache.put finishes — most
// visible on a slow device as an unexpectedly empty offline cache. Never let a
// failed best-effort cache write affect the network response.
//
// The clone must happen synchronously, before the page consumes the body:
// respondWith hands the body over as soon as its promise settles, so cloning
// after an await (e.g. after caches.open) fails and the write is silently lost.
function cacheResponse(cacheName, request, response) {
  if (!response.ok) {
    return Promise.resolve();
  }

  const copy = response.clone();
  return caches.open(cacheName).then(async (cache) => {
    await cache.put(request, copy);
    await trimCache(cache, CACHE_LIMITS[cacheName]);
  });
}

// Re-store a cache hit so it moves to the back of the eviction order. Without
// this the FIFO evicts the chunks cached first — the framework and runtime
// chunks every page needs, whose names survive deploys — while each deploy
// adds new ones. Once per URL per worker lifetime keeps the cost to a single
// write per chunk while the worker is awake.
const touched = new Set();
function touchCached(cacheName, request, hit) {
  if (touched.has(request.url)) {
    return Promise.resolve();
  }
  touched.add(request.url);
  const copy = hit.clone();
  return caches.open(cacheName).then((cache) => cache.put(request, copy));
}

// Drop the oldest entries (Cache Storage keeps insertion order) beyond the
// cache's bound. The precached offline pages are never evicted.
async function trimCache(cache, limit) {
  const keys = await cache.keys();
  const removable = keys.filter(
    (key) => !OFFLINE_PATHS.has(new URL(key.url).pathname),
  );
  const overflow = removable.length - limit;
  if (overflow > 0) {
    await Promise.all(
      removable.slice(0, overflow).map((key) => cache.delete(key)),
    );
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Only handle same-origin GETs; let everything else (APIs, tiles, POSTs) pass
  // straight through to the network.
  if (request.method !== "GET") {
    return;
  }
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  if (request.mode === "navigate") {
    const network = fetch(request);
    // Register the lifetime extension synchronously. Calling waitUntil only
    // after fetch resolves is too late in some browsers.
    if (isStorableNavigation(url)) {
      event.waitUntil(
        network
          .then((response) => cacheResponse(PAGES_CACHE, request, response))
          .catch(() => undefined),
      );
    }
    event.respondWith(
      network.catch(async () => {
        const cached = isPrivateNavigation(url)
          ? undefined
          : await caches.match(request);
        return cached || caches.match(localizedOfflineUrl(url.pathname));
      }),
    );
    return;
  }

  if (url.pathname === FARMS_API_URL) {
    const network = fetch(request);
    event.waitUntil(
      network
        .then((response) => cacheResponse(DATA_CACHE, request, response))
        .catch(() => undefined),
    );
    event.respondWith(
      network.catch(async () => {
        const cached = await caches.match(request);
        return (
          cached ||
          new Response(JSON.stringify({ error: "Farm data unavailable." }), {
            headers: { "Content-Type": "application/json" },
            status: 503,
          })
        );
      }),
    );
    return;
  }

  if (isCacheableAsset(url)) {
    // Immutable /_next/static hit: cache-only, no fetch. Any other hit:
    // stale-while-revalidate (still served if revalidation fails). Miss: the
    // network response is returned without waiting on Cache Storage. A failed
    // caches.match is treated as a miss. Both lifetimes are registered while
    // the fetch event is still being dispatched.
    // The touch's clone is taken before the hit is handed to the page.
    let touch = Promise.resolve();
    const cached = caches
      .match(request)
      .catch(() => undefined)
      .then((hit) => {
        if (hit && isImmutableAsset(url, hit)) {
          touch = touchCached(STATIC_CACHE, request, hit);
        }
        return hit;
      });
    const network = cached.then((hit) =>
      hit && isImmutableAsset(url, hit) ? undefined : fetch(request),
    );
    event.waitUntil(
      network
        .then((r) => (r ? cacheResponse(STATIC_CACHE, request, r) : touch))
        .catch(() => undefined),
    );
    event.respondWith(cached.then((hit) => hit || network));
  }
});
