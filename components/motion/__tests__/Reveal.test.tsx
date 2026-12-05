import { renderToString } from "react-dom/server";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Reveal from "@/components/motion/Reveal";

type IOCallback = (entries: Array<{ isIntersecting: boolean }>) => void;
let observers: Array<{ cb: IOCallback; disconnect: () => void }> = [];
const realIO = globalThis.IntersectionObserver;
const realMatchMedia = window.matchMedia;
const realRect = HTMLElement.prototype.getBoundingClientRect;

function placeAt(top: number) {
  HTMLElement.prototype.getBoundingClientRect = function () {
    return {
      top,
      bottom: top + 100,
      left: 0,
      right: 0,
      width: 0,
      height: 100,
      x: 0,
      y: top,
      toJSON() {},
    } as DOMRect;
  };
}

function setReducedMotion(reduce: boolean) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: reduce && query.includes("reduce"),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    onchange: null,
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  observers = [];
  globalThis.IntersectionObserver = vi.fn(function (cb: IOCallback) {
    const entry = { cb, disconnect: vi.fn() };
    observers.push(entry);
    return {
      observe: vi.fn(),
      unobserve: vi.fn(),
      disconnect: entry.disconnect,
    };
  }) as unknown as typeof IntersectionObserver;
  setReducedMotion(false);
});

afterEach(() => {
  globalThis.IntersectionObserver = realIO;
  window.matchMedia = realMatchMedia;
  HTMLElement.prototype.getBoundingClientRect = realRect;
});

describe("Reveal", () => {
  it("server-renders its content visible (no hidden class)", () => {
    const html = renderToString(<Reveal>hello</Reveal>);
    expect(html).toContain("hello");
    expect(html).not.toContain("reveal");
  });

  it("leaves above-the-fold content static and never observes it", () => {
    placeAt(10);
    render(<Reveal>above</Reveal>);
    expect(screen.getByText("above").className).not.toContain("reveal");
    expect(observers).toHaveLength(0);
  });

  it("hides below-the-fold content, then shows it once on intersect", () => {
    placeAt(window.innerHeight + 200);
    render(<Reveal delay={120}>below</Reveal>);
    const el = screen.getByText("below");
    expect(el.className).toBe("reveal");
    expect(el.style.getPropertyValue("--reveal-delay")).toBe("120ms");

    act(() => observers[0]!.cb([{ isIntersecting: true }]));
    expect(el.className).toBe("reveal is-visible");
    expect(observers[0]!.disconnect).toHaveBeenCalled();
  });

  it("does nothing when disabled", () => {
    placeAt(window.innerHeight + 200);
    render(<Reveal disabled>off</Reveal>);
    expect(screen.getByText("off").className).not.toContain("reveal");
    expect(observers).toHaveLength(0);
  });

  it("shows armed content at once when disabled after mount", () => {
    placeAt(window.innerHeight + 200);
    const { rerender } = render(<Reveal>late</Reveal>);
    expect(screen.getByText("late").className).toBe("reveal");
    rerender(<Reveal disabled>late</Reveal>);
    expect(screen.getByText("late").className).toBe("");
  });

  it("does nothing under reduced motion", () => {
    setReducedMotion(true);
    placeAt(window.innerHeight + 200);
    render(<Reveal>calm</Reveal>);
    expect(screen.getByText("calm").className).not.toContain("reveal");
  });

  it("does not re-arm on re-render", () => {
    placeAt(10);
    const { rerender } = render(<Reveal className="a">x</Reveal>);
    placeAt(window.innerHeight + 200);
    rerender(<Reveal className="b">x</Reveal>);
    expect(screen.getByText("x").className).toBe("b");
    expect(observers).toHaveLength(0);
  });
});
