import { expect, test } from "@playwright/test";

test.describe("SEO endpoints", () => {
  test("robots.txt allows crawling and points at the sitemap", async ({
    request,
  }) => {
    const response = await request.get("/robots.txt");
    expect(response.ok()).toBeTruthy();
    const body = await response.text();
    expect(body).toMatch(/User-Agent: \*/i);
    expect(body).toMatch(/Sitemap:\s*https?:\/\/\S+\/sitemap\.xml/i);
  });

  test("sitemap.xml is valid XML listing the home route", async ({
    request,
  }) => {
    const response = await request.get("/sitemap.xml");
    expect(response.ok()).toBeTruthy();
    expect(response.headers()["content-type"]).toMatch(/xml/);
    const body = await response.text();
    expect(body).toContain("<urlset");
    // The home route is always present even if the backend is unavailable.
    expect(body).toMatch(/<loc>https?:\/\/[^<]+\/<\/loc>/);
  });

  test("robots.txt lets crawlers read the noindex pages", async ({
    request,
  }) => {
    const body = await (await request.get("/robots.txt")).text();
    expect(body).not.toMatch(/Disallow:\s*\/verify-email/i);
  });

  for (const path of ["/verify-email", "/offline", "/de/offline"]) {
    test(`${path} is marked noindex`, async ({ request }) => {
      const html = await (await request.get(path)).text();
      expect(html).toMatch(
        /<meta name="robots" content="noindex, nofollow"\/?>/,
      );
    });
  }

  test("quick search has a title and hreflang alternates", async ({
    request,
  }) => {
    const html = await (await request.get("/de/quick-search")).text();
    expect(html).toMatch(/<title>Schnellsuche \| farms<\/title>/);
    expect(html).toMatch(
      /<link rel="alternate" hrefLang="fr"[^>]*\/fr\/quick-search"/,
    );
  });

  test("pages carry a report-only CSP", async ({ request }) => {
    const response = await request.get("/");
    const csp = response.headers()["content-security-policy-report-only"];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("report-uri /api/csp-report");
    expect(response.headers()["content-security-policy"]).toBeUndefined();
  });
});
