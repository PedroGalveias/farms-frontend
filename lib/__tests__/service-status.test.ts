import { describe, expect, it } from "vitest";
import type { FarmsSnapshot } from "@/lib/farms-service";
import { serviceStatusFor } from "@/lib/service-status";
import type { Farm } from "@/types/farm";

const farm = { id: "farm-1", name: "Farm" } as Farm;

const fulfilled = (
  value: FarmsSnapshot,
): PromiseSettledResult<FarmsSnapshot> => ({ status: "fulfilled", value });

describe("serviceStatusFor", () => {
  it("reports offline when the snapshot was rejected", () => {
    expect(
      serviceStatusFor({ status: "rejected", reason: new Error("down") }),
    ).toBe("offline");
  });

  it("reports degraded for a partial snapshot with rows", () => {
    expect(
      serviceStatusFor(fulfilled({ farms: [farm], complete: false })),
    ).toBe("degraded");
  });

  it("reports degraded for a partial snapshot without rows", () => {
    expect(serviceStatusFor(fulfilled({ farms: [], complete: false }))).toBe(
      "degraded",
    );
  });

  it("reports online for a complete snapshot", () => {
    expect(serviceStatusFor(fulfilled({ farms: [farm], complete: true }))).toBe(
      "online",
    );
  });
});
