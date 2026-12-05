import {
  MAX_QUICK_SEARCH_KEYS,
  type QuickSearchMatchMode,
} from "@/lib/quick-search";

export type QuickSearchStep = "location" | "products" | "results";

export interface QuickSearchSelection {
  matchMode: QuickSearchMatchMode;
  products: string[];
}

/** The quick-search deck: where the visitor is, and what they picked. */
export interface QuickSearchState {
  step: QuickSearchStep;
  selectedProducts: string[];
  matchMode: QuickSearchMatchMode;
  /** Bumped on every arrival at results, so the reveal animation replays. */
  resultsVisit: number;
  /** A stored previous search, offered as a one-tap resume chip. */
  resumable: QuickSearchSelection | null;
}

export type QuickSearchAction =
  /** The visitor moved to another step of the deck. */
  | { type: "goTo"; step: QuickSearchStep }
  | { type: "toggleProduct"; product: string }
  | { type: "clearSelection" }
  | { type: "setMatchMode"; matchMode: QuickSearchMatchMode }
  /** `?products=` deep link (e.g. the home "in season" card). */
  | { type: "openDeepLink"; selection: QuickSearchSelection }
  /** Products shared into the app: review them before any search runs. */
  | { type: "openShared"; products: string[] }
  /** Offer a stored previous search as a chip. */
  | { type: "offerResume"; selection: QuickSearchSelection }
  /** Run a previous search straight away (the chip, or the PWA shortcut). */
  | { type: "resume"; selection: QuickSearchSelection }
  | { type: "startOver" }
  /** A later navigation to this route changed `products` / `match`. */
  | { type: "adoptUrl"; selection: QuickSearchSelection };

export const INITIAL_QUICK_SEARCH_STATE: QuickSearchState = {
  step: "location",
  selectedProducts: [],
  matchMode: "all",
  resultsVisit: 0,
  resumable: null,
};

/** Move to `step`; arriving at results replays its reveal. */
function goTo(
  state: QuickSearchState,
  step: QuickSearchStep,
): QuickSearchState {
  if (step === state.step) return state;
  return {
    ...state,
    step,
    resultsVisit:
      step === "results" ? state.resultsVisit + 1 : state.resultsVisit,
  };
}

export function quickSearchReducer(
  state: QuickSearchState,
  action: QuickSearchAction,
): QuickSearchState {
  switch (action.type) {
    case "goTo":
      return goTo(state, action.step);

    case "toggleProduct": {
      const { product } = action;
      const current = state.selectedProducts;
      if (current.includes(product)) {
        return {
          ...state,
          resumable: null,
          selectedProducts: current.filter((value) => value !== product),
        };
      }
      // Cap at selection time: a key past the URL limit would be dropped by
      // the URL echo and rewrite the selection. Removing a key always works.
      if (current.length >= MAX_QUICK_SEARCH_KEYS) return state;
      return {
        ...state,
        resumable: null,
        selectedProducts: [...current, product],
      };
    }

    case "clearSelection":
      return { ...state, selectedProducts: [] };

    case "setMatchMode":
      return { ...state, matchMode: action.matchMode };

    case "openDeepLink":
      return {
        ...state,
        selectedProducts: action.selection.products,
        matchMode: action.selection.matchMode,
      };

    case "openShared":
      // Location is deliberately never inferred from someone else's share
      // payload, so the visitor lands on products to review the items.
      return { ...state, selectedProducts: action.products, step: "products" };

    case "offerResume":
      return { ...state, resumable: action.selection };

    case "resume":
      return goTo(
        {
          ...state,
          selectedProducts: action.selection.products,
          matchMode: action.selection.matchMode,
          resumable: null,
        },
        "results",
      );

    case "startOver":
      return goTo(
        { ...state, selectedProducts: [], matchMode: "all" },
        "location",
      );

    case "adoptUrl": {
      const { products, matchMode } = action.selection;
      return {
        ...state,
        selectedProducts: products,
        matchMode,
        resumable: null,
        // Results without products are meaningless; and an adopted selection
        // sends a visitor on the products step back to the start of the deck.
        step:
          products.length === 0
            ? "products"
            : state.step === "products"
              ? "location"
              : state.step,
        resultsVisit: state.resultsVisit + 1,
      };
    }
  }
}
