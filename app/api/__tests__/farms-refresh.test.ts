import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ revalidateTag: vi.fn() }));
vi.mock("next/cache", () => ({ revalidateTag: mocks.revalidateTag }));

import { POST } from "@/app/api/farms/refresh/route";
import {
  REFRESH_THROTTLE_MS,
  resetRefreshThrottle,
} from "@/lib/refresh-throttle";

beforeEach(() => {
  resetRefreshThrottle();
});

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

function request(
  headers: Record<string, string> = { origin: "https://farms.test" },
) {
  return new Request("https://farms.test/api/farms/refresh", {
    headers: { host: "farms.test", ...headers },
    method: "POST",
  });
}

describe("POST /api/farms/refresh", () => {
  it("expires the directory caches immediately rather than serving them stale", async () => {
    const response = await POST(request());

    expect(response.status).toBe(204);
    // A named profile ("max") is stale-while-revalidate: the refresh that
    // follows would still read the old snapshot. expire: 0 is the only
    // read-your-writes option available to a route handler.
    expect(mocks.revalidateTag.mock.calls).toEqual([
      ["farms", { expire: 0 }],
      ["farm-facets", { expire: 0 }],
    ]);
  });

  it("accepts a same-origin Referer when Origin is opaque", async () => {
    const response = await POST(
      request({ origin: "null", referer: "https://farms.test/de?canton=BE" }),
    );
    expect(response.status).toBe(204);
    expect(mocks.revalidateTag).toHaveBeenCalled();
  });

  it("rejects cross-origin requests", async () => {
    const response = await POST(request({ origin: "https://evil.test" }));

    expect(response.status).toBe(403);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });

  it("rejects requests with neither Origin nor Referer", async () => {
    const response = await POST(request({}));

    expect(response.status).toBe(403);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });

  it("acknowledges but does not repeat a refresh inside the throttle window", async () => {
    vi.useFakeTimers();
    await POST(request());
    expect(mocks.revalidateTag).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(REFRESH_THROTTLE_MS - 1);
    const throttled = await POST(request());
    expect(throttled.status).toBe(204);
    expect(mocks.revalidateTag).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(1);
    await POST(request());
    expect(mocks.revalidateTag).toHaveBeenCalledTimes(4);
  });
});
