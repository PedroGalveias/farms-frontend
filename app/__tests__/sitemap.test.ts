import { afterEach, describe, expect, it, vi } from "vitest";
import { getFarmsSnapshot } from "@/lib/farms-service";
import sitemap from "@/app/sitemap";
import { SWISS_CANTONS } from "@/lib/farms";

vi.mock("@/lib/farms-service", () => ({ getFarmsSnapshot: vi.fn() }));
vi.mock("@/lib/site", () => ({ getSiteUrl: () => "https://farms.example" }));

const snapshot = vi.mocked(getFarmsSnapshot);

afterEach(() => {
  snapshot.mockReset();
});

function farm(id: string, updated_at?: string) {
  return { id, created_at: "2026-01-01T00:00:00Z", updated_at } as never;
}

describe("sitemap", () => {
  it("lists static, canton, region and product routes with locale alternates", async () => {
    snapshot.mockResolvedValue({ farms: [], complete: true } as never);
    const entries = await sitemap();
    const urls = entries.map((entry) => entry.url);

    expect(urls).toContain("https://farms.example/");
    expect(urls).toContain("https://farms.example/quick-search");
    expect(urls).toContain(
      `https://farms.example/canton/${SWISS_CANTONS[0].code.toLowerCase()}`,
    );
    expect(urls.some((url) => url.includes("/region/"))).toBe(true);
    expect(urls.some((url) => url.includes("/product/"))).toBe(true);

    const home = entries.find(
      (entry) => entry.url === "https://farms.example/",
    );
    expect(home?.alternates?.languages).toMatchObject({
      en: "https://farms.example/",
      de: "https://farms.example/de",
    });
    const saved = entries.find((entry) => entry.url.endsWith("/saved"));
    expect(saved?.alternates).toBeUndefined();
  });

  it("adds an encoded farm route per farm when the snapshot is complete", async () => {
    snapshot.mockResolvedValue({
      farms: [farm("a b", "2026-02-02T00:00:00Z"), farm("c")],
      complete: true,
    } as never);
    const entries = await sitemap();
    const farms = entries.filter((entry) => entry.url.includes("/farm/"));

    expect(farms.map((entry) => entry.url)).toEqual([
      "https://farms.example/farm/a%20b",
      "https://farms.example/farm/c",
    ]);
    expect(farms[0]!.lastModified).toBe("2026-02-02T00:00:00Z");
    expect(farms[1]!.lastModified).toBe("2026-01-01T00:00:00Z");
    expect(farms[0]!.alternates?.languages?.fr).toBe(
      "https://farms.example/fr/farm/a%20b",
    );
  });

  it("omits farm routes for a truncated snapshot or a backend failure", async () => {
    snapshot.mockResolvedValue({
      farms: [farm("x")],
      complete: false,
    } as never);
    const truncated = await sitemap();
    expect(truncated.some((entry) => entry.url.includes("/farm/"))).toBe(false);

    snapshot.mockRejectedValue(new Error("down"));
    const failed = await sitemap();
    expect(failed.length).toBe(truncated.length);
  });
});
