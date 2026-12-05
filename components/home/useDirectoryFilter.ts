"use client";

import { useCallback, useMemo } from "react";
import { facetsFromFarms, type DirectoryFacets } from "@/lib/directory-facets";
import {
  farmDistanceKm,
  normalizeDirectorySearch,
  withinRadius,
} from "@/lib/directory";
import {
  createdAtIndex,
  directoryFilterKey,
  effectiveSortFor,
  filterDirectory,
  searchTextIndex,
  sortDirectoryFarms,
} from "@/lib/directory-view";
import type { DirectoryParams } from "@/lib/directory-params";
import type { GeolocationCoords } from "@/lib/geolocation";
import type { Farm } from "@/types/farm";

/** Most popular first, then alphabetical, by whole-directory counts. */
function byPopularity(counts: Record<string, number>) {
  return (left: string, right: string) =>
    (counts[right] ?? 0) - (counts[left] ?? 0) || left.localeCompare(right);
}

/**
 * The directory's derived data: facets, the sorted and filtered result list,
 * and contextual facet counts.
 *
 * `params.searchTerm` should be the DEFERRED search, so a keystroke renders
 * the input first and the list after.
 */
export function useDirectoryFilter({
  farms,
  params,
  initialParams,
  initialFacets,
  isNarrowed,
  originCoords,
}: {
  farms: Farm[];
  params: DirectoryParams;
  /** The params the server payload was fetched for. */
  initialParams: DirectoryParams;
  initialFacets?: DirectoryFacets;
  isNarrowed: boolean;
  originCoords: GeolocationCoords | null;
}) {
  const { selectedCanton, selectedCategories, categoryMatchMode } = params;

  const facets = useMemo(
    () => initialFacets ?? facetsFromFarms(farms),
    [initialFacets, farms],
  );

  // Stable display order for the category chips: by overall popularity, computed
  // once from the full dataset so chips keep their place as the (contextual)
  // counts below change.
  const orderedCategoryOptions = useMemo(
    () => [...facets.categories].sort(byPopularity(facets.categoryCounts)),
    [facets],
  );
  const quickCategories = useMemo(
    () => orderedCategoryOptions.slice(0, 3),
    [orderedCategoryOptions],
  );

  const normalizedSearchTerm = normalizeDirectorySearch(params.searchTerm);

  // Folding diacritics per farm on every keystroke would cost more than the
  // filter itself; the haystacks only change with the farm list.
  const searchTextByFarmId = useMemo(() => searchTextIndex(farms), [farms]);

  // "Nearest" only makes sense with a location; fall back gracefully so the
  // sort control always reflects a real, selectable option.
  const effectiveSort = effectiveSortFor(params.sortOption, !!originCoords);

  // A radius from a shared URL is retained so it starts applying if the
  // visitor later shares a location, but it is not an active filter until
  // there is an origin to measure from. Keeping that distinction avoids a
  // misleading filter badge/chip for a radius that currently changes nothing.
  //
  // Without an origin every distance is null, and `withinRadius(null, 25)`
  // rejects EVERY farm. That turned a shared "?radius=25" link into an empty
  // directory for anyone who hadn't shared their location — with no visible way
  // back, since the radius control only renders while location is active.
  const activeRadiusKm = originCoords ? params.radiusKm : null;

  // Distance from the visitor to every farm, computed once per location change
  // and shared by the result list, the radius filter, and the facet counts.
  const distanceByFarmId = useMemo(() => {
    const distances = new Map<string, number | null>();
    if (originCoords) {
      for (const farm of farms) {
        distances.set(farm.id, farmDistanceKm(farm, originCoords));
      }
    }
    return distances;
  }, [farms, originCoords]);

  // "newest" is the DEFAULT sort, so its comparator runs on every filter change.
  // Parsing `created_at` inside the comparator meant ~2·n·log n Date objects per
  // sort — measured at 8.35ms for 3155 farms on a fast laptop (so tens of ms of
  // jank on a mid-range phone, on every keystroke). Parse once per farm instead:
  // 1.91ms, a 4.4x win.
  const createdAtByFarmId = useMemo(() => createdAtIndex(farms), [farms]);

  const passesRadius = useCallback(
    (farm: Farm) =>
      withinRadius(
        originCoords ? (distanceByFarmId.get(farm.id) ?? null) : null,
        activeRadiusKm,
      ),
    [activeRadiusKm, distanceByFarmId, originCoords],
  );

  // Sort the WHOLE directory once per sort/origin change instead of sorting the
  // matches on every keystroke.
  const sortedFarms = useMemo(
    () =>
      sortDirectoryFarms(
        farms,
        effectiveSort,
        originCoords ? distanceByFarmId : null,
        createdAtByFarmId,
      ),
    [farms, effectiveSort, originCoords, distanceByFarmId, createdAtByFarmId],
  );

  // One pass per filter change: the results and both contextual facet counts.
  const { visibleFarms, categoryCounts, cantonCounts } = useMemo(
    () =>
      filterDirectory(sortedFarms, {
        normalizedSearchTerm,
        searchText: searchTextByFarmId,
        passesRadius,
        selectedCanton,
        selectedCategories,
        categoryMatchMode,
        isNarrowed,
        initialParams,
        facets,
      }),
    [
      sortedFarms,
      normalizedSearchTerm,
      searchTextByFarmId,
      passesRadius,
      selectedCanton,
      selectedCategories,
      categoryMatchMode,
      isNarrowed,
      initialParams,
      facets,
    ],
  );

  // Everything that changes which farms are listed, as one string: paging
  // resets to the first page whenever it changes.
  const filterKey = directoryFilterKey({
    normalizedSearchTerm,
    selectedCanton,
    selectedCategories,
    categoryMatchMode,
    effectiveSort,
    activeRadiusKm,
    hasOrigin: !!originCoords,
  });

  return {
    facets,
    orderedCategoryOptions,
    quickCategories,
    effectiveSort,
    activeRadiusKm,
    distanceByFarmId,
    visibleFarms,
    categoryCounts,
    cantonCounts,
    filterKey,
  };
}
