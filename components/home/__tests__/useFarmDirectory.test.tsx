import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useLayoutEffect, type ReactNode } from "react";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import {
  useFarmDirectory,
  PAGE_SIZE,
  SEARCH_URL_DEBOUNCE_MS,
} from "@/components/home/useFarmDirectory";
import {
  DEFAULT_DIRECTORY_PARAMS,
  type DirectoryParams,
} from "@/lib/directory-params";
import type { DirectoryFacets } from "@/lib/directory-facets";
import { LOCATION_STORAGE_KEY } from "@/lib/geolocation";
import { SEARCH_STATS_STORAGE_KEY } from "@/lib/search-stats";
import type { Farm } from "@/types/farm";

const router = vi.hoisted(() => ({
  refresh: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
}));

const searchParamsState = vi.hoisted(() => ({ value: "" }));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/",
  // What Next's router reports as the current query (it also mirrors native
  // history writes); tests move it to simulate router-observed URL changes.
  useSearchParams: () => new URLSearchParams(searchParamsState.value),
}));

function farm(overrides: Partial<Farm> & Pick<Farm, "id">): Farm {
  return {
    name: `Farm ${overrides.id}`,
    address: "Dorfstrasse 1",
    canton: "BE",
    coordinates: "46.95,7.45",
    categories: ["Gemüse"],
    created_at: "2026-01-01T00:00:00Z",
    updated_at: null,
    ...overrides,
  };
}

// A spread of cantons + names to exercise filtering and counts.
const FARMS: Farm[] = [
  farm({ id: "1", name: "Hof Meier", canton: "BE" }),
  farm({ id: "2", name: "Hof Müller", canton: "BE" }),
  farm({ id: "3", name: "Bauernhof Rossi", canton: "ZH" }),
  farm({ id: "4", name: "Ferme Dubois", canton: "VD" }),
];

function wrapper({ children }: { children: ReactNode }) {
  return <LanguageProvider>{children}</LanguageProvider>;
}

// Mount the hook and flush the on-mount URL/location hydration microtask, so
// later state changes aren't clobbered by hydration resetting to defaults.
async function setup(
  farms = FARMS,
  // Filters now reach the hook the way the server supplies them — parsed from
  // the query string and passed in — rather than being read from
  // window.location at mount.
  initialParams?: Partial<DirectoryParams>,
) {
  const params = initialParams
    ? { ...DEFAULT_DIRECTORY_PARAMS, ...initialParams }
    : undefined;
  const view = renderHook(() => useFarmDirectory(farms, params), { wrapper });
  await act(async () => {
    await Promise.resolve();
  });
  return view;
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  Reflect.deleteProperty(navigator, "geolocation");
  router.refresh.mockClear();
  searchParamsState.value = "";
});

/** Search-only URL writes are debounced; a focusout flushes them at once. */
function flushSearchUrl() {
  act(() => {
    document.dispatchEvent(new FocusEvent("focusout"));
  });
}

describe("useFarmDirectory", () => {
  it("starts with every farm visible and no active filters", async () => {
    const { result } = await setup();
    expect(result.current.visibleFarms).toHaveLength(4);
    expect(result.current.activeFiltersCount).toBe(0);
  });

  it("filters by canton and reflects it in the active-filter count", async () => {
    const { result } = await setup();
    act(() => result.current.setSelectedCanton("BE"));
    expect(result.current.visibleFarms.map((f) => f.id)).toEqual(["1", "2"]);
    expect(result.current.activeFiltersCount).toBe(1);
  });

  it("filters by search term across the farm name", async () => {
    const { result } = await setup();
    act(() => result.current.setSearchTerm("rossi"));
    await waitFor(() =>
      expect(result.current.visibleFarms.map((f) => f.id)).toEqual(["3"]),
    );
  });

  it("computes contextual canton facet counts from the search term", async () => {
    const { result } = await setup();
    act(() => result.current.setSearchTerm("hof"));
    await waitFor(() => {
      // "Hof Meier" + "Hof Müller" (BE) and "Bauernhof Rossi" (ZH) all contain
      // "hof"; "Ferme Dubois" (VD) does not.
      expect(result.current.cantonCounts.BE).toBe(2);
      expect(result.current.cantonCounts.ZH).toBe(1);
      expect(result.current.cantonCounts.VD ?? 0).toBe(0);
    });
  });

  it("sorts by name when requested", async () => {
    const { result } = await setup();
    act(() => result.current.setSortOption("name"));
    expect(result.current.visibleFarms.map((f) => f.name)).toEqual([
      "Bauernhof Rossi",
      "Ferme Dubois",
      "Hof Meier",
      "Hof Müller",
    ]);
  });

  it("resets all filters", async () => {
    const { result } = await setup();
    act(() => {
      result.current.setSelectedCanton("ZH");
      result.current.setSearchTerm("rossi");
    });
    act(() => result.current.resetFilters());
    expect(result.current.selectedCanton).toBe("all");
    expect(result.current.searchTerm).toBe("");
    expect(result.current.activeFiltersCount).toBe(0);
  });

  it("exposes the canton options derived from the data", async () => {
    const { result } = await setup();
    expect([...result.current.cantonOptions].sort()).toEqual([
      "BE",
      "VD",
      "ZH",
    ]);
  });

  it("mirrors active filters into the URL query string", async () => {
    const { result } = await setup();
    act(() => result.current.setSelectedCanton("ZH"));
    await waitFor(() => expect(window.location.search).toContain("canton=ZH"));
  });

  it("reapplies every shareable filter when browser history changes", async () => {
    const { result } = await setup();
    window.history.replaceState(
      null,
      "",
      "/?q=rossi&canton=ZH&cat=Gem%C3%BCse,Milchprodukte&match=all&sort=canton&view=list",
    );

    act(() => window.dispatchEvent(new PopStateEvent("popstate")));

    await waitFor(() => {
      expect(result.current.searchTerm).toBe("rossi");
      expect(result.current.selectedCanton).toBe("ZH");
      expect(result.current.selectedCategories).toEqual([
        "Gemüse",
        "Milchprodukte",
      ]);
      expect(result.current.categoryMatchMode).toBe("all");
      expect(result.current.effectiveSort).toBe("canton");
      expect(result.current.viewMode).toBe("list");
    });
  });

  it("supports any/all category matching and records a selected category", async () => {
    const farms = [
      farm({ id: "veg", categories: ["Gemüse"] }),
      farm({ id: "dairy", categories: ["Milchprodukte"] }),
      farm({ id: "both", categories: ["Gemüse", "Milchprodukte"] }),
    ];
    const { result } = await setup(farms);

    act(() => {
      result.current.setSelectedCategories(["Gemüse", "Milchprodukte"]);
      result.current.setCategoryMatchMode("any");
    });
    await waitFor(() => expect(result.current.visibleFarms).toHaveLength(3));

    act(() => result.current.setCategoryMatchMode("all"));
    await waitFor(() =>
      expect(result.current.visibleFarms.map((entry) => entry.id)).toEqual([
        "both",
      ]),
    );

    act(() => result.current.toggleCategory("Früchte"));
    await waitFor(() =>
      expect(
        JSON.parse(
          window.localStorage.getItem(SEARCH_STATS_STORAGE_KEY) ?? "{}",
        ),
      ).toEqual({ Früchte: 1 }),
    );
    expect(result.current.selectedCategories).toEqual([
      "Gemüse",
      "Milchprodukte",
      "Früchte",
    ]);

    act(() => result.current.toggleCategory("Früchte"));
    expect(result.current.selectedCategories).toEqual([
      "Gemüse",
      "Milchprodukte",
    ]);
  });

  it("grows the visible page size via loadMore", async () => {
    const many = Array.from({ length: PAGE_SIZE * 2 }, (_, i) =>
      farm({ id: `m${i}`, canton: "BE" }),
    );
    const { result } = await setup(many);
    expect(result.current.visibleCount).toBe(PAGE_SIZE);
    act(() => result.current.loadMore());
    expect(result.current.visibleCount).toBe(PAGE_SIZE * 2);
  });

  it("refreshes through the Next router without changing directory state", async () => {
    const refresh = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", refresh);
    const { result } = await setup();
    act(() => result.current.refreshDirectory());
    await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce());
    expect(refresh).toHaveBeenCalledWith("/api/farms/refresh", {
      method: "POST",
    });
    expect(result.current.visibleFarms).toHaveLength(FARMS.length);
  });

  it("still refreshes when cache invalidation cannot reach the server", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    const { result } = await setup();

    act(() => result.current.refreshDirectory());

    await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce());
    expect(result.current.visibleFarms).toHaveLength(FARMS.length);
  });

  it("uses a granted location for nearest sorting and can clear it again", async () => {
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (success: PositionCallback) =>
          success({
            coords: { latitude: 46.95, longitude: 7.45 },
          } as GeolocationPosition),
      },
    });
    const { result } = await setup([
      farm({ id: "far", coordinates: "47.3769,8.5417" }),
      farm({ id: "near", coordinates: "46.95,7.45" }),
    ]);

    act(() => result.current.locateMe());
    await waitFor(() => {
      expect(result.current.originCoords).toEqual({
        latitude: 46.95,
        longitude: 7.45,
      });
      expect(result.current.effectiveSort).toBe("nearest");
    });
    expect(result.current.visibleFarms.map((entry) => entry.id)).toEqual([
      "near",
      "far",
    ]);
    expect(window.localStorage.getItem(LOCATION_STORAGE_KEY)).toBe(
      JSON.stringify({ latitude: 46.95, longitude: 7.45 }),
    );

    act(() => result.current.setRadiusKm(10));
    await waitFor(() =>
      expect(result.current.visibleFarms.map((entry) => entry.id)).toEqual([
        "near",
      ]),
    );

    act(() => result.current.clearLocation());
    expect(result.current.originCoords).toBeNull();
    expect(result.current.radiusKm).toBeNull();
    expect(result.current.effectiveSort).toBe("newest");
    expect(window.localStorage.getItem(LOCATION_STORAGE_KEY)).toBeNull();
  });

  it("surfaces a geolocation permission denial", async () => {
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (
          _success: PositionCallback,
          failure: PositionErrorCallback,
        ) =>
          failure({
            code: 1,
            PERMISSION_DENIED: 1,
            POSITION_UNAVAILABLE: 2,
            TIMEOUT: 3,
          } as GeolocationPositionError),
      },
    });
    const { result } = await setup();

    act(() => result.current.locateMe());
    await waitFor(() =>
      expect(result.current.locationError).toMatch(
        /Location access is blocked/,
      ),
    );
    expect(result.current.isLocating).toBe(false);
  });

  // A shared "?radius=25" link used to empty the directory for anyone who
  // hadn't shared their location: every distance was null, and a null distance
  // can never satisfy a real radius. The radius control only renders while
  // location is active, so there was no visible way back either.
  describe("radius without a location", () => {
    it("keeps every farm visible when a radius arrives from the URL with no origin", async () => {
      // The radius now arrives already parsed, from the server, instead of
      // being read out of window.location after mount — same shared link,
      // same guard.
      const { result } = await setup(FARMS, { radiusKm: 25 });
      await waitFor(() => expect(result.current.radiusKm).toBe(25));
      expect(result.current.originCoords).toBeNull();
      expect(result.current.visibleFarms).toHaveLength(FARMS.length);
      expect(result.current.activeFiltersCount).toBe(0);
      expect(result.current.activeRadiusKm).toBeNull();
    });

    it("does not propagate a radius into the URL while there is no origin", async () => {
      const { result } = await setup();
      act(() => result.current.setRadiusKm(25));
      await waitFor(() => expect(result.current.radiusKm).toBe(25));
      expect(window.location.search).not.toContain("radius=");
    });
  });

  // "newest" is the default sort and re-runs on every filter change, so its
  // comparator reads precomputed timestamps rather than parsing dates per
  // comparison. Guard the ordering that optimisation has to preserve.
  describe("newest sort", () => {
    it("orders farms newest-first", async () => {
      const { result } = await setup([
        farm({ id: "old", created_at: "2026-01-01T00:00:00Z" }),
        farm({ id: "new", created_at: "2026-06-01T00:00:00Z" }),
        farm({ id: "mid", created_at: "2026-03-01T00:00:00Z" }),
      ]);
      expect(result.current.visibleFarms.map((f) => f.id)).toEqual([
        "new",
        "mid",
        "old",
      ]);
    });

    it("keeps a stable order when a created_at is unparseable", async () => {
      const { result } = await setup([
        farm({ id: "good", created_at: "2026-06-01T00:00:00Z" }),
        farm({ id: "bad", created_at: "not-a-date" }),
      ]);
      // The broken row sorts last (treated as epoch) instead of poisoning the
      // comparator with NaN, which would scramble the whole list.
      expect(result.current.visibleFarms.map((f) => f.id)).toEqual([
        "good",
        "bad",
      ]);
    });
  });
});

// Hoisted fixtures: inline objects would be re-created on every render and
// loop (facets via mostWanted, params via identity).
const BE_FARMS: Farm[] = [
  farm({ id: "be1", name: "Hof Bern 1", canton: "BE" }),
  farm({ id: "be2", name: "Hof Bern 2", canton: "BE" }),
];
const ZH_FARMS: Farm[] = [
  farm({ id: "zh1", name: "Hof Zürich", canton: "ZH" }),
];
const VD_FARMS: Farm[] = [
  farm({ id: "vd1", name: "VD Hofladen", canton: "VD" }),
];
const ALL_FARMS: Farm[] = [...BE_FARMS, ...ZH_FARMS, ...VD_FARMS];
const BE_MANY: Farm[] = Array.from({ length: 30 }, (_, i) =>
  farm({ id: `bm${i}`, name: `Bauernhof ${i}`, canton: "BE" }),
);
const BE_MANY_COPY: Farm[] = BE_MANY.map((entry) => ({ ...entry }));
const BE_FARMS_COPY: Farm[] = BE_FARMS.map((entry) => ({ ...entry }));
const FACETS: DirectoryFacets = {
  cantons: ["BE", "VD", "ZH"],
  categories: ["Gemüse"],
  cantonCounts: { BE: 2, VD: 1, ZH: 1 },
  categoryCounts: { Gemüse: 4 },
  total: 4,
};
const P_DEFAULTS_COPY: DirectoryParams = { ...DEFAULT_DIRECTORY_PARAMS };
const P_BE: DirectoryParams = {
  ...DEFAULT_DIRECTORY_PARAMS,
  selectedCanton: "BE",
};
const P_BE_COPY: DirectoryParams = { ...P_BE };
const P_BE_B: DirectoryParams = { ...P_BE, searchTerm: "b" };
const P_BE_B_COPY: DirectoryParams = { ...P_BE_B };
const P_ZH: DirectoryParams = {
  ...DEFAULT_DIRECTORY_PARAMS,
  selectedCanton: "ZH",
};
const P_VD: DirectoryParams = {
  ...DEFAULT_DIRECTORY_PARAMS,
  selectedCanton: "VD",
};
const P_ADOPT: DirectoryParams = {
  ...DEFAULT_DIRECTORY_PARAMS,
  selectedCanton: "VD",
  searchTerm: "Dubois",
  sortOption: "name",
};

interface Commit {
  incomingCanton: string;
  selectedCanton: string;
  isUpdating: boolean;
  searchTerm: string;
  visibleCount: number;
}

interface MountProps {
  farms: Farm[];
  params: DirectoryParams;
  narrowed: boolean;
}

// Records EVERY commit (not just the last render), so a single frame that
// paints new rows through old filters is caught.
function mountRecorded(initialProps: MountProps) {
  const commits: Commit[] = [];
  const view = renderHook(
    ({ farms, params, narrowed }: MountProps) => {
      const directory = useFarmDirectory(farms, params, FACETS, narrowed);
      useLayoutEffect(() => {
        if (commits.length > 300) throw new Error("render loop");
        commits.push({
          incomingCanton: params.selectedCanton,
          selectedCanton: directory.selectedCanton,
          isUpdating: directory.isUpdating,
          searchTerm: directory.searchTerm,
          visibleCount: directory.visibleCount,
        });
      });
      return directory;
    },
    { wrapper, initialProps },
  );
  return { ...view, commits };
}

const staleAndIdle = (commits: Commit[]) =>
  commits.filter(
    (commit) =>
      commit.incomingCanton !== commit.selectedCanton && !commit.isUpdating,
  );

describe("server commit reconciliation", () => {
  let releases: Array<() => void> = [];
  const settle = async () => {
    await act(async () => {
      releases.forEach((release) => release());
      releases = [];
    });
  };

  beforeEach(() => {
    releases = [];
    router.replace.mockReset();
    router.replace.mockImplementation(
      () => new Promise<void>((resolve) => releases.push(resolve)),
    );
    router.refresh.mockReset();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 204 })),
    );
  });

  afterEach(() => {
    router.replace.mockReset();
  });

  it("adopts every destination filter on an external same-route commit", async () => {
    const { result, rerender, commits } = mountRecorded({
      farms: FARMS,
      params: DEFAULT_DIRECTORY_PARAMS,
      narrowed: false,
    });
    await act(async () => {});
    act(() => result.current.setSearchTerm("old"));
    rerender({ farms: FARMS, params: P_ADOPT, narrowed: false });
    await waitFor(() => expect(result.current.searchTerm).toBe("Dubois"));
    expect(result.current.selectedCanton).toBe("VD");
    expect(result.current.effectiveSort).toBe("name");
    expect(staleAndIdle(commits)).toEqual([]);
  });

  it("keeps narrowed-directory typing local", async () => {
    window.history.replaceState(null, "", "/?canton=BE");
    const { result, commits } = mountRecorded({
      farms: BE_FARMS,
      params: P_BE,
      narrowed: true,
    });
    await act(async () => {});
    router.replace.mockClear();
    act(() => result.current.setSearchTerm("milk"));
    act(() => result.current.setSortOption("name"));
    await act(async () => {});
    expect(router.replace).not.toHaveBeenCalled();
    expect(window.location.search).toContain("q=milk");
    expect(commits.filter((commit) => commit.isUpdating)).toEqual([]);
  });

  it("(1) adopts an external same-route commit without a stale idle frame", async () => {
    window.history.replaceState(null, "", "/?canton=BE");
    const { result, rerender, commits } = mountRecorded({
      farms: BE_FARMS,
      params: P_BE,
      narrowed: true,
    });
    await act(async () => {});
    rerender({ farms: ZH_FARMS, params: P_ZH, narrowed: true });
    await act(async () => {});
    expect(staleAndIdle(commits)).toEqual([]);
    expect(result.current.selectedCanton).toBe("ZH");
    expect(result.current.visibleFarms.map((f) => f.id)).toEqual(["zh1"]);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("(2) a link back to the same server URL discards local-only edits", async () => {
    window.history.replaceState(null, "", "/");
    const { result, rerender } = mountRecorded({
      farms: ALL_FARMS,
      params: DEFAULT_DIRECTORY_PARAMS,
      narrowed: false,
    });
    await act(async () => {});
    act(() => result.current.setSearchTerm("zzz"));
    flushSearchUrl();
    await act(async () => {});
    expect(window.location.search).toBe("?q=zzz");
    rerender({ farms: ALL_FARMS, params: P_DEFAULTS_COPY, narrowed: false });
    await act(async () => {});
    expect(result.current.searchTerm).toBe("");
  });

  it("(3) an owned commit keeps newer local edits", async () => {
    window.history.replaceState(null, "", "/?canton=BE");
    const { result, rerender, commits } = mountRecorded({
      farms: BE_FARMS,
      params: P_BE,
      narrowed: true,
    });
    await act(async () => {});
    act(() => result.current.setSelectedCanton("VD"));
    await act(async () => {});
    expect(router.replace).toHaveBeenCalledWith("/?canton=VD", {
      scroll: false,
    });
    act(() => result.current.setSearchTerm("vd"));
    act(() => result.current.setSortOption("name"));
    rerender({ farms: VD_FARMS, params: P_VD, narrowed: true });
    await settle();
    await act(async () => {});
    expect(result.current.searchTerm).toBe("vd");
    expect(result.current.effectiveSort).toBe("name");
    expect(result.current.isUpdating).toBe(false);
    expect(result.current.visibleFarms.map((f) => f.id)).toEqual(["vd1"]);
    expect(
      commits.filter(
        (commit) =>
          commit.selectedCanton === "VD" &&
          commit.incomingCanton === "BE" &&
          !commit.isUpdating,
      ),
    ).toEqual([]);
  });

  it("(4) an older owned commit stays busy and re-navigates for a newer canton", async () => {
    window.history.replaceState(null, "", "/?canton=BE");
    const { result, rerender, commits } = mountRecorded({
      farms: BE_FARMS,
      params: P_BE,
      narrowed: true,
    });
    await act(async () => {});
    act(() => result.current.setSelectedCanton("VD"));
    await act(async () => {});
    expect(router.replace).toHaveBeenCalledTimes(1);
    act(() => result.current.setSelectedCanton("ZH"));
    await act(async () => {});
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(result.current.isUpdating).toBe(true);
    rerender({ farms: VD_FARMS, params: P_VD, narrowed: true });
    await settle();
    await act(async () => {});
    expect(staleAndIdle(commits)).toEqual([]);
    expect(router.replace).toHaveBeenLastCalledWith("/?canton=ZH", {
      scroll: false,
    });
  });

  it("(5) an equal-params owned refresh shows no busy frame and keeps paging", async () => {
    window.history.replaceState(null, "", "/?canton=BE");
    const { result, rerender, commits } = mountRecorded({
      farms: BE_MANY,
      params: P_BE,
      narrowed: true,
    });
    await act(async () => {});
    act(() => result.current.loadMore());
    act(() => result.current.refreshDirectory());
    await act(async () => {});
    rerender({ farms: BE_MANY_COPY, params: P_BE_COPY, narrowed: true });
    await act(async () => {});
    expect(commits.filter((commit) => commit.isUpdating)).toEqual([]);
    expect(result.current.visibleCount).toBe(48);
    expect(result.current.selectedCanton).toBe("BE");
    expect(result.current.searchTerm).toBe("");
  });

  it("(6) a refresh commit does not clobber typing made during the refresh", async () => {
    window.history.replaceState(null, "", "/?canton=BE&q=b");
    const { result, rerender } = mountRecorded({
      farms: BE_FARMS,
      params: P_BE_B,
      narrowed: true,
    });
    await act(async () => {});
    act(() => result.current.refreshDirectory());
    act(() => result.current.setSearchTerm("bern"));
    rerender({ farms: BE_FARMS_COPY, params: P_BE_B_COPY, narrowed: true });
    await act(async () => {});
    expect(result.current.searchTerm).toBe("bern");
  });

  describe("same-payload URL changes (cached RSC)", () => {
    // The router reports a new query but the payload, and so the initialParams
    // object, is reused from cache.
    async function routerReports(
      rerender: (props: MountProps) => void,
      query: string,
    ) {
      searchParamsState.value = query;
      rerender({
        farms: ALL_FARMS,
        params: DEFAULT_DIRECTORY_PARAMS,
        narrowed: false,
      });
      await act(async () => {});
    }

    it("adopts a link to '/' served from cache after a local search", async () => {
      window.history.replaceState(null, "", "/");
      const { result, rerender } = mountRecorded({
        farms: ALL_FARMS,
        params: DEFAULT_DIRECTORY_PARAMS,
        narrowed: false,
      });
      await act(async () => {});
      act(() => result.current.setSearchTerm("Berghof"));
      flushSearchUrl();
      await act(async () => {});
      expect(window.location.search).toBe("?q=Berghof");
      // Next mirrors our own native history write: not an external change.
      await routerReports(rerender, "q=Berghof");
      expect(result.current.searchTerm).toBe("Berghof");

      // The Link navigates to "/" and reuses the cached payload.
      window.history.pushState(null, "", "/");
      await routerReports(rerender, "");
      expect(result.current.searchTerm).toBe("");
      expect(result.current.visibleFarms).toHaveLength(ALL_FARMS.length);
      expect(router.replace).not.toHaveBeenCalled();
    });

    it("ignores a stale echo of an earlier own write while typing", async () => {
      window.history.replaceState(null, "", "/");
      const { result, rerender } = mountRecorded({
        farms: ALL_FARMS,
        params: DEFAULT_DIRECTORY_PARAMS,
        narrowed: false,
      });
      await act(async () => {});
      act(() => result.current.setSearchTerm("Ber"));
      flushSearchUrl();
      await act(async () => {});
      act(() => result.current.setSearchTerm("Berg"));
      flushSearchUrl();
      await act(async () => {});
      expect(window.location.search).toBe("?q=Berg");
      // The router catches up late with the earlier write.
      await routerReports(rerender, "q=Ber");
      expect(result.current.searchTerm).toBe("Berg");
      expect(window.location.search).toBe("?q=Berg");
    });
  });
});

describe("search → URL debounce (A4b)", () => {
  afterEach(() => vi.useRealTimers());

  it("waits for a pause in typing before writing the search", async () => {
    const { result } = await setup();
    vi.useFakeTimers();
    act(() => result.current.setSearchTerm("h"));
    act(() => result.current.setSearchTerm("ho"));
    act(() => result.current.setSearchTerm("hof"));
    expect(window.location.search).toBe("");
    act(() => vi.advanceTimersByTime(SEARCH_URL_DEBOUNCE_MS - 1));
    expect(window.location.search).toBe("");
    act(() => vi.advanceTimersByTime(1));
    expect(window.location.search).toBe("?q=hof");
  });

  it("flushes on focusout and on Enter", async () => {
    const { result } = await setup();
    vi.useFakeTimers();
    act(() => result.current.setSearchTerm("hof"));
    flushSearchUrl();
    expect(window.location.search).toBe("?q=hof");

    act(() => result.current.setSearchTerm("meier"));
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    });
    expect(window.location.search).toBe("?q=meier");
  });

  it("writes other filters immediately, carrying the latest search", async () => {
    const { result } = await setup();
    vi.useFakeTimers();
    act(() => result.current.setSearchTerm("hof"));
    act(() => result.current.setSelectedCanton("BE"));
    expect(new URLSearchParams(window.location.search).get("q")).toBe("hof");
    expect(new URLSearchParams(window.location.search).get("canton")).toBe(
      "BE",
    );
  });

  it("cancels (never flushes) a pending write on popstate", async () => {
    const { result } = await setup();
    vi.useFakeTimers();
    act(() => result.current.setSearchTerm("hof"));
    // Back lands on an entry with its own query.
    window.history.replaceState(null, "", "/?canton=ZH");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    act(() => vi.advanceTimersByTime(SEARCH_URL_DEBOUNCE_MS * 2));
    expect(window.location.search).toBe("?canton=ZH");
  });

  it("never writes onto a different page, even if a flush slips through", async () => {
    const { result } = await setup();
    vi.useFakeTimers();
    act(() => result.current.setSearchTerm("hof"));
    // The route changed under us without a popstate the hook saw.
    window.history.replaceState(null, "", "/saved");
    flushSearchUrl();
    expect(window.location.pathname).toBe("/saved");
    expect(window.location.search).toBe("");
  });

  it("cancels a pending write on unmount", async () => {
    const { result, unmount } = await setup();
    vi.useFakeTimers();
    const before = window.location.href;
    act(() => result.current.setSearchTerm("hof"));
    // Same pathname: only the unmount cancellation can stop this write (the
    // pathname guard is covered by the test above).
    unmount();
    act(() => vi.advanceTimersByTime(SEARCH_URL_DEBOUNCE_MS * 2));
    expect(window.location.href).toBe(before);
  });
});

describe("single pass over a pre-sorted directory (A4a)", () => {
  it("keeps the sort order through filtering", async () => {
    const { result } = await setup();
    act(() => result.current.setSortOption("name"));
    act(() => result.current.setSearchTerm("hof"));
    await waitFor(() =>
      expect(result.current.visibleFarms.map((f) => f.name)).toEqual([
        "Bauernhof Rossi",
        "Hof Meier",
        "Hof Müller",
      ]),
    );
  });

  it("computes disjunctive facets in the same pass", async () => {
    const { result } = await setup();
    act(() => result.current.setSelectedCanton("BE"));
    act(() => result.current.setSearchTerm("hof"));
    await waitFor(() => {
      // Canton counts ignore the canton filter itself…
      expect(result.current.cantonCounts.BE).toBe(2);
      expect(result.current.cantonCounts.ZH).toBe(1);
      // …category counts honour it.
      expect(result.current.categoryCounts["Gemüse"]).toBe(2);
      expect(result.current.visibleFarms.map((f) => f.id)).toEqual(["1", "2"]);
    });
  });
});
