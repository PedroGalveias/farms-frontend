import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useQuickSearchUrl } from "@/components/quick-search/useQuickSearchUrl";

afterEach(() => {
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
});

async function mount(url: string) {
  window.history.replaceState(null, "", url);
  const dispatch = vi.fn();
  const hook = renderHook(() =>
    useQuickSearchUrl({ selectedProducts: [], matchMode: "all", dispatch }),
  );
  // Let the mount-time reader's microtask run.
  await act(async () => {});
  return { dispatch, adopt: hook.result.current.adoptUrlSelection };
}

describe("useQuickSearchUrl", () => {
  it("does not adopt the URL the mount reader already consumed", async () => {
    // QuickSearchUrlSync sits behind Suspense and can report the initial URL
    // after the reader ran: a plain visit must stay on the first step.
    const { dispatch, adopt } = await mount("/quick-search");
    act(() => adopt(null, null));
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("does not re-adopt a deep link it opened", async () => {
    const { dispatch, adopt } = await mount(
      "/quick-search?products=Honig&match=any",
    );
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenLastCalledWith({
      type: "openDeepLink",
      selection: { products: ["Honig"], matchMode: "any" },
    });
    act(() => adopt("Honig", "any"));
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("adopts a later navigation to a different selection", async () => {
    const { dispatch, adopt } = await mount("/quick-search");
    window.history.replaceState(null, "", "/quick-search?products=Honig");
    act(() => adopt("Honig", null));
    expect(dispatch).toHaveBeenLastCalledWith({
      type: "adoptUrl",
      selection: { products: ["Honig"], matchMode: "all" },
    });
  });
});
