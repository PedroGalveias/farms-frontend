import { revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import {
  FARMS_CACHE_TAG,
  FarmsApiError,
  createFarm,
  getFarmsSnapshot,
} from "@/lib/farms-service";
import { isSameOrigin } from "@/lib/auth";
import { KNOWN_CATEGORY_KEYS, categorySlug } from "@/lib/categories";
import { parseQuickSearchCoordinates } from "@/lib/coordinates";
import { toCommandFarm, toDirectoryFarm } from "@/lib/directory";
import { toCreateFarmInput, validateFarmForm } from "@/lib/farm-form";
import { PRODUCTS, productSlug } from "@/lib/products";
import type { CreateFarmInput } from "@/types/farm";

function getErrorMessage(error: unknown, fallback: string) {
  if (error instanceof FarmsApiError) {
    return error.message;
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }

  return fallback;
}

function getErrorStatus(error: unknown) {
  if (error instanceof FarmsApiError) {
    return error.status;
  }

  return 500;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function isCreateFarmInput(value: unknown): value is CreateFarmInput {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<CreateFarmInput>;

  return (
    typeof candidate.name === "string" &&
    typeof candidate.address === "string" &&
    typeof candidate.canton === "string" &&
    typeof candidate.coordinates === "string" &&
    Array.isArray(candidate.categories) &&
    candidate.categories.every((item) => typeof item === "string") &&
    Array.isArray(candidate.products) &&
    candidate.products.every((item) => typeof item === "string")
  );
}

/**
 * A cap on `?ids=`, so a hand-written URL cannot ask for a projection of the
 * entire directory. Comfortably above any plausible number of favourites.
 */
const MAX_IDS = 200;
const CATEGORY_SLUGS = new Set(
  KNOWN_CATEGORY_KEYS.map(categorySlug).filter(
    (value): value is string => value !== undefined,
  ),
);
const PRODUCT_SLUGS = new Set(Object.keys(PRODUCTS).map(productSlug));

/**
 * The same for every visitor and already revalidated every 5 minutes upstream,
 * so a shared cache may hold it that long and serve it stale while it
 * refreshes. A refresh after a change asks with a cache-busting query.
 */
const DIRECTORY_CACHE_CONTROL =
  "public, s-maxage=300, stale-while-revalidate=3600";

/**
 * `GET /api/farms` — `{ farms, complete }`: the whole directory, projected to
 * card fields, and whether the walk finished (false: the `data_partial`
 * banner). The home page renders only its first page of results and fetches
 * this after hydration (audit A5), so it is shared-cacheable.
 *
 * `GET /api/farms?view=command` — the smaller command-palette search index.
 *
 * `GET /api/farms?ids=a,b,c` — only those farms, projected to what a card
 * renders. `/saved` uses this: favourites live in the browser, so the server
 * cannot know which farms a visitor wants until the client asks. It used to
 * side-step that by embedding the entire directory in the page (949 KB of HTML
 * against 311 KB for the next largest route) purely so the client could pick a
 * handful of ids out of it.
 *
 * This filters the same cached walk rather than fetching each id separately:
 * `getFarms()` is already shared and revalidated across every route, so
 * selecting from it costs nothing extra upstream, while N calls to
 * `getFarmById` would be N real requests against a free-tier backend.
 */
export async function GET(request: Request) {
  const searchParams = new URL(request.url).searchParams;
  const idsParam = searchParams.get("ids");
  const view = searchParams.get("view");

  try {
    const { farms, complete } = await getFarmsSnapshot();

    if (idsParam === null) {
      return NextResponse.json(
        view === "command"
          ? farms.map(toCommandFarm)
          : { farms: farms.map(toDirectoryFarm), complete },
        { headers: { "Cache-Control": DIRECTORY_CACHE_CONTROL } },
      );
    }

    const wanted = new Set(
      idsParam
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean)
        .slice(0, MAX_IDS),
    );

    return NextResponse.json(
      farms.filter((farm) => wanted.has(farm.id)).map(toDirectoryFarm),
    );
  } catch (error) {
    return NextResponse.json(
      { error: getErrorMessage(error, "Unable to load the farm data.") },
      { status: getErrorStatus(error) },
    );
  }
}

export async function POST(request: Request) {
  // This route forwards the caller's session cookie to the backend. Enforce
  // the same CSRF boundary as the auth mutators before reading an untrusted
  // body or issuing a privileged upstream request.
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!isCreateFarmInput(body)) {
    return NextResponse.json(
      { error: "Invalid farm payload." },
      { status: 400 },
    );
  }

  const coordinates = parseQuickSearchCoordinates(body.coordinates);
  const hasUnknownTaxonomy =
    body.categories.some((slug) => !CATEGORY_SLUGS.has(slug.trim())) ||
    body.products.some((slug) => !PRODUCT_SLUGS.has(slug.trim()));
  if (!coordinates || hasUnknownTaxonomy) {
    return NextResponse.json(
      { error: "Invalid farm payload." },
      { status: 400 },
    );
  }

  const formValues = {
    address: body.address,
    canton: body.canton,
    categories: body.categories,
    latitude: String(coordinates.latitude),
    longitude: String(coordinates.longitude),
    name: body.name,
    products: body.products,
  };
  if (Object.keys(validateFarmForm(formValues)).length > 0) {
    return NextResponse.json(
      { error: "Invalid farm payload." },
      { status: 400 },
    );
  }
  const normalizedBody = toCreateFarmInput(formValues);

  // The browser mints the idempotency key once per logical submission and
  // reuses it on retry, so a retry after a timeout cannot create a second farm.
  // Tabs still running the previous client send no key at all; give those a
  // fresh one as before. TODO(next release): require the key once every
  // installed PWA has picked up the new client.
  const suppliedKey = (body as { idempotency_key?: unknown }).idempotency_key;
  if (suppliedKey !== undefined && !isUuid(suppliedKey)) {
    return NextResponse.json(
      { error: "Invalid idempotency key." },
      { status: 400 },
    );
  }
  const idempotencyKey = suppliedKey ?? crypto.randomUUID();

  try {
    await createFarm(
      {
        ...normalizedBody,
        idempotency_key: idempotencyKey,
      },
      request.headers.get("cookie") ?? undefined,
    );

    // The directory just changed — expire the cached farm list (and the
    // facets, which carry the same tag) so the new farm shows up on the very
    // next render. A named profile like "max" would only mark it stale, and
    // the refresh that follows would still be served the old snapshot.
    revalidateTag(FARMS_CACHE_TAG, { expire: 0 });

    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: getErrorMessage(error, "Unable to create new farm.") },
      { status: getErrorStatus(error) },
    );
  }
}
