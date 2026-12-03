/**
 * A full directory refresh costs the backend a complete pagination walk per
 * cached key, so repeated presses inside this window are acknowledged but not
 * repeated. Best effort only: the timestamp lives in one server process.
 */
export const REFRESH_THROTTLE_MS = 30_000;

let lastRefreshAt = Number.NEGATIVE_INFINITY;

/** Claims the refresh slot; false when one already ran inside the window. */
export function claimRefreshSlot(now = Date.now()): boolean {
  if (now - lastRefreshAt < REFRESH_THROTTLE_MS) return false;
  lastRefreshAt = now;
  return true;
}

/** Test seam: forget the last refresh. */
export function resetRefreshThrottle() {
  lastRefreshAt = Number.NEGATIVE_INFINITY;
}
