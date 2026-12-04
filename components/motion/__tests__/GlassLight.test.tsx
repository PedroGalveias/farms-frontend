import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import GlassLight from "@/components/motion/GlassLight";
import { installManualFrames, mockMatchMedia } from "@/test/canvas";

const FINE = "(hover: hover) and (pointer: fine)";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

function pane() {
  const glass = document.createElement("div");
  glass.className = "glass";
  const inner = document.createElement("span");
  glass.append(inner);
  document.body.append(glass);
  vi.spyOn(glass, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    width: 200,
    height: 100,
  } as DOMRect);
  return { glass, inner };
}

function move(target: Element, clientX: number, clientY: number) {
  const event = new MouseEvent("pointermove", { clientX, clientY });
  Object.defineProperty(event, "target", { value: target });
  window.dispatchEvent(event);
}

describe("GlassLight", () => {
  it("tracks the pointer over a glass pane once per frame", () => {
    mockMatchMedia({ [FINE]: true });
    const frames = installManualFrames();
    const { glass, inner } = pane();
    const { unmount } = render(<GlassLight />);

    move(inner, 50, 25);
    move(inner, 150, 75);
    expect(frames.pending).toBe(1);
    frames.step(16);
    expect(glass.style.getPropertyValue("--glass-hover")).toBe("1");
    expect(glass.style.getPropertyValue("--glass-px")).toBe("25.0");
    expect(glass.style.getPropertyValue("--glass-py")).toBe("25.0");

    move(document.body, 1, 1);
    frames.step(32);
    expect(glass.style.getPropertyValue("--glass-hover")).toBe("0");

    move(inner, 10, 10);
    frames.step(48);
    document.documentElement.dispatchEvent(new Event("pointerleave"));
    expect(glass.style.getPropertyValue("--glass-hover")).toBe("0");

    unmount();
    move(inner, 10, 10);
    expect(frames.pending).toBe(0);
  });

  it.each([
    [
      "reduced motion",
      { [FINE]: true, "(prefers-reduced-motion: reduce)": true },
    ],
    ["a coarse pointer", {}],
  ])("stays inert under %s", (_label, media) => {
    mockMatchMedia(media);
    const frames = installManualFrames();
    const { inner } = pane();
    render(<GlassLight />);
    move(inner, 10, 10);
    expect(frames.pending).toBe(0);
  });
});
