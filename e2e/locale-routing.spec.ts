import { expect, test } from "@playwright/test";

// The locale proxy (proxy.ts) against a real production server: English is
// canonical and unprefixed, /en/* collapses onto it, a saved locale cookie
// sends the visitor to their language, and Accept-Language is deliberately
// ignored so crawlers and first-time visitors always get the canonical page.

test.describe("locale routing", () => {
  test("serves unprefixed URLs in English without redirecting", async ({
    request,
  }) => {
    const response = await request.get("/canton/be?view=map", {
      maxRedirects: 0,
    });
    expect(response.status()).toBe(200);
    expect(await response.text()).toMatch(/<html[^>]*lang="en"/);
  });

  test("ignores Accept-Language when no locale was chosen", async ({
    request,
  }) => {
    const response = await request.get("/canton/be", {
      headers: { "Accept-Language": "de-CH,de;q=0.9" },
      maxRedirects: 0,
    });
    expect(response.status()).toBe(200);
    expect(await response.text()).toMatch(/<html[^>]*lang="en"/);
  });

  test("308s /en URLs to the canonical URL and keeps the query", async ({
    request,
  }) => {
    const response = await request.get("/en/canton/be?view=map&q=honey", {
      maxRedirects: 0,
    });
    expect(response.status()).toBe(308);
    expect(new URL(response.headers().location!, "http://x").pathname).toBe(
      "/canton/be",
    );
    expect(response.headers().location).toContain("view=map&q=honey");
  });

  test("sends a visitor with a saved locale to it, keeping the query", async ({
    request,
  }) => {
    const response = await request.get("/canton/be?view=map", {
      headers: { Cookie: "farms.locale=fr" },
      maxRedirects: 0,
    });
    expect(response.status()).toBe(307);
    const location = new URL(response.headers().location!, "http://x");
    expect(location.pathname).toBe("/fr/canton/be");
    expect(location.search).toBe("?view=map");
  });

  test("ignores an unknown locale cookie", async ({ request }) => {
    const response = await request.get("/canton/be", {
      headers: { Cookie: "farms.locale=xx" },
      maxRedirects: 0,
    });
    expect(response.status()).toBe(200);
  });

  test("serves prefixed locales directly in that language", async ({
    request,
  }) => {
    const response = await request.get("/de/canton/be", { maxRedirects: 0 });
    expect(response.status()).toBe(200);
    expect(await response.text()).toMatch(/<html[^>]*lang="de"/);
  });

  test("leaves API routes and static files alone", async ({ request }) => {
    const health = await request.get("/api/health", {
      headers: { Cookie: "farms.locale=de" },
      maxRedirects: 0,
    });
    expect(health.status()).toBeLessThan(300);
    const sw = await request.get("/sw.js", {
      headers: { Cookie: "farms.locale=de" },
      maxRedirects: 0,
    });
    expect(sw.status()).toBe(200);
  });
});
