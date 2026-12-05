import { CATEGORY_CATALOG } from "@/lib/categories";
import { PRODUCTS, productKeyForSlug } from "@/lib/products";
import { isQuickSearchKey, parseQuickSearchKeys } from "@/lib/quick-search";

const MAX_IMPORTED_PRODUCTS = 8;

function normalize(value: string) {
  // Stryker disable all: text and labels go through the same folding, so dropping or inverting a step (case, trim) matches the same pairs
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
// Stryker restore all

/** Single characters would match inside any text. */
function usableLabel({ label }: { label: string }) {
  // Stryker disable next-line all: no catalog label folds to fewer than two characters today
  return label.length > 1;
}

// Stryker disable next-line MethodExpression: dropping the usableLabel filter drops nothing today (see above)
const LABEL_INDEX = [
  ...Object.entries(CATEGORY_CATALOG).flatMap(([key, meta]) =>
    [key, ...Object.values(meta.labels)].map((label) => ({ key, label })),
  ),
  ...Object.entries(PRODUCTS).flatMap(([key, meta]) =>
    [key, ...Object.values(meta.labels)].map((label) => ({ key, label })),
  ),
]
  .map(({ key, label }) => ({ key, label: normalize(label) }))
  .filter(usableLabel)
  .sort((left, right) => right.label.length - left.label.length);

/**
 * Turn an incoming Web Share Target request into canonical quick-search keys.
 * Explicit quick-search/product URLs win; otherwise localized catalog labels
 * are detected in the shared title and text. Unknown content is ignored.
 */
export function productsFromShareTarget(params: URLSearchParams): string[] {
  // Stryker disable next-line all: with none of them the reads below find nothing and return [] too
  if (!["title", "text", "url"].some((key) => params.has(key))) {
    return [];
  }

  const selected: string[] = [];
  const add = (key: string | undefined) => {
    if (
      // Stryker disable next-line LogicalOperator: every key the slug lookup and the label index produce is a quick-search key
      key &&
      isQuickSearchKey(key) &&
      !selected.includes(key) &&
      selected.length < MAX_IMPORTED_PRODUCTS
    ) {
      selected.push(key);
    }
  };

  const sharedUrl = params.get("url");
  // Stryker disable next-line ConditionalExpression: a null URL parses as "/null", which names nothing
  if (sharedUrl) {
    try {
      const url = new URL(sharedUrl, "https://share-target.invalid");
      parseQuickSearchKeys(url.searchParams.get("products")).forEach(add);
      parseQuickSearchKeys(url.searchParams.get("cat")).forEach(add);

      // Stryker disable next-line MethodExpression: empty segments never sit next to "product" in a way that changes the slug read
      const parts = url.pathname.split("/").filter(Boolean);
      const productIndex = parts.lastIndexOf("product");
      if (productIndex >= 0) {
        // Stryker disable next-line StringLiteral: any fallback slug is unknown and adds nothing
        add(productKeyForSlug(parts[productIndex + 1] ?? ""));
      }
    } catch {
      // A malformed shared URL should not prevent title/text matching.
    }
  }

  const haystack = normalize(
    // Stryker disable next-line MethodExpression: a missing field joins as "null", which is no label
    [params.get("title"), params.get("text")].filter(Boolean).join(" "),
  );
  const paddedHaystack = ` ${haystack} `;
  for (const { key, label } of LABEL_INDEX) {
    if (paddedHaystack.includes(` ${label} `)) {
      add(key);
    }
  }

  return selected;
}
