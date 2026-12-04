"use client";

import { useEffect, useMemo, useRef } from "react";
import L from "leaflet";
import "leaflet.markercluster";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster/dist/MarkerCluster.css";
import { useT } from "@/components/i18n/LanguageProvider";
import { useTheme } from "@/components/theme/ThemeProvider";
import { SWITZERLAND_BOUNDS, toFarmPoints } from "@/lib/map";
import type { Farm } from "@/types/farm";

interface FarmsMapProps {
  farms: Farm[];
  onOpenFarm: (farm: Farm, sourceEl?: HTMLElement | null) => void;
  /** CSS height for the map container (default: the directory's tall view). */
  heightStyle?: string;
}

/** The viewport re-fits this long after the farm set stops changing. */
const FIT_DEBOUNCE_MS = 300;

// On-brand pin (no external image — avoids Leaflet's broken default-icon paths).
const pinIcon = L.divIcon({
  className: "farm-pin",
  html: '<span class="farm-pin__marker"><span class="farm-pin__dot"></span></span>',
  iconSize: [28, 34],
  iconAnchor: [14, 32],
});

function clusterIcon(cluster: L.MarkerCluster) {
  const count = cluster.getChildCount();
  return L.divIcon({
    className: "farm-cluster",
    html: `<span>${count}</span>`,
    iconSize: [40, 40],
  });
}

/**
 * Interactive map of farms (Leaflet + OpenStreetMap raster tiles — no API key).
 * Markers cluster at low zoom; tapping a farm opens the shared detail sheet.
 * Client-only; loaded via a dynamic import so Leaflet stays out of the initial
 * bundle.
 */
export default function FarmsMap({
  farms,
  onOpenFarm,
  heightStyle = "min(70vh, 640px)",
}: FarmsMapProps) {
  const t = useT();
  const { theme } = useTheme();
  const points = useMemo(() => toFarmPoints(farms), [farms]);
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const clusterRef = useRef<L.MarkerClusterGroup | null>(null);
  // Markers currently on the map, keyed by farm id + position (a farm that
  // moved gets a fresh marker), and the farm each one opens.
  const markersRef = useRef(new Map<string, L.Marker>());
  const farmByKeyRef = useRef(new Map<string, Farm>());
  const fitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Markers dropped from the set before a chunked add reached them. The
  // cluster's removeLayers skips a marker it does not hold yet, and its
  // pending chunk would still insert it later — a stray pin nothing tracks.
  const evictedRef = useRef(new Set<L.Layer>());
  // Keep the latest callback without re-binding every marker.
  const onOpenRef = useRef(onOpenFarm);
  useEffect(() => {
    onOpenRef.current = onOpenFarm;
  }, [onOpenFarm]);

  // Init once.
  useEffect(() => {
    if (!containerRef.current || mapRef.current) {
      return;
    }
    const map = L.map(containerRef.current, {
      scrollWheelZoom: false,
      attributionControl: true,
    });
    map.fitBounds([
      [SWITZERLAND_BOUNDS.south, SWITZERLAND_BOUNDS.west],
      [SWITZERLAND_BOUNDS.north, SWITZERLAND_BOUNDS.east],
    ]);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    const cluster = L.markerClusterGroup({
      iconCreateFunction: clusterIcon,
      showCoverageOnHover: false,
      maxClusterRadius: 50,
      // Add markers in chunks across frames so a few thousand farms don't freeze
      // the UI when the map opens or the filter set changes.
      chunkedLoading: true,
    });
    map.addLayer(cluster);
    const evicted = evictedRef.current;
    let lateRemovals: L.Layer[] = [];
    let lateTimer: ReturnType<typeof setTimeout> | null = null;
    cluster.on("layeradd", (event) => {
      const layer = (event as L.LayerEvent).layer;
      if (!evicted.delete(layer)) return;
      // Not inside the add loop that fired this: remove on the next tick.
      lateRemovals.push(layer);
      lateTimer ??= setTimeout(() => {
        lateTimer = null;
        const batch = lateRemovals;
        lateRemovals = [];
        clusterRef.current?.removeLayers(batch);
      }, 0);
    });
    mapRef.current = map;
    clusterRef.current = cluster;
    // Tiles can misrender if the container sized after init. Tracked so an
    // immediate unmount (dev StrictMode double-mount, fast nav) can't call
    // invalidateSize on a removed map.
    const sizeTimer = setTimeout(() => map.invalidateSize(), 0);
    const markers = markersRef.current;
    const farmByKey = farmByKeyRef.current;

    return () => {
      clearTimeout(sizeTimer);
      if (fitTimerRef.current) clearTimeout(fitTimerRef.current);
      if (lateTimer) clearTimeout(lateTimer);
      evicted.clear();
      markers.clear();
      farmByKey.clear();
      map.remove();
      mapRef.current = null;
      clusterRef.current = null;
    };
  }, []);

  // Sync markers with the farm set by DIFF. Typing in map view changes the set
  // on every keystroke; clearing and re-adding every marker (then re-fitting)
  // re-clustered thousands of points per character. Now only the delta is
  // touched, and the viewport fit waits for the typing to pause.
  useEffect(() => {
    const map = mapRef.current;
    const cluster = clusterRef.current;
    if (!map || !cluster) {
      return;
    }
    const current = markersRef.current;
    const farmByKey = farmByKeyRef.current;
    const nextKeys = new Set<string>();
    const added: L.Marker[] = [];
    for (const point of points) {
      const key = `${point.farm.id}@${point.latitude},${point.longitude}`;
      nextKeys.add(key);
      farmByKey.set(key, point.farm);
      const existing = current.get(key);
      if (existing) {
        // Same farm, same place — but the name may have been edited.
        if (existing.options.title !== point.farm.name) {
          existing.options.title = point.farm.name;
          existing.getElement()?.setAttribute("title", point.farm.name);
        }
        continue;
      }
      const marker = L.marker([point.latitude, point.longitude], {
        icon: pinIcon,
        title: point.farm.name,
      });
      marker.on("click", () => {
        const target = farmByKeyRef.current.get(key);
        if (target) onOpenRef.current(target, marker.getElement());
      });
      current.set(key, marker);
      added.push(marker);
    }
    const removed: L.Marker[] = [];
    for (const [key, marker] of current) {
      if (!nextKeys.has(key)) {
        removed.push(marker);
        if (!cluster.hasLayer(marker)) evictedRef.current.add(marker);
        current.delete(key);
        farmByKey.delete(key);
      }
    }
    // Bulk calls: far cheaper than per-marker add/remove, which re-clusters
    // on every insert.
    if (removed.length) cluster.removeLayers(removed);
    if (added.length) cluster.addLayers(added);

    const fit = () => {
      fitTimerRef.current = null;
      if (points.length > 0) {
        // Ensure Leaflet knows the real container size before fitting — right
        // after the map view mounts the container may not be laid out yet,
        // which would otherwise clamp the fit to maxZoom. Bounds come from the
        // points: chunked loading adds markers asynchronously, so
        // cluster.getBounds() would be incomplete right now.
        map.invalidateSize();
        map.fitBounds(
          L.latLngBounds(
            points.map((point) => [point.latitude, point.longitude]),
          ),
          { padding: [40, 40], maxZoom: 14 },
        );
      } else {
        map.fitBounds([
          [SWITZERLAND_BOUNDS.south, SWITZERLAND_BOUNDS.west],
          [SWITZERLAND_BOUNDS.north, SWITZERLAND_BOUNDS.east],
        ]);
      }
    };
    const firstFit = removed.length === 0 && added.length === current.size;
    if (fitTimerRef.current) clearTimeout(fitTimerRef.current);
    if (firstFit) {
      fit();
    } else {
      fitTimerRef.current = setTimeout(fit, FIT_DEBOUNCE_MS);
    }
  }, [points]);

  return (
    <div
      aria-label={t("map_ariaLabel", { n: points.length })}
      className={`isolate overflow-hidden rounded-card border border-line ${
        theme === "dark" ? "map-dark" : ""
      }`}
      ref={containerRef}
      role="region"
      style={{ height: heightStyle }}
    />
  );
}
