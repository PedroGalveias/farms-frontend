import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import PersonalizationProvider from "@/components/personalization/PersonalizationProvider";
import FarmsPageShell from "@/components/FarmsPageShell";
import {
  DEFAULT_DIRECTORY_PARAMS,
  type DirectoryParams,
} from "@/lib/directory-params";
import type { DirectoryFacets } from "@/lib/directory-facets";
import { translate } from "@/lib/i18n";
import type { Farm } from "@/types/farm";

const tr = (key: string) => translate("en", key);

// Stable identities: a fresh router/openAuth per render would change
// DirectoryResults' callback props and defeat the memo under test.
const router = vi.hoisted(() => ({
  push: () => {},
  replace: () => {},
  back: () => {},
  forward: () => {},
  refresh: () => {},
  prefetch: () => {},
}));
const auth = vi.hoisted(() => ({ user: null, openAuth: () => {} }));
const directoryResultsRenders = vi.hoisted(() => ({ count: 0 }));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => auth,
}));

// Render-count spy around the real memo boundary: the wrapper is memoized with
// the same shallow prop comparison, so it renders exactly when the real
// DirectoryResults would.
vi.mock("@/components/home/DirectoryResults", async (importOriginal) => {
  const { createElement, memo } = await import("react");
  const actual =
    await importOriginal<typeof import("@/components/home/DirectoryResults")>();
  const Real = actual.default;
  const Spy = memo(function DirectoryResultsSpy(
    props: Parameters<typeof Real>[0],
  ) {
    directoryResultsRenders.count += 1;
    return createElement(Real, props);
  });
  return { default: Spy };
});

// Unrelated page chrome stays out of this test.
vi.mock("@/components/home/HomeHero", () => ({ default: () => null }));
vi.mock("@/components/home/BentoOverview", () => ({ default: () => null }));
vi.mock("@/components/home/EditorialTicker", () => ({ default: () => null }));
vi.mock("@/components/home/GreenSlabCta", () => ({ default: () => null }));
vi.mock("@/components/home/CantonRail", () => ({ default: () => null }));
vi.mock("@/components/DirectoryToolbar", () => ({ default: () => null }));
vi.mock("@/components/SiteFooter", () => ({ default: () => null }));
vi.mock("@/components/CreateFarmDialog", () => ({ default: () => null }));
vi.mock("@/components/FarmQuickActions", () => ({ default: () => null }));
vi.mock("@/components/personalization/RecentlyViewedStrip", () => ({
  default: () => null,
}));
vi.mock("@/components/motion/PullToRefresh", () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/quick-search/FarmDetailSheet", () => ({
  default: ({ farm, onClose }: { farm: Farm; onClose: () => void }) => (
    <div data-testid="detail-sheet">
      {farm.name}
      <button onClick={onClose} type="button">
        close-sheet
      </button>
    </div>
  ),
}));

const FARMS: Farm[] = [
  {
    id: "bern",
    name: "Hof Sonnenmatt",
    address: "Dorfstrasse 12, 3011 Bern",
    canton: "BE",
    coordinates: "46.9480,7.4474",
    categories: ["Gemüse"],
    created_at: "2026-02-02T10:00:00Z",
    updated_at: null,
  },
];
const NO_FARMS: Farm[] = [];
const P_BE: DirectoryParams = {
  ...DEFAULT_DIRECTORY_PARAMS,
  selectedCanton: "BE",
};
const FACETS: DirectoryFacets = {
  cantons: ["BE", "ZH"],
  categories: ["Gemüse"],
  cantonCounts: { BE: 2, ZH: 3 },
  categoryCounts: { Gemüse: 5 },
  total: 5,
};

function renderShell(props: {
  initialFarms: Farm[];
  initialParams?: DirectoryParams;
  isNarrowed?: boolean;
  loadError: string | null;
}) {
  return render(
    <LanguageProvider>
      <PersonalizationProvider>
        <FarmsPageShell
          initialFacets={FACETS}
          serviceStatus="online"
          {...props}
        />
      </PersonalizationProvider>
    </LanguageProvider>,
  );
}

afterEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  directoryResultsRenders.count = 0;
});

describe("FarmsPageShell directory results", () => {
  it("(11) a complete narrowed empty payload says none-match, not add-first", async () => {
    window.history.replaceState(null, "", "/?canton=BE");
    renderShell({
      initialFarms: NO_FARMS,
      initialParams: P_BE,
      isNarrowed: true,
      loadError: null,
    });
    await act(async () => {});
    expect(screen.getByText(tr("empty_noneMatch"))).toBeInTheDocument();
    expect(screen.queryByText(tr("empty_noneAvailable"))).toBeNull();
    expect(screen.queryByText(tr("empty_addFirst"))).toBeNull();
  });

  it("(11) a failed load offers Retry and makes no definitive claim", async () => {
    window.history.replaceState(null, "", "/?canton=BE");
    renderShell({
      initialFarms: NO_FARMS,
      initialParams: P_BE,
      isNarrowed: true,
      loadError: "Backend unreachable",
    });
    await act(async () => {});
    expect(
      screen.getByRole("button", { name: tr("toolbar_refresh") }),
    ).toBeInTheDocument();
    expect(screen.queryByText(tr("empty_noneMatch"))).toBeNull();
    expect(screen.queryByText(tr("empty_noneAvailable"))).toBeNull();
    expect(screen.queryByText(tr("empty_addFirst"))).toBeNull();
  });

  it("(C11) opening and closing a farm does not re-render DirectoryResults", async () => {
    renderShell({ initialFarms: FARMS, loadError: null });
    // Let mount-time microtasks (hydration, stored location, most-wanted) settle.
    await act(async () => {});
    await act(async () => {});
    const baseline = directoryResultsRenders.count;
    expect(baseline).toBeGreaterThan(0);

    await userEvent.click(
      screen.getByRole("button", {
        name: `${tr("nearest_view")}: ${FARMS[0]!.name}`,
      }),
    );
    expect(await screen.findByTestId("detail-sheet")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "close-sheet" }));
    expect(screen.queryByTestId("detail-sheet")).toBeNull();

    expect(directoryResultsRenders.count).toBe(baseline);
  });
});
