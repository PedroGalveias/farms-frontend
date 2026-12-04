import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import Magnetic from "@/components/motion/Magnetic";
import { mockMatchMedia } from "@/test/canvas";

const FINE = "(hover: hover) and (pointer: fine)";

afterEach(() => {
  vi.restoreAllMocks();
});

function renderMagnet() {
  render(
    <Magnetic strength={0.5}>
      <button type="button">Go</button>
    </Magnetic>,
  );
  const node = screen.getByRole("button").parentElement as HTMLElement;
  vi.spyOn(node, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    width: 100,
    height: 40,
  } as DOMRect);
  return node;
}

describe("Magnetic", () => {
  it("pulls toward a fine pointer and springs back on leave", () => {
    mockMatchMedia({ [FINE]: true });
    const node = renderMagnet();
    fireEvent.pointerMove(node, { clientX: 70, clientY: 30 });
    expect(node.style.transform).toBe("translate(10px, 5px)");
    fireEvent.pointerLeave(node);
    expect(node.style.transform).toBe("translate(0, 0)");
  });

  it("stays put for touch and reduced motion", () => {
    mockMatchMedia({ [FINE]: true, "(prefers-reduced-motion: reduce)": true });
    const node = renderMagnet();
    fireEvent.pointerMove(node, { clientX: 70, clientY: 30 });
    expect(node.style.transform).toBe("");
  });
});
