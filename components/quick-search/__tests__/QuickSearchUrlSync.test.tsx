import { act, fireEvent, render, screen } from "@testing-library/react";
import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LanguageProvider, {
  useLanguage,
} from "@/components/i18n/LanguageProvider";
import QuickSearchExperience from "@/components/quick-search/QuickSearchExperience";
import { PRODUCTS } from "@/lib/products";
import { MAX_QUICK_SEARCH_KEYS, isQuickSearchKey } from "@/lib/quick-search";
import { en } from "@/lib/messages/en";

const harness = vi.hoisted(() => {
  // The router's view of the query string. Tests deliver commits to it
  // explicitly, independently of window.location (a deferred router).
  let search = "";
  const listeners = new Set<() => void>();
  return {
    getSearch: () => search,
    setSearch: (next: string) => {
      search = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    // Every selectedProducts.length ProductsStep ever committed.
    lengths: [] as number[],
    latest: { matchMode: "all", selected: [] as string[] },
  };
});

vi.mock("next/navigation", () => ({
  usePathname: () => "/quick-search",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => {
    const search = useSyncExternalStore(
      harness.subscribe,
      harness.getSearch,
      harness.getSearch,
    );
    return useMemo(() => new URLSearchParams(search), [search]);
  },
}));

vi.mock("@/components/personalization/PersonalizationProvider", () => ({
  usePersonalization: () => ({ recordView: vi.fn() }),
}));

vi.mock("@/components/quick-search/LocationStep", () => ({
  default: () => null,
}));
vi.mock("@/components/quick-search/ResultsStep", () => ({
  default: () => null,
}));
vi.mock("@/components/quick-search/DiscoveryPanel", () => ({
  default: () => null,
}));
vi.mock("@/components/quick-search/QuickSearchCoach", () => ({
  default: () => null,
}));
vi.mock("@/components/quick-search/FarmDetailSheet", () => ({
  default: () => null,
}));
vi.mock("@/components/SiteFooter", () => ({ default: () => null }));

const KEYS = Object.keys(PRODUCTS).slice(0, 25);
const RAW_GROUP = "Unbekannte Backend-Gruppe";

vi.mock("@/components/quick-search/ProductsStep", () => ({
  default: function ProductsStepMock({
    matchMode,
    onToggleProduct,
    selectedProducts,
    selectionLimitReached,
  }: {
    matchMode: string;
    onToggleProduct: (product: string) => void;
    selectedProducts: string[];
    selectionLimitReached?: boolean;
  }) {
    const { t } = useLanguage();
    useLayoutEffect(() => {
      harness.lengths.push(selectedProducts.length);
      harness.latest = { matchMode, selected: selectedProducts };
    });
    return (
      <div data-testid="products-step">
        {[...KEYS, RAW_GROUP].map((key) => (
          <button key={key} onClick={() => onToggleProduct(key)} type="button">
            {`pick:${key}`}
          </button>
        ))}
        {selectionLimitReached ? (
          <p role="status">
            {t("qs_selection_limit", { n: MAX_QUICK_SEARCH_KEYS })}
          </p>
        ) : null}
      </div>
    );
  },
}));

const LIMIT_TEXT = en.qs_selection_limit!.replace(
  "{n}",
  String(MAX_QUICK_SEARCH_KEYS),
);

let originalReplaceState: History["replaceState"];
// URLs written by the component, in order, not yet delivered to the router.
let pendingEchoes: string[] = [];

function setLocation(search: string) {
  originalReplaceState.call(
    window.history,
    null,
    "",
    `/quick-search${search ? `?${search}` : ""}`,
  );
}

function pick(key: string) {
  fireEvent.click(screen.getByText(`pick:${key}`));
}

/** Deliver the oldest pending URL write to the router store. */
async function deliverNextEcho() {
  const next = pendingEchoes.shift();
  if (next === undefined) throw new Error("No pending echo");
  await act(async () => {
    harness.setSearch(new URL(next, "https://farms.test").search);
  });
}

async function deliverAllEchoes() {
  while (pendingEchoes.length > 0) {
    await deliverNextEcho();
  }
}

function currentStep() {
  const body = screen.getByTestId("products-step");
  return body.closest("[inert]") === null ? "products" : "not-products";
}

function urlProducts() {
  return (
    new URLSearchParams(window.location.search)
      .get("products")
      ?.split(",")
      .filter(Boolean) ?? []
  );
}

async function renderExperience() {
  render(
    <LanguageProvider initialLocale="en">
      <QuickSearchExperience
        farms={[]}
        loadError={null}
        serviceStatus="online"
        taxonomy={null}
      />
    </LanguageProvider>,
  );
  // Let the mount-time URL reader's microtask mark the URL as hydrated.
  await act(async () => {});
}

async function goToProductsStep() {
  await act(async () => {
    fireEvent.click(screen.getByText(en.qs_choose_products!));
  });
  expect(currentStep()).toBe("products");
}

beforeEach(() => {
  originalReplaceState = window.history.replaceState;
  setLocation("");
  harness.setSearch("");
  harness.lengths = [];
  harness.latest = { matchMode: "all", selected: [] };
  pendingEchoes = [];
  window.localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(window.history, "replaceState").mockImplementation(function (
    this: History,
    data,
    unused,
    url,
  ) {
    if (typeof url === "string") pendingEchoes.push(url);
    return originalReplaceState.call(this, data, unused, url);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("QuickSearchExperience URL sync", () => {
  it("fixture: every test key is selectable and the raw group is not a URL key", () => {
    expect(KEYS).toHaveLength(25);
    expect(KEYS.every(isQuickSearchKey)).toBe(true);
    expect(isQuickSearchKey(RAW_GROUP)).toBe(false);
  });

  it("caps the selection at selection time without jumping the step", async () => {
    await renderExperience();
    await goToProductsStep();

    for (const key of KEYS.slice(0, 24)) {
      await act(async () => pick(key));
    }
    await act(async () => pick(KEYS[24]!));
    await deliverAllEchoes();

    expect(Math.max(...harness.lengths)).toBeLessThanOrEqual(24);
    expect(harness.latest.selected).toEqual(KEYS.slice(0, 24));
    expect(screen.getByRole("status")).toHaveTextContent(LIMIT_TEXT);
    expect(urlProducts()).toHaveLength(24);
    expect(currentStep()).toBe("products");

    await act(async () => pick(KEYS[0]!));
    await act(async () => pick(KEYS[24]!));
    await deliverAllEchoes();

    expect(harness.latest.selected).toEqual([...KEYS.slice(1, 24), KEYS[24]]);
    expect(currentStep()).toBe("products");
  });

  it("keeps an unknown raw group selected after its own URL echo", async () => {
    await renderExperience();
    await goToProductsStep();

    await act(async () => pick(KEYS[0]!));
    await deliverAllEchoes();
    await act(async () => pick(RAW_GROUP));
    await deliverAllEchoes();

    expect(harness.latest.selected).toEqual([KEYS[0], RAW_GROUP]);
    expect(currentStep()).toBe("products");
  });

  it("ignores stale router observations delivered one at a time", async () => {
    await renderExperience();
    await goToProductsStep();

    await act(async () => {
      pick(KEYS[0]!);
    });
    await act(async () => {
      pick(KEYS[1]!);
    });
    expect(pendingEchoes).toHaveLength(2);

    await deliverNextEcho();
    expect(harness.latest.selected).toEqual([KEYS[0], KEYS[1]]);
    await deliverNextEcho();

    expect(harness.latest.selected).toEqual([KEYS[0], KEYS[1]]);
    expect(pendingEchoes).toEqual([]);
  });

  it("adopts an external same-route navigation", async () => {
    await renderExperience();
    await goToProductsStep();
    await act(async () => pick(KEYS[0]!));
    await deliverAllEchoes();

    const search = new URLSearchParams({ products: KEYS[3]!, match: "any" });
    setLocation(search.toString());
    await act(async () => {
      harness.setSearch(`?${search.toString()}`);
    });

    expect(harness.latest.selected).toEqual([KEYS[3]]);
    expect(harness.latest.matchMode).toBe("any");
  });

  it("clears the selection and returns to products when the URL drops it", async () => {
    await renderExperience();
    await goToProductsStep();
    await act(async () => pick(KEYS[0]!));
    await deliverAllEchoes();
    // Leave the products step so the return to it is observable.
    await act(async () => {
      fireEvent.click(screen.getByText(new RegExp(en.qs_step_location!)));
    });
    expect(currentStep()).toBe("not-products");

    setLocation("");
    await act(async () => {
      harness.setSearch("");
    });

    expect(harness.latest.selected).toEqual([]);
    expect(currentStep()).toBe("products");
  });
});
