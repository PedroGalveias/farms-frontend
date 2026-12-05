import { Suspense } from "react";
import type { Metadata } from "next";
import FarmsPageShell from "@/components/FarmsPageShell";
import HomeSkeleton from "@/components/home/HomeSkeleton";
import {
  DEFAULT_LOCALE,
  isLocale,
  localeAlternates,
  translate,
} from "@/lib/i18n";
import {
  FarmsApiError,
  getFarmFacets,
  getFarmsSnapshot,
} from "@/lib/farms-service";
import {
  narrowsTheDirectory,
  parseDirectoryParams,
  toFarmsQuery,
} from "@/lib/directory-params";
import { toDirectoryFarm } from "@/lib/directory";
import { facetsFromApi, facetsFromFarms } from "@/lib/directory-facets";
import { directorySeed } from "@/lib/directory-view";
import { zurichMonthIndex } from "@/lib/farms";
import { serviceStatusFor } from "@/lib/service-status";

/**
 * Server-side phase timings, logged when FARMS_SERVER_TIMING=1 (audit A5
 * step 1). A server component cannot set response headers, so the numbers go
 * to the server log rather than a `Server-Timing` header.
 */
function timer() {
  const enabled = process.env.FARMS_SERVER_TIMING === "1";
  let last = performance.now();
  const phases: string[] = [];
  return {
    mark(name: string) {
      if (!enabled) return;
      const now = performance.now();
      phases.push(`${name};dur=${(now - last).toFixed(1)}`);
      last = now;
    },
    flush(label: string) {
      if (enabled)
        console.info(`[server-timing] ${label} ${phases.join(", ")}`);
    },
  };
}

function getErrorMessage(error: unknown, fallback: string) {
  if (error instanceof FarmsApiError) {
    return error.message;
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }

  return fallback;
}

export function generateMetadata(): Metadata {
  return { alternates: localeAlternates("/") };
}

/**
 * The page itself does no awaiting, so it renders — and the response starts
 * flushing — immediately.
 *
 * This route is dynamic (it reads `searchParams`) and its data is the whole
 * directory: a walk bounded by a 25s budget that pays a cold backend's wake-up
 * on page 0. Awaiting that in the page body meant the component suspended
 * before returning anything, so the browser received no markup at all until
 * the walk finished — the layout chrome and the skeleton included, even though
 * neither depends on a single farm.
 *
 * Moving the awaits into a child *inside* the boundary is what makes the
 * `<Suspense>` do its job: the shell and skeleton stream at once, and the
 * directory replaces the skeleton when it arrives.
 */
export default function HomePage({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={<HomeSkeleton />}>
      <HomeDirectory params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function HomeDirectory({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Read the filters on the server so the first paint is already the filtered
  // view. Without this the server rendered the whole directory and the browser
  // corrected it after hydration — a shared /?canton=BE link showed "3155
  // farms" for ~400ms before flipping to 727, and every filtered URL served
  // byte-identical HTML to crawlers.
  const { lang } = await params;
  const locale = isLocale(lang) ? lang : DEFAULT_LOCALE;
  const timing = timer();

  const [resolvedParams, apiFacets] = await Promise.all([
    searchParams,
    // Facets come FIRST, and the farm fetch depends on them. That ordering is
    // the whole safety mechanism: the picker's options and counts have to
    // describe the entire directory, and if they were derived from a filtered
    // farm list instead, filtering to Bern would leave the canton dropdown
    // offering only Bern and the visitor could not get back out.
    //
    // `getFarmFacets` resolves to null rather than rejecting. The backend
    // serves /facets; null is the defensive path for when it is slow, down or
    // malformed, and simply falls through to fetching everything.
    getFarmFacets(locale),
  ]);
  timing.mark("facets");
  const initialParams = parseDirectoryParams(resolvedParams);
  const initialFacets = apiFacets ? facetsFromApi(apiFacets) : undefined;

  // Narrow the fetch ONLY when the counts come from somewhere that always sees
  // the whole directory. Without API facets this stays empty and the directory
  // fetches everything, which is slower but never wrong.
  const query = initialFacets ? toFarmsQuery(initialParams) : {};
  const isNarrowed = narrowsTheDirectory(query);

  const [farmsResult] = await Promise.allSettled([getFarmsSnapshot(query)]);
  timing.mark("snapshot");

  // Only what the list renders crosses to the browser. The full farms —
  // products included — stay on the server for anything that needs them.
  const allFarms = (
    farmsResult.status === "fulfilled" ? farmsResult.value.farms : []
  ).map(toDirectoryFarm);
  // And of those, only the first page of results (audit A5): serialising all
  // ~3,155 farms twice (HTML and RSC payload) made `/` a 1.1 MB document. The
  // counts stay exact, computed here over the whole list with the client's
  // own filter; the browser fetches the full list after hydration.
  const facets = initialFacets ?? facetsFromFarms(allFarms);
  const { farms, seed } = directorySeed({
    farms: allFarms,
    params: initialParams,
    facets,
    isNarrowed,
  });
  timing.mark("seed");
  timing.flush(`/${locale} ${allFarms.length} farms`);
  const loadError =
    farmsResult.status === "rejected"
      ? getErrorMessage(
          farmsResult.reason,
          "Unable to load the farm data right now.",
        )
      : farmsResult.value.complete
        ? null
        : translate(locale, "data_partial");

  const serviceStatus = serviceStatusFor(farmsResult);

  return (
    <FarmsPageShell
      month={zurichMonthIndex()}
      initialFarms={farms}
      initialFacets={facets}
      initialParams={initialParams}
      isNarrowed={isNarrowed}
      seed={seed}
      loadError={loadError}
      serviceStatus={serviceStatus}
    />
  );
}
