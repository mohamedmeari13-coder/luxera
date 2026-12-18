import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";

/** The currency menu in the page header (the phone menu has its own copy). */
function currency(page: Page) {
  return page
    .getByRole("navigation", { name: "Language and currency" })
    .getByLabel("Currency", { exact: true });
}

for (const [locale, dir] of [
  ["en", "ltr"],
  ["ar", "rtl"],
  ["he", "rtl"],
] as const) {
  test(`the ${locale} shop reads ${dir === "rtl" ? "right to left" : "left to right"}`, async ({
    page,
  }) => {
    await page.goto(`/${locale}`);
    const html = page.locator("html");
    await expect(html).toHaveAttribute("lang", locale);
    await expect(html).toHaveAttribute("dir", dir);
    await expect(page.getByRole("main")).toBeVisible();
  });
}

test("changing the language keeps the visitor on the same piece", async ({
  page,
}) => {
  await page.goto("/en/product/solitaire-ring");
  const menu = page.getByRole("navigation", { name: "Language and currency" });
  await menu.locator("summary").first().click();
  await menu.getByRole("link", { name: "עברית" }).click();
  await expect(page).toHaveURL(/\/he\/product\/solitaire-ring$/);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
});

test("prices start in shekels and follow the chosen currency after a reload", async ({
  page,
}) => {
  await page.goto("/en/product/solitaire-ring");
  await expect(currency(page)).toHaveValue("ILS");
  await expect(page.getByText(/₪\s?\d/).first()).toBeVisible();
  await currency(page).selectOption("GBP");
  await expect(page.getByText(/£\d/).first()).toBeVisible();
  await page.reload();
  await expect(page.getByText(/£\d/).first()).toBeVisible();
  await expect(currency(page)).toHaveValue("GBP");
});

test.describe("a visitor from Germany", () => {
  // Cloudflare reports the visitor's country; the shop's first guess at the currency follows it.
  test.use({ extraHTTPHeaders: { "cf-ipcountry": "DE" } });

  test("sees prices in euros first", async ({ page }) => {
    await page.goto("/en/product/solitaire-ring");
    await expect(currency(page)).toHaveValue("EUR");
    await expect(page.getByText(/€\d/).first()).toBeVisible();
  });
});
