import { afterEach, describe, expect, it, vi } from "vitest";
import {
  runViewTransition,
  VIEW_TRANSITION_STALL_MS,
} from "@/lib/view-transitions";

describe("runViewTransition", () => {
  const realMatchMedia = window.matchMedia;
  afterEach(() => {
    vi.restoreAllMocks();
    window.matchMedia = realMatchMedia;
    delete (document as { startViewTransition?: unknown }).startViewTransition;
  });

  it("runs the update immediately when the API is unavailable", () => {
    delete (document as { startViewTransition?: unknown }).startViewTransition;
    const update = vi.fn();
    const el = document.createElement("div");

    runViewTransition(update, el);

    expect(update).toHaveBeenCalledTimes(1);
    // No morph name should be applied when there's no transition.
    expect(el.style.viewTransitionName).toBe("");
  });

  it("names the source before capture and clears it inside the update", () => {
    // Motion allowed + API present. jsdom has no matchMedia, so define one.
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
    } as unknown as MediaQueryList);

    let nameWhenUpdateRan: string | undefined;
    const el = document.createElement("div");
    const update = vi.fn(() => {
      // At this point the source is still named — the destination doesn't
      // exist yet, so the OLD snapshot has exactly one "qs-farm".
      nameWhenUpdateRan = el.style.viewTransitionName;
    });

    (document as { startViewTransition?: unknown }).startViewTransition = (
      cb: () => void,
    ) => {
      // Name must be applied *before* the callback (old-snapshot capture).
      expect(el.style.viewTransitionName).toBe("qs-farm");
      cb();
      return { finished: Promise.resolve() };
    };

    runViewTransition(update, el);

    expect(update).toHaveBeenCalledTimes(1);
    // The update saw the name…
    expect(nameWhenUpdateRan).toBe("qs-farm");
    // …and it was cleared before the NEW snapshot (no duplicate name).
    expect(el.style.viewTransitionName).toBe("");
  });

  it("still applies the update when the browser drops the transition", async () => {
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
    } as unknown as MediaQueryList);
    const el = document.createElement("div");
    const update = vi.fn();
    // A transition that finishes without ever invoking its callback.
    (document as { startViewTransition?: unknown }).startViewTransition =
      () => ({
        finished: Promise.resolve(),
      });

    runViewTransition(update, el);
    expect(update).not.toHaveBeenCalled();
    await Promise.resolve();
    await Promise.resolve();

    expect(update).toHaveBeenCalledTimes(1);
    expect(el.style.viewTransitionName).toBe("");
  });

  it("never applies the update twice", async () => {
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
    } as unknown as MediaQueryList);
    const update = vi.fn();
    (document as { startViewTransition?: unknown }).startViewTransition = (
      cb: () => void,
    ) => {
      cb();
      return { finished: Promise.reject(new Error("aborted")) };
    };

    runViewTransition(update);
    await Promise.resolve();
    await Promise.resolve();

    expect(update).toHaveBeenCalledTimes(1);
  });

  it("applies the update without the morph when the transition stalls", () => {
    vi.useFakeTimers();
    try {
      window.matchMedia = vi.fn().mockReturnValue({
        matches: false,
      } as unknown as MediaQueryList);
      const el = document.createElement("div");
      const update = vi.fn();
      const skipTransition = vi.fn();
      // Never calls back, never finishes (WebKit waiting for a frame).
      (document as { startViewTransition?: unknown }).startViewTransition =
        () => ({ finished: new Promise(() => {}), skipTransition });

      runViewTransition(update, el);
      vi.advanceTimersByTime(VIEW_TRANSITION_STALL_MS - 1);
      expect(update).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);

      expect(update).toHaveBeenCalledTimes(1);
      expect(skipTransition).toHaveBeenCalledTimes(1);
      expect(el.style.viewTransitionName).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not skip a transition that reached its callback", () => {
    vi.useFakeTimers();
    try {
      window.matchMedia = vi.fn().mockReturnValue({
        matches: false,
      } as unknown as MediaQueryList);
      const update = vi.fn();
      const skipTransition = vi.fn();
      (document as { startViewTransition?: unknown }).startViewTransition = (
        cb: () => void,
      ) => {
        cb();
        return { finished: new Promise(() => {}), skipTransition };
      };

      runViewTransition(update);
      vi.advanceTimersByTime(VIEW_TRANSITION_STALL_MS * 2);

      expect(update).toHaveBeenCalledTimes(1);
      expect(skipTransition).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
