import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Farm } from "@/types/farm";

// Leaflet needs a real layout engine; a recording fake is enough to assert
// WHICH layer operations the component performs per farm-set change.
const cluster = vi.hoisted(() => ({
  addLayers: vi.fn(),
  removeLayers: vi.fn(),
  clearLayers: vi.fn(),
  hasLayer: vi.fn<(layer?: unknown) => boolean>(() => true),
  on: vi.fn(),
}));
const map = vi.hoisted(() => ({
  fitBounds: vi.fn(),
  invalidateSize: vi.fn(),
  addLayer: vi.fn(),
  remove: vi.fn(),
}));

const markerElement = vi.hoisted(() => ({ setAttribute: vi.fn() }));

vi.mock("leaflet", () => {
  const L = {
    divIcon: vi.fn(() => ({})),
    map: vi.fn(() => map),
    tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
    markerClusterGroup: vi.fn(() => cluster),
    marker: vi.fn((latLng: [number, number], options: object) => ({
      latLng,
      options: { ...options },
      on: vi.fn(),
      getElement: vi.fn(() => markerElement),
    })),
    latLngBounds: vi.fn((points: unknown) => points),
  };
  return { default: L };
});
vi.mock("leaflet.markercluster", () => ({}));
vi.mock("leaflet/dist/leaflet.css", () => ({}));
vi.mock("leaflet.markercluster/dist/MarkerCluster.css", () => ({}));
vi.mock("@/components/theme/ThemeProvider", () => ({
  useTheme: () => ({ theme: "light" }),
}));
vi.mock("@/components/i18n/LanguageProvider", () => ({
  useT: () => (key: string) => key,
}));

import FarmsMap from "@/components/FarmsMap";

function farm(id: string, lat = 46.9, lng = 7.4): Farm {
  return {
    id,
    name: `Farm ${id}`,
    address: "",
    canton: "BE",
    coordinates: `${lat},${lng}`,
    categories: [],
    created_at: "2026-01-01T00:00:00Z",
    updated_at: null,
  };
}

const A = farm("a", 46.1, 7.1);
const B = farm("b", 46.2, 7.2);
const C = farm("c", 46.3, 7.3);

beforeEach(() => {
  vi.useFakeTimers();
  for (const fn of [...Object.values(cluster), ...Object.values(map)]) {
    fn.mockClear();
  }
  cluster.hasLayer.mockImplementation(() => true);
  markerElement.setAttribute.mockClear();
});
afterEach(() => vi.useRealTimers());

const noop = () => {};

describe("FarmsMap marker sync (A4c)", () => {
  it("adds every marker and fits once on first render", () => {
    render(<FarmsMap farms={[A, B, C]} onOpenFarm={noop} />);
    expect(cluster.addLayers).toHaveBeenCalledTimes(1);
    expect(cluster.addLayers.mock.calls[0]![0]).toHaveLength(3);
    // Init fits Switzerland, then the points fit immediately (no debounce on
    // the first sync).
    expect(map.fitBounds).toHaveBeenCalledTimes(2);
    expect(map.fitBounds.mock.calls[1]![0]).toHaveLength(3);
  });

  it("only touches the delta when the farm set changes", () => {
    const { rerender } = render(
      <FarmsMap farms={[A, B, C]} onOpenFarm={noop} />,
    );
    cluster.addLayers.mockClear();

    // Narrow (typing): only removals.
    rerender(<FarmsMap farms={[A]} onOpenFarm={noop} />);
    expect(cluster.clearLayers).not.toHaveBeenCalled();
    expect(cluster.removeLayers).toHaveBeenCalledTimes(1);
    expect(cluster.removeLayers.mock.calls[0]![0]).toHaveLength(2);
    expect(cluster.addLayers).not.toHaveBeenCalled();

    // Widen (backspace): only the two that came back.
    rerender(<FarmsMap farms={[A, B, C]} onOpenFarm={noop} />);
    expect(cluster.addLayers).toHaveBeenCalledTimes(1);
    expect(cluster.addLayers.mock.calls[0]![0]).toHaveLength(2);
    expect(cluster.clearLayers).not.toHaveBeenCalled();
  });

  it("does nothing to the layers for an identical set", () => {
    const { rerender } = render(<FarmsMap farms={[A, B]} onOpenFarm={noop} />);
    cluster.addLayers.mockClear();
    rerender(<FarmsMap farms={[B, A]} onOpenFarm={noop} />);
    expect(cluster.addLayers).not.toHaveBeenCalled();
    expect(cluster.removeLayers).not.toHaveBeenCalled();
  });

  it("debounces the viewport fit while the set keeps changing", () => {
    const { rerender } = render(
      <FarmsMap farms={[A, B, C]} onOpenFarm={noop} />,
    );
    map.fitBounds.mockClear();
    rerender(<FarmsMap farms={[A, B]} onOpenFarm={noop} />);
    rerender(<FarmsMap farms={[A]} onOpenFarm={noop} />);
    act(() => vi.advanceTimersByTime(299));
    expect(map.fitBounds).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(map.fitBounds).toHaveBeenCalledTimes(1);
  });

  it("re-creates the marker for a farm that moved", () => {
    const { rerender } = render(<FarmsMap farms={[A]} onOpenFarm={noop} />);
    cluster.addLayers.mockClear();
    rerender(<FarmsMap farms={[farm("a", 47, 8)]} onOpenFarm={noop} />);
    expect(cluster.removeLayers.mock.calls[0]![0]).toHaveLength(1);
    expect(cluster.addLayers.mock.calls[0]![0]).toHaveLength(1);
  });

  it("refreshes a kept marker's title when the farm is renamed", () => {
    const { rerender } = render(<FarmsMap farms={[A]} onOpenFarm={noop} />);
    cluster.addLayers.mockClear();
    rerender(
      <FarmsMap farms={[{ ...A, name: "Renamed" }]} onOpenFarm={noop} />,
    );
    expect(cluster.addLayers).not.toHaveBeenCalled();
    expect(markerElement.setAttribute).toHaveBeenCalledWith("title", "Renamed");
  });

  it("removes a marker a pending chunked add inserts after it was dropped", () => {
    const { rerender } = render(
      <FarmsMap farms={[A, B, C]} onOpenFarm={noop} />,
    );
    const [bMarker] = cluster.addLayers.mock.calls[0]![0].filter(
      (m: { options: { title: string } }) => m.options.title === "Farm b",
    );
    const onLayerAdd = cluster.on.mock.calls.find(
      ([type]) => type === "layeradd",
    )![1] as (event: { layer: unknown }) => void;

    // B's chunk has not run yet when the filter drops it.
    cluster.hasLayer.mockImplementation((m: unknown) => m !== bMarker);
    rerender(<FarmsMap farms={[A, C]} onOpenFarm={noop} />);
    cluster.removeLayers.mockClear();

    // The pending chunk now inserts B anyway.
    onLayerAdd({ layer: bMarker });
    act(() => vi.advanceTimersByTime(0));
    expect(cluster.removeLayers).toHaveBeenCalledWith([bMarker]);

    // A marker that was never dropped is left alone.
    cluster.removeLayers.mockClear();
    onLayerAdd({ layer: {} });
    act(() => vi.advanceTimersByTime(0));
    expect(cluster.removeLayers).not.toHaveBeenCalled();
  });
});
