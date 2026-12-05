"use client";

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useT } from "@/components/i18n/LanguageProvider";
import {
  rankMostWanted,
  readSearchCounts,
  trackSearch,
} from "@/lib/search-stats";
import { groupCantonsByRegion } from "@/lib/farms";
import type { DirectoryFacets } from "@/lib/directory-facets";
import type { CategoryMatchMode } from "@/lib/directory";
import {
  clearStoredLocation,
  geolocationErrorKey,
  readStoredLocation,
  requestCurrentPosition,
  writeStoredLocation,
  type GeolocationCoords,
} from "@/lib/geolocation";
import {
  DEFAULT_DIRECTORY_PARAMS,
  type DirectoryParams,
} from "@/lib/directory-params";
import type { DirectoryViewMode, Farm, FarmSortOption } from "@/types/farm";
import { useDirectoryFilter } from "./useDirectoryFilter";
import { useDirectoryPaging } from "./useDirectoryPaging";
import { useDirectoryUrlState } from "./useDirectoryUrlState";
import { useFullDirectory } from "./useFullDirectory";
import type { DirectorySeed } from "@/lib/directory-view";

export { PAGE_SIZE } from "./useDirectoryPaging";
export { SEARCH_URL_DEBOUNCE_MS } from "./useDirectoryUrlState";

/**
 * Owns all of the home directory's interactive state: search/canton/category
 * filters, sort, radius, geolocation, view mode, and paging — plus the URL
 * round-trip, the disjunctive facet counts, and the ranked result list. The
 * shell component consumes this and stays presentational.
 *
 * The work is split three ways: {@link useDirectoryUrlState} owns the filters
 * and the URL, {@link useDirectoryFilter} derives the result list and counts,
 * and {@link useDirectoryPaging} owns how many results render. Geolocation and
 * the "most wanted" card live here.
 */
export function useFarmDirectory(
  initialFarms: Farm[],
  // Parsed from the request's query string by the server component, so the
  // first render already shows the filtered view. Defaults keep every other
  // caller (and the tests) working unchanged.
  initialParams: DirectoryParams = DEFAULT_DIRECTORY_PARAMS,
  // Filter options and their counts, measured across the WHOLE directory rather
  // than derived from `initialFarms`. Omitted, they are derived from the farms
  // — correct only while the directory holds every farm, which is exactly the
  // constraint that has kept it fetching all of them. See lib/directory-facets.
  initialFacets?: DirectoryFacets,
  // The server fetched only the URL's matching subset. Any subsequent filter
  // change may widen beyond that subset and therefore has to re-run the server
  // component instead of filtering the partial array in place.
  isNarrowed = false,
  // The server rendered only the first page of results for `initialParams`
  // (audit A5): `initialFarms` is that page plus the hero's newest farms, and
  // the whole directory is fetched after hydration. Without a seed,
  // `initialFarms` is already everything the directory needs.
  seed?: DirectorySeed,
) {
  const t = useT();
  const full = useFullDirectory(seed !== undefined);
  // Every farm the client has: the full list once loaded, else what the
  // server sent.
  const farms = seed && full.farms ? full.farms : initialFarms;
  const haveAll = !seed || full.farms !== null;

  const [originCoords, setOriginCoords] = useState<GeolocationCoords | null>(
    null,
  );
  const [isLocating, setIsLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  // Gates URL writes until the client has taken over.
  //
  // This is state, not a ref, on purpose. The filters arrive already correct
  // from the server, so nothing in the URL effect's dependency list changes
  // after mount — with a ref, that effect would bail out once and never run
  // again, leaving an inert "?radius=25" (a radius with no origin) sitting in
  // the URL to be shared onward. Flipping a state value re-runs it exactly
  // once, after mount, which is when the pruning needs to happen.
  const [hydrated, setHydrated] = useState(false);

  // The stored location loads on the client on purpose: it lives in
  // localStorage, which the server cannot see, and it must never travel in the
  // URL. It lands in the same update as `hydrated`, so the URL effect never
  // sees "hydrated, no origin" and prunes a radius the origin would justify.
  useEffect(() => {
    // Defer setState out of the effect body (repo lint: no sync setState here).
    queueMicrotask(() => {
      const stored = readStoredLocation();
      if (stored) {
        setOriginCoords(stored);
      }
      setHydrated(true);
    });
  }, []);

  const {
    params,
    dispatch,
    isRefreshing,
    isNavigating,
    isUpdating,
    refreshDirectory,
  } = useDirectoryUrlState({
    initialParams,
    // With a seed, a change the first page cannot show waits for the full
    // list instead of asking the server for a narrowed one.
    isNarrowed: seed ? false : isNarrowed,
    hydrated,
    hasOrigin: originCoords !== null,
  });

  const setters = useMemo(() => {
    const setter =
      <K extends keyof DirectoryParams>(key: K) =>
      (
        value:
          | DirectoryParams[K]
          | ((current: DirectoryParams[K]) => DirectoryParams[K]),
      ) =>
        dispatch({ type: "set", key, value } as Parameters<typeof dispatch>[0]);
    return {
      setSearchTerm: setter("searchTerm"),
      setSelectedCanton: setter("selectedCanton"),
      setSelectedCategories: setter("selectedCategories"),
      setCategoryMatchMode: setter("categoryMatchMode") as (
        value: CategoryMatchMode,
      ) => void,
      setSortOption: setter("sortOption") as (
        value: FarmSortOption | ((current: FarmSortOption) => FarmSortOption),
      ) => void,
      setRadiusKm: setter("radiusKm"),
      setViewMode: setter("viewMode") as (value: DirectoryViewMode) => void,
    };
  }, [dispatch]);

  const deferredSearchTerm = useDeferredValue(params.searchTerm);
  const filtered = useDirectoryFilter({
    farms,
    params: { ...params, searchTerm: deferredSearchTerm },
    initialParams,
    initialFacets,
    isNarrowed: seed ? false : isNarrowed,
    originCoords,
  });
  const { facets, quickCategories, activeRadiusKm } = filtered;
  const { visibleCount, loadMore } = useDirectoryPaging(filtered.filterKey);

  // Until the full list lands, the seed answers exactly one filter state (and
  // the list view only: a map of one page would be a wrong map). Anything else
  // waits: a filter over the first page is never presented as a result.
  const seedRows = useMemo((): Farm[] => {
    if (!seed) return [];
    const byId = new Map(initialFarms.map((farm) => [farm.id, farm]));
    return seed.resultIds.flatMap((id) => byId.get(id) ?? []);
  }, [seed, initialFarms]);
  const fullListFailed = !haveAll && full.status === "failed";
  const awaitingAll =
    !haveAll &&
    (filtered.filterKey !== seed?.filterKey || params.viewMode === "map");
  const results: {
    visibleFarms: Farm[];
    resultCount: number;
    categoryCounts: Record<string, number>;
    cantonCounts: Record<string, number>;
  } = haveAll
    ? {
        visibleFarms: filtered.visibleFarms,
        resultCount: filtered.visibleFarms.length,
        categoryCounts: filtered.categoryCounts,
        cantonCounts: filtered.cantonCounts,
      }
    : {
        visibleFarms: awaitingAll ? [] : seedRows,
        resultCount: awaitingAll ? 0 : (seed?.resultCount ?? 0),
        categoryCounts: seed?.categoryCounts ?? filtered.categoryCounts,
        cantonCounts: seed?.cantonCounts ?? filtered.cantonCounts,
      };

  // "Most wanted" = this device's most-searched products/categories, blended
  // (today: just local) and padded with the most-available categories so it's
  // never empty. Starts from the availability fallback for SSR, then hydrates
  // to the search-ranked list on the client.
  const [mostWanted, setMostWanted] = useState<string[]>(quickCategories);
  useEffect(() => {
    queueMicrotask(() => {
      setMostWanted(
        rankMostWanted({
          localCounts: readSearchCounts(),
          fallback: quickCategories,
          limit: 3,
        }),
      );
    });
  }, [quickCategories, params.selectedCategories]);

  const cantonRegions = useMemo(
    () => groupCantonsByRegion(facets.cantons),
    [facets.cantons],
  );

  const activeFiltersCount = [
    params.searchTerm.trim().length > 0,
    params.selectedCanton !== "all",
    params.selectedCategories.length > 0,
    activeRadiusKm !== null,
  ].filter(Boolean).length;

  const reloadFull = full.reload;
  const refreshAll = useCallback(() => {
    if (seed) reloadFull();
    refreshDirectory();
  }, [seed, reloadFull, refreshDirectory]);

  const resetFilters = useCallback(
    () => dispatch({ type: "resetFilters" }),
    [dispatch],
  );

  const { selectedCategories } = params;
  const toggleCategory = useCallback(
    (category: string) => {
      // Decide outside the updater: React may run updaters more than once
      // (always in StrictMode dev), and trackSearch is a counted side effect.
      // Discrete clicks re-render between events, so this closure is current.
      const adding = !selectedCategories.includes(category);
      // Selecting a category is a "search" signal for the Most-wanted card.
      if (adding) trackSearch([category]);
      setters.setSelectedCategories((current) =>
        adding
          ? current.includes(category)
            ? current
            : [...current, category]
          : current.filter((value) => value !== category),
      );
    },
    [selectedCategories, setters],
  );

  // Distance sorting: request the browser location only on tap (privacy), then
  // remember it so a return visit gets distance-sorted results without asking
  // again. Called directly (no await first) so iOS Safari shows the prompt.
  const locateMe = useCallback(() => {
    setIsLocating(true);
    setLocationError(null);
    void requestCurrentPosition().then((outcome) => {
      if (outcome.coords) {
        setOriginCoords(outcome.coords);
        writeStoredLocation(outcome.coords);
        setters.setSortOption("nearest");
      } else {
        setLocationError(t(geolocationErrorKey(outcome.error)));
      }
      setIsLocating(false);
    });
  }, [t, setters]);

  const clearLocation = useCallback(() => {
    setOriginCoords(null);
    setters.setRadiusKm(null);
    setLocationError(null);
    clearStoredLocation();
    setters.setSortOption((current) =>
      current === "nearest" ? "newest" : current,
    );
  }, [setters]);

  return {
    // raw state
    searchTerm: params.searchTerm,
    selectedCanton: params.selectedCanton,
    selectedCategories: params.selectedCategories,
    categoryMatchMode: params.categoryMatchMode,
    radiusKm: params.radiusKm,
    activeRadiusKm,
    viewMode: params.viewMode,
    visibleCount,
    isLocating,
    locationError,
    isRefreshing,
    isNavigating,
    isUpdating: isUpdating || (awaitingAll && !fullListFailed),
    /** The full list is still on its way; only the first page is here. */
    isLoadingAll: !haveAll && !fullListFailed,
    /** The full list could not be fetched (the first page still shows). */
    fullListFailed,
    /** False when the fetched full list is partial. */
    fullListComplete: !seed || full.complete,
    /** Every farm the client has (the full list once loaded). */
    farms,
    originCoords,
    effectiveSort: filtered.effectiveSort,
    // derived data
    cantonOptions: facets.cantons,
    cantonRegions,
    orderedCategoryOptions: filtered.orderedCategoryOptions,
    categoryCounts: results.categoryCounts,
    cantonCounts: results.cantonCounts,
    allCantonCounts: facets.cantonCounts,
    directoryFarmCount: facets.total,
    mostWanted,
    distanceByFarmId: filtered.distanceByFarmId,
    visibleFarms: results.visibleFarms,
    resultCount: results.resultCount,
    activeFiltersCount,
    // setters / handlers
    ...setters,
    refreshDirectory: refreshAll,
    resetFilters,
    toggleCategory,
    locateMe,
    clearLocation,
    loadMore,
  };
}
