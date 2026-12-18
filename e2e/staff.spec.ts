import type { Page } from "@playwright/test";
import type { E2eState } from "./support/server";
import { e2eState, expect, test, testPassword } from "./support/fixtures";
import { currentStep, nextStep, totp } from "./support/totp";

/*
 * A new staff member from the invitation link to the admin panel, with the authenticator app every
 * staff sign-in needs. The invitation comes from `npm run staff -- add`, run by scripts/e2e-server.ts.
 */
test.describe.configure({ mode: "serial" });

const password = testPassword();
let staff: E2eState["staff"];
let key = "";
let setupStep = 0;

// Read when the tests run: the invitation is made when the test shop starts.
test.beforeAll(() => {
  staff = e2eState().staff;
});

async function enterPassword(page: Page) {
  await page.getByLabel("Work email", { exact: true }).fill(staff.email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
}

test("the staff area asks for a sign-in", async ({ page }) => {
  await page.goto("/admin/orders");
  await expect(page).toHaveURL(/\/admin\/sign-in/);
});

test("a new staff member accepts the invitation and sets up the authenticator app", async ({
  page,
}) => {
  await page.goto(staff.inviteUrl);
  await expect(
    page.getByRole("heading", { name: `Welcome, ${staff.name}` }),
  ).toBeVisible();
  await page.getByLabel("Choose a password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page).toHaveURL(/\/admin\/sign-in\?welcome=1/);

  await enterPassword(page);
  await expect(
    page.getByRole("heading", { name: "Set up your authenticator app" }),
  ).toBeVisible();
  await page.getByText("Cannot scan? Type the key instead").click();
  key = (
    (await page.locator("details .select-all").textContent()) ?? ""
  ).replace(/\s+/g, "");
  expect(key).toMatch(/^[A-Z2-7]{16,}$/);
  setupStep = currentStep();
  await page
    .getByLabel("Code from the app", { exact: true })
    .fill(totp(key, setupStep));
  await page.getByRole("button", { name: "Finish setting up" }).click();
  await expect(
    page.getByText("Your authenticator app is set up"),
  ).toBeVisible();

  await page.goto("/admin");
  await expect(
    page.getByRole("heading", { level: 1, name: "Overview" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Products", exact: true }).click();
  await expect(page.getByText("Solitaire ring").first()).toBeVisible();
});

test("signing in needs a fresh code: a wrong or used one is refused", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/admin/sign-in");
  await enterPassword(page);
  await expect(page).toHaveURL(/\/admin\/sign-in\/code/);
  const codeBox = page.getByLabel("Authenticator code", { exact: true });
  const signIn = page.getByRole("button", { name: "Sign in", exact: true });

  // The code already used to finish the set-up can't be used again.
  await codeBox.fill(totp(key, setupStep));
  await signIn.click();
  await expect(page.getByText(/That code is not right/)).toBeVisible();

  const step = await nextStep(setupStep);
  await codeBox.fill(totp(key, step));
  await signIn.click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Overview" }),
  ).toBeVisible();
});
