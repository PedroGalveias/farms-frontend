import { describe, expect, it } from "vitest";
import { directoryParamsReducer } from "@/components/home/useDirectoryUrlState";
import {
  DEFAULT_DIRECTORY_PARAMS,
  type DirectoryParams,
} from "@/lib/directory-params";

const filtered: DirectoryParams = {
  searchTerm: "apfel",
  selectedCanton: "BE",
  selectedCategories: ["fruits"],
  categoryMatchMode: "all",
  sortOption: "name",
  radiusKm: 25,
  viewMode: "map",
};

describe("directoryParamsReducer", () => {
  it("sets one field and leaves the rest", () => {
    const next = directoryParamsReducer(DEFAULT_DIRECTORY_PARAMS, {
      type: "set",
      key: "selectedCanton",
      value: "ZH",
    });
    expect(next).toEqual({ ...DEFAULT_DIRECTORY_PARAMS, selectedCanton: "ZH" });
  });

  it("applies an updater to the current value", () => {
    const next = directoryParamsReducer(filtered, {
      type: "set",
      key: "selectedCategories",
      value: (current) => [...(current as string[]), "dairy"],
    });
    expect(next.selectedCategories).toEqual(["fruits", "dairy"]);
  });

  it("returns the same object when nothing changed, so React skips the render", () => {
    expect(
      directoryParamsReducer(filtered, {
        type: "set",
        key: "sortOption",
        value: "name",
      }),
    ).toBe(filtered);
    expect(
      directoryParamsReducer(filtered, {
        type: "adopt",
        params: { ...filtered },
      }),
    ).toBe(filtered);
  });

  it("adopts every field from a URL or server payload", () => {
    expect(
      directoryParamsReducer(DEFAULT_DIRECTORY_PARAMS, {
        type: "adopt",
        params: filtered,
      }),
    ).toEqual(filtered);
  });

  it("resets the filters but keeps sort, match mode and view", () => {
    expect(directoryParamsReducer(filtered, { type: "resetFilters" })).toEqual({
      ...filtered,
      searchTerm: "",
      selectedCanton: "all",
      selectedCategories: [],
      radiusKm: null,
    });
  });
});
