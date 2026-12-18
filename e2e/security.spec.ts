import { expect, test } from "./support/fixtures";

/*
 * What the server answers, asked directly as another program would (no browser page): headers,
 * closed addresses and refusals.
 */
test("pages carry the security headers and a fresh script nonce", async ({
  request,
}) => {
  const first = await request.get("/en");
  const second = await request.get("/en");
  const headers = first.headers();
  const policy = headers["content-security-policy"] ?? "";
  expect(policy).toContain("default-src 'self'");
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).toContain("object-src 'none'");
  expect(policy).not.toContain("unsafe-eval");
  const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
  expect(nonce).toBeTruthy();
  expect(second.headers()["content-security-policy"]).not.toContain(nonce);
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["strict-transport-security"]).toContain("max-age=");
  expect(headers["cache-control"]).toContain("no-store");
});

test("the health check answers without caching", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ status: "ok" });
  expect(response.headers()["cache-control"]).toContain("no-store");
});

test("staff pages send visitors to the staff sign-in", async ({ request }) => {
  const response = await request.get("/admin/orders", { maxRedirects: 0 });
  expect([303, 307, 308]).toContain(response.status());
  expect(response.headers()["location"]).toContain("/admin/sign-in");
});

test("payment, carrier and job addresses stay closed until their keys are set", async ({
  request,
}) => {
  for (const path of [
    "/api/payments/stripe/webhook",
    "/api/payments/payplus/webhook",
    "/api/shipping/ups/webhook",
    "/api/shipping/fedex/webhook",
    "/api/jobs/run",
  ]) {
    const response = await request.post(path, { data: { status: "paid" } });
    expect(response.status(), path).toBe(404);
  }
});

test("coming back from a payment page proves nothing by itself", async ({
  request,
}) => {
  const response = await request.get(
    "/api/payments/stripe/return?payment=made-up",
    { maxRedirects: 0 },
  );
  expect(response.status()).toBe(303);
  expect(response.headers()["location"]).toMatch(/\/en\/bag$/);
});

test("unknown pages answer 404", async ({ request }) => {
  expect((await request.get("/en/no-such-page")).status()).toBe(404);
  expect((await request.get("/en/product/no-such-piece")).status()).toBe(404);
});
