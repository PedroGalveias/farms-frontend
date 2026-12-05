import { afterEach, describe, expect, it } from "vitest";
import {
  FARM_CACHE_STORAGE_KEY,
  readCachedFarms,
  SAVED_FARM_CACHE_STORAGE_KEY,
  writeCachedFarms,
} from "@/lib/offline-farms";
import type { Farm } from "@/types/farm";

afterEach(() => localStorage.clear());

const valid: Farm = {
  id: "a",
  name: "A",
  address: "Street 1",
  canton: "BE",
  coordinates: "46.9,7.4",
  categories: ["Honig"],
  created_at: "2026-01-01T00:00:00Z",
  updated_at: null,
};

function store(farms: unknown[], key = FARM_CACHE_STORAGE_KEY) {
  localStorage.setItem(key, JSON.stringify({ farms, savedAt: "x" }));
}

describe("offline farm cache", () => {
  it("keeps its storage keys stable, so an update never strands a cache", () => {
    writeCachedFarms([valid]);
    writeCachedFarms([{ ...valid, id: "saved" }], SAVED_FARM_CACHE_STORAGE_KEY);
    expect(
      JSON.parse(localStorage.getItem("farms.offline.cache.v1")!).farms[0].id,
    ).toBe("a");
    expect(
      JSON.parse(localStorage.getItem("farms.offline.saved.v1")!).farms[0].id,
    ).toBe("saved");
  });

  it("never overwrites a cache with an empty list", () => {
    writeCachedFarms([valid]);
    writeCachedFarms([]);
    expect(readCachedFarms()).toEqual([valid]);
  });

  it.each([
    ["id", 1],
    ["name", null],
    ["address", undefined],
    ["canton", 2],
    ["coordinates", {}],
    ["created_at", 0],
    ["categories", "Honig"],
    ["categories", ["Honig", 3]],
  ])("drops a cached farm whose %s is %j", (field, value) => {
    store([valid, { ...valid, id: "bad", [field]: value }]);
    expect(readCachedFarms().map((entry) => entry.id)).toEqual(["a"]);
  });

  it("drops entries that are not objects", () => {
    store([null, 3, "farm", valid]);
    expect(readCachedFarms()).toEqual([valid]);
  });

  it("reads nothing from a payload without a farm list", () => {
    localStorage.setItem(FARM_CACHE_STORAGE_KEY, JSON.stringify({ farms: 1 }));
    expect(readCachedFarms()).toEqual([]);
    localStorage.setItem(FARM_CACHE_STORAGE_KEY, "null");
    expect(readCachedFarms()).toEqual([]);
  });
});
