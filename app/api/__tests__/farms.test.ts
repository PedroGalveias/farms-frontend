import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  createFarm: vi.fn(),
  getFarmsSnapshot: vi.fn(),
  revalidateTag: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidateTag: mocks.revalidateTag }));
vi.mock("@/lib/farms-service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/farms-service")>();
  return {
    ...original,
    createFarm: mocks.createFarm,
    getFarmsSnapshot: mocks.getFarmsSnapshot,
  };
});

import { GET, POST } from "@/app/api/farms/route";
import { FarmsApiError } from "@/lib/farms-service";

afterEach(() => {
  vi.clearAllMocks();
});

const ORIGIN = "http://localhost:3000";
const validPayload = {
  name: "Bauernhof Meier",
  address: "Dorfstrasse 1",
  canton: "BE",
  coordinates: "46.948,7.447",
  categories: ["vegetables"],
  products: ["carrots"],
};

const farm = {
  id: "farm-1",
  name: "Hof",
  address: "Dorfstrasse 1",
  canton: "BE",
  coordinates: "46.9,7.4",
  categories: ["Gemüse"],
  products: [
    {
      slug: "carrots",
      name_en: "Carrots",
      group: "vegetables",
      status: "AVAILABLE",
      last_confirmed_at: null,
    },
  ],
  created_at: "2026-01-01T00:00:00Z",
  updated_at: null,
};

function request(
  origin = ORIGIN,
  cookie = "farms-session=abc",
  payload: Record<string, unknown> = validPayload,
) {
  return new NextRequest(`${ORIGIN}/api/farms`, {
    body: JSON.stringify(payload),
    headers: {
      "content-type": "application/json",
      cookie,
      host: "localhost:3000",
      origin,
    },
    method: "POST",
  });
}

describe("POST /api/farms", () => {
  it("rejects the legacy payload that omits product identities", async () => {
    const legacyPayload: Record<string, unknown> = { ...validPayload };
    delete legacyPayload.products;
    const legacyRequest = new NextRequest(`${ORIGIN}/api/farms`, {
      body: JSON.stringify(legacyPayload),
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        origin: ORIGIN,
      },
      method: "POST",
    });

    const response = await POST(legacyRequest);

    expect(response.status).toBe(400);
    expect(mocks.createFarm).not.toHaveBeenCalled();
  });

  it("rejects cross-origin farm creation before contacting the backend", async () => {
    const response = await POST(request("https://evil.example"));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "Forbidden" });
    expect(mocks.createFarm).not.toHaveBeenCalled();
  });

  it("rejects semantically invalid farms before contacting the backend", async () => {
    const invalid = new NextRequest(`${ORIGIN}/api/farms`, {
      body: JSON.stringify({
        ...validPayload,
        canton: "XX",
        coordinates: "not coordinates",
        name: "   ",
      }),
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        origin: ORIGIN,
      },
      method: "POST",
    });

    const response = await POST(invalid);

    expect(response.status).toBe(400);
    expect(mocks.createFarm).not.toHaveBeenCalled();
  });

  it("rejects unknown taxonomy slugs", async () => {
    const invalid = new NextRequest(`${ORIGIN}/api/farms`, {
      body: JSON.stringify({ ...validPayload, products: ["mystery-item"] }),
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        origin: ORIGIN,
      },
      method: "POST",
    });

    const response = await POST(invalid);

    expect(response.status).toBe(400);
    expect(mocks.createFarm).not.toHaveBeenCalled();
  });

  it("forwards a same-origin authenticated creation and invalidates the list", async () => {
    mocks.createFarm.mockResolvedValue(undefined);

    const response = await POST(request());

    expect(response.status).toBe(201);
    expect(mocks.createFarm).toHaveBeenCalledWith(
      expect.objectContaining({
        ...validPayload,
        address: "Dorfstrasse 1",
        name: "Bauernhof Meier",
        idempotency_key: expect.any(String),
      }),
      "farms-session=abc",
    );
    expect(mocks.revalidateTag).toHaveBeenCalledWith("farms", { expire: 0 });
  });
});

describe("POST /api/farms idempotency", () => {
  const KEY = "3f2b8c1e-7a4d-4e5f-9b6a-1c2d3e4f5a6b";

  it("forwards the browser's key so a retried submission can be de-duplicated", async () => {
    mocks.createFarm.mockResolvedValue(undefined);

    await POST(
      request(ORIGIN, "farms-session=abc", {
        ...validPayload,
        idempotency_key: KEY,
      }),
    );
    await POST(
      request(ORIGIN, "farms-session=abc", {
        ...validPayload,
        idempotency_key: KEY,
      }),
    );

    const keys = mocks.createFarm.mock.calls.map(
      ([payload]) => payload.idempotency_key,
    );
    expect(keys).toEqual([KEY, KEY]);
  });

  it("still accepts a request from an older client that sends no key", async () => {
    mocks.createFarm.mockResolvedValue(undefined);

    const response = await POST(request());

    expect(response.status).toBe(201);
    expect(mocks.createFarm.mock.calls[0]![0].idempotency_key).toMatch(
      /^[0-9a-f-]{36}$/,
    );
  });

  it("rejects a malformed key instead of forwarding it", async () => {
    const response = await POST(
      request(ORIGIN, "farms-session=abc", {
        ...validPayload,
        idempotency_key: "nope",
      }),
    );

    expect(response.status).toBe(400);
    expect(mocks.createFarm).not.toHaveBeenCalled();
  });

  it("reports an upstream timeout as 504 and does not invalidate the list", async () => {
    const { FarmsApiError } = await import("@/lib/backend");
    mocks.createFarm.mockRejectedValue(new FarmsApiError("timed out", 504));

    const response = await POST(request());

    expect(response.status).toBe(504);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });
});

describe("GET /api/farms", () => {
  it("returns a product-free directory projection by default", async () => {
    mocks.getFarmsSnapshot.mockResolvedValue({ farms: [farm], complete: true });

    const response = await GET(new Request(`${ORIGIN}/api/farms?lang=de`));
    const body = (await response.json()) as {
      farms: Array<Record<string, unknown>>;
      complete: boolean;
    };

    expect(mocks.getFarmsSnapshot).toHaveBeenCalledWith();
    expect(body.complete).toBe(true);
    expect(body.farms[0]).not.toHaveProperty("products");
    expect(body.farms[0]).toHaveProperty("categories", ["Gemüse"]);
    expect(response.headers.get("cache-control")).toBe(
      "public, s-maxage=300, stale-while-revalidate=3600",
    );
  });

  it("says when the directory is partial", async () => {
    mocks.getFarmsSnapshot.mockResolvedValue({
      farms: [farm],
      complete: false,
    });

    const response = await GET(new Request(`${ORIGIN}/api/farms`));

    await expect(response.json()).resolves.toMatchObject({ complete: false });
  });

  it("selects requested ids without a shared-cache header", async () => {
    mocks.getFarmsSnapshot.mockResolvedValue({
      farms: [farm, { ...farm, id: "farm-2" }],
      complete: true,
    });

    const response = await GET(
      new Request(`${ORIGIN}/api/farms?ids=farm-2,%20,nope`),
    );

    const body = (await response.json()) as Array<{ id: string }>;
    expect(body.map((entry) => entry.id)).toEqual(["farm-2"]);
    expect(response.headers.get("cache-control")).toBeNull();
  });

  it("reports an upstream failure with its status", async () => {
    mocks.getFarmsSnapshot.mockRejectedValue(new FarmsApiError("down", 503));

    const response = await GET(new Request(`${ORIGIN}/api/farms`));

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "down" });
  });

  it("returns only command-index fields for the palette view", async () => {
    mocks.getFarmsSnapshot.mockResolvedValue({ farms: [farm], complete: true });

    const response = await GET(
      new Request(`${ORIGIN}/api/farms?view=command&lang=fr`),
    );

    await expect(response.json()).resolves.toEqual([
      {
        id: "farm-1",
        name: "Hof",
        address: "Dorfstrasse 1",
        canton: "BE",
      },
    ]);
    expect(mocks.getFarmsSnapshot).toHaveBeenCalledWith();
  });
});
