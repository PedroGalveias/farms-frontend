"use client";

import { useCallback, useEffect, useState } from "react";
import type { Farm } from "@/types/farm";

interface DirectoryPayload {
  farms: Farm[];
  /** False when the server's walk stopped early (the `data_partial` banner). */
  complete: boolean;
}

/**
 * Reads a `GET /api/farms` body. A bare array is what the route returned
 * before it carried `complete`; a service worker can still hold one.
 */
function parseDirectoryPayload(body: unknown): DirectoryPayload | null {
  if (Array.isArray(body)) return { farms: body as Farm[], complete: true };
  if (body && typeof body === "object") {
    const { farms, complete } = body as Partial<DirectoryPayload>;
    if (Array.isArray(farms)) return { farms, complete: complete !== false };
  }
  return null;
}

type FullDirectoryStatus = "idle" | "loading" | "ready" | "failed";

interface FullDirectoryState {
  status: FullDirectoryStatus;
  farms: Farm[] | null;
  complete: boolean;
}

/**
 * The whole directory, fetched after hydration (audit A5): the server renders
 * only the first page of results, and everything past it — other filters,
 * "Load more", the map — needs the full list.
 *
 * `reload` asks again past any shared cache (after a refresh or a new farm).
 * A failed reload keeps the list already loaded.
 */
export function useFullDirectory(enabled: boolean) {
  const [state, setState] = useState<FullDirectoryState>({
    status: enabled ? "loading" : "idle",
    farms: null,
    complete: true,
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const url = attempt === 0 ? "/api/farms" : `/api/farms?fresh=${Date.now()}`;
    fetch(url, { signal: controller.signal })
      .then(async (response) => {
        const payload = response.ok
          ? parseDirectoryPayload(await response.json())
          : null;
        if (!payload) throw new Error(`Directory fetch: ${response.status}`);
        setState({
          status: "ready",
          farms: payload.farms,
          complete: payload.complete,
        });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setState((current) => ({
          ...current,
          status: current.farms ? "ready" : "failed",
        }));
      });
    return () => controller.abort();
  }, [enabled, attempt]);

  const reload = useCallback(() => {
    setState((current) =>
      current.farms ? current : { ...current, status: "loading" },
    );
    setAttempt((count) => count + 1);
  }, []);

  return { ...state, reload };
}
