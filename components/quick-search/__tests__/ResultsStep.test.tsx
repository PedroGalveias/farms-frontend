import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import PersonalizationProvider from "@/components/personalization/PersonalizationProvider";
import ResultsStep from "@/components/quick-search/ResultsStep";
import type { QuickSearchResult } from "@/lib/quick-search";

type Props = Parameters<typeof ResultsStep>[0];

const observers = new Map<Element, () => void>();
// Fire only the observer watching the list's load-more sentinel (the rows'
// CountUp animations observe their own nodes).
const intersect = (target: Element) => observers.get(target)?.();
class CapturingObserver {
  constructor(private callback: IntersectionObserverCallback) {}
  observe(target: Element) {
    observers.set(target, () =>
      this.callback(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      ),
    );
  }
  disconnect() {}
  unobserve() {}
  takeRecords() {
    return [];
  }
}

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", CapturingObserver);
});
afterEach(() => {
  vi.unstubAllGlobals();
  observers.clear();
});

function result(id: string, distanceKm: number | null): QuickSearchResult {
  return {
    distanceKm,
    locationScore: 0,
    matchedProducts: [],
    farm: {
      id,
      name: `Farm ${id}`,
      address: `Road ${id}`,
      canton: "BE",
      coordinates: "",
      categories: ["Früchte", "Gemüse", "Eier", "Honig", "Fleisch", "Brot"],
      created_at: "2026-01-01T00:00:00Z",
    },
  };
}

function renderStep(overrides: Partial<Props> = {}) {
  const props: Props = {
    location: { coordinates: { latitude: 46.9, longitude: 7.4 }, label: "" },
    matchMode: "all",
    onEditProducts: vi.fn(),
    onMatchModeChange: vi.fn(),
    onOpenFarm: vi.fn(),
    results: [result("a", 0.4), result("b", 3.2), result("c", 42)],
    revealKey: 1,
    selectedProducts: ["Gemüse"],
    ...overrides,
  };
  render(
    <LanguageProvider>
      <PersonalizationProvider>
        <ResultsStep {...props} />
      </PersonalizationProvider>
    </LanguageProvider>,
  );
  return props;
}

describe("ResultsStep", () => {
  it("lists results nearest-first with distances and a map link", async () => {
    const user = userEvent.setup();
    const props = renderStep();

    expect(
      screen.getByRole("heading", { name: "3 farms found" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Nearest first. Tap a farm for details."),
    ).toBeInTheDocument();
    expect(screen.getByText("Less than 1 km away")).toBeInTheDocument();
    expect(screen.getAllByText("+2 more")).toHaveLength(3);
    expect(
      screen.getByRole("link", { name: "See these on the map" }),
    ).toHaveAttribute("href", "/?view=map&cat=Gem%C3%BCse");

    const row = screen.getByRole("heading", { name: "Farm b" });
    await user.click(row);
    expect(props.onOpenFarm).toHaveBeenCalledWith(
      expect.objectContaining({ id: "b" }),
      expect.any(HTMLElement),
    );
  });

  it("describes typed-place and whole-country sorting, and one result", () => {
    renderStep({
      location: { coordinates: null, label: "Aarau" },
      results: [result("a", null)],
    });
    expect(screen.getByText(/Best matches for “Aarau”/)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "1 farm found" }),
    ).toBeInTheDocument();
  });

  it("falls back to all-Switzerland copy without a location", () => {
    renderStep({ location: { coordinates: null, label: "" } });
    expect(
      screen.getByText("From all of Switzerland. Tap a farm for details."),
    ).toBeInTheDocument();
  });

  it("offers to loosen an empty all-mode search", async () => {
    const user = userEvent.setup();
    const props = renderStep({
      results: [],
      selectedProducts: ["Gemüse", "Eier"],
    });
    expect(
      screen.getByRole("heading", { name: "No farms found" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "See these on the map" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Match any instead" }));
    expect(props.onMatchModeChange).toHaveBeenCalledWith("any");
    await user.click(screen.getByRole("button", { name: "Change products" }));
    expect(props.onEditProducts).toHaveBeenCalled();
  });

  it("uses the any-mode empty copy without the switch", () => {
    renderStep({ matchMode: "any", results: [] });
    expect(
      screen.getByText("No farms carry these products right now."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Match any instead" }),
    ).not.toBeInTheDocument();
  });

  it("streams long result lists in chunks", async () => {
    const many = Array.from({ length: 30 }, (_, index) =>
      result(String(index), index + 1),
    );
    renderStep({ results: many });
    // Let the mount-time chunk reset (a queued microtask) settle first.
    await act(async () => {});
    const list = screen.getByRole("list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(24);

    await act(async () => {
      const sentinel = list.nextElementSibling;
      expect(sentinel).not.toBeNull();
      intersect(sentinel as Element);
    });
    expect(within(list).getAllByRole("listitem")).toHaveLength(30);
  });
});
