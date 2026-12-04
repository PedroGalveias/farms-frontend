import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import LocationStep from "@/components/quick-search/LocationStep";

type Props = Parameters<typeof LocationStep>[0];

function renderStep(overrides: Partial<Props> = {}) {
  const props: Props = {
    cantonOptions: [
      { code: "BE", name: "Bern" },
      { code: "ZH", name: "Zürich" },
    ],
    geoMessage: null,
    geoState: "idle",
    locationInput: "",
    onClearGeolocation: vi.fn(),
    onContinue: vi.fn(),
    onLocationInputChange: vi.fn(),
    onRequestGeolocation: vi.fn(),
    sharedCoordinates: null,
    typedCoordinates: null,
    ...overrides,
  };
  render(
    <LanguageProvider>
      <LocationStep {...props} />
    </LanguageProvider>,
  );
  return props;
}

describe("LocationStep", () => {
  it("requests geolocation, takes typed input and continues on Enter", async () => {
    const user = userEvent.setup();
    const props = renderStep();
    await user.click(
      screen.getByRole("button", { name: "Use my current location" }),
    );
    expect(props.onRequestGeolocation).toHaveBeenCalled();

    const input = screen.getByLabelText(
      "Town, ZIP code, canton, or coordinates",
    );
    await user.type(input, "A");
    expect(props.onLocationInputChange).toHaveBeenCalledWith("A");
    await user.keyboard("{Enter}");
    expect(props.onContinue).toHaveBeenCalled();
  });

  it("picks and unpicks a canton chip", async () => {
    const user = userEvent.setup();
    const props = renderStep({ locationInput: "bern" });
    const bern = screen.getByRole("button", { name: "BE Bern" });
    expect(bern).toHaveAttribute("aria-pressed", "true");
    await user.click(bern);
    expect(props.onLocationInputChange).toHaveBeenCalledWith("");
    await user.click(screen.getByRole("button", { name: "ZH Zürich" }));
    expect(props.onLocationInputChange).toHaveBeenCalledWith("Zürich");
  });

  it("shows the locating state and a geolocation error", () => {
    renderStep({ geoMessage: "Denied", geoState: "error" });
    expect(screen.getByRole("status")).toHaveTextContent("Denied");
  });

  it("disables the locate button while locating", () => {
    renderStep({ geoState: "locating", cantonOptions: [] });
    expect(screen.getByRole("button", { name: "Locating…" })).toBeDisabled();
    expect(screen.queryByText("Cantons with farms")).not.toBeInTheDocument();
  });

  it("shows shared and typed coordinates states", async () => {
    const user = userEvent.setup();
    const props = renderStep({
      sharedCoordinates: { latitude: 1, longitude: 2 },
    });
    expect(screen.getByText("Using your current location")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Stop using current location" }),
    );
    expect(props.onClearGeolocation).toHaveBeenCalled();
  });

  it("notes typed coordinates", () => {
    renderStep({ typedCoordinates: { latitude: 1, longitude: 2 } });
    expect(screen.getByText(/coordinates/i, { selector: "p" })).toBeVisible();
  });
});
