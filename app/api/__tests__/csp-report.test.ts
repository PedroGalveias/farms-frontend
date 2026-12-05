import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/csp-report/route";

function report(body: unknown, type = "application/csp-report") {
  return new Request("http://localhost:3000/api/csp-report", {
    method: "POST",
    headers: { "content-type": type },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

afterEach(() => vi.restoreAllMocks());

describe("POST /api/csp-report", () => {
  it("logs the directive and blocked origin of a report-uri report", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const res = await POST(
      report({
        "csp-report": {
          "effective-directive": "img-src",
          "blocked-uri": "https://cdn.example/a/b.png?token=secret",
        },
      }),
    );
    expect(res.status).toBe(204);
    expect(info).toHaveBeenCalledWith(
      "[csp-report] img-src blocked https://cdn.example",
    );
  });

  it("reads Reporting API batches", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await POST(
      report(
        [
          {
            type: "csp-violation",
            body: {
              effectiveDirective: "script-src-elem",
              blockedURL: "inline",
            },
          },
        ],
        "application/reports+json",
      ),
    );
    expect(info).toHaveBeenCalledWith(
      "[csp-report] script-src-elem blocked inline",
    );
  });

  it("never logs attacker-shaped fragments", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await POST(
      report({
        "csp-report": {
          "effective-directive": "img-src\n[admin] forged",
          "blocked-uri": "javascript:alert(1)\r\nX",
        },
      }),
    );
    const line = String(info.mock.calls[0]![0]);
    expect(line).not.toMatch(/[\r\n]|forged|alert/);
  });

  it("samples the log", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.99);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await POST(report({ "csp-report": { "effective-directive": "img-src" } }));
    expect(info).not.toHaveBeenCalled();
  });

  it("refuses a body over 4 KB and ignores junk", async () => {
    expect((await POST(report("x".repeat(5000)))).status).toBe(413);
    expect((await POST(report("not json"))).status).toBe(204);
  });
});
