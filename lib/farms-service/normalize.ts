import { FarmsApiError } from "@/lib/backend";
import { normalizeFarmCategories } from "@/lib/categories";
import type { Farm, StockStatus } from "@/types/farm";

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
  // Stryker disable next-line StringLiteral: any non-status fallback lands on AVAILABLE below
  const upper = typeof status === "string" ? status.toUpperCase() : "";
  return (STOCK_STATUSES as readonly string[]).includes(upper)
    ? (upper as StockStatus)
    : "AVAILABLE";
}

/** Canonicalise category variants ONCE at the boundary so every consumer
 * (facets, quick search, cards, map handoff) sees one vocabulary. Products
 * (when present) pass through untouched. */
export function normalizeFarm(farm: Farm): Farm {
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

/** One page of the list endpoint, tolerant of both backend response shapes. */
export interface FarmsPage {
  farms: Farm[];
  nextCursor?: string;
}

/**
 * Parse a `GET /farms` body from either backend:
 *  - taxonomy-aware backend: `{ farms: [...], next_cursor: string | null }`
 *  - older backend: a bare `Farm[]` with no pagination.
 * Keeping both shapes working means this can ship before the backend does.
 */
export function parseFarmsPage(body: unknown): FarmsPage {
  if (
    body !== null &&
    // Stryker disable next-line ConditionalExpression: a non-null primitive has no `farms` array, so the last check rejects it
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

/**
 * Parse a `GET /farms/{id}` body into a farm.
 *
 * The detail endpoint flattens the farm and adds `lang` alongside it, so the
 * body *is* the farm. Guard on `id` rather than assuming: a future envelope
 * ({ farm: {...} }) must fail loudly here, not surface as a farm with
 * undefined fields rendered into the page.
 */
export function parseFarmDetail(body: unknown): Farm {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new FarmsApiError(
      "The farms service returned an unexpected response shape.",
      502,
    );
  }
  const farm = body as Partial<Farm>;
  if (typeof farm.id !== "string") {
    throw new FarmsApiError(
      "The farms service returned a farm without an id.",
      502,
    );
  }
  return normalizeFarm(farm as Farm);
}
