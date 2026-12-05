/**
 * The farms backend, as the server side of the app sees it.
 *
 *  - `normalize.ts` parses and canonicalises backend payloads.
 *  - `walk.ts` reads the backend: the paginated directory walk and one farm.
 *  - `cache.ts` wraps those reads in Cache Components and picks lifetimes.
 *
 * This module is the public surface; import from `@/lib/farms-service`.
 */
import {
  FarmsApiError,
  getFarmsApiBaseUrl,
  readErrorMessage,
} from "@/lib/backend";
import type { CreateFarmPayload, Farm } from "@/types/farm";
import { cachedFarmById, cachedFarms, unwrap } from "./cache";
import {
  canonicalizeFarmsQuery,
  COLD_START_TIMEOUT_MS,
  type FarmsQuery,
  type FarmsSnapshot,
} from "./walk";

// Re-exported so existing importers of it from farms-service keep working.
export { FarmsApiError } from "@/lib/backend";
export {
  FACETS_CACHE_TAG,
  FARMS_CACHE_TAG,
  getFarmFacets,
  getFarmTaxonomy,
} from "./cache";
export {
  canonicalizeFarmsQuery,
  type FarmsQuery,
  type FarmsSnapshot,
} from "./walk";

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
  return unwrap(await cachedFarms(canonicalizeFarmsQuery(query)));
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
export async function getFarmById(
  id: string,
  locale?: string,
): Promise<Farm | null> {
  return unwrap(await cachedFarmById(id, locale));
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
    // Stryker disable next-line ConditionalExpression: a primitive has no `name`, and null is excluded next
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
    // Stryker disable next-line ConditionalExpression: a FarmsApiError is never a timeout, so the next line rethrows it unchanged anyway
    if (error instanceof FarmsApiError) throw error;
    if (isTimeout(error)) {
      throw new FarmsApiError("The farms service timed out.", 504);
    }
    throw error;
  }
}
