import { describe, expect, it } from "vitest";
import { CATEGORY_CATALOG } from "@/lib/categories";
import { PRODUCTS, PRODUCTS_BY_GROUP, productSlug } from "@/lib/products";
import { SEASONAL_PRODUCE } from "@/lib/seasonal";
import { LOCALES } from "@/lib/i18n";

// The product and seasonal catalogs are large literal tables. These invariants
// are what the rest of the app silently relies on: a blanked label renders an
// empty chip, a product filed under an unknown group never shows up in the
// picker, and an empty month list drops produce from the calendar for good.

describe("product catalog", () => {
  const entries = Object.entries(PRODUCTS);

  it("keys every product by its German name, as the backend does", () => {
    for (const [key, meta] of entries) {
      expect(meta.labels.de, key).toBe(key);
    }
  });

  it("gives every product an English label and a known category group", () => {
    for (const [key, meta] of entries) {
      expect(meta.labels.en.trim(), key).not.toBe("");
      expect(Object.keys(CATEGORY_CATALOG), key).toContain(meta.group);
    }
  });

  it("derives one distinct backend slug per product", () => {
    const slugs = entries.map(([key]) => productSlug(key));
    expect(new Set(slugs).size).toBe(entries.length);
    expect(slugs).not.toContain("item");
  });

  it("lists each group's products in catalog order and nothing else", () => {
    const grouped: Record<string, string[]> = {};
    for (const [key, meta] of entries) {
      (grouped[meta.group] ??= []).push(key);
    }
    expect(PRODUCTS_BY_GROUP).toEqual(grouped);
  });
});

describe("seasonal produce catalog", () => {
  const entries = Object.entries(SEASONAL_PRODUCE);

  it("gives every item an emoji, a known group and a label in every locale", () => {
    for (const [key, produce] of entries) {
      expect(produce.emoji, key).not.toBe("");
      expect(Object.keys(CATEGORY_CATALOG), key).toContain(produce.group);
      for (const locale of LOCALES) {
        expect(
          produce.labels[locale.code].trim(),
          `${key}/${locale.code}`,
        ).not.toBe("");
      }
    }
  });

  it("harvests every item in at least one month, listed in calendar order", () => {
    for (const [key, produce] of entries) {
      expect(produce.months.length, key).toBeGreaterThan(0);
      expect(produce.months, key).toEqual(
        [...new Set(produce.months)].sort((left, right) => left - right),
      );
      for (const month of produce.months) {
        expect(month, key).toBeGreaterThanOrEqual(1);
        expect(month, key).toBeLessThanOrEqual(12);
      }
    }
  });
});
