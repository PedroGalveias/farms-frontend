"use client";

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useT } from "@/components/i18n/LanguageProvider";
import {
  rankMostWanted,
  readSearchCounts,
  trackSearch,
} from "@/lib/search-stats";
import { groupCantonsByRegion } from "@/lib/farms";
import { facetsFromFarms, type DirectoryFacets } from "@/lib/directory-facets";
import {
  directorySearchText,
  farmDistanceKm,
  getCantonCounts,
  getCategoryCounts,
  matchesCanton,
  matchesCategories,
  matchesSearch,
  normalizeDirectorySearch,
  withinRadius,
  type CategoryMatchMode,
} from "@/lib/directory";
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
  directoryUrlParams,
  parseDirectoryParams,
  serializeDirectoryParams,
  needsServerNavigation,
  type DirectoryParams,
} from "@/lib/directory-params";
import type { DirectoryViewMode, Farm, FarmSortOption } from "@/types/farm";

// How many farm cards to render per page — keeps the DOM light when the
// directory holds thousands of farms.
export const PAGE_SIZE = 24;
/** How long the URL waits after the last keystroke before mirroring the search. */
export const SEARCH_URL_DEBOUNCE_MS = 250;

/**
 * Owns all of the home directory's interactive state: search/canton/category
 * filters, sort, radius, geolocation, view mode, and paging — plus the URL
 * round-trip, the disjunctive facet counts, and the ranked result list. The
 * shell component consumes this and stays presentational.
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
) {
  const router = useRouter();
  const t = useT();

  const [searchTerm, setSearchTerm] = useState(initialParams.searchTerm);
  const [selectedCanton, setSelectedCanton] = useState(
    initialParams.selectedCanton,
  );
  const [selectedCategories, setSelectedCategories] = useState<string[]>(
    initialParams.selectedCategories,
  );
  const [categoryMatchMode, setCategoryMatchMode] = useState<CategoryMatchMode>(
    initialParams.categoryMatchMode,
  );
  const [sortOption, setSortOption] = useState<FarmSortOption>(
    initialParams.sortOption,
  );
  const [radiusKm, setRadiusKm] = useState<number | null>(
    initialParams.radiusKm,
  );
  const [originCoords, setOriginCoords] = useState<GeolocationCoords | null>(
    null,
  );
  const [isLocating, setIsLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<DirectoryViewMode>(
    initialParams.viewMode,
  );
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [isRefreshing, startRefreshTransition] = useTransition();
  const [isNavigating, startNavigationTransition] = useTransition();
  // Last server params object reconciled against, and the canonical key of this
  // hook's own in-flight navigation/refresh. State (not refs): read during render.
  const [serverParams, setServerParams] = useState(initialParams);
  const [requestedKey, setRequestedKey] = useState<string | null>(null);
  const localState: DirectoryParams = {
    searchTerm,
    selectedCanton,
    selectedCategories,
    categoryMatchMode,
    sortOption,
    radiusKm,
    viewMode,
  };
  const localKey = serializeDirectoryParams(
    parseDirectoryParams(directoryUrlParams(localState, originCoords !== null)),
  );
  // Adjust state during render when the server delivers a new params object, so
  // a commit never renders new rows through old filters.
  if (initialParams !== serverParams) {
    setServerParams(initialParams);
    const incomingKey = serializeDirectoryParams(initialParams);
    if (incomingKey === requestedKey) {
      // Our own commit: keep newer local edits.
      setRequestedKey(null);
    } else if (incomingKey !== localKey) {
      // External navigation (incl. a Link to the same server URL).
      setRequestedKey(null);
      setSearchTerm(initialParams.searchTerm);
      setSelectedCanton(initialParams.selectedCanton);
      setSelectedCategories(initialParams.selectedCategories);
      setCategoryMatchMode(initialParams.categoryMatchMode);
      setSortOption(initialParams.sortOption);
      setRadiusKm(initialParams.radiusKm);
      setViewMode(initialParams.viewMode);
    } // else: equal-params refresh/commit — nothing to adopt, no busy frame
  }
  // The payload cannot serve the local filters: exactly the condition under which
  // the URL effect navigates. Show loading instead of filtering the wrong rows.
  const awaitingServer =
    isNarrowed && needsServerNavigation(initialParams, localState);
  const isUpdating = isNavigating || awaitingServer;

  const deferredSearchTerm = useDeferredValue(searchTerm);
  // Gates URL writes until the client has taken over.
  //
  // This is state, not a ref, on purpose. The filters now arrive already
  // correct from the server, so nothing in the sync effect's dependency list
  // changes after mount — with a ref, that effect would bail out once and never
  // run again, leaving an inert "?radius=25" (a radius with no origin) sitting
  // in the URL to be shared onward. Flipping a state value re-runs it exactly
  // once, after mount, which is when the pruning needs to happen.
  const [hydrated, setHydrated] = useState(false);

  // The canonical key of the last query this hook wrote itself (history write or
  // owned navigation). Only effects read and write it.
  const lastOwnQueryRef = useRef<string | null>(null);

  // ── Debounced search → URL ───────────────────────────────────────────────
  // Every history.replaceState is patched by Next into a router-state update
  // that re-renders every useSearchParams consumer, so writing the URL on each
  // keystroke made typing pay for a router update per character. Search-only
  // changes are written SEARCH_URL_DEBOUNCE_MS after the last keystroke;
  // every other filter still writes immediately (and carries the latest
  // search with it).
  //  - FLUSH on focusout (a click on a link blurs the input first, so the
  //    page we leave has the query) and on Enter.
  //  - CANCEL, never flush, on popstate and unmount: flushing there would
  //    overwrite the entry Back returned to, or the page we navigated to.
  const pendingSearchWriteRef = useRef<{
    timer: ReturnType<typeof setTimeout>;
    href: string;
    key: string;
    /** The entry it was scheduled for; a write never lands on another. */
    pathname: string;
  } | null>(null);
  const cancelSearchWrite = useCallback(() => {
    if (pendingSearchWriteRef.current) {
      clearTimeout(pendingSearchWriteRef.current.timer);
      pendingSearchWriteRef.current = null;
    }
  }, []);
  const flushSearchWrite = useCallback(() => {
    const pending = pendingSearchWriteRef.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingSearchWriteRef.current = null;
    // Belt and braces for the cancel paths: if the visitor is no longer on
    // the page the write was meant for, it is stale — drop it.
    if (window.location.pathname !== pending.pathname) return;
    lastOwnQueryRef.current = pending.key;
    window.history.replaceState(null, "", pending.href);
  }, []);
  // Keep filters in sync with Back/Forward via popstate.
  //
  // The mount-time read is gone: the server component now parses the same query
  // string through parseDirectoryParams and seeds the state above, so the first
  // render is already correct. Re-applying it here would only re-render the list
  // with values it already has — and while this effect owned the *initial* read,
  // the server had no idea a filter was requested, so a shared /?canton=BE link
  // painted "3155 farms" for ~400ms before the browser corrected it to 727.
  //
  // The stored location still loads here on purpose: it lives in localStorage,
  // which the server cannot see, and it must never travel in the URL.
  useEffect(() => {
    const applyFromUrl = () => {
      const next = parseDirectoryParams(
        new URLSearchParams(window.location.search),
      );
      setSearchTerm(next.searchTerm);
      setSelectedCanton(next.selectedCanton);
      setSelectedCategories(next.selectedCategories);
      setCategoryMatchMode(next.categoryMatchMode);
      setSortOption(next.sortOption);
      setRadiusKm(next.radiusKm);
      setViewMode(next.viewMode);
    };

    // Defer setState out of the effect body (repo lint: no sync setState here).
    queueMicrotask(() => {
      const stored = readStoredLocation();
      if (stored) {
        setOriginCoords(stored);
      }
      setHydrated(true);
    });

    // Back/Forward restored a history entry: a debounced search write still
    // pending from before would overwrite the entry we just landed on.
    // CAPTURE phase: Next's router handles popstate too, and a bubble-phase
    // listener here was observed not to run before the route unmounted (the
    // input's removal then fired focusout, and the "flush" wrote the old
    // query onto the entry Back had just restored).
    const cancelPendingWrite = () => cancelSearchWrite();
    window.addEventListener("popstate", cancelPendingWrite, true);
    window.addEventListener("popstate", applyFromUrl);
    return () => {
      window.removeEventListener("popstate", cancelPendingWrite, true);
      window.removeEventListener("popstate", applyFromUrl);
    };
  }, [cancelSearchWrite]);

  // Next can serve a same-route navigation (e.g. a Link to "/" after typing
  // made the URL "/?q=…") from its cached payload: `initialParams` keeps its
  // identity and the render-phase adoption above never fires. The URL itself
  // still changes, so adopt any query that is live and not our own write.
  // FarmsPageShell renders inside the page's dynamic Suspense boundary, so
  // reading search params here does not affect the prerendered shell.
  const urlQuery = useSearchParams().toString();
  const seenQueryRef = useRef(urlQuery);
  useEffect(() => {
    if (urlQuery === seenQueryRef.current) return;
    seenQueryRef.current = urlQuery;
    const next = parseDirectoryParams(new URLSearchParams(urlQuery));
    const incomingKey = serializeDirectoryParams(next);
    const liveKey = serializeDirectoryParams(
      parseDirectoryParams(new URLSearchParams(window.location.search)),
    );
    // A stale echo of an earlier write, or our own write: nothing to adopt.
    if (incomingKey !== liveKey || incomingKey === lastOwnQueryRef.current) {
      return;
    }
    // Defer setState out of the effect body (repo lint: no sync setState here).
    queueMicrotask(() => {
      setSearchTerm(next.searchTerm);
      setSelectedCanton(next.selectedCanton);
      setSelectedCategories(next.selectedCategories);
      setCategoryMatchMode(next.categoryMatchMode);
      setSortOption(next.sortOption);
      setRadiusKm(next.radiusKm);
      setViewMode(next.viewMode);
    });
  }, [urlQuery]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Enter") flushSearchWrite();
    };
    document.addEventListener("focusout", flushSearchWrite, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("focusout", flushSearchWrite, true);
      document.removeEventListener("keydown", onKeyDown, true);
      cancelSearchWrite();
    };
  }, [flushSearchWrite, cancelSearchWrite]);

  // Mirror the active filters into the URL (shareable, Back-button friendly).
  // A full initial directory can keep this client-side. A server-narrowed
  // initial directory cannot: reset or switching facets may need farms that
  // are not in `initialFarms`, so navigate and let the server fetch the new
  // candidate set.
  useEffect(() => {
    if (!hydrated || isRefreshing || isNavigating) {
      return;
    }
    const nextState: DirectoryParams = {
      searchTerm,
      selectedCanton,
      selectedCategories,
      categoryMatchMode,
      sortOption,
      radiusKm,
      viewMode,
    };
    const params = directoryUrlParams(nextState, originCoords !== null);
    const nextKey = serializeDirectoryParams(parseDirectoryParams(params));
    const query = params.toString();
    const href = `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const needsNavigation =
      isNarrowed && needsServerNavigation(initialParams, nextState);
    // A newer state supersedes any pending search write.
    cancelSearchWrite();
    if (href === current && !needsNavigation) {
      return;
    }

    if (!needsNavigation) {
      const liveParams = parseDirectoryParams(
        new URLSearchParams(window.location.search),
      );
      const onlySearchChanged =
        liveParams.searchTerm !== nextState.searchTerm &&
        directoryUrlParams(
          { ...nextState, searchTerm: liveParams.searchTerm },
          originCoords !== null,
        ).toString() === window.location.search.replace(/^\?/, "");
      if (onlySearchChanged) {
        pendingSearchWriteRef.current = {
          href,
          key: nextKey,
          pathname: window.location.pathname,
          timer: setTimeout(flushSearchWrite, SEARCH_URL_DEBOUNCE_MS),
        };
        return;
      }
    }

    lastOwnQueryRef.current = nextKey;
    if (needsNavigation) {
      // Record ownership as an urgent update BEFORE the navigation; an update made
      // inside the transition can stay pending until the payload commits (verified).
      queueMicrotask(() => {
        setRequestedKey(nextKey);
        startNavigationTransition(() =>
          router.replace(href, { scroll: false }),
        );
      });
    } else {
      window.history.replaceState(null, "", href);
    }
  }, [
    hydrated,
    isRefreshing,
    isNavigating,
    initialParams,
    searchTerm,
    selectedCanton,
    selectedCategories,
    categoryMatchMode,
    sortOption,
    originCoords,
    radiusKm,
    viewMode,
    isNarrowed,
    router,
    cancelSearchWrite,
    flushSearchWrite,
  ]);

  const facets = useMemo(
    () => initialFacets ?? facetsFromFarms(initialFarms),
    [initialFacets, initialFarms],
  );

  const cantonOptions = facets.cantons;
  const categoryOptions = facets.categories;
  const quickCategories = useMemo(
    () =>
      [...facets.categories]
        .sort(
          (left, right) =>
            (facets.categoryCounts[right] ?? 0) -
              (facets.categoryCounts[left] ?? 0) || left.localeCompare(right),
        )
        .slice(0, 3),
    [facets],
  );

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
  }, [quickCategories, selectedCategories]);

  const cantonRegions = useMemo(
    () => groupCantonsByRegion(cantonOptions),
    [cantonOptions],
  );

  // Stable display order for the category chips: by overall popularity, computed
  // once from the full dataset so chips keep their place as the (contextual)
  // counts below change.
  const orderedCategoryOptions = useMemo(
    () =>
      [...categoryOptions].sort(
        (left, right) =>
          (facets.categoryCounts[right] ?? 0) -
            (facets.categoryCounts[left] ?? 0) || left.localeCompare(right),
      ),
    [categoryOptions, facets],
  );

  const normalizedSearchTerm = normalizeDirectorySearch(deferredSearchTerm);

  // Folding diacritics per farm on every keystroke would cost more than the
  // filter itself; the haystacks only change with the farm list.
  const searchTextByFarmId = useMemo(() => {
    const texts = new Map<string, string>();
    for (const farm of initialFarms) {
      texts.set(farm.id, directorySearchText(farm));
    }
    return texts;
  }, [initialFarms]);

  // "Nearest" only makes sense with a location; fall back gracefully so the
  // sort control always reflects a real, selectable option.
  const effectiveSort: FarmSortOption =
    sortOption === "nearest" && !originCoords ? "newest" : sortOption;

  // A radius from a shared URL is retained so it starts applying if the
  // visitor later shares a location, but it is not an active filter until
  // there is an origin to measure from. Keeping that distinction avoids a
  // misleading filter badge/chip for a radius that currently changes nothing.
  const activeRadiusKm = originCoords ? radiusKm : null;

  // Distance from the visitor to every farm, computed once per location change
  // and shared by the result list, the radius filter, and the facet counts.
  const distanceByFarmId = useMemo(() => {
    const distances = new Map<string, number | null>();
    if (originCoords) {
      for (const farm of initialFarms) {
        distances.set(farm.id, farmDistanceKm(farm, originCoords));
      }
    }
    return distances;
  }, [initialFarms, originCoords]);

  // A radius is only meaningful once we know where the visitor is: without an
  // origin every distance is null, and `withinRadius(null, 25)` rejects EVERY
  // farm. That turned a shared "?radius=25" link into an empty directory for
  // anyone who hadn't shared their location — with no visible way back, since
  // the radius control only renders while location is active. Treat the radius
  // as inert until there's an origin; it starts applying the moment one lands.
  // "newest" is the DEFAULT sort, so its comparator runs on every filter change.
  // Parsing `created_at` inside the comparator meant ~2·n·log n Date objects per
  // sort — measured at 8.35ms for 3155 farms on a fast laptop (so tens of ms of
  // jank on a mid-range phone, on every keystroke). Parse once per farm instead:
  // 1.91ms, a 4.4x win. Unparseable dates collapse to 0 rather than NaN, which
  // would make the comparator inconsistent and scramble the order.
  const createdAtByFarmId = useMemo(() => {
    const timestamps = new Map<string, number>();
    for (const farm of initialFarms) {
      const parsed = Date.parse(farm.created_at);
      timestamps.set(farm.id, Number.isFinite(parsed) ? parsed : 0);
    }
    return timestamps;
  }, [initialFarms]);

  const passesRadius = useCallback(
    (farm: Farm) =>
      withinRadius(
        originCoords ? (distanceByFarmId.get(farm.id) ?? null) : null,
        activeRadiusKm,
      ),
    [activeRadiusKm, distanceByFarmId, originCoords],
  );

  // Sort the WHOLE directory once per sort/origin change instead of sorting the
  // matches on every keystroke. Filtering preserves order and Array#sort is
  // stable, so "sort, then filter" yields exactly the order "filter, then
  // sort" did — without an n·log n pass per character typed.
  const sortedFarms = useMemo(() => {
    const byName = (left: Farm, right: Farm) =>
      left.name.localeCompare(right.name);
    const distance = (farm: Farm) =>
      (originCoords ? distanceByFarmId.get(farm.id) : null) ??
      Number.POSITIVE_INFINITY;
    const compare = (left: Farm, right: Farm) => {
      if (effectiveSort === "nearest") {
        const leftDistance = distance(left);
        const rightDistance = distance(right);
        if (leftDistance !== rightDistance) {
          return leftDistance - rightDistance;
        }
        return byName(left, right);
      }
      if (effectiveSort === "name") {
        return byName(left, right);
      }
      if (effectiveSort === "canton") {
        return left.canton.localeCompare(right.canton) || byName(left, right);
      }
      return (
        (createdAtByFarmId.get(right.id) ?? 0) -
        (createdAtByFarmId.get(left.id) ?? 0)
      );
    };
    return [...initialFarms].sort(compare);
  }, [
    initialFarms,
    effectiveSort,
    originCoords,
    distanceByFarmId,
    createdAtByFarmId,
  ]);

  // ONE pass over the directory per filter change yields all three views:
  //  - the result list (every filter);
  //  - the category facet input (every filter except categories);
  //  - the canton facet input (every filter except canton).
  // Facet counts are *contextual* (disjunctive faceting): each facet reflects
  // the other active filters but not itself, so a count tells you what you'd
  // get by toggling that value given everything else you've already chosen.
  // This used to be three separate full filters plus a sort of the matches.
  const { visibleFarms, categoryCounts, cantonCounts } = useMemo(() => {
    // A narrowed payload cannot answer how many farms sit behind a different
    // canton/category; whole-directory API counts are the truthful fallback
    // until the next server navigation supplies them.
    const categoriesFromApi =
      isNarrowed && initialParams.selectedCategories.length > 0;
    const cantonsFromApi = isNarrowed && initialParams.selectedCanton !== "all";

    const results: Farm[] = [];
    const forCategoryCounts: Farm[] = [];
    const forCantonCounts: Farm[] = [];
    for (const farm of sortedFarms) {
      if (
        !matchesSearch(
          farm,
          normalizedSearchTerm,
          searchTextByFarmId.get(farm.id),
        ) ||
        !passesRadius(farm)
      ) {
        continue;
      }
      const inCanton = matchesCanton(farm, selectedCanton);
      const inCategories = matchesCategories(
        farm,
        selectedCategories,
        categoryMatchMode,
      );
      if (inCanton) forCategoryCounts.push(farm);
      if (inCategories) forCantonCounts.push(farm);
      if (inCanton && inCategories) results.push(farm);
    }

    return {
      visibleFarms: results,
      categoryCounts: categoriesFromApi
        ? facets.categoryCounts
        : getCategoryCounts(forCategoryCounts),
      cantonCounts: cantonsFromApi
        ? facets.cantonCounts
        : getCantonCounts(forCantonCounts),
    };
  }, [
    sortedFarms,
    isNarrowed,
    initialParams.selectedCategories.length,
    initialParams.selectedCanton,
    facets.categoryCounts,
    facets.cantonCounts,
    normalizedSearchTerm,
    searchTextByFarmId,
    passesRadius,
    selectedCanton,
    selectedCategories,
    categoryMatchMode,
  ]);

  // Reset paging to the first page whenever the filters change — adjusting
  // state during render (React's documented pattern) avoids an effect.
  const filterKey = `${normalizedSearchTerm}|${selectedCanton}|${selectedCategories.join(
    ",",
  )}|${categoryMatchMode}|${effectiveSort}|${activeRadiusKm ?? "any"}|${
    originCoords ? "geo" : "none"
  }`;
  const [prevFilterKey, setPrevFilterKey] = useState(filterKey);
  if (filterKey !== prevFilterKey) {
    setPrevFilterKey(filterKey);
    setVisibleCount(PAGE_SIZE);
  }

  const activeFiltersCount = [
    searchTerm.trim().length > 0,
    selectedCanton !== "all",
    selectedCategories.length > 0,
    activeRadiusKm !== null,
  ].filter(Boolean).length;

  const refreshDirectory = useCallback(() => {
    setRequestedKey(
      serializeDirectoryParams(
        parseDirectoryParams(new URLSearchParams(window.location.search)),
      ),
    );
    startRefreshTransition(async () => {
      try {
        await fetch("/api/farms/refresh", { method: "POST" });
      } catch {
        // Cache invalidation is best effort; router.refresh remains the
        // offline-safe fallback when the request cannot reach the server.
      } finally {
        router.refresh();
      }
    });
  }, [router]);

  const resetFilters = useCallback(() => {
    setSearchTerm("");
    setSelectedCanton("all");
    setSelectedCategories([]);
    setRadiusKm(null);
  }, []);

  const toggleCategory = useCallback(
    (category: string) => {
      // Decide outside the updater: React may run updaters more than once
      // (always in StrictMode dev), and trackSearch is a counted side effect.
      // Discrete clicks re-render between events, so this closure is current.
      const adding = !selectedCategories.includes(category);
      // Selecting a category is a "search" signal for the Most-wanted card.
      if (adding) trackSearch([category]);
      setSelectedCategories((current) =>
        adding
          ? current.includes(category)
            ? current
            : [...current, category]
          : current.filter((value) => value !== category),
      );
    },
    [selectedCategories],
  );

  // Distance sorting: request the browser location only on tap (privacy), then
  // remember it so a return visit gets distance-sorted results without asking
  // again. Called directly (no await first) so iOS Safari shows the prompt.
  const locateMe = useCallback(() => {
    setIsLocating(true);
    setLocationError(null);
    requestCurrentPosition().then((outcome) => {
      if (outcome.coords) {
        setOriginCoords(outcome.coords);
        writeStoredLocation(outcome.coords);
        setSortOption("nearest");
      } else {
        setLocationError(t(geolocationErrorKey(outcome.error)));
      }
      setIsLocating(false);
    });
  }, [t]);

  const clearLocation = useCallback(() => {
    setOriginCoords(null);
    setRadiusKm(null);
    setLocationError(null);
    clearStoredLocation();
    setSortOption((current) => (current === "nearest" ? "newest" : current));
  }, []);

  const loadMore = useCallback(
    () => setVisibleCount((count) => count + PAGE_SIZE),
    [],
  );

  return {
    // raw state
    searchTerm,
    selectedCanton,
    selectedCategories,
    categoryMatchMode,
    radiusKm,
    activeRadiusKm,
    viewMode,
    visibleCount,
    isLocating,
    locationError,
    isRefreshing,
    isNavigating,
    isUpdating,
    originCoords,
    effectiveSort,
    // derived data
    cantonOptions,
    cantonRegions,
    orderedCategoryOptions,
    categoryCounts,
    cantonCounts,
    allCantonCounts: facets.cantonCounts,
    directoryFarmCount: facets.total,
    mostWanted,
    distanceByFarmId,
    visibleFarms,
    activeFiltersCount,
    // setters / handlers
    setSearchTerm,
    setSelectedCanton,
    setSelectedCategories,
    setCategoryMatchMode,
    setSortOption,
    setRadiusKm,
    setViewMode,
    refreshDirectory,
    resetFilters,
    toggleCategory,
    locateMe,
    clearLocation,
    loadMore,
  };
}
