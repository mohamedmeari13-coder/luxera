import { en, expect, fill, test } from "./support/fixtures";

// A shopper in Germany: Cloudflare reports the country, so prices start in euros.
test.use({ extraHTTPHeaders: { "cf-ipcountry": "DE" } });

/*
 * A shopper's whole way through the shop, as far as it goes without payment keys: checkout must
 * stop honestly at the payment step, with no Pay button.
 */
test("a shopper finds a piece, puts it in the bag and reaches the payment step", async ({
  page,
}) => {
  await page.goto("/en");
  await page.getByRole("link", { name: "Shop all pieces" }).click();
  await expect(page).toHaveURL(/\/en\/shop$/);

  await page
    .getByRole("link", { name: /Solitaire ring/ })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Solitaire ring" }),
  ).toBeVisible();
  await page.locator("label", { hasText: "Sterling silver" }).click();
  await expect(page.getByText(": Sterling silver")).toBeVisible();
  await page.getByRole("button", { name: en.bag.add }).click();
  await expect(page.getByText(en.bag.added)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Bag, pieces: 1" }),
  ).toBeVisible();

  await page.getByRole("link", { name: en.bag.viewBag }).click();
  await expect(page).toHaveURL(/\/en\/bag$/);
  await expect(
    page.getByText("Sterling silver, 50", { exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: en.bag.checkout, exact: true }).click();

  await expect(
    page.getByRole("heading", { level: 1, name: en.checkout.title }),
  ).toBeVisible();
  await page.getByLabel("Email", { exact: true }).fill("shopper@e2e.test");
  await page
    .getByRole("button", { name: en.checkout.continue, exact: true })
    .click();

  await page.getByLabel("Full name", { exact: true }).fill("Test Shopper");
  await page.getByLabel("Country", { exact: true }).selectOption("DE");
  await page
    .getByLabel("Street and number", { exact: true })
    .fill("Teststrasse 1");
  await page.getByLabel("City", { exact: true }).fill("Berlin");
  await page.getByLabel("Postal code", { exact: true }).fill("10115");
  await page
    .getByRole("button", { name: en.checkout.continue, exact: true })
    .click();

  await expect(page.getByText("Standard delivery")).toBeVisible();
  await page
    .getByRole("button", { name: en.checkout.continue, exact: true })
    .click();

  await expect(page.getByText(en.checkout.paymentNoneLocal)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Pay\b/ })).toHaveCount(0);
  const summary = page.getByRole("complementary");
  await expect(summary.getByText("Solitaire ring")).toBeVisible();
  await expect(
    summary.getByText(en.checkout.total, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(fill(en.checkout.dutiesOnDelivery, { country: "Germany" })),
  ).toBeVisible();
});

test("the bag changes quantities and empties", async ({ page }) => {
  await page.goto("/en/product/solitaire-ring");
  await page.getByRole("button", { name: en.bag.add }).click();
  await expect(page.getByText(en.bag.added)).toBeVisible();
  await page.goto("/en/bag");

  const quantity = page.getByLabel(
    fill(en.bag.quantityOf, { name: "Solitaire ring, Gold vermeil, 50" }),
  );
  await quantity.selectOption("2");
  await expect(page.getByText("Pieces: 2", { exact: true })).toBeVisible();
  await expect(page.getByRole("complementary").getByText("€250")).toBeVisible();

  await page
    .getByRole("button", {
      name: fill(en.bag.removeItem, {
        name: "Solitaire ring, Gold vermeil, 50",
      }),
    })
    .click();
  await expect(page.getByText(en.bag.empty)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Bag, pieces: 0" }),
  ).toBeVisible();
});

test("search finds pieces and says when nothing matches", async ({ page }) => {
  await page.goto("/en/search");
  const box = page.getByLabel(en.search.label);
  await box.fill("pearl");
  await box.press("Enter");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: fill(en.search.resultsFor, { query: "pearl" }),
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Pearl drop earrings/ }).first(),
  ).toBeVisible();

  await page.getByLabel(en.search.label).fill("zzqxw");
  await page.getByLabel(en.search.label).press("Enter");
  await expect(
    page.getByText(fill(en.search.none, { query: "zzqxw" })),
  ).toBeVisible();
});
