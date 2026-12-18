import {
  en,
  expect,
  fill,
  test,
  testEmail,
  testPassword,
} from "./support/fixtures";

/*
 * A customer account from sign-up to sign-in. The confirmation email is read from the local outbox
 * (/en/dev/outbox), which only a test or developer copy of the shop has.
 */
test.describe.configure({ mode: "serial" });

const email = testEmail("customer");
const password = testPassword();

test("a customer creates an account and confirms the email", async ({
  page,
}) => {
  await page.goto("/en/account/register");
  await page.getByLabel("First name", { exact: true }).fill("Test");
  await page.getByLabel("Last name", { exact: true }).fill("Customer");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText(en.account.checkInboxTitle)).toBeVisible();

  await page.goto("/en/dev/outbox");
  const mail = page
    .getByRole("article")
    .filter({ hasText: fill(en.mail.outboxTo, { email }) })
    .first();
  await mail.getByRole("link", { name: en.mail.verifyAction }).click();
  await page.getByRole("button", { name: en.mail.verifyAction }).click();
  await expect(page.getByText(en.account.confirmed)).toBeVisible();
});

test("the customer signs in, and a wrong password is refused", async ({
  page,
  context,
}) => {
  await page.goto("/en/account/sign-in");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(`${password}x`);
  await page
    .getByRole("button", { name: en.account.signInButton, exact: true })
    .click();
  await expect(page.getByText(en.account.wrongCredentials)).toBeVisible();

  await page.getByLabel("Password", { exact: true }).fill(password);
  await page
    .getByRole("button", { name: en.account.signInButton, exact: true })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: en.account.overviewTitle }),
  ).toBeVisible();

  // The sign-in cookie can't be read by page scripts or sent from other sites.
  const session = (await context.cookies()).find((cookie) =>
    cookie.name.endsWith("lux_session"),
  );
  expect(session?.httpOnly).toBe(true);
  expect(session?.sameSite).toBe("Lax");

  await page.getByRole("button", { name: en.account.signOut }).first().click();
  await page.goto("/en/account");
  await expect(page).toHaveURL(/\/en\/account\/sign-in/);
});

test("account pages ask visitors to sign in", async ({ page }) => {
  await page.goto("/en/account/details");
  await expect(page).toHaveURL(/\/en\/account\/sign-in/);
  await expect(
    page.getByRole("heading", { level: 1, name: en.account.signInTitle }),
  ).toBeVisible();
});
