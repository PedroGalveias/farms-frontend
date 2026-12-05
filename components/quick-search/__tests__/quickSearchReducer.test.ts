import { describe, expect, it } from "vitest";
import {
  INITIAL_QUICK_SEARCH_STATE as initial,
  quickSearchReducer as reduce,
  type QuickSearchState,
} from "@/components/quick-search/quickSearchReducer";
import { MAX_QUICK_SEARCH_KEYS } from "@/lib/quick-search";

const picked: QuickSearchState = {
  ...initial,
  selectedProducts: ["Käse"],
  resumable: { products: ["Honig"], matchMode: "any" },
};

describe("quickSearchReducer", () => {
  it("bumps the reveal only when arriving at results", () => {
    const atProducts = reduce(initial, { type: "goTo", step: "products" });
    expect(atProducts).toMatchObject({ step: "products", resultsVisit: 0 });
    const atResults = reduce(atProducts, { type: "goTo", step: "results" });
    expect(atResults).toMatchObject({ step: "results", resultsVisit: 1 });
    expect(reduce(atResults, { type: "goTo", step: "results" })).toBe(
      atResults,
    );
  });

  it("toggles a product and drops the resume offer", () => {
    const added = reduce(picked, { type: "toggleProduct", product: "Brot" });
    expect(added.selectedProducts).toEqual(["Käse", "Brot"]);
    expect(added.resumable).toBeNull();
    expect(
      reduce(added, { type: "toggleProduct", product: "Käse" })
        .selectedProducts,
    ).toEqual(["Brot"]);
  });

  it("refuses a key past the URL limit but always allows removal", () => {
    const full: QuickSearchState = {
      ...picked,
      selectedProducts: Array.from(
        { length: MAX_QUICK_SEARCH_KEYS },
        (_, index) => `k${index}`,
      ),
    };
    expect(reduce(full, { type: "toggleProduct", product: "extra" })).toBe(
      full,
    );
    expect(
      reduce(full, { type: "toggleProduct", product: "k0" }).selectedProducts,
    ).toHaveLength(MAX_QUICK_SEARCH_KEYS - 1);
  });

  it("sends shared products to the products step for review", () => {
    expect(
      reduce(initial, { type: "openShared", products: ["Milch"] }),
    ).toMatchObject({ step: "products", selectedProducts: ["Milch"] });
  });

  it("resumes a previous search straight into results", () => {
    expect(
      reduce(picked, { type: "resume", selection: picked.resumable! }),
    ).toMatchObject({
      step: "results",
      selectedProducts: ["Honig"],
      matchMode: "any",
      resultsVisit: 1,
      resumable: null,
    });
  });

  it("starts over at location with an empty selection", () => {
    const atResults = {
      ...picked,
      step: "results" as const,
      matchMode: "any" as const,
    };
    expect(reduce(atResults, { type: "startOver" })).toMatchObject({
      step: "location",
      selectedProducts: [],
      matchMode: "all",
    });
  });

  it("adopts a URL selection, never leaving results without products", () => {
    const atResults = { ...picked, step: "results" as const };
    expect(
      reduce(atResults, {
        type: "adoptUrl",
        selection: { products: [], matchMode: "all" },
      }),
    ).toMatchObject({ step: "products", resultsVisit: 1, resumable: null });
    expect(
      reduce(
        { ...picked, step: "products" },
        {
          type: "adoptUrl",
          selection: { products: ["Brot"], matchMode: "all" },
        },
      ),
    ).toMatchObject({ step: "location", selectedProducts: ["Brot"] });
    expect(
      reduce(atResults, {
        type: "adoptUrl",
        selection: { products: ["Brot"], matchMode: "any" },
      }),
    ).toMatchObject({ step: "results", matchMode: "any" });
  });
});
