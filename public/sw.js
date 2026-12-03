// Minimal service worker for the farms directory — no build tooling, no deps.
//
// Strategy:
//   • Navigations (pages): network-first, falling back to the last cached copy
//     of that page, then to a locale-matched offline page. This is what makes the
//     directory you last loaded available "in the field" with no signal.
//   • Static assets: immutable /_next/static responses are served cache-only on
//     a hit; other assets (fonts, images, non-immutable chunks) are
//     stale-while-revalidate.
//
// Bump CACHE_VERSION to invalidate everything on a breaking change.
const CACHE_VERSION = "farms-cache-v4";
const OFFLINE_URLS = [
  "/offline",
  "/de/offline",
  "/fr/offline",
  "/it/offline",
  "/rm/offline",
];
const OFFLINE_PATHS = new Set(OFFLINE_URLS);
const FARMS_API_URL = "/api/farms";
// A single bounded cache keeps the implementation small while preventing
// navigations and arbitrary `/api/farms?...` combinations from accumulating
// forever. Hashed static assets naturally age out with the oldest entries.
const MAX_DYNAMIC_ENTRIES = 80;

self.addEventListener("install", (event) => {
  // Don't skipWaiting here: an updated worker should *wait* so the page can
  // offer a "refresh to update" banner, and only take over when the user opts
  // in (SKIP_WAITING below). The first-ever worker has nothing to wait behind,
  // so it still activates immediately.
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(OFFLINE_URLS)),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION)
            .map((key) => caches.delete(key)),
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
function isPrivateNavigation(url) {
  if (url.pathname.endsWith("/verify-email")) {
    return true;
  }

  return ["token", "code", "state", "title", "text", "url"].some((key) =>
    url.searchParams.has(key),
  );
}

// Keep cache writes alive after the response has been handed to the page.
// Without waitUntil, a worker may be stopped before cache.put finishes — most
// visible on a slow device as an unexpectedly empty offline cache. Never let a
// failed best-effort cache write affect the network response.
//
// The clone must happen synchronously, before the page consumes the body:
// respondWith hands the body over as soon as its promise settles, so cloning
// after an await (e.g. after caches.open) fails and the write is silently lost.
function cacheResponse(request, response) {
  if (!response.ok) {
    return Promise.resolve();
  }

  const copy = response.clone();
  return caches.open(CACHE_VERSION).then(async (cache) => {
    await cache.put(request, copy);
    const keys = await cache.keys();
    const removable = keys.filter(
      (key) => !OFFLINE_PATHS.has(new URL(key.url).pathname),
    );
    const overflow = removable.length - MAX_DYNAMIC_ENTRIES;
    if (overflow > 0) {
      await Promise.all(
        removable.slice(0, overflow).map((key) => cache.delete(key)),
      );
    }
  });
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
    if (!isPrivateNavigation(url)) {
      event.waitUntil(
        network
          .then((response) => cacheResponse(request, response))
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
        .then((response) => cacheResponse(request, response))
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
    const cached = caches.match(request).catch(() => undefined);
    const network = cached.then((hit) =>
      hit && isImmutableAsset(url, hit) ? undefined : fetch(request),
    );
    event.waitUntil(
      network
        .then((r) => r && cacheResponse(request, r))
        .catch(() => undefined),
    );
    event.respondWith(cached.then((hit) => hit || network));
  }
});
