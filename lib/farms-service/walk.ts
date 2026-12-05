import {
  FarmsApiError,
  getFarmsApiBaseUrl,
  readErrorMessage,
} from "@/lib/backend";
import type { Locale } from "@/lib/i18n-core";
import type { Farm } from "@/types/farm";
import {
  normalizeFarm,
  parseFarmDetail,
  parseFarmsPage,
  type FarmsPage,
} from "./normalize";

// A cold Render backend can take tens of seconds to wake. Cap how long we wait
// so a hung backend fails fast (into the cached copy / error UI / a degraded
// status banner) instead of leaving the request — and the page — hanging.
export const REQUEST_TIMEOUT_MS = 8000;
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
export const COLD_START_TIMEOUT_MS = 20_000;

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
  // Deliberately no `sort`: every consumer re-sorts locally (the directory by
  // its own sort control, the canton page by name), so a sort in the query
  // only split one farm set across several cache keys and backend walks.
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
  };
}

function appendFarmsQuery(url: URL, query: FarmsQuery) {
  if (query.canton) {
    url.searchParams.set("canton", query.canton);
  }
  // Stryker disable next-line ConditionalExpression,EqualityOperator: canonicalizeFarmsQuery never passes an empty list
  if (query.categories && query.categories.length > 0) {
    url.searchParams.set("category", query.categories.join(","));
  }
}

interface PageOptions {
  deadline: number;
  isFirst: boolean;
  locale: Locale;
  query: FarmsQuery;
}

/**
 * Fetch one page of the list endpoint.
 *
 * Shared by the sequential fallback and the parallel fast path so they cannot
 * drift apart in their timeout or error handling.
 */
async function fetchFarmsPage(
  offset: number,
  { deadline, isFirst, locale, query }: PageOptions,
): Promise<FarmsPage> {
  const remaining = deadline - performance.now();
  const url = new URL(`${getFarmsApiBaseUrl()}/farms`);
  // Every page of one walk must carry the same language and filters, or the
  // pages would describe different result sets and the offsets would not line
  // up with each other.
  url.searchParams.set("lang", locale);
  url.searchParams.set("limit", String(FARMS_PAGE_LIMIT));
  appendFarmsQuery(url, query);
  if (offset > 0) {
    url.searchParams.set("offset", String(offset));
  }

  const response = await fetch(url, {
    // Lifetime and tagging live on the cached caller (`use cache` + cacheLife
    // + cacheTag), so the whole walk is one cache entry rather than 32
    // independently-expiring pages. The signal below still bounds a miss.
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
 * The farms a walk has gathered so far, de-duplicated by id and normalised on
 * the way in.
 */
class Collected {
  readonly farms: Farm[] = [];
  private readonly seen = new Set<string>();

  add(page: FarmsPage) {
    for (const farm of page.farms) {
      if (!this.seen.has(farm.id)) {
        this.seen.add(farm.id);
        this.farms.push(normalizeFarm(farm));
      }
    }
  }

  complete(): FarmsSnapshot {
    return { farms: this.farms, complete: true };
  }

  /**
   * A walk that stopped early still returns what it collected: a directory
   * missing its tail is worth far more to a visitor than no directory at all.
   */
  partial(reason: string, error?: unknown): FarmsSnapshot {
    const message = `[farms] ${reason} after ${this.farms.length} farms; serving partial directory`;
    if (error === undefined) {
      console.warn(message);
    } else {
      console.warn(message, error);
    }
    return { farms: this.farms, complete: false };
  }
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
 *
 * `complete` is false whenever the walk stopped before the backend said there
 * was nothing more; the cached caller uses it to pick a shorter lifetime.
 */
export async function walkDirectory(
  locale: Locale,
  query: FarmsQuery,
): Promise<FarmsSnapshot> {
  const collected = new Collected();
  const deadline = performance.now() + TOTAL_BUDGET_MS;
  const options = (isFirst: boolean): PageOptions => ({
    deadline,
    isFirst,
    locale,
    query,
  });

  // Page 0 on its own: it pays the cold start, and its response tells us
  // whether offsets are predictable enough to parallelise the rest.
  let first: FarmsPage;
  try {
    first = await fetchFarmsPage(0, options(true));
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
  collected.add(first);

  // The older backend returns everything at once and sets no cursor.
  // Stryker disable next-line ConditionalExpression,BlockStatement: without a cursor the sequential walk runs zero pages and also reports complete; this is the fast path
  if (!first.nextCursor) {
    return collected.complete();
  }

  // `next_cursor` is the next OFFSET to request. If page 0 hands back exactly
  // one page's worth, offsets are arithmetic and every later page can be
  // requested without waiting for its predecessor. If it hands back anything
  // else the scheme is not what we think it is, and guessing offsets would
  // silently skip or duplicate farms — so fall back to following the cursor
  // one page at a time, which is always correct if slower.
  if (first.nextCursor !== String(FARMS_PAGE_LIMIT)) {
    return walkSequentially(
      collected,
      first.nextCursor,
      deadline,
      options(false),
    );
  }

  let page = 1;
  let waveSize = 1;

  while (page < FARMS_MAX_PAGES) {
    if (performance.now() >= deadline) {
      return collected.partial("pagination budget spent");
    }

    const wave = Array.from(
      { length: Math.min(waveSize, FARMS_MAX_PAGES - page) },
      (_, index) => page + index,
    );
    const results = await Promise.allSettled(
      wave.map((n) => fetchFarmsPage(n * FARMS_PAGE_LIMIT, options(false))),
    );

    // Collect in wave order so a farm's position stays stable across loads
    // regardless of which request happened to finish first.
    for (const [index, result] of results.entries()) {
      if (result.status === "rejected") {
        // One slow page must not discard the other 31, which is exactly what
        // production was doing before the walk tolerated partial failure.
        return collected.partial(`page ${wave[index]} failed`, result.reason);
      }
      collected.add(result.value);
      // The cursor is the backend's own statement about whether more exists,
      // so it is the only thing worth believing. Inferring the tail from a
      // short page would be a guess that disagrees with an explicit cursor —
      // and any page this wave requested past the real end simply came back
      // empty and contributed nothing.
      if (!result.value.nextCursor) {
        return collected.complete();
      }
    }
    page += wave.length;
    waveSize = Math.min(waveSize * 2, FARMS_PAGE_CONCURRENCY);
  }

  // Falling out of the loop means FARMS_MAX_PAGES was reached while the backend
  // was still offering a cursor. That is the safety valve doing its job, but the
  // directory it produced is truncated — only a page with no cursor, where the
  // backend itself said there is no more, ends a complete walk.
  return collected.partial("page cap reached");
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
  collected: Collected,
  startOffset: string,
  deadline: number,
  options: PageOptions,
): Promise<FarmsSnapshot> {
  let nextOffset: string | undefined = startOffset;

  for (let page = 1; page < FARMS_MAX_PAGES && nextOffset; page++) {
    if (performance.now() >= deadline) {
      return collected.partial("pagination budget spent");
    }
    let parsed: FarmsPage;
    try {
      parsed = await fetchFarmsPage(Number(nextOffset), options);
    } catch (error) {
      return collected.partial(`page ${page} failed`, error);
    }
    collected.add(parsed);
    nextOffset = parsed.nextCursor;
  }

  // A cursor still in hand means the loop stopped at FARMS_MAX_PAGES rather
  // than at the end of the directory, so what it collected is truncated.
  return nextOffset
    ? collected.partial("page cap reached")
    : collected.complete();
}

/**
 * One farm by id, or `null` when the backend says there is no such farm.
 *
 * "No such farm" is a routing outcome (`notFound()`), not a service failure.
 * Anything else throws, so a real outage still surfaces as an error page rather
 * than a silent 404.
 */
export async function fetchFarmById(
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
  return parseFarmDetail(await response.json());
}
