import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getFarmFacets,
  getFarmsSnapshot,
  type FarmsQuery,
  type FarmsSnapshot,
} from "@/lib/farms-service";
import { loadLandingFarms } from "@/lib/landing-farms";
import type { Farm } from "@/types/farm";

vi.mock("@/lib/farms-service", () => ({
  getFarmFacets: vi.fn(),
  getFarmsSnapshot: vi.fn(),
}));

type ApiFacets = NonNullable<Awaited<ReturnType<typeof getFarmFacets>>>;

const locale = "de";
const scopedQuery: FarmsQuery = { canton: "BE", sort: "name" };
const facets = { cantons: { BE: 2 } } as unknown as ApiFacets;
const farmA = { id: "a", name: "A", canton: "BE" } as Farm;
const farmB = { id: "b", name: "B", canton: "ZH" } as Farm;

const facetsMock = vi.mocked(getFarmFacets);
const snapshotMock = vi.mocked(getFarmsSnapshot);

type Outcome = FarmsSnapshot | Error;

/** The full walk is called with no arguments, a scoped read with a query. */
function serve({ full, scoped }: { full?: Outcome; scoped?: Outcome }) {
  snapshotMock.mockImplementation(async (...args: unknown[]) => {
    const outcome = args.length === 0 ? full : scoped;
    if (outcome === undefined) throw new Error("unexpected request");
    if (outcome instanceof Error) throw outcome;
    return outcome;
  });
}

const fullCalls = () => snapshotMock.mock.calls.filter((c) => c.length === 0);
const scopedCalls = () => snapshotMock.mock.calls.filter((c) => c.length === 1);

beforeEach(() => {
  vi.resetAllMocks();
});

describe("loadLandingFarms", () => {
  it("fetches only the scoped list when facets are present", async () => {
    const scoped = { farms: [farmA], complete: true };
    facetsMock.mockResolvedValue(facets);
    serve({ scoped });

    const result = await loadLandingFarms(locale, scopedQuery);

    expect(scopedCalls()).toEqual([[scopedQuery]]);
    expect(fullCalls()).toHaveLength(0);
    expect(result).toEqual({
      facets,
      all: null,
      scoped: scoped.farms,
      complete: true,
    });
  });

  it("marks a partial scoped read under facets as incomplete", async () => {
    facetsMock.mockResolvedValue(facets);
    serve({ scoped: { farms: [farmA], complete: false } });

    expect((await loadLandingFarms(locale, scopedQuery)).complete).toBe(false);
  });

  it("serves counts and cards from one complete snapshot without facets", async () => {
    const full = { farms: [farmA, farmB], complete: true };
    facetsMock.mockResolvedValue(null);
    serve({ full });

    const result = await loadLandingFarms(locale, scopedQuery);

    expect(fullCalls()).toEqual([[]]);
    expect(scopedCalls()).toHaveLength(0);
    expect(result.facets).toBeNull();
    expect(result.scoped).toBe(full.farms);
    expect(result.all).toBe(full.farms);
    expect(result.complete).toBe(true);
  });

  it("narrows separately when the snapshot is partial", async () => {
    const partial = { farms: [farmB], complete: false };
    const narrowed = { farms: [farmA], complete: true };
    facetsMock.mockResolvedValue(null);
    serve({ full: partial, scoped: narrowed });

    const result = await loadLandingFarms(locale, scopedQuery);

    expect(fullCalls()).toHaveLength(1);
    expect(scopedCalls()).toEqual([[scopedQuery]]);
    // The full walk runs first; the narrowed read only after it is partial.
    expect(snapshotMock.mock.calls[0]).toHaveLength(0);
    expect(result.all).toBe(partial.farms);
    expect(result.scoped).toBe(narrowed.farms);
    expect(result.complete).toBe(true);
  });

  it("falls back to the scoped list when the snapshot rejects", async () => {
    const narrowed = { farms: [farmA], complete: true };
    facetsMock.mockResolvedValue(null);
    serve({ full: new Error("walk failed"), scoped: narrowed });

    const result = await loadLandingFarms(locale, scopedQuery);

    expect(scopedCalls()).toEqual([[scopedQuery]]);
    expect(result.all).toEqual([]);
    expect(result.scoped).toBe(narrowed.farms);
    expect(result.complete).toBe(true);
  });

  it("resolves empty, incomplete lists when both farm requests reject", async () => {
    facetsMock.mockResolvedValue(null);
    serve({
      full: new Error("walk failed"),
      scoped: new Error("narrowed failed"),
    });

    await expect(loadLandingFarms(locale, scopedQuery)).resolves.toEqual({
      facets: null,
      scoped: [],
      all: [],
      complete: false,
    });
  });

  it("reports a failed scoped read under facets as incomplete, not empty", async () => {
    facetsMock.mockResolvedValue(facets);
    serve({ scoped: new Error("down") });

    await expect(loadLandingFarms(locale, scopedQuery)).resolves.toEqual({
      facets,
      all: null,
      scoped: [],
      complete: false,
    });
  });

  it("does not issue a second request for an unscoped partial snapshot", async () => {
    const partial = { farms: [farmA, farmB], complete: false };
    facetsMock.mockResolvedValue(null);
    serve({ full: partial });

    const result = await loadLandingFarms(locale, {});

    expect(snapshotMock).toHaveBeenCalledTimes(1);
    expect(result.scoped).toBe(result.all);
    expect(result.all).toBe(partial.farms);
    expect(result.complete).toBe(false);
  });

  it("waits for facets before requesting any farms", async () => {
    let resolveFacets!: (value: ApiFacets | null) => void;
    facetsMock.mockReturnValue(
      new Promise((resolve) => {
        resolveFacets = resolve;
      }),
    );
    serve({
      full: { farms: [farmB], complete: false },
      scoped: { farms: [farmA], complete: true },
    });

    const pending = loadLandingFarms(locale, scopedQuery);
    await Promise.resolve();
    await Promise.resolve();

    expect(facetsMock).toHaveBeenCalledWith(locale);
    expect(snapshotMock).not.toHaveBeenCalled();

    resolveFacets(null);
    await pending;

    expect(fullCalls()).toHaveLength(1);
    expect(scopedCalls()).toHaveLength(1);
  });
});
