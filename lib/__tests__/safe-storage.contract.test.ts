import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readStorage,
  readStorageJson,
  removeStorage,
  safeStorage,
  writeStorage,
  writeStorageJson,
} from "@/lib/safe-storage";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function failSetItem(error: unknown) {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw error;
  });
}

describe("writeStorage", () => {
  it("writes and reports success", () => {
    expect(writeStorage("k", "v")).toEqual({ ok: true });
    expect(localStorage.getItem("k")).toBe("v");
  });

  it("names a QuotaExceededError as quota", () => {
    failSetItem(new DOMException("full", "QuotaExceededError"));
    expect(writeStorage("k", "v")).toEqual({ ok: false, reason: "quota" });
  });

  it("names a QuotaExceededError as quota whatever its code", () => {
    const named = new DOMException("full", "QuotaExceededError");
    Object.defineProperty(named, "code", { value: 0 });
    failSetItem(named);
    expect(writeStorage("k", "v")).toEqual({ ok: false, reason: "quota" });
  });

  it("names the legacy code 22 as quota whatever the name", () => {
    const legacy = new DOMException("full", "NS_ERROR_DOM_QUOTA_REACHED");
    Object.defineProperty(legacy, "code", { value: 22 });
    failSetItem(legacy);
    expect(writeStorage("k", "v")).toEqual({ ok: false, reason: "quota" });
  });

  it("calls any other DOMException unavailable", () => {
    failSetItem(new DOMException("denied", "SecurityError"));
    expect(writeStorage("k", "v")).toEqual({
      ok: false,
      reason: "unavailable",
    });
  });

  it("calls a non-DOMException unavailable, even with the quota name", () => {
    failSetItem(
      Object.assign(new Error("full"), {
        name: "QuotaExceededError",
        code: 22,
      }),
    );
    expect(writeStorage("k", "v")).toEqual({
      ok: false,
      reason: "unavailable",
    });
  });

  it("is unavailable without localStorage", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(writeStorage("k", "v")).toEqual({
      ok: false,
      reason: "unavailable",
    });
  });
});

describe("reads", () => {
  it("returns the stored value, or null", () => {
    localStorage.setItem("k", "v");
    expect(readStorage("k")).toBe("v");
    expect(readStorage("missing")).toBeNull();
  });

  it("returns null when the read throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    expect(readStorage("k")).toBeNull();
  });

  it("returns null without localStorage", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(readStorage("k")).toBeNull();
    expect(readStorageJson("k")).toBeNull();
  });

  it("parses JSON and folds a corrupt payload into null", () => {
    localStorage.setItem("good", '{"a":1}');
    localStorage.setItem("bad", "{not json");
    expect(readStorageJson("good")).toEqual({ a: 1 });
    expect(readStorageJson("bad")).toBeNull();
    expect(readStorageJson("missing")).toBeNull();
  });
});

describe("writeStorageJson", () => {
  it("serialises the value", () => {
    expect(writeStorageJson("k", { a: 1 })).toEqual({ ok: true });
    expect(localStorage.getItem("k")).toBe('{"a":1}');
  });

  it("refuses a value JSON cannot represent", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(writeStorageJson("k", circular)).toEqual({
      ok: false,
      reason: "unavailable",
    });
    expect(writeStorageJson("k", undefined)).toEqual({
      ok: false,
      reason: "unavailable",
    });
    expect(localStorage.getItem("k")).toBeNull();
  });
});

describe("removeStorage", () => {
  it("removes and reports success", () => {
    localStorage.setItem("k", "v");
    expect(removeStorage("k")).toBe(true);
    expect(localStorage.getItem("k")).toBeNull();
  });

  it("reports failure when removal throws or storage is missing", () => {
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("nope");
    });
    expect(removeStorage("k")).toBe(false);
    vi.stubGlobal("localStorage", undefined);
    expect(removeStorage("k")).toBe(false);
  });
});

describe("safeStorage", () => {
  it("round-trips through its parser", () => {
    const store = safeStorage("typed", (value) =>
      typeof value === "number" ? value : null,
    );
    expect(store.write(3)).toEqual({ ok: true });
    expect(store.read()).toBe(3);
    expect(store.remove()).toBe(true);
    expect(store.read()).toBeNull();
  });
});
