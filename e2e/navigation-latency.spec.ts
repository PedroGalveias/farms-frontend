import { expect, test, type Page } from "@playwright/test";
import { gotoHydrated } from "./support/hydration";

/**
 * Regressions from the old global View Transition click interceptor (audit
 * A1 / S3), plus the Reveal re-arming it hid (A3).
 *
 * The interceptor called preventDefault on every internal link click and
 * navigated itself, so:
 *  - A1a: a <Link>'s own onClick never ran (menus stayed open, haptics were
 *    silent);
 *  - S3:  a hop that kept the pathname (/?canton=BE → /) froze the page for
 *    its full 1.2 s settle timeout, because "settled" was keyed on pathname.
 */

test.describe("internal links run their own handlers (A1a)", () => {
  test("the account menu closes when its Profile link is followed", async ({
    page,
  }) => {
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({
        json: { user: { user_id: "u-1", role: "user", username: "tester" } },
      }),
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoHydrated(page, "/");

    const rail = page.locator("aside");
    await rail.getByRole("button", { name: /account|tester/i }).click();
    const profile = page.getByRole("menuitem", { name: /profile/i });
    await expect(profile).toBeVisible();

    await profile.click();
    await expect(page.getByRole("menuitem", { name: /profile/i })).toHaveCount(
      0,
    );
  });

  test("mobile tab bar links fire their haptic tick", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __vibrations: number };
      w.__vibrations = 0;
      Object.defineProperty(navigator, "vibrate", {
        configurable: true,
        value: () => {
          w.__vibrations++;
          return true;
        },
      });
    });
    await page.setViewportSize({ width: 390, height: 780 });
    await gotoHydrated(page, "/");

    const tabBar = page.getByRole("navigation").filter({
      has: page.locator('a[href$="/quick-search"]'),
    });
    await tabBar.locator('a[href$="/quick-search"]').last().click();
    await expect(page).toHaveURL(/\/quick-search$/);
    expect(
      await page.evaluate(
        () => (window as unknown as { __vibrations: number }).__vibrations,
      ),
    ).toBeGreaterThan(0);
  });
});

/**
 * Records how long each View Transition held the old frame (its update
 * callback). The URL changes *inside* that callback, so the URL alone cannot
 * see the freeze — the page just stops painting until the callback resolves.
 */
async function recordTransitionFreezes(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __vtFreezes: number[] };
    w.__vtFreezes = [];
    const start = Document.prototype.startViewTransition;
    if (!start) return;
    Document.prototype.startViewTransition = function (
      this: Document,
      ...args: Parameters<typeof start>
    ) {
      const t0 = performance.now();
      const vt = start.apply(this, args);
      void vt.updateCallbackDone.finally(() =>
        w.__vtFreezes.push(performance.now() - t0),
      );
      return vt;
    } as typeof start;
  });
}

async function longestFreeze(page: Page) {
  // Let any pending transition resolve before reading.
  await page.waitForTimeout(1_500);
  return page.evaluate(() =>
    Math.max(
      0,
      ...(window as unknown as { __vtFreezes: number[] }).__vtFreezes,
    ),
  );
}

test.describe("same-path navigation is immediate (S3)", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.beforeEach(({ page }) => recordTransitionFreezes(page));

  test("logo from a filtered directory clears the filter", async ({ page }) => {
    await gotoHydrated(page, "/?canton=BE");
    const started = Date.now();
    await page.locator('aside a[href="/"]').first().click();
    await expect(page).toHaveURL((url) => url.search === "");
    // The old interceptor froze here for its 1.2 s timeout. Generous bound:
    // CI is slow, but nowhere near a full timeout plus a render.
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(await longestFreeze(page)).toBeLessThan(300);
  });

  test("⌘K navigation to the current route does not freeze", async ({
    page,
  }) => {
    await gotoHydrated(page, "/?canton=BE");
    // The ⌘K listener lives in the lazily loaded palette chunk, so an early
    // press can be a no-op; retry the shortcut until the dialog opens (the
    // same pattern as a11y.spec).
    await expect(async () => {
      await page.keyboard.press("ControlOrMeta+k");
      await expect(page.locator("dialog[open]")).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 15_000 });
    const input = page.locator("dialog[open]").getByRole("combobox");
    await input.fill("directory");
    const started = Date.now();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL((url) => url.pathname === "/");
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(await longestFreeze(page)).toBeLessThan(300);
  });
});

test.describe("card entrances play once (A3)", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("filtering does not re-hide the result cards", async ({ page }) => {
    await gotoHydrated(page, "/");
    const search = page.getByPlaceholder(/search by name/i).first();
    await search.fill("hof");
    await expect(page).toHaveURL(/q=hof/);
    await search.fill("");
    await expect(page).not.toHaveURL(/q=/);

    // Every card on screen is visible right now — none was re-armed into the
    // hidden "reveal" state by the list changing underneath it.
    const cards = page.locator("main article, main [data-farm-card]");
    const count = await cards.count();
    for (let i = 0; i < Math.min(count, 6); i++) {
      const card = cards.nth(i);
      if (!(await card.isVisible())) continue;
      const opacity = await card.evaluate((el) => {
        let node: Element | null = el;
        let value = 1;
        while (node && node !== document.body) {
          value *= Number(getComputedStyle(node).opacity);
          node = node.parentElement;
        }
        return value;
      });
      expect(opacity).toBeGreaterThan(0.95);
    }
  });

  test("above-the-fold content is visible in the server HTML", async ({
    request,
  }) => {
    const html = await (await request.get("/")).text();
    // No element is shipped in the hidden reveal state; only the client may
    // arm a reveal, and only below the fold.
    expect(html).not.toMatch(/class="reveal[ "]/);
  });
});
