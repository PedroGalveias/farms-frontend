import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import ProductsStep from "@/components/quick-search/ProductsStep";

type Props = Parameters<typeof ProductsStep>[0];

function renderStep(overrides: Partial<Props> = {}) {
  const props: Props = {
    matchCount: 3,
    matchCounts: { all: 0, any: 3 },
    matchMode: "all",
    onClearSelection: vi.fn(),
    onMatchModeChange: vi.fn(),
    onToggleProduct: vi.fn(),
    products: [
      { category: "Früchte", farmCount: 4 },
      { category: "Gemüse", farmCount: 0 },
    ],
    selectedProducts: [],
    starterKeys: ["Aprikosen"],
    taxonomy: null,
    ...overrides,
  };
  render(
    <LanguageProvider>
      <ProductsStep {...props} />
    </LanguageProvider>,
  );
  return props;
}

describe("ProductsStep", () => {
  it("toggles starters, categories and match modes", async () => {
    const user = userEvent.setup();
    const props = renderStep();
    expect(screen.getByText("No products selected.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Apricots" }));
    expect(props.onToggleProduct).toHaveBeenCalledWith("Aprikosen");

    await user.click(screen.getByRole("button", { name: /Fruit/ }));
    expect(props.onToggleProduct).toHaveBeenCalledWith("Früchte");

    await user.click(screen.getByRole("button", { name: /Match any/ }));
    expect(props.onMatchModeChange).toHaveBeenCalledWith("any");
  });

  it("opens one category accordion at a time and toggles its products", async () => {
    const user = userEvent.setup();
    const props = renderStep();
    const [fruit, veg] = screen.getAllByRole("button", {
      name: "Show products",
    });

    await user.click(fruit!);
    expect(fruit).toHaveAttribute("aria-expanded", "true");
    await user.click(screen.getByRole("button", { name: "Pineapple" }));
    expect(props.onToggleProduct).toHaveBeenCalledWith("Ananas");

    await user.click(veg!);
    expect(fruit).toHaveAttribute("aria-expanded", "false");
    expect(veg).toHaveAttribute("aria-expanded", "true");
    await user.click(veg!);
    expect(veg).toHaveAttribute("aria-expanded", "false");
  });

  it("filters by product name, auto-expands the hit and clears", async () => {
    const user = userEvent.setup();
    renderStep();
    const filter = screen.getByPlaceholderText("Try eggs, honey, broccoli…");

    await user.type(filter, "pineap");
    expect(screen.getByRole("button", { name: "Pineapple" })).toBeVisible();
    expect(screen.queryByText("Popular right now")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Show products" }),
    ).not.toBeInTheDocument();

    await user.clear(filter);
    await user.type(filter, "zzzz");
    expect(screen.getByText(/Nothing matches “zzzz”/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear filter" }));
    expect(filter).toHaveValue("");
    expect(screen.getByText("Popular right now")).toBeInTheDocument();
  });

  it("shows counts, the no-match nudge, the limit note and clear selection", async () => {
    const user = userEvent.setup();
    const props = renderStep({
      matchCount: 0,
      selectedProducts: ["Früchte", "Ananas"],
      selectionLimitReached: true,
    });

    expect(
      screen.getByText("No farm has all of these together."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Match any instead" }));
    expect(props.onMatchModeChange).toHaveBeenCalledWith("any");

    expect(screen.getByRole("status")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Clear selection (2)" }),
    );
    expect(props.onClearSelection).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Match all/ })).toHaveTextContent(
      "0",
    );
  });

  it("uses the any-mode copy and announces the match count", () => {
    renderStep({
      matchCount: 2,
      matchMode: "any",
      selectedProducts: ["Ananas"],
    });
    expect(
      screen.getByText("2 farms match your selection."),
    ).toBeInTheDocument();
  });

  it("moves focus across category toggles with the arrow keys", () => {
    renderStep({ starterKeys: [] });
    const toggles = screen
      .getAllByRole("button")
      .filter((button) => button.hasAttribute("aria-pressed"))
      .filter((button) => !/Match/.test(button.textContent ?? ""));
    toggles[0]!.focus();
    fireEvent.keyDown(toggles[0]!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(toggles[1]);
    fireEvent.keyDown(toggles[1]!, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(toggles[0]);
    fireEvent.keyDown(toggles[0]!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(toggles[0]);
    fireEvent.keyDown(toggles[0]!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(toggles[1]);
    fireEvent.keyDown(toggles[1]!, { key: "Enter" });
    expect(document.activeElement).toBe(toggles[1]);
  });
});
