import { expect, test } from "@playwright/test";
import { gotoHydrated } from "./support/hydration";

test.describe("home page", () => {
  test("renders the hero and primary calls to action", async ({ page }) => {
    await page.goto("/");

    await expect(
      page.getByRole("heading", { name: /fresh from a farm/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /start quick search/i }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /add a farm/i }).first(),
    ).toBeVisible();
  });

  test("shows the seasonal produce card", async ({ page }) => {
    await page.goto("/");
    // .first() rides out a brief hydration-time duplicate of this label (the
    // SSR markup has exactly one; a second appears transiently on the client).
    await expect(page.getByText(/in season now/i).first()).toBeVisible();
  });

  test("switches to dark mode from Settings (the only theme control)", async ({
    page,
  }) => {
    await gotoHydrated(page, "/");
    const html = page.locator("html");
    await expect(html).not.toHaveClass(/dark/);
    // The chrome carries no theme switch any more — Settings owns it.
    await expect(page.getByRole("switch", { name: /mode/i })).toHaveCount(0);

    await gotoHydrated(page, "/settings");
    const dark = page.getByRole("radio", { name: /^dark$/i });
    await dark.click();
    await expect(dark).toHaveAttribute("aria-checked", "true");
    await expect(html).toHaveClass(/dark/);
  });
});

test("navigates to the quick-search experience", async ({ page }) => {
  await page.goto("/quick-search");
  await expect(page).toHaveURL(/\/quick-search$/);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
});

test("health endpoint reports ok", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.ok()).toBeTruthy();
  const body = await response.json();
  expect(body).toMatchObject({ ok: true, service: "farm-frontend" });
});
