import {
  getFarmFacets,
  getFarmsSnapshot,
  type FarmsQuery,
  type FarmsSnapshot,
} from "@/lib/farms-service";
import type { Locale } from "@/lib/i18n";
import type { Farm } from "@/types/farm";

type ApiFacets = Awaited<ReturnType<typeof getFarmFacets>>;

export type LandingFarms = {
  /** Exactly as returned by getFarmFacets. */
  facets: ApiFacets | null;
  /** Candidate cards; the caller still applies its client filter + sort. */
  scoped: Farm[];
  /** Full directory for counts; null when facets exist. */
  all: Farm[] | null;
  /**
   * Whether `scoped` is known to hold every matching farm. False after a
   * failed or partial read: an empty or short list then proves nothing, so
   * the page must not claim "no farms" or publish the count.
   */
  complete: boolean;
};

const FAILED: FarmsSnapshot = { farms: [], complete: false };

function readSnapshot(query?: FarmsQuery) {
  const request =
    query === undefined ? getFarmsSnapshot() : getFarmsSnapshot(query);
  return request.catch(() => FAILED);
}

/**
 * Farms for a canton/product landing page in a single walk on the production
 * path. With facets, only the scoped list is fetched. Without them (the
 * defensive path when `/facets` is slow, down or malformed), one full snapshot
 * serves both the counts and the cards; a second, narrowed request happens only
 * when that snapshot is partial and the scope actually narrows. Never throws on
 * farm or facet failures.
 */
export async function loadLandingFarms(
  locale: Locale,
  scopedQuery: FarmsQuery,
): Promise<LandingFarms> {
  const facets = await getFarmFacets(locale);

  if (facets) {
    const scoped = await readSnapshot(scopedQuery);
    return {
      facets,
      all: null,
      scoped: scoped.farms,
      complete: scoped.complete,
    };
  }

  const full = await readSnapshot();

  if (full.complete || Object.keys(scopedQuery).length === 0) {
    return {
      facets: null,
      all: full.farms,
      scoped: full.farms,
      complete: full.complete,
    };
  }

  const scoped = await readSnapshot(scopedQuery);
  return {
    facets: null,
    all: full.farms,
    scoped: scoped.farms,
    complete: scoped.complete,
  };
}
