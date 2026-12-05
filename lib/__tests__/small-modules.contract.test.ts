// Contract tests for small lib modules the mutation report showed as thinly
// pinned: exact outputs at their edges, not just the happy path.
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchCurrentUser } from "@/lib/auth-service";
import {
  FarmsApiError,
  getFarmsApiBaseUrl,
  readErrorMessage,
} from "@/lib/backend";
import { SWITZERLAND_BOUNDS, toFarmPoints } from "@/lib/map";
import { settingsHref, settingsReturnTo } from "@/lib/settings-navigation";
import { getSiteUrl } from "@/lib/site";
import {
  MAX_TRIP_STOPS,
  readTrip,
  TRIP_STORAGE_KEY,
  tripDirectionsUrl,
  writeTrip,
} from "@/lib/trip";
import type { Farm } from "@/types/farm";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  localStorage.clear();
});

describe("origins", () => {
  it("drops only a single trailing slash from the site URL", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://farms.example/");
    expect(getSiteUrl()).toBe("https://farms.example");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://farms.example/app");
    expect(getSiteUrl()).toBe("https://farms.example/app");
  });

  it("falls back to localhost for the site URL", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", undefined);
    expect(getSiteUrl()).toBe("http://localhost:3000");
  });

  it("drops only a single trailing slash from the backend URL", () => {
    vi.stubEnv("FARMS_API_BASE_URL", "http://backend.test/");
    expect(getFarmsApiBaseUrl()).toBe("http://backend.test");
    vi.stubEnv("FARMS_API_BASE_URL", "http://backend.test/v1");
    expect(getFarmsApiBaseUrl()).toBe("http://backend.test/v1");
  });

  it("falls back to the deployed backend", () => {
    vi.stubEnv("FARMS_API_BASE_URL", undefined);
    expect(getFarmsApiBaseUrl()).toBe("https://farms-0ivm.onrender.com");
  });
});

describe("readErrorMessage", () => {
  it("returns the trimmed body", async () => {
    await expect(
      readErrorMessage(new Response("  nope \n", { status: 400 })),
    ).resolves.toBe("nope");
  });

  it("names the status when the body is blank", async () => {
    await expect(
      readErrorMessage(new Response("  ", { status: 503 })),
    ).resolves.toBe("The farms service returned 503.");
    await expect(
      readErrorMessage(new Response(null, { status: 500 })),
    ).resolves.toBe("The farms service returned 500.");
  });

  it("FarmsApiError carries its name and status", () => {
    const error = new FarmsApiError("gone", 410);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("FarmsApiError");
    expect(error.message).toBe("gone");
    expect(error.status).toBe(410);
  });
});

describe("fetchCurrentUser — request and failures", () => {
  it("asks <backend>/me without caching, under a timeout", async () => {
    vi.stubEnv("FARMS_API_BASE_URL", "http://backend.test/");
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ user_id: "u1", role: "user" }));
    await fetchCurrentUser("farms-session=abc");
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toBe("http://backend.test/me");
    expect(init).toMatchObject({
      headers: { cookie: "farms-session=abc" },
      cache: "no-store",
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(timeout).toHaveBeenCalledWith(8000);
  });

  it("reports an unreachable backend as 503", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"));
    const error = await fetchCurrentUser("farms-session=abc").catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(FarmsApiError);
    expect(error).toMatchObject({
      status: 503,
      message: "Session check unavailable.",
    });
  });

  it("passes a 5xx body through as the message", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("down for maintenance", { status: 502 }),
    );
    await expect(fetchCurrentUser("farms-session=abc")).rejects.toMatchObject({
      status: 502,
      message: "down for maintenance",
    });
  });

  it("reports a non-JSON or unrecognised body as 502", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("<html>", { status: 200 }),
    );
    await expect(fetchCurrentUser("farms-session=abc")).rejects.toMatchObject({
      status: 502,
      message: "Unrecognised session response.",
    });
  });
});

describe("settings navigation", () => {
  it("links Settings to itself without a return target", () => {
    expect(settingsHref("/settings")).toBe("/settings");
    expect(settingsHref("/fr/settings")).toBe("/settings");
  });

  it("carries a locale-neutral, encoded return target", () => {
    expect(settingsHref("/fr/farm/a b")).toBe(
      "/settings?returnTo=%2Ffarm%2Fa%20b",
    );
  });

  it("accepts only in-app paths as return targets", () => {
    expect(settingsReturnTo(null)).toBeNull();
    expect(settingsReturnTo("")).toBeNull();
    expect(settingsReturnTo("farm/1")).toBeNull();
    expect(settingsReturnTo("//evil.example")).toBeNull();
    expect(settingsReturnTo("https://evil.example/")).toBeNull();
    expect(settingsReturnTo("/settings")).toBeNull();
    expect(settingsReturnTo("/de/settings")).toBeNull();
    expect(settingsReturnTo("/de/farm/1")).toBe("/farm/1");
    expect(settingsReturnTo("/")).toBe("/");
  });
});

describe("readTrip", () => {
  const stop = {
    id: "f1",
    name: "Hof",
    coordinates: "46.9,7.4",
    canton: "BE",
  };

  it("keeps only complete stops", () => {
    const broken = (["id", "name", "coordinates", "canton"] as const).map(
      (field) => ({ ...stop, [field]: 1 }),
    );
    localStorage.setItem(
      TRIP_STORAGE_KEY,
      JSON.stringify([null, 0, "f1", true, ...broken, stop]),
    );
    expect(readTrip()).toEqual([stop]);
  });

  it("caps the stops it reads", () => {
    const many = Array.from({ length: MAX_TRIP_STOPS + 3 }, (_, index) => ({
      ...stop,
      id: `f${index}`,
    }));
    localStorage.setItem(TRIP_STORAGE_KEY, JSON.stringify(many));
    expect(readTrip()).toEqual(many.slice(0, MAX_TRIP_STOPS));
  });

  it("stores under farms.trip, capped", () => {
    expect(TRIP_STORAGE_KEY).toBe("farms.trip");
    const many = Array.from({ length: MAX_TRIP_STOPS + 2 }, (_, index) => ({
      ...stop,
      id: `f${index}`,
    }));
    writeTrip(many);
    expect(JSON.parse(localStorage.getItem("farms.trip") ?? "null")).toEqual(
      many.slice(0, MAX_TRIP_STOPS),
    );
  });

  it("routes with the Maps URL API marker", () => {
    const url = new URL(tripDirectionsUrl([stop]) ?? "");
    expect(url.searchParams.get("api")).toBe("1");
  });

  it("reads anything but an array as an empty trip", () => {
    localStorage.setItem(TRIP_STORAGE_KEY, JSON.stringify({ 0: stop }));
    expect(readTrip()).toEqual([]);
  });
});

describe("toFarmPoints — bounds", () => {
  const farmAt = (latitude: number, longitude: number) =>
    ({
      id: `${latitude},${longitude}`,
      name: "Hof",
      address: "",
      canton: "BE",
      coordinates: `${latitude},${longitude}`,
      categories: [],
      created_at: "2026-01-01T00:00:00Z",
      updated_at: null,
    }) satisfies Farm;
  const { south, north, west, east } = SWITZERLAND_BOUNDS;

  it("keeps farms exactly on the framing bounds", () => {
    const edges = [
      farmAt(south, 7),
      farmAt(north, 7),
      farmAt(46.5, west),
      farmAt(46.5, east),
    ];
    expect(toFarmPoints(edges).map((point) => point.farm)).toEqual(edges);
  });

  it("drops farms just outside each bound", () => {
    const outside = [
      farmAt(south - 0.01, 7),
      farmAt(north + 0.01, 7),
      farmAt(46.5, west - 0.01),
      farmAt(46.5, east + 0.01),
    ];
    expect(toFarmPoints(outside)).toEqual([]);
  });
});
