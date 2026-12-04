import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import PersonalizationProvider from "@/components/personalization/PersonalizationProvider";
import TripProvider from "@/components/trip/TripProvider";
import ToastProvider from "@/components/ui/ToastProvider";
import FarmDetail from "@/components/FarmDetail";
import type { Farm } from "@/types/farm";

vi.mock("@/components/FarmsMap", () => ({
  default: ({ farms }: { farms: Farm[] }) => (
    <div data-testid="farm-map">{farms.length} pin</div>
  ),
}));

const FARM: Farm = {
  id: "bern-1",
  name: "Hof Sonnenmatt",
  address: "Dorfstrasse 12, 3011 Bern",
  canton: "BE",
  coordinates: "46.9480, 7.4474",
  categories: ["Früchte"],
  created_at: "2026-01-01T00:00:00Z",
  updated_at: null,
};

function Providers({ children }: { children: ReactNode }) {
  return (
    <LanguageProvider>
      <ToastProvider>
        <PersonalizationProvider>
          <TripProvider>{children}</TripProvider>
        </PersonalizationProvider>
      </ToastProvider>
    </LanguageProvider>
  );
}

describe("FarmDetail", () => {
  it("shows the farm, records the view and renders its map", async () => {
    localStorage.clear();
    render(
      <Providers>
        <FarmDetail farm={FARM} />
      </Providers>,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Hof Sonnenmatt" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to directory" }),
    ).toHaveAttribute("href", "/");
    expect(screen.getByText("Fruits")).toBeInTheDocument();
    expect(
      screen.getByText("Photos from this farm are coming soon."),
    ).toBeInTheDocument();
    expect(await screen.findByTestId("farm-map")).toBeInTheDocument();
    await waitFor(() =>
      expect(localStorage.getItem("farms.recent")).toContain("bern-1"),
    );
  });

  it("lists stocked products with their status and shows photos", () => {
    render(
      <Providers>
        <FarmDetail
          backHref="/quick-search?products=x"
          farm={{
            ...FARM,
            coordinates: "unknown",
            photos: ["https://img.example/a.jpg"],
            products: [
              {
                slug: "apricots",
                name_en: null,
                group: "fruits",
                status: "AVAILABLE",
                last_confirmed_at: null,
              },
              {
                slug: "mystery",
                name_en: "Mystery Box",
                group: "other",
                status: "SEASONAL",
                last_confirmed_at: null,
              },
              {
                slug: "odd",
                name_en: null,
                group: "other",
                status: "UNAVAILABLE",
                last_confirmed_at: null,
              },
            ],
          }}
          fromQuickSearch
        />
      </Providers>,
    );
    expect(
      screen.getByRole("link", { name: "Back to quick search" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Apricots")).toBeInTheDocument();
    expect(screen.getByText("Mystery Box")).toBeInTheDocument();
    expect(screen.getByText("In season")).toBeInTheDocument();
    expect(screen.getByText("odd")).toBeInTheDocument();
    expect(screen.getByText("Currently unavailable")).toBeInTheDocument();
    expect(document.querySelector("img")).toHaveAttribute(
      "src",
      "https://img.example/a.jpg",
    );
    expect(screen.queryByTestId("farm-map")).not.toBeInTheDocument();
  });

  it("saves the farm and adds it to the plan", async () => {
    const user = userEvent.setup();
    localStorage.clear();
    render(
      <Providers>
        <FarmDetail farm={FARM} />
      </Providers>,
    );
    await user.click(screen.getByRole("button", { name: /^Save$/ }));
    expect(screen.getByRole("button", { name: /^Saved$/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Add to visit plan" }));
    expect(
      screen.getByRole("button", { name: "In your plan" }),
    ).toHaveAttribute("aria-pressed", "true");
  });
});
