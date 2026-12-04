"use client";

import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { isAuthUser, type AuthUser } from "@/lib/auth";
import type { AuthMode, LoginResult } from "@/components/auth/AuthModal";
import { runSessionMutation } from "@/lib/session-mutations";

interface AuthContextValue {
  user: AuthUser | null;
  /** False until the initial /me check resolves — lets nav avoid a flash. */
  loading: boolean;
  /** Open the auth modal. Optional notice key shown atop the login form. */
  openAuth: (mode?: AuthMode, noticeKey?: string) => void;
  closeAuth: () => void;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

// The login/register modal (forms, validation, the letter illustration) sits
// in the layout, so a static import put it in the JavaScript of every route.
// It only renders while open, so load it on first open instead.
const AuthModal = dynamic(() => import("@/components/auth/AuthModal"), {
  ssr: false,
});

/** How long to wait before re-checking a session the backend couldn't answer. */
export const SESSION_RETRY_DELAY_MS = 4000;

/** Upper bound for a login or logout request before its outcome is re-checked. */
export const SESSION_MUTATION_TIMEOUT_MS = 15_000;

/** Tabs of this site tell each other when the session changed (audit C5). */
export const AUTH_CHANNEL = "farms-auth";

/** Without BroadcastChannel, re-check on return to the tab at most this often. */
export const VISIBILITY_RECHECK_MS = 60_000;

export default function AuthProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<AuthMode | null>(null);
  const [noticeKey, setNoticeKey] = useState<string | null>(null);

  // /me results are applied only if no newer check or committed mutation
  // happened. Mutations are serialized by `runSessionMutation` and commit
  // inside it. Ordering is per tab. Concurrent login/logout in different tabs
  // of the same browser keeps the last-response-wins cookie behaviour; other
  // tabs re-check as soon as a commit is announced on AUTH_CHANNEL (or, where
  // BroadcastChannel is missing, when they become visible again).
  const generationRef = useRef(0);
  const mountedRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);

  const beginGeneration = useCallback(() => {
    if (retryTimerRef.current !== null) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    generationRef.current += 1;
    return generationRef.current;
  }, []);

  const checkSession = useCallback(
    async (generation: number): Promise<"applied" | "failed" | "stale"> => {
      let outcome: "applied" | "failed" = "failed";
      let nextUser: AuthUser | null = null;
      try {
        const res = await fetch("/api/auth/me", { cache: "no-store" });
        // A non-OK answer (503 while the backend is cold) means "could not
        // check", so keep the last known state instead of signing out.
        if (res.ok) {
          const data = (await res.json()) as { user?: unknown };
          if (data.user === null || isAuthUser(data.user)) {
            nextUser = data.user;
            outcome = "applied";
          }
        }
      } catch {
        // Network failure: keep the last known state.
      }
      if (generation !== generationRef.current) return "stale";
      if (outcome === "applied") setUser(nextUser);
      setLoading(false);
      return outcome;
    },
    [],
  );

  const refresh = useCallback(async () => {
    const outcome = await checkSession(beginGeneration());
    if (outcome === "stale") return;
    // Refresh server-rendered content in case any of it depends on the session.
    router.refresh();
  }, [beginGeneration, checkSession, router]);

  // Hydrate the session once on mount (keeps every route statically rendered;
  // the alternative — reading cookies in the root layout — would force the
  // whole app dynamic). One bounded retry covers a backend that is still
  // waking up; any later session action cancels it.
  useEffect(() => {
    mountedRef.current = true;
    const generation = beginGeneration();
    void checkSession(generation).then((outcome) => {
      if (outcome !== "failed" || generation !== generationRef.current) return;
      retryTimerRef.current = setTimeout(() => {
        retryTimerRef.current = null;
        if (generation === generationRef.current) void checkSession(generation);
      }, SESSION_RETRY_DELAY_MS);
    });
    return () => {
      // Invalidate anything still in flight and drop the pending retry.
      mountedRef.current = false;
      beginGeneration();
    };
  }, [beginGeneration, checkSession]);

  // Follow session changes made in other tabs (audit C5). A tab never hears
  // its own message, so this only ever re-checks on someone else's commit.
  useEffect(() => {
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(AUTH_CHANNEL);
      channelRef.current = channel;
      channel.onmessage = (event: MessageEvent) => {
        if ((event.data as { type?: unknown })?.type === "session-changed") {
          void refresh();
        }
      };
      return () => {
        channelRef.current = null;
        channel.close();
      };
    }
    // Fallback: re-check when the visitor comes back to this tab.
    let lastCheck = Date.now();
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastCheck < VISIBILITY_RECHECK_MS) return;
      lastCheck = Date.now();
      void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  const openAuth = useCallback(
    (nextMode: AuthMode = "login", notice?: string) => {
      setNoticeKey(notice ?? null);
      setMode(nextMode);
    },
    [],
  );

  const closeAuth = useCallback(() => {
    setMode(null);
    setNoticeKey(null);
  }, []);

  // Applies a mutation's result. Called only inside a runSessionMutation
  // callback, synchronously after the response is processed; this is the only
  // place a mutation bumps the generation. Not generation-gated, only
  // mount-gated.
  const commit = useCallback(
    (next: AuthUser | null): boolean => {
      if (!mountedRef.current) return false;
      beginGeneration();
      setUser(next);
      setLoading(false);
      // Other tabs still show the old session until they re-check.
      channelRef.current?.postMessage({ type: "session-changed" });
      return true;
    },
    [beginGeneration],
  );

  // Re-checks /me when a mutation's outcome is unknown. Runs outside the FIFO.
  const verify = useCallback(async (): Promise<void> => {
    if (!mountedRef.current) return;
    await checkSession(beginGeneration());
  }, [beginGeneration, checkSession]);

  const logout = useCallback(async () => {
    const outcome = await runSessionMutation(async () => {
      // Start the budget when this request is sent, not while it waits in
      // the queue behind another mutation.
      const signal = AbortSignal.timeout(SESSION_MUTATION_TIMEOUT_MS);
      try {
        await fetch("/api/auth/logout", { method: "POST", signal });
      } catch {
        return "unknown" as const; // response never processed; cookie state unknown
      }
      // Any HTTP status: the route always clears the cookie.
      return commit(null) ? ("committed" as const) : ("unmounted" as const);
    });
    if (outcome === "committed") router.refresh();
    else if (outcome === "unknown") await verify();
  }, [commit, router, verify]);

  const login = useCallback(
    async (credentials: {
      email: string;
      password: string;
    }): Promise<LoginResult> => {
      const { result, committed } = await runSessionMutation(async () => {
        const signal = AbortSignal.timeout(SESSION_MUTATION_TIMEOUT_MS);
        let res: Response;
        try {
          res = await fetch("/api/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(credentials),
            signal,
          });
        } catch {
          return {
            result: { ok: false, status: null } as LoginResult,
            committed: false,
          };
        }
        if (!res.ok) {
          return {
            result: { ok: false, status: res.status } as LoginResult,
            committed: false,
          };
        }
        const body: unknown = await res.json().catch(() => null);
        return {
          result: { ok: true } as LoginResult,
          committed: isAuthUser(body) && commit(body),
        };
      });
      // Re-check who we are only when the session may have changed without us
      // knowing: an unreadable success body, a network error/timeout, or a 5xx
      // (the backend may fail after renewing the session). A 4xx is a rejected
      // login that the backend answers before touching the session, so the
      // visitor sees "wrong password" at once instead of after a /me round
      // trip that can take seconds on a cold backend.
      const rejected =
        !result.ok &&
        result.status !== null &&
        result.status >= 400 &&
        result.status < 500;
      if (!committed && !rejected) await verify();
      if (result.ok && mountedRef.current) {
        router.refresh();
        closeAuth();
      }
      return result;
    },
    [closeAuth, commit, router, verify],
  );

  // Open the login modal when arriving with ?auth=login (e.g. after verifying
  // an email), then strip the param so a reload doesn't reopen it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("auth") !== "login") {
      return;
    }
    queueMicrotask(() => setMode("login"));
    params.delete("auth");
    const query = params.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
    );
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, loading, openAuth, closeAuth, refresh, logout }),
    [user, loading, openAuth, closeAuth, refresh, logout],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      <Suspense fallback={null}>
        {mode !== null ? (
          <AuthModal
            mode={mode}
            noticeKey={noticeKey}
            onClose={closeAuth}
            onSwitch={(next) => setMode(next)}
            onLogin={login}
          />
        ) : null}
      </Suspense>
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
