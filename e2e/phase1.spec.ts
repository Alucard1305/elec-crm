import { expect, test } from "@playwright/test";

// Phase 1: create a client with a contact and a project (code = client code + sequence), find a product.
// Needs the local database: npm run db:reset:local

test.beforeEach(async ({ page }) => {
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
});

test("new client, contact and project with automatic code", async ({ page, isMobile }) => {
  test.skip(isMobile, "Desktop flow; forms are the same on phones");
  const name = `E2E Client ${Date.now()}`;
  await page.goto("/clients");
  await page.getByTestId("new-client").click();
  const code = await page.getByTestId("client-code").inputValue();
  expect(code).toMatch(/^\d+$/);
  await page.getByTestId("client-name").fill(name);
  await page.getByTestId("client-save").click();
  await expect(page.getByRole("heading", { name: new RegExp(`${code} · ${name}`) })).toBeVisible();

  await page.getByTestId("add-contact").click();
  await page.getByTestId("contact-name").fill("Test Person");
  await page.getByTestId("contact-save").click();
  await expect(page.getByRole("button", { name: /Test Person/ })).toBeVisible();

  await page.getByTestId("client-new-project").click();
  await page.getByTestId("project-divisionId").selectOption({ label: "EQ Technical" });
  await page.getByTestId("project-description").fill(`${code}-1 AMC TEST 2026`);
  await page.getByTestId("project-save").click();
  await expect(page.getByRole("heading", { name: `${code}-1 - AMC TEST 2026` })).toBeVisible();
});

test("product search finds by brand and size", async ({ request }) => {
  const res = await request.get("/api/products/search?q=riello%2040");
  const body = (await res.json()) as { results: { code: string }[] };
  expect(body.results[0]?.code).toBe("RS-40");
});
