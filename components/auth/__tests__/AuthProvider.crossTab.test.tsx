import { afterEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import AuthProvider, {
  AUTH_CHANNEL,
  VISIBILITY_RECHECK_MS,
  useAuth,
} from "@/components/auth/AuthProvider";

vi.mock("next/navigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/navigation")>();
  return {
    ...actual,
    usePathname: () => "/",
    useSearchParams: () => new URLSearchParams(),
    useRouter: () => ({
      push: () => {},
      replace: () => {},
      back: () => {},
      forward: () => {},
      prefetch: () => {},
      refresh: () => {},
    }),
  };
});

const MEMBER = { user_id: "u1", role: "user", username: "heidi" };
const RealBroadcastChannel = globalThis.BroadcastChannel;

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  globalThis.BroadcastChannel = RealBroadcastChannel;
});

let api: ReturnType<typeof useAuth> | null = null;

function Probe() {
  const auth = useAuth();
  useEffect(() => {
    api = auth;
  }, [auth]);
  return (
    <p data-testid="state">
      {auth.loading ? "loading" : (auth.user?.username ?? "anonymous")}
    </p>
  );
}

function renderProvider() {
  return render(
    <LanguageProvider>
      <AuthProvider>
        <Probe />
      </AuthProvider>
    </LanguageProvider>,
  );
}

/** /me answers with whatever `session.user` is at the time. */
function backend(session: { user: unknown }) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/api/auth/logout")) {
      session.user = null;
      return new Response(null, { status: 204 });
    }
    return new Response(JSON.stringify({ user: session.user }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
}

describe("cross-tab session sync (C5)", () => {
  it("re-checks the session when another tab announces a change", async () => {
    const session = { user: MEMBER as unknown };
    backend(session);
    const { unmount } = renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("state").textContent).toBe("heidi"),
    );

    // Another tab logs out and says so.
    session.user = null;
    const otherTab = new BroadcastChannel(AUTH_CHANNEL);
    otherTab.postMessage({ type: "session-changed" });

    await waitFor(() =>
      expect(screen.getByTestId("state").textContent).toBe("anonymous"),
    );
    otherTab.close();
    unmount();
  });

  it("announces its own logout to the other tabs", async () => {
    const session = { user: MEMBER as unknown };
    backend(session);
    const { unmount } = renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("state").textContent).toBe("heidi"),
    );

    const otherTab = new BroadcastChannel(AUTH_CHANNEL);
    const heard = new Promise<unknown>((resolve) => {
      otherTab.onmessage = (event) => resolve(event.data);
    });
    await act(async () => {
      await api!.logout();
    });

    await expect(heard).resolves.toEqual({ type: "session-changed" });
    otherTab.close();
    unmount();
  });

  it("falls back to a throttled re-check when the tab becomes visible", async () => {
    // @ts-expect-error — simulate a browser without BroadcastChannel.
    delete globalThis.BroadcastChannel;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const session = { user: MEMBER as unknown };
    const fetchSpy = backend(session);
    const { unmount } = renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("state").textContent).toBe("heidi"),
    );
    const meCalls = () =>
      fetchSpy.mock.calls.filter(([url]) => String(url).includes("/me")).length;
    const before = meCalls();

    // Too soon: no re-check.
    document.dispatchEvent(new Event("visibilitychange"));
    expect(meCalls()).toBe(before);

    // A minute later, coming back re-checks (and picks up the logout).
    session.user = null;
    vi.setSystemTime(Date.now() + VISIBILITY_RECHECK_MS + 1);
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() =>
      expect(screen.getByTestId("state").textContent).toBe("anonymous"),
    );
    expect(meCalls()).toBe(before + 1);
    unmount();
  });
});
