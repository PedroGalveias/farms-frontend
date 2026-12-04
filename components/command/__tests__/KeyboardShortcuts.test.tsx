import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import KeyboardShortcuts from "@/components/command/KeyboardShortcuts";
import { polyfillDialog } from "@/test/dialog";

const navigate = vi.fn();
vi.mock("@/components/i18n/useLocalizedNavigate", () => ({
  useLocalizedNavigate: () => navigate,
}));

beforeAll(polyfillDialog);

afterEach(() => {
  navigate.mockReset();
  vi.useRealTimers();
});

function renderShortcuts() {
  render(
    <LanguageProvider>
      <KeyboardShortcuts />
    </LanguageProvider>,
  );
  return document.querySelector("dialog") as HTMLDialogElement;
}

function press(key: string, init: KeyboardEventInit = {}, target?: Element) {
  act(() => {
    (target ?? window).dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  });
}

describe("KeyboardShortcuts", () => {
  it("opens with ? or the open event and closes via the backdrop", () => {
    const dialog = renderShortcuts();
    expect(dialog.open).toBe(false);
    press("?");
    expect(dialog.open).toBe(true);
    expect(
      screen.getByRole("heading", { name: "Keyboard shortcuts", hidden: true }),
    ).toBeInTheDocument();

    fireEvent.click(dialog);
    expect(dialog.open).toBe(false);

    act(() => {
      window.dispatchEvent(new Event("farms:shortcuts-open"));
    });
    expect(dialog.open).toBe(true);
    fireEvent.click(dialog.querySelector("h2") as HTMLElement);
    expect(dialog.open).toBe(true);
  });

  it("navigates on a g-chord within the window", () => {
    vi.useFakeTimers();
    renderShortcuts();
    press("g");
    press("q");
    expect(navigate).toHaveBeenCalledWith("/quick-search");

    press("G");
    press("x");
    press("s");
    expect(navigate).toHaveBeenCalledTimes(1);

    press("g");
    vi.advanceTimersByTime(1500);
    press("h");
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("ignores keys while typing or with modifiers", () => {
    const dialog = renderShortcuts();
    const input = document.createElement("input");
    document.body.append(input);
    press("?", {}, input);
    press("?", { metaKey: true });
    press("g", { ctrlKey: true });
    press("h");
    expect(dialog.open).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    input.remove();
  });
});
