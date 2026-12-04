import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import DirectorySearchBox from "@/components/directory/DirectorySearchBox";

const push = vi.fn();
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  usePathname: () => "/",
  useRouter: () => ({ push }),
}));

const onSelectCategory = vi.fn();
const onSelectCanton = vi.fn();

function Harness({ initial = "" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <LanguageProvider>
      <DirectorySearchBox
        cantons={[{ code: "BE", name: "Bern" }]}
        categories={[{ value: "Honig", label: "Honey" }]}
        farms={[
          { id: "f 1", name: "Honigmatt Hof", address: "Bern", canton: "BE" },
        ]}
        inputClassName=""
        onChange={setValue}
        onSelectCanton={onSelectCanton}
        onSelectCategory={onSelectCategory}
        value={value}
      />
      <button type="button">outside</button>
    </LanguageProvider>
  );
}

beforeEach(() => {
  localStorage.clear();
  push.mockReset();
  onSelectCategory.mockReset();
  onSelectCanton.mockReset();
});

async function renderBox() {
  render(<Harness />);
  await act(async () => {});
  return screen.getByRole("combobox");
}

describe("DirectorySearchBox", () => {
  it("suggests farms, categories and cantons and opens a farm", async () => {
    const user = userEvent.setup();
    const input = await renderBox();
    await user.type(input, "hon");
    expect(input).toHaveAttribute("aria-expanded", "true");
    const options = screen.getAllByRole("option");
    expect(options.length).toBeGreaterThanOrEqual(2);

    const farm = screen.getByRole("option", { name: /Honigmatt Hof/ });
    await user.click(farm);
    expect(push).toHaveBeenCalledWith("/farm/f%201");
    expect(localStorage.getItem("farms.recentSearches")).toContain("hon");
  });

  it("picks a category or canton from the keyboard", async () => {
    const user = userEvent.setup();
    const input = await renderBox();
    await user.type(input, "honey");
    await user.keyboard("{ArrowDown}");
    expect(input.getAttribute("aria-activedescendant")).toMatch(/opt-0$/);
    await user.keyboard("{Enter}");
    expect(onSelectCategory).toHaveBeenCalledWith("Honig");

    await user.clear(input);
    await user.type(input, "bern");
    const canton = screen.getByRole("option", { name: /^Bern/ });
    fireEvent.mouseEnter(canton);
    await user.keyboard("{Enter}");
    expect(onSelectCanton).toHaveBeenCalledWith("BE");
  });

  it("wraps arrow navigation and closes on Escape or an outside click", async () => {
    const user = userEvent.setup();
    const input = await renderBox();
    await user.type(input, "hon");
    const count = screen.getAllByRole("option").length;
    await user.keyboard("{ArrowUp}");
    expect(input.getAttribute("aria-activedescendant")).toMatch(
      new RegExp(`opt-${count - 1}$`),
    );
    await user.keyboard("{ArrowDown}");
    expect(input.getAttribute("aria-activedescendant")).toMatch(/opt-0$/);

    await user.keyboard("{Escape}");
    expect(input).toHaveAttribute("aria-expanded", "false");
    await user.keyboard("{ArrowDown}");
    expect(input).toHaveAttribute("aria-expanded", "true");
    fireEvent.mouseDown(screen.getByRole("button", { name: "outside" }));
    expect(input).toHaveAttribute("aria-expanded", "false");
  });

  it("remembers a free-text search and offers it again", async () => {
    const user = userEvent.setup();
    const input = await renderBox();
    await user.type(input, "zzz organic{Enter}");
    expect(localStorage.getItem("farms.recentSearches")).toContain(
      "zzz organic",
    );

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(input).toHaveValue("");
    expect(screen.getByText("Recent searches")).toBeInTheDocument();
    // The clear button unmounts with the text; put focus back in the box.
    input.focus();
    await user.keyboard("{ArrowDown}{Enter}");
    expect(input).toHaveValue("zzz organic");

    await user.clear(input);
    await user.click(screen.getByRole("option", { name: /zzz organic/ }));
    expect(input).toHaveValue("zzz organic");

    await user.clear(input);
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByText("Recent searches")).not.toBeInTheDocument();
    expect(localStorage.getItem("farms.recentSearches")).toBeNull();
  });
});
