"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { isAuthUser, type AuthUser } from "@/lib/auth";
import AuthModal, { type AuthMode } from "@/components/auth/AuthModal";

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

/** How long to wait before re-checking a session the backend couldn't answer. */
export const SESSION_RETRY_DELAY_MS = 4000;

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

  // Every session-changing action (hydrate, refresh, login, logout) takes a
  // new generation. A /me response is applied only if no newer action started
  // while it was in flight — otherwise a slow anonymous hydrate could land
  // after a successful login and sign the visitor straight back out.
  const generationRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
      beginGeneration();
    };
  }, [beginGeneration, checkSession]);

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

  const logout = useCallback(async () => {
    beginGeneration();
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Cookie is cleared best-effort by the handler; drop local state anyway.
    }
    setUser(null);
    setLoading(false);
    router.refresh();
  }, [beginGeneration, router]);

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
      <AuthModal
        mode={mode}
        noticeKey={noticeKey}
        onClose={closeAuth}
        onSwitch={(next) => setMode(next)}
        onAuthenticated={async (loggedInUser) => {
          if (loggedInUser) {
            // The login response already told us who we are — set it directly
            // and skip the extra /me round-trip. Taking a generation drops any
            // /me check that was still in flight from before the login.
            beginGeneration();
            setUser(loggedInUser);
            setLoading(false);
            router.refresh();
          } else {
            await refresh();
          }
          closeAuth();
        }}
      />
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
