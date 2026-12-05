import { afterEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import AuthProvider, {
  SESSION_RETRY_DELAY_MS,
  useAuth,
} from "@/components/auth/AuthProvider";

// Each mounted provider can get its own router, so a test can tell which
// provider asked for a refresh.
const routerState = vi.hoisted(() => ({
  current: { refresh: (): void => undefined },
}));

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
      refresh: () => routerState.current.refresh(),
    }),
  };
});

afterEach(() => {
  routerState.current = { refresh: () => undefined };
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
      pending[0]!(json(200, { user: MEMBER }));
    });
    expect(screen.getByTestId("state")).toHaveTextContent("anonymous");
  });

  it("keeps the signed-in user when a later check cannot reach the backend", async () => {
    const pending = deferredMe();
    renderProvider();
    await act(async () => {
      pending[0]!(json(200, { user: MEMBER }));
    });
    expect(screen.getByTestId("state")).toHaveTextContent("heidi");

    let refreshed: Promise<void>;
    act(() => {
      refreshed = api!.refresh();
    });
    await act(async () => {
      pending[1]!(json(503, { user: null }));
      await refreshed;
    });
    expect(screen.getByTestId("state")).toHaveTextContent("heidi");
  });

  it("retries a failed first check once", async () => {
    vi.useFakeTimers();
    const pending = deferredMe();
    renderProvider();
    await act(async () => {
      pending[0]!(json(503, { user: null }));
    });
    // Unknown, not signed in — and no longer loading.
    expect(screen.getByTestId("state")).toHaveTextContent("anonymous");

    await act(async () => {
      vi.advanceTimersByTime(SESSION_RETRY_DELAY_MS);
    });
    expect(pending).toHaveLength(2);
    await act(async () => {
      pending[1]!(json(200, { user: MEMBER }));
    });
    expect(screen.getByTestId("state")).toHaveTextContent("heidi");
  });

  it("cancels the pending retry when the provider unmounts", async () => {
    vi.useFakeTimers();
    const pending = deferredMe();
    const { unmount } = renderProvider();
    await act(async () => {
      pending[0]!(json(503, { user: null }));
    });
    unmount();
    await act(async () => {
      vi.advanceTimersByTime(SESSION_RETRY_DELAY_MS * 2);
    });
    expect(pending).toHaveLength(1);
  });
});

const LOGIN_USER = { user_id: "u2", role: "user", username: "greta" };

type HeldRequest = {
  url: string;
  resolve: (response: Response) => void;
  reject: (error: unknown) => void;
};

/** A fetch mock that holds every request until the test settles it. */
function heldFetch() {
  const requests: HeldRequest[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(
    (input) =>
      new Promise<Response>((resolve, reject) => {
        requests.push({ url: String(input), resolve, reject });
      }),
  );
  return {
    requests,
    to(path: string) {
      return requests.filter((request) => request.url.includes(path));
    },
    /** Mutation endpoints in the order they were fetched. */
    mutationOrder() {
      return requests
        .map((request) => request.url)
        .filter((url) => /\/api\/auth\/(login|logout)/.test(url))
        .map((url) => url.replace(/^.*\/api\/auth\//, ""));
    },
  };
}

/** Lets queued mutations reach fetch, then answers the chosen request. */
async function settle(
  request: () => HeldRequest | undefined,
  response: Response,
) {
  await act(async () => {});
  const held = request();
  expect(held).toBeDefined();
  await act(async () => {
    held!.resolve(response);
  });
}

// The modal is loaded on first open, so wait for its form to appear.
async function submitLogin() {
  fireEvent.change(await screen.findByLabelText(/email/i), {
    target: { value: "greta@example.com" },
  });
  fireEvent.change(screen.getByLabelText(/^password$/i), {
    target: { value: "correct-horse" },
  });
  fireEvent.click(screen.getByRole("button", { name: /^log in$/i }));
}

describe("AuthProvider session mutations", () => {
  it("runs a newer login only after an in-flight logout has finished", async () => {
    const net = heldFetch();
    renderProvider();
    await settle(() => net.to("/api/auth/me")[0], json(200, { user: MEMBER }));
    expect(screen.getByTestId("state")).toHaveTextContent("heidi");

    let loggedOut!: Promise<void>;
    await act(async () => {
      loggedOut = api!.logout();
    });
    act(() => api!.openAuth("login"));
    await submitLogin();
    await act(async () => {});
    expect(net.to("/api/auth/login")).toHaveLength(0);

    await settle(
      () => net.to("/api/auth/logout")[0],
      new Response(null, { status: 204 }),
    );
    await act(async () => {
      await loggedOut;
    });
    await settle(() => net.to("/api/auth/login")[0], json(200, LOGIN_USER));

    expect(net.mutationOrder()).toEqual(["logout", "login"]);
    expect(screen.getByTestId("state")).toHaveTextContent("greta");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the earlier session when a newer login fails", async () => {
    const net = heldFetch();
    renderProvider();
    await settle(() => net.to("/api/auth/me")[0], json(200, { user: null }));
    act(() => api!.openAuth("login"));

    await submitLogin();
    // Login 1 succeeds, but its body is unreadable: the provider falls back
    // to /me, which stays held — the form must stay busy meanwhile.
    await settle(
      () => net.to("/api/auth/login")[0],
      new Response("not json", { status: 200 }),
    );
    expect(net.to("/api/auth/me")).toHaveLength(2);
    const submit = screen.getByRole("button", { name: /^log in$/i });
    expect(submit).toBeDisabled();

    // Force a second submit anyway; the backend fails, so the session is
    // uncertain and gets re-checked too.
    fireEvent.submit(submit.closest("form")!);
    await act(async () => {});
    await settle(
      () => net.to("/api/auth/login")[1],
      json(503, { error: "down" }),
    );
    const me = net.to("/api/auth/me");
    expect(me).toHaveLength(3);

    // The older check answers "anonymous" (stale), the newer one the member.
    await settle(() => me[1], json(200, { user: null }));
    await settle(() => me[2], json(200, { user: MEMBER }));
    expect(screen.getByTestId("state")).toHaveTextContent("heidi");
  });

  it("shows a rejected login at once, without re-checking the session", async () => {
    const net = heldFetch();
    renderProvider();
    await settle(() => net.to("/api/auth/me")[0], json(200, { user: null }));
    act(() => api!.openAuth("login"));

    await submitLogin();
    await act(async () => {});
    await settle(
      () => net.to("/api/auth/login")[0],
      json(401, { error: "Invalid credentials" }),
    );

    // A 4xx never touched the session: no /me round trip, form usable again.
    expect(net.to("/api/auth/me")).toHaveLength(1);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^log in$/i })).toBeEnabled();
    expect(screen.getByTestId("state")).toHaveTextContent("anonymous");
  });

  it("does not let a /me check started before logout restore the user", async () => {
    const net = heldFetch();
    renderProvider();
    await settle(() => net.to("/api/auth/me")[0], json(200, { user: MEMBER }));

    let refreshed!: Promise<void>;
    act(() => {
      refreshed = api!.refresh();
    });
    let loggedOut!: Promise<void>;
    await act(async () => {
      loggedOut = api!.logout();
    });
    await settle(
      () => net.to("/api/auth/logout")[0],
      new Response(null, { status: 204 }),
    );
    await act(async () => {
      await loggedOut;
    });
    expect(screen.getByTestId("state")).toHaveTextContent("anonymous");

    await settle(() => net.to("/api/auth/me")[1], json(200, { user: MEMBER }));
    await act(async () => {
      await refreshed;
    });
    expect(screen.getByTestId("state")).toHaveTextContent("anonymous");
  });

  it("re-verifies the session when the logout request fails", async () => {
    const net = heldFetch();
    renderProvider();
    await settle(() => net.to("/api/auth/me")[0], json(200, { user: MEMBER }));

    let loggedOut!: Promise<void>;
    await act(async () => {
      loggedOut = api!.logout();
    });
    await act(async () => {});
    await act(async () => {
      net.to("/api/auth/logout")[0]!.reject(new TypeError("offline"));
    });
    expect(net.to("/api/auth/me")).toHaveLength(2);
    await settle(() => net.to("/api/auth/me")[1], json(200, { user: MEMBER }));
    await act(async () => {
      await loggedOut;
    });
    expect(screen.getByTestId("state")).toHaveTextContent("heidi");
  });

  it("orders a remounted provider's login after the old provider's logout", async () => {
    const net = heldFetch();
    const firstRefresh = vi.fn();
    routerState.current = { refresh: firstRefresh };
    const first = renderProvider();
    await settle(() => net.to("/api/auth/me")[0], json(200, { user: MEMBER }));

    let loggedOut!: Promise<void>;
    await act(async () => {
      loggedOut = api!.logout();
    });
    first.unmount();

    const secondRefresh = vi.fn();
    routerState.current = { refresh: secondRefresh };
    renderProvider();
    await settle(() => net.to("/api/auth/me")[1], json(200, { user: null }));
    act(() => api!.openAuth("login"));
    await submitLogin();
    await act(async () => {});
    expect(net.to("/api/auth/login")).toHaveLength(0);

    await settle(
      () => net.to("/api/auth/logout")[0],
      new Response(null, { status: 204 }),
    );
    await act(async () => {
      await loggedOut;
    });
    await settle(() => net.to("/api/auth/login")[0], json(200, LOGIN_USER));

    expect(net.mutationOrder()).toEqual(["logout", "login"]);
    expect(screen.getByTestId("state")).toHaveTextContent("greta");
    // The unmounted provider neither committed, re-verified nor refreshed.
    expect(net.to("/api/auth/me")).toHaveLength(2);
    expect(firstRefresh).not.toHaveBeenCalled();
    expect(secondRefresh).toHaveBeenCalledTimes(1);
  });
});
