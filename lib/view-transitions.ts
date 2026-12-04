// The single home for View Transitions logic: the theme reveal (ThemeProvider)
// and the in-page morphs (quick-search row→sheet, FarmsPageShell). Route
// navigation deliberately does NOT use view transitions any more — a root
// transition holds the old frame until the next route commits, which made
// every hop feel slow (see docs/frontend-audit-2026-12-04-plan.md, A1).
import { flushSync } from "react-dom";
import { prefersReducedMotion } from "@/lib/motion";

type ViewTransitionDocument = Document & {
  startViewTransition?: (callback: () => void) => {
    finished: Promise<void>;
    skipTransition?: () => void;
  };
};

/** Runtime capability check (feature detection, not UA sniffing). */
export function supportsViewTransitions(): boolean {
  return (
    typeof document !== "undefined" &&
    typeof (document as ViewTransitionDocument).startViewTransition ===
      "function"
  );
}

/** Whether the user has asked for reduced motion (honouring the in-app
 *  force-motion override — see lib/motion.ts). Re-exported so existing
 *  imports keep working. */
export { prefersReducedMotion };

/** Supported *and* motion is allowed — the gate for the morph helpers below. */
export function shouldAnimateViewTransitions(): boolean {
  return supportsViewTransitions() && !prefersReducedMotion();
}

/**
 * Run a React state update inside a View Transition so the browser can morph
 * between the old and new DOM (e.g. a result row expanding into a detail
 * sheet). `flushSync` forces the update to apply synchronously so the
 * transition captures the new state. Falls back to a plain update when the API
 * is unavailable or reduced motion is requested.
 *
 * `morphEl` carries the shared `view-transition-name` only in the OLD
 * snapshot: it's named before capture and un-named inside the update, so the
 * new snapshot contains just the destination element. If both kept the name,
 * the browser would see a duplicate view-transition-name and abort the
 * transition ("Transition was aborted because of invalid state").
 */
/** How long a morph may hold the frame before the update is applied without
 *  it. A healthy transition reaches its callback within a frame or two. */
export const VIEW_TRANSITION_STALL_MS = 300;

export function runViewTransition(
  update: () => void,
  morphEl?: HTMLElement | null,
) {
  if (!shouldAnimateViewTransitions()) {
    update();
    return;
  }

  if (morphEl) {
    morphEl.style.viewTransitionName = "qs-farm";
  }

  let updated = false;
  const unname = () => {
    if (morphEl) {
      morphEl.style.viewTransitionName = "";
    }
  };
  const apply = (sync: boolean) => {
    if (updated) return;
    updated = true;
    if (sync) {
      flushSync(update);
    } else {
      update();
    }
  };

  const transition = (document as ViewTransitionDocument).startViewTransition!(
    () => {
      apply(true);
      // Clear before the NEW state is captured — the destination (e.g. the
      // detail sheet) is the only "qs-farm" in the new snapshot.
      unname();
    },
  );

  // WebKit captures the old state on the next rendering update but does not
  // always schedule one; on an idle page (nothing animating) the callback
  // then waited ~5 s and the detail sheet opened late or not at all
  // (iPad/iPhone Safari). Ask for a frame, and never let the morph hold the
  // state change hostage: the change is the point, the morph is decoration.
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => {});
  }
  const stall = window.setTimeout(() => {
    if (updated) return;
    transition.skipTransition?.();
    apply(false);
    unname();
  }, VIEW_TRANSITION_STALL_MS);

  // Backstop for aborted/skipped transitions, including one dropped without
  // its callback ever running.
  const settle = () => {
    window.clearTimeout(stall);
    unname();
    apply(false);
  };
  transition.finished.then(settle, settle);
}
