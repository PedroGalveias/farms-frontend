import { describe, expect, it } from "vitest";
import {
  EMPTY_FARM_FORM_VALUES,
  normalizeCategories,
  toCreateFarmInput,
  validateFarmForm,
} from "@/lib/farm-form";
import type { FarmFormValues } from "@/types/farm";

function validValues(overrides: Partial<FarmFormValues> = {}): FarmFormValues {
  return {
    name: "Hof Sonnenmatt",
    address: "Dorfstrasse 12, 3011 Bern",
    canton: "BE",
    latitude: "46.948",
    longitude: "7.4474",
    categories: ["Gemüse", "Milchprodukte"],
    products: [],
    ...overrides,
  };
}

describe("normalizeCategories", () => {
  it("trims, drops blanks, and de-duplicates", () => {
    expect(
      normalizeCategories(["Milchprodukte", " Gemüse ", "Milchprodukte", ""]),
    ).toEqual(["Milchprodukte", "Gemüse"]);
  });

  it("preserves keys that contain commas", () => {
    expect(normalizeCategories(["Nüsse, Samen und Öle"])).toEqual([
      "Nüsse, Samen und Öle",
    ]);
  });
});

describe("validateFarmForm", () => {
  it("passes a valid Swiss farm with no errors", () => {
    expect(validateFarmForm(validValues())).toEqual({});
  });

  it("flags every missing required field on an empty form", () => {
    const errors = validateFarmForm(EMPTY_FARM_FORM_VALUES);
    expect(errors.name).toBeDefined();
    expect(errors.address).toBeDefined();
    expect(errors.canton).toBeDefined();
    expect(errors.latitude).toBeDefined();
    expect(errors.longitude).toBeDefined();
    expect(errors.categories).toBeDefined();
  });

  it("rejects an unknown canton code", () => {
    expect(validateFarmForm(validValues({ canton: "XX" })).canton).toBe(
      "form_err_canton_invalid",
    );
  });

  it("rejects non-numeric coordinates", () => {
    const errors = validateFarmForm(
      validValues({ latitude: "abc", longitude: "" }),
    );
    expect(errors.latitude).toBeDefined();
    expect(errors.longitude).toBeDefined();
  });

  it("rejects coordinates outside Switzerland", () => {
    const errors = validateFarmForm(
      validValues({ latitude: "10", longitude: "10" }),
    );
    expect(errors.latitude).toBe("form_err_coords_ch");
    expect(errors.longitude).toBe("form_err_coords_ch");
  });

  it("requires at least one category or product", () => {
    expect(
      validateFarmForm(validValues({ categories: [] })).categories,
    ).toBeDefined();
  });

  it("accepts a granular product without a coarse category", () => {
    expect(
      validateFarmForm(
        validValues({ categories: [], products: ["Erdbeeren"] }),
      ),
    ).toEqual({});
  });
});

describe("toCreateFarmInput", () => {
  it("normalizes values into the API payload shape", () => {
    const input = toCreateFarmInput(
      validValues({
        canton: "be",
        name: "  Hof  ",
        categories: ["Milchprodukte", "Milchprodukte"],
        products: ["Milch", "Milch"],
      }),
    );
    expect(input).toEqual({
      name: "Hof",
      address: "Dorfstrasse 12, 3011 Bern",
      canton: "BE",
      coordinates: "46.948,7.4474",
      categories: ["dairy"],
      products: ["milk"],
    });
  });
});

describe("validateFarmForm messages and boundaries", () => {
  it("starts from an all-blank form", () => {
    expect(EMPTY_FARM_FORM_VALUES).toEqual({
      address: "",
      canton: "",
      categories: [],
      latitude: "",
      longitude: "",
      name: "",
      products: [],
    });
  });

  it("names the exact problem with each empty field", () => {
    expect(validateFarmForm(EMPTY_FARM_FORM_VALUES)).toEqual({
      name: "form_err_name",
      address: "form_err_address",
      canton: "form_err_canton_required",
      latitude: "form_err_lat_invalid",
      longitude: "form_err_lng_invalid",
      categories: "form_err_categories",
    });
  });

  it("treats whitespace-only text as empty", () => {
    expect(
      validateFarmForm(
        validValues({ name: "   ", address: " ", canton: "  " }),
      ),
    ).toEqual({
      name: "form_err_name",
      address: "form_err_address",
      canton: "form_err_canton_required",
    });
  });

  it("accepts a canton code in any case with surrounding spaces", () => {
    expect(validateFarmForm(validValues({ canton: " be " }))).toEqual({});
  });

  it("rejects latitudes and longitudes outside the globe", () => {
    expect(
      validateFarmForm(validValues({ latitude: "95", longitude: "-181" })),
    ).toEqual({
      latitude: "form_err_lat_range",
      longitude: "form_err_lng_range",
    });
    expect(
      validateFarmForm(validValues({ latitude: "-91", longitude: "181" })),
    ).toEqual({
      latitude: "form_err_lat_range",
      longitude: "form_err_lng_range",
    });
  });

  it("treats the poles and the antimeridian as valid coordinates", () => {
    // In range for the globe, so the only complaint is "not in Switzerland".
    for (const [latitude, longitude] of [
      ["90", "180"],
      ["-90", "-180"],
    ]) {
      expect(validateFarmForm(validValues({ latitude, longitude }))).toEqual({
        latitude: "form_err_coords_ch",
        longitude: "form_err_coords_ch",
      });
    }
  });

  it("accepts the edges of the Swiss bounding box and rejects just past them", () => {
    for (const [latitude, longitude] of [
      ["45.8", "5.9"],
      ["47.9", "10.6"],
    ]) {
      expect(validateFarmForm(validValues({ latitude, longitude }))).toEqual(
        {},
      );
    }
    for (const [latitude, longitude] of [
      ["45.79", "7"],
      ["47.91", "7"],
      ["46.9", "5.89"],
      ["46.9", "10.61"],
    ]) {
      expect(
        validateFarmForm(validValues({ latitude, longitude })).latitude,
        `${latitude},${longitude}`,
      ).toBe("form_err_coords_ch");
    }
  });

  it("only checks the Swiss box once both coordinates parse", () => {
    expect(
      validateFarmForm(validValues({ latitude: "abc", longitude: "20" })),
    ).toEqual({ latitude: "form_err_lat_invalid" });
    expect(
      validateFarmForm(validValues({ latitude: "20", longitude: "abc" })),
    ).toEqual({ longitude: "form_err_lng_invalid" });
  });

  it("trims every text field in the payload", () => {
    const input = toCreateFarmInput(
      validValues({
        name: " Hof ",
        address: "  Dorfstrasse 1  ",
        canton: " zh ",
        latitude: " 47.1 ",
        longitude: " 8.5 ",
      }),
    );
    expect(input).toMatchObject({
      name: "Hof",
      address: "Dorfstrasse 1",
      canton: "ZH",
      coordinates: "47.1,8.5",
    });
  });
});
