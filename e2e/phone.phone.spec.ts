import { en, expect, he, test } from "./support/fixtures";

/* Runs on a phone-sized Chrome (the "phone" project in playwright.config.ts). */

test("the Hebrew shop fits a phone screen and its menu opens", async ({
  page,
}) => {
  await page.goto("/he");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, "page wider than the screen").toBeLessThanOrEqual(0);

  await page.getByRole("button", { name: he.nav.openMenu }).click();
  await expect(
    page.getByRole("link", { name: he.nav.shopAll }).first(),
  ).toBeVisible();
});

test("a piece goes into the bag on a phone", async ({ page }) => {
  await page.goto("/en/product/pearl-drop-earrings");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, "page wider than the screen").toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: en.bag.add }).click();
  await expect(page.getByText(en.bag.added)).toBeVisible();
});
