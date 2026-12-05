import { describe, expect, it } from "vitest";
import { facetsFromFarms } from "@/lib/directory-facets";
import { DEFAULT_DIRECTORY_PARAMS } from "@/lib/directory-params";
import {
  directoryFilterKey,
  directorySeed,
  effectiveSortFor,
  NEWEST_FARMS_LIMIT,
  PAGE_SIZE,
} from "@/lib/directory-view";
import type { Farm } from "@/types/farm";

function farm(index: number, overrides: Partial<Farm> = {}): Farm {
  return {
    id: `f${index}`,
    name: `Hof ${String(index).padStart(3, "0")}`,
    address: "Dorfstrasse 1",
    canton: index % 2 === 0 ? "BE" : "ZH",
    coordinates: "46.95,7.45",
    categories: [index % 3 === 0 ? "Gemüse" : "Früchte"],
    created_at: new Date(Date.UTC(2026, 0, 1 + index)).toISOString(),
    updated_at: null,
    ...overrides,
  };
}

const FARMS = Array.from({ length: 60 }, (_, index) => farm(index));
const facets = facetsFromFarms(FARMS);

describe("directorySeed", () => {
  it("sends the first page, newest first, with the exact total", () => {
    const { farms, seed } = directorySeed({
      farms: FARMS,
      params: DEFAULT_DIRECTORY_PARAMS,
      facets,
      isNarrowed: false,
    });
    expect(seed.resultCount).toBe(60);
    expect(seed.resultIds).toHaveLength(PAGE_SIZE);
    expect(seed.resultIds.slice(0, 3)).toEqual(["f59", "f58", "f57"]);
    // The newest farms are already on the page: nothing extra is sent.
    expect(farms.map((entry) => entry.id)).toEqual(seed.resultIds);
    expect(seed.cantonCounts).toEqual({ BE: 30, ZH: 30 });
  });

  it("filters and counts like the client, and adds the hero's newest farms", () => {
    const { farms, seed } = directorySeed({
      farms: FARMS,
      params: {
        ...DEFAULT_DIRECTORY_PARAMS,
        selectedCanton: "BE",
        sortOption: "name",
      },
      facets,
      isNarrowed: false,
    });
    expect(seed.resultCount).toBe(30);
    expect(seed.resultIds[0]).toBe("f0");
    expect(seed.resultIds[1]).toBe("f2");
    // Contextual counts: the canton facet ignores the canton filter itself.
    expect(seed.cantonCounts).toEqual({ BE: 30, ZH: 30 });
    expect(seed.categoryCounts).toEqual({ Gemüse: 10, Früchte: 20 });
    // The three newest are off this page (two in ZH, f58 past it by name):
    // sent for the hero, not as results.
    const extra = farms.slice(seed.resultIds.length).map((entry) => entry.id);
    expect(extra).toEqual(["f59", "f58", "f57"]);
    expect(seed.resultIds).not.toContain("f58");
    expect(extra.length).toBeLessThanOrEqual(NEWEST_FARMS_LIMIT);
  });

  it("takes the narrowed dimension's counts from the facets", () => {
    const bern = FARMS.filter((entry) => entry.canton === "BE");
    const { seed } = directorySeed({
      farms: bern,
      params: { ...DEFAULT_DIRECTORY_PARAMS, selectedCanton: "BE" },
      facets,
      isNarrowed: true,
    });
    expect(seed.resultCount).toBe(30);
    expect(seed.cantonCounts).toEqual(facets.cantonCounts);
  });

  it("keys the seed to the location-free filter state", () => {
    const { seed } = directorySeed({
      farms: FARMS,
      params: {
        ...DEFAULT_DIRECTORY_PARAMS,
        searchTerm: "  Hof  ",
        sortOption: "nearest",
        radiusKm: 25,
      },
      facets,
      isNarrowed: false,
    });
    expect(seed.filterKey).toBe(
      directoryFilterKey({
        normalizedSearchTerm: "hof",
        selectedCanton: "all",
        selectedCategories: [],
        categoryMatchMode: "any",
        effectiveSort: "newest",
        activeRadiusKm: null,
        hasOrigin: false,
      }),
    );
  });
});

describe("effectiveSortFor", () => {
  it("falls back from nearest only without a location", () => {
    expect(effectiveSortFor("nearest", false)).toBe("newest");
    expect(effectiveSortFor("nearest", true)).toBe("nearest");
    expect(effectiveSortFor("name", false)).toBe("name");
  });
});
