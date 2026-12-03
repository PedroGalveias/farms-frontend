import {
  getFarmFacets,
  getFarms,
  getFarmsSnapshot,
  type FarmsQuery,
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
};

/**
 * Farms for a canton/product landing page in a single walk on the production
 * path. With facets, only the scoped list is fetched. Without facets (the
 * healthy production case when `/facets` is unavailable), one full snapshot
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
    return {
      facets,
      all: null,
      scoped: await getFarms(locale, scopedQuery).catch(() => []),
    };
  }

  const full = await getFarmsSnapshot(locale).catch(() => null);

  if (full?.complete) {
    return { facets: null, all: full.farms, scoped: full.farms };
  }

  if (Object.keys(scopedQuery).length === 0) {
    return {
      facets: null,
      all: full?.farms ?? [],
      scoped: full?.farms ?? [],
    };
  }

  return {
    facets: null,
    all: full?.farms ?? [],
    scoped: await getFarms(locale, scopedQuery).catch(() => []),
  };
}
