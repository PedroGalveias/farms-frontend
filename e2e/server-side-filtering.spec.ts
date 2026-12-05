import { expect, test, type Page } from "@playwright/test";
import { waitForHydration } from "./support/hydration";

/**
 * The directory now asks the API for a filtered subset instead of downloading
 * every farm and filtering locally.
 *
 * The failure this guards against is specific and was the reason the change sat
 * blocked for weeks: the filter picker used to derive its options from the
 * farms it was handed, so the moment the server returned only Bern's farms the
 * canton dropdown offered only Bern — and a visitor could not get back out.
 * Counts now come from `GET /facets`, which always sees the whole directory.
 */

/**
 * The rendered card count is capped by pagination, so it is the same on every
 * URL and proves nothing. The reported total is what moves.
 *
 * Polled rather than read once. The route is partially prerendered: the shell
 * arrives as static HTML and the directory — the total with it — streams in
 * behind its Suspense boundary. `networkidle` says the network went quiet, not
 * that React has committed the streamed content, so a single innerText can
 * catch a placeholder. Waiting for a number greater than zero waits for the
 * real value; every caller here asserts on a positive total anyway.
 */
async function reportedTotal(page: Page, url: string): Promise<number> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(url);
  // The streamed count can precede hydration; wait for handlers before interacting.
  await expect(page.locator("html")).toHaveAttribute(
    "data-theme-hydrated",
    "true",
  );

  return currentReportedTotal(page);
}

async function currentReportedTotal(page: Page): Promise<number> {
  let total = 0;
  await expect(async () => {
    const text = await page
      .getByText(/\d+\s+farms/i)
      .first()
      .innerText();
    total = Number(text.match(/\d+/)?.[0] ?? 0);
    expect(total).toBeGreaterThan(0);
  }).toPass({ timeout: 15_000 });

  return total;
}

test.describe("server-side directory filtering", () => {
  test("a canton-filtered URL still offers every other canton", async ({
    page,
  }) => {
    await page.goto("/?canton=BE");
    await expect(page.locator("html")).toHaveAttribute(
      "data-theme-hydrated",
      "true",
    );

    const trigger = page
      .getByRole("button", { name: /^Canton:/ })
      .and(page.locator('[aria-haspopup="listbox"]'));
    await trigger.scrollIntoViewIfNeeded();
    await expect(async () => {
      if ((await trigger.getAttribute("aria-expanded")) !== "true") {
        await trigger.click();
      }
      await expect(trigger).toHaveAttribute("aria-expanded", "true", {
        timeout: 1000,
      });
    }).toPass({ timeout: 15_000 });

    const listbox = page.getByRole("listbox");
    await expect(listbox).toBeVisible();

    // The whole point. If the options were derived from the filtered list this
    // would be 1 (Bern, or Bern plus "all") and the filter would be a one-way
    // door.
    const options = listbox.getByRole("option");
    expect(await options.count()).toBeGreaterThan(3);

    // And specifically: a canton the visitor did NOT filter to is still there.
    await expect(
      listbox.getByRole("option", { name: /Z(ü|u)rich|ZH/i }).first(),
    ).toBeVisible();
  });

  test("a filtered URL reports fewer farms than the unfiltered one", async ({
    page,
  }) => {
    const all = await reportedTotal(page, "/");
    const bern = await reportedTotal(page, "/?canton=BE");

    // Proves the filter reached the server AND that the client did not undo it.
    expect(bern).toBeLessThan(all);
  });

  test("switching canton after landing on a filtered URL fetches the new canton", async ({
    page,
  }) => {
    await reportedTotal(page, "/?canton=BE");
    const trigger = page
      .getByRole("button", { name: /^Canton:/ })
      .and(page.locator('[aria-haspopup="listbox"]'));
    await trigger.scrollIntoViewIfNeeded();
    await expect(async () => {
      if ((await trigger.getAttribute("aria-expanded")) !== "true") {
        await trigger.click();
      }
      await expect(trigger).toHaveAttribute("aria-expanded", "true", {
        timeout: 1000,
      });
    }).toPass({ timeout: 15_000 });
    const listbox = page.getByRole("listbox");
    await expect(listbox).toBeVisible();
    await listbox.focus();
    await expect(listbox).toBeFocused();
    // Use the select's keyboard typeahead. Firefox scrolls a distant option
    // into view before Playwright dispatches click; the page-level scroll
    // listener correctly closes the floating menu, detaching that option.
    await listbox.press("v");
    await listbox.press("Enter");

    await expect(page).toHaveURL(/canton=VD/);
    expect(await currentReportedTotal(page)).toBeGreaterThan(0);
  });

  test("clearing the filter restores the full directory", async ({ page }) => {
    const all = await reportedTotal(page, "/");
    const bern = await reportedTotal(page, "/?canton=BE");
    await page.getByRole("button", { name: "Reset", exact: true }).click();

    expect(all).toBeGreaterThan(bern);
    await expect(page).not.toHaveURL(/canton=/);
    await expect.poll(() => currentReportedTotal(page)).toBe(all);
  });
});

/**
 * The header home link (`href="/"`). The mobile header and the desktop rail
 * each carry one and only one of them is shown per viewport.
 */
function homeLink(page: Page) {
  return page.locator('a[href="/"]:visible').first();
}

/** The rendered results list (absent while the directory is updating). */
function resultsSection(page: Page) {
  return page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: /^\d+\s+farms$/i }) });
}

async function pickCanton(page: Page, key: string) {
  const trigger = page
    .getByRole("button", { name: /^Canton:/ })
    .and(page.locator('[aria-haspopup="listbox"]'));
  await trigger.scrollIntoViewIfNeeded();
  await expect(async () => {
    if ((await trigger.getAttribute("aria-expanded")) !== "true") {
      await trigger.click();
    }
    await expect(trigger).toHaveAttribute("aria-expanded", "true", {
      timeout: 1000,
    });
  }).toPass({ timeout: 15_000 });
  const listbox = page.getByRole("listbox");
  await expect(listbox).toBeVisible();
  await listbox.focus();
  await listbox.press(key);
  await listbox.press("Enter");
}

test.describe("directory reconciliation with server commits", () => {
  test("(12) an external link home adopts the unfiltered directory", async ({
    page,
  }) => {
    const all = await reportedTotal(page, "/");
    await reportedTotal(page, "/?canton=BE");

    await homeLink(page).click();

    await expect(page).toHaveURL(
      (url) => url.pathname === "/" && !url.searchParams.has("canton"),
    );
    await expect(
      page
        .getByRole("button", { name: /^Canton:/ })
        .and(page.locator('[aria-haspopup="listbox"]')),
    ).toContainText("All cantons");
    await expect.poll(() => currentReportedTotal(page)).toBe(all);
  });

  test("(13) a change before the full list lands shows busy, then keeps typing made meanwhile", async ({
    page,
  }) => {
    // The server renders only the first page; a filter change waits for the
    // full list (audit A5). Hold that list to keep the change pending.
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      (url) => url.pathname === "/api/farms" && !url.searchParams.has("ids"),
      async (route) => {
        await held;
        await route.continue();
      },
    );

    await reportedTotal(page, "/?canton=BE");
    await pickCanton(page, "v");

    await expect(page.locator('[aria-busy="true"]').first()).toBeVisible();
    // While the full list is held, the BE rows must not be shown as results.
    await expect(resultsSection(page)).toHaveCount(0);
    await expect(
      page.locator("article").filter({ hasText: /Testhof BE|Berghof Studer/ }),
    ).toHaveCount(0);

    const search = page.getByRole("combobox", { name: /search/i }).first();
    await search.fill("Testhof");
    release();

    await expect(search).toHaveValue("Testhof");
    const names = resultsSection(page).getByRole("heading", {
      name: /Testhof/,
    });
    await expect(names.first()).toBeVisible();
    // textContent, not innerText: off-screen cards use content-visibility:auto,
    // and innerText is "" for content whose rendering is skipped.
    for (const name of await names.allTextContents()) {
      expect(name).toMatch(/Testhof VD /);
    }
    await expect(page).toHaveURL(/canton=VD/);
    await expect(page).toHaveURL(/q=Testhof/);
  });

  test("(14) the home link after a local search clears it", async ({
    page,
  }) => {
    const all = await reportedTotal(page, "/");
    await waitForHydration(page);

    const search = page.getByRole("combobox", { name: /search/i }).first();
    await search.fill("Berghof");
    await expect(page).toHaveURL(/\?q=Berghof/);

    await homeLink(page).click();

    await expect(search).toHaveValue("");
    await expect.poll(() => currentReportedTotal(page)).toBe(all);
  });
});
