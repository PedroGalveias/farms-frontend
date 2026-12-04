"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { hasFinePointer } from "@/lib/platform";
import { prefersReducedMotion } from "@/lib/motion";
import { useMotionSignal } from "@/components/motion/useMotionSignal";

/**
 * Desktop cursor accent: a ring that follows the pointer, turns green and grows
 * over interactive elements, and becomes a labelled pill over anything carrying
 * a `data-cursor` attribute (e.g. result rows show "Open"). Enabled only for
 * fine pointers on wide viewports with motion allowed; hidden over form fields.
 *
 * It is purely ADDITIVE: the native cursor always stays visible. It used to
 * replace it (`cursor: none` across the app shell, plus a JS-drawn dot), which
 * made every pointer move depend on the main thread — the cursor itself froze
 * during hydration or a heavy re-render, read as "the site is slow" — and
 * overrode OS large/high-contrast cursors.
 */
export default function CustomCursor() {
  const [active, setActive] = useState(false);
  const [visible, setVisible] = useState(false);
  const [interactive, setInteractive] = useState(false);
  const [label, setLabel] = useState<string | null>(null);

  const ringRef = useRef<HTMLDivElement | null>(null);
  // Re-check when the OS motion preference or the in-app override flips, so
  // enabling animations from the ⌘K palette brings the cursor alive without
  // a reload (Windows machines with "Animation effects" off land here).
  const motionSignal = useMotionSignal();

  useEffect(() => {
    const check = () =>
      setActive(
        hasFinePointer(window) &&
          !prefersReducedMotion() &&
          window.innerWidth >= 1024,
      );

    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, [motionSignal]);

  // Marks the document while the accent is active (tests and the haptics lab
  // read it). It no longer hides the native cursor.
  useLayoutEffect(() => {
    if (!active) {
      return;
    }
    const root = document.documentElement;
    root.classList.add("has-custom-cursor");
    return () => root.classList.remove("has-custom-cursor");
  }, [active]);

  useEffect(() => {
    if (!active) {
      return;
    }

    const target = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    const ring = { ...target };
    let frame = 0;

    let positioned = false;
    const render = () => {
      frame = 0;
      // A light trail (0.35/frame settles in ~6 frames): the native cursor is
      // the precise pointer now, the ring only accents it.
      ring.x += (target.x - ring.x) * 0.35;
      ring.y += (target.y - ring.y) * 0.35;
      if (ringRef.current) {
        ringRef.current.style.transform = `translate3d(${ring.x}px, ${ring.y}px, 0) translate(-50%, -50%)`;
      }
      if (
        Math.abs(target.x - ring.x) > 0.1 ||
        Math.abs(target.y - ring.y) > 0.1
      ) {
        frame = requestAnimationFrame(render);
      }
    };

    const onMove = (event: PointerEvent) => {
      target.x = event.clientX;
      target.y = event.clientY;
      if (!positioned) {
        ring.x = target.x;
        ring.y = target.y;
        positioned = true;
      }
      if (!frame) frame = requestAnimationFrame(render);

      const el = event.target as HTMLElement | null;
      if (el?.closest("input, textarea, select")) {
        setVisible(false);
        return;
      }

      setVisible(true);
      const labelled = el?.closest<HTMLElement>("[data-cursor]");
      setLabel(labelled?.dataset.cursor ?? null);
      setInteractive(
        Boolean(el?.closest("a, button, [role='button'], label, summary")),
      );
    };

    const hide = () => setVisible(false);

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerdown", onMove);
    document.addEventListener("mouseleave", hide);
    window.addEventListener("blur", hide);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onMove);
      document.removeEventListener("mouseleave", hide);
      window.removeEventListener("blur", hide);
    };
  }, [active]);

  if (!active) {
    return null;
  }

  const showLabel = label !== null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[9999]"
      style={{ opacity: visible ? 1 : 0, transition: "opacity 200ms ease" }}
    >
      <div
        className={`fixed left-0 top-0 flex items-center justify-center rounded-chip font-semibold transition-[width,height,background-color,border-color,color] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
          showLabel
            ? "h-7 border-transparent bg-ink px-3 text-[11px] text-cloud"
            : interactive
              ? "h-12 w-12 border-[1.5px] border-pine bg-pine/15 text-transparent"
              : "h-8 w-8 border-[1.5px] border-ink/35 bg-transparent text-transparent"
        }`}
        ref={ringRef}
        style={showLabel ? { width: "auto" } : undefined}
      >
        {label}
      </div>
    </div>
  );
}
