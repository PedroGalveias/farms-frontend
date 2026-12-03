import {
  FarmsApiError,
  getFarmsApiBaseUrl,
  readErrorMessage,
} from "@/lib/backend";
import { normalizeFarmCategories } from "@/lib/categories";
import { parseApiFacets, type ApiFacets } from "@/lib/directory-facets";
import { parseFarmTaxonomy } from "@/lib/taxonomy";
import { cacheLife, cacheTag } from "next/cache";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n-core";
import type { CreateFarmPayload, Farm, StockStatus } from "@/types/farm";
import type { FarmTaxonomy } from "@/types/taxonomy";

const STOCK_STATUSES: readonly StockStatus[] = [
  "AVAILABLE",
  "SEASONAL",
  "UNAVAILABLE",
];

/**
 * Canonicalise a product's stock status to the uppercase contract the UI
 * compares against (`item.status === "AVAILABLE"`). The backend enum is
 * SCREAMING_SNAKE_CASE, but a transitional build serialised it lowercase
 * (`"available"`), which those checks silently never matched. Uppercasing at the
 * boundary makes the detail page correct regardless of which backend is live.
 * Anything unrecognised falls back to AVAILABLE — the neutral "no badge" state.
 */
function normalizeStockStatus(status: unknown): StockStatus {
  const upper = typeof status === "string" ? status.toUpperCase() : "";
  return (STOCK_STATUSES as readonly string[]).includes(upper)
    ? (upper as StockStatus)
    : "AVAILABLE";
}

// Re-exported so existing importers of these from farms-service keep working.
export { FarmsApiError, getFarmsApiBaseUrl } from "@/lib/backend";

// A cold Render backend can take tens of seconds to wake. Cap how long we wait
// so a hung backend fails fast (into the cached copy / error UI / a degraded
// status banner) instead of leaving the request — and the page — hanging.
const REQUEST_TIMEOUT_MS = 8000;
// Ceiling on the whole pagination walk. Per-request timeouts bound each hop,
// not the total: 32 pages at 8s each is over four minutes, and a serverless host
// terminates the invocation long before that — turning a recoverable slow load
// into a hard platform error. 25s leaves room for a cold start plus a healthy
// tail while staying inside a typical function limit; a warm full load is ~5-10s.
const TOTAL_BUDGET_MS = 25_000;
// The first page of the directory pays for waking the backend. Free-tier Render
// spins down when idle and can take tens of seconds to answer the first
// request, which 8s reliably lost — every visitor arriving at a cold backend
// got an empty directory. Only page 0 gets this budget; the rest are hot.
const COLD_START_TIMEOUT_MS = 20_000;

/** Cache tag for the farm list — bust it with revalidateTag(FARMS_CACHE_TAG). */
export const FARMS_CACHE_TAG = "farms";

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

// The taxonomy-aware backend paginates `GET /farms` (keyset cursor, max 100 per
// page). Request the largest page and follow the cursor so the directory keeps
// getting the full dataset it does its client-side facets/sorting/map over.
const FARMS_PAGE_LIMIT = 100;
// Safety valve: bound the follow-the-cursor loop so a misbehaving backend (a
// cursor that never clears) can never spin forever. 100 pages × 100 = 10k farms,
// comfortably above the ~3.2k dataset.
const FARMS_MAX_PAGES = 100;
// How many pages to request at once after page 0 has told us the shape of the
// pagination. The walk used to be strictly sequential — 32 round trips
// nose-to-tail, which is where "a warm full load is ~5-10s" came from. The
// backend paginates by OFFSET, so every page's offset is known in advance and
// there is no reason to wait for page N before asking for N+1.
//
// Six rather than "all of them": the backend is a single free-tier instance,
// and 32 simultaneous requests is a self-inflicted thundering herd that would
// make the tail slower, not faster.
//
// The wave size ramps 1 → 2 → 4 → 6 up to this ceiling rather than starting
// wide. Nothing tells us how many pages exist, so a wave can only be
// speculative: requesting six when two remain wastes four round trips against
// a backend that is paying for them. Ramping costs one extra wave on a large
// dataset and nothing at all on a small one — a directory that fits in two
// pages still makes exactly two requests.
const FARMS_PAGE_CONCURRENCY =
  process.env.NEXT_PHASE === "phase-production-build" ? 2 : 6;

/**
 * The `GET /farms` filter subset the directory sends.
 *
 * Only filters the client can reproduce EXACTLY belong here, because the
 * directory re-applies every filter locally after hydration. A server-side
 * filter the client cannot replicate makes rows appear and then vanish.
 *
 * Deliberately absent:
 *  - **`q`** — the API applies free text to product names, and the directory
 *    payload has no products (`toDirectoryFarm` strips them). The server would
 *    return a farm matched on "strawberries" and the client would filter it
 *    straight back out, so the list would visibly shrink after hydration.
 *  - **granular product, `lat`/`lng`/`radius`** — the directory has no product
 *    picker and never puts a visitor's coordinates in a shareable URL.
 *  - **a multi-category ALL match** — the API's category filter is any-of, so
 *    sending it would under-fetch valid candidates. See `toFarmsQuery`.
 */
export interface FarmsQuery {
  canton?: string;
  categories?: string[];
  sort?: "newest" | "name" | "canton";
}

/**
 * A directory response plus whether pagination reached the backend's end.
 *
 * Most server consumers only need the rows and can keep using `getFarms`.
 * Directory UIs use this richer result so a timed-out tail is never presented
 * as though it were the complete Swiss farm directory.
 */
export interface FarmsSnapshot {
  farms: Farm[];
  complete: boolean;
}

/** Stable semantic representation used as the Cache Components argument. */
export function canonicalizeFarmsQuery(query: FarmsQuery): FarmsQuery {
  const canton = query.canton?.trim().toUpperCase();
  const categories = query.categories
    ? [
        ...new Set(
          query.categories.map((value) => value.trim()).filter(Boolean),
        ),
      ].sort((left, right) => left.localeCompare(right))
    : [];

  // Construct keys in one fixed order. Cache keys must not depend on the
  // insertion order of an equivalent object supplied by a caller.
  return {
    ...(canton ? { canton } : {}),
    ...(categories.length > 0 ? { categories } : {}),
    ...(query.sort && query.sort !== "newest" ? { sort: query.sort } : {}),
  };
}

function appendFarmsQuery(url: URL, query: FarmsQuery) {
  if (query.canton) {
    url.searchParams.set("canton", query.canton);
  }
  if (query.categories && query.categories.length > 0) {
    url.searchParams.set("category", query.categories.join(","));
  }
  // `newest` is the backend's own default; omitting it keeps the default view
  // on one cache key instead of two identical ones.
  if (query.sort && query.sort !== "newest") {
    url.searchParams.set("sort", query.sort);
  }
}

/** One page of the list endpoint, tolerant of both backend response shapes. */
interface FarmsPage {
  farms: Farm[];
  nextCursor?: string;
}

/**
 * Parse a `GET /farms` body from either backend:
 *  - taxonomy-aware backend: `{ farms: [...], next_cursor: string | null }`
 *  - older backend: a bare `Farm[]` with no pagination.
 * Keeping both shapes working means this can ship before the backend does.
 */
function parseFarmsPage(body: unknown): FarmsPage {
  if (
    body !== null &&
    typeof body === "object" &&
    !Array.isArray(body) &&
    Array.isArray((body as { farms?: unknown }).farms)
  ) {
    const page = body as { farms: Farm[]; next_cursor?: string | null };
    return { farms: page.farms, nextCursor: page.next_cursor ?? undefined };
  }

  if (Array.isArray(body)) {
    return { farms: body as Farm[] };
  }

  throw new FarmsApiError(
    "The farms service returned an unexpected response shape.",
    502,
  );
}

/** Canonicalise category variants ONCE at the boundary so every consumer
 * (facets, quick search, cards, map handoff) sees one vocabulary. Products
 * (when present) pass through untouched. */
function normalizeFarm(farm: Farm): Farm {
  return {
    ...farm,
    categories: normalizeFarmCategories(farm.categories ?? []),
    // Products otherwise pass through untouched; only the status casing is
    // canonicalised so the UI's uppercase comparisons hold.
    ...(farm.products
      ? {
          products: farm.products.map((product) => ({
            ...product,
            status: normalizeStockStatus(product.status),
          })),
        }
      : {}),
  };
}

/**
 * Every farm in the directory, assembled by following the backend's offset
 * pagination.
 *
 * Resilience matters more here than completeness: a page failing mid-flight
 * returns the farms already collected instead of discarding them, and the whole
 * walk is bounded by {@link TOTAL_BUDGET_MS} so it can never outlive the
 * serverless invocation that called it. Throws only when nothing at all could
 * be fetched, since an empty list would otherwise be indistinguishable from a
 * directory with no farms in it.
 */
/**
 * Fetch one page of the list endpoint.
 *
 * Pulled out of the walk so the sequential fallback and the parallel fast path
 * cannot drift apart in their caching, timeout or error handling.
 */
async function fetchFarmsPage(
  offset: number | undefined,
  {
    deadline,
    isFirst,
    locale,
    query,
  }: {
    deadline: number;
    isFirst: boolean;
    locale: Locale;
    query: FarmsQuery;
  },
): Promise<FarmsPage> {
  const remaining = deadline - performance.now();
  const url = new URL(`${getFarmsApiBaseUrl()}/farms`);
  // Every page of one walk must carry the same language and filters, or the
  // pages would describe different result sets and the offsets would not line
  // up with each other.
  url.searchParams.set("lang", locale);
  url.searchParams.set("limit", String(FARMS_PAGE_LIMIT));
  appendFarmsQuery(url, query);
  if (offset !== undefined && offset > 0) {
    url.searchParams.set("offset", String(offset));
  }

  const response = await fetch(url, {
    // Lifetime and tagging live on `getFarms` itself now (`use cache` +
    // cacheLife + cacheTag), so the whole walk is one cache entry rather than
    // 32 independently-expiring pages. The signal below still bounds a miss.
    // The first request absorbs the backend's cold start (free-tier Render
    // spins down and can take tens of seconds to wake); later pages are hot and
    // keep the tighter bound. Never wait past the overall deadline.
    // Rounded, because `remaining` is a performance.now() delta and therefore
    // fractional. AbortSignal.timeout() rejects a non-integer delay with a
    // RangeError, so the moment the deadline came within one request timeout
    // this threw instead of setting a shorter one — turning "little time left,
    // try quickly" into a page that failed outright and truncated the
    // directory. Caught in a build log against a slow backend:
    // `The value of "delay" is out of range. It must be an integer. Received
    // 7757.074666999997`.
    signal: AbortSignal.timeout(
      Math.max(
        1,
        Math.floor(
          Math.min(
            isFirst ? COLD_START_TIMEOUT_MS : REQUEST_TIMEOUT_MS,
            remaining,
          ),
        ),
      ),
    ),
  });

  if (!response.ok) {
    throw new FarmsApiError(await readErrorMessage(response), response.status);
  }
  return parseFarmsPage(await response.json());
}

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
 * OUTSIDE the cache. Callers see exactly the same contract as before.
 */
type FarmsResult<T> =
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

/**
 * The farm list. It takes no locale: list rows are language-independent and
 * every locale shares one cached walk (see `cachedFarms`).
 */
export async function getFarms(query: FarmsQuery = {}): Promise<Farm[]> {
  return (await getFarmsSnapshot(query)).farms;
}

export async function getFarmsSnapshot(
  query: FarmsQuery = {},
): Promise<FarmsSnapshot> {
  const result = await cachedFarms(canonicalizeFarmsQuery(query));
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
async function cachedFarms(
  query: FarmsQuery,
): Promise<FarmsResult<FarmsSnapshot>> {
  "use cache";
  // `query` is an argument, so it is part of the cache key automatically —
  // each filter combination gets its own entry rather than one of them
  // poisoning the others.
  cacheTag(FARMS_CACHE_TAG);

  try {
    return { value: await walkDirectory(DEFAULT_LOCALE, query) };
  } catch (error) {
    // A failure is short-lived by definition; do not serve it for the full
    // lifetime the way a good answer gets.
    cacheLife(DEGRADED_CACHE_LIFE);
    return { failure: asFailure(error) };
  }
}

async function walkDirectory(
  locale: Locale,
  query: FarmsQuery,
): Promise<FarmsSnapshot> {
  // The lifetime is NOT set here. `use cache` stores the return value, and a
  // walk that ends early still returns the farms it collected — a directory
  // missing its tail is worth far more to a visitor than no directory at all.
  // Caching that partial list for the full five minutes would serve it to
  // everyone, where the old per-fetch options simply never cached the page that
  // failed. So each exit picks its own lifetime: `FULL_CACHE_LIFE` once the
  // walk is known to have finished, `DEGRADED_CACHE_LIFE` when it did not.

  const farms: Farm[] = [];
  const seen = new Set<string>();
  const deadline = performance.now() + TOTAL_BUDGET_MS;

  const collect = (page: FarmsPage) => {
    for (const farm of page.farms) {
      if (!seen.has(farm.id)) {
        seen.add(farm.id);
        farms.push(normalizeFarm(farm));
      }
    }
  };

  // Page 0 on its own: it pays the cold start, and its response tells us
  // whether offsets are predictable enough to parallelise the rest.
  let first: FarmsPage;
  try {
    first = await fetchFarmsPage(0, {
      deadline,
      isFirst: true,
      locale,
      query,
    });
  } catch (error) {
    // Nothing at all arrived. An empty list is indistinguishable from "there
    // are no farms", so the caller needs the error state rather than a page
    // that quietly claims the directory is empty.
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new FarmsApiError(
        "The farms service took too long to respond.",
        504,
      );
    }
    throw error;
  }
  collect(first);

  // The older backend returns everything at once and sets no cursor.
  if (!first.nextCursor) {
    cacheLife(FULL_CACHE_LIFE);
    return { farms, complete: true };
  }

  // `next_cursor` is the next OFFSET to request. If page 0 hands back exactly
  // one page's worth, offsets are arithmetic and every later page can be
  // requested without waiting for its predecessor. If it hands back anything
  // else the scheme is not what we think it is, and guessing offsets would
  // silently skip or duplicate farms — so fall back to following the cursor
  // one page at a time, which is always correct if slower.
  if (first.nextCursor !== String(FARMS_PAGE_LIMIT)) {
    return walkSequentially(
      farms,
      seen,
      first.nextCursor,
      deadline,
      locale,
      query,
    );
  }

  let page = 1;
  let waveSize = 1;

  while (page < FARMS_MAX_PAGES) {
    if (performance.now() >= deadline) {
      console.warn(
        `[farms] pagination budget spent after ${farms.length} farms; serving partial directory`,
      );
      cacheLife(DEGRADED_CACHE_LIFE);
      return { farms, complete: false };
    }

    const wave = Array.from(
      { length: Math.min(waveSize, FARMS_MAX_PAGES - page) },
      (_, index) => page + index,
    );
    const results = await Promise.allSettled(
      wave.map((n) =>
        fetchFarmsPage(n * FARMS_PAGE_LIMIT, {
          deadline,
          isFirst: false,
          locale,
          query,
        }),
      ),
    );

    // Collect in wave order so a farm's position stays stable across loads
    // regardless of which request happened to finish first.
    let reachedEnd = false;
    for (const [index, result] of results.entries()) {
      if (result.status === "rejected") {
        // A directory missing its tail is worth far more to a visitor than no
        // directory at all — one slow page must not discard the other 31, which
        // is exactly what production was doing before the walk tolerated
        // partial failure.
        console.warn(
          `[farms] page ${wave[index]} failed after ${farms.length} farms; serving partial directory`,
          result.reason,
        );
        cacheLife(DEGRADED_CACHE_LIFE);
        return { farms, complete: false };
      }
      collect(result.value);
      // The cursor is the backend's own statement about whether more exists,
      // so it is the only thing worth believing. Inferring the tail from a
      // short page would be a guess that disagrees with an explicit cursor —
      // and any page this wave requested past the real end simply came back
      // empty and contributed nothing.
      if (!result.value.nextCursor) {
        reachedEnd = true;
        break;
      }
    }
    if (reachedEnd) {
      cacheLife(FULL_CACHE_LIFE);
      return { farms, complete: true };
    }
    page += wave.length;
    waveSize = Math.min(waveSize * 2, FARMS_PAGE_CONCURRENCY);
  }

  // Falling out of the loop means FARMS_MAX_PAGES was reached while the backend
  // was still offering a cursor. That is the safety valve doing its job, but the
  // directory it produced is truncated — only `reachedEnd` above, where the
  // backend itself said there is no more, is a complete walk.
  console.warn(
    `[farms] page cap reached after ${farms.length} farms; serving partial directory`,
  );
  cacheLife(DEGRADED_CACHE_LIFE);
  return { farms, complete: false };
}

/**
 * Follow `next_cursor` one page at a time.
 *
 * The correct-but-slow path, kept for the case where the backend's cursor is
 * not a plain page-sized offset. Nothing in the current backend takes this
 * branch; it exists so a pagination change degrades to "slower" instead of
 * "silently wrong".
 */
async function walkSequentially(
  farms: Farm[],
  seen: Set<string>,
  startOffset: string,
  deadline: number,
  locale: Locale,
  query: FarmsQuery,
): Promise<FarmsSnapshot> {
  let nextOffset: string | undefined = startOffset;

  for (let page = 1; page < FARMS_MAX_PAGES && nextOffset; page++) {
    if (performance.now() >= deadline) {
      console.warn(
        `[farms] pagination budget spent after ${farms.length} farms; serving partial directory`,
      );
      cacheLife(DEGRADED_CACHE_LIFE);
      return { farms, complete: false };
    }
    let parsed: FarmsPage;
    try {
      parsed = await fetchFarmsPage(Number(nextOffset), {
        deadline,
        isFirst: false,
        locale,
        query,
      });
    } catch (error) {
      console.warn(
        `[farms] page ${page} failed after ${farms.length} farms; serving partial directory`,
        error,
      );
      cacheLife(DEGRADED_CACHE_LIFE);
      return { farms, complete: false };
    }
    for (const farm of parsed.farms) {
      if (!seen.has(farm.id)) {
        seen.add(farm.id);
        farms.push(normalizeFarm(farm));
      }
    }
    nextOffset = parsed.nextCursor;
  }

  // A cursor still in hand means the loop stopped at FARMS_MAX_PAGES rather
  // than at the end of the directory, so what it collected is truncated.
  if (nextOffset) {
    console.warn(
      `[farms] page cap reached after ${farms.length} farms; serving partial directory`,
    );
    cacheLife(DEGRADED_CACHE_LIFE);
    return { farms, complete: false };
  } else {
    cacheLife(FULL_CACHE_LIFE);
    return { farms, complete: true };
  }
}

/**
 * One farm by id.
 *
 * The backend has exposed `GET /farms/{id}` since the taxonomy work landed;
 * the frontend never used it. Every caller that needed a single farm — the
 * farm page and its OG image — fetched the *entire* directory and ran
 * `.find()`: ~3,155 farms and 32 paginated requests to render one record.
 *
 * Returns `null` for a 404 rather than throwing, because "no such farm" is a
 * routing outcome (`notFound()`), not a service failure. Anything else throws,
 * so a real outage still surfaces as an error page rather than a silent 404.
 */
/** Cache tag for the facet counts — see {@link getFarmFacets}. */
export const FACETS_CACHE_TAG = "farm-facets";
export const TAXONOMY_CACHE_TAG = "farm-taxonomy";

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
 * better than one that errors. The backend deploys separately, so a frontend
 * release must not require the endpoint to exist yet.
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
  //                              Production is in exactly this state today, so
  //                              a short lifetime here would mean re-asking a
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

export async function getFarmById(
  id: string,
  locale?: string,
): Promise<Farm | null> {
  const result = await cachedFarmById(id, locale);
  if ("failure" in result) {
    throw new FarmsApiError(result.failure.message, result.failure.status);
  }
  return result.value;
}

async function cachedFarmById(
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

async function fetchFarmById(
  id: string,
  locale?: string,
): Promise<Farm | null> {
  const url = new URL(
    `${getFarmsApiBaseUrl()}/farms/${encodeURIComponent(id)}`,
  );
  if (locale) {
    url.searchParams.set("lang", locale);
  }

  const response = await fetch(url, {
    signal: AbortSignal.timeout(COLD_START_TIMEOUT_MS),
  });

  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new FarmsApiError(await readErrorMessage(response), response.status);
  }

  const body = (await response.json()) as unknown;
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new FarmsApiError(
      "The farms service returned an unexpected response shape.",
      502,
    );
  }
  // The detail endpoint flattens the farm and adds `lang` alongside it, so the
  // body *is* the farm. Guard on `id` rather than assuming: a future envelope
  // ({ farm: {...} }) must fail loudly here, not surface as a farm with
  // undefined fields rendered into the page.
  const farm = body as Partial<Farm>;
  if (typeof farm.id !== "string") {
    throw new FarmsApiError(
      "The farms service returned a farm without an id.",
      502,
    );
  }

  return normalizeFarm(farm as Farm);
}

/**
 * Create a farm. Uses the cold-start budget: a free-tier backend waking up can
 * take well over the normal request timeout, and aborting early does not stop
 * the backend from creating the farm — it only hides the outcome. A timeout,
 * whether it hits before the response or while reading its body, is reported
 * as 504, which means "outcome unknown": the farm may or may not have been
 * created. Retrying with the same idempotency key is intended to be
 * de-duplicated by the backend, but this repo cannot guarantee that.
 */
export async function createFarm(payload: CreateFarmPayload, cookie?: string) {
  const signal = AbortSignal.timeout(COLD_START_TIMEOUT_MS);
  // Duck-typed on `name`: a DOMException from another realm (jsdom in tests)
  // is not `instanceof Error` here.
  const isTimeout = (error: unknown) =>
    (typeof error === "object" &&
      error !== null &&
      (error as { name?: unknown }).name === "TimeoutError") ||
    (signal.aborted &&
      (signal.reason as { name?: string } | undefined)?.name ===
        "TimeoutError");
  try {
    const response = await fetch(`${getFarmsApiBaseUrl()}/farms`, {
      body: JSON.stringify(payload),
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        // Forward the caller's session so the backend can authorize the create
        // if it requires it; harmless when it doesn't.
        ...(cookie ? { cookie } : {}),
      },
      method: "POST",
      signal,
    });
    if (!response.ok) {
      throw new FarmsApiError(
        await readErrorMessage(response),
        response.status,
      );
    }
  } catch (error) {
    if (error instanceof FarmsApiError) throw error;
    if (isTimeout(error)) {
      throw new FarmsApiError("The farms service timed out.", 504);
    }
    throw error;
  }
}
