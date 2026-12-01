import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import CantonView, { type CantonSibling } from "@/components/canton/CantonView";
import RouteDataSkeleton from "@/components/RouteDataSkeleton";
import { getFarmFacets, getFarms, type FarmsQuery } from "@/lib/farms-service";
import { facetsFromApi } from "@/lib/directory-facets";
import { getCantonCounts } from "@/lib/directory";
import {
  DEFAULT_LOCALE,
  isLocale,
  translate,
  localeAlternates,
  type Locale,
} from "@/lib/i18n";
import {
  SWISS_CANTONS,
  getCantonName,
  getCantonsInRegion,
  getRegionKeyForCanton,
  getTopFarmCategories,
  isValidCantonCode,
} from "@/lib/farms";
import { serializeJsonLd } from "@/lib/share";
import { getSiteUrl } from "@/lib/site";
import type { Farm } from "@/types/farm";

// Pre-render every canton at build time; the list changes rarely.

export function generateStaticParams() {
  return SWISS_CANTONS.map((canton) => ({ code: canton.code.toLowerCase() }));
}

async function safeGetFarms(
  locale: Locale,
  query: FarmsQuery = {},
): Promise<Farm[]> {
  try {
    return await getFarms(locale, query);
  } catch {
    return [];
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ lang: string; code: string }>;
}): Promise<Metadata> {
  const { lang, code } = await params;
  if (!isValidCantonCode(code)) {
    return { title: "Canton not found" };
  }
  const locale = isLocale(lang) ? lang : DEFAULT_LOCALE;
  const name = getCantonName(code);
  const region = translate(locale, getRegionKeyForCanton(code));
  const title = translate(locale, "canton_title", { canton: name });
  const description = translate(locale, "canton_meta", {
    canton: name,
    region,
  });
  const canonical = `/canton/${code.toLowerCase()}`;
  return {
    title,
    description,
    alternates: localeAlternates(canonical),
    openGraph: { title, description, type: "website", url: canonical },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default function CantonPage({
  params,
}: {
  params: Promise<{ lang: string; code: string }>;
}) {
  return (
    <Suspense fallback={<RouteDataSkeleton />}>
      <CantonContent params={params} />
    </Suspense>
  );
}

async function CantonContent({
  params,
}: {
  params: Promise<{ lang: string; code: string }>;
}) {
  const { code, lang } = await params;
  const locale = isLocale(lang) ? lang : DEFAULT_LOCALE;
  if (!isValidCantonCode(code)) {
    notFound();
  }

  const upper = code.toUpperCase();
  const name = getCantonName(upper);
  const regionKey = getRegionKeyForCanton(upper);
  const facetsPromise = getFarmFacets(locale);
  const [apiFacets, cantonFarms] = await Promise.all([
    facetsPromise,
    safeGetFarms(locale, { canton: upper, sort: "name" }),
  ]);
  const fallbackFarms = apiFacets ? [] : await safeGetFarms(locale);

  const farms = cantonFarms
    .filter((farm) => farm.canton.toUpperCase() === upper)
    .sort((a, b) => a.name.localeCompare(b.name));
  const cantonCounts = apiFacets
    ? facetsFromApi(apiFacets).cantonCounts
    : getCantonCounts(fallbackFarms);

  // Cap the rendered cards: each is a backdrop-filter glass pane, and a big
  // canton has 1000+ farms — mounting them all exhausts iOS GPU memory (the
  // same failure the quick-search list hit). 48 crawlable links is plenty for
  // SEO; the "see all" CTA opens the full filtered list, and every farm URL is
  // already in the sitemap for direct indexing.
  const CARD_LIMIT = 48;
  const shownFarms = farms.slice(0, CARD_LIMIT);

  const topCategories = getTopFarmCategories(farms, 6);

  // Sibling cantons in the same region that actually have farms, with counts.
  const siblings: CantonSibling[] = getCantonsInRegion(regionKey)
    .filter((c) => c !== upper)
    .map((c) => ({
      code: c.toLowerCase(),
      name: getCantonName(c),
      count: cantonCounts[c] ?? 0,
    }))
    .filter((sibling) => sibling.count > 0);

  const siteUrl = getSiteUrl();
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: `Farms in ${name}`,
    url: `${siteUrl}/canton/${code.toLowerCase()}`,
    isPartOf: { "@type": "WebSite", url: siteUrl },
    breadcrumb: {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: siteUrl },
        {
          "@type": "ListItem",
          position: 2,
          name: "Cantons",
          item: `${siteUrl}/canton`,
        },
        { "@type": "ListItem", position: 3, name },
      ],
    },
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: farms.length,
      itemListElement: farms.slice(0, 50).map((farm, index) => ({
        "@type": "ListItem",
        position: index + 1,
        url: `${siteUrl}/farm/${encodeURIComponent(farm.id)}`,
        name: farm.name,
      })),
    },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />
      <CantonView
        locale={locale}
        code={code.toLowerCase()}
        farms={shownFarms}
        name={name}
        regionKey={regionKey}
        siblings={siblings}
        topCategories={topCategories}
        totalCount={farms.length}
      />
    </>
  );
}
