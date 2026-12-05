import { FarmsApiError, getFarmsApiBaseUrl } from "@/lib/backend";
import { parseApiFacets, type ApiFacets } from "@/lib/directory-facets";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n-core";
import { parseFarmTaxonomy } from "@/lib/taxonomy";
import type { Farm } from "@/types/farm";
import type { FarmTaxonomy } from "@/types/taxonomy";
import { cacheLife, cacheTag } from "next/cache";
import {
  fetchFarmById,
  REQUEST_TIMEOUT_MS,
  walkDirectory,
  type FarmsQuery,
  type FarmsSnapshot,
} from "./walk";

/** Cache tag for the farm list — bust it with revalidateTag(FARMS_CACHE_TAG). */
export const FARMS_CACHE_TAG = "farms";
/** Cache tag for the facet counts — see {@link getFarmFacets}. */
export const FACETS_CACHE_TAG = "farm-facets";
export const TAXONOMY_CACHE_TAG = "farm-taxonomy";

/** Five minutes, as the fetch options used before Cache Components. */
const FULL_CACHE_LIFE = { revalidate: 300, expire: 3600, stale: 300 } as const;
/**
 * For an answer the backend could not fully supply.
 *
 * Short enough that one blip costs seconds rather than the five minutes a
 * partial directory or a missing facet set would otherwise be served for, and
 * long enough to still absorb a burst rather than hammering a struggling
 * backend once per request.
 */
const DEGRADED_CACHE_LIFE = { revalidate: 10, expire: 60, stale: 10 } as const;

/**
 * A failure carried as a VALUE rather than thrown.
 *
 * `use cache` functions must not throw. An error raised inside one fails the
 * prerender even when the caller catches it — `app/[lang]/farm/[id]` wraps
 * `getFarmById` in a try/catch and `app/[lang]/product/[slug]` wraps `getFarms`
 * in `safeGetFarms`, and neither helped: a backend that was merely slow during
 * `next build` took the whole build down with it, which is how CI went red on a
 * PR that touched three unrelated files.
 *
 * So the cached layer returns the failure and the exported wrapper rethrows it
 * OUTSIDE the cache (see {@link unwrap}). Callers see exactly the same contract
 * as before.
 */
export type FarmsResult<T> =
  { value: T } | { failure: { message: string; status: number } };

function asFailure(error: unknown): { message: string; status: number } {
  if (error instanceof FarmsApiError) {
    return { message: error.message, status: error.status };
  }
  return {
    message:
      error instanceof Error
        ? error.message
        : "The farms service could not be reached.",
    status: 502,
  };
}

/** Rethrow a cached failure outside the cache, or return its value. */
export function unwrap<T>(result: FarmsResult<T>): T {
  if ("failure" in result) {
    throw new FarmsApiError(result.failure.message, result.failure.status);
  }
  return result.value;
}

/**
 * The farm list is cached once for every locale. The backend's list payload
 * is language-independent (product labels come from /taxonomy; `lang` only
 * changes the echoed top-level field, which is not read), so the walk always
 * asks in the default locale and five locales share one entry and one walk.
 */
export async function cachedFarms(
  query: FarmsQuery,
): Promise<FarmsResult<FarmsSnapshot>> {
  "use cache";
  // `query` is an argument, so it is part of the cache key automatically —
  // each filter combination gets its own entry rather than one of them
  // poisoning the others.
  cacheTag(FARMS_CACHE_TAG);

  try {
    const snapshot = await walkDirectory(DEFAULT_LOCALE, query);
    // `use cache` stores the return value, and a walk that ends early still
    // returns the farms it collected. Caching that partial list for the full
    // five minutes would serve it to everyone, so only a walk the backend
    // itself said was finished gets the full lifetime.
    cacheLife(snapshot.complete ? FULL_CACHE_LIFE : DEGRADED_CACHE_LIFE);
    return { value: snapshot };
  } catch (error) {
    // A failure is short-lived by definition; do not serve it for the full
    // lifetime the way a good answer gets.
    cacheLife(DEGRADED_CACHE_LIFE);
    return { failure: asFailure(error) };
  }
}

export async function cachedFarmById(
  id: string,
  locale?: string,
): Promise<FarmsResult<Farm | null>> {
  "use cache";
  // Same tag as the list, so creating or editing a farm busts both.
  cacheTag(FARMS_CACHE_TAG);

  try {
    const farm = await fetchFarmById(id, locale);
    cacheLife(FULL_CACHE_LIFE);
    return { value: farm };
  } catch (error) {
    // Not thrown out of here — see FarmsResult. A slow backend during
    // `next build` used to take the build down through this exact path, even
    // though app/[lang]/farm/[id] catches.
    cacheLife(DEGRADED_CACHE_LIFE);
    return { failure: asFailure(error) };
  }
}

/**
 * Live category/product vocabulary for the requested locale. Like facets,
 * taxonomy is an enhancement with a durable local fallback, so an unavailable
 * or older backend returns `null` instead of failing a page or prerender.
 */
export async function getFarmTaxonomy(
  locale: Locale = DEFAULT_LOCALE,
): Promise<FarmTaxonomy | null> {
  "use cache";
  cacheTag(TAXONOMY_CACHE_TAG);

  const url = new URL(`${getFarmsApiBaseUrl()}/taxonomy`);
  url.searchParams.set("lang", locale);

  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      cacheLife(
        response.status === 404 ? FULL_CACHE_LIFE : DEGRADED_CACHE_LIFE,
      );
      return null;
    }
    const taxonomy = parseFarmTaxonomy(await response.json());
    cacheLife(taxonomy ? FULL_CACHE_LIFE : DEGRADED_CACHE_LIFE);
    return taxonomy;
  } catch {
    cacheLife(DEGRADED_CACHE_LIFE);
    return null;
  }
}

/**
 * How many farms sit behind each filter option, across the whole directory.
 *
 * Returns `null` rather than throwing when the endpoint is missing, slow or
 * malformed. That is the point of it: facets are an optimisation, and a
 * directory that falls back to counting the farms it already has is strictly
 * better than one that errors. The backend serves the endpoint; the null path
 * is defensive, for when it is slow, down or returns something malformed.
 *
 * Tagged with the farm list as well, because creating a farm changes both — a
 * new farm that did not move its canton's count would be a visible lie.
 */
export async function getFarmFacets(
  locale: Locale = DEFAULT_LOCALE,
): Promise<ApiFacets | null> {
  "use cache";
  // Three outcomes, three lifetimes, chosen AFTER the fetch rather than up
  // front. `null` is read by app/[lang]/page.tsx as "do not filter
  // server-side", so how long each `null` lives is a real decision:
  //
  //   facets parsed   FULL     — the normal five minutes.
  //   404             FULL     — this backend has no /facets endpoint. That is
  //                              a durable fact, not a blip: it stays true
  //                              until a deploy, and a deploy busts the tag.
  //                              A short lifetime here would mean re-asking a
  //                              free-tier instance for a route it does not
  //                              have, six times a minute, indefinitely.
  //   anything else   DEGRADED — a timeout or a 5xx is transient, and one of
  //                              them must not disable server-side filtering
  //                              for everyone for five minutes. A shared
  //                              /?canton=BE link would serve the entire
  //                              directory for that window.
  //
  // Throwing to keep failures out of the cache entirely would be stricter, but
  // an error raised inside a cached function fails the prerender even when the
  // caller catches it — which is what a build against a backend with no
  // /facets does.
  cacheTag(FARMS_CACHE_TAG, FACETS_CACHE_TAG);

  const url = new URL(`${getFarmsApiBaseUrl()}/facets`);
  url.searchParams.set("lang", locale);

  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (response.ok) {
      const facets = parseApiFacets(await response.json());
      if (facets) {
        cacheLife(FULL_CACHE_LIFE);
        return facets;
      }
      // A 200 whose body does not parse is a broken backend, not a missing
      // endpoint — treat it as transient.
      cacheLife(DEGRADED_CACHE_LIFE);
      return null;
    }

    cacheLife(response.status === 404 ? FULL_CACHE_LIFE : DEGRADED_CACHE_LIFE);
    return null;
  } catch {
    cacheLife(DEGRADED_CACHE_LIFE);
    return null;
  }
}
