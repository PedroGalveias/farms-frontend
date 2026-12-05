// Backend-for-frontend helpers for the auth route handlers (audit B4).
// The browser only ever talks to these routes; nothing the backend returns
// reaches it unexamined: bodies are re-serialised from whitelisted shapes and
// session cookies are re-issued with this site's attributes.

import { NextResponse } from "next/server";
import { isAuthUser } from "@/lib/auth";

const GENERIC_ERROR = "The request could not be completed.";

// Statuses whose responses must not carry a body (Response throws on one).
const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

/** The error shape the client may see: `{ error: string }`, nothing else. */
function errorBody(parsed: unknown): { error: string } {
  if (
    typeof parsed === "object" &&
    parsed !== null &&
    typeof (parsed as { error?: unknown }).error === "string"
  ) {
    const error = (parsed as { error: string }).error.slice(0, 300);
    if (error.trim()) return { error };
  }
  return { error: GENERIC_ERROR };
}

/** A signed-in user, reduced to the fields the client uses. */
export function authUserBody(parsed: unknown): Record<string, unknown> | null {
  if (!isAuthUser(parsed)) return null;
  const { user_id, role, username } = parsed;
  return username === undefined
    ? { user_id, role }
    : { user_id, role, username };
}

/**
 * Re-serialise a backend response for the browser.
 *
 * - 2xx: `pickSuccess(parsed JSON)`; a body it rejects (or non-JSON) becomes
 *   `{}` — the status still tells the client it worked.
 * - otherwise: `{ error }` when the backend sent a string error, else a
 *   generic one, at the same status.
 *
 * The backend's Content-Type is never reflected: every body is JSON we built.
 */
export async function relayJson(
  backendRes: Response,
  pickSuccess: (parsed: unknown) => Record<string, unknown> | null = () => null,
): Promise<NextResponse> {
  const status = backendRes.status;
  if (NULL_BODY_STATUSES.has(status)) {
    return new NextResponse(null, { status });
  }
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(await backendRes.text());
  } catch {
    parsed = null;
  }
  const body = backendRes.ok ? (pickSuccess(parsed) ?? {}) : errorBody(parsed);
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function isLocalHttp(requestUrl: URL): boolean {
  return (
    requestUrl.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(requestUrl.hostname)
  );
}

// Attributes this site decides, not the backend.
const OWNED_ATTRIBUTES = new Set([
  "domain",
  "path",
  "samesite",
  "secure",
  "httponly",
  "partitioned",
]);

/**
 * Re-issue a backend `Set-Cookie` with this site's attributes (audit B4b):
 * `HttpOnly; SameSite=Lax; Path=/`, `Secure` everywhere except plain-HTTP
 * localhost, and no `Domain` (host-only). Expiry attributes are kept.
 * Returns null for a header without a `name=value` pair.
 */
export function normalizeSetCookie(
  header: string,
  requestUrl: URL,
): string | null {
  const [pair, ...attributes] = header.split(";").map((part) => part.trim());
  if (!pair || !/^[^=\s;]+=/.test(pair)) return null;
  const kept = attributes.filter((attribute) => {
    const name = (attribute.split("=")[0] ?? "").trim().toLowerCase();
    return attribute !== "" && !OWNED_ATTRIBUTES.has(name);
  });
  const owned = ["Path=/", "HttpOnly", "SameSite=Lax"];
  if (!isLocalHttp(requestUrl)) owned.push("Secure");
  return [pair, ...kept, ...owned].join("; ");
}

/** Append the backend's session cookies to `res`, normalised. */
export function relaySetCookies(
  backendRes: Response,
  res: NextResponse,
  requestUrl: URL,
): void {
  for (const cookie of backendRes.headers.getSetCookie()) {
    const normalized = normalizeSetCookie(cookie, requestUrl);
    if (normalized) res.headers.append("set-cookie", normalized);
  }
}
