import { afterEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { act, render, screen } from "@testing-library/react";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import AuthProvider, {
  SESSION_RETRY_DELAY_MS,
  useAuth,
} from "@/components/auth/AuthProvider";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const MEMBER = { user_id: "u1", role: "user", username: "heidi" };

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

/** A fetch mock whose /me responses are released one at a time by the test. */
function deferredMe() {
  const pending: Array<(response: Response) => void> = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = String(input);
    if (url.includes("/api/auth/logout")) {
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    return new Promise<Response>((resolve) => pending.push(resolve));
  });
  return pending;
}

describe("AuthProvider", () => {
  it("drops a /me response that started before a logout", async () => {
    const pending = deferredMe();
    renderProvider();
    expect(pending).toHaveLength(1);

    await act(async () => {
      await api!.logout();
    });
    expect(screen.getByTestId("state")).toHaveTextContent("anonymous");

    // The hydrate check from before the logout now answers "signed in".
    await act(async () => {
      pending[0](json(200, { user: MEMBER }));
    });
    expect(screen.getByTestId("state")).toHaveTextContent("anonymous");
  });

  it("keeps the signed-in user when a later check cannot reach the backend", async () => {
    const pending = deferredMe();
    renderProvider();
    await act(async () => {
      pending[0](json(200, { user: MEMBER }));
    });
    expect(screen.getByTestId("state")).toHaveTextContent("heidi");

    let refreshed: Promise<void>;
    act(() => {
      refreshed = api!.refresh();
    });
    await act(async () => {
      pending[1](json(503, { user: null }));
      await refreshed;
    });
    expect(screen.getByTestId("state")).toHaveTextContent("heidi");
  });

  it("retries a failed first check once", async () => {
    vi.useFakeTimers();
    const pending = deferredMe();
    renderProvider();
    await act(async () => {
      pending[0](json(503, { user: null }));
    });
    // Unknown, not signed in — and no longer loading.
    expect(screen.getByTestId("state")).toHaveTextContent("anonymous");

    await act(async () => {
      vi.advanceTimersByTime(SESSION_RETRY_DELAY_MS);
    });
    expect(pending).toHaveLength(2);
    await act(async () => {
      pending[1](json(200, { user: MEMBER }));
    });
    expect(screen.getByTestId("state")).toHaveTextContent("heidi");
  });

  it("cancels the pending retry when the provider unmounts", async () => {
    vi.useFakeTimers();
    const pending = deferredMe();
    const { unmount } = renderProvider();
    await act(async () => {
      pending[0](json(503, { user: null }));
    });
    unmount();
    await act(async () => {
      vi.advanceTimersByTime(SESSION_RETRY_DELAY_MS * 2);
    });
    expect(pending).toHaveLength(1);
  });
});
