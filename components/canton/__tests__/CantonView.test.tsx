import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import CantonView from "@/components/canton/CantonView";
import type { Farm } from "@/types/farm";

function farm(id: string, name: string): Farm {
  return {
    id,
    name,
    address: "Dorfstrasse 1, 3000 Bern",
    canton: "BE",
    coordinates: "46.9,7.4",
    categories: ["Milchprodukte"],
    created_at: "2026-01-01T00:00:00Z",
    updated_at: null,
  };
}

function renderView(overrides: Partial<Parameters<typeof CantonView>[0]> = {}) {
  return render(
    <LanguageProvider>
      <CantonView
        // The page passes the lower-case route segment.
        code="be"
        name="Bern"
        regionKey="region_mittelland"
        locale="en"
        farms={[farm("a", "Alpha"), farm("b", "Beta")]}
        totalCount={60}
        topCategories={["Milchprodukte"]}
        siblings={[]}
        {...overrides}
      />
    </LanguageProvider>,
  );
}

describe("CantonView", () => {
  it("links into the directory with an upper-case canton code", () => {
    // The directory matches canton codes exactly; /?canton=be used to fetch
    // Bern on the server and then filter every farm out on the client.
    renderView();
    const directoryLinks = screen
      .getAllByRole("link")
      .map((link) => link.getAttribute("href") ?? "")
      .filter((href) => href.includes("canton="));

    expect(directoryLinks.length).toBeGreaterThanOrEqual(2);
    for (const href of directoryLinks) {
      expect(href).toMatch(/canton=BE(&|$)/);
    }
  });

  it("does not claim zero farms when the read was incomplete", () => {
    renderView({ farms: [], totalCount: 0, complete: false });
    expect(screen.queryByText(/no farms listed/i)).not.toBeInTheDocument();
    expect(
      screen.getAllByText(/some farms could not be loaded/i).length,
    ).toBeGreaterThan(0);
  });
});
