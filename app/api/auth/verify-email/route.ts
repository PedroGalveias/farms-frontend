import { NextResponse, type NextRequest } from "next/server";
import { getFarmsApiBaseUrl } from "@/lib/backend";
import { isSameOrigin } from "@/lib/auth";
import { relayJson } from "@/lib/bff";

const TIMEOUT_MS = 8000;

// Relay {token} to the backend and return its status verbatim
// (200 verified / 400 invalid|expired|used).
export async function POST(req: NextRequest) {
  if (!isSameOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let backendRes: Response;
  try {
    backendRes = await fetch(`${getFarmsApiBaseUrl()}/verify-email`, {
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

  // Status verbatim; the body re-serialised (audit B4a).
  return relayJson(backendRes);
}
