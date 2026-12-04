import { expect, test } from "@playwright/test";
import { gotoHydrated, waitForHydration } from "./support/hydration";

/**
 * Offline after a long browse (audit C2).
 *
 * The service worker used to keep pages, API responses and JS chunks in one
 * 80-entry FIFO cache. Every page visit pushed the oldest entries out — the
 * chunks, cached first — so the last page you saw came back offline as dead
 * server HTML: no JS, no filters, no search. Pages now have their own bounded
 * cache and cannot evict the chunks.
 */
const CANTONS = [
  "AG",
  "AI",
  "AR",
  "BE",
  "BL",
  "BS",
  "FR",
  "GE",
  "GL",
  "GR",
  "JU",
  "LU",
  "NE",
  "NW",
  "OW",
  "SG",
  "SH",
  "SO",
  "SZ",
  "TG",
  "TI",
  "UR",
  "VD",
  "VS",
  "ZG",
  "ZH",
];

test.describe("offline after browsing", () => {
  // Service workers register in production builds only; Chromium is enough
  // to exercise Cache Storage, and the browse loop is long.
  test.skip(
    ({ browserName }) => browserName !== "chromium",
    "service-worker caching is exercised on Chromium",
  );
  test.setTimeout(180_000);

  test("the last directory view stays interactive offline", async ({
    page,
    context,
  }) => {
    await gotoHydrated(page, "/");
    // Wait for the worker to take control (it claims clients on activate).
    await expect
      .poll(() => page.evaluate(() => !!navigator.serviceWorker?.controller), {
        timeout: 20_000,
      })
      .toBe(true);

    // A long browse: far more page writes than the old shared cache held.
    for (const code of CANTONS) {
      await page.goto(`/canton/${code}`, { waitUntil: "load" });
      await page.goto(`/?canton=${code}`, { waitUntil: "load" });
    }

    // The view to come back to, with a filter applied.
    await gotoHydrated(page, "/?canton=BE");
    // Let the worker's cache writes (waitUntil) finish.
    await page.waitForTimeout(1_000);

    // Every chunk this page runs on is in the worker's cache. The browser's
    // HTTP cache can mask a missing one in a test, but not on a phone that
    // has been offline (or short on storage) for a while.
    const missing = await page.evaluate(async () => {
      const urls = performance
        .getEntriesByType("resource")
        .map((entry) => entry.name)
        .filter((url) => new URL(url).pathname.startsWith("/_next/static/"));
      const checks = await Promise.all(
        [...new Set(urls)].map(async (url) =>
          (await caches.match(url)) ? null : new URL(url).pathname,
        ),
      );
      return checks.filter(Boolean);
    });
    expect(missing).toEqual([]);

    await context.setOffline(true);
    try {
      await page.reload();
      // Hydration needs the JS chunks: dead server HTML never gets here.
      await waitForHydration(page);
      await expect(
        page
          .getByRole("button", { name: /^Canton:/ })
          .and(page.locator('[aria-haspopup="listbox"]')),
      ).toContainText(/Bern/);

      // And it is interactive: the search still filters the cached list.
      const search = page.getByRole("combobox", { name: /search/i }).first();
      await search.fill("zzzz-no-such-farm");
      await expect(
        page.getByRole("heading", { name: /no farms match/i }),
      ).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
  });
});
