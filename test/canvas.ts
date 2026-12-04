import { vi } from "vitest";

/**
 * jsdom has no canvas: `getContext` logs "not implemented" and returns null,
 * so a component's draw loop never runs under test. This installs a stand-in
 * 2D context that records every call, plus a non-zero box for the canvas, so
 * draw code executes and tests can assert it drew something.
 */
export function installFakeCanvas({ width = 400, height = 300 } = {}) {
  const calls: string[] = [];
  const gradient = { addColorStop: vi.fn() };
  const context = new Proxy({} as Record<string | symbol, unknown>, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === "createRadialGradient" || key === "createLinearGradient") {
        return () => gradient;
      }
      if (key === "measureText") return () => ({ width: 10 });
      if (key === "getImageData") {
        return () => ({ data: new Uint8ClampedArray(4) });
      }
      return () => {
        calls.push(String(key));
      };
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  });
  const getContext = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockImplementation(((kind: string) =>
      kind === "2d" ? context : null) as never);
  const clientWidth = vi
    .spyOn(HTMLElement.prototype, "clientWidth", "get")
    .mockReturnValue(width);
  const clientHeight = vi
    .spyOn(HTMLElement.prototype, "clientHeight", "get")
    .mockReturnValue(height);
  return {
    calls,
    context,
    restore() {
      getContext.mockRestore();
      clientWidth.mockRestore();
      clientHeight.mockRestore();
    },
  };
}

/**
 * Replace requestAnimationFrame with a manual queue so a test can step an
 * animation loop frame by frame at chosen timestamps.
 */
export function installManualFrames() {
  let queue = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  const raf = vi
    .spyOn(window, "requestAnimationFrame")
    .mockImplementation((callback) => {
      const id = nextId++;
      queue.set(id, callback);
      return id;
    });
  const caf = vi
    .spyOn(window, "cancelAnimationFrame")
    .mockImplementation((id) => {
      queue.delete(id);
    });
  return {
    get pending() {
      return queue.size;
    },
    step(now: number) {
      const current = queue;
      queue = new Map();
      for (const callback of current.values()) callback(now);
    },
    restore() {
      raf.mockRestore();
      caf.mockRestore();
    },
  };
}

/** A matchMedia whose answers come from a lookup table. */
export function mockMatchMedia(answers: Record<string, boolean>) {
  return vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: answers[query] ?? false,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  );
}

/**
 * A stand-in WebGL context: every method is a recording no-op, constants are
 * numbers, and `create*` return fresh handles. `compiles`/`links` decide what
 * the shader and program status queries answer, to drive the failure paths.
 */
export function installFakeWebGL({ compiles = true, links = true } = {}) {
  const calls: string[] = [];
  const gl = new Proxy({} as Record<string | symbol, unknown>, {
    get(_target, key) {
      if (typeof key === "string" && /^[A-Z_0-9]+$/.test(key)) return 1;
      if (key === "getShaderParameter") return () => compiles;
      if (key === "getProgramParameter") return () => links;
      if (key === "getAttribLocation") return () => 0;
      if (key === "getExtension") return () => null;
      return () => {
        calls.push(String(key));
        return String(key).startsWith("create") ? {} : undefined;
      };
    },
  });
  const getContext = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockImplementation(((kind: string) =>
      kind === "webgl" || kind === "webgl2" || kind === "experimental-webgl"
        ? gl
        : null) as never);
  return {
    calls,
    restore() {
      getContext.mockRestore();
    },
  };
}
