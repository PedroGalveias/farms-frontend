// The directory's filter, sort and facet counting as pure functions. The home
// page's client hook memoises each step; the server runs the same steps once
// to render the first page of results (audit A5), so the two cannot disagree
// about which farms come first or how many match.
import type { DirectoryFacets } from "@/lib/directory-facets";
import {
  directorySearchText,
  getCantonCounts,
  getCategoryCounts,
  matchesCanton,
  matchesCategories,
  matchesSearch,
  normalizeDirectorySearch,
  type CategoryMatchMode,
} from "@/lib/directory";
import type { DirectoryParams } from "@/lib/directory-params";
import type { Farm, FarmSortOption } from "@/types/farm";

/** How many farm cards render per page. */
export const PAGE_SIZE = 24;

/** "Nearest" needs a location; without one the list falls back to newest. */
export function effectiveSortFor(
  sortOption: FarmSortOption,
  hasOrigin: boolean,
): FarmSortOption {
  return sortOption === "nearest" && !hasOrigin ? "newest" : sortOption;
}

/**
 * Each farm's `created_at` as a timestamp, parsed once. Unparseable dates
 * collapse to 0 rather than NaN, which would make the comparator inconsistent.
 */
export function createdAtIndex(farms: Farm[]): Map<string, number> {
  const timestamps = new Map<string, number>();
  for (const farm of farms) {
    const parsed = Date.parse(farm.created_at);
    timestamps.set(farm.id, Number.isFinite(parsed) ? parsed : 0);
  }
  return timestamps;
}

/** Each farm's folded search haystack. */
export function searchTextIndex(farms: Farm[]): Map<string, string> {
  const texts = new Map<string, string>();
  for (const farm of farms) {
    texts.set(farm.id, directorySearchText(farm));
  }
  return texts;
}

/**
 * The whole list in display order. `distances` is null without a location.
 * Sorting everything once and filtering afterwards gives the same order as
 * filtering first, because Array#sort is stable and filtering keeps order.
 */
export function sortDirectoryFarms(
  farms: Farm[],
  effectiveSort: FarmSortOption,
  distances: Map<string, number | null> | null,
  createdAt: Map<string, number>,
): Farm[] {
  const byName = (left: Farm, right: Farm) =>
    left.name.localeCompare(right.name);
  const distance = (farm: Farm) =>
    distances?.get(farm.id) ?? Number.POSITIVE_INFINITY;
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
    return (createdAt.get(right.id) ?? 0) - (createdAt.get(left.id) ?? 0);
  };
  return [...farms].sort(compare);
}

export interface DirectoryFilterInput {
  normalizedSearchTerm: string;
  searchText: Map<string, string>;
  passesRadius: (farm: Farm) => boolean;
  selectedCanton: string;
  selectedCategories: string[];
  categoryMatchMode: CategoryMatchMode;
  /**
   * The list is a server-narrowed subset: it cannot count farms behind
   * another canton or category, so those counts come from `facets`.
   */
  isNarrowed: boolean;
  initialParams: DirectoryParams;
  facets: DirectoryFacets;
}

export interface DirectoryFilterResult {
  visibleFarms: Farm[];
  categoryCounts: Record<string, number>;
  cantonCounts: Record<string, number>;
}

/**
 * ONE pass over the sorted list yields the results and both contextual facet
 * counts (disjunctive faceting): each facet reflects the other active filters
 * but not itself, so a count says what toggling that value would give.
 */
export function filterDirectory(
  sortedFarms: Farm[],
  input: DirectoryFilterInput,
): DirectoryFilterResult {
  const categoriesFromApi =
    input.isNarrowed && input.initialParams.selectedCategories.length > 0;
  const cantonsFromApi =
    input.isNarrowed && input.initialParams.selectedCanton !== "all";

  const results: Farm[] = [];
  const forCategoryCounts: Farm[] = [];
  const forCantonCounts: Farm[] = [];
  for (const farm of sortedFarms) {
    if (
      !matchesSearch(
        farm,
        input.normalizedSearchTerm,
        input.searchText.get(farm.id),
      ) ||
      !input.passesRadius(farm)
    ) {
      continue;
    }
    const inCanton = matchesCanton(farm, input.selectedCanton);
    const inCategories = matchesCategories(
      farm,
      input.selectedCategories,
      input.categoryMatchMode,
    );
    if (inCanton) forCategoryCounts.push(farm);
    if (inCategories) forCantonCounts.push(farm);
    if (inCanton && inCategories) results.push(farm);
  }

  return {
    visibleFarms: results,
    categoryCounts: categoriesFromApi
      ? input.facets.categoryCounts
      : getCategoryCounts(forCategoryCounts),
    cantonCounts: cantonsFromApi
      ? input.facets.cantonCounts
      : getCantonCounts(forCantonCounts),
  };
}

/** Everything that changes which farms are listed, as one string. */
export function directoryFilterKey({
  normalizedSearchTerm,
  selectedCanton,
  selectedCategories,
  categoryMatchMode,
  effectiveSort,
  activeRadiusKm,
  hasOrigin,
}: {
  normalizedSearchTerm: string;
  selectedCanton: string;
  selectedCategories: string[];
  categoryMatchMode: CategoryMatchMode;
  effectiveSort: FarmSortOption;
  activeRadiusKm: number | null;
  hasOrigin: boolean;
}): string {
  return `${normalizedSearchTerm}|${selectedCanton}|${selectedCategories.join(
    ",",
  )}|${categoryMatchMode}|${effectiveSort}|${activeRadiusKm ?? "any"}|${
    hasOrigin ? "geo" : "none"
  }`;
}

/**
 * The first page of results, rendered by the server in place of the whole
 * directory. Valid for exactly one filter state, `filterKey`; any other state
 * waits for the full list.
 */
export interface DirectorySeed {
  /** Ids of the first page of results, in display order. */
  resultIds: string[];
  /** How many farms match in total. */
  resultCount: number;
  categoryCounts: Record<string, number>;
  cantonCounts: Record<string, number>;
  filterKey: string;
}

/** How many newest farms the home hero lists. */
export const NEWEST_FARMS_LIMIT = 3;

/**
 * The seed for `params`, computed without a location (the server has none):
 * the farms to send — the first page plus the hero's newest farms — and the
 * seed describing them.
 */
export function directorySeed({
  farms,
  params,
  facets,
  isNarrowed,
}: {
  farms: Farm[];
  params: DirectoryParams;
  facets: DirectoryFacets;
  isNarrowed: boolean;
}): { farms: Farm[]; seed: DirectorySeed } {
  const effectiveSort = effectiveSortFor(params.sortOption, false);
  const normalizedSearchTerm = normalizeDirectorySearch(params.searchTerm);
  const createdAt = createdAtIndex(farms);
  const sorted = sortDirectoryFarms(farms, effectiveSort, null, createdAt);
  const result = filterDirectory(sorted, {
    normalizedSearchTerm,
    searchText: searchTextIndex(farms),
    // No origin, so no radius applies (see useDirectoryFilter).
    passesRadius: () => true,
    selectedCanton: params.selectedCanton,
    selectedCategories: params.selectedCategories,
    categoryMatchMode: params.categoryMatchMode,
    isNarrowed,
    initialParams: params,
    facets,
  });

  const page = result.visibleFarms.slice(0, PAGE_SIZE);
  const newest = (
    effectiveSort === "newest"
      ? sorted
      : sortDirectoryFarms(farms, "newest", null, createdAt)
  ).slice(0, NEWEST_FARMS_LIMIT);
  const sent = [...page];
  const sentIds = new Set(page.map((farm) => farm.id));
  for (const farm of newest) {
    if (!sentIds.has(farm.id)) sent.push(farm);
  }

  return {
    farms: sent,
    seed: {
      resultIds: page.map((farm) => farm.id),
      resultCount: result.visibleFarms.length,
      categoryCounts: result.categoryCounts,
      cantonCounts: result.cantonCounts,
      filterKey: directoryFilterKey({
        normalizedSearchTerm,
        selectedCanton: params.selectedCanton,
        selectedCategories: params.selectedCategories,
        categoryMatchMode: params.categoryMatchMode,
        effectiveSort,
        activeRadiusKm: null,
        hasOrigin: false,
      }),
    },
  };
}
