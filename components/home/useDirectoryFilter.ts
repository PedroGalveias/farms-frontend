"use client";

import { useCallback, useMemo } from "react";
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
} from "@/lib/directory";
import type { DirectoryParams } from "@/lib/directory-params";
import type { GeolocationCoords } from "@/lib/geolocation";
import type { Farm, FarmSortOption } from "@/types/farm";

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
  const searchTextByFarmId = useMemo(() => {
    const texts = new Map<string, string>();
    for (const farm of farms) {
      texts.set(farm.id, directorySearchText(farm));
    }
    return texts;
  }, [farms]);

  // "Nearest" only makes sense with a location; fall back gracefully so the
  // sort control always reflects a real, selectable option.
  const effectiveSort: FarmSortOption =
    params.sortOption === "nearest" && !originCoords
      ? "newest"
      : params.sortOption;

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
  // 1.91ms, a 4.4x win. Unparseable dates collapse to 0 rather than NaN, which
  // would make the comparator inconsistent and scramble the order.
  const createdAtByFarmId = useMemo(() => {
    const timestamps = new Map<string, number>();
    for (const farm of farms) {
      const parsed = Date.parse(farm.created_at);
      timestamps.set(farm.id, Number.isFinite(parsed) ? parsed : 0);
    }
    return timestamps;
  }, [farms]);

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
    return [...farms].sort(compare);
  }, [farms, effectiveSort, originCoords, distanceByFarmId, createdAtByFarmId]);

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

  // Everything that changes which farms are listed, as one string: paging
  // resets to the first page whenever it changes.
  const filterKey = `${normalizedSearchTerm}|${selectedCanton}|${selectedCategories.join(
    ",",
  )}|${categoryMatchMode}|${effectiveSort}|${activeRadiusKm ?? "any"}|${
    originCoords ? "geo" : "none"
  }`;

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
