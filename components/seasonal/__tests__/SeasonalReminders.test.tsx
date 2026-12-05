import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import SeasonalReminderProvider, {
  useSeasonalReminders,
} from "@/components/seasonal/SeasonalReminderProvider";
import SeasonalCalendar from "@/components/SeasonalCalendar";

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 5, 15)); // June: strawberries in season
});
afterEach(() => {
  vi.useRealTimers();
});

function renderCalendar(currentMonth: number | null = 5) {
  return render(
    <LanguageProvider>
      <SeasonalReminderProvider>
        <SeasonalCalendar currentMonth={currentMonth} />
      </SeasonalReminderProvider>
    </LanguageProvider>,
  );
}

describe("SeasonalCalendar with reminders", () => {
  it("marks the current month and toggles a persisted reminder", async () => {
    const user = userEvent.setup();
    renderCalendar();
    expect(screen.getAllByText("In season now").length).toBeGreaterThan(0);
    const june = screen
      .getByRole("heading", { name: "June" })
      .closest("section") as HTMLElement;
    expect(
      within(june).getByRole("link", { name: /Find these near you/ }),
    ).toHaveAttribute(
      "href",
      expect.stringContaining("/quick-search?products="),
    );

    const chip = within(june).getByRole("button", {
      name: /Remind me when in season: Strawberries/,
    });
    await user.click(chip);
    expect(
      within(june).getAllByRole("button", {
        name: "Reminder on — tap to turn off",
      }).length,
    ).toBeGreaterThan(0);
    expect(localStorage.getItem("farms.seasonalReminders")).toContain(
      "strawberries",
    );

    await user.click(
      within(june).getAllByRole("button", {
        name: "Reminder on — tap to turn off",
      })[0]!,
    );
    expect(localStorage.getItem("farms.seasonalReminders")).toBe("[]");
  });

  it("nudges about due reminders and remembers the dismissal for the year", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      "farms.seasonalReminders",
      JSON.stringify(["strawberries"]),
    );
    renderCalendar(null);
    const dismiss = await screen.findByRole("button", { name: /dismiss/i });
    await user.click(dismiss);
    expect(
      JSON.parse(localStorage.getItem("farms.seasonalReminders.ack") ?? "{}"),
    ).toEqual({ strawberries: 2026 });
    expect(
      screen.queryByRole("button", { name: /dismiss/i }),
    ).not.toBeInTheDocument();
  });

  it("requires the provider", () => {
    function Orphan() {
      useSeasonalReminders();
      return null;
    }
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Orphan />)).toThrow(/SeasonalReminderProvider/);
  });
});
