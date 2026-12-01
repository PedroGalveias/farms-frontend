import { revalidateTag } from "next/cache";
import { isSameOrigin } from "@/lib/auth";
import { FACETS_CACHE_TAG, FARMS_CACHE_TAG } from "@/lib/farms-service";
import { claimRefreshSlot } from "@/lib/refresh-throttle";

/**
 * Expire immediately. A named profile such as "max" only marks the entries
 * stale, and a stale `use cache` entry is still served while it revalidates in
 * the background — so the `router.refresh()` that follows this POST rendered
 * the very snapshot the visitor asked to replace.
 */
const EXPIRE_NOW = { expire: 0 };

/** Bust the server-side directory snapshot before the client refreshes it. */
export async function POST(request: Request) {
  // Browsers always send Origin on a POST from fetch(), so a request carrying
  // neither Origin nor Referer is not the Refresh button. This (like the
  // throttle) is defence in depth against casual cache-busting, not an
  // authentication boundary: both headers can be forged by non-browser clients.
  const hasProvenance =
    request.headers.has("origin") || request.headers.has("referer");
  if (!hasProvenance || !isSameOrigin(request)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  if (!claimRefreshSlot()) {
    return new Response(null, { status: 204 });
  }

  // Facets carry FARMS_CACHE_TAG too; FACETS_CACHE_TAG is listed for clarity.
  // Taxonomy (category labels) is not directory data and is left alone.
  revalidateTag(FARMS_CACHE_TAG, EXPIRE_NOW);
  revalidateTag(FACETS_CACHE_TAG, EXPIRE_NOW);
  return new Response(null, { status: 204 });
}
