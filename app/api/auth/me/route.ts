import { NextResponse, type NextRequest } from "next/server";
import { fetchCurrentUser } from "@/lib/auth-service";

// Lets the client AuthProvider re-check the session after login/logout. Returns
// { user } (null when unauthenticated) — never leaks the session cookie value.
//
// A backend that cannot be reached is a 503, not { user: null }: the client
// keeps its last known state on a non-OK response, so a cold backend no longer
// shows signed-in members as signed out.
export async function GET(req: NextRequest) {
  try {
    const user = await fetchCurrentUser(req.headers.get("cookie") ?? "");
    return NextResponse.json(
      { user },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { user: null, error: "Session check unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
