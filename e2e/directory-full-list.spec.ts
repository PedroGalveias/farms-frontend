import { expect, test, type Page } from "@playwright/test";
import { waitForHydration } from "./support/hydration";

/**
 * The home page renders only the first page of results and fetches the full
 * directory after hydration (audit A5). These pin what happens around that
 * fetch: a change made before it lands waits for it, and a failure offers a
 * retry instead of presenting the first page as the answer.
 */

const isFullList = (url: URL) =>
  url.pathname === "/api/farms" &&
  !url.searchParams.has("ids") &&
  !url.searchParams.has("view");

function resultsHeading(page: Page) {
  return page.getByRole("heading", { name: /^\d+\s+farms$/i });
}

async function reportedTotal(page: Page) {
  const text = await resultsHeading(page).innerText();
  return Number(text.match(/\d+/)?.[0] ?? 0);
}

test("the server sends one page of farms with the exact total", async ({
  page,
  request,
}) => {
  const html = await (await request.get("/")).text();
  const cards = html.match(/<article\b/g) ?? [];
  expect(cards.length).toBeGreaterThan(0);
  expect(cards.length).toBeLessThanOrEqual(24);

  await page.goto("/");
  await expect(resultsHeading(page)).toBeVisible();
  expect(await reportedTotal(page)).toBeGreaterThan(24);
});

test("typing before the full list lands applies once it does", async ({
  page,
}) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(isFullList, async (route) => {
    await held;
    await route.continue();
  });

  await page.goto("/");
  await waitForHydration(page);
  const all = await reportedTotal(page);

  const search = page.getByRole("combobox", { name: /search/i }).first();
  await search.fill("Berghof");
  await expect(page.getByText("Loading all farms…").first()).toBeVisible();
  await expect(resultsHeading(page)).toHaveCount(0);

  release();

  await expect(search).toHaveValue("Berghof");
  const names = page.locator("article").getByRole("heading", {
    name: /Berghof/,
  });
  await expect(names.first()).toBeVisible();
  const matched = await reportedTotal(page);
  expect(matched).toBeGreaterThan(0);
  expect(matched).toBeLessThan(all);
});

test("a failed full list offers a retry, then recovers", async ({ page }) => {
  let fail = true;
  await page.route(isFullList, async (route) => {
    if (fail) await route.abort();
    else await route.continue();
  });

  await page.goto("/");
  await waitForHydration(page);
  // The first page still shows.
  await expect(page.locator("article").first()).toBeVisible();

  const search = page.getByRole("combobox", { name: /search/i }).first();
  await search.fill("Berghof");
  await expect(
    page.getByText("The farm data could not be loaded.").first(),
  ).toBeVisible();

  fail = false;
  await page
    .getByRole("button", { name: /refresh/i })
    .last()
    .click();
  await expect(
    page
      .locator("article")
      .getByRole("heading", { name: /Berghof/ })
      .first(),
  ).toBeVisible();
});
