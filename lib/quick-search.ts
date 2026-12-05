import {
  haversineDistanceKm,
  parseQuickSearchCoordinates,
  type QuickSearchCoordinates,
} from "@/lib/coordinates";

// Re-exported so the many existing `from "@/lib/quick-search"` imports keep
// working; new code should import from lib/coordinates directly.
export {
  haversineDistanceKm,
  parseQuickSearchCoordinates,
  type QuickSearchCoordinates,
};

import { KNOWN_CATEGORY_KEYS } from "@/lib/categories";
import { foldText } from "@/lib/text-fold";
import { getCantonName } from "@/lib/farms";
import { PRODUCTS, productGroupOf, productSlug } from "@/lib/products";
import { readStorageJson, writeStorageJson } from "@/lib/safe-storage";
import type { QuickSearchFarm } from "@/types/farm";

export type QuickSearchMatchMode = "all" | "any";

export interface QuickSearchLocation {
  coordinates: QuickSearchCoordinates | null;
  label: string;
}

export interface QuickSearchProduct {
  /** Canonical category key (the German group string the backend stores). */
  category: string;
  farmCount: number;
}

export interface QuickSearchResult {
  distanceKm: number | null;
  farm: QuickSearchFarm;
  locationScore: number;
  matchedProducts: string[];
}

/** Upper bound on keys read from a URL, a share or storage. */
export const MAX_QUICK_SEARCH_KEYS = 24;

// A Set, not `key in PRODUCTS`: `in` also accepts inherited names, and
// `?products=constructor` used to reach productSlug() and crash the page.
const QUICK_SEARCH_KEYS: ReadonlySet<string> = new Set([
  ...KNOWN_CATEGORY_KEYS,
  ...Object.keys(PRODUCTS),
]);

/** Whether `value` is a selectable category group or product key. */
export function isQuickSearchKey(value: string): boolean {
  return QUICK_SEARCH_KEYS.has(value);
}

/**
 * Read a comma-separated key list (a `?products=` value) into known keys:
 * trimmed, validated against the catalogue's own keys, de-duplicated and
 * capped. The single reader for URLs, shares and the stored last search.
 */
export function parseQuickSearchKeys(
  raw: string | null | undefined,
  limit = MAX_QUICK_SEARCH_KEYS,
): string[] {
  // Stryker disable next-line StringLiteral: any non-key fallback parses to [] too
  return quickSearchKeysFrom((raw ?? "").split(","), limit);
}

function quickSearchKeysFrom(values: unknown[], limit: number): string[] {
  const keys: string[] = [];
  for (const value of values) {
    if (keys.length >= limit) break;
    if (typeof value !== "string") continue;
    const key = value.trim();
    if (isQuickSearchKey(key) && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

function normalizeSearchValue(value: string) {
  // Fold Swiss place-name diacritics (Zürich → zurich, Genève → geneve) the
  // same way every other matcher does, so typed queries match addresses.
  return foldText(value)
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\beggs\b/g, "egg")
    .replace(/\bfruits\b/g, "fruit")
    .replace(/\bvegetables\b/g, "vegetable")
    .replace(/\bjuices\b/g, "juice")
    .trim();
}

export function productMatchesCategory(product: string, category: string) {
  const left = normalizeSearchValue(product);
  const right = normalizeSearchValue(category);

  if (left.length === 0 || right.length === 0) {
    return false;
  }

  return left.includes(right) || right.includes(left);
}

// A selection can be a category group OR a specific product (subcategory).
//
// When the farm carries real per-product data (the taxonomy-aware backend's
// `products[]`) and the selection is a *known product*, that set is
// authoritative: the farm matches iff it actually lists the product's slug —
// no category rollup — exactly mirroring the backend's own `?product=` filter.
// Picking "strawberries" then matches only farms that list strawberries, not
// every fruit farm.
//
// Otherwise (a group selection, or a farm without granular product data — the
// current backend, or the ~28% group-only farms) we roll the selection up to
// its group and match on the farm's categories, with a fuzzy text fallback.
// This keeps behaviour identical against today's product-less backend and
// sharpens automatically once product data arrives.
interface ProductMatcher {
  product: string;
  /** Set when the selection is a known product: farm products are then authoritative. */
  slug: string | null;
  group: string;
  normalized: string;
}

function productMatcher(product: string): ProductMatcher {
  return {
    product,
    slug: Object.hasOwn(PRODUCTS, product) ? productSlug(product) : null,
    group: productGroupOf(product),
    normalized: normalizeSearchValue(product),
  };
}

/**
 * Normalising category strings dominated a pass: the same few dozen strings
 * were normalised again for every farm × selected key. Memoise per pass.
 */
function categoryNormalizer() {
  const cache = new Map<string, string>();
  return (category: string) => {
    let normalized = cache.get(category);
    // Stryker disable next-line ConditionalExpression,CallExpression: a memo — skipping it only recomputes the same value
    if (normalized === undefined) {
      normalized = normalizeSearchValue(category);
      // Stryker disable next-line CallExpression: a memo — skipping it only recomputes the same value
      cache.set(category, normalized);
    }
    return normalized;
  };
}

function farmMatchesProduct(
  farm: QuickSearchFarm,
  matcher: ProductMatcher,
  normalizeCategory: (category: string) => string,
) {
  if (farm.products && matcher.slug !== null) {
    return farm.products.some((item) => item.slug === matcher.slug);
  }

  return farm.categories.some((category) => {
    if (productGroupOf(category) === matcher.group) return true;
    // Same test as productMatchesCategory, with both sides pre-normalised.
    const left = matcher.normalized;
    const right = normalizeCategory(category);
    if (left.length === 0 || right.length === 0) return false;
    return left.includes(right) || right.includes(left);
  });
}

/**
 * How many farms each match mode would return, for the match toggle.
 *
 * Location only orders results — it never changes which farms match — so this
 * depends on the farms and the selection alone and skips distances, scores and
 * sorting. It replaces two full result passes that re-ran on every location
 * keystroke.
 */
export function countQuickSearchMatches(
  farms: QuickSearchFarm[],
  selectedProducts: string[],
): { all: number; any: number } {
  if (selectedProducts.length === 0) return { all: 0, any: 0 };
  const matchers = selectedProducts.map(productMatcher);
  const normalizeCategory = categoryNormalizer();
  let all = 0;
  let any = 0;
  for (const farm of farms) {
    let matched = 0;
    for (const matcher of matchers) {
      if (farmMatchesProduct(farm, matcher, normalizeCategory)) matched += 1;
    }
    if (matched > 0) any += 1;
    if (matched === matchers.length) all += 1;
  }
  return { all, any };
}

/**
 * The selectable categories, derived entirely from the farm data the backend
 * returned — there is no hardcoded list. If the database is empty (no farms,
 * or farms without categories) this returns `[]`, so no categories are shown.
 * Each entry's `category` is the canonical key (German); translate it for
 * display with `categoryLabel` from `lib/categories`.
 */
export function getQuickSearchProducts(
  farms: QuickSearchFarm[],
): QuickSearchProduct[] {
  const farmCountByCategory = new Map<string, number>();

  for (const farm of farms) {
    const seen = new Set<string>();
    for (const rawCategory of farm.categories) {
      const trimmed = rawCategory.trim();
      if (trimmed.length === 0) {
        continue;
      }
      // Roll granular products up to their parent group so the picker stays at
      // the 13-group level (existing group values map to themselves).
      const category = productGroupOf(trimmed);
      if (seen.has(category)) {
        continue;
      }
      seen.add(category);
      farmCountByCategory.set(
        category,
        (farmCountByCategory.get(category) ?? 0) + 1,
      );
    }
  }

  return [...farmCountByCategory.entries()]
    .map(([category, farmCount]) => ({ category, farmCount }))
    .sort(
      (left, right) =>
        right.farmCount - left.farmCount ||
        left.category.localeCompare(right.category),
    );
}

function getLocationScore(
  farm: QuickSearchFarm,
  normalizedQuery: string,
  queryTokens: string[],
) {
  if (normalizedQuery.length === 0) {
    return 0;
  }

  const haystack = normalizeSearchValue(
    `${farm.address} ${farm.canton} ${getCantonName(farm.canton)}`,
  );

  if (haystack.includes(normalizedQuery)) {
    return 3;
  }

  if (
    // Stryker disable next-line ConditionalExpression,EqualityOperator: a single token is the whole query, already scored 3 above
    queryTokens.length > 1 &&
    queryTokens.every((token) => haystack.includes(token))
  ) {
    return 2;
  }

  if (
    queryTokens.some((token) => token.length > 1 && haystack.includes(token))
  ) {
    return 1;
  }

  return 0;
}

export function getQuickSearchResults({
  farms,
  location,
  matchMode,
  selectedProducts,
}: {
  farms: QuickSearchFarm[];
  location: QuickSearchLocation;
  matchMode: QuickSearchMatchMode;
  selectedProducts: string[];
}): QuickSearchResult[] {
  if (selectedProducts.length === 0) {
    return [];
  }

  const normalizedQuery = location.coordinates
    ? // Stryker disable next-line StringLiteral: with coordinates the place score is never used to rank
      ""
    : normalizeSearchValue(location.label);
  // Stryker disable next-line MethodExpression: the normalised query has no empty tokens to drop
  const queryTokens = normalizedQuery.split(" ").filter(Boolean);

  const results: QuickSearchResult[] = [];
  const matchers = selectedProducts.map(productMatcher);
  const normalizeCategory = categoryNormalizer();

  for (const farm of farms) {
    const matchedProducts = matchers
      .filter((matcher) => farmMatchesProduct(farm, matcher, normalizeCategory))
      .map((matcher) => matcher.product);

    const matchesSelection =
      matchMode === "all"
        ? matchedProducts.length === selectedProducts.length
        : matchedProducts.length > 0;

    if (!matchesSelection) {
      continue;
    }

    let distanceKm: number | null = null;

    if (location.coordinates) {
      const farmCoordinates = parseQuickSearchCoordinates(farm.coordinates);

      if (farmCoordinates) {
        distanceKm = haversineDistanceKm(location.coordinates, farmCoordinates);
      }
    }

    results.push({
      distanceKm,
      farm,
      locationScore: getLocationScore(farm, normalizedQuery, queryTokens),
      matchedProducts,
    });
  }

  return results.sort((left, right) => {
    if (left.distanceKm !== null && right.distanceKm !== null) {
      if (left.distanceKm !== right.distanceKm) {
        return left.distanceKm - right.distanceKm;
      }
    } else if (left.distanceKm !== null) {
      return -1;
    } else if (right.distanceKm !== null) {
      return 1;
    }

    if (right.locationScore !== left.locationScore) {
      return right.locationScore - left.locationScore;
    }

    if (right.matchedProducts.length !== left.matchedProducts.length) {
      return right.matchedProducts.length - left.matchedProducts.length;
    }

    return left.farm.name.localeCompare(right.farm.name);
  });
}

export function getNearestFarm<T extends Pick<QuickSearchFarm, "coordinates">>(
  farms: T[],
  coordinates: QuickSearchCoordinates,
): { farm: T; distanceKm: number } | null {
  let nearest: { farm: T; distanceKm: number } | null = null;

  for (const farm of farms) {
    const farmCoordinates = parseQuickSearchCoordinates(farm.coordinates);
    if (!farmCoordinates) {
      continue;
    }

    const distanceKm = haversineDistanceKm(coordinates, farmCoordinates);
    if (!nearest || distanceKm < nearest.distanceKm) {
      nearest = { farm, distanceKm };
    }
  }

  return nearest;
}

export interface FarmDistance<T = QuickSearchFarm> {
  farm: T;
  distanceKm: number;
}

/**
 * The `limit` farms closest to `coordinates`, nearest first. Farms without
 * parseable coordinates are skipped. Used by the "near me" sheet.
 */
export function getNearestFarms<T extends Pick<QuickSearchFarm, "coordinates">>(
  farms: T[],
  coordinates: QuickSearchCoordinates,
  limit = 10,
): FarmDistance<T>[] {
  const withDistance: FarmDistance<T>[] = [];

  for (const farm of farms) {
    const farmCoordinates = parseQuickSearchCoordinates(farm.coordinates);
    if (!farmCoordinates) {
      continue;
    }
    withDistance.push({
      farm,
      distanceKm: haversineDistanceKm(coordinates, farmCoordinates),
    });
  }

  return withDistance
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, Math.max(0, limit));
}

export function formatQuickSearchDistance(distanceKm: number | null) {
  if (distanceKm === null) {
    return null;
  }

  if (distanceKm < 1) {
    return "Less than 1 km away";
  }

  if (distanceKm < 10) {
    return `${distanceKm.toFixed(1)} km away`;
  }

  return `${Math.round(distanceKm)} km away`;
}

// ---------------------------------------------------------------------------
// Last search — lets a returning visitor resume in one tap (and powers the
// "Repeat last search" PWA shortcut). Only products + match mode are stored;
// location stays out of both storage and URLs.

export const LAST_SEARCH_STORAGE_KEY = "farms.lastQuickSearch";

export interface LastQuickSearch {
  matchMode: QuickSearchMatchMode;
  products: string[];
}

export function readLastQuickSearch(): LastQuickSearch | null {
  const parsed = readStorageJson(LAST_SEARCH_STORAGE_KEY);
  // Stryker disable next-line ConditionalExpression: non-objects also fall through to "no products" below
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const candidate = parsed as { matchMode?: unknown; products?: unknown };
  // Storage is input too: validate keys exactly like a URL would be.
  const products = Array.isArray(candidate.products)
    ? quickSearchKeysFrom(candidate.products, MAX_QUICK_SEARCH_KEYS)
    : [];
  if (products.length === 0) {
    return null;
  }
  return {
    matchMode: candidate.matchMode === "any" ? "any" : "all",
    products,
  };
}

export function writeLastQuickSearch(search: LastQuickSearch): void {
  if (search.products.length === 0) {
    return;
  }
  writeStorageJson(LAST_SEARCH_STORAGE_KEY, search);
}
