import { describe, expect, it } from "vitest";
import robots from "@/app/robots";
import { generateMetadata as quickSearchMetadata } from "@/app/[lang]/quick-search/page";
import { metadata as verifyEmailMetadata } from "@/app/[lang]/verify-email/layout";
import { metadata as offlineMetadata } from "@/app/[lang]/offline/layout";

describe("quick-search metadata (D1)", () => {
  it("has a localized title, description and hreflang alternates", async () => {
    const en = await quickSearchMetadata({
      params: Promise.resolve({ lang: "en" }),
    });
    const de = await quickSearchMetadata({
      params: Promise.resolve({ lang: "de" }),
    });
    expect(en.title).toBe("Quick search");
    expect(de.title).toBe("Schnellsuche");
    expect(en.description).toMatch(/nearest first/);
    expect(en.alternates?.canonical).toBe("/quick-search");
    expect(en.alternates?.languages).toMatchObject({
      de: "/de/quick-search",
      "x-default": "/quick-search",
    });
  });
});

describe("noindex pages (D2)", () => {
  it.each([
    ["verify-email", verifyEmailMetadata],
    ["offline", offlineMetadata],
  ])("%s is noindex, nofollow", (_name, metadata) => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("robots.txt no longer hides /verify-email from crawlers", () => {
    const rules = robots().rules;
    const disallow = (Array.isArray(rules) ? rules[0]! : rules).disallow;
    expect(disallow).toEqual(["/api/"]);
  });
});
