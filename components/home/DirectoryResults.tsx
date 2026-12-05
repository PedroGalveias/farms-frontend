"use client";

import { memo, useState } from "react";
import dynamic from "next/dynamic";
import { Loader2, MapPin, Plus } from "lucide-react";
import FarmCard from "@/components/FarmCard";
import MapPlaceholder from "@/components/MapPlaceholder";
import Reveal from "@/components/motion/Reveal";
import { useT } from "@/components/i18n/LanguageProvider";
import { PAGE_SIZE } from "@/components/home/useFarmDirectory";
import type { DirectoryViewMode, Farm } from "@/types/farm";

// Leaflet reads browser globals and is only needed after the map toggle opens,
// so keep it out of the initial bundle and server render.
const FarmsMap = dynamic(() => import("@/components/FarmsMap"), {
  ssr: false,
  loading: () => <MapPlaceholder />,
});

interface DirectoryResultsProps {
  isUpdating?: boolean;
  /** Only the first page is here; the full directory is still loading. */
  isLoadingAll?: boolean;
  visibleFarms: Farm[];
  /** How many farms match; defaults to `visibleFarms.length`. */
  resultCount?: number;
  totalFarmCount: number;
  /** False when the directory fetch failed or is partial: an empty list then proves nothing. */
  dataComplete: boolean;
  onRetry: () => void;
  viewMode: DirectoryViewMode;
  visibleCount: number;
  distanceByFarmId: Map<string, number | null>;
  onOpenFarm: (farm: Farm, sourceEl?: HTMLElement | null) => void;
  onLongPressFarm: (farm: Farm) => void;
  onLoadMore: () => void;
  onAddFarm: () => void;
  onResetFilters: () => void;
}

function DirectoryResults({
  isUpdating = false,
  isLoadingAll = false,
  visibleFarms,
  resultCount = visibleFarms.length,
  totalFarmCount,
  dataComplete,
  onRetry,
  viewMode,
  visibleCount,
  distanceByFarmId,
  onOpenFarm,
  onLongPressFarm,
  onLoadMore,
  onAddFarm,
  onResetFilters,
}: DirectoryResultsProps) {
  const t = useT();
  // Only the first page of the list the visitor landed on gets an entrance.
  // A filter change or "Load more" swaps the list under a mounted component;
  // re-animating cards then read as lag (each one faded in over 0.9 s after
  // the click). Keying on the list itself, not just the ids, also covers
  // clearing a filter: the original cards remount, but the list is new.
  const [initialList] = useState(visibleFarms);
  const [initialIds] = useState(
    () => new Set(visibleFarms.slice(0, visibleCount).map((farm) => farm.id)),
  );
  const entrancesLive = visibleFarms === initialList;

  if (isUpdating)
    return (
      <section
        className="mt-8 animate-pulse rounded-panel bg-tone p-12"
        aria-busy="true"
      >
        <p
          role="status"
          className={
            isLoadingAll
              ? "text-center text-sm font-semibold text-ink/60"
              : "sr-only"
          }
        >
          {t(isLoadingAll ? "directory_loadingAll" : "directory_updating")}
        </p>
      </section>
    );

  if (visibleFarms.length === 0 && !dataComplete) {
    // A failed or incomplete fetch cannot prove there are no (matching) farms,
    // so offer a retry only — never "none available"/"none match".
    return (
      <section className="mt-8 rounded-panel border border-dashed border-line bg-tone/40 px-6 py-16 text-center">
        <div className="mx-auto max-w-xl">
          <div className="mx-auto grid h-16 w-16 place-items-center rounded-field bg-pine/10 text-pine">
            <MapPin className="h-7 w-7" />
          </div>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <button
              className="rounded-chip border border-line bg-cloud px-6 py-3.5 text-sm font-semibold text-ink/75 transition hover:border-ink/25 hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/20"
              onClick={onRetry}
              type="button"
            >
              {t("toolbar_refresh")}
            </button>
          </div>
        </div>
      </section>
    );
  }

  if (visibleFarms.length === 0) {
    return (
      <section className="mt-8 rounded-panel border border-dashed border-line bg-tone/40 px-6 py-16 text-center">
        <div className="mx-auto max-w-xl">
          <div className="mx-auto grid h-16 w-16 place-items-center rounded-field bg-pine/10 text-pine">
            <MapPin className="h-7 w-7" />
          </div>
          <h2 className="mt-6 text-3xl font-bold tracking-[-0.035em] text-ink">
            {totalFarmCount === 0
              ? t("empty_noneAvailable")
              : t("empty_noneMatch")}
          </h2>
          <p className="mt-3 text-[15px] leading-7 text-ink/60">
            {totalFarmCount === 0
              ? t("empty_noneAvailableSub")
              : t("empty_noneMatchSub")}
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            {totalFarmCount === 0 ? (
              <button
                className="inline-flex items-center gap-2 rounded-chip bg-ink px-6 py-3.5 text-sm font-bold text-cloud transition-all duration-300 hover:-translate-y-0.5 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ink/30 focus-visible:ring-offset-2"
                onClick={onAddFarm}
                type="button"
              >
                <Plus className="h-4 w-4" />
                {t("empty_addFirst")}
              </button>
            ) : (
              <button
                className="rounded-chip border border-line bg-cloud px-6 py-3.5 text-sm font-semibold text-ink/75 transition hover:border-ink/25 hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/20"
                onClick={onResetFilters}
                type="button"
              >
                {t("empty_clearFilters")}
              </button>
            )}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="mt-8">
      {/* The toolbar stays available while browsing; this informational count
          deliberately remains in the document flow so it never covers cards. */}
      <div className="-mx-2 flex flex-wrap items-baseline justify-between gap-3 rounded-field bg-paper px-2 py-2">
        <h2 className="text-3xl font-bold tracking-[-0.035em] text-ink">
          {t("results_farms", { n: resultCount })}
        </h2>
        <p className="text-sm text-ink/60">
          {viewMode !== "map" && visibleCount < resultCount
            ? t("results_showing", {
                shown: Math.min(visibleCount, visibleFarms.length),
                total: resultCount,
              })
            : t("results_updateAsYouType")}
        </p>
      </div>

      {viewMode === "map" ? (
        <div className="mt-6">
          <FarmsMap farms={visibleFarms} onOpenFarm={onOpenFarm} />
          <p className="sr-only">{t("map_listHint")}</p>
        </div>
      ) : (
        <>
          <div
            className={
              viewMode === "grid"
                ? "mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
                : "mt-6 flex flex-col gap-3"
            }
          >
            {visibleFarms.slice(0, visibleCount).map((farm, index) => (
              <Reveal
                delay={Math.min(index % PAGE_SIZE, 6) * 60}
                disabled={!entrancesLive || !initialIds.has(farm.id)}
                key={farm.id}
                style={{
                  height: viewMode === "grid" ? "100%" : undefined,
                }}
              >
                <FarmCard
                  distanceKm={distanceByFarmId.get(farm.id) ?? null}
                  farm={farm}
                  // Hero row only (design §1): the first ≤3 grid cards carry a
                  // live backdrop-filter. A fixed index slice — never a function
                  // of scroll/load-more — so the live-blur budget (≤6, and 0 on
                  // touch) is computed once and can't grow with the list.
                  live={viewMode === "grid" && index < 3}
                  onLongPress={onLongPressFarm}
                  onOpen={onOpenFarm}
                  variant={viewMode}
                />
              </Reveal>
            ))}
          </div>

          {visibleCount < resultCount ? (
            <div className="mt-10 flex justify-center">
              <button
                className="inline-flex items-center gap-2 rounded-chip border border-line bg-cloud px-7 py-3.5 text-sm font-semibold text-ink/75 transition-all duration-300 hover:-translate-y-0.5 hover:border-ink/25 hover:text-ink active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ink/20"
                onClick={onLoadMore}
                type="button"
              >
                {t("results_loadMore")}
                <span className="text-ink/60">
                  {t("results_left", {
                    n: resultCount - visibleCount,
                  })}
                </span>
              </button>
            </div>
          ) : isLoadingAll && visibleCount > visibleFarms.length ? (
            // "Load more" ran past the first page before the full list landed.
            <div className="mt-10 flex justify-center" aria-busy="true">
              <span
                className="inline-flex items-center gap-2 rounded-chip border border-line bg-cloud px-7 py-3.5 text-sm font-semibold text-ink/60"
                role="status"
              >
                <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
                {t("directory_loadingAll")}
              </span>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

export default memo(DirectoryResults);
