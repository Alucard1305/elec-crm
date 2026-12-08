import { expect, test, type Page } from "@playwright/test";

// Phase 3: RFQ → supplier reply → supplier PO → goods receipt → expense, and AMC visit → invoice, profit report.
// Needs the local database: npm run db:reset:local

test.beforeEach(async ({ page }) => {
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
});

async function firstProjectId(page: Page) {
  await page.goto("/projects");
  const href = await page.locator("a[href^='/projects/']").first().getAttribute("href");
  return Number(href!.split("/").pop());
}

test("RFQ to supplier PO to goods receipt and expense", async ({ page, isMobile }) => {
  test.skip(isMobile, "Desktop flow; the same screens work on phones");
  const projectId = await firstProjectId(page);

  // RFQ to the first supplier for one product, approved in one step.
  await page.goto(`/rfqs/new?projectId=${projectId}`);
  const supplier = page.getByTestId("doc-supplierId");
  await supplier.selectOption((await supplier.locator("option").nth(1).getAttribute("value"))!);
  await page.getByTestId("line-product-search").fill("a");
  await page.locator("[role=option]").first().click();
  await page.getByTestId("doc-save").click();
  await page.getByTestId("doc-approve-now").click();
  await expect(page.getByTestId("doc-title")).toContainText(/\d{2}-\d{3}/);

  // The supplier's reply, then the PO from it.
  await page.getByTestId("doc-reply").click();
  await page.getByTestId("reply-price-0").fill("100");
  await page.getByTestId("reply-save").click();
  await page.getByTestId("doc-make-po").click();
  await page.getByTestId("doc-save").click();
  await page.getByTestId("doc-approve-now").click();
  await expect(page.getByTestId("doc-title")).toContainText(/\d{2}-\d{3}/);

  // Goods arrive in full.
  await page.getByTestId("doc-receive").click();
  await page.getByTestId("receive-save").click();
  await expect(page.getByText("Received", { exact: true }).first()).toBeVisible();

  // Pay the supplier in cash.
  await page.getByTestId("doc-expense").click();
  const account = page.getByTestId("exp-bankAccountId");
  await expect(account.locator("option").nth(1)).toBeAttached();
  await account.selectOption((await account.locator("option").nth(1).getAttribute("value"))!);
  await page.getByTestId("expense-save").click();
  await page.getByTestId("expense-approve-now").click();
  await expect(page.getByTestId("expense-title")).toContainText(/Expense \d{2}-\d{3}/);

  // The project shows its cost.
  await page.goto(`/projects/${projectId}`);
  await expect(page.getByTestId("project-profit")).toContainText("Supplier POs");
});

test("AMC visit done and invoiced, profit report", async ({ page, isMobile }) => {
  test.skip(isMobile, "Desktop flow; the same screens work on phones");
  await page.goto("/amc");
  await page.locator("a[href^='/amc/']").first().click();
  await expect(page.getByTestId("amc-title")).toBeVisible();

  await page.getByTestId("amc-visit-open").first().click();
  await page.getByTestId("visit-done").click();
  await expect(page.getByTestId("amc-visits")).toContainText("Done");

  await page.locator("[data-testid^='amc-period-']").first().check();
  await page.getByTestId("amc-invoice").click();
  await expect(page).toHaveURL(/\/invoices\/\d+$/);
  await expect(page.getByTestId("doc-title")).toBeVisible();

  await page.goto("/reports");
  await expect(page.getByTestId("profit-totals")).toBeVisible();
});
