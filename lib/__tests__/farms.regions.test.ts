import { describe, expect, it } from "vitest";
import {
  getCantonsInRegion,
  getRegionKeyForCanton,
  getRegionKeys,
  getTopFarmCategories,
  getUniqueFarmCantons,
  SWISS_CANTONS,
} from "@/lib/farms";
import type { Farm } from "@/types/farm";

describe("Swiss great regions", () => {
  it("maps every region to its cantons", () => {
    expect(
      Object.fromEntries(
        getRegionKeys().map((key) => [key, getCantonsInRegion(key)]),
      ),
    ).toEqual({
      region_leman: ["GE", "VD", "VS"],
      region_mittelland: ["BE", "FR", "JU", "NE", "SO"],
      region_nordwest: ["AG", "BL", "BS"],
      region_zurich: ["ZH"],
      region_ost: ["AI", "AR", "GL", "GR", "SG", "SH", "TG"],
      region_zentral: ["LU", "NW", "OW", "SZ", "UR", "ZG"],
      region_ticino: ["TI"],
    });
  });

  it("puts each of the 26 cantons in exactly one region", () => {
    const all = getRegionKeys().flatMap(getCantonsInRegion);
    expect(all).toHaveLength(26);
    expect(new Set(all)).toEqual(
      new Set(SWISS_CANTONS.map((canton) => canton.code)),
    );
  });

  it("finds a canton's region case-insensitively", () => {
    expect(getRegionKeyForCanton("ti")).toBe("region_ticino");
    expect(getRegionKeyForCanton("XX")).toBe("region_other");
    expect(getCantonsInRegion("region_nowhere")).toEqual([]);
  });
});

function farm(overrides: Partial<Farm>): Farm {
  return {
    id: "f",
    name: "F",
    address: "A",
    canton: "BE",
    coordinates: "46.9,7.4",
    categories: [],
    created_at: "2026-01-01T00:00:00Z",
    updated_at: null,
    ...overrides,
  };
}

describe("getUniqueFarmCantons", () => {
  it("tolerates a farm with no canton at all", () => {
    const farms = [
      { canton: undefined as unknown as string },
      { canton: " be " },
      { canton: "ZH" },
    ];
    expect(getUniqueFarmCantons(farms)).toEqual(["BE", "ZH"]);
  });
});

describe("getTopFarmCategories", () => {
  it("ranks by how many farms carry a group, then alphabetically", () => {
    const farms = [
      farm({ categories: ["Gemüse"] }),
      farm({ categories: ["Gemüse", "Früchte"] }),
      farm({ categories: ["Honig"] }),
      farm({ categories: ["Früchte", "Gemüse"] }),
      farm({ categories: ["Brot"] }),
    ];
    expect(getTopFarmCategories(farms)).toEqual([
      "Gemüse",
      "Früchte",
      // Products roll up to their group before counting.
      "Backwaren und Gebäck",
      "Honig und Süßstoffe",
    ]);
    expect(getTopFarmCategories(farms, 2)).toEqual(["Gemüse", "Früchte"]);
  });

  it("puts the larger group first wherever it appears in the input", () => {
    const farms = [
      farm({ categories: ["Honig"] }),
      farm({ categories: ["Gemüse"] }),
      farm({ categories: ["Gemüse"] }),
    ];
    expect(getTopFarmCategories(farms)).toEqual([
      "Gemüse",
      "Honig und Süßstoffe",
    ]);
  });
});
