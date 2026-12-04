import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import PersonalizationProvider from "@/components/personalization/PersonalizationProvider";
import TripProvider from "@/components/trip/TripProvider";
import ToastProvider from "@/components/ui/ToastProvider";
import FarmDetailSheet from "@/components/quick-search/FarmDetailSheet";
import type { QuickSearchFarm } from "@/types/farm";

const FARM: QuickSearchFarm = {
  id: "bern-1",
  name: "Hof Sonnenmatt",
  address: "Dorfstrasse 12, 3011 Bern",
  canton: "BE",
  coordinates: "46.9480,7.4474",
  categories: ["Früchte", "Eier"],
  created_at: "2026-01-01T00:00:00Z",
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

function renderSheet(
  props: Partial<Parameters<typeof FarmDetailSheet>[0]> = {},
) {
  const onClose = vi.fn();
  const utils = render(
    <Providers>
      <FarmDetailSheet
        farm={FARM}
        onClose={onClose}
        selectedProducts={["Früchte"]}
        {...props}
      />
    </Providers>,
  );
  return { ...utils, onClose };
}

describe("FarmDetailSheet", () => {
  it("renders a modal with farm details, locks scroll and restores it", () => {
    const { unmount } = renderSheet({ viewPageQuery: "?from=quick-search" });
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(
      screen.getByRole("heading", { name: "Hof Sonnenmatt" }),
    ).toBeInTheDocument();
    expect(screen.getByText("46.9480,7.4474")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open in Maps" })).toHaveAttribute(
      "target",
      "_blank",
    );
    expect(
      screen.getByRole("link", { name: "View full page" }),
    ).toHaveAttribute("href", "/farm/bern-1?from=quick-search");
    expect(document.body.style.overflow).toBe("hidden");
    expect(document.body).toHaveClass("sheet-open");

    unmount();
    expect(document.body.style.overflow).toBe("");
    expect(document.body).not.toHaveClass("sheet-open");
  });

  it("closes on Escape, the close button and the backdrop", async () => {
    const user = userEvent.setup();
    const { onClose } = renderSheet();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(
      screen.getByRole("button", { name: "Close farm details" }),
    );
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("saves the farm and adds it to the visit plan", async () => {
    const user = userEvent.setup();
    renderSheet();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("button", { name: "Saved" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Add to visit plan" }));
    expect(
      screen.getByRole("button", { name: "In your plan" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("renders the dock variant without locking scroll or a backdrop", () => {
    renderSheet({ variant: "dock", selectedProducts: [] });
    const dialog = screen.getByRole("dialog");
    expect(dialog.tagName).toBe("ASIDE");
    expect(dialog).not.toHaveAttribute("aria-modal");
    expect(document.body.style.overflow).toBe("");
    expect(
      screen.queryByRole("button", { name: "Close farm details" }),
    ).not.toBeInTheDocument();
  });

  it("expands on an upward drag, collapses on a short drop and closes on a long one", () => {
    const { onClose } = renderSheet();
    const dialog = screen.getByRole("dialog");
    const handle = dialog.firstElementChild as HTMLElement;
    handle.setPointerCapture = () => {};

    const drag = (from: number, to: number) => {
      act(() => {
        fireEvent.pointerDown(handle, { clientY: from, pointerId: 1 });
        fireEvent.pointerMove(handle, { clientY: to, pointerId: 1 });
      });
      if (to > from) {
        expect(dialog.style.transform).toBe(`translateY(${to - from}px)`);
      }
      act(() => {
        fireEvent.pointerUp(handle, { clientY: to, pointerId: 1 });
      });
    };

    drag(400, 300);
    expect(dialog.className).toContain("max-h-[92dvh]");
    drag(300, 360);
    expect(dialog.className).toContain("max-h-[52dvh]");
    // A stray move/up with no drag in progress is ignored.
    fireEvent.pointerMove(handle, { clientY: 10 });
    fireEvent.pointerUp(handle, { clientY: 10 });
    expect(onClose).not.toHaveBeenCalled();
    drag(300, 500);
    expect(onClose).toHaveBeenCalled();
  });
});
