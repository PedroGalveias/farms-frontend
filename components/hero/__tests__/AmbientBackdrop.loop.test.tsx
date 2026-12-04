import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import AmbientBackdrop from "@/components/hero/AmbientBackdrop";
import {
  installFakeWebGL,
  installManualFrames,
  mockMatchMedia,
} from "@/test/canvas";

const FINE = "(hover: hover) and (pointer: fine)";

let now = 0;
let frames: ReturnType<typeof installManualFrames>;
let hero: HTMLElement;

beforeEach(() => {
  now = 0;
  mockMatchMedia({ [FINE]: true });
  // The shader only mounts on mid/high-tier devices. Pin the core count so the
  // host machine (CI's macOS runners have 3) does not decide the outcome.
  vi.spyOn(navigator, "hardwareConcurrency", "get").mockReturnValue(8);
  frames = installManualFrames();
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  hero = document.createElement("section");
  hero.setAttribute("data-ambient-hero", "");
  document.body.append(hero);
  vi.spyOn(hero, "getBoundingClientRect").mockReturnValue({
    top: 0,
    bottom: 500,
  } as DOMRect);
});
afterEach(() => {
  cleanup();
  hero.remove();
  document.documentElement.classList.remove("dark", "has-ambient");
  vi.restoreAllMocks();
});

async function mount() {
  const utils = render(<AmbientBackdrop />);
  await act(async () => {});
  await act(async () => {});
  return utils.container.querySelector("canvas") as HTMLCanvasElement;
}

function tick(ms: number) {
  now += ms;
  frames.step(now);
}

describe("AmbientBackdrop render loop", () => {
  it("draws at 30fps while the hero is on screen and rests when idle", async () => {
    const gl = installFakeWebGL();
    const canvas = await mount();
    expect(canvas).not.toBeNull();
    expect(document.documentElement).toHaveClass("has-ambient");
    expect(canvas.dataset.state).toBe("running");

    tick(40);
    expect(gl.calls).toContain("drawArrays");
    const drawn = gl.calls.filter((call) => call === "drawArrays").length;
    tick(10); // inside the frame budget
    expect(gl.calls.filter((call) => call === "drawArrays").length).toBe(drawn);

    // Over a second of slow frames the shader steps its quality down; fast
    // frames recover it. Exercise both branches of the adaptive governor.
    for (let index = 0; index < 4; index += 1) tick(400);
    act(() => {
      window.dispatchEvent(new Event("keydown"));
    });
    for (let index = 0; index < 4; index += 1) tick(400);
    for (let index = 0; index < 70; index += 1) {
      if (index % 20 === 0) window.dispatchEvent(new Event("keydown"));
      tick(17);
    }

    // No input for longer than the idle window: the loop pauses.
    for (
      let index = 0;
      index < 10 && canvas.dataset.state === "running";
      index += 1
    ) {
      tick(1000);
    }
    expect(canvas.dataset.state).toBe("paused");

    // Input wakes it, but not twice within the debounce window.
    now += 300;
    window.dispatchEvent(new Event("pointermove"));
    expect(canvas.dataset.state).toBe("running");
  });

  it("pauses when hidden or blurred and redraws for theme changes and resizes", async () => {
    installFakeWebGL();
    const canvas = await mount();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(canvas.dataset.state).toBe("paused");
    hidden.mockReturnValue(false);
    now += 500;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(canvas.dataset.state).toBe("running");

    window.dispatchEvent(new Event("blur"));
    expect(canvas.dataset.state).toBe("paused");
    window.dispatchEvent(new Event("resize"));
    expect(canvas.dataset.state).toBe("running");

    window.dispatchEvent(new Event("blur"));
    document.documentElement.classList.add("dark");
    await act(async () => {});
    expect(canvas.dataset.state).toBe("running");
    tick(40);

    // A scrolled-away hero does not keep the loop alive.
    vi.mocked(hero.getBoundingClientRect).mockReturnValue({
      top: -900,
      bottom: -10,
    } as DOMRect);
    for (let index = 0; index < 40; index += 1) tick(40);
    expect(canvas.dataset.state).toBe("paused");
  });

  it("stops on context loss and rebuilds on restore", async () => {
    const gl = installFakeWebGL();
    const canvas = await mount();
    const lost = new Event("webglcontextlost", { cancelable: true });
    canvas.dispatchEvent(lost);
    expect(lost.defaultPrevented).toBe(true);
    expect(document.documentElement).not.toHaveClass("has-ambient");

    await act(async () => {
      canvas.dispatchEvent(new Event("webglcontextrestored"));
    });
    expect(document.documentElement).toHaveClass("has-ambient");
    expect(gl.calls).toContain("deleteProgram");
  });

  it("never mounts on a low-tier device", async () => {
    vi.spyOn(navigator, "hardwareConcurrency", "get").mockReturnValue(2);
    installFakeWebGL();
    const utils = render(<AmbientBackdrop />);
    await act(async () => {});
    expect(utils.container.querySelector("canvas")).toBeNull();
  });

  it.each([
    ["a shader fails to compile", { compiles: false }],
    ["the program fails to link", { links: false }],
  ])("falls back to the CSS orbs when %s", async (_label, options) => {
    installFakeWebGL(options);
    const utils = render(<AmbientBackdrop />);
    await act(async () => {});
    await act(async () => {});
    await act(async () => {});
    expect(utils.container.querySelector("canvas")).toBeNull();
  });
});
