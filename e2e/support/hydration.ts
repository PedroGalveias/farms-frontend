import { expect, type Page } from "@playwright/test";

/**
 * Waits until the client has taken over the document.
 *
 * The app is (partially) prerendered, so the first paint is server HTML whose
 * links and buttons carry no React handlers yet. A click that lands in that
 * window is either lost (buttons) or races the client router (links) — the
 * "click didn't navigate / Received: /" flakes on WebKit and Firefox. The
 * ThemeProvider sets `data-theme-hydrated` from its mount effect, which runs
 * once the root layout's client tree has hydrated.
 *
 * Call it after every `page.goto` that is followed by an interaction.
 */
export async function waitForHydration(page: Page): Promise<void> {
  await expect(page.locator("html")).toHaveAttribute(
    "data-theme-hydrated",
    "true",
    { timeout: 15_000 },
  );
}

/** `page.goto` followed by {@link waitForHydration}. */
export async function gotoHydrated(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await waitForHydration(page);
}
