import {
  FarmsApiError,
  getFarmsApiBaseUrl,
  readErrorMessage,
} from "@/lib/backend";
import { hasSessionCookie, isAuthUser, type AuthUser } from "@/lib/auth";

const AUTH_TIMEOUT_MS = 8000;

/**
 * Ask the backend who the current session belongs to, given a Cookie header.
 * Returns null only when the session is definitely anonymous: no session
 * cookie, or the backend answers 401. Everything else — unreachable, timed
 * out, 5xx, an unrecognisable body — throws, because "could not check" is not
 * "logged out": on a cold backend the caller must keep its last known state
 * rather than sign a member out. Network-only, so it is unit-testable without
 * the Next request context.
 */
export async function fetchCurrentUser(
  cookieHeader: string,
): Promise<AuthUser | null> {
  // No session cookie → definitely anonymous. Skip the backend round-trip that
  // would otherwise run on every page load for logged-out visitors.
  if (!hasSessionCookie(cookieHeader)) {
    return null;
  }

  let response: Response;
  try {
    response = await fetch(`${getFarmsApiBaseUrl()}/me`, {
      headers: { cookie: cookieHeader },
      cache: "no-store",
      signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
    });
  } catch {
    throw new FarmsApiError("Session check unavailable.", 503);
  }

  if (response.status === 401) {
    return null;
  }
  if (!response.ok) {
    throw new FarmsApiError(await readErrorMessage(response), response.status);
  }
  // Stryker disable next-line ArrowFunction: undefined fails isAuthUser exactly as null does
  const body: unknown = await response.json().catch(() => null);
  if (!isAuthUser(body)) {
    throw new FarmsApiError("Unrecognised session response.", 502);
  }
  return body;
}
