import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import ViewTransitions, {
  useViewTransitionNavigate,
} from "@/components/transitions/ViewTransitions";

const router = { push: vi.fn(), refresh: vi.fn(), replace: vi.fn() };

vi.mock("next/navigation", () => ({
  usePathname: () => "/de",
  useRouter: () => router,
}));

describe("useViewTransitionNavigate", () => {
  it("returns the same function across re-renders inside the provider", () => {
    const { result, rerender } = renderHook(() => useViewTransitionNavigate(), {
      wrapper: ({ children }) => (
        <LanguageProvider initialLocale="de">
          <ViewTransitions>{children}</ViewTransitions>
        </LanguageProvider>
      ),
    });
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
  });

  it("returns the same function across re-renders outside the provider", () => {
    const { result, rerender } = renderHook(() => useViewTransitionNavigate(), {
      wrapper: ({ children }) => (
        <LanguageProvider initialLocale="de">{children}</LanguageProvider>
      ),
    });
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
    result.current("/directory");
    expect(router.push).toHaveBeenCalledWith("/de/directory");
  });
});
