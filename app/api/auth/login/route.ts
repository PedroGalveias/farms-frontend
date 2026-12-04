import { NextResponse, type NextRequest } from "next/server";
import { getFarmsApiBaseUrl } from "@/lib/backend";
import { isSameOrigin } from "@/lib/auth";
import { authUserBody, relayJson, relaySetCookies } from "@/lib/bff";

const TIMEOUT_MS = 8000;

// Relay credentials to the backend; on success re-issue the backend's
// httpOnly session cookie on our (same-origin) response so the browser stores
// it for this origin. The cookie value is never exposed to client JS.
export async function POST(req: NextRequest) {
  if (!isSameOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let backendRes: Response;
  try {
    backendRes = await fetch(`${getFarmsApiBaseUrl()}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: await req.text(),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return NextResponse.json(
      { error: "The service is unavailable. Please try again." },
      { status: 503 },
    );
  }

  // Only the user fields the client reads, and the session cookie re-issued
  // with this site's attributes (audit B4a/b).
  const res = await relayJson(backendRes, authUserBody);
  relaySetCookies(backendRes, res, req.nextUrl);

  return res;
}
