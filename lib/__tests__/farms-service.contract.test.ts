/**
 * The farms-service contract with the backend and with Next's cache: exact
 * request URLs and options, every error and fallback path, and the lifetime
 * each outcome is cached for. Complements farms-service.test.ts, which covers
 * the walk's behaviour; these pin the details mutation testing found loose.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cacheLife, cacheTag } from "next/cache";
import {
  createFarm,
  FarmsApiError,
  getFarmById,
  getFarmFacets,
  getFarms,
  getFarmsSnapshot,
  getFarmTaxonomy,
} from "@/lib/farms-service";
import type { CreateFarmPayload, Farm } from "@/types/farm";

const BASE = "https://farms-0ivm.onrender.com";
const FULL = 300;
const DEGRADED = 10;

beforeEach(() => {
  vi.mocked(cacheLife).mockClear();
  vi.mocked(cacheTag).mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function lastLifetime(): number | undefined {
  const last = vi.mocked(cacheLife).mock.calls.at(-1)?.[0];
  return (last as { revalidate?: number } | undefined)?.revalidate;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function farm(id: string, overrides: Partial<Farm> = {}): Farm {
  return {
    id,
    name: `Farm ${id}`,
    address: "Main Street 1",
    canton: "BE",
    coordinates: "46.9480,7.4474",
    categories: ["fruits"],
    created_at: "2026-01-01T00:00:00Z",
    updated_at: null,
    ...overrides,
  };
}

/** The URL of the n-th fetch call, as a URL. */
function urlOf(spy: ReturnType<typeof vi.spyOn>, call = 0): URL {
  return new URL(String(spy.mock.calls[call]![0]));
}

/**
 * A paginated backend: `pages` pages of one farm each, offsets in steps of
 * 100, the last with no cursor. `cursorFor` overrides the cursor scheme.
 */
function paginatedBackend(
  pages: number,
  cursorFor: (page: number) => string | null = (page) =>
    page + 1 < pages ? String((page + 1) * 100) : null,
) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input));
    const offset = Number(url.searchParams.get("offset") ?? "0");
    const page = Math.round(offset / 100);
    return json({ farms: [farm(`f${offset}`)], next_cursor: cursorFor(page) });
  });
}

describe("list request", () => {
  it("asks for the default locale and the largest page, without an offset first", async () => {
    const spy = paginatedBackend(1);
    await getFarms();
    const url = urlOf(spy);
    expect(`${url.origin}${url.pathname}`).toBe(`${BASE}/farms`);
    expect(url.searchParams.get("lang")).toBe("en");
    expect(url.searchParams.get("limit")).toBe("100");
    expect(url.searchParams.has("offset")).toBe(false);
    expect(url.searchParams.has("canton")).toBe(false);
    expect(url.searchParams.has("category")).toBe(false);
    expect(cacheTag).toHaveBeenCalledWith("farms");
  });

  it("sends a canonical canton and category filter", async () => {
    const spy = paginatedBackend(1);
    await getFarms({
      canton: " be ",
      categories: [" vegetables", "fruits", "  ", "fruits"],
    });
    const url = urlOf(spy);
    expect(url.searchParams.get("canton")).toBe("BE");
    expect(url.searchParams.get("category")).toBe("fruits,vegetables");
  });

  it("sends no category for a list of blanks", async () => {
    const spy = paginatedBackend(1);
    await getFarms({ categories: ["  "] });
    expect(urlOf(spy).searchParams.has("category")).toBe(false);
  });

  it("asks later pages by offset, with the same language and filters", async () => {
    const spy = paginatedBackend(3);
    await getFarms({ canton: "ZH" });
    const offsets = spy.mock.calls.map((_, call) =>
      urlOf(spy, call).searchParams.get("offset"),
    );
    // The second wave asks for two pages; the one past the end comes back empty.
    expect(offsets).toEqual([null, "100", "200", "300"]);
    for (let call = 0; call < offsets.length; call++) {
      expect(urlOf(spy, call).searchParams.get("lang")).toBe("en");
      expect(urlOf(spy, call).searchParams.get("canton")).toBe("ZH");
    }
  });

  it("bounds every request with an abort signal", async () => {
    const spy = paginatedBackend(2);
    await getFarms();
    for (const call of spy.mock.calls) {
      expect(call[1]?.signal).toBeInstanceOf(AbortSignal);
    }
  });
});

describe("parallel waves", () => {
  async function maxInFlight(pages: number) {
    let inFlight = 0;
    let max = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      inFlight += 1;
      max = Math.max(max, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 0));
      inFlight -= 1;
      const offset = Number(
        new URL(String(input)).searchParams.get("offset") ?? "0",
      );
      const page = offset / 100;
      return json({
        farms: [farm(`f${offset}`)],
        next_cursor: page + 1 < pages ? String((page + 1) * 100) : null,
      });
    });
    const snapshot = await getFarmsSnapshot();
    return { max, snapshot };
  }

  it("ramps up to six requests at once", async () => {
    const { max, snapshot } = await maxInFlight(30);
    expect(max).toBe(6);
    expect(snapshot.complete).toBe(true);
  });

  it("keeps to two at once during `next build`", async () => {
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    vi.resetModules();
    const service = await import("@/lib/farms-service");
    let inFlight = 0;
    let max = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      inFlight += 1;
      max = Math.max(max, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 0));
      inFlight -= 1;
      const offset = Number(
        new URL(String(input)).searchParams.get("offset") ?? "0",
      );
      return json({
        farms: [farm(`f${offset}`)],
        next_cursor: offset < 1000 ? String(offset + 100) : null,
      });
    });
    await service.getFarms();
    expect(max).toBe(2);
  });

  it("stops at the page cap and reports the directory incomplete", async () => {
    const spy = paginatedBackend(1000, (page) => String((page + 1) * 100));
    const snapshot = await getFarmsSnapshot();
    expect(spy).toHaveBeenCalledTimes(100);
    expect(snapshot.complete).toBe(false);
    expect(snapshot.farms).toHaveLength(100);
    expect(lastLifetime()).toBe(DEGRADED);
    expect(console.warn).toHaveBeenCalledWith(
      "[farms] page cap reached after 100 farms; serving partial directory",
    );
  });

  it("names the failed page and keeps what it had", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(json({ farms: [farm("a")], next_cursor: "100" }))
      .mockResolvedValueOnce(new Response("boom", { status: 500 }));
    const snapshot = await getFarmsSnapshot();
    expect(snapshot).toEqual({
      farms: [expect.objectContaining({ id: "a" })],
      complete: false,
    });
    expect(lastLifetime()).toBe(DEGRADED);
    expect(console.warn).toHaveBeenCalledWith(
      "[farms] page 1 failed after 1 farms; serving partial directory",
      expect.any(FarmsApiError),
    );
  });

  it("caches a finished walk for the full lifetime", async () => {
    paginatedBackend(3);
    const snapshot = await getFarmsSnapshot();
    expect(snapshot.complete).toBe(true);
    expect(snapshot.farms.map((entry) => entry.id)).toEqual([
      "f0",
      "f100",
      "f200",
    ]);
    expect(lastLifetime()).toBe(FULL);
  });
});

describe("sequential fallback (a cursor that is not a page-sized offset)", () => {
  it("follows the cursor one page at a time to the end", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(json({ farms: [farm("a")], next_cursor: "40" }))
      .mockResolvedValueOnce(json({ farms: [farm("b")], next_cursor: "90" }))
      .mockResolvedValueOnce(json({ farms: [farm("c")], next_cursor: null }));
    const snapshot = await getFarmsSnapshot();
    expect(snapshot.complete).toBe(true);
    expect(snapshot.farms.map((entry) => entry.id)).toEqual(["a", "b", "c"]);
    expect(urlOf(spy, 1).searchParams.get("offset")).toBe("40");
    expect(urlOf(spy, 2).searchParams.get("offset")).toBe("90");
    expect(lastLifetime()).toBe(FULL);
  });

  it("de-duplicates farms the cursor hands back twice", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(json({ farms: [farm("a")], next_cursor: "1" }))
      .mockResolvedValueOnce(
        json({ farms: [farm("a"), farm("b")], next_cursor: null }),
      );
    const snapshot = await getFarmsSnapshot();
    expect(snapshot.farms.map((entry) => entry.id)).toEqual(["a", "b"]);
  });

  it("serves what it has when a page fails", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(json({ farms: [farm("a")], next_cursor: "7" }))
      .mockRejectedValueOnce(new TypeError("offline"));
    const snapshot = await getFarmsSnapshot();
    expect(snapshot).toEqual({
      farms: [expect.objectContaining({ id: "a" })],
      complete: false,
    });
    expect(lastLifetime()).toBe(DEGRADED);
    expect(console.warn).toHaveBeenCalledWith(
      "[farms] page 1 failed after 1 farms; serving partial directory",
      expect.any(TypeError),
    );
  });

  it("stops at the page cap while a cursor is still offered", async () => {
    let n = 0;
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      n += 1;
      return json({ farms: [farm(`s${n}`)], next_cursor: `${n}x` });
    });
    const snapshot = await getFarmsSnapshot();
    expect(spy).toHaveBeenCalledTimes(100);
    expect(snapshot.complete).toBe(false);
    expect(lastLifetime()).toBe(DEGRADED);
    expect(console.warn).toHaveBeenCalledWith(
      "[farms] page cap reached after 100 farms; serving partial directory",
    );
  });

  it("stops when the time budget is spent", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.spyOn(globalThis, "fetch")
      .mockImplementationOnce(async () => {
        now = 25_000;
        return json({ farms: [farm("a")], next_cursor: "3" });
      })
      .mockResolvedValue(json({ farms: [farm("never")], next_cursor: null }));
    const snapshot = await getFarmsSnapshot();
    expect(snapshot).toEqual({
      farms: [expect.objectContaining({ id: "a" })],
      complete: false,
    });
    expect(console.warn).toHaveBeenCalledWith(
      "[farms] pagination budget spent after 1 farms; serving partial directory",
    );
  });
});

describe("first page failures", () => {
  it("reports a timeout as 504", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new DOMException("slow", "TimeoutError"),
    );
    await expect(getFarms()).rejects.toMatchObject({
      name: "FarmsApiError",
      status: 504,
      message: "The farms service took too long to respond.",
    });
    expect(lastLifetime()).toBe(DEGRADED);
  });

  it("reports another abort as an unreachable service", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      Object.assign(new Error("stopped"), { name: "AbortError" }),
    );
    await expect(getFarms()).rejects.toMatchObject({
      status: 502,
      message: "stopped",
    });
  });

  it("keeps the backend's own status and message", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("maintenance", { status: 503 }),
    );
    await expect(getFarms()).rejects.toMatchObject({
      status: 503,
      message: "maintenance",
    });
  });

  it("describes a thrown non-error", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue("nope");
    await expect(getFarms()).rejects.toMatchObject({
      status: 502,
      message: "The farms service could not be reached.",
    });
  });

  it.each([
    ["an object without farms", { data: [] }],
    ["farms that are not a list", { farms: "x" }],
    ["null", null],
    ["a string", "farms"],
  ])("rejects %s as an unexpected shape", async (_, body) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(body));
    await expect(getFarms()).rejects.toMatchObject({
      status: 502,
      message: "The farms service returned an unexpected response shape.",
    });
  });
});

describe("normalisation at the boundary", () => {
  it("canonicalises stock status casing and falls back to AVAILABLE", async () => {
    const product = (status: unknown) => ({
      slug: "s",
      name_en: "S",
      group: "fruits",
      status,
      last_confirmed_at: null,
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      json([
        farm("a", {
          products: [
            product("available"),
            product("seasonal"),
            product("Unavailable"),
            product("sold-out"),
            product(5),
          ] as Farm["products"],
        }),
      ]),
    );
    const [only] = await getFarms();
    expect(only!.products!.map((entry) => entry.status)).toEqual([
      "AVAILABLE",
      "SEASONAL",
      "UNAVAILABLE",
      "AVAILABLE",
      "AVAILABLE",
    ]);
  });

  it("gives a farm without categories an empty list", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      json([{ ...farm("a"), categories: undefined }]),
    );
    const [only] = await getFarms();
    expect(only!.categories).toEqual([]);
    expect(only).not.toHaveProperty("products");
  });
});

describe("getFarmTaxonomy", () => {
  const taxonomy = {
    lang: "de",
    categories: [{ slug: "fruits", name: "Früchte", translated: true }],
    products: [
      { slug: "apples", name: "Äpfel", translated: true, category: "fruits" },
    ],
  };

  it("asks for the locale's vocabulary and caches it in full", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(taxonomy));
    await expect(getFarmTaxonomy("de")).resolves.toEqual(taxonomy);
    const url = urlOf(spy);
    expect(`${url.origin}${url.pathname}`).toBe(`${BASE}/taxonomy`);
    expect(url.searchParams.get("lang")).toBe("de");
    expect(spy.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal);
    expect(cacheTag).toHaveBeenCalledWith("farm-taxonomy");
    expect(lastLifetime()).toBe(FULL);
  });

  it("defaults to English", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(json({ ...taxonomy, lang: "en" }));
    await getFarmTaxonomy();
    expect(urlOf(spy).searchParams.get("lang")).toBe("en");
  });

  it("treats a missing endpoint as durable", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({}, 404));
    await expect(getFarmTaxonomy("de")).resolves.toBeNull();
    expect(lastLifetime()).toBe(FULL);
  });

  it.each([
    ["a server error", () => Promise.resolve(json({}, 500))],
    ["a malformed body", () => Promise.resolve(json({ lang: "xx" }))],
    ["a network failure", () => Promise.reject(new TypeError("offline"))],
  ])("treats %s as transient", async (_, respond) => {
    vi.spyOn(globalThis, "fetch").mockImplementation(respond);
    await expect(getFarmTaxonomy("de")).resolves.toBeNull();
    expect(lastLifetime()).toBe(DEGRADED);
  });
});

describe("getFarmFacets", () => {
  it("asks for the locale's facets, tagged with the farm list too", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json({}, 404));
    await getFarmFacets("fr");
    const url = urlOf(spy);
    expect(`${url.origin}${url.pathname}`).toBe(`${BASE}/facets`);
    expect(url.searchParams.get("lang")).toBe("fr");
    expect(spy.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal);
    expect(cacheTag).toHaveBeenCalledWith("farms", "farm-facets");
  });
});

describe("getFarmById", () => {
  it("asks for one encoded id in the requested language", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(json(farm("x")));
    await getFarmById("a/b", "de");
    const url = urlOf(spy);
    expect(url.pathname).toBe("/farms/a%2Fb");
    expect(url.searchParams.get("lang")).toBe("de");
    expect(spy.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal);
    expect(cacheTag).toHaveBeenCalledWith("farms");
    expect(lastLifetime()).toBe(FULL);
  });

  it("sends no language when none is given", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(json(farm("x")));
    await getFarmById("x");
    expect(urlOf(spy).search).toBe("");
  });

  it("normalises the farm it returns", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      json({ ...farm("x"), categories: undefined }),
    );
    await expect(getFarmById("x")).resolves.toMatchObject({
      id: "x",
      categories: [],
    });
  });

  it("caches a 404 as a durable null", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({}, 404));
    await expect(getFarmById("gone")).resolves.toBeNull();
    expect(lastLifetime()).toBe(FULL);
  });

  it("throws the backend's status otherwise, briefly cached", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("down", { status: 500 }),
    );
    await expect(getFarmById("x")).rejects.toMatchObject({
      status: 500,
      message: "down",
    });
    expect(lastLifetime()).toBe(DEGRADED);
  });

  it.each([
    ["a list", [farm("x")]],
    ["null", null],
    ["a number", 3],
  ])("rejects %s as an unexpected shape", async (_, body) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(body));
    await expect(getFarmById("x")).rejects.toMatchObject({
      status: 502,
      message: "The farms service returned an unexpected response shape.",
    });
  });

  it("rejects a farm without an id", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ farm: farm("x") }));
    await expect(getFarmById("x")).rejects.toMatchObject({
      status: 502,
      message: "The farms service returned a farm without an id.",
    });
  });
});

describe("createFarm", () => {
  const payload = { name: "New" } as unknown as CreateFarmPayload;

  it("posts the payload, uncached, forwarding the session", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 201 }));
    await createFarm(payload, "session=abc");
    const [input, init] = spy.mock.calls[0]!;
    expect(String(input)).toBe(`${BASE}/farms`);
    expect(init).toMatchObject({
      method: "POST",
      cache: "no-store",
      body: JSON.stringify(payload),
      headers: { "Content-Type": "application/json", cookie: "session=abc" },
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("sends no cookie header without a session", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 201 }));
    await createFarm(payload);
    expect(spy.mock.calls[0]![1]?.headers).toEqual({
      "Content-Type": "application/json",
    });
  });

  it("keeps the backend's refusal", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("name taken", { status: 409 }),
    );
    await expect(createFarm(payload)).rejects.toMatchObject({
      status: 409,
      message: "name taken",
    });
  });

  it("reports a timeout, from any realm, as an unknown outcome", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue({ name: "TimeoutError" });
    await expect(createFarm(payload)).rejects.toMatchObject({
      status: 504,
      message: "The farms service timed out.",
    });
  });

  it("passes any other failure through", async () => {
    const offline = new TypeError("offline");
    vi.spyOn(globalThis, "fetch").mockRejectedValue(offline);
    await expect(createFarm(payload)).rejects.toBe(offline);
    vi.spyOn(globalThis, "fetch").mockRejectedValue(null);
    await expect(createFarm(payload)).rejects.toBeNull();
  });
});

describe("timeouts and deadlines", () => {
  it("gives the first page the cold-start budget and later pages the normal one", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    paginatedBackend(2);
    await getFarms();
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([20_000, 8000]);
  });

  it("gives sequential pages the normal budget too", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(json({ farms: [farm("a")], next_cursor: "7" }))
      .mockResolvedValueOnce(json({ farms: [farm("b")], next_cursor: null }));
    await getFarms();
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([20_000, 8000]);
  });

  it("never waits past the overall deadline, in whole milliseconds", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const timeout = vi.spyOn(AbortSignal, "timeout");
    vi.spyOn(globalThis, "fetch")
      .mockImplementationOnce(async () => {
        now = 21_000.6;
        return json({ farms: [farm("a")], next_cursor: "100" });
      })
      .mockResolvedValue(json({ farms: [farm("b")], next_cursor: null }));
    await getFarms();
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([20_000, 3999]);
  });

  it("stops the parallel walk the moment the budget is spent", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementationOnce(async () => {
        now = 25_000;
        return json({ farms: [farm("a")], next_cursor: "100" });
      })
      .mockResolvedValue(json({ farms: [farm("never")], next_cursor: null }));
    const snapshot = await getFarmsSnapshot();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(snapshot.complete).toBe(false);
    expect(console.warn).toHaveBeenCalledWith(
      "[farms] pagination budget spent after 1 farms; serving partial directory",
    );
  });

  it("does not report a non-timeout DOMException as a timeout", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new DOMException("stopped", "AbortError"),
    );
    await expect(getFarms()).rejects.toMatchObject({ status: 502 });
  });
});

describe("createFarm — a timeout seen only on the signal", () => {
  const payload = { name: "New" } as unknown as CreateFarmPayload;

  it("reports 504 when the signal timed out, whatever was thrown", async () => {
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(
      AbortSignal.abort(new DOMException("late", "TimeoutError")),
    );
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("body"));
    await expect(createFarm(payload)).rejects.toMatchObject({ status: 504 });
  });

  it("passes the error through when the signal aborted for another reason", async () => {
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(
      AbortSignal.abort(new DOMException("stop", "AbortError")),
    );
    const failure = new TypeError("body");
    vi.spyOn(globalThis, "fetch").mockRejectedValue(failure);
    await expect(createFarm(payload)).rejects.toBe(failure);
  });

  it("passes the error through when the signal carries no reason", async () => {
    const signal = AbortSignal.abort();
    Object.defineProperty(signal, "reason", { value: undefined });
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(signal);
    const failure = new TypeError("body");
    vi.spyOn(globalThis, "fetch").mockRejectedValue(failure);
    await expect(createFarm(payload)).rejects.toBe(failure);
  });
});
