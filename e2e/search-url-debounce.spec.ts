import { expect, test } from "@playwright/test";
import { gotoHydrated } from "./support/hydration";

/**
 * The directory search is mirrored into the URL ~250 ms after typing pauses
 * (audit A4b): writing it per keystroke cost a router-state update per
 * character. The debounce must never lose or misplace a query:
 *  - leaving within the window still records it (flush on focusout), so Back
 *    returns to the search the visitor typed;
 *  - Back within the window must not let the late write land on the entry
 *    Back returned to.
 */
test.describe("search → URL debounce races", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("following a link right after typing keeps the query for Back", async ({
    page,
  }) => {
    await gotoHydrated(page, "/");
    const search = page.getByRole("combobox", { name: /search/i }).first();
    await search.click();
    await page.keyboard.type("Berg", { delay: 20 });
    // Well inside the debounce window.
    await page.locator('aside a[href$="/saved"]').first().click();
    await expect(page).toHaveURL(/\/saved$/);

    await page.goBack();
    await expect(page).toHaveURL(/[?&]q=Berg(&|$)/);
    await expect(
      page.getByRole("combobox", { name: /search/i }).first(),
    ).toHaveValue("Berg");
  });

  test("Back right after typing leaves the previous entry untouched", async ({
    page,
  }) => {
    await gotoHydrated(page, "/saved");
    await page.locator('aside a[href="/"]').last().click();
    await expect(page).toHaveURL((url) => url.pathname === "/");
    const search = page.getByRole("combobox", { name: /search/i }).first();
    await expect(search).toBeVisible();
    // Fake timers from here on, so the debounce cannot fire "late" behind a
    // wall-clock wait: time moves past it only when the test says so.
    await page.clock.install();
    await search.click();
    await page.keyboard.type("Berg", { delay: 20 });
    await page.goBack();

    await expect(page).toHaveURL(/\/saved$/);
    // Well past the debounce: a write that escaped cancellation fires here.
    await page.clock.runFor(1_000);
    await expect(page).toHaveURL(/\/saved$/);
    expect(new URL(page.url()).search).toBe("");
  });

  test("the URL catches up once typing pauses", async ({ page }) => {
    await gotoHydrated(page, "/");
    const search = page.getByRole("combobox", { name: /search/i }).first();
    await search.click();
    await page.keyboard.type("Berghof", { delay: 30 });
    await expect(page).toHaveURL(/[?&]q=Berghof(&|$)/);
  });
});
