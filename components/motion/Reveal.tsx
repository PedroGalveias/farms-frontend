"use client";

import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ElementType,
  type ReactNode,
} from "react";
import { prefersReducedMotion } from "@/lib/motion";

interface RevealProps {
  as?: ElementType;
  children: ReactNode;
  className?: string;
  /** Stagger delay in milliseconds. */
  delay?: number;
  /** No entrance; if it turns true after mount, hidden content shows at once. */
  disabled?: boolean;
  /** Kept for call-site compatibility: a reveal only ever plays once. */
  once?: boolean;
  style?: CSSProperties;
}

/**
 * "static"  – rendered as-is, no animation (SSR, above the fold, reduced motion)
 * "hidden"  – mounted below the viewport, waiting to scroll into view
 * "shown"   – has scrolled in; the CSS transition plays once
 */
type Phase = "static" | "hidden" | "shown";

/**
 * Fades and lifts its children into place the first time they scroll into
 * view — but only for content that *starts* below the fold.
 *
 * Server HTML is always fully visible: the hidden state is applied in a layout
 * effect (before the first client paint) and only when the element's top is
 * under the viewport. Above-the-fold content therefore paints immediately and
 * can be the LCP element, instead of waiting for hydration plus a 0.9 s fade.
 * The effect runs once per mount, so re-renders (a filter change, a new list)
 * never re-arm it.
 */
export default function Reveal({
  as,
  children,
  className = "",
  delay = 0,
  disabled = false,
  style,
}: RevealProps) {
  const Component = (as ?? "div") as ElementType;
  const ref = useRef<HTMLElement | null>(null);
  const [phase, setPhase] = useState<Phase>("static");

  useLayoutEffect(() => {
    const node = ref.current;
    if (
      disabled ||
      !node ||
      typeof IntersectionObserver === "undefined" ||
      prefersReducedMotion()
    ) {
      return;
    }
    if (node.getBoundingClientRect().top < window.innerHeight) {
      return;
    }

    setPhase("hidden");
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setPhase("shown");
          observer.disconnect();
        }
      },
      { rootMargin: "0px 0px -10% 0px", threshold: 0.15 },
    );
    observer.observe(node);
    return () => observer.disconnect();
    // Mount-only by design: see the doc comment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Disabling after mount (the list changed under an armed card) shows the
  // content at once: a card fading in after a filter click reads as lag.
  const shown = disabled && phase === "hidden" ? "static" : phase;
  const revealClass =
    shown === "static"
      ? ""
      : shown === "shown"
        ? "reveal is-visible"
        : "reveal";

  return (
    <Component
      className={`${revealClass} ${className}`.trim()}
      ref={ref}
      style={
        shown === "static"
          ? style
          : { ...style, ["--reveal-delay" as string]: `${delay}ms` }
      }
    >
      {children}
    </Component>
  );
}
