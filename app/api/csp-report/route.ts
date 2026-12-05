import { NextResponse } from "next/server";

/**
 * Receives Content-Security-Policy-Report-Only violations (audit B5).
 *
 * Nothing is stored. A sample of reports is logged as one line each — the
 * violated directive and the blocked resource's origin — which is all that is
 * needed to decide what an enforcing policy must allow. Both report formats
 * arrive here: `application/csp-report` (report-uri) and
 * `application/reports+json` (the Reporting API, an array of reports).
 *
 * No same-origin check: browsers send these reports without page context, and
 * the endpoint does nothing an attacker could amplify beyond a capped, sampled
 * log line built only from sanitised fragments.
 */

const MAX_BODY_BYTES = 4096;
// Log roughly one report in ten; a single page can emit dozens at once.
const SAMPLE_RATE = 0.1;

interface Violation {
  directive: string;
  blocked: string;
}

/** A directive name: lowercase words and dashes, nothing else. */
function directiveOf(value: unknown): string {
  const text =
    typeof value === "string" ? (value.trim().split(/\s+/)[0] ?? "") : "";
  return /^[a-z-]{1,40}$/.test(text) ? text : "unknown";
}

/** The blocked resource as an origin or a keyword (inline, eval, data…). */
function blockedOf(value: unknown): string {
  if (typeof value !== "string" || !value) return "unknown";
  try {
    const url = new URL(value);
    if (url.protocol === "http:" || url.protocol === "https:") {
      return url.origin.slice(0, 100);
    }
    return url.protocol.replace(/[^a-z-]/g, "") || "unknown";
  } catch {
    return /^[a-z-]{1,20}$/.test(value) ? value : "unknown";
  }
}

function violationsFrom(parsed: unknown): Violation[] {
  const list = Array.isArray(parsed) ? parsed : [parsed];
  const out: Violation[] = [];
  for (const item of list.slice(0, 20)) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    // report-uri: { "csp-report": {...} }; Reporting API: { type, body }.
    const body = (record["csp-report"] ?? record.body) as
      Record<string, unknown> | undefined;
    if (typeof body !== "object" || body === null) continue;
    out.push({
      directive: directiveOf(
        body["effective-directive"] ??
          body.effectiveDirective ??
          body["violated-directive"],
      ),
      blocked: blockedOf(body["blocked-uri"] ?? body.blockedURL),
    });
  }
  return out;
}

export async function POST(request: Request) {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) {
    return new NextResponse(null, { status: 413 });
  }
  let text: string;
  try {
    text = await request.text();
  } catch {
    return new NextResponse(null, { status: 204 });
  }
  if (text.length > MAX_BODY_BYTES) {
    return new NextResponse(null, { status: 413 });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return new NextResponse(null, { status: 204 });
  }

  for (const { directive, blocked } of violationsFrom(parsed)) {
    if (Math.random() < SAMPLE_RATE) {
      console.info(`[csp-report] ${directive} blocked ${blocked}`);
    }
  }
  return new NextResponse(null, { status: 204 });
}
