import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import PullToRefresh from "@/components/motion/PullToRefresh";

function touch(type: string, y?: number, count = 1) {
  const event = new Event(type, { cancelable: true }) as Event & {
    touches: Array<{ clientY: number }>;
  };
  Object.defineProperty(event, "touches", {
    value:
      y === undefined
        ? []
        : Array.from({ length: count }, () => ({ clientY: y })),
  });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

afterEach(() => {
  vi.restoreAllMocks();
});

function renderPull(isRefreshing = false) {
  const onRefresh = vi.fn();
  const utils = render(
    <PullToRefresh isRefreshing={isRefreshing} onRefresh={onRefresh}>
      <p>content</p>
    </PullToRefresh>,
  );
  const indicator = utils.container.firstElementChild as HTMLElement;
  return { ...utils, indicator, onRefresh };
}

describe("PullToRefresh", () => {
  it("refreshes after a pull past the trigger distance", () => {
    const vibrate = vi.fn();
    Object.defineProperty(navigator, "vibrate", {
      configurable: true,
      value: vibrate,
    });
    const { indicator, onRefresh } = renderPull();
    expect(screen.getByText("content")).toBeInTheDocument();

    touch("touchstart", 0);
    const move = touch("touchmove", 100);
    expect(move.defaultPrevented).toBe(true);
    expect(indicator.style.opacity).toBe("1");
    expect(onRefresh).not.toHaveBeenCalled();
    touch("touchmove", 400);
    touch("touchend");
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(indicator.style.opacity).toBe("0");
  });

  it("does not refresh on a short pull, an upward drag or a cancel", () => {
    const { onRefresh } = renderPull();
    touch("touchstart", 0);
    touch("touchmove", 60);
    touch("touchend");

    touch("touchstart", 100);
    touch("touchmove", 50);
    touch("touchmove", 400);
    touch("touchend");

    touch("touchstart", 0);
    touch("touchmove", 400);
    touch("touchcancel");
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("ignores multi-touch and pulls that start scrolled down", () => {
    const { onRefresh } = renderPull();
    touch("touchstart", 0, 2);
    touch("touchmove", 400);
    touch("touchend");

    vi.spyOn(window, "scrollY", "get").mockReturnValue(50);
    touch("touchstart", 0);
    touch("touchmove", 400);
    touch("touchend");
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("holds the spinner open while refreshing", () => {
    const { indicator } = renderPull(true);
    expect(indicator.style.opacity).toBe("1");
    expect(indicator.querySelector("svg")).toHaveClass("animate-spin");
  });
});
