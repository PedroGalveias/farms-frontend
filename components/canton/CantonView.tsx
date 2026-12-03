import { translate } from "@/lib/i18n";
import { localizeHref, type Locale } from "@/lib/i18n-core";
import Link from "next/link";
import { ArrowRight, ChevronRight, MapPin, Search } from "lucide-react";
import FarmLinkCard from "@/components/directory/FarmLinkCard";
import { categoryLabel } from "@/lib/categories";
import type { Farm } from "@/types/farm";

export interface CantonSibling {
  code: string;
  name: string;
  count: number;
}

interface CantonViewProps {
  code: string;
  name: string;
  regionKey: string;
  /** The farms to render as cards (already capped by the page). */
  farms: Farm[];
  /** Total farms in the canton (may exceed the rendered `farms`). */
  totalCount: number;
  topCategories: string[];
  siblings: CantonSibling[];
  /**
   * False when the farm read failed or was partial: the count then proves
   * nothing, so the view says the list may be incomplete instead of "none".
   */
  complete?: boolean;
}

export default function CantonView({
  code,
  name,
  regionKey,
  farms,
  totalCount,
  topCategories,
  siblings,
  complete = true,
  locale,
}: CantonViewProps & { locale: Locale }) {
  const t = (key: string, vars?: Record<string, string | number>) =>
    translate(locale, key, vars);

  const summaryKey =
    totalCount === 0
      ? "canton_summary_zero"
      : totalCount === 1
        ? "canton_summary_one"
        : "canton_summary";

  return (
    <main className="mx-auto max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
      <Breadcrumb
        trail={[
          { href: "/", label: t("breadcrumb_home") },
          { href: "/canton", label: t("canton_breadcrumb") },
        ]}
        current={name}
        locale={locale}
      />

      <header className="rise-in mt-6">
        <Link
          className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.14em] text-pine transition hover:text-ink"
          href={localizeHref(`/region/${regionKey}`, locale)}
        >
          {t(regionKey)}
        </Link>
        <h1 className="mt-3 text-title font-black leading-[0.95] tracking-[-0.04em] text-ink">
          {t("canton_title", { canton: name })}
        </h1>
        <p className="mt-3 text-lg leading-7 text-ink/60">
          {complete
            ? t(summaryKey, { n: totalCount, canton: name })
            : t("data_partial")}
        </p>

        <div className="mt-7 flex flex-wrap gap-3">
          <Link
            className="inline-flex items-center gap-2 rounded-chip bg-ink px-6 py-3.5 text-sm font-bold text-cloud shadow-elev-3 transition-all duration-300 hover:-translate-y-0.5 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ink/30 focus-visible:ring-offset-2"
            href={localizeHref(`/?canton=${code.toUpperCase()}`, locale)}
          >
            <MapPin className="h-4 w-4" />
            {t("canton_openDirectory")}
          </Link>
          <Link
            className="glass glass-interactive inline-flex items-center gap-2 rounded-chip px-6 py-3.5 text-sm font-semibold text-ink/75 transition hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/20"
            href={localizeHref("/quick-search", locale)}
          >
            <Search className="h-4 w-4" />
            {t("cta_startQuickSearch")}
          </Link>
        </div>

        {topCategories.length > 0 ? (
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold uppercase tracking-[0.12em] text-ink/50">
              {t("canton_popular")}
            </span>
            {topCategories.map((category) => (
              <Link
                className="glass-chip rounded-chip px-3 py-1.5 text-[13px] font-semibold text-ink/70 transition hover:text-ink"
                href={localizeHref(
                  `/?canton=${code.toUpperCase()}&cat=${encodeURIComponent(category)}`,
                  locale,
                )}
                key={category}
              >
                {categoryLabel(category, locale)}
              </Link>
            ))}
          </div>
        ) : null}
      </header>

      {farms.length > 0 ? (
        <>
          <section
            className="rise-in mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3"
            style={{ ["--rise-delay" as string]: "120ms" }}
          >
            {farms.map((farm) => (
              <FarmLinkCard farm={farm} key={farm.id} locale={locale} />
            ))}
          </section>
          {totalCount > farms.length ? (
            <div className="mt-8 flex justify-center">
              <Link
                className="group inline-flex items-center gap-2 rounded-chip bg-ink px-7 py-3.5 text-sm font-bold text-cloud transition-all duration-300 hover:-translate-y-0.5 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ink/30 focus-visible:ring-offset-2"
                href={localizeHref(`/?canton=${code.toUpperCase()}`, locale)}
              >
                {t("canton_seeAll", { n: totalCount })}
                <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1" />
              </Link>
            </div>
          ) : null}
        </>
      ) : (
        <section className="glass mt-10 rounded-panel p-10 text-center">
          <p className="text-base leading-7 text-ink/60">
            {complete
              ? t("canton_summary_zero", { canton: name })
              : t("data_partial")}
          </p>
          <Link
            className="mt-6 inline-flex items-center gap-2 rounded-chip bg-ink px-6 py-3.5 text-sm font-bold text-cloud transition hover:-translate-y-0.5 active:scale-[0.98]"
            href={localizeHref("/", locale)}
          >
            {t("canton_empty_cta")}
            <ArrowRight className="h-4 w-4" />
          </Link>
        </section>
      )}

      {siblings.length > 0 ? (
        <section className="mt-16">
          <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-ink/60">
            {t("canton_otherInRegion", { region: t(regionKey) })}
          </h2>
          <div className="mt-4 flex flex-wrap gap-2.5">
            {siblings.map((sibling) => (
              <Link
                className="glass glass-interactive inline-flex items-center gap-2 rounded-chip px-4 py-2.5 text-sm font-semibold text-ink/75 transition hover:text-ink"
                href={localizeHref(`/canton/${sibling.code}`, locale)}
                key={sibling.code}
              >
                {sibling.name}
                <span className="text-ink/45">{sibling.count}</span>
              </Link>
            ))}
          </div>
          <Link
            className="group mt-6 inline-flex items-center gap-1.5 text-[13px] font-bold text-pine transition hover:text-ink"
            href={localizeHref("/canton", locale)}
          >
            {t("canton_allCantons")}
            <ChevronRight className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-x-0.5" />
          </Link>
        </section>
      ) : null}
    </main>
  );
}

function Breadcrumb({
  trail,
  current,
  locale,
}: {
  trail: { href: string; label: string }[];
  current: string;
  locale: Locale;
}) {
  return (
    <nav
      aria-label={translate(locale, "a11y_breadcrumb")}
      className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-ink/50"
    >
      {trail.map((crumb) => (
        <span className="flex items-center gap-1.5" key={crumb.href}>
          <Link
            className="transition hover:text-ink"
            href={localizeHref(crumb.href, locale)}
          >
            {crumb.label}
          </Link>
          <ChevronRight className="h-3.5 w-3.5 text-ink/30" />
        </span>
      ))}
      <span className="text-ink/80">{current}</span>
    </nav>
  );
}
