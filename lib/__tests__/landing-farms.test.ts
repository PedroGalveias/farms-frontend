import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getFarmFacets,
  getFarms,
  getFarmsSnapshot,
  type FarmsQuery,
} from "@/lib/farms-service";
import { loadLandingFarms } from "@/lib/landing-farms";
import type { Farm } from "@/types/farm";

vi.mock("@/lib/farms-service", () => ({
  getFarmFacets: vi.fn(),
  getFarms: vi.fn(),
  getFarmsSnapshot: vi.fn(),
}));

type ApiFacets = NonNullable<Awaited<ReturnType<typeof getFarmFacets>>>;

const locale = "de";
const scopedQuery: FarmsQuery = { canton: "BE", sort: "name" };
const facets = { cantons: { BE: 2 } } as unknown as ApiFacets;
const farmA = { id: "a", name: "A", canton: "BE" } as Farm;
const farmB = { id: "b", name: "B", canton: "ZH" } as Farm;

const facetsMock = vi.mocked(getFarmFacets);
const farmsMock = vi.mocked(getFarms);
const snapshotMock = vi.mocked(getFarmsSnapshot);

beforeEach(() => {
  vi.resetAllMocks();
});

describe("loadLandingFarms", () => {
  it("fetches only the scoped list when facets are present", async () => {
    const scoped = [farmA];
    facetsMock.mockResolvedValue(facets);
    farmsMock.mockResolvedValue(scoped);

    const result = await loadLandingFarms(locale, scopedQuery);

    expect(farmsMock).toHaveBeenCalledTimes(1);
    expect(farmsMock).toHaveBeenCalledWith(locale, scopedQuery);
    expect(snapshotMock).not.toHaveBeenCalled();
    expect(result.all).toBeNull();
    expect(result.facets).toBe(facets);
    expect(result.scoped).toBe(scoped);
  });

  it("serves counts and cards from one complete snapshot without facets", async () => {
    const full = { farms: [farmA, farmB], complete: true };
    facetsMock.mockResolvedValue(null);
    snapshotMock.mockResolvedValue(full);

    const result = await loadLandingFarms(locale, scopedQuery);

    expect(snapshotMock).toHaveBeenCalledTimes(1);
    expect(snapshotMock).toHaveBeenCalledWith(locale);
    expect(snapshotMock.mock.calls[0]).toHaveLength(1);
    expect(farmsMock).not.toHaveBeenCalled();
    expect(result.facets).toBeNull();
    expect(result.scoped).toBe(full.farms);
    expect(result.all).toBe(full.farms);
  });

  it("narrows separately when the snapshot is partial", async () => {
    const partial = { farms: [farmB], complete: false };
    const narrowed = [farmA];
    facetsMock.mockResolvedValue(null);
    snapshotMock.mockResolvedValue(partial);
    farmsMock.mockResolvedValue(narrowed);

    const result = await loadLandingFarms(locale, scopedQuery);

    expect(snapshotMock).toHaveBeenCalledTimes(1);
    expect(snapshotMock).toHaveBeenCalledWith(locale);
    expect(farmsMock).toHaveBeenCalledTimes(1);
    expect(farmsMock).toHaveBeenCalledWith(locale, scopedQuery);
    expect(snapshotMock.mock.invocationCallOrder[0]).toBeLessThan(
      farmsMock.mock.invocationCallOrder[0],
    );
    expect(result.all).toBe(partial.farms);
    expect(result.scoped).toBe(narrowed);
  });

  it("falls back to the scoped list when the snapshot rejects", async () => {
    const narrowed = [farmA];
    facetsMock.mockResolvedValue(null);
    snapshotMock.mockRejectedValue(new Error("walk failed"));
    farmsMock.mockResolvedValue(narrowed);

    const result = await loadLandingFarms(locale, scopedQuery);

    expect(farmsMock).toHaveBeenCalledTimes(1);
    expect(farmsMock).toHaveBeenCalledWith(locale, scopedQuery);
    expect(result.all).toEqual([]);
    expect(result.scoped).toBe(narrowed);
  });

  it("resolves empty lists when both farm requests reject", async () => {
    facetsMock.mockResolvedValue(null);
    snapshotMock.mockRejectedValue(new Error("walk failed"));
    farmsMock.mockRejectedValue(new Error("narrowed failed"));

    await expect(loadLandingFarms(locale, scopedQuery)).resolves.toEqual({
      facets: null,
      scoped: [],
      all: [],
    });
  });

  it("does not issue a second request for an unscoped partial snapshot", async () => {
    const partial = { farms: [farmA, farmB], complete: false };
    facetsMock.mockResolvedValue(null);
    snapshotMock.mockResolvedValue(partial);

    const result = await loadLandingFarms(locale, {});

    expect(snapshotMock).toHaveBeenCalledTimes(1);
    expect(farmsMock).not.toHaveBeenCalled();
    expect(result.scoped).toBe(result.all);
    expect(result.all).toBe(partial.farms);
  });

  it("waits for facets before requesting any farms", async () => {
    let resolveFacets!: (value: ApiFacets | null) => void;
    facetsMock.mockReturnValue(
      new Promise((resolve) => {
        resolveFacets = resolve;
      }),
    );
    snapshotMock.mockResolvedValue({ farms: [farmB], complete: false });
    farmsMock.mockResolvedValue([farmA]);

    const pending = loadLandingFarms(locale, scopedQuery);
    await Promise.resolve();
    await Promise.resolve();

    expect(facetsMock).toHaveBeenCalledWith(locale);
    expect(snapshotMock).not.toHaveBeenCalled();
    expect(farmsMock).not.toHaveBeenCalled();

    resolveFacets(null);
    await pending;

    expect(snapshotMock).toHaveBeenCalledTimes(1);
    expect(farmsMock).toHaveBeenCalledTimes(1);
  });
});
