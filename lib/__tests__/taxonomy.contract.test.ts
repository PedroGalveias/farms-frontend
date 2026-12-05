import { describe, expect, it } from "vitest";
import {
  parseFarmTaxonomy,
  taxonomyCategoryLabel,
  taxonomyProductLabel,
} from "@/lib/taxonomy";

const category = { slug: "vegetables", name: "Gemüse API", translated: true };
const other = { slug: "fruits", name: "Obst API", translated: false };
const product = {
  slug: "strawberries",
  name: "Erdbeeren API",
  translated: true,
  category: "fruits",
};

function body(overrides: Record<string, unknown> = {}) {
  return {
    lang: "de",
    categories: [category, other],
    products: [product],
    ...overrides,
  };
}

describe("parseFarmTaxonomy contract", () => {
  it("accepts a well-formed response as is", () => {
    expect(parseFarmTaxonomy(body())).toEqual(body());
  });

  it.each([
    ["null", null],
    ["a string", "taxonomy"],
    ["an array", [body()]],
  ])("rejects %s as the body", (_label, value) => {
    expect(parseFarmTaxonomy(value)).toBeNull();
  });

  it.each([
    ["an unknown language", { lang: "xx" }],
    ["a missing language", { lang: undefined }],
    ["categories that are not a list", { categories: {} }],
    ["products that are not a list", { products: "strawberries" }],
  ])("rejects %s", (_label, overrides) => {
    expect(parseFarmTaxonomy(body(overrides))).toBeNull();
  });

  it.each([
    ["a null entry", null],
    ["a numeric slug", { ...category, slug: 1 }],
    ["an empty slug", { ...category, slug: "" }],
    ["a missing name", { ...category, name: undefined }],
    ["an empty name", { ...category, name: "" }],
    ["a missing translated flag", { ...category, translated: "yes" }],
  ])("rejects one category with %s among good ones", (_label, bad) => {
    expect(
      parseFarmTaxonomy(body({ categories: [category, other, bad] })),
    ).toBeNull();
  });

  it.each([
    ["a bad entry", { ...product, name: "" }],
    ["no category", { ...product, category: undefined }],
    ["an empty category", { ...product, category: "" }],
    ["an unknown category", { ...product, category: "dairy" }],
  ])("rejects one product with %s among good ones", (_label, bad) => {
    expect(parseFarmTaxonomy(body({ products: [product, bad] }))).toBeNull();
  });
});

describe("taxonomy labels", () => {
  const taxonomy = parseFarmTaxonomy(body());

  it("uses the backend's label for the matching slug", () => {
    expect(taxonomyCategoryLabel(taxonomy, "Gemüse", "de")).toBe("Gemüse API");
    expect(taxonomyCategoryLabel(taxonomy, "Früchte", "de")).toBe("Obst API");
    expect(taxonomyProductLabel(taxonomy, "Erdbeeren", "de")).toBe(
      "Erdbeeren API",
    );
  });

  it("falls back to the catalog for keys the backend did not send", () => {
    expect(taxonomyCategoryLabel(taxonomy, "Milchprodukte", "en")).toBe(
      "Dairy",
    );
    expect(taxonomyProductLabel(taxonomy, "Aprikosen", "en")).toBe("Apricots");
    expect(taxonomyCategoryLabel(taxonomy, "Unknown", "en")).toBe("Unknown");
    expect(taxonomyProductLabel(null, "Aprikosen", "en")).toBe("Apricots");
  });
});
