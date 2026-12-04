import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import DiscoveryPanel from "@/components/quick-search/DiscoveryPanel";
import type { QuickSearchResult } from "@/lib/quick-search";
import type { QuickSearchFarm } from "@/types/farm";
import {
  installFakeCanvas,
  installManualFrames,
  mockMatchMedia,
} from "@/test/canvas";

const REDUCED = "(prefers-reduced-motion: reduce)";

function farm(id: string, coordinates: string): QuickSearchFarm {
  return {
    id,
    name: `Farm ${id}`,
    address: "",
    canton: "BE",
    coordinates,
    categories: [],
    created_at: "2026-01-01T00:00:00Z",
  };
}

const FARMS = [
  farm("a", "46.95,7.45"),
  farm("b", "47.37,8.54"),
  farm("c", "46.20,6.15"),
  farm("d", "not-a-coordinate"),
];
const RESULTS = FARMS.slice(0, 3).map(
  (entry) => ({ farm: entry, distanceKm: 1 }) as QuickSearchResult,
);
const LOCATION = {
  coordinates: { latitude: 46.9, longitude: 7.4 },
  label: "",
};

let canvas: ReturnType<typeof installFakeCanvas>;
let frames: ReturnType<typeof installManualFrames>;
let resizeCallbacks: ResizeObserverCallback[];

beforeEach(() => {
  canvas = installFakeCanvas();
  frames = installManualFrames();
  resizeCallbacks = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        resizeCallbacks.push(callback);
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
});
afterEach(() => {
  canvas.restore();
  frames.restore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderPanel(props: Partial<Parameters<typeof DiscoveryPanel>[0]>) {
  return render(
    <LanguageProvider>
      <DiscoveryPanel
        farms={FARMS}
        location={{ coordinates: null, label: "" }}
        results={[]}
        selectedProducts={[]}
        step="location"
        {...props}
      />
    </LanguageProvider>,
  );
}

describe("DiscoveryPanel", () => {
  it("animates the dot field on a throttled frame clock", () => {
    mockMatchMedia({});
    renderPanel({});
    expect(screen.getByText("Location")).toBeInTheDocument();

    frames.step(1000);
    expect(canvas.calls).toContain("arc");
    const drawn = canvas.calls.length;
    frames.step(1010); // inside the 24fps budget: skipped
    expect(canvas.calls.length).toBe(drawn);
    frames.step(1100);
    expect(canvas.calls.length).toBeGreaterThan(drawn);
  });

  it("lights matches, rings the location and threads the nearest results", () => {
    mockMatchMedia({});
    renderPanel({
      location: LOCATION,
      results: RESULTS,
      selectedProducts: ["Früchte"],
      step: "results",
    });
    act(() => {
      resizeCallbacks.forEach((callback) =>
        callback(
          [{ contentRect: { width: 400, height: 300 } } as ResizeObserverEntry],
          {} as ResizeObserver,
        ),
      );
    });
    frames.step(1000);
    expect(canvas.calls).toContain("drawImage");
    expect(canvas.calls).toContain("quadraticCurveTo");
    expect(canvas.calls).toContain("stroke");
    expect(screen.getByText("Farm a")).toBeInTheDocument();
    expect(screen.getByText("3 farms")).toBeInTheDocument();
  });

  it("pauses while the tab is hidden and resumes when shown", () => {
    mockMatchMedia({});
    const { unmount } = renderPanel({ step: "products" });
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(frames.pending).toBe(0);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(frames.pending).toBe(1);
    unmount();
    expect(frames.pending).toBe(0);
  });

  it("draws one static frame under reduced motion and redraws on resize", () => {
    mockMatchMedia({ [REDUCED]: true });
    renderPanel({
      location: LOCATION,
      results: RESULTS,
      selectedProducts: ["Früchte"],
      step: "results",
    });
    expect(frames.pending).toBe(0);
    const drawn = canvas.calls.length;
    expect(drawn).toBeGreaterThan(0);
    act(() => {
      resizeCallbacks.forEach((callback) =>
        callback(
          [{ contentRect: { width: 400, height: 300 } } as ResizeObserverEntry],
          {} as ResizeObserver,
        ),
      );
    });
    expect(canvas.calls.length).toBeGreaterThan(drawn);
  });

  it("skips drawing while the canvas has no size", () => {
    mockMatchMedia({ [REDUCED]: true });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(0);
    renderPanel({});
    expect(canvas.calls).not.toContain("arc");
  });
});
