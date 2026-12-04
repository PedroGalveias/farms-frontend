"use client";

import { useEffect } from "react";
import { hasFinePointer } from "@/lib/platform";
import { prefersReducedMotion } from "@/lib/motion";
import { useMotionSignal } from "@/components/motion/useMotionSignal";

/**
 * Pointer light for the liquid-glass surfaces (fine pointers only): the
 * hovered pane gets a soft glow that follows the cursor (--glass-hover /
 * --glass-px / --glass-py, consumed by .glass::before) and fades out on leave
 * — the desktop analogue of tilting liquid glass on iOS.
 *
 * It used to react to SCROLL as well (a velocity glint sweeping every pane and
 * a counter-drift on the ambient orbs). That wrote custom properties on <html>
 * every scroll frame — a document-wide style invalidation plus a re-filter of
 * every blurred pane — and read as artificial rather than as light. Scrolling
 * now changes nothing about the material.
 *
 * Renders nothing; skipped under prefers-reduced-motion.
 */
export default function GlassLight() {
  // Re-runs the effect when the OS preference or the in-app override flips,
  // so the light comes alive (or settles) without a reload.
  const motionSignal = useMotionSignal();

  useEffect(() => {
    if (prefersReducedMotion()) {
      return;
    }

    // There is no hover on touch; mobile keeps the static glass material.
    if (!hasFinePointer(window)) {
      return;
    }

    let hovered: HTMLElement | null = null;
    let pointerRaf = 0;
    let pending: PointerEvent | null = null;

    const applyPointer = () => {
      pointerRaf = 0;
      const event = pending;
      pending = null;
      if (!event) return;

      const pane =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>(".glass")
          : null;

      if (pane !== hovered) {
        // CSS transitions the opacity, so leave/enter cross-fade smoothly.
        hovered?.style.setProperty("--glass-hover", "0");
        hovered = pane;
        hovered?.style.setProperty("--glass-hover", "1");
      }
      if (hovered) {
        const rect = hovered.getBoundingClientRect();
        // Oversized background layers position inversely, so flip the ratio —
        // this puts the glow's centre under the cursor.
        const px = (1 - (event.clientX - rect.left) / rect.width) * 100;
        const py = (1 - (event.clientY - rect.top) / rect.height) * 100;
        hovered.style.setProperty("--glass-px", px.toFixed(1));
        hovered.style.setProperty("--glass-py", py.toFixed(1));
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      pending = event;
      if (!pointerRaf) pointerRaf = requestAnimationFrame(applyPointer);
    };

    const onPointerOut = () => {
      hovered?.style.setProperty("--glass-hover", "0");
      hovered = null;
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onPointerOut);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener(
        "pointerleave",
        onPointerOut,
      );
      cancelAnimationFrame(pointerRaf);
    };
  }, [motionSignal]);

  return null;
}
