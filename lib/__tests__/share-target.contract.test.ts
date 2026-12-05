import { describe, expect, it } from "vitest";
import { productSlug } from "@/lib/products";
import { productsFromShareTarget } from "@/lib/share-target";

const share = (entries: Record<string, string>) =>
  productsFromShareTarget(new URLSearchParams(entries));

describe("productsFromShareTarget — shared URLs", () => {
  it("reads a quick-search link's products and categories", () => {
    expect(
      share({
        url: "https://farms.example/quick-search?products=Honig&cat=Käse",
      }),
    ).toEqual(["Honig", "Käse"]);
  });

  it("reads a product page, including one at the root of the path", () => {
    const slug = productSlug("Äpfel");
    expect(share({ url: `/product/${slug}` })).toEqual(["Äpfel"]);
    expect(share({ url: `https://farms.example/de/product/${slug}` })).toEqual([
      "Äpfel",
    ]);
  });

  it("ignores an unknown product slug and a malformed URL", () => {
    expect(share({ url: "/product/not-a-thing" })).toEqual([]);
    expect(share({ url: "/apples" })).toEqual([]);
    expect(share({ url: "/product" })).toEqual([]);
    expect(share({ url: "http://[::1", title: "Honig" })).toEqual(["Honig"]);
  });
});

describe("productsFromShareTarget — shared text", () => {
  it("finds labels in the text alone, in any case and without accents", () => {
    expect(share({ text: "frische APFEL vom Hof" })).toEqual(["Äpfel"]);
  });

  it("matches a multi-word label across any punctuation", () => {
    // "Damson plums" first (longest label), then "plums" on its own.
    expect(share({ title: "Damson---plums!" })).toEqual([
      "Zwetschgen",
      "Pflaumen",
    ]);
  });

  it("tries longer labels first, so the specific product leads", () => {
    const keys = share({ title: "Stone fruits and fruits" });
    expect(keys.indexOf("Steinobst")).toBeLessThan(keys.indexOf("Früchte"));
    expect(keys).toContain("Früchte");
  });

  it("adds a key once, however often it is named", () => {
    expect(
      share({
        url: "/quick-search?products=Honig",
        title: "Honig",
        text: "honey",
      }),
    ).toEqual(["Honig"]);
  });

  it("imports at most eight products", () => {
    const many = [
      "Honig",
      "Käse",
      "Brot",
      "Milch",
      "Eier",
      "Kartoffeln",
      "Birnen",
      "Ananas",
      "Aprikosen",
      "Äpfel",
    ].join(" ");
    expect(share({ text: many })).toHaveLength(8);
  });
});
