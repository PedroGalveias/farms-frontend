import QuickSearchExperience from "@/components/quick-search/QuickSearchExperience";
import {
  FarmsApiError,
  getFarmsSnapshot,
  getFarmTaxonomy,
} from "@/lib/farms-service";
import { toQuickSearchFarm } from "@/lib/directory";
import { DEFAULT_LOCALE, isLocale, translate } from "@/lib/i18n";
import { serviceStatusFor } from "@/lib/service-status";

function getErrorMessage(error: unknown, fallback: string) {
  if (error instanceof FarmsApiError) {
    return error.message;
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }

  return fallback;
}

export default async function QuickSearchPage({
  params,
}: {
  params: Promise<{ lang: string }>;
}) {
  const { lang } = await params;
  const locale = isLocale(lang) ? lang : DEFAULT_LOCALE;
  const [farmsResult, taxonomyResult] = await Promise.allSettled([
    getFarmsSnapshot(locale),
    getFarmTaxonomy(locale),
  ]);

  const farms = (
    farmsResult.status === "fulfilled" ? farmsResult.value.farms : []
  ).map(toQuickSearchFarm);
  const loadError =
    farmsResult.status === "rejected"
      ? getErrorMessage(
          farmsResult.reason,
          "Unable to load the farm directory right now.",
        )
      : farmsResult.value.complete
        ? null
        : translate(locale, "data_partial");

  const serviceStatus = serviceStatusFor(farmsResult);

  return (
    <QuickSearchExperience
      farms={farms}
      loadError={loadError}
      serviceStatus={serviceStatus}
      taxonomy={
        taxonomyResult.status === "fulfilled" ? taxonomyResult.value : null
      }
    />
  );
}
