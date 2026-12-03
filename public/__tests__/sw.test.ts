import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type EventHandler = (event: never) => void;

const listeners = new Map<string, EventHandler>();
const cache = { delete: vi.fn(), keys: vi.fn(), put: vi.fn() };
const cachesMock = {
  delete: vi.fn(),
  keys: vi.fn(),
  match: vi.fn(),
  open: vi.fn(),
};

async function loadWorker() {
  // sw.js is deliberately a classic service-worker script, not an ES module.
  // A runtime specifier keeps TypeScript from requiring module exports while
  // Vite can still execute the worker in this isolated global scope.
  const workerPath = "../sw.js";
  await import(/* @vite-ignore */ workerPath);
}

function navigationRequest(url: string) {
  const request = new Request(url);
  Object.defineProperty(request, "mode", { value: "navigate" });
  return request;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const IMMUTABLE = "public, max-age=31536000, immutable";

// Like dispatchFetch, but returns the un-awaited response promise so tests can
// observe ordering against Cache Storage and lifetime promises.
function dispatchFetchRaw(request: Request) {
  let responsePromise: Promise<Response> | undefined;
  const lifetimePromises: Promise<unknown>[] = [];
  const respondWith = vi.fn((promise: Promise<Response>) => {
    responsePromise = promise;
  });
  const waitUntil = vi.fn((promise: Promise<unknown>) => {
    lifetimePromises.push(promise);
  });
  const event = { request, respondWith, waitUntil };

  listeners.get("fetch")?.(event as never);
  // Captured before any await: lifetime registration must be synchronous.
  const waitUntilCallsDuringDispatch = waitUntil.mock.calls.length;

  if (!responsePromise) {
    throw new Error("Service worker did not respond to fetch event");
  }

  return {
    event,
    responsePromise,
    settle: () => Promise.all(lifetimePromises),
    waitUntilCallsDuringDispatch,
  };
}

async function dispatchFetch(request: Request) {
  let responsePromise: Promise<Response> | undefined;
  const lifetimePromises: Promise<unknown>[] = [];
  const respondWith = vi.fn((promise: Promise<Response>) => {
    responsePromise = promise;
  });
  const waitUntil = vi.fn((promise: Promise<unknown>) => {
    lifetimePromises.push(promise);
  });
  const event = {
    request,
    respondWith,
    waitUntil,
  };

  listeners.get("fetch")?.(event as never);

  if (!responsePromise) {
    throw new Error("Service worker did not respond to fetch event");
  }

  const response = await responsePromise;
  return {
    event,
    response,
    settle: () => Promise.all(lifetimePromises),
  };
}

beforeEach(async () => {
  vi.resetModules();
  listeners.clear();
  cache.put.mockReset().mockResolvedValue(undefined);
  cache.keys.mockReset().mockResolvedValue([]);
  cache.delete.mockReset().mockResolvedValue(true);
  cachesMock.delete.mockReset().mockResolvedValue(true);
  cachesMock.keys.mockReset().mockResolvedValue([]);
  cachesMock.match.mockReset().mockResolvedValue(undefined);
  cachesMock.open.mockReset().mockResolvedValue(cache);

  vi.stubGlobal("caches", cachesMock);
  vi.stubGlobal("fetch", vi.fn());
  vi.stubGlobal("self", {
    addEventListener: (type: string, handler: EventHandler) => {
      listeners.set(type, handler);
    },
    clients: { claim: vi.fn() },
    location: { origin: "https://farms.test" },
    skipWaiting: vi.fn(),
  });

  await loadWorker();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("service worker asset caching", () => {
  it("does not cache failed static-asset responses", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response("not found", { status: 404 }),
    );

    const { event, response, settle } = await dispatchFetch(
      new Request("https://farms.test/_next/static/chunk.js"),
    );

    expect(event.waitUntil).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(404);
    await settle();
    expect(cache.put).not.toHaveBeenCalled();
  });

  it("serves an immutable asset without fetching or writing again", async () => {
    cachesMock.match.mockResolvedValue(
      new Response("cached", { headers: { "Cache-Control": IMMUTABLE } }),
    );
    const { response, settle } = await dispatchFetch(
      new Request("https://farms.test/_next/static/x.js"),
    );
    await expect(response.text()).resolves.toBe("cached");
    await settle();
    expect(fetch).not.toHaveBeenCalled();
    expect(cache.put).not.toHaveBeenCalled();
  });

  it("revalidates a cached /_next/static asset that is not marked immutable", async () => {
    cachesMock.match.mockResolvedValue(new Response("cached"));
    vi.mocked(fetch).mockResolvedValue(new Response("fresh"));

    const { response, settle } = await dispatchFetch(
      new Request("https://farms.test/_next/static/x.js"),
    );

    await expect(response.text()).resolves.toBe("cached");
    expect(fetch).toHaveBeenCalledTimes(1);
    await settle();
    expect(cache.put).toHaveBeenCalledTimes(1);
    await expect((cache.put.mock.calls[0][1] as Response).text()).resolves.toBe(
      "fresh",
    );
  });

  it.each([
    ["without headers", undefined],
    ["with a max-age header", { "Cache-Control": "public, max-age=3600" }],
  ])(
    "serves a cached public asset %s and revalidates it",
    async (_label, headers) => {
      cachesMock.match.mockResolvedValue(new Response("cached", { headers }));
      vi.mocked(fetch).mockResolvedValue(new Response("fresh"));

      const { response, settle } = await dispatchFetch(
        new Request("https://farms.test/icon.svg"),
      );

      await expect(response.text()).resolves.toBe("cached");
      expect(fetch).toHaveBeenCalledTimes(1);
      await settle();
      expect(cache.put).toHaveBeenCalledTimes(1);
      await expect(
        (cache.put.mock.calls[0][1] as Response).text(),
      ).resolves.toBe("fresh");
    },
  );

  it("does not trust `immutable` outside /_next/static", async () => {
    cachesMock.match.mockResolvedValue(
      new Response("cached", { headers: { "Cache-Control": IMMUTABLE } }),
    );
    vi.mocked(fetch).mockResolvedValue(new Response("fresh"));

    const { response, settle } = await dispatchFetch(
      new Request("https://farms.test/icon.svg"),
    );

    await expect(response.text()).resolves.toBe("cached");
    await settle();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("still serves a cache hit when revalidation fails", async () => {
    cachesMock.match.mockResolvedValue(new Response("cached"));
    vi.mocked(fetch).mockRejectedValue(new TypeError("offline"));

    const { response, settle } = await dispatchFetch(
      new Request("https://farms.test/icon.svg"),
    );

    await expect(response.text()).resolves.toBe("cached");
    await expect(settle()).resolves.toBeDefined();
    expect(cache.put).not.toHaveBeenCalled();
  });

  it("treats a failed caches.match as a miss", async () => {
    cachesMock.match.mockRejectedValue(new Error("storage unavailable"));
    vi.mocked(fetch).mockResolvedValue(new Response("net"));

    const { response, settle } = await dispatchFetch(
      new Request("https://farms.test/_next/static/x.js"),
    );

    await expect(response.text()).resolves.toBe("net");
    await settle();
  });

  it("returns the network response when cache.put hits the quota", async () => {
    cache.put.mockRejectedValue(new DOMException("q", "QuotaExceededError"));
    vi.mocked(fetch).mockResolvedValue(new Response("net"));

    const { response, settle } = await dispatchFetch(
      new Request("https://farms.test/_next/static/x.js"),
    );

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe("net");
    await expect(settle()).resolves.toBeDefined();
  });

  it("returns the network response when eviction fails", async () => {
    cache.keys.mockRejectedValue(new Error("keys failed"));
    vi.mocked(fetch).mockResolvedValue(new Response("net"));

    const { response, settle } = await dispatchFetch(
      new Request("https://farms.test/_next/static/x.js"),
    );

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe("net");
    await expect(settle()).resolves.toBeDefined();
  });

  it("answers a miss without waiting on caches.open", async () => {
    const open = deferred<typeof cache>();
    cachesMock.open.mockReturnValue(open.promise);
    vi.mocked(fetch).mockResolvedValue(new Response("net"));

    const { responsePromise, settle } = dispatchFetchRaw(
      new Request("https://farms.test/_next/static/x.js"),
    );

    const response = await responsePromise;
    await expect(response.text()).resolves.toBe("net");
    expect(cache.put).not.toHaveBeenCalled();

    open.resolve(cache);
    await settle();
    expect(cache.put).toHaveBeenCalledTimes(1);
  });

  it("registers the asset lifetime synchronously during dispatch", () => {
    vi.mocked(fetch).mockResolvedValue(new Response("net"));

    const { waitUntilCallsDuringDispatch } = dispatchFetchRaw(
      new Request("https://farms.test/_next/static/x.js"),
    );

    expect(waitUntilCallsDuringDispatch).toBe(1);
  });

  it("evicts the oldest dynamic entries once the cache is bounded", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response("fresh"));
    const cachedRequests = Array.from(
      { length: 82 },
      (_, index) => new Request(`https://farms.test/page-${index}`),
    );
    cache.keys.mockResolvedValue(cachedRequests);

    const { settle } = await dispatchFetch(
      new Request("https://farms.test/_next/static/chunk.js"),
    );
    await settle();

    expect(cache.delete).toHaveBeenCalledTimes(2);
    expect(cache.delete).toHaveBeenNthCalledWith(1, cachedRequests[0]);
    expect(cache.delete).toHaveBeenNthCalledWith(2, cachedRequests[1]);
  });
});

describe("service worker clones before the page consumes the body", () => {
  it.each([
    ["navigation", () => navigationRequest("https://farms.test/de/directory")],
    ["/api/farms", () => new Request("https://farms.test/api/farms?page=1")],
    ["asset miss", () => new Request("https://farms.test/_next/static/x.js")],
  ])("caches the full %s body", async (_label, makeRequest) => {
    const body = "full body ".repeat(50);
    const open = deferred<typeof cache>();
    cachesMock.open.mockReturnValue(open.promise);
    vi.mocked(fetch).mockResolvedValue(new Response(body));

    const { responsePromise, settle } = dispatchFetchRaw(makeRequest());

    const response = await responsePromise;
    await expect(response.text()).resolves.toBe(body);

    open.resolve(cache);
    await settle();

    expect(cache.put).toHaveBeenCalledTimes(1);
    await expect((cache.put.mock.calls[0][1] as Response).text()).resolves.toBe(
      body,
    );
  });
});

describe("service worker navigation caching", () => {
  it("never caches verification tokens or Web Share Target content", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response("fresh"));

    const tokenRequest = navigationRequest(
      "https://farms.test/verify-email?token=secret",
    );
    const sharedRequest = navigationRequest(
      "https://farms.test/quick-search?title=Apples&url=https%3A%2F%2Fexample.test",
    );

    const tokenResult = await dispatchFetch(tokenRequest);
    const sharedResult = await dispatchFetch(sharedRequest);
    await Promise.all([tokenResult.settle(), sharedResult.settle()]);

    expect(tokenResult.event.waitUntil).not.toHaveBeenCalled();
    expect(sharedResult.event.waitUntil).not.toHaveBeenCalled();
    expect(cache.put).not.toHaveBeenCalled();
  });

  it("uses the matching locale's offline page", async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError("offline"));
    cachesMock.match.mockImplementation(async (request) => {
      return request === "/de/offline"
        ? new Response("Deutsch offline")
        : undefined;
    });

    const { response, settle } = await dispatchFetch(
      navigationRequest("https://farms.test/de/quick-search"),
    );

    await settle();
    await expect(response.text()).resolves.toBe("Deutsch offline");
    expect(cachesMock.match).toHaveBeenLastCalledWith("/de/offline");
  });
});

describe("service worker activation messages", () => {
  it("accepts an empty event.origin when the source client is same-origin", () => {
    listeners.get("message")?.({
      data: { type: "SKIP_WAITING" },
      origin: "",
      source: { url: "https://farms.test/directory" },
    } as never);

    expect(
      (self as unknown as { skipWaiting: ReturnType<typeof vi.fn> })
        .skipWaiting,
    ).toHaveBeenCalledOnce();
  });

  it("rejects a cross-origin source client", () => {
    listeners.get("message")?.({
      data: { type: "SKIP_WAITING" },
      origin: "",
      source: { url: "https://evil.test/" },
    } as never);

    expect(
      (self as unknown as { skipWaiting: ReturnType<typeof vi.fn> })
        .skipWaiting,
    ).not.toHaveBeenCalled();
  });
});
