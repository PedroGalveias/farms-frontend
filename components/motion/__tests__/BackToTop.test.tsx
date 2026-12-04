import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import BackToTop from "@/components/motion/BackToTop";
import { installManualFrames, mockMatchMedia } from "@/test/canvas";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.classList.remove("sheet-open");
});

function renderButton() {
  render(
    <LanguageProvider>
      <BackToTop />
    </LanguageProvider>,
  );
  return screen.getByLabelText("Back to top");
}

describe("BackToTop", () => {
  it("appears after scrolling far, hides behind sheets, and scrolls up", () => {
    const frames = installManualFrames();
    const scrollY = vi.spyOn(window, "scrollY", "get").mockReturnValue(0);
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const button = renderButton();
    expect(button).toHaveAttribute("aria-hidden", "true");
    expect(button).toHaveAttribute("tabindex", "-1");

    scrollY.mockReturnValue(1200);
    fireEvent.scroll(window);
    fireEvent.scroll(window);
    expect(frames.pending).toBe(1);
    act(() => frames.step(16));
    expect(button).toHaveAttribute("aria-hidden", "false");

    mockMatchMedia({});
    fireEvent.click(button);
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });

    mockMatchMedia({ "(prefers-reduced-motion: reduce)": true });
    fireEvent.click(button);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: "auto" });

    document.body.classList.add("sheet-open");
    fireEvent.scroll(window);
    act(() => frames.step(32));
    expect(button).toHaveAttribute("aria-hidden", "true");
  });
});
