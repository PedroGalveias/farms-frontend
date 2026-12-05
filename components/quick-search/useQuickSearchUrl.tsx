"use client";

import { useCallback, useEffect, useRef, type Dispatch } from "react";
import { useSearchParams } from "next/navigation";
import { productsFromShareTarget } from "@/lib/share-target";
import {
  parseQuickSearchKeys,
  readLastQuickSearch,
  type QuickSearchMatchMode,
} from "@/lib/quick-search";
import type { QuickSearchAction } from "./quickSearchReducer";

/** Share-target parameters: consumed once, never left in the URL. */
const SHARE_PARAMS = ["title", "text", "url"] as const;

/** Canonical form of a selection as it appears in the URL. */
function selectionSignature(
  products: string[],
  matchMode: QuickSearchMatchMode,
): string {
  return `${products.join(",")}|${
    products.length > 0 && matchMode === "any" ? "any" : "all"
  }`;
}

function replaceQuery(params: URLSearchParams) {
  const query = params.toString();
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${query ? `?${query}` : ""}`,
  );
}

/**
 * The quick search's URL: products and match mode only — location never
 * enters the URL.
 *
 *  - On mount, a `?products=` deep link, a share-target payload, the
 *    `?resume=1` PWA shortcut or a stored previous search seeds the deck.
 *  - Every selection change is mirrored with replaceState, so a search is
 *    shareable and Back-button friendly.
 *  - The returned `adoptUrlSelection` takes a later same-route navigation;
 *    render {@link QuickSearchUrlSync} with it.
 */
export function useQuickSearchUrl({
  selectedProducts,
  matchMode,
  dispatch,
}: {
  selectedProducts: string[];
  matchMode: QuickSearchMatchMode;
  dispatch: Dispatch<QuickSearchAction>;
}) {
  // Gates URL writes until state has hydrated from the URL on mount.
  const urlHydratedRef = useRef(false);
  // The selection this hook last mirrored into the URL, so its own writes are
  // not mistaken for an incoming navigation.
  const lastWrittenSelectionRef = useRef<string | null>(null);

  // Deep link (e.g. the home "in season" card): ?products=Key1,Key2 pre-selects
  // those keys — each may be a category group OR a specific product
  // (subcategory). An optional ?match=any sets the match mode (seasonal links
  // use "any" so a broad in-season selection still returns farms).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get("products");
    const keys = parseQuickSearchKeys(raw);
    const sharedKeys = raw ? [] : productsFromShareTarget(params);
    const stored = readLastQuickSearch();

    // Defer out of the effect body (repo lint: no sync setState in effects).
    queueMicrotask(() => {
      if (keys.length > 0) {
        dispatch({
          type: "openDeepLink",
          selection: {
            products: keys,
            matchMode: params.get("match") === "any" ? "any" : "all",
          },
        });
      } else if (sharedKeys.length > 0) {
        dispatch({ type: "openShared", products: sharedKeys });
      } else if (params.get("resume") === "1" && stored) {
        // The "Repeat last search" PWA shortcut: jump straight to results.
        dispatch({ type: "resume", selection: stored });
      } else if (stored) {
        dispatch({ type: "offerResume", selection: stored });
      }
      if (SHARE_PARAMS.some((key) => params.has(key))) {
        for (const key of SHARE_PARAMS) params.delete(key);
        replaceQuery(params);
      }
      // The URL this reader just consumed is not a navigation. QuickSearchUrlSync
      // sits behind Suspense and can first report it AFTER this point; without
      // this, that report was adopted as a new selection — an empty one on a
      // plain visit, which moved a fresh deck to Products (and would wipe
      // products shared into the app).
      lastWrittenSelectionRef.current = selectionSignature(
        keys,
        keys.length > 0 && params.get("match") === "any" ? "any" : "all",
      );
      urlHydratedRef.current = true;
    });
  }, [dispatch]);

  // Mirror the selection into the URL. replaceState keeps it client-side.
  useEffect(() => {
    if (!urlHydratedRef.current) {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    for (const key of ["products", "match", "resume", ...SHARE_PARAMS]) {
      params.delete(key);
    }
    if (selectedProducts.length > 0) {
      params.set("products", selectedProducts.join(","));
      if (matchMode === "any") {
        params.set("match", "any");
      }
    }
    // Record the parsed form of this write: that is what the URL echo will
    // parse back to, so keys the reader drops (e.g. raw backend groups) are
    // not mistaken for an external change and reverted.
    lastWrittenSelectionRef.current = selectionSignature(
      parseQuickSearchKeys(selectedProducts.join(",")),
      matchMode,
    );
    replaceQuery(params);
  }, [matchMode, selectedProducts]);

  // A later navigation to this same route (the ⌘K product links, Back and
  // Forward) changes the URL without remounting, and the mount-time reader
  // above never sees it. Adopt it with replacement semantics: whatever the URL
  // now says is the selection, and an absent value clears it. The stored last
  // search is only an entry-time fallback, never applied here.
  const adoptUrlSelection = useCallback(
    (rawProducts: string | null, rawMatch: string | null) => {
      if (!urlHydratedRef.current) return;
      // A deferred router can deliver an observation the URL has already moved
      // past (e.g. an echo of an earlier write); only adopt the live URL.
      const live = new URLSearchParams(window.location.search);
      if (
        live.get("products") !== rawProducts ||
        live.get("match") !== rawMatch
      )
        return;
      const products = parseQuickSearchKeys(rawProducts);
      const matchMode: QuickSearchMatchMode =
        products.length > 0 && rawMatch === "any" ? "any" : "all";
      const signature = selectionSignature(products, matchMode);
      if (signature === lastWrittenSelectionRef.current) return;
      lastWrittenSelectionRef.current = signature;
      dispatch({ type: "adoptUrl", selection: { products, matchMode } });
    },
    [dispatch],
  );

  return { adoptUrlSelection };
}

/**
 * Reports `products` / `match` whenever the URL's values change.
 *
 * Its own component, rendered inside Suspense: useSearchParams suspends while
 * prerendering, and isolating it keeps the whole experience in the static
 * shell.
 */
export function QuickSearchUrlSync({
  onChange,
}: {
  onChange: (products: string | null, match: string | null) => void;
}) {
  const searchParams = useSearchParams();
  const products = searchParams.get("products");
  const match = searchParams.get("match");
  useEffect(() => {
    onChange(products, match);
  }, [match, onChange, products]);
  return null;
}
