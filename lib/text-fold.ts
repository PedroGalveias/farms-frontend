// A dependency-free leaf shared by every text matcher (directory filter,
// search suggestions, ⌘K, quick search). Each matcher keeps its own matching
// semantics; what they must agree on is how text is folded, so that typing
// "zurich" or "gemuse" on a Swiss keyboard-less phone finds "Zürich" and
// "Gemüse" everywhere — not only in quick search.

const NON_ASCII = /[^\u0000-\u007f]/;
const COMBINING_MARKS = /[\u0300-\u036f]/g;

/**
 * Lower-case and strip diacritics (Zürich → zurich, Genève → geneve).
 *
 * Length is NOT preserved for every input, so callers must not map indices
 * back onto the original string. ASCII input takes a fast path: most farm
 * names and queries never pay for Unicode normalisation.
 */
export function foldText(value: string): string {
  if (!NON_ASCII.test(value)) return value.toLowerCase();
  return value.normalize("NFD").replace(COMBINING_MARKS, "").toLowerCase();
}
