import { describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import PersonalizationProvider from "@/components/personalization/PersonalizationProvider";
import DirectoryResults from "@/components/home/DirectoryResults";
import { translate } from "@/lib/i18n";
import type { Farm } from "@/types/farm";

const tr = (key: string) => translate("en", key);

const FARM: Farm = {
  id: "bern",
  name: "Hof Sonnenmatt",
  address: "Dorfstrasse 12, 3011 Bern",
  canton: "BE",
  coordinates: "46.9480,7.4474",
  categories: ["Gemüse"],
  created_at: "2026-02-02T10:00:00Z",
  updated_at: null,
};

type Props = ComponentProps<typeof DirectoryResults>;

function renderResults(overrides: Partial<Props> = {}) {
  const props: Props = {
    visibleFarms: [],
    totalFarmCount: 5,
    dataComplete: true,
    onRetry: vi.fn(),
    viewMode: "grid",
    visibleCount: 24,
    distanceByFarmId: new Map(),
    onOpenFarm: vi.fn(),
    onLongPressFarm: vi.fn(),
    onLoadMore: vi.fn(),
    onAddFarm: vi.fn(),
    onResetFilters: vi.fn(),
    ...overrides,
  };
  render(
    <LanguageProvider>
      <PersonalizationProvider>
        <DirectoryResults {...props} />
      </PersonalizationProvider>
    </LanguageProvider>,
  );
  return props;
}

describe("DirectoryResults", () => {
  it("(9) announces a busy update instead of the search placeholder", () => {
    const { container } = render(
      <LanguageProvider>
        <PersonalizationProvider>
          <DirectoryResults
            dataComplete
            distanceByFarmId={new Map()}
            isUpdating
            onAddFarm={vi.fn()}
            onLoadMore={vi.fn()}
            onLongPressFarm={vi.fn()}
            onOpenFarm={vi.fn()}
            onResetFilters={vi.fn()}
            onRetry={vi.fn()}
            totalFarmCount={5}
            viewMode="grid"
            visibleCount={24}
            visibleFarms={[FARM]}
          />
        </PersonalizationProvider>
      </LanguageProvider>,
    );
    const section = container.querySelector('section[aria-busy="true"]');
    expect(section).not.toBeNull();
    expect(
      within(section as HTMLElement).getByRole("status"),
    ).toHaveTextContent(tr("directory_updating"));
    expect(
      screen.queryByText(tr("toolbar_searchPlaceholder")),
    ).not.toBeInTheDocument();
  });

  it("(10a) complete + empty with farms elsewhere → none-match and Clear filters", async () => {
    const props = renderResults({ totalFarmCount: 5 });
    expect(screen.getByText(tr("empty_noneMatch"))).toBeInTheDocument();
    expect(screen.queryByText(tr("empty_noneAvailable"))).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: tr("empty_clearFilters") }),
    );
    expect(props.onResetFilters).toHaveBeenCalledOnce();
  });

  it("(10b) complete + total 0 → none-available and Add first farm", () => {
    renderResults({ totalFarmCount: 0 });
    expect(screen.getByText(tr("empty_noneAvailable"))).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: tr("empty_addFirst") }),
    ).toBeInTheDocument();
  });

  it("(10c) incomplete + empty → only a Retry button, no definitive claim", async () => {
    const props = renderResults({ dataComplete: false, totalFarmCount: 5 });
    expect(screen.queryByText(tr("empty_noneMatch"))).toBeNull();
    expect(screen.queryByText(tr("empty_noneAvailable"))).toBeNull();
    expect(
      screen.queryByRole("button", { name: tr("empty_clearFilters") }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: tr("empty_addFirst") }),
    ).toBeNull();
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveTextContent(tr("toolbar_refresh"));
    await userEvent.click(buttons[0]!);
    expect(props.onRetry).toHaveBeenCalledOnce();
  });

  it("(10d) incomplete + non-empty → the list renders its cards normally", () => {
    renderResults({ dataComplete: false, visibleFarms: [FARM] });
    expect(screen.getByText(FARM.name)).toBeInTheDocument();
    expect(screen.queryByText(tr("toolbar_refresh"))).toBeNull();
  });
});
