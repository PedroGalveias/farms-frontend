import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import proxy, { config } from "@/proxy";

function run(path: string, cookie?: string) {
  const request = new NextRequest(new URL(path, "https://farms.example"), {
    headers: cookie ? { cookie } : undefined,
  });
  return proxy(request);
}

describe("locale proxy", () => {
  it("passes prefixed locales straight through", () => {
    const response = run("/de/canton/be");
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("location")).toBeNull();
  });

  it("308s /en URLs to the canonical unprefixed URL, keeping the query", () => {
    const response = run("/en/canton/be?q=apples");
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(
      "https://farms.example/canton/be?q=apples",
    );
    expect(run("/en").headers.get("location")).toBe("https://farms.example/");
  });

  it("rewrites unprefixed URLs to the English segment without redirecting", () => {
    const response = run("/canton/be?q=x");
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-rewrite")).toBe(
      "https://farms.example/en/canton/be?q=x",
    );
    expect(run("/").headers.get("x-middleware-rewrite")).toBe(
      "https://farms.example/en",
    );
  });

  it("sends a visitor with a saved locale cookie to that locale", () => {
    const response = run("/canton/be?q=x", "farms.locale=fr");
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://farms.example/fr/canton/be?q=x",
    );
    expect(run("/", "farms.locale=it").headers.get("location")).toBe(
      "https://farms.example/it",
    );
  });

  it("ignores an unknown or English locale cookie", () => {
    for (const cookie of ["farms.locale=xx", "farms.locale=en"]) {
      const response = run("/saved", cookie);
      expect(response.headers.get("x-middleware-rewrite")).toBe(
        "https://farms.example/en/saved",
      );
    }
  });

  it("matches pages but not API, Next internals, files or metadata routes", () => {
    const matcher = new RegExp(`^${config.matcher[0]}$`);
    for (const path of ["/", "/canton/be", "/de/farm/1"]) {
      expect(matcher.test(path)).toBe(true);
    }
    for (const path of [
      "/api/farms",
      "/_next/static/a.js",
      "/sw.js",
      "/robots.txt",
      "/sitemap.xml",
      "/manifest.webmanifest",
      "/apple-icon",
    ]) {
      expect(matcher.test(path)).toBe(false);
    }
  });
});
