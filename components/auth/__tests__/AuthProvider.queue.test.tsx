// A login queued behind a slow logout must get its own full timeout budget:
// the timeout starts when its request is sent, not when it was queued.
import { afterEach, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import AuthProvider, { useAuth } from "@/components/auth/AuthProvider";
let api: ReturnType<typeof useAuth>;
function Probe() {
  const a = useAuth();
  useEffect(() => {
    api = a;
  }, [a]);
  return (
    <p data-testid="s">
      {a.loading ? "loading" : (a.user?.user_id ?? "anonymous")}
    </p>
  );
}
const MEMBER = { user_id: "u1", role: "user", username: "heidi" };
const json = (s: number, b: unknown) =>
  new Response(JSON.stringify(b), {
    status: s,
    headers: { "content-type": "application/json" },
  });
const flush = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
it("a login queued behind a slow logout gets its own full timeout budget", async () => {
  const controllers: AbortController[] = [];
  vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
    const c = new AbortController();
    controllers.push(c);
    return c.signal;
  });
  let releaseLogout!: (r: Response) => void;
  let me = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = String(input);
    if (init?.signal?.aborted)
      return Promise.reject(new DOMException("t", "TimeoutError")); // real fetch behaviour
    if (url.includes("/logout"))
      return new Promise((r) => {
        releaseLogout = r;
      });
    if (url.includes("/login")) return Promise.resolve(json(200, MEMBER));
    return Promise.resolve(json(200, { user: me++ === 0 ? MEMBER : null }));
  });
  render(
    <LanguageProvider>
      <AuthProvider>
        <Probe />
      </AuthProvider>
    </LanguageProvider>,
  );
  await flush();
  let done!: Promise<void>;
  act(() => {
    done = api.logout();
  });
  act(() => api.openAuth("login"));
  // The modal is loaded on first open.
  await screen.findByLabelText(/email/i);
  fireEvent.change(document.querySelector('input[type="email"]')!, {
    target: { value: "a@b.ch" },
  });
  fireEvent.change(document.querySelector('input[type="password"]')!, {
    target: { value: "secret-pass" },
  });
  fireEvent.submit(document.querySelector("form")!);
  await flush();
  // The logout takes long enough that 15 s pass while the login is still queued.
  const loginTimer = controllers[1];
  loginTimer?.abort(new DOMException("t", "TimeoutError"));
  await act(async () => {
    releaseLogout(new Response(null, { status: 200 }));
    await done;
  });
  await flush();
  expect(screen.getByTestId("s").textContent).toBe("u1"); // login should still run with a fresh budget
});

afterEach(() => {
  vi.restoreAllMocks();
});
