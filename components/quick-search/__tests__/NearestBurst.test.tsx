import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import NearestBurst from "@/components/quick-search/NearestBurst";
import {
  installFakeWebGL,
  installManualFrames,
  mockMatchMedia,
} from "@/test/canvas";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("NearestBurst", () => {
  it("finishes immediately under reduced motion", () => {
    mockMatchMedia({ "(prefers-reduced-motion: reduce)": true });
    const onDone = vi.fn();
    render(<NearestBurst onDone={onDone} />);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("finishes immediately without WebGL", () => {
    mockMatchMedia({});
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const onDone = vi.fn();
    render(<NearestBurst onDone={onDone} />);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("finishes without building a program when shaders fail to compile", () => {
    mockMatchMedia({});
    const gl = installFakeWebGL({ compiles: false });
    const onDone = vi.fn();
    render(<NearestBurst onDone={onDone} />);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(gl.calls).not.toContain("createProgram");
  });

  it("finishes and frees the program when it fails to link", () => {
    mockMatchMedia({});
    const gl = installFakeWebGL({ links: false });
    const onDone = vi.fn();
    render(<NearestBurst onDone={onDone} />);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(gl.calls).toContain("deleteProgram");
    expect(gl.calls).toContain("deleteShader");
  });

  it("plays one burst, then tears down and reports done once", () => {
    mockMatchMedia({});
    const gl = installFakeWebGL();
    const frames = installManualFrames();
    vi.spyOn(performance, "now").mockReturnValue(0);
    const onDone = vi.fn();
    const { unmount } = render(<NearestBurst onDone={onDone} />);

    frames.step(600);
    expect(gl.calls).toContain("drawArrays");
    expect(onDone).not.toHaveBeenCalled();

    frames.step(1300);
    expect(gl.calls).toContain("deleteBuffer");
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(frames.pending).toBe(0);

    unmount();
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
