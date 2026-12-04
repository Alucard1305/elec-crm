import { expect, test } from "@playwright/test";

// Phase 2: estimate → approval → client PO → final invoice → payment → dashboard and bank balance.
// Needs the local database: npm run db:reset:local

test.beforeEach(async ({ page }) => {
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
});

const money = (s: string | null) => Number((s ?? "").replace(/[^0-9.-]/g, ""));

test("estimate to invoice to payment shows on the dashboard", async ({ page, isMobile }) => {
  test.skip(isMobile, "Desktop flow; the same screens work on phones");

  // Estimate from a project, one product line, approved in one step.
  await page.goto("/projects");
  await page.locator("a[href^='/projects/']").first().click();
  await page.getByTestId("project-new-estimate").click();
  await page.getByTestId("line-product-search").fill("a");
  await page.locator("[role=option]").first().click();
  await page.getByTestId("line-0-qty").fill("2");
  await page.getByTestId("doc-save").click();
  await page.getByTestId("doc-approve-now").click();
  await expect(page.getByTestId("doc-title")).toContainText(/\d{2}-\d{3}/);

  // Record the client PO, submit it and approve it from Pending approvals.
  await page.getByTestId("doc-record-po").click();
  await page.getByTestId("doc-clientPoNumber").fill(`PO-E2E-${Date.now()}`);
  await page.getByTestId("doc-save").click();
  await page.getByTestId("doc-submit").click();
  await expect(page.getByTestId("doc-title")).toBeVisible();
  const poUrl = page.url();
  await page.goto("/approvals");
  await page.getByTestId("pending-approve").first().click();
  await page.goto(poUrl);

  // Final invoice from the PO.
  await page.getByTestId("doc-invoice").click();
  await page.getByTestId("invoice-from-type").selectOption("final");
  await page.getByTestId("invoice-from-go").click();
  const total = money(await page.getByTestId("doc-total").textContent());
  expect(total).toBeGreaterThan(0);
  await page.getByTestId("doc-save").click();
  await page.getByTestId("doc-approve-now").click();
  await expect(page.getByTestId("doc-title")).toContainText(/Invoice \d{2}-\d{3}/);

  // Pay it in full by bank transfer.
  await page.getByTestId("doc-payment").click();
  const bank = page.getByTestId("pay-bank");
  const firstBank = await bank.locator("option").nth(1).getAttribute("value");
  await bank.selectOption(firstBank!);
  await page.getByTestId("pay-amount").fill(total.toFixed(2));
  await page.getByTestId("pay-auto").click();
  await page.getByTestId("pay-save").click();
  await page.getByTestId("pay-approve-now").click();
  await expect(page.getByTestId("pay-title")).toContainText(/Payment \d{2}-\d{3}/);

  // The bank account moved by the payment.
  await page.goto(`/banks/${firstBank}`);
  await expect(page.getByText("Client payment").first()).toBeVisible();

  // Dashboard shows the chart, unpaid invoices and estimates widgets.
  await page.goto("/");
  await expect(page.getByTestId("unpaid-card")).toBeVisible();
  await expect(page.getByTestId("invoiced-chart")).toBeVisible();
  await expect(page.getByTestId("estimates-card")).toBeVisible();
  await expect(page.getByTestId("pending-approvals")).toBeVisible();
});
