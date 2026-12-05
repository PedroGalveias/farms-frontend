import { beforeEach, describe, expect, it } from "vitest";
import {
  formatQuickSearchDistance,
  getNearestFarm,
  getQuickSearchProducts,
  getQuickSearchResults,
  LAST_SEARCH_STORAGE_KEY,
  parseQuickSearchKeys,
  productMatchesCategory,
  readLastQuickSearch,
  writeLastQuickSearch,
} from "@/lib/quick-search";
import type { Farm } from "@/types/farm";

// Pins the exact ordering and scoring rules of quick search, which the broad
// behavioural tests in quick-search.test.ts exercise without asserting each
// tie-break.

function farm(id: string, overrides: Partial<Farm> = {}): Farm {
  return {
    id,
    name: id,
    address: "Main Street 1, 3000 Bern",
    canton: "BE",
    coordinates: "",
    categories: ["Gemüse"],
    created_at: "2026-01-01T00:00:00Z",
    updated_at: null,
    ...overrides,
  };
}

const ids = (results: { farm: { id: string } }[]) =>
  results.map((r) => r.farm.id);

describe("parseQuickSearchKeys", () => {
  it("trims each key before validating it", () => {
    expect(parseQuickSearchKeys(" Früchte , Gemüse ")).toEqual([
      "Früchte",
      "Gemüse",
    ]);
  });
});

describe("productMatchesCategory", () => {
  it("matches when either side contains the other", () => {
    expect(productMatchesCategory("Eggs", "Free range eggs")).toBe(true);
    expect(productMatchesCategory("Free range eggs", "Eggs")).toBe(true);
  });

  it("folds plurals and punctuation before comparing", () => {
    expect(productMatchesCategory("Apple juices", "apple-juice")).toBe(true);
    expect(productMatchesCategory("Fresh vegetables", "vegetable")).toBe(true);
    expect(productMatchesCategory("Fruits", "fruit")).toBe(true);
    expect(productMatchesCategory("juices", "juice")).toBe(true);
  });

  it("never matches an empty or punctuation-only value", () => {
    expect(productMatchesCategory("", "Eggs")).toBe(false);
    expect(productMatchesCategory("Eggs", " -- ")).toBe(false);
  });
});

describe("getQuickSearchProducts", () => {
  it("counts each group once per farm, skips blanks and sorts by count then name", () => {
    expect(
      getQuickSearchProducts([
        farm("a", {
          categories: ["Karotten", "Gemüse", "  ", "Honig und Süßstoffe"],
        }),
        farm("b", { categories: ["Gemüse", "Eier"] }),
        farm("c", { categories: ["Früchte"] }),
      ]),
    ).toEqual([
      { category: "Gemüse", farmCount: 2 },
      { category: "Eier", farmCount: 1 },
      { category: "Früchte", farmCount: 1 },
      { category: "Honig und Süßstoffe", farmCount: 1 },
    ]);
  });
});

describe("getQuickSearchResults ordering", () => {
  const origin = { latitude: 46.948, longitude: 7.4474 };

  it("orders located farms by distance whatever order they arrive in", () => {
    const located = [
      farm("c", { coordinates: "47.37,8.54" }),
      farm("a", { coordinates: "46.95,7.45" }),
      farm("b", { coordinates: "47.05,7.6" }),
    ];
    for (const farms of [located, [...located].reverse()]) {
      expect(
        ids(
          getQuickSearchResults({
            farms,
            location: { coordinates: origin, label: "" },
            matchMode: "any",
            selectedProducts: ["Gemüse"],
          }),
        ),
      ).toEqual(["a", "b", "c"]);
    }
  });

  it("keeps a located farm ahead of an unlocated one that matches more", () => {
    const located = farm("located", {
      coordinates: "46.95,7.45",
      categories: ["Gemüse"],
    });
    const unlocated = farm("unlocated", { categories: ["Gemüse", "Eier"] });
    for (const farms of [
      [located, unlocated],
      [unlocated, located],
    ]) {
      expect(
        ids(
          getQuickSearchResults({
            farms,
            location: { coordinates: origin, label: "" },
            matchMode: "any",
            selectedProducts: ["Gemüse", "Eier"],
          }),
        ),
      ).toEqual(["located", "unlocated"]);
    }
  });

  it("puts nearer farms first, breaks distance ties by name, and unlocated farms last", () => {
    const results = getQuickSearchResults({
      farms: [
        farm("nowhere"),
        farm("far", { coordinates: "47.37,8.54" }),
        farm("near-b", { coordinates: "46.95,7.45" }),
        farm("near-a", { coordinates: "46.95,7.45" }),
        farm("also-nowhere"),
      ],
      location: { coordinates: origin, label: "" },
      matchMode: "any",
      selectedProducts: ["Gemüse"],
    });
    expect(ids(results)).toEqual([
      "near-a",
      "near-b",
      "far",
      "also-nowhere",
      "nowhere",
    ]);
    expect(results[0]!.distanceKm).toBeLessThan(1);
    expect(results.at(-1)?.distanceKm).toBeNull();
  });

  it("scores typed places: whole phrase, every word, then any word", () => {
    const results = getQuickSearchResults({
      farms: [
        farm("word", { address: "Seestrasse 4, 8000 Zürich", canton: "ZH" }),
        farm("none", { address: "Hauptgasse 2, 4500 Solothurn", canton: "SO" }),
        farm("phrase", {
          address: "Bahnhofstrasse 1, 8001 Zürich Enge",
          canton: "ZH",
        }),
        farm("tokens", { address: "Enge 9, 8002 Zürich", canton: "ZH" }),
      ],
      location: { coordinates: null, label: "Zürich-Enge" },
      matchMode: "any",
      selectedProducts: ["Gemüse"],
    });
    expect(ids(results)).toEqual(["phrase", "tokens", "word", "none"]);
    expect(results.map((r) => r.locationScore)).toEqual([3, 2, 1, 0]);
  });

  it("treats runs of punctuation as a single word break", () => {
    const [result] = getQuickSearchResults({
      farms: [
        farm("x", { address: "Seefeld, -- Enge 4, 8002 Zürich", canton: "ZH" }),
      ],
      location: { coordinates: null, label: "Seefeld Enge" },
      matchMode: "any",
      selectedProducts: ["Gemüse"],
    });
    expect(result!.locationScore).toBe(3);
  });

  it("ignores one-letter words when scoring a place", () => {
    const [result] = getQuickSearchResults({
      farms: [farm("x", { address: "Ring 1, 3000 Bern" })],
      location: { coordinates: null, label: "g q" },
      matchMode: "any",
      selectedProducts: ["Gemüse"],
    });
    expect(result!.locationScore).toBe(0);
  });

  it("gives every farm a zero place score without a typed place", () => {
    const [result] = getQuickSearchResults({
      farms: [farm("x")],
      location: { coordinates: null, label: "   " },
      matchMode: "any",
      selectedProducts: ["Gemüse"],
    });
    expect(result!.locationScore).toBe(0);
  });

  it("ranks farms matching more of an any-mode selection higher", () => {
    const results = getQuickSearchResults({
      farms: [
        farm("one", { categories: ["Gemüse"] }),
        farm("two", { categories: ["Gemüse", "Eier"] }),
      ],
      location: { coordinates: null, label: "" },
      matchMode: "any",
      selectedProducts: ["Gemüse", "Eier"],
    });
    expect(ids(results)).toEqual(["two", "one"]);
    expect(results[0]!.matchedProducts).toEqual(["Gemüse", "Eier"]);
  });

  it("fuzzy-matches a free-text category that mentions the selection", () => {
    const results = getQuickSearchResults({
      farms: [farm("free-text", { categories: ["Bio Eier vom Hof"] })],
      location: { coordinates: null, label: "" },
      matchMode: "any",
      selectedProducts: ["Eier"],
    });
    expect(ids(results)).toEqual(["free-text"]);
  });

  it("does not fuzzy-match a selection that normalises to nothing", () => {
    expect(
      getQuickSearchResults({
        farms: [farm("veg", { categories: ["Freilandgemüse"] })],
        location: { coordinates: null, label: "" },
        matchMode: "any",
        selectedProducts: ["--"],
      }),
    ).toEqual([]);
  });

  it("does not fuzzy-match a category that normalises to nothing", () => {
    expect(
      getQuickSearchResults({
        farms: [farm("blank", { categories: ["--"] })],
        location: { coordinates: null, label: "" },
        matchMode: "any",
        selectedProducts: ["Eier"],
      }),
    ).toEqual([]);
  });
});

describe("getNearestFarm", () => {
  it("keeps the first of two equally near farms", () => {
    const nearest = getNearestFarm(
      [
        { id: "first", coordinates: "46.95,7.45" },
        { id: "second", coordinates: "46.95,7.45" },
      ],
      { latitude: 46.9, longitude: 7.4 },
    );
    expect(nearest?.farm.id).toBe("first");
  });
});

describe("formatQuickSearchDistance boundaries", () => {
  it("switches format exactly at 1 km and 10 km", () => {
    expect(formatQuickSearchDistance(0.99)).toBe("Less than 1 km away");
    expect(formatQuickSearchDistance(1)).toBe("1.0 km away");
    expect(formatQuickSearchDistance(9.94)).toBe("9.9 km away");
    expect(formatQuickSearchDistance(10)).toBe("10 km away");
  });
});

describe("last search storage", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("uses a stable storage key", () => {
    expect(LAST_SEARCH_STORAGE_KEY).toBe("farms.lastQuickSearch");
  });

  it("rejects stored arrays, missing products and empty product lists", () => {
    for (const stored of [["Gemüse"], { matchMode: "any" }, { products: [] }]) {
      localStorage.setItem(LAST_SEARCH_STORAGE_KEY, JSON.stringify(stored));
      expect(readLastQuickSearch()).toBeNull();
    }
  });

  it("does not store an empty search", () => {
    writeLastQuickSearch({ matchMode: "all", products: [] });
    expect(localStorage.getItem(LAST_SEARCH_STORAGE_KEY)).toBeNull();
  });
});
