import { expect, test } from "@playwright/test";

// Desktop behaviours that regressed on device: the docked farm panel must
// overlay (not reflow) the list and be visibly painted immediately; the
// canton rail must filter in place; back-to-top must float mid-scroll.
// Role-based selectors + .first() throughout: streamed content briefly
// exists twice in the DOM (hidden template + destination).
test.describe("desktop master–detail & directory interactions", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("opening a farm docks a painted panel without reflowing the grid", async ({
    page,
  }) => {
    await page.goto("/");
    const firstCard = page.getByRole("article").first();
    await expect(firstCard).toBeVisible();

    const grid = () =>
      page
        .getByRole("article")
        .first()
        .locator("xpath=ancestor::div[contains(@class,'grid')]")
        .first();
    const gridWidthBefore = await grid().evaluate(
      (el) => el.getBoundingClientRect().width,
    );

    // Bring the card into view (it's below the fold) and let its reveal
    // transition settle, so a forced click has a stable, in-viewport target.
    await page.evaluate(() =>
      document
        .querySelector("article")
        ?.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    await page.waitForTimeout(400);

    // Click the card's open control (the transparent full-card overlay
    // button). Two hazards, both amplified on slow CI runners: (a) the card's
    // reveal transition keeps the overlay moving, so Playwright's stability
    // wait never settles → click with { force: true } to bypass actionability;
    // (b) a click that lands before hydration attaches handlers is simply lost
    // → retry until the dock actually appears.
    const openBtn = firstCard.getByRole("button", { name: /view details/i });
    const dock = page.locator(".qs-dock");
    await expect(async () => {
      await openBtn.click({ force: true, timeout: 2000 });
      await expect(dock).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 25_000 });

    // Painted immediately — a near-transparent background was the reported
    // "renders half a second later" bug (the panel used to open inside a
    // View Transition that hid it behind snapshots).
    const alpha = await dock.evaluate((el) => {
      const bg = getComputedStyle(el).backgroundColor;
      const match = bg.match(/rgba?\(([^)]+)\)/);
      const parts = match ? match[1]!.split(",").map(parseFloat) : [];
      return parts.length === 4 ? parts[3] : 1;
    });
    expect(alpha).toBeGreaterThan(0.2);

    // The list keeps its shape — the dock floats on its own layer.
    const gridWidthAfter = await grid().evaluate(
      (el) => el.getBoundingClientRect().width,
    );
    expect(gridWidthAfter).toBe(gridWidthBefore);

    // Non-modal: the panel closes and the list is still there.
    await dock.getByRole("button", { name: /close/i }).click();
    await expect(dock).toHaveCount(0);
    await expect(page.getByRole("article").first()).toBeVisible();
  });

  test("canton rail filters the directory in place and syncs the toolbar", async ({
    page,
  }) => {
    await page.goto("/");
    const bernChip = page.getByRole("button", { name: /^bern \d+$/i }).first();
    await bernChip.scrollIntoViewIfNeeded();
    await bernChip.click();

    await expect(bernChip).toHaveAttribute("aria-pressed", "true");
    // The toolbar's canton control (a styled GlassSelect listbox, not a native
    // <select>) mirrors the rail selection — its trigger shows the chosen label.
    const cantonControl = page
      .getByRole("button", { name: /^Canton:/ })
      .and(page.locator('[aria-haspopup="listbox"]'));
    await expect(cantonControl).toContainText("Bern");
    // A second tap clears the filter again.
    await bernChip.click();
    await expect(bernChip).toHaveAttribute("aria-pressed", "false");
    await expect(cantonControl).toContainText(/all cantons/i);
  });

  test("back-to-top floats mid-scroll and returns to the top", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("article").first()).toBeVisible();
    // scrollTo fires the same window scroll events the listener consumes
    // (mouse.wheel is a no-op on headless Firefox).
    await page.evaluate(() => window.scrollTo(0, 2500));
    await page.waitForFunction(() => window.scrollY > 1000);

    const backToTop = page.getByRole("button", { name: /back to top/i });
    await expect(backToTop).toBeVisible();
    const { position, inViewport } = await backToTop.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return {
        position: getComputedStyle(el).position,
        inViewport: rect.top >= 0 && rect.bottom <= window.innerHeight,
      };
    });
    expect(position).toBe("fixed");
    expect(inViewport).toBe(true);

    await backToTop.click();
    await page.waitForFunction(() => window.scrollY < 50);
  });

  test("ambient backdrop: canvas and CSS orbs swap consistently, within budget", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("article").first()).toBeVisible();
    // The canvas mounts on one render and the has-ambient class lands in the
    // following effect, so there's a legitimate one-tick window where they
    // disagree — WAIT for the pair to settle rather than sampling once
    // (WebKit occasionally caught the gap mid-swap).
    //
    // The reading is taken INSIDE the wait, not in a second evaluate after it.
    // Waiting and then re-sampling leaves a gap in which the swap can happen
    // again, so the assertion could run against a different moment than the one
    // that satisfied the predicate — which is exactly how this test kept
    // failing intermittently on CI. Returning the measurements from the
    // predicate makes "settled" and "measured" the same instant.
    const settled = await page.waitForFunction(
      () => {
        const canvas = document.querySelector<HTMLCanvasElement>(
          "canvas.ambient-backdrop",
        );
        const hasCanvas = !!canvas;
        const hasClass =
          document.documentElement.classList.contains("has-ambient");
        if (hasCanvas !== hasClass) {
          return null; // mid-swap — keep waiting
        }
        return {
          hasClass,
          hasCanvas,
          // Budget: the backing store must stay far below CSS size (quarter-res
          // scale — the whole point of the "quiet" backdrop).
          backingRatio: canvas
            ? canvas.width / Math.max(1, canvas.clientWidth)
            : 0,
          // Coverage: a canvas is a replaced element, so left/right don't
          // stretch it — it must genuinely span the viewport (it once rendered
          // at the 300×150 default and nobody could tell from the ratio alone).
          coversViewport: canvas
            ? canvas.clientWidth >= window.innerWidth &&
              canvas.clientHeight >= window.innerHeight
            : false,
          cssOrbsOff: canvas
            ? getComputedStyle(document.body, "::after").content === "none"
            : true,
        };
      },
      undefined,
      { timeout: 5_000 },
    );
    const state = await settled.jsonValue();
    // waitForFunction only resolves on a truthy value, so the mid-swap `null`
    // can never reach here — this narrows the type and would fail loudly if
    // that ever stopped being true.
    if (!state) {
      throw new Error("ambient state resolved while still mid-swap");
    }

    // Invariant: the WebGL layer and the CSS orbs swap atomically — whichever
    // is active, exactly one ambience exists.
    expect(state.hasClass).toBe(state.hasCanvas);
    if (state.hasCanvas) {
      expect(state.backingRatio).toBeLessThanOrEqual(0.3);
      expect(state.coversViewport).toBe(true);
      expect(state.cssOrbsOff).toBe(true);
    }
  });
});
