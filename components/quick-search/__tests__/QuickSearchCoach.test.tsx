import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import QuickSearchCoach from "@/components/quick-search/QuickSearchCoach";

function renderCoach() {
  return render(
    <LanguageProvider>
      <QuickSearchCoach />
    </LanguageProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("QuickSearchCoach", () => {
  it("appears once for a first visit and remembers the dismissal", () => {
    renderCoach();
    expect(screen.queryByText(/three quick steps/)).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(screen.getByText(/three quick steps/)).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "Got it" })[0]!);
    expect(screen.queryByText(/three quick steps/)).not.toBeInTheDocument();
    expect(localStorage.getItem("farms.qsCoachSeen")).toBe("1");
  });

  it("stays hidden once seen or when storage is blocked", () => {
    localStorage.setItem("farms.qsCoachSeen", "1");
    const { unmount } = renderCoach();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByText(/three quick steps/)).not.toBeInTheDocument();
    unmount();

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    renderCoach();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByText(/three quick steps/)).not.toBeInTheDocument();
  });

  it("tolerates a storage failure on dismiss", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    renderCoach();
    act(() => {
      vi.advanceTimersByTime(700);
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Got it" })[1]!);
    expect(screen.queryByText(/three quick steps/)).not.toBeInTheDocument();
  });
});
