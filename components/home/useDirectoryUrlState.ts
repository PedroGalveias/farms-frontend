"use client";

import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  useTransition,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  directoryUrlParams,
  needsServerNavigation,
  parseDirectoryParams,
  serializeDirectoryParams,
  type DirectoryParams,
} from "@/lib/directory-params";

/** How long the URL waits after the last keystroke before mirroring the search. */
export const SEARCH_URL_DEBOUNCE_MS = 250;

type Updater<T> = T | ((current: T) => T);

export type DirectoryParamsAction =
  | {
      type: "set";
      key: keyof DirectoryParams;
      value: Updater<DirectoryParams[keyof DirectoryParams]>;
    }
  /** Take every field from a URL or a server payload. */
  | { type: "adopt"; params: DirectoryParams }
  /** Clear the filters; sort, match mode and view are preferences and stay. */
  | { type: "resetFilters" };

const PARAM_KEYS = [
  "searchTerm",
  "selectedCanton",
  "selectedCategories",
  "categoryMatchMode",
  "sortOption",
  "radiusKm",
  "viewMode",
] as const satisfies readonly (keyof DirectoryParams)[];

/**
 * Keep the previous object when nothing changed, as seven separate `useState`
 * setters did: a field set to its current value must not re-render.
 */
function merge(
  state: DirectoryParams,
  patch: Partial<DirectoryParams>,
): DirectoryParams {
  const next = { ...state, ...patch };
  return PARAM_KEYS.every((key) => Object.is(state[key], next[key]))
    ? state
    : next;
}

export function directoryParamsReducer(
  state: DirectoryParams,
  action: DirectoryParamsAction,
): DirectoryParams {
  switch (action.type) {
    case "set": {
      const value =
        typeof action.value === "function"
          ? (
              action.value as (
                current: DirectoryParams[keyof DirectoryParams],
              ) => DirectoryParams[keyof DirectoryParams]
            )(state[action.key])
          : action.value;
      return merge(state, { [action.key]: value });
    }
    case "adopt":
      return merge(state, action.params);
    case "resetFilters":
      return merge(state, {
        searchTerm: "",
        selectedCanton: "all",
        selectedCategories: [],
        radiusKm: null,
      });
  }
}

function liveParams(): DirectoryParams {
  return parseDirectoryParams(new URLSearchParams(window.location.search));
}

/**
 * The directory's filters and their URL. This hook is the only owner of the
 * URL: it seeds from the server-parsed params, adopts Back/Forward and
 * same-route navigations, mirrors local edits into the address bar (debouncing
 * search-only edits), and hands a filter the narrowed server payload cannot
 * serve to a server navigation instead.
 *
 * `hydrated` gates URL writes until the client has taken over; `hasOrigin`
 * says whether a radius in the URL currently means anything.
 */
export function useDirectoryUrlState({
  initialParams,
  isNarrowed,
  hydrated,
  hasOrigin,
}: {
  initialParams: DirectoryParams;
  isNarrowed: boolean;
  hydrated: boolean;
  hasOrigin: boolean;
}) {
  const router = useRouter();
  const [params, dispatch] = useReducer(directoryParamsReducer, initialParams);
  const [isRefreshing, startRefreshTransition] = useTransition();
  const [isNavigating, startNavigationTransition] = useTransition();
  // Last server params object reconciled against, and the canonical key of this
  // hook's own in-flight navigation/refresh. State (not refs): read during render.
  const [serverParams, setServerParams] = useState(initialParams);
  const [requestedKey, setRequestedKey] = useState<string | null>(null);
  const localKey = serializeDirectoryParams(
    parseDirectoryParams(directoryUrlParams(params, hasOrigin)),
  );
  // Adjust state during render when the server delivers a new params object, so
  // a commit never renders new rows through old filters.
  if (initialParams !== serverParams) {
    setServerParams(initialParams);
    const incomingKey = serializeDirectoryParams(initialParams);
    if (incomingKey === requestedKey) {
      // Our own commit: keep newer local edits.
      setRequestedKey(null);
    } else if (incomingKey !== localKey) {
      // External navigation (incl. a Link to the same server URL).
      setRequestedKey(null);
      dispatch({ type: "adopt", params: initialParams });
    } // else: equal-params refresh/commit — nothing to adopt, no busy frame
  }
  // The payload cannot serve the local filters: exactly the condition under which
  // the URL effect navigates. Show loading instead of filtering the wrong rows.
  const awaitingServer =
    isNarrowed && needsServerNavigation(initialParams, params);
  const isUpdating = isNavigating || awaitingServer;

  // The canonical key of the last query this hook wrote itself (history write or
  // owned navigation). Only effects read and write it.
  const lastOwnQueryRef = useRef<string | null>(null);

  // ── Debounced search → URL ───────────────────────────────────────────────
  // Every history.replaceState is patched by Next into a router-state update
  // that re-renders every useSearchParams consumer, so writing the URL on each
  // keystroke made typing pay for a router update per character. Search-only
  // changes are written SEARCH_URL_DEBOUNCE_MS after the last keystroke;
  // every other filter still writes immediately (and carries the latest
  // search with it).
  //  - FLUSH on focusout (a click on a link blurs the input first, so the
  //    page we leave has the query) and on Enter.
  //  - CANCEL, never flush, on popstate and unmount: flushing there would
  //    overwrite the entry Back returned to, or the page we navigated to.
  const pendingSearchWriteRef = useRef<{
    timer: ReturnType<typeof setTimeout>;
    href: string;
    key: string;
    /** The entry it was scheduled for; a write never lands on another. */
    pathname: string;
  } | null>(null);
  const cancelSearchWrite = useCallback(() => {
    if (pendingSearchWriteRef.current) {
      clearTimeout(pendingSearchWriteRef.current.timer);
      pendingSearchWriteRef.current = null;
    }
  }, []);
  const flushSearchWrite = useCallback(() => {
    const pending = pendingSearchWriteRef.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingSearchWriteRef.current = null;
    // Belt and braces for the cancel paths: if the visitor is no longer on
    // the page the write was meant for, it is stale — drop it.
    if (window.location.pathname !== pending.pathname) return;
    lastOwnQueryRef.current = pending.key;
    window.history.replaceState(null, "", pending.href);
  }, []);

  // Keep filters in sync with Back/Forward via popstate.
  //
  // There is no mount-time read: the server component parses the same query
  // string through parseDirectoryParams and seeds the state above, so the first
  // render is already correct. While an effect owned the *initial* read, the
  // server had no idea a filter was requested, so a shared /?canton=BE link
  // painted "3155 farms" for ~400ms before the browser corrected it to 727.
  useEffect(() => {
    const applyFromUrl = () =>
      dispatch({ type: "adopt", params: liveParams() });

    // Back/Forward restored a history entry: a debounced search write still
    // pending from before would overwrite the entry we just landed on.
    // CAPTURE phase: Next's router handles popstate too, and a bubble-phase
    // listener here was observed not to run before the route unmounted (the
    // input's removal then fired focusout, and the "flush" wrote the old
    // query onto the entry Back had just restored).
    const cancelPendingWrite = () => cancelSearchWrite();
    window.addEventListener("popstate", cancelPendingWrite, true);
    window.addEventListener("popstate", applyFromUrl);
    return () => {
      window.removeEventListener("popstate", cancelPendingWrite, true);
      window.removeEventListener("popstate", applyFromUrl);
    };
  }, [cancelSearchWrite]);

  // Next can serve a same-route navigation (e.g. a Link to "/" after typing
  // made the URL "/?q=…") from its cached payload: `initialParams` keeps its
  // identity and the render-phase adoption above never fires. The URL itself
  // still changes, so adopt any query that is live and not our own write.
  // FarmsPageShell renders inside the page's dynamic Suspense boundary, so
  // reading search params here does not affect the prerendered shell.
  const urlQuery = useSearchParams().toString();
  const seenQueryRef = useRef(urlQuery);
  useEffect(() => {
    if (urlQuery === seenQueryRef.current) return;
    seenQueryRef.current = urlQuery;
    const next = parseDirectoryParams(new URLSearchParams(urlQuery));
    const incomingKey = serializeDirectoryParams(next);
    const liveKey = serializeDirectoryParams(liveParams());
    // A stale echo of an earlier write, or our own write: nothing to adopt.
    if (incomingKey !== liveKey || incomingKey === lastOwnQueryRef.current) {
      return;
    }
    // Defer setState out of the effect body (repo lint: no sync setState here).
    queueMicrotask(() => dispatch({ type: "adopt", params: next }));
  }, [urlQuery]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Enter") flushSearchWrite();
    };
    document.addEventListener("focusout", flushSearchWrite, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("focusout", flushSearchWrite, true);
      document.removeEventListener("keydown", onKeyDown, true);
      cancelSearchWrite();
    };
  }, [flushSearchWrite, cancelSearchWrite]);

  // Mirror the active filters into the URL (shareable, Back-button friendly).
  // A full initial directory can keep this client-side. A server-narrowed
  // initial directory cannot: reset or switching facets may need farms that
  // are not in the payload, so navigate and let the server fetch the new
  // candidate set.
  useEffect(() => {
    if (!hydrated || isRefreshing || isNavigating) {
      return;
    }
    const urlParams = directoryUrlParams(params, hasOrigin);
    const nextKey = serializeDirectoryParams(parseDirectoryParams(urlParams));
    const query = urlParams.toString();
    const href = `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const needsNavigation =
      isNarrowed && needsServerNavigation(initialParams, params);
    // A newer state supersedes any pending search write.
    cancelSearchWrite();
    if (href === current && !needsNavigation) {
      return;
    }

    if (!needsNavigation) {
      const live = liveParams();
      const onlySearchChanged =
        live.searchTerm !== params.searchTerm &&
        directoryUrlParams(
          { ...params, searchTerm: live.searchTerm },
          hasOrigin,
        ).toString() === window.location.search.replace(/^\?/, "");
      if (onlySearchChanged) {
        pendingSearchWriteRef.current = {
          href,
          key: nextKey,
          pathname: window.location.pathname,
          timer: setTimeout(flushSearchWrite, SEARCH_URL_DEBOUNCE_MS),
        };
        return;
      }
    }

    lastOwnQueryRef.current = nextKey;
    if (needsNavigation) {
      // Record ownership as an urgent update BEFORE the navigation; an update made
      // inside the transition can stay pending until the payload commits (verified).
      queueMicrotask(() => {
        setRequestedKey(nextKey);
        startNavigationTransition(() =>
          router.replace(href, { scroll: false }),
        );
      });
    } else {
      window.history.replaceState(null, "", href);
    }
  }, [
    hydrated,
    isRefreshing,
    isNavigating,
    initialParams,
    params,
    hasOrigin,
    isNarrowed,
    router,
    cancelSearchWrite,
    flushSearchWrite,
  ]);

  const refreshDirectory = useCallback(() => {
    setRequestedKey(serializeDirectoryParams(liveParams()));
    startRefreshTransition(async () => {
      try {
        await fetch("/api/farms/refresh", { method: "POST" });
      } catch {
        // Cache invalidation is best effort; router.refresh remains the
        // offline-safe fallback when the request cannot reach the server.
      } finally {
        router.refresh();
      }
    });
  }, [router]);

  return {
    params,
    dispatch,
    isRefreshing,
    isNavigating,
    isUpdating,
    refreshDirectory,
  };
}
