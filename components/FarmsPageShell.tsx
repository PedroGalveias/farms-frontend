"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import dynamic from "next/dynamic";
import { AlertTriangle } from "lucide-react";
import DirectoryToolbar from "@/components/DirectoryToolbar";
import SiteFooter from "@/components/SiteFooter";
import PullToRefresh from "@/components/motion/PullToRefresh";
import BentoOverview from "@/components/home/BentoOverview";
import CantonRail from "@/components/home/CantonRail";
import DirectoryResults from "@/components/home/DirectoryResults";
import EditorialTicker from "@/components/home/EditorialTicker";
import GreenSlabCta from "@/components/home/GreenSlabCta";
import HomeHero from "@/components/home/HomeHero";
import { useFarmDirectory } from "@/components/home/useFarmDirectory";
import { useAuth } from "@/components/auth/AuthProvider";
import { useT } from "@/components/i18n/LanguageProvider";
import { usePersonalizationActions } from "@/components/personalization/PersonalizationProvider";
import RecentlyViewedStrip from "@/components/personalization/RecentlyViewedStrip";
import { FARM_CACHE_STORAGE_KEY } from "@/lib/offline-farms";
import type { DirectoryFacets } from "@/lib/directory-facets";
import { runViewTransition } from "@/lib/view-transitions";
import type { DirectoryParams } from "@/lib/directory-params";
import type { DirectorySeed } from "@/lib/directory-view";
import type { Farm, ServiceStatus } from "@/types/farm";

interface FarmsPageShellProps {
  month?: number;
  initialFarms: Farm[];
  /**
   * Filters parsed from the request's query string on the server, so the very
   * first render is already the filtered view. Optional so existing callers and
   * tests keep working — the hook falls back to the unfiltered defaults.
   */
  initialParams?: DirectoryParams;
  /**
   * Filter options and counts for the whole directory, from `GET /facets`.
   * Absent (backend too old, or the call failed), the hook derives them from
   * `initialFarms` exactly as before.
   */
  initialFacets?: DirectoryFacets;
  /**
   * Whether `initialFarms` is a server-FILTERED subset rather than the whole
   * directory. Only the server knows this — after `toDirectoryFarm` the list
   * looks the same either way.
   */
  isNarrowed?: boolean;
  /**
   * Set when `initialFarms` is only the first page of results (plus the
   * hero's newest farms); the full directory is then fetched after hydration.
   */
  seed?: DirectorySeed;
  loadError: string | null;
  serviceStatus: ServiceStatus;
}

const DESKTOP_QUERY = "(min-width: 1280px)";
// Overlays that start closed load on first open rather than with the page:
// together they were a large share of the home route's own JavaScript.
const CreateFarmDialog = dynamic(
  () => import("@/components/CreateFarmDialog"),
  { ssr: false },
);
const loadFarmDetailSheet = () =>
  import("@/components/quick-search/FarmDetailSheet");
const FarmDetailSheet = dynamic(loadFarmDetailSheet, { ssr: false });
const FarmQuickActions = dynamic(
  () => import("@/components/FarmQuickActions"),
  { ssr: false },
);

function subscribeToDesktopQuery(callback: () => void) {
  const query = window.matchMedia(DESKTOP_QUERY);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

export default function FarmsPageShell({
  month,
  initialFarms,
  initialParams,
  initialFacets,
  isNarrowed = false,
  seed,
  loadError: serverLoadError,
  serviceStatus,
}: FarmsPageShellProps) {
  const t = useT();
  const { recordView } = usePersonalizationActions();
  const { user, openAuth } = useAuth();
  const directory = useFarmDirectory(
    initialFarms,
    initialParams,
    initialFacets,
    isNarrowed,
    seed,
  );
  // The server's verdict on the first page, then the full list's.
  const loadError =
    serverLoadError ??
    (directory.fullListFailed
      ? t("error_heading")
      : directory.fullListComplete
        ? null
        : t("data_partial"));

  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  // Mounted from the first open on, so closing keeps its typed values and the
  // idempotency key of an unconfirmed submission (as it did when eager).
  const [createDialogMounted, setCreateDialogMounted] = useState(false);
  if (isCreateDialogOpen && !createDialogMounted) {
    setCreateDialogMounted(true);
  }

  // The detail sheet opens inside a View Transition that morphs the card into
  // it; a chunk still loading at that moment would leave nothing to morph to.
  // Fetch it once the page is idle so the first open is as instant as before.
  useEffect(() => {
    const preload = () => void loadFarmDetailSheet().catch(() => undefined);
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(preload, { timeout: 4000 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(preload, 2000);
    return () => window.clearTimeout(timer);
  }, []);
  const [activeFarm, setActiveFarm] = useState<Farm | null>(null);
  // Read by openFarm so opening/closing a farm keeps its identity stable and
  // the memoized DirectoryResults does not re-render.
  const activeFarmRef = useRef<Farm | null>(null);
  useEffect(() => {
    activeFarmRef.current = activeFarm;
  }, [activeFarm]);
  // Farm whose long-press quick-actions sheet is open (touch).
  const [quickActionsFarm, setQuickActionsFarm] = useState<Farm | null>(null);

  // On wide screens the detail opens as a non-modal docked side panel
  // (master–detail) so the list stays put; below xl it's the modal sheet.
  // useSyncExternalStore (not an effect + state): the old effect left a
  // window right after hydration where isDesktop was still false, so a fast
  // first click on a desktop opened the MOBILE modal instead of the dock.
  const isDesktop = useSyncExternalStore(
    subscribeToDesktopQuery,
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => false,
  );

  useEffect(() => {
    // Retire the old write-only directory snapshot; saved farms use their own key.
    try {
      window.localStorage.removeItem(FARM_CACHE_STORAGE_KEY);
    } catch {
      /* unavailable */
    }
  }, []);

  // Adding a farm requires an account: open the create dialog when signed in,
  // otherwise prompt login with a contextual notice.
  const requestAddFarm = useCallback(() => {
    if (user) {
      setIsCreateDialogOpen(true);
    } else {
      openAuth("login", "auth_login_required");
    }
  }, [user, openAuth]);

  // Opening a farm (sheet) also records it in the recently-viewed history. When
  // a source card is given, the open runs inside a View Transition so the card
  // morphs into the sheet.
  const openFarm = useCallback(
    (farm: Farm, sourceEl?: HTMLElement | null) => {
      recordView(farm.id);
      // The desktop DOCK never opens inside a View Transition: while a VT runs,
      // the live DOM hides behind the old/new snapshots for its full duration,
      // which read as the panel mounting fully transparent and only "rendering"
      // half a second later. The dock has its own qs-dock-in slide; the morph
      // is for the mobile modal sheet.
      if (isDesktop) {
        setActiveFarm(farm);
        return;
      }
      // Only morph from the card on the FIRST open — the detail sheet keeps
      // `qs-farm` while mounted, so morphing again while it's open (switching
      // farms, e.g. from the docked panel) would duplicate the name and abort.
      runViewTransition(
        () => setActiveFarm(farm),
        activeFarmRef.current ? null : sourceEl,
      );
    },
    [recordView, isDesktop],
  );

  const handleFarmCreated = () => {
    setIsCreateDialogOpen(false);
    directory.refreshDirectory();
  };

  // The SideRail "Add a farm" CTA links here as /#add — open the dialog when
  // that hash is present (also works when navigating in from another page).
  useEffect(() => {
    const openOnHash = () => {
      if (window.location.hash === "#add") {
        history.replaceState(
          null,
          "",
          window.location.pathname + window.location.search,
        );
        requestAddFarm();
      }
    };
    openOnHash();
    window.addEventListener("hashchange", openOnHash);
    return () => window.removeEventListener("hashchange", openOnHash);
    // requestAddFarm reads the latest user via closure on each invocation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  return (
    <PullToRefresh
      isRefreshing={directory.isRefreshing}
      onRefresh={directory.refreshDirectory}
    >
      <div className="relative overflow-clip">
        {/* The docked farm panel floats on its own layer above the page (no
            padding squeeze — reflowing the grid while it opens looked broken;
            the list keeps its shape and the panel slides over it). */}
        <main className="mx-auto max-w-6xl px-5 pt-6 sm:px-8 lg:pt-0">
          {/* ---------- Editorial hero ---------- */}
          <section className="relative pt-10 sm:pt-14">
            <HomeHero
              month={month}
              cantonCount={directory.cantonOptions.length}
              farmCount={directory.directoryFarmCount}
              farms={directory.farms}
              onAddFarm={requestAddFarm}
              onOpenFarm={openFarm}
              serviceStatus={serviceStatus}
            />

            {/* ---------- Bento overview (informational — no duplicate CTAs) ---------- */}
            <BentoOverview
              farms={directory.farms}
              mostWanted={directory.mostWanted}
              onOpenFarm={openFarm}
              onSelectCategory={(category) => {
                // A most-wanted chip filters the directory and jumps to it.
                directory.toggleCategory(category);
                document
                  .getElementById("directory")
                  ?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
            />
          </section>

          {/* ---------- Editorial ticker ---------- */}
          <EditorialTicker />

          {/* ---------- Recently viewed ---------- */}
          <RecentlyViewedStrip farms={directory.farms} />

          {/* ---------- Directory ---------- */}
          <div className="mt-16 scroll-mt-28" id="directory">
            <DirectoryToolbar
              activeFiltersCount={directory.activeFiltersCount}
              farms={directory.farms}
              cantonCounts={directory.cantonCounts}
              cantonRegions={directory.cantonRegions}
              categoryCounts={directory.categoryCounts}
              categoryMatchMode={directory.categoryMatchMode}
              categoryOptions={directory.orderedCategoryOptions}
              isLocating={directory.isLocating}
              isRefreshing={directory.isRefreshing}
              locationActive={directory.originCoords !== null}
              locationError={directory.locationError}
              onCategoryMatchModeChange={directory.setCategoryMatchMode}
              onClearCanton={() => directory.setSelectedCanton("all")}
              onClearLocation={directory.clearLocation}
              onClearSearchTerm={() => directory.setSearchTerm("")}
              onCreateFarm={requestAddFarm}
              onRadiusChange={directory.setRadiusKm}
              onRefresh={directory.refreshDirectory}
              onReset={directory.resetFilters}
              onSearchTermChange={directory.setSearchTerm}
              onSelectedCantonChange={directory.setSelectedCanton}
              onSortOptionChange={directory.setSortOption}
              onToggleCategory={directory.toggleCategory}
              onUseLocation={directory.locateMe}
              onViewModeChange={directory.setViewMode}
              radiusKm={directory.activeRadiusKm}
              searchTerm={directory.searchTerm}
              selectedCanton={directory.selectedCanton}
              selectedCategories={directory.selectedCategories}
              sortOption={directory.effectiveSort}
              viewMode={directory.viewMode}
            />
          </div>

          {/* Canton browsing lives with the search tools, not buried at the
              bottom of the page — chips filter the directory in place. Kept
              OUTSIDE the #directory wrapper: the toolbar is sticky within it,
              and a sibling below would give the sticky room to travel and sit
              exactly on top of the rail. */}
          <CantonRail
            cantonCounts={directory.allCantonCounts}
            onSelectCanton={directory.setSelectedCanton}
            selectedCanton={directory.selectedCanton}
          />

          {loadError ? (
            <section
              className="mt-6 rounded-card border border-amber-300/60 bg-amber-50 p-5"
              role="status"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                <div>
                  <h2 className="text-base font-bold text-amber-900">
                    {t("error_heading")}
                  </h2>
                  <p className="mt-1.5 text-sm leading-6 text-amber-800/80">
                    {loadError}
                  </p>
                </div>
              </div>
            </section>
          ) : null}

          <DirectoryResults
            isUpdating={directory.isUpdating}
            isLoadingAll={directory.isLoadingAll}
            resultCount={directory.resultCount}
            dataComplete={loadError === null}
            onRetry={directory.refreshDirectory}
            distanceByFarmId={directory.distanceByFarmId}
            onAddFarm={requestAddFarm}
            onLoadMore={directory.loadMore}
            onLongPressFarm={setQuickActionsFarm}
            onOpenFarm={openFarm}
            onResetFilters={directory.resetFilters}
            totalFarmCount={directory.directoryFarmCount}
            viewMode={directory.viewMode}
            visibleCount={directory.visibleCount}
            visibleFarms={directory.visibleFarms}
          />
        </main>

        {/* ---------- Full-bleed green slab ---------- */}
        <GreenSlabCta />

        <SiteFooter />

        {/* One boundary per overlay: a chunk loading for one must never
            hide another that is already open. */}
        <Suspense fallback={null}>
          {createDialogMounted ? (
            <CreateFarmDialog
              onClose={() => setIsCreateDialogOpen(false)}
              onSuccess={handleFarmCreated}
              open={isCreateDialogOpen}
            />
          ) : null}
        </Suspense>

        <Suspense fallback={null}>
          {activeFarm ? (
            <FarmDetailSheet
              farm={activeFarm}
              onClose={() => setActiveFarm(null)}
              selectedProducts={[]}
              variant={isDesktop ? "dock" : "modal"}
            />
          ) : null}
        </Suspense>

        <Suspense fallback={null}>
          {quickActionsFarm ? (
            <FarmQuickActions
              farm={quickActionsFarm}
              onClose={() => setQuickActionsFarm(null)}
              onOpenDetails={(farm) => openFarm(farm)}
            />
          ) : null}
        </Suspense>
      </div>
    </PullToRefresh>
  );
}
