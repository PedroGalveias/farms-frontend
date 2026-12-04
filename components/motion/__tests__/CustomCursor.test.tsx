import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import CustomCursor from "@/components/motion/CustomCursor";
import { installManualFrames, mockMatchMedia } from "@/test/canvas";

const FINE = "(hover: hover) and (pointer: fine)";

beforeEach(() => {
  vi.spyOn(window, "innerWidth", "get").mockReturnValue(1280);
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

function pointer(type: string, target: Element, x = 100, y = 100) {
  const event = new MouseEvent(type, { clientX: x, clientY: y });
  Object.defineProperty(event, "target", { value: target });
  act(() => {
    window.dispatchEvent(event);
  });
}

describe("CustomCursor", () => {
  it("follows the pointer, labels data-cursor targets and hides over inputs", () => {
    mockMatchMedia({ [FINE]: true });
    const frames = installManualFrames();
    const { container, unmount } = render(<CustomCursor />);
    expect(document.documentElement).toHaveClass("has-custom-cursor");
    const overlay = container.firstElementChild as HTMLElement;
    const ring = overlay.firstElementChild as HTMLElement;

    const button = document.createElement("button");
    button.dataset.cursor = "Open";
    const input = document.createElement("input");
    const plain = document.createElement("div");
    document.body.append(button, input, plain);

    pointer("pointermove", button, 100, 100);
    expect(overlay.style.opacity).toBe("1");
    expect(screen.getByText("Open")).toBeInTheDocument();
    frames.step(16);
    expect(ring.style.transform).toContain("translate3d(100px, 100px, 0)");

    pointer("pointermove", plain, 300, 200);
    for (let index = 0; index < 40 && frames.pending > 0; index += 1) {
      frames.step(32 + index);
    }
    expect(ring.style.transform).toMatch(
      /translate3d\(29\d\.\d+px, 19\d\.\d+px/,
    );
    expect(frames.pending).toBe(0);
    expect(ring.textContent).toBe("");

    pointer("pointerdown", input);
    expect(overlay.style.opacity).toBe("0");

    pointer("pointermove", plain);
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(overlay.style.opacity).toBe("0");

    unmount();
    expect(document.documentElement).not.toHaveClass("has-custom-cursor");
  });

  it("renders nothing on touch, reduced motion or narrow windows", () => {
    mockMatchMedia({});
    const { container, unmount } = render(<CustomCursor />);
    expect(container).toBeEmptyDOMElement();
    unmount();

    mockMatchMedia({ [FINE]: true });
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(800);
    const narrow = render(<CustomCursor />);
    expect(narrow.container).toBeEmptyDOMElement();
  });
});
